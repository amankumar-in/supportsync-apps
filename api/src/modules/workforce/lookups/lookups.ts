// Licenses and certifications looked up on the official site: a person picks one credential, brings back the page, checks what was read from it and saves. Every check stays on file; the credential
// record (staff_credential) carries the newest, so reminders, clearance and the credentialing packet go on as they do. Precedent: Verifiable and Medallion (primary source check with the page kept as proof).
// Nobody checks their own. Nothing here says that a person is credentialed: the health plan decides that.
import { registerDdl } from '../../../platform/ddl.js';
import { atOnce, query } from '../../../db/client.js';
import { agencyToday } from '../../../lib/agency-date.js';
import { now } from '../../../lib/clock.js';
import type { Ctx } from '../../../lib/context.js';
import { badRequest, fieldError, forbidden, logFailure, notFound } from '../../../lib/errors.js';
import { usDay } from '../../../lib/words.js';
import { ableTo } from '../../../platform/by-role.js';
import { createRecord, updateRecord } from '../../../platform/engine.js';
import { readImage } from '../../cards/ocr.js';
import { closeTask, createTask } from '../../clinical/common.js';
import { createDocument, logAccess } from '../../documents/files.js';
import { pageImages } from '../../documents/preview.js';
import { keepUpload, readStored } from '../../documents/storage.js';
import { extractText } from '../../documents/text.js';
import { mayRead } from '../exclusions/check.js';
import type { Page } from '../exclusions/files.js';
import { fullProof, type ProofFile } from '../exclusions/proof.js';
import { credentialCheck, type LookupState } from '../exclusions/rules.js';
import { subject } from '../exclusions/check.js';
import { dayOf, daysBetween } from '../logic.js';
import { HEALTH_TYPES, INTERNAL } from '../objects-people.js';
import { isActive, loadStaff } from '../service.js';
import { CATALOG, catalogItem, likelyItem, type CatalogItem } from './catalog.js';
import { readPageWords, type PageWords } from './read-page.js';

registerDdl(
  `create table if not exists credential_check (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, credential_id uuid not null, user_id text not null, item text not null, state text not null, answer text, number text, expires_on date, done_on date,
     read_from_page jsonb not null default '[]', pages jsonb not null default '[]', checked_by text not null, checked_by_name text not null, checked_at timestamptz not null, decision text, decision_note text, decided_by text, decided_by_name text, decided_at timestamptz)`,
  `create index if not exists credential_check_credential on credential_check (agency_id, credential_id, checked_at desc)`,
  // An official address that changed since the release (Console > Upkeep).
  `create table if not exists credential_link (url text primary key, new_url text not null, changed_by_name text not null, changed_at timestamptz not null)`,
);
const own = (values: Record<string, unknown>) => ({ ...values, [INTERNAL]: true }); const SYS = { system: true } as const;
const assertManage = (ctx: Ctx) => { if (!ctx.can('credentialing.manage')) throw forbidden('You need the credentialing permission to check licenses and certifications.'); };
const assertRead = (ctx: Ctx) => { if (!mayRead(ctx)) throw forbidden('You need the credentialing permission to see licenses and certifications.'); };

/** The list as it is used now, with the addresses an Operator changed. */
export async function catalog(ctx?: Ctx): Promise<CatalogItem[]> {
  const changed = new Map((await query<{ url: string; new_url: string }>(`select url, new_url from credential_link`)).map((r) => [r.url, r.new_url]));
  return CATALOG.filter((i) => !ctx || ctx.can('workforce.hr') || !HEALTH_TYPES.includes(i.type)).map((i) => ({ ...i, links: i.links.map((l) => ({ ...l, url: changed.get(l.url) ?? l.url })) }));
}

