// Takes a record in, whatever the format, works out whose it is, and puts it in the review list. A file is matched without a
// person only when a number that names one member (our record number or the Medi-Cal ID) and the birth date both agree.
// Anything less waits for staff to confirm the member.
import { matchKey } from '../../db/tags.js';
import { query } from '../../db/client.js';
import { openTags } from '../../db/scope.js';
import { zonedTime } from '../clinical/rules.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { assertCan, personId } from '../../lib/context.js';
import { badRequest, conflict, HttpError } from '../../lib/errors.js';
import { count } from '../../lib/words.js';
import { getRecord } from '../../platform/engine.js';
import { chosenMember } from '../../platform/lookup-purposes.js';
import type { RecordRow } from '../../platform/types.js';
import { memberCandidates } from '../../routes/crm.js';
import { closeTask, createTask, logEvent, notify, sysCreate, sysUpdate, todayOf } from '../clinical/common.js';
import { createDocumentFromBuffer } from '../documents/files.js';
import { assertClean, cleanName, keepUpload, readBlob, sha256Of } from '../documents/storage.js';
import { part2Arrived } from '../security/part2-mode.js';
import { fileMatchedResults } from './file-results.js';
import { DOCUMENT_NAMES, readCcda, readCcr, type Zoned } from './ccda-read.js';
import { readFhir } from './fhir.js';
import { looksLikeHl7, readHl7 } from './hl7.js';
import { OBJECT_OF, type Person, type Summary } from './model.js';
import { categoryOf } from './sensitivity.js';
import { resolveExchange } from './settings.js';
import './tables.js';

export const RECORD = 'outside_record';
export type Format = 'ccda' | 'ccr' | 'fhir' | 'hl7';
export const zonedFor = (timezone: string): Zoned => (iso) => zonedTime(iso.slice(0, 10), iso.slice(11, 16), timezone).toISOString();
const MIME: Record<Format, { mime: string; ext: string }> = { ccda: { mime: 'application/xml', ext: 'xml' }, ccr: { mime: 'application/xml', ext: 'xml' }, fhir: { mime: 'application/fhir+json', ext: 'json' }, hl7: { mime: 'text/plain', ext: 'hl7' } };

/** Text in the encoding the file says it uses; most senders write UTF-8, some older ones Windows-1252. */
export function decode(data: Buffer): string {
  if (data[0] === 0xff && data[1] === 0xfe) return data.subarray(2).toString('utf16le');
  const named = /encoding=["']([\w-]+)["']/i.exec(data.subarray(0, 200).toString('latin1'))?.[1]?.toLowerCase();
  if (named && ['iso-8859-1', 'windows-1252', 'us-ascii'].includes(named)) return new TextDecoder('windows-1252').decode(data);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(data); } catch { return new TextDecoder('windows-1252').decode(data); }
}

export function readAny(data: Buffer, timezone: string): { format: Format; summaries: Summary[] } {
  if (data.subarray(0, 5).toString('latin1') === '%PDF-') throw badRequest('A PDF can’t be imported as a record. Add it to the member’s documents.');
  if (data.includes(0) && !(data[0] === 0xff && data[1] === 0xfe)) throw badRequest('This file is not a health record. Choose a C-CDA, CCR, FHIR or HL7 file.');
  const text = decode(data).replace(/^\uFEFF/, ''); const start = text.trimStart(); const zoned = zonedFor(timezone);
  if (looksLikeHl7(text)) return { format: 'hl7', summaries: readHl7(text, zoned).map((m) => m.summary) };
  if (start.startsWith('{')) return { format: 'fhir', summaries: [readFhir(text, zoned)] };
  if (/<(\w+:)?ClinicalDocument[\s>]/.test(start)) return { format: 'ccda', summaries: [readCcda(text, zoned)] };
  if (/<(\w+:)?ContinuityOfCareRecord[\s>]/.test(start)) return { format: 'ccr', summaries: [readCcr(text, zoned)] };
  throw badRequest('This file is not a health record. Choose a C-CDA, CCR, FHIR or HL7 file.');
}

// ---------- Whose record is it ----------

