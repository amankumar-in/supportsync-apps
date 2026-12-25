// A card scan: the photos of an insurance card or an ID, what was read from them, and what a person decided. Nothing on
// the member or the coverage changes until someone saves the values they checked. Precedent: Tebra's insurance card
// capture and athenahealth's card scan (the photo beside each value, saved to the policy).
import { sealedJson } from '../../platform/sealed-tables.js';
import { audit } from '../../platform/audit.js';
import { agencyToday } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import { isUuid, type Ctx } from '../../lib/context.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { atOnce, query } from '../../db/client.js';
import { registerDdl } from '../../platform/ddl.js';
import { createRecord, getRecord, updateRecord } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { fieldError } from '../../platform/actions.js';
import { memberCandidates } from '../../routes/crm.js';
import { closeTask } from '../clinical/common.js';
import { createDocument, type DocumentRow } from '../documents/files.js';
import { readBlob } from '../documents/storage.js';
import { readBarcode, readImage } from './ocr.js';
import { isMbi, readCard, type CardField, type CardReading, type PayerFact } from './read-card.js';
import { readAamva, readIdText, type IdField, type IdReading } from './read-id.js';

registerDdl(`create table if not exists card_scan (
  id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, member_id uuid, coverage_id uuid,
  kind text not null, source text not null default 'staff', status text not null default 'open',
  front_sha256 text not null, front_mime text not null, front_size integer not null, back_sha256 text, back_mime text, back_size integer,
  reading jsonb, read_problem text, note text, saved jsonb, created_by text, created_by_name text, created_at timestamptz not null, decided_by text, decided_by_name text, decided_at timestamptz)`,
`create index if not exists card_scan_member_idx on card_scan (agency_id, member_id, status)`);

export type ScanKind = 'insurance' | 'id';
export interface Photo { sha256: string; mime: string; size: number }
export interface ScanRow {
  id: string; agency_id: string; member_id: string | null; coverage_id: string | null; kind: ScanKind; source: 'staff' | 'member_app'; status: 'open' | 'saved' | 'discarded';
  front_sha256: string; front_mime: string; front_size: number; back_sha256: string | null; back_mime: string | null; back_size: number | null;
  reading: CardReading | IdReading | null; read_problem: string | null; note: string | null; created_by: string | null; created_by_name: string | null; created_at: Date; decided_at: Date | null; decided_by_name: string | null;
}
export const cardTaskKey = (scanId: string) => `card_scan:${scanId}:review`;
const NOUN: Record<ScanKind, string> = { insurance: 'insurance card', id: 'ID card' };

export async function keepScan(input: { agencyId: string; memberId: string | null; coverageId?: string | null; kind: ScanKind; source: 'staff' | 'member_app'; front: Photo; back: Photo | null; note?: string | null; by: { id: string | null; name: string } }): Promise<string> {
  const [row] = await query<{ id: string }>(
    `insert into card_scan (agency_id, member_id, coverage_id, kind, source, front_sha256, front_mime, front_size, back_sha256, back_mime, back_size, note, created_by, created_by_name, created_at)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) returning id`,
    [input.agencyId, input.memberId, input.coverageId ?? null, input.kind, input.source, input.front.sha256, input.front.mime, input.front.size, input.back?.sha256 ?? null, input.back?.mime ?? null, input.back?.size ?? null, input.note ?? null, input.by.id, input.by.name, now()]);
  return row!.id;
}

/** The scan, for a person who may see it: the member's own readers, or only the person who took it when there is no member yet. */
export async function scanFor(ctx: Ctx, id: string): Promise<ScanRow> {
  const [row] = isUuid(id) ? await query<ScanRow>(`select * from card_scan where agency_id = $1 and id = $2`, [ctx.agency.id, id]) : [];
  if (!row) throw notFound('Card scan');
  if (row.member_id) await getRecord(ctx, 'member', row.member_id, { audit: false });
  else if (row.created_by !== ctx.user.id) throw notFound('Card scan');
  if (!ctx.can(row.kind === 'insurance' ? 'coverage.view' : 'member.view')) throw forbidden();
  return row;
}

const payersOf = (agencyId: string) => query<PayerFact>(`select id, name, short_name, type from o_payer where agency_id = $1 and deleted_at is null and coalesce(status, 'active') = 'active' order by name`, [agencyId]);