// ---------- What is on file ----------
export type Shown = LookupState | 'expires_soon' | 'not_checked' | 'cleared_by_hr' | 'cannot_work';
interface CheckRow { id: string; credential_id: string; user_id: string; item: string; state: LookupState; answer: string | null; number: string | null; expires_on: unknown; done_on: unknown; read_from_page: string[]; pages: Array<{ id: string; name: string; mime: string }>; checked_by_name: string; checked_at: Date; decision: 'yes' | 'no' | null; decision_note: string | null; decided_by_name: string | null; decided_at: Date | null }
interface Cred { id: string; user_id: string; type: string | null; name: string; identifier: string | null; expiry_date: unknown; completed_on: unknown; license_type: string | null; license_standing: string | null; verification_status: string | null }
const SOON = 60;
export function shownState(c: Pick<Cred, 'expiry_date' | 'verification_status'>, k: Pick<CheckRow, 'state' | 'decision' | 'answer'> | undefined, today: string): Shown {
  const ends = dayOf(c.expiry_date); const late = ends !== null && ends < today;
  if (k?.decision === 'no') return 'cannot_work'; if (k?.state === 'hr_review' && !k.decision) return 'hr_review'; if (k?.state === 'not_found') return 'not_found';
  if (late || k?.state === 'expired') return 'expired'; if (!k) return 'not_checked'; if (k.state === 'missing_evidence') return 'missing_evidence';
  // Somebody changed the record after it was checked, so the check no longer speaks for it.
  if (c.verification_status !== 'verified') return 'not_checked';
  if (ends !== null && daysBetween(today, ends) <= SOON) return 'expires_soon'; return k.decision === 'yes' ? 'cleared_by_hr' : k.state;
}
const checksOf = (agencyId: string, by: { user?: string | null; credential?: string | null } = {}): Promise<CheckRow[]> => query<CheckRow>(`select * from credential_check where agency_id = $1 and ($2::text is null or user_id = $2) and ($3::uuid is null or credential_id = $3) order by checked_at desc, id`, [agencyId, by.user ?? null, by.credential ?? null]);
const credsOf = (agencyId: string, by: { user?: string | null; id?: string | null } = {}): Promise<Cred[]> => query<Cred>(`select id, user_id, type, name, identifier, expiry_date, completed_on, license_type, license_standing, verification_status from o_staff_credential where agency_id = $1 and deleted_at is null and subject = 'staff' and user_id is not null and ($2::text is null or user_id = $2) and ($3::uuid is null or id = $3) order by created_at desc`, [agencyId, by.user ?? null, by.id ?? null]);
const checkView = (k: CheckRow) => ({ id: k.id, item: k.item, state: k.state, answer: k.answer, number: k.number, expires_on: dayOf(k.expires_on), done_on: dayOf(k.done_on), read: k.read_from_page, pages: k.pages, by: k.checked_by_name, at: k.checked_at, decision: k.decision ? { result: k.decision, note: k.decision_note, by: k.decided_by_name, at: k.decided_at } : null });

export async function lookupList(ctx: Ctx) {
  assertRead(ctx); const agencyId = ctx.agency.id; const today = agencyToday(ctx); const [items, staff, creds, checks] = await Promise.all([catalog(ctx), loadStaff(agencyId), credsOf(agencyId), checksOf(agencyId)]);
  const newest = new Map<string, CheckRow>(); for (const k of checks) if (!newest.has(k.credential_id)) newest.set(k.credential_id, k); const people = staff.filter(isActive);
  return {
    today, me: ctx.user.id, mayManage: ctx.can('credentialing.manage'), items: items.map((i) => ({ ...i, source: undefined })), people: people.map((p) => ({ user_id: p.user_id, name: p.name, title: p.job_title, image: p.photo_url ?? p.image })),
    credentials: creds.filter((c) => people.some((p) => p.user_id === c.user_id) && (ctx.can('workforce.hr') || !HEALTH_TYPES.includes(String(c.type)))).map((c) => {
      const k = newest.get(c.id); return { id: c.id, user_id: c.user_id, name: c.name, type: c.type, number: c.identifier, expires_on: dayOf(c.expiry_date), done_on: dayOf(c.completed_on), item: k?.item ?? likelyItem(c), state: shownState(c, k, today), check: k ? checkView(k) : null };
    }),
  };
}
export async function lookupHistory(ctx: Ctx, credentialId: string) { assertRead(ctx); const [c] = await credsOf(ctx.agency.id, { id: credentialId }); if (!c || (HEALTH_TYPES.includes(String(c.type)) && !ctx.can('workforce.hr'))) throw notFound('Credential'); return { checks: (await checksOf(ctx.agency.id, { credential: credentialId })).map(checkView) }; }