export interface Suggestion { id: string; number: string; name: string; date_of_birth: string | null; city: string | null; phone: string | null; reasons: string[]; score: number; same: { name: boolean; dob: boolean; id: boolean } }
const flat = (v: unknown) => String(v ?? '').trim().toLowerCase().normalize('NFKD').replace(/[^a-z0-9]/g, '');

interface MemberFacts { id: string; number: string; first_name: string; last_name: string; dob: string | null; cin: string | null; plan_member_id: string | null; city: string | null; phone: string | null }
const facts = (ctx: Ctx, where: string, values: unknown[]) => query<MemberFacts>(`select id, number, first_name, last_name, to_char(date_of_birth, 'YYYY-MM-DD') as dob, cin, plan_member_id, city, phone from o_member where agency_id = $1 and deleted_at is null and ${where} limit 20`, [ctx.agency.id, ...values]);
const idsOf = (p: Person) => p.ids.map((i) => i.value.trim().toUpperCase()).filter((v) => v.length >= 4);
const compare = (m: MemberFacts, p: Person) => ({ name: flat(m.last_name) === flat(p.last_name) && flat(m.first_name) === flat(p.first_name), dob: Boolean(p.date_of_birth) && m.dob === p.date_of_birth, id: idsOf(p).some((v) => [m.number, m.cin, m.plan_member_id].some((x) => x?.toUpperCase() === v)) });

/** A result that names our order number, with that member's name and birth date, is about that member: three facts that agree. */
async function byOurOrder(ctx: Ctx, s: Summary): Promise<{ id: string; how: string } | null> {
  const p = s.person; const numbers = [...new Set(s.entries.filter((e) => e.kind === 'result').map((e) => String(e.data.order_number ?? '')).filter(Boolean))];
  if (!p?.date_of_birth || !numbers.length) return null;
  const rows = await query<{ member_id: string }>(`select distinct member_id from o_clinical_order where agency_id = $1 and deleted_at is null and number = any($2)`, [ctx.agency.id, numbers]);
  if (rows.length !== 1) return null;
  const [m] = await facts(ctx, 'id = $2', [rows[0]!.member_id]); const same = m ? compare(m, p) : null;
  return same?.name && same.dob ? { id: m!.id, how: 'Our order number, the same name and birth date' } : null;
}

/** The one member this is about for certain, or nobody. */
export async function certainMember(ctx: Ctx, p: Person | null): Promise<{ id: string; how: string } | null> {
  if (!p?.date_of_birth || !idsOf(p).length) return null;
  const hits = (await facts(ctx, `(upper(number) = any($2) or cin__match = any($3) or plan_member_id__match = any($4))`, [idsOf(p), idsOf(p).map((v) => matchKey(ctx.agency.id, 'cin', v)), idsOf(p).map((v) => matchKey(ctx.agency.id, 'plan_member_id', v))])).filter((m) => m.dob === p.date_of_birth);
  return hits.length === 1 && flat(hits[0]!.last_name) === flat(p.last_name) ? { id: hits[0]!.id, how: 'Same ID number, birth date and last name' } : null;
}
export async function suggestions(ctx: Ctx, p: Person | null): Promise<Suggestion[]> {
  if (!p || !ctx.can('member.view')) return [];
  const medi = p.ids.find((i) => i.kind === 'medi_cal')?.value ?? null;
  const found = await memberCandidates(ctx, { first_name: p.first_name, last_name: p.last_name, date_of_birth: p.date_of_birth, cin: medi, phone: p.phone ?? null });
  const rows = await facts(ctx, `(id = any($2::uuid[]) or upper(number) = any($3) or plan_member_id__match = any($4))`, [found.map((f) => f.id), idsOf(p), idsOf(p).map((v) => matchKey(ctx.agency.id, 'plan_member_id', v))]);
  return rows.map((m) => { const f = found.find((x) => x.id === m.id); const same = compare(m, p); return { id: m.id, number: m.number, name: `${m.first_name} ${m.last_name}`, date_of_birth: m.dob, city: f?.open === false ? null : m.city, phone: f?.open === false ? null : m.phone, same, score: Math.max(f?.score ?? 0, same.id ? 90 : 0), reasons: (f?.reasons ?? ['Same record number']).map((x) => (x === 'Same name and date of birth' && !same.name ? 'Similar name and same date of birth' : x)) }; }).sort((a, b) => b.score - a.score).slice(0, 8);
}