/** Reads the photos once and keeps what was found. A photo that can't be read leaves the fields for the person to type. */
export async function readScan(ctx: Ctx, id: string): Promise<ScanView> {
  const scan = await scanFor(ctx, id);
  if (scan.status === 'open' && !scan.reading) {
    let reading: CardReading | IdReading | null = null; let problem: string | null = null;
    try {
      const front = await readBlob(ctx.agency.id, scan.front_sha256); const back = scan.back_sha256 ? await readBlob(ctx.agency.id, scan.back_sha256) : null;
      if (scan.kind === 'insurance') {
        reading = readCard({ front: (await readImage(front)).lines, back: back ? (await readImage(back)).lines : [] }, await payersOf(ctx.agency.id));
      } else {
        for (const side of [back, front]) if (side && !reading) { const code = await readBarcode(side).catch(() => null); if (code) reading = readAamva(code); }
        reading ??= readIdText((await readImage(front)).lines);
      }
      if (!reading.suggestions.length) problem = 'No values could be read from this photo. Enter them from the card, or take the photo again.';
    } catch (error) {
      console.error('Card reader', error);
      problem = 'The card could not be read. Enter the values from the photo.';
    }
    await query(`update card_scan set reading = $3, read_problem = $4 where agency_id = $1 and id = $2`, [ctx.agency.id, scan.id, sealedJson(ctx.agency.id, reading), problem]);
  }
  return viewScan(ctx, id);
}

// ---------- What the review screen shows ----------

const COVERAGE_FIELDS: Array<{ field: CardField; label: string }> = [
  { field: 'payer_id', label: 'Payer' }, { field: 'plan_name', label: 'Plan name' }, { field: 'member_number_text', label: 'Member ID' }, { field: 'group_number', label: 'Group number' },
  { field: 'subscriber_name', label: 'Subscriber' }, { field: 'effective_date', label: 'Effective date' }, { field: 'rx_bin', label: 'Rx BIN' }, { field: 'rx_pcn', label: 'Rx PCN' }, { field: 'rx_group', label: 'Rx group' },
];
const ADDRESS_PARTS = new Set<string>(['street', 'city', 'state', 'zip']);
const ID_FIELDS: Array<{ field: IdField; label: string }> = [
  { field: 'first_name', label: 'First name' }, { field: 'middle_name', label: 'Middle name' }, { field: 'last_name', label: 'Last name' }, { field: 'date_of_birth', label: 'Date of birth' },
  { field: 'street', label: 'Street' }, { field: 'city', label: 'City' }, { field: 'state', label: 'State' }, { field: 'zip', label: 'ZIP code' },
];
export interface ValueRow { field: string; label: string; read: string | null; read_label: string | null; confidence: 'high' | 'check' | null; from: string | null; side: string | null; current: string | null; current_label: string | null }
export interface ScanView {
  id: string; kind: ScanKind; source: string; status: string; card: string | null; has_back: boolean; note: string | null; read: boolean; problem: string | null; taken_at: string; taken_by: string | null;
  member: { id: string; name: string } | null; coverage_id: string | null; coverages: Array<{ id: string; label: string; values: Record<string, string | null> }>;
  values: ValueRow[]; warnings: string[]; expires_on: string | null; matches: Array<{ id: string; name: string; reasons: string[] }>; can_save: boolean;
}
const flat = (v: unknown) => String(v ?? '').normalize('NFD').replace(/[^A-Za-z]/g, '').toLowerCase();
const text = (v: unknown): string | null => (v === null || v === undefined || v === '' ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v));

/** Does the name on the card fit the member? A word of the last name and a word of the first name each have to appear. */
export const nameFits = (printed: string, member: Record<string, unknown>) => {
  const card = new Set(String(printed).split(/[\s-]+/).map(flat));
  const has = (...names: unknown[]) => names.flatMap((n) => String(n ?? '').split(/[\s-]+/)).map(flat).some((w) => w.length > 1 && card.has(w));
  return has(member.last_name) && has(member.first_name, member.preferred_name);
};