// ---------- Reading the page ----------
export interface ReadPage extends PageWords { /** The page had words. */ readable: boolean }
async function wordsOf(page: Page): Promise<string> {
  const picture = async (data: Buffer) => (await readImage(data)).lines.map((l) => l.words.map((w) => w.text).join(' ')).join('\n');
  if (page.mime !== 'application/pdf') return picture(page.bytes);
  const text = (await extractText(page.bytes, page.mime))?.text ?? ''; if (text.trim().length > 20) return text;
  const out: string[] = []; for (const image of await pageImages(page.bytes, 2)) out.push(await picture(image)); return out.join('\n');
}
/** On our own server: no page goes to an outside company. Nothing is saved. */
export async function readPage(ctx: Ctx, userId: string, itemKey: string, page: Page): Promise<ReadPage> {
  assertManage(ctx); const item = catalogItem(itemKey); if (!item || item.kind === 'date') throw badRequest('Choose a credential.'); const who = await subject(ctx.agency.id, userId);
  const text = await wordsOf(page).catch((e) => { logFailure('Reading a license page')(e); return ''; });
  return { ...readPageWords(text, { first: who.person.first, last: who.person.last, formerNames: (who.person.formerNames ?? []).map((f) => f.last) }, item.stateLicenseType), readable: text.trim().length > 20 };
}

// ---------- Saving ----------
export interface LookupInput { userId: string; item: string; credentialId?: string | null; answer?: string | null; number?: string | null; expires?: string | null; done?: string | null; name?: string | null; clearedToStart?: boolean | null; /** Which values came from the page. */ read?: string[] }
/** Several of these can stand beside each other for one person. */
const MANY = ['train', 'other']; const GOOD: LookupState[] = ['current', 'on_file', 'done'];

async function keepPages(ctx: Ctx, credentialId: string, label: string, pages: Page[]): Promise<CheckRow['pages']> {
  const out: CheckRow['pages'] = [];
  for (const p of pages) { const kept = await keepUpload(ctx.agency.id, p.bytes, p.mime, p.name); const d = await createDocument(ctx, { ...kept, name: p.name, mime: p.mime, description: `Proof: ${label}`, kind: 'evidence', links: [{ object: 'staff_credential', recordId: credentialId }], locked: true, lockReason: 'Proof of a credential check' }); out.push({ id: d.id, name: p.name, mime: p.mime }); }
  return out;
}
/** What the newest check makes of the credential record. */
function recordValues(ctx: Ctx, item: CatalogItem, state: LookupState, v: { number: string | null; expires: string | null; done: string | null; pages: CheckRow['pages'] }) {
  const good = GOOD.includes(state);
  return { ...(v.number ? { identifier: v.number } : {}), ...(v.expires ? { expiry_date: v.expires } : {}), ...(v.done ? { completed_on: v.done } : {}), ...(v.pages[0] ? { document_id: v.pages[0].id } : {}),
    verification_status: good ? 'verified' : 'not_verified', verified_on: good ? agencyToday(ctx) : null, verified_by: good ? ctx.user.id : null, verification_source: item.kind === 'lookup' ? item.links.map((l) => new URL(l.url).hostname).join(', ').slice(0, 300) : item.kind === 'upload' ? 'Copy on file' : 'Date confirmed', ...(item.links[0] ? { lookup_url: item.links[0].url } : {}) };
}
async function follow(ctx: Ctx, credentialId: string, item: CatalogItem, userId: string, state: LookupState): Promise<void> {
  const key = `credential:${credentialId}:settle`; const words: Partial<Record<LookupState, string>> = { hr_review: 'Decide whether discipline on a license stops the work', expired: 'Follow up on an expired credential', not_found: 'Settle a credential that was not found on the official site' };
  await closeTask(ctx, key); const what = words[state]; if (!what) return; const [who] = await ableTo(ctx.agency.id, 'credentialing.manage', { prefer: ctx.user.id, not: userId }); const s = await subject(ctx.agency.id, userId);
  if (who) await createTask(ctx, { subject: what, assignee_id: who, due_date: agencyToday(ctx), priority: 'high', source: 'system', source_key: key, lines: [['Staff member', s.staff.name], ['Credential', item.label], { open: 'Open licenses and certifications', to: `/workforce/credentials?tab=lookups&credential=${credentialId}` }] });
}