// ---------- Receiving ----------

export interface Incoming { data: Buffer; fileName: string; memberId?: string | null; connection?: { id: string; name: string } | null; /** Every entry is restricted, because the whole file is. */ restricted?: boolean }

/** Reads and keeps a file. `ctx` is the person uploading, or the system for a connected system. Returns one record per person and message. */
export async function receiveRecord(ctx: Ctx, input: Incoming): Promise<{ records: RecordRow[]; repeated: boolean }> {
  if (!input.connection) assertCan(ctx, `${RECORD}.create`);
  if (!input.data.length) throw badRequest('This file is empty.');
  const hash = sha256Of(input.data);
  const [again] = await query<{ id: string; number: string }>(`select id, number from o_outside_record where agency_id = $1 and sha256 = $2 and deleted_at is null and status <> 'discarded' order by created_at limit 1`, [ctx.agency.id, hash]);
  if (again) {
    if (input.connection) return { records: [await getRecord(ctx, RECORD, again.id, { system: true })], repeated: true };
    throw conflict(`This file was already received as ${again.number}.`);
  }
  await assertClean(input.data); const { format, summaries } = readAny(input.data, ctx.agency.timezone); const kept = await keepUpload(ctx.agency.id, input.data, MIME[format].mime);
  if (input.memberId) await getRecord(ctx, 'member', input.memberId);
  const records: RecordRow[] = [];
  for (const s of summaries) records.push(await keepSummary(ctx, s, format, kept.sha256, input));
  return { records, repeated: false };
}

async function keepSummary(ctx: Ctx, s: Summary, format: Format, sha256: string, input: Incoming): Promise<RecordRow> {
  const warnings = [...s.warnings]; const sure = await certainMember(ctx, s.person) ?? await byOurOrder(ctx, s); let member = sure?.id ?? null; let how = sure?.how ?? null;
  if (input.memberId && member !== input.memberId) {
    const [m] = await facts(ctx, 'id = $2', [input.memberId]); const same = s.person ? compare(m!, s.person) : null;
    // Uploaded from a member's chart: it goes there when name and birth date agree. Otherwise staff look at it first.
    if (!member && same?.name && same.dob) { member = input.memberId; how = 'Uploaded in this member’s chart, same name and birth date'; }
    else warnings.unshift(member ? 'The ID number on this record belongs to a different member than the chart it was uploaded in.' : s.person ? 'The name or birth date on this record does not match the member it was uploaded for.' : 'The record does not say who it is about.');
    if (sure && sure.id !== input.memberId) { member = null; how = null; }
  }
  if (!s.person) warnings.push('The record does not name a person.');
  const name = [s.person?.first_name, s.person?.last_name].filter(Boolean).join(' ');
  const made = await sysCreate(ctx, RECORD, {
    status: 'unmatched', title: (DOCUMENT_NAMES[s.title] ?? s.title).slice(0, 250), sender: s.sender?.slice(0, 250) ?? null, author: s.author?.slice(0, 200) ?? null, format, document_date: s.date, received_at: now().toISOString(), via: input.connection ? 'connection' : 'upload',
    received_by: input.connection ? null : ctx.user.id, connection: input.connection?.name.slice(0, 160) ?? null, person_name: name.slice(0, 200) || null, person_dob: s.person?.date_of_birth ?? null, person: s.person, outside_id: s.outside_id?.slice(0, 300) ?? null, sha256,
    file_name: cleanName(input.fileName), mime: MIME[format].mime, warnings: [...new Set(warnings)], items: s.entries.length, to_review: s.entries.filter((e) => OBJECT_OF[e.kind]).length,
  });
  const PROTECTED = ['sud_part2', 'sud_other', 'hiv', 'reproductive_health', 'gender_affirming_care', 'genetic', 'minor_consent_service'];
  for (const [i, e] of s.entries.entries()) await query(`insert into outside_item (agency_id, record_id, position, kind, entry, restricted) values ($1,$2,$3,$4,$5,$6)`, [ctx.agency.id, made.id, i, e.kind, JSON.stringify(e), input.restricted === true || PROTECTED.includes(categoryOf(e))]);
  if (s.entries.some((e) => categoryOf(e) === 'sud_part2')) await part2Arrived(ctx);
  if (member) return confirmMember(ctx, String(made.id), member, how!, true);
  const owner = await reviewerFor(ctx, null);
  await sysUpdate(ctx, RECORD, String(made.id), { owner_user_id: owner });
  await createTask(ctx, { subject: 'Find the member that an outside record belongs to', short: 'Match the outside record', lines: [['Outside record', String(made.number)]], assignee_id: owner, due_date: todayOf(ctx), source: 'Outside records', source_key: `${RECORD}:${made.id}:match` });
  return getRecord(ctx, RECORD, String(made.id), { system: true });
}