export async function viewScan(ctx: Ctx, id: string): Promise<ScanView> {
  const scan = await scanFor(ctx, id);
  const member = scan.member_id ? await getRecord(ctx, 'member', scan.member_id, { audit: false }) : null;
  const insurance = scan.kind === 'insurance'; const reading = scan.reading;
  const coverages = insurance && member ? await query<Record<string, unknown> & { id: string; payer: string | null }>(
    `select c.id, c.payer_id, p.name as payer, c.plan_name, c.member_number_text, c.group_number, c.subscriber_name, to_char(c.effective_date, 'YYYY-MM-DD') as effective_date, c.rx_bin, c.rx_pcn, c.rx_group
       from o_coverage c left join o_payer p on p.id = c.payer_id where c.agency_id = $1 and c.member_id = $2 and c.deleted_at is null order by c.rank nulls last, c.created_at`, [ctx.agency.id, member.id]) : [];
  const read = new Map((reading?.suggestions ?? []).map((s) => [s.field as string, s]));
  // The photo is of an existing coverage when the payer, or the member ID, is the one already on file.
  const sameId = (c: Record<string, unknown>) => read.has('member_number_text') && flat(c.member_number_text) + String(c.member_number_text ?? '').replace(/\D/g, '') === flat(read.get('member_number_text')!.value) + read.get('member_number_text')!.value.replace(/\D/g, '');
  const target = coverages.find((c) => c.id === scan.coverage_id) ?? coverages.find(sameId) ?? coverages.find((c) => read.has('payer_id') && c.payer_id === read.get('payer_id')!.value) ?? null;
  const from = insurance ? target : member;
  // A confidential address is not compared with a card and never written from one.
  const values = (insurance ? COVERAGE_FIELDS : ID_FIELDS.filter((f) => member?.confidential_address !== true || !ADDRESS_PARTS.has(f.field))).map(({ field, label }): ValueRow => {
    const s = read.get(field);
    return { field, label, read: s?.value ?? null, read_label: (s && 'label' in s ? s.label : null) ?? null, confidence: s?.confidence ?? null, from: s?.from ?? null, side: s?.side ?? null, current: text(from?.[field]), current_label: field === 'payer_id' ? text(target?.payer) : null };
  });
  // The number is also the member's own ID. It is offered for the member record only when that is still empty.
  const number = insurance ? read.get('member_number_text') : undefined;
  if (member && number && ctx.can('member.edit')) {
    const own = isMbi(number.value) ? 'mbi' : /^\d{8}[A-Z]$/.test(number.value) ? 'cin' : null;
    if (own && !member[own] && !(member._masked as string[] | undefined)?.includes(own)) values.push({ field: own, label: own === 'cin' ? 'Medi-Cal ID on member record' : 'Medicare ID on member record', read: number.value, read_label: null, confidence: number.confidence, from: number.from, side: number.side, current: null, current_label: null });
  }
  const warnings: string[] = []; const today = agencyToday(ctx); let expires: string | null = null; let person: Record<string, unknown> = {};
  if (insurance && reading) {
    const card = reading as CardReading;
    if (member && card.name && !nameFits(card.name, member)) warnings.push(`The name on the card is ${card.name}. The member is ${String(member.first_name)} ${String(member.last_name)}.`);
    if (member && card.date_of_birth && text(member.date_of_birth) && card.date_of_birth !== text(member.date_of_birth)) warnings.push('The date of birth on the card is different from the member record.');
    if (card.kind === 'medi_cal' && read.has('member_number_text') && !read.has('payer_id')) warnings.push('A state Medi-Cal card does not name the health plan. Select the payer.');
    const [first, ...rest] = (card.name ?? '').split(' ');
    person = { first_name: first, last_name: rest.at(-1), date_of_birth: card.date_of_birth, ...(card.kind === 'medi_cal' && read.has('member_number_text') ? { cin: read.get('member_number_text')!.value } : {}) };
  } else if (reading) {
    expires = (reading as IdReading).expires_on;
    if (expires && expires < today) warnings.push('This ID has expired.');
    person = Object.fromEntries([...read].map(([k, s]) => [k, s.value]));
    if (member && text(member.date_of_birth) && read.has('date_of_birth') && read.get('date_of_birth')!.value !== text(member.date_of_birth)) warnings.push('The date of birth on the card is different from the member record.');
  }
  const matches = !member && ctx.can('member.view') && (person.last_name || person.cin) ? (await memberCandidates(ctx, person)).slice(0, 5).map((m) => ({ id: m.id, name: m.name, reasons: m.reasons })) : [];
  return {
    id: scan.id, kind: scan.kind, source: scan.source, status: scan.status, card: insurance ? (reading as CardReading | null)?.kind ?? null : (reading as IdReading | null)?.source ?? null, has_back: Boolean(scan.back_sha256), note: scan.note,
    read: Boolean(reading || scan.read_problem), problem: scan.read_problem, taken_at: scan.created_at.toISOString(), taken_by: scan.created_by_name,
    member: member ? { id: member.id, name: String(member._name ?? '') } : null, coverage_id: target?.id ?? null,
    coverages: coverages.map((c) => ({ id: c.id, label: [c.payer ?? 'No payer', c.member_number_text].filter(Boolean).join(' · '), values: Object.fromEntries([...COVERAGE_FIELDS.map(({ field }) => [field, text(c[field])]), ['payer_label', text(c.payer)]]) })),
    values, warnings, expires_on: expires, matches, can_save: scan.status === 'open' && (insurance ? ctx.can('coverage.edit') || ctx.can('coverage.create') : ctx.can('member.edit')),
  };
}