export async function saveLookup(ctx: Ctx, i: LookupInput, pages: Page[]): Promise<{ id: string; state: Shown }> {
  assertManage(ctx); const item = (await catalog(ctx)).find((x) => x.key === i.item); if (!item) throw badRequest('Choose a credential.'); const agencyId = ctx.agency.id; const who = await subject(agencyId, i.userId); const today = agencyToday(ctx);
  const number = i.number?.trim() || null; const expires = i.expires || null; const done = i.done || null; const name = i.name?.trim() || null;
  const got = credentialCheck(item, { answer: i.answer, number, expires, done, name, pages: pages.length }, { today, checkerId: ctx.user.id, personId: i.userId }); if ('error' in got) throw got.field ? fieldError(got.field, got.error) : badRequest(got.error);
  if (item.type === 'background_check' && typeof i.clearedToStart !== 'boolean') throw fieldError('clearedToStart', 'Cleared to start is required.');
  const id = await atOnce(async () => {
    await query(`select pg_advisory_xact_lock(hashtextextended($1, 0))`, [`credential:${agencyId}:${i.userId}`]);
    const creds = await credsOf(agencyId, { user: i.userId }); const checks = await checksOf(agencyId, { user: i.userId }); const itemOf = (c: Cred) => checks.find((k) => k.credential_id === c.id)?.item ?? likelyItem(c);
    const found = i.credentialId ? creds.find((c) => c.id === i.credentialId) : MANY.includes(item.key) ? undefined : creds.find((c) => itemOf(c) === item.key); if (i.credentialId && !found) throw notFound('Credential');
    if (found && !MANY.includes(item.key) && found.type !== item.type && itemOf(found) !== null) throw badRequest('This record is for another credential.');
    const title = item.askName ? name! : item.label;
    const credentialId = found?.id ?? (await createRecord(ctx, 'staff_credential', own({ subject: 'staff', user_id: i.userId, type: item.type, name: title, verification_status: 'not_verified', state: item.type === 'professional_license' ? 'CA' : null, essential: item.type === 'professional_license', ...(item.license ? { license_type: item.license[0], license_standing: item.license[1] } : {}) }), SYS)).id;
    // A hold that a check of the license made ends with HR's decision alone. Checking again adds the newer page to it and lifts nothing.
    const before = checks.find((k) => k.credential_id === credentialId); const held = before?.state === 'hr_review' && before.decision !== 'yes' ? before : null; const state: LookupState = held ? 'hr_review' : got.state;
    const kept = await keepPages(ctx, credentialId, title, pages);
    await updateRecord(ctx, 'staff_credential', credentialId, own({ ...(found && item.askName ? { name: title } : {}), ...recordValues(ctx, item, state, { number, expires, done, pages: kept }), ...(found ? { type: item.type, ...(item.license ? { license_type: item.license[0], license_standing: item.license[1] } : {}) } : {}), ...(item.type === 'background_check' ? { cleared_to_start: i.clearedToStart } : {}) }), SYS);
    await query(`insert into credential_check (agency_id, credential_id, user_id, item, state, answer, number, expires_on, done_on, read_from_page, pages, checked_by, checked_by_name, checked_at, decision, decision_note, decided_by_name, decided_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)`,
      [agencyId, credentialId, i.userId, item.key, state, i.answer ?? null, number, expires, done, JSON.stringify((i.read ?? []).filter((r) => (r === 'number' && number) || (r === 'expires' && expires))), JSON.stringify(kept), ctx.user.id, ctx.user.name, now(), held?.decision ?? null, held?.decision_note ?? null, held?.decided_by_name ?? null, held?.decided_at ?? null]);
    // A looked-up NPI is also what the exclusion lists are searched with. One that is on the profile already is never replaced.
    if (item.key === 'npi' && got.state === 'current' && !who.staff.npi) { const [p] = await query<{ id: string }>(`select id from o_staff_profile where agency_id = $1 and user_id = $2 and deleted_at is null`, [agencyId, i.userId]); if (p) await updateRecord(ctx, 'staff_profile', p.id, own({ npi: number }), SYS); }
    if (!held?.decision) await follow(ctx, credentialId, item, i.userId, state); return credentialId;
  });
  return { id, state: await stateOf(ctx, id) };
}
async function stateOf(ctx: Ctx, id: string): Promise<Shown> { const [c] = await credsOf(ctx.agency.id, { id }); const [k] = await checksOf(ctx.agency.id, { credential: id }); return shownState(c!, k, agencyToday(ctx)); }