/** The member's care manager when they may review, else the person named in settings, else the uploader or the first person who may. */
async function reviewerFor(ctx: Ctx, memberId: string | null): Promise<string | null> {
  const may = await query<{ user_id: string }>(`select m.user_id from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.status = 'active' and 'outside_record.edit' = any(held_permissions(m.agency_id, m.user_id)) order by m.created_at`, [ctx.agency.id]);
  const [m] = memberId ? await query<{ care_manager_id: string | null }>(`select care_manager_id from o_member where agency_id = $1 and id = $2`, [ctx.agency.id, memberId]) : [];
  return [m?.care_manager_id, resolveExchange(ctx.agency.settings).owner_id, ctx.user.id].find((id) => id && may.some((p) => p.user_id === id)) ?? may[0]?.user_id ?? null;
}

export async function assertOpenRecord(ctx: Ctx, id: string): Promise<RecordRow> {
  assertCan(ctx, `${RECORD}.edit`);
  const r = await getRecord(ctx, RECORD, id);
  if (['done', 'discarded'].includes(String(r.status))) throw conflict('This record was already reviewed or discarded.');
  return r;
}

export async function confirmMember(ctx: Ctx, id: string, memberId: string, how: string, bySystem = false): Promise<RecordRow> {
  const r = bySystem ? await getRecord(ctx, RECORD, id, { system: true }) : await assertOpenRecord(ctx, id);
  if (r.member_id) throw conflict('The member is already confirmed. Undo the match first.');
  if (!bySystem) await chosenMember(ctx, memberId, 'document', id);
  const data = await readBlob(ctx.agency.id, String(r.sha256)); const items = await query<{ restricted: boolean }>(`select restricted from outside_item where agency_id = $1 and record_id = $2`, [ctx.agency.id, id]);
  // The file as received is filed on the member. It is sensitive when any entry in it is.
  const file = { name: `${r.title}${r.sender ? `, ${r.sender}` : ''}.${MIME[r.format as Format].ext}`.replace(/[\\/:]/g, '-'), mime: String(r.mime), category: 'clinical', memberId, links: [{ object: RECORD, recordId: id }], sensitive: items.some((i) => i.restricted), documentDate: (r.document_date as string | null) ?? null, source: 'outside_record', text: `${r.title} ${r.sender ?? ''} ${r.number}` };
  // The same file came in as a restricted record of the prior system: the copy is as closed as that one.
  const [prior] = await openTags('inherit', () => query<{ restricted: boolean; tags: string[] | null }>(`select restricted, sensitive_tags as tags from o_legacy_record where agency_id = $1 and member_id = $2 and sha256 = $3 and restricted and deleted_at is null limit 1`, [ctx.agency.id, memberId, r.sha256]));
  const doc = await createDocumentFromBuffer(ctx, data, { ...file, sensitive: file.sensitive || Boolean(prior), sensitiveTags: (prior?.tags ?? undefined) as never });
  const owner = await reviewerFor(ctx, memberId);
  const saved = await sysUpdate(ctx, RECORD, id, { member_id: memberId, status: 'review', document_id: doc.id, matched_by: bySystem ? null : ctx.user.id, matched_at: now().toISOString(), matched_how: how.slice(0, 300), owner_user_id: owner }, 'Member confirmed');
  await closeTask(ctx, `${RECORD}:${id}:match`);
  // Results of our own orders go to them now; the rest of the record waits for review.
  const results = await fileMatchedResults(ctx, saved);
  if (results.filed || results.warnings.length) {
    const [left] = await query<{ n: number }>(`select count(*)::int as n from outside_item where agency_id = $1 and record_id = $2 and state = 'open' and kind = any($3)`, [ctx.agency.id, id, Object.keys(OBJECT_OF)]);
    const all = !results.warnings.length && !left!.n;
    const after = await sysUpdate(ctx, RECORD, id, { to_review: left!.n, warnings: [...new Set([...((saved.warnings as string[] | null) ?? []), ...results.warnings])], ...(all ? { status: 'done' } : {}) }, results.filed ? `${count(results.filed, 'result', 'results')} filed with the order` : undefined);
    if (all) { await logEvent(ctx, RECORD, after, 'update', `Results filed with their orders: ${how}`); return after; }
    Object.assign(saved, after);
  }
  const stay = await query(`select 1 from outside_item where agency_id = $1 and record_id = $2 and kind = 'stay' limit 1`, [ctx.agency.id, id]); const urgent = stay.length > 0 && r.format === 'hl7';
  await createTask(ctx, { subject: urgent ? 'Review the hospital notice' : !Number(saved.to_review) ? 'Read the outside record' : `Review ${count(Number(saved.to_review), 'entry', 'entries')} of the outside record`, short: urgent ? 'Review the hospital notice' : !Number(saved.to_review) ? 'Read the outside record' : 'Review the outside record', lines: [['Outside record', String(r.number)]], priority: urgent ? 'high' : 'normal', assignee_id: owner, due_date: todayOf(ctx), member_id: memberId, source: 'Outside records', source_key: `${RECORD}:${id}:review` });
  if (urgent) await notify(ctx, owner, 'A hospital notice arrived', 'Open it to see what is needed.', `/clinical/outside-records/${id}`);
  await logEvent(ctx, RECORD, saved, 'update', bySystem ? `Matched to the member: ${how}` : 'Member confirmed by staff');
  return saved;
}