/** Scans waiting for a decision on a member (photos sent in the member app, or a review left open). */
export async function openScans(ctx: Ctx, memberId: string): Promise<Array<{ id: string; kind: ScanKind; source: string; taken_at: string; taken_by: string | null }>> {
  await getRecord(ctx, 'member', memberId, { audit: false });
  const kinds = [ctx.can('coverage.view') ? 'insurance' : null, 'id'].filter(Boolean);
  const rows = await query<ScanRow>(`select * from card_scan where agency_id = $1 and member_id = $2 and status = 'open' and kind = any($3::text[]) order by created_at desc limit 20`, [ctx.agency.id, memberId, kinds]);
  return rows.map((r) => ({ id: r.id, kind: r.kind, source: r.source, taken_at: r.created_at.toISOString(), taken_by: r.created_by_name }));
}

// ---------- Deciding ----------

const undecided = (scan: ScanRow) => { if (scan.status !== 'open') throw conflict(scan.status === 'saved' ? 'This card scan is already saved.' : 'This card scan was discarded.'); };

async function fileCards(ctx: Ctx, scan: ScanRow, memberId: string, name: string, links: Array<{ object: string; recordId: string }>, extra: { expiresOn?: string | null } = {}): Promise<{ front: DocumentRow; back: DocumentRow | null }> {
  const file = (side: 'front' | 'back', sha256: string, mime: string, size: number) => createDocument(ctx, {
    name: `${name} ${side}.${mime === 'image/png' ? 'png' : 'jpg'}`, sha256, mime, size, category: scan.kind === 'insurance' ? 'insurance' : 'id', memberId, links, source: scan.source === 'member_app' ? 'member_app' : 'scan', documentDate: scan.created_at.toISOString().slice(0, 10),
    description: scan.source === 'member_app' ? `Photo sent in the member website by ${scan.created_by_name ?? 'the member'}.` : null, text: '', ...extra,
  });
  return { front: await file('front', scan.front_sha256, scan.front_mime, scan.front_size), back: scan.back_sha256 ? await file('back', scan.back_sha256, scan.back_mime!, scan.back_size!) : null };
}

async function decided(ctx: Ctx, scan: ScanRow, status: 'saved' | 'discarded', set: { memberId?: string | null; coverageId?: string | null; saved?: unknown }): Promise<void> {
  await query(`update card_scan set status = $3, member_id = coalesce($4, member_id), coverage_id = coalesce($5, coverage_id), saved = $6, decided_by = $7, decided_by_name = $8, decided_at = $9 where agency_id = $1 and id = $2`,
    [ctx.agency.id, scan.id, status, set.memberId ?? null, set.coverageId ?? null, sealedJson(ctx.agency.id, set.saved), ctx.user.id, ctx.user.name, now()]);
  await closeTask(ctx, cardTaskKey(scan.id));
}

/** The coverage a card belongs to, changed or added with what the card says. */
async function coverageFrom(ctx: Ctx, memberId: string, coverageId: string | null | undefined, values: Record<string, unknown>): Promise<RecordRow> {
  if (coverageId) {
    const existing = await getRecord(ctx, 'coverage', coverageId, { audit: false });
    if (existing.member_id !== memberId) throw fieldError('coverage_id', 'This coverage belongs to a different member.');
    if (!ctx.can('coverage.edit')) throw forbidden();
    return Object.keys(values).length ? updateRecord(ctx, 'coverage', existing.id, values, { decided: true, reason: 'From the insurance card' }) : existing;
  }
  if (!values.payer_id) throw fieldError('payer_id', 'Payer is required.');
  const [last] = await query<{ rank: number | null }>(`select max(rank)::int as rank from o_coverage where agency_id = $1 and member_id = $2 and deleted_at is null and coalesce(status, 'active') = 'active'`, [ctx.agency.id, memberId]);
  return createRecord(ctx, 'coverage', { ...values, member_id: memberId, rank: Math.min(5, (last?.rank ?? 0) + 1) }, { decided: true, reason: 'From the insurance card' });
}