/** The page that was missing when the check was saved. What was typed then stays as it was. */
export async function addProof(ctx: Ctx, credentialId: string, pages: Page[]): Promise<{ id: string; state: Shown }> {
  assertManage(ctx); if (!pages.length) throw badRequest('Add the screenshot or PDF first.');
  await atOnce(async () => {
    const [k] = await query<CheckRow>(`select * from credential_check where agency_id = $1 and credential_id = $2 order by checked_at desc, id limit 1 for update`, [ctx.agency.id, credentialId]); if (!k) throw badRequest('Check this credential first.');
    if (k.user_id === ctx.user.id) throw badRequest('You can’t check your own credential. Another staff member must do it.'); const item = catalogItem(k.item)!; if (item.kind === 'date') throw badRequest('Only the date is kept here. No file.');
    const kept = [...k.pages, ...(await keepPages(ctx, credentialId, item.label, pages))]; const state: LookupState = k.state === 'missing_evidence' && kept.length >= item.pagesNeeded ? (item.kind === 'lookup' ? 'current' : 'on_file') : k.state;
    await query(`update credential_check set pages = $3, state = $4 where agency_id = $1 and id = $2`, [ctx.agency.id, k.id, JSON.stringify(kept), state]);
    if (!k.decision || k.decision === 'yes') await updateRecord(ctx, 'staff_credential', credentialId, own(recordValues(ctx, item, state, { number: k.number, expires: dayOf(k.expires_on), done: null, pages: kept })), SYS);
  });
  return { id: credentialId, state: await stateOf(ctx, credentialId) };
}