/** Undoes a match while nothing has gone into the chart. The filed copy leaves the member's documents. */
export async function undoMatch(ctx: Ctx, id: string, reason: string): Promise<RecordRow> {
  const r = await assertOpenRecord(ctx, id); if (!r.member_id) throw badRequest('No member is confirmed for this record.');
  const used = await query(`select 1 from outside_item where agency_id = $1 and record_id = $2 and target_id is not null and state in ('added','updated') limit 1`, [ctx.agency.id, id]);
  if (used.length) throw conflict('Entries from this record are already in the chart. Correct those entries first.');
  await query(`update outside_item set state = 'open', object = null, target_id = null, reason = null, decided_by = null, decided_at = null where agency_id = $1 and record_id = $2`, [ctx.agency.id, id]);
  if (r.document_id) await sysUpdate(ctx, 'document', String(r.document_id), { member_id: null, sensitive: true }, reason);
  await closeTask(ctx, `${RECORD}:${id}:review`); const owner = await reviewerFor(ctx, null);
  await createTask(ctx, { subject: 'Find the member that an outside record belongs to', short: 'Match the outside record', lines: [['Outside record', String(r.number)]], assignee_id: owner, due_date: todayOf(ctx), source: 'Outside records', source_key: `${RECORD}:${id}:match` });
  return sysUpdate(ctx, RECORD, id, { member_id: null, status: 'unmatched', document_id: null, matched_by: null, matched_at: null, matched_how: null, owner_user_id: owner }, reason);
}

export async function discardRecord(ctx: Ctx, id: string, reason: string): Promise<RecordRow> {
  const r = await assertOpenRecord(ctx, id);
  const used = await query(`select 1 from outside_item where agency_id = $1 and record_id = $2 and state in ('added','updated') limit 1`, [ctx.agency.id, id]);
  if (used.length) throw conflict('Entries from this record are already in the chart. Finish the review instead.');
  await closeTask(ctx, `${RECORD}:${id}:match`); await closeTask(ctx, `${RECORD}:${id}:review`);
  return sysUpdate(ctx, RECORD, String(r.id), { status: 'discarded', discard_reason: reason, reviewed_by: personId(ctx), reviewed_at: now().toISOString() }, reason);
}
export const notFoundRecord = () => new HttpError(404, 'not_found', 'Outside record not found.');