export interface InsuranceValues { payer_id?: string; plan_name?: string; member_number_text?: string; group_number?: string; subscriber_name?: string; effective_date?: string; rx_bin?: string; rx_pcn?: string; rx_group?: string }
/** Saves the values a person accepted to a coverage, and files the photos on it. Values that were not accepted are left as they were. */
export async function saveInsuranceCard(ctx: Ctx, input: { scan_id: string; member_id?: string; coverage_id?: string | null; values: InsuranceValues; member_values?: { cin?: string; mbi?: string } }): Promise<{ member_id: string; coverage: RecordRow; check_eligibility: boolean }> {
  const scan = await scanFor(ctx, input.scan_id);
  undecided(scan);
  if (scan.kind !== 'insurance') throw badRequest('This is a photo of an ID, not of an insurance card.');
  const memberId = scan.member_id ?? input.member_id;
  if (!memberId) throw fieldError('member_id', 'Select the member this card belongs to.');
  await getRecord(ctx, 'member', memberId, { audit: false });
  const values: Record<string, unknown> = Object.fromEntries(Object.entries(input.values).filter(([, v]) => v !== undefined && v !== ''));
  const own = Object.fromEntries(Object.entries(input.member_values ?? {}).filter(([, v]) => v));
  // The coverage and the member's own numbers are saved together: a refused number leaves the coverage as it was.
  let coverage = await atOnce(async (): Promise<RecordRow> => {
    const kept = await coverageFrom(ctx, memberId, input.coverage_id, values);
    if (Object.keys(own).length) await updateRecord(ctx, 'member', memberId, own, { decided: true, reason: 'From the insurance card' });
    return kept;
  });
  const [payer] = await query<{ name: string }>(`select coalesce(short_name, name) as name from o_payer where agency_id = $1 and id = $2`, [ctx.agency.id, coverage.payer_id]);
  const files = await fileCards(ctx, scan, memberId, `${payer?.name ?? 'Insurance'} card`, [{ object: 'coverage', recordId: coverage.id }, { object: 'member', recordId: memberId }]);
  coverage = await updateRecord(ctx, 'coverage', coverage.id, { card_front_id: files.front.id, card_back_id: files.back?.id ?? null, card_taken_on: agencyToday(ctx) }, { system: true, reason: 'Insurance card photo' });
  await decided(ctx, scan, 'saved', { memberId, coverageId: coverage.id, saved: { values, member_values: own } });
  return { member_id: memberId, coverage, check_eligibility: ctx.can('eligibility.run') };
}

/** Saves the values a person accepted from an ID to the member, and files the photos. A new member is made first, then the ID is filed on them. */
export async function saveIdCard(ctx: Ctx, input: { scan_id: string; member_id?: string; values: Partial<Record<IdField, string>>; expires_on?: string | null }): Promise<{ member: RecordRow }> {
  const scan = await scanFor(ctx, input.scan_id);
  undecided(scan);
  const memberId = scan.member_id ?? input.member_id;
  if (!memberId) throw fieldError('member_id', 'Select the member this ID belongs to.');
  let member = await getRecord(ctx, 'member', memberId, { audit: false });
  const values = Object.fromEntries(Object.entries(input.values).filter(([k, v]) => v !== undefined && v !== '' && !(member.confidential_address === true && ADDRESS_PARTS.has(k))));
  if (Object.keys(values).length) member = await updateRecord(ctx, 'member', memberId, values, { reason: 'From the ID card' });
  await fileCards(ctx, scan, memberId, 'ID card', [{ object: 'member', recordId: memberId }], { expiresOn: input.expires_on ?? (scan.reading as IdReading | null)?.expires_on ?? null });
  await decided(ctx, scan, 'saved', { memberId, saved: { values } });
  return { member };
}

export async function discardScan(ctx: Ctx, scanId: string): Promise<{ ok: true }> {
  const scan = await scanFor(ctx, scanId);
  undecided(scan);
  if (scan.created_by !== ctx.user.id && !ctx.can(scan.kind === 'insurance' ? 'coverage.edit' : 'member.edit')) throw forbidden();
  await decided(ctx, scan, 'discarded', {});
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'delete', object: 'member', recordId: scan.member_id, summary: `Discarded a photo of an ${NOUN[scan.kind]}`, ip: ctx.ip, userAgent: ctx.userAgent });
  return { ok: true };
}