/** Discipline on a license: a person decides whether the staff member can do this work, and says why. */
export async function decideDiscipline(ctx: Ctx, credentialId: string, i: { result: 'yes' | 'no'; note: string }): Promise<{ id: string; state: Shown }> {
  assertManage(ctx); const note = i.note.trim(); if (!note) throw fieldError('note', 'Reason is required.');
  await atOnce(async () => {
    const [k] = await query<CheckRow>(`select * from credential_check where agency_id = $1 and credential_id = $2 order by checked_at desc, id limit 1 for update`, [ctx.agency.id, credentialId]); if (k?.state !== 'hr_review') throw badRequest('There is nothing to decide here.');
    if (k.user_id === ctx.user.id) throw badRequest('You can’t decide about your own credential. Another staff member must do it.'); const item = catalogItem(k.item)!;
    if (i.result === 'yes' && !k.number) throw badRequest(`${item.numberLabel ?? 'Number'} is missing. Check the credential again and enter it.`); if (i.result === 'yes' && k.pages.length < item.pagesNeeded) throw badRequest('Add the screenshot or PDF first.');
    const before = k.decision ? `${note}\nEarlier: ${k.decision_note} (${k.decided_by_name}, ${usDay(dayOf(k.decided_at)!)})` : note;
    await query(`update credential_check set decision = $3, decision_note = $4, decided_by = $5, decided_by_name = $6, decided_at = $7 where agency_id = $1 and id = $2`, [ctx.agency.id, k.id, i.result, before, ctx.user.id, ctx.user.name, now()]);
    await updateRecord(ctx, 'staff_credential', credentialId, own(recordValues(ctx, item, i.result === 'yes' ? 'current' : 'hr_review', { number: k.number, expires: dayOf(k.expires_on), done: null, pages: k.pages })), SYS);
    await closeTask(ctx, `credential:${credentialId}:settle`);
  });
  return { id: credentialId, state: await stateOf(ctx, credentialId) };
}

// ---------- Opening ----------
export async function openPage(ctx: Ctx, documentId: string): Promise<{ name: string; mime: string; bytes: Buffer }> {
  assertRead(ctx); const [d] = await query<{ id: string; name: string; mime: string; sha256: string }>(`select d.id, d.name, d.mime, d.sha256 from o_document d where d.agency_id = $1 and d.id = $2 and exists (select 1 from credential_check k where k.agency_id = d.agency_id and k.pages @> jsonb_build_array(jsonb_build_object('id', d.id::text)))`, [ctx.agency.id, documentId]); if (!d) throw notFound('Proof');
  await logAccess(ctx, d, 'view', 'Opened the proof of a credential'); return { name: d.name, mime: d.mime, bytes: await readStored(ctx.agency.id, d.sha256) };
}
const SHOWN: Record<Shown, string> = { current: 'Current', on_file: 'On file', done: 'Done', expired: 'Expired', expires_soon: 'Expires soon', hr_review: 'On hold for HR', not_found: 'Not found', missing_evidence: 'Missing proof', not_checked: 'Not checked', cleared_by_hr: 'Cleared by HR', cannot_work: 'Can’t work' };
/** Every credential of one person with its saved pages. TB tests, fingerprints and background checks are left out. */
export async function lookupBundle(ctx: Ctx, userId: string): Promise<{ name: string; bytes: Buffer }> {
  assertRead(ctx); const who = await subject(ctx.agency.id, userId); const today = agencyToday(ctx); const creds = await credsOf(ctx.agency.id, { user: userId }); const checks = await checksOf(ctx.agency.id, { user: userId }); const rows = []; const files: ProofFile[] = [];
  for (const c of creds) {
    if (['tb_test', 'immunization', 'fingerprint_clearance', 'background_check'].includes(String(c.type))) continue; const k = checks.find((x) => x.credential_id === c.id); const ends = dayOf(c.expiry_date);
    rows.push({ list: [c.name, c.identifier].filter(Boolean).join(', '), result: `${SHOWN[shownState(c, k, today)]}${ends ? `, expires ${usDay(ends)}` : ''}`, checked: k ? usDay(dayOf(k.checked_at)!) : '', by: k?.checked_by_name ?? '' });
    for (const p of k?.pages ?? []) { const o = await openPage(ctx, p.id); files.push({ title: o.name, mime: o.mime, bytes: o.bytes }); }
  }
  return { name: `Licenses and certifications, ${who.staff.name}.pdf`, bytes: await fullProof(ctx, who.staff.name, rows, files, 'Licenses and certifications') };
}
