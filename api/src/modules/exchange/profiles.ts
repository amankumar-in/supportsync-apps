// Loading and changing plan file setups (packaging profiles). Every change is a version: from which day it counts, who made it and why.
// A file keeps the number of the version it was read or made with. Precedent: the versioned partner profiles of an EDI gateway.
import { atOnce, query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, fieldError, ifMissing, notFound } from '../../lib/errors.js';
import { usDay } from '../../lib/words.js';
import { createRecord, getRecord, updateRecord } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { isFictionalOnly } from '../platform-console/tenant-info.js';
import { ensureLayouts } from './layouts.js';
import { asShipped } from '../workflow/store.js';
import { blankPlan, cencalStarter, checkProfile, SAMPLE_PLAN, samplePlan, statewideDefault, type FilePackaging, type Profile, type ProfileStatus } from './packaging.js';
import { FILE_KINDS, SCHEMA_VERSION, versionInForce, type FileKind } from './schema.js';
import { logEvent, todayIn } from './settings.js';

export const toProfile = (record: RecordRow | Record<string, unknown>): Profile => ({
  status: (record.status as ProfileStatus) ?? 'not_confirmed',
  confirmationRef: (record.confirmation_ref as string | null) ?? null,
  files: ((record.files ?? {}) as Profile['files']),
});
/** The setup together with the edition of the state's layout that counts for this kind of file: the one a file was made with, or today's. */
export const profileWith = (record: RecordRow, kind: FileKind, version: string): Profile => ({ ...toProfile(record), editions: { [kind]: version } });
export const editionToday = (ctx: Ctx, kind: FileKind): string => versionInForce(kind, todayIn(ctx.agency.timezone, now()));
/** Files of a plan that has not confirmed its layout are for practice only. The sample plan of a demo is complete, and what is sent to it goes nowhere. */
export const isPractice = (profile: Profile): boolean => !['confirmed', 'fictional'].includes(profile.status);

export const NOT_CONFIRMED_WARNING = 'The plan has not confirmed its file layout, so the state layout is used.';

/** Brings an untouched starting point up to date; null when there is nothing to do. */
function upgradeStarter(files: Profile['files']): Profile['files'] | null {
  const fresh = cencalStarter().files; const next = structuredClone(files); let changed = false;
  const rtf = next.ECM_RTF; if (rtf && !(rtf.extraColumns ?? []).length) { rtf.extraColumns = fresh.ECM_RTF!.extraColumns; changed = true; }
  for (const x of rtf?.extraColumns ?? []) if (!x.mutuallyAgreed && !x.proposed && x.agreementRef?.startsWith('Proposed:')) { x.proposed = true; x.agreementRef = ''; changed = true; }
  if (next.MIF && !next.MIF.authorizationNumber) { next.MIF.authorizationNumber = fresh.MIF!.authorizationNumber; changed = true; }
  for (const kind of ['MIF', 'ECM_RTF', 'OUTREACH'] as const) {
    const spec = next[kind]; if (!spec || spec.source || spec.fileName !== fresh[kind]!.fileName || !(spec.cadences ?? []).every((c) => /Form G/.test(c.basis ?? ''))) continue;
    spec.source = fresh[kind]!.source; spec.cadences = fresh[kind]!.cadences; changed = true;
  }
  return changed ? next : null;
}

/** Makes sure the agency has the DHCS reference layout, and a CenCal starting point when CenCal is one of its payers. */
export async function ensureDefaults(ctx: Ctx): Promise<void> { await ensureLayouts(); await oneAtATime(ctx, () => defaults(asShipped(ctx))); }
/** Two pages that open at the same moment would both write the next version of a setup, and one of them would fail. */
const oneAtATime = (ctx: Ctx, run: () => Promise<void>): Promise<void> => atOnce(async () => { await query('select pg_advisory_xact_lock(hashtext($1))', [`plan-file-setup:${ctx.agency.id}`]); await run(); });
async function defaults(ctx: Ctx): Promise<void> {
  await planned(ctx);
  const existing = await query<{ id: string; payer_id: string | null; is_reference: boolean | null }>(`select id, payer_id, is_reference from o_exchange_profile where agency_id = $1 and deleted_at is null`, [ctx.agency.id]);
  if (!existing.some((p) => p.is_reference)) {
    const base = statewideDefault();
    await createRecord(ctx, 'exchange_profile', {
      name: 'DHCS statewide layout', status: 'reference', version: 1, is_reference: true, schema_version: SCHEMA_VERSION, files: base.files,
      notes: 'The layout DHCS publishes for every plan. It cannot be changed. Copy it to set up a plan.',
    }, { system: true });
  }
  const cencal = await query<{ id: string; name: string }>(`select id, name from o_payer where agency_id = $1 and deleted_at is null and name ilike '%cencal%' order by created_at limit 1`, [ctx.agency.id]);
  // A setup started from an earlier starting point, still unconfirmed and untouched there, gets what was added since: the proposed
  // identity columns of the return file, the weekly file's own name, and the public document each setting comes from.
  const older = cencal[0] ? await query<{ id: string; files: Profile['files'] }>(`select id, files from o_exchange_profile where agency_id = $1 and payer_id = $2 and deleted_at is null and status = 'not_confirmed'`, [ctx.agency.id, cencal[0].id]) : [];
  for (const p of older) {
    const files = upgradeStarter(p.files ?? {}); if (files) await saveVersion(ctx, await getRecord(ctx, 'exchange_profile', p.id, { system: true }), { files }, { reason: 'Public source, weekly file name and proposed columns added by the product' });
  }
  if (cencal[0] && !existing.some((p) => p.payer_id === cencal[0]!.id)) {
    const starter = cencalStarter();
    await createRecord(ctx, 'exchange_profile', {
      name: `${cencal[0].name} files`, payer_id: cencal[0].id, status: 'not_confirmed', version: 1, schema_version: SCHEMA_VERSION, files: starter.files,
      notes: 'Started from CenCal’s published quick reference (Form G): CSV files, file names and timing. CenCal’s column headers, column order and route for the return files are not known. Ask CenCal for its current templates, then record the confirmation here.',
    }, { system: true });
  }
}

// ---------- versions ----------

export interface ProfileVersion { id: string; version: number | null; effective_on: string; reason: string; status: string; changed_by_name: string; changed_at: string; applied_at: string | null; snapshot: { name?: string; files: Profile['files']; holidays?: string[]; confirmationRef?: string | null } }
const VERSION = `id, version, to_char(effective_on, 'YYYY-MM-DD') as effective_on, reason, status, changed_by_name, changed_at, applied_at, snapshot`;
const snapshotOf = (r: RecordRow): ProfileVersion['snapshot'] => ({ name: String(r.name), files: (r.files ?? {}) as Profile['files'], holidays: (r.holidays ?? []) as string[], confirmationRef: (r.confirmation_ref as string | null) ?? null });

/** A setup made before versions were kept, or just made, gets its first version as it stands. */
async function firstVersion(ctx: Ctx, record: RecordRow, reason = 'First version'): Promise<void> {
  await query(`insert into exchange_profile_version (agency_id, profile_id, version, effective_on, reason, status, snapshot, changed_by, changed_by_name, changed_at, applied_at)
    select $1, $2, 1, $3, $4, $5, $6, $7, $8, $9, $9 where not exists (select 1 from exchange_profile_version where profile_id = $2 and version is not null) on conflict do nothing`,
    [ctx.agency.id, record.id, todayIn(ctx.agency.timezone, new Date(String(record.created_at))), reason, record.status, JSON.stringify(snapshotOf(record)), ctx.user.id, ctx.user.name, record.created_at]);
}
interface Why { reason: string; effectiveOn?: string; by?: { id: string | null; name: string }; at?: string; /** The planned change this is. */ planned?: string }
/** The one way a setup changes: the record is saved and the version written with it. */
async function saveVersion(ctx: Ctx, record: RecordRow, patch: Record<string, unknown>, why: Why): Promise<RecordRow> {
  await firstVersion(ctx, record); const version = Number(record.version ?? 1) + 1; const day = why.effectiveOn ?? todayIn(ctx.agency.timezone, now());
  const saved = await updateRecord(ctx, 'exchange_profile', record.id, { ...patch, version }, { system: true, reason: why.reason });
  const values = [ctx.agency.id, record.id, version, day, why.reason, saved.status, JSON.stringify(snapshotOf(saved)), why.by?.id ?? ctx.user.id, why.by?.name ?? ctx.user.name, why.at ?? now(), now()];
  if (why.planned) await query(`update exchange_profile_version set version = $3, status = $4, snapshot = $5, applied_at = $6 where id = $1 and agency_id = $2`, [why.planned, ctx.agency.id, version, saved.status, JSON.stringify(snapshotOf(saved)), now()]);
  else await query(`insert into exchange_profile_version (agency_id, profile_id, version, effective_on, reason, status, snapshot, changed_by, changed_by_name, changed_at, applied_at) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`, values);
  return saved;
}
export const versionsOf = (ctx: Ctx, profileId: string): Promise<ProfileVersion[]> => query<ProfileVersion>(`select ${VERSION} from exchange_profile_version where agency_id = $1 and profile_id = $2 order by version desc nulls first, changed_at desc`, [ctx.agency.id, profileId]);

/** Planned changes whose day has come. Asked whenever a setup is read, so that a file made on that day already follows them. */
export async function applyDue(ctx: Ctx): Promise<void> {
  const [due] = await query(`select 1 from exchange_profile_version where agency_id = $1 and version is null and effective_on <= $2::date limit 1`, [ctx.agency.id, todayIn(ctx.agency.timezone, now())]); if (due) await oneAtATime(ctx, () => planned(ctx));
}
async function planned(ctx: Ctx): Promise<void> {
  const due = await query<{ id: string; profile_id: string; patch: Partial<Pick<Change, 'files' | 'holidays'>>; reason: string; effective_on: string; changed_by: string | null; changed_by_name: string; changed_at: string }>(
    `select id, profile_id, patch, reason, to_char(effective_on, 'YYYY-MM-DD') as effective_on, changed_by, changed_by_name, changed_at from exchange_profile_version where agency_id = $1 and version is null and effective_on <= $2::date order by effective_on`, [ctx.agency.id, todayIn(ctx.agency.timezone, now())]);
  for (const d of due) {
    const record = await getRecord(ctx, 'exchange_profile', d.profile_id, { system: true }).catch(ifMissing(null)); if (!record) { await query(`delete from exchange_profile_version where id = $1`, [d.id]); continue; }
    await saveVersion(ctx, record, patched(record, d.patch), { reason: d.reason, effectiveOn: d.effective_on, by: { id: d.changed_by, name: d.changed_by_name }, at: d.changed_at, planned: d.id });
    await logEvent(ctx, null, 'profile_changed', `The planned change of the file setup "${String(record.name)}" counts from today.`, { profileId: d.profile_id });
  }
}
/** What a layout change does to the record: a confirmed setup that is changed is no longer what the plan confirmed. */
function patched(record: RecordRow, patch: Partial<Pick<Change, 'files' | 'holidays'>>): Record<string, unknown> {
  const files = { ...((record.files ?? {}) as Profile['files']), ...(patch.files ?? {}) }; const layout = JSON.stringify(files) !== JSON.stringify(record.files ?? {});
  return { files, ...(patch.holidays ? { holidays: patch.holidays } : {}), ...(layout && record.status === 'confirmed' ? NOT_CONFIRMED : {}) };
}
const NOT_CONFIRMED = { status: 'not_confirmed', confirmation_ref: null, confirmation_cites: null, confirmation_document_id: null, confirmed_on: null, confirmed_by: null };

// ---------- reading ----------

export async function profileForPayer(ctx: Ctx, payerId: string): Promise<RecordRow | null> {
  await ensureLayouts(); await applyDue(ctx);
  const [row] = await query<{ id: string }>(`select id from o_exchange_profile where agency_id = $1 and payer_id = $2 and deleted_at is null order by created_at limit 1`, [ctx.agency.id, payerId]);
  return row ? getRecord(ctx, 'exchange_profile', row.id, { system: true }) : null;
}

export async function requireProfile(ctx: Ctx, payerId: string, profileId?: string | null): Promise<RecordRow> {
  if (profileId) { await ensureLayouts(); await applyDue(ctx); }
  const record = profileId ? await getRecord(ctx, 'exchange_profile', profileId, { system: true }) : await profileForPayer(ctx, payerId);
  if (!record) throw badRequest('This plan has no file setup yet. Add one under Health plan file setup.');
  if (record.status === 'fictional' && !isFictionalOnly(ctx.agency)) throw badRequest('The sample plan is for demos. It is not used with real records.');
  return record;
}

// ---------- changing ----------

export type StartFrom = 'statewide' | 'blank' | 'sample' | { copy: string };
/** A new plan starts from the statewide layout, from nothing, or from another plan's setup. A demo can add the sample plan, which is complete. */
export async function createProfile(ctx: Ctx, input: { name: string; payerId?: string | null; copyFromId?: string | null; from?: StartFrom }): Promise<RecordRow> {
  await ensureDefaults(ctx); const from: StartFrom = input.from ?? (input.copyFromId ? { copy: input.copyFromId } : 'statewide'); let payerId = input.payerId ?? null; let files: Profile['files']; let status: ProfileStatus = 'not_confirmed'; let source: RecordRow | null = null; const more: Record<string, unknown> = {};
  if (from === 'sample') {
    if (!isFictionalOnly(ctx.agency)) throw badRequest('The sample plan is for demos. It is not used with real records.');
    const sample = samplePlan(); files = sample.files; status = 'fictional'; more.confirmation_ref = sample.confirmationRef;
    const [own] = await query<{ id: string }>(`select id from o_payer where agency_id = $1 and name = $2 and deleted_at is null`, [ctx.agency.id, SAMPLE_PLAN]); payerId = own?.id ?? (await createRecord(ctx, 'payer', { name: SAMPLE_PLAN, short_name: 'Sample plan', type: 'medi_cal_mcp', status: 'active', ack_window_days: 3 }, { system: true })).id;
  } else if (from === 'blank') files = blankPlan().files;
  else {
    const [row] = from === 'statewide' ? await query<{ id: string }>(`select id from o_exchange_profile where agency_id = $1 and is_reference = true and deleted_at is null limit 1`, [ctx.agency.id]) : await query<{ id: string }>(`select id from o_exchange_profile where agency_id = $1 and id = $2 and deleted_at is null and status <> 'fictional'`, [ctx.agency.id, from.copy]);
    if (!row) throw notFound('The setup to copy'); source = await getRecord(ctx, 'exchange_profile', row.id, { system: true }); files = structuredClone((source.files ?? {}) as Profile['files']);
    // Timing, agreements and public sources belong to the plan they were made with, so a copy starts without them.
    for (const kind of FILE_KINDS) { const spec = files[kind]; if (!spec) continue; spec.source = null; for (const c of spec.cadences ?? []) { c.confirmed = false; c.source = null; c.basis = ''; } spec.extraColumns = (spec.extraColumns ?? []).map((x) => ({ ...x, mutuallyAgreed: false, proposed: true, agreementRef: '' })); }
  }
  if (!payerId) throw fieldError('payerId', 'Plan is required.');
  if ((await query(`select id from o_exchange_profile where agency_id = $1 and payer_id = $2 and deleted_at is null`, [ctx.agency.id, payerId])).length) throw conflict('This plan already has a file setup. Open it to make changes.');
  const record = await createRecord(ctx, 'exchange_profile', { name: input.name, payer_id: payerId, status, schema_version: SCHEMA_VERSION, files, version: 1, copied_from_id: source?.id ?? null, ...more }, { system: true });
  const words = from === 'sample' ? 'as the sample plan' : from === 'blank' ? 'without any settings' : `as a copy of "${String(source!.name)}"`;
  await firstVersion(ctx, record, `Added ${words}`); await logEvent(ctx, null, 'profile_created', `Created the file setup "${input.name}" ${words}.`, { profileId: record.id });
  return record;
}

export interface Change { name?: string; notes?: string | null; files?: Partial<Record<FileKind, FilePackaging>>; holidays?: string[]; reason?: string | null; /** A later day plans the change; until then the setup stays as it is. */ effectiveOn?: string | null }
export async function updateProfile(ctx: Ctx, id: string, patch: Change): Promise<RecordRow> {
  await applyDue(ctx); const record = await getRecord(ctx, 'exchange_profile', id, { system: true });
  if (record.is_reference) throw badRequest('The DHCS statewide layout cannot be changed. Copy it to set up a plan.');
  const today = todayIn(ctx.agency.timezone, now()); const day = patch.effectiveOn ?? today; if (day < today) throw fieldError('effectiveOn', 'A change counts from today or later. Files already made keep the version they were made with.');
  const files = { ...((record.files ?? {}) as Profile['files']), ...(patch.files ?? {}) }; const editions = Object.fromEntries(FILE_KINDS.map((k) => [k, versionInForce(k, day)]));
  // The layout must follow the rules whatever its status; the note of where it was confirmed is checked when it is confirmed.
  const problems = checkProfile({ status: 'not_confirmed', files, editions }); if (problems.length) throw badRequest(problems[0]!);
  for (const h of patch.holidays ?? []) if (!/^\d{4}-\d{2}-\d{2}$/.test(h)) throw fieldError('holidays', 'Enter each holiday as a date.');
  const change = { ...(patch.files ? { files: patch.files } : {}), ...(patch.holidays ? { holidays: [...new Set(patch.holidays)].sort() } : {}) }; const next = patched(record, change);
  const layout = JSON.stringify(files) !== JSON.stringify(record.files ?? {}); const days = patch.holidays !== undefined && JSON.stringify(change.holidays) !== JSON.stringify(record.holidays ?? []);
  const words = { ...(patch.name !== undefined && patch.name !== record.name ? { name: patch.name } : {}), ...(patch.notes !== undefined && (patch.notes ?? null) !== (record.notes ?? null) ? { notes: patch.notes } : {}) };
  if (!layout && !days) return Object.keys(words).length ? saveVersion(ctx, record, words, { reason: patch.reason?.trim() || 'Name or notes changed' }) : record;
  const reason = patch.reason?.trim(); if (!reason) throw fieldError('reason', 'Reason is required.');
  if (day > today) {
    if ((await query(`select 1 from exchange_profile_version where profile_id = $1 and version is null`, [id])).length) throw conflict('A change is planned already. Remove it first, or change this setup from today.');
    await firstVersion(ctx, record); await query(`insert into exchange_profile_version (agency_id, profile_id, version, effective_on, reason, status, snapshot, patch, changed_by, changed_by_name, changed_at) values ($1, $2, null, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [ctx.agency.id, id, day, reason, next.status ?? record.status, JSON.stringify({ ...snapshotOf(record), files, ...(change.holidays ? { holidays: change.holidays } : {}) }), JSON.stringify(change), ctx.user.id, ctx.user.name, now()]);
    await logEvent(ctx, null, 'profile_planned', `Planned a change of the file setup "${String(record.name)}" from ${usDay(day)}: ${reason}`, { profileId: id });
    return Object.keys(words).length ? saveVersion(ctx, record, words, { reason: 'Name or notes changed' }) : record;
  }
  const saved = await saveVersion(ctx, record, { ...words, ...next }, { reason });
  await logEvent(ctx, null, 'profile_changed', `Changed the file setup "${String(saved.name)}"${layout && record.status === 'confirmed' ? '. It is no longer marked as confirmed by the plan' : ''}. Reason: ${reason}`, { profileId: id, version: saved.version });
  return saved;
}
export async function dropPlanned(ctx: Ctx, id: string): Promise<void> {
  const gone = await query<{ reason: string }>(`delete from exchange_profile_version where agency_id = $1 and profile_id = $2 and version is null returning reason`, [ctx.agency.id, id]); if (!gone.length) throw notFound('Planned change');
  await logEvent(ctx, null, 'profile_planned', `Removed the planned change: ${gone[0]!.reason}`, { profileId: id });
}

export interface Confirmation { confirmationRef: string; /** How the plan delivers and takes files: part of what it confirms (PROG-044). */ deliveryRoute?: string | null; confirmedOn?: string | null; /** The plan's letter, email or template, filed with the setup. */ documentId?: string | null; /** Or the document it stands in, with its date or page. */ cites?: string | null; /** The plan's word on each proposed column. */ columns?: Partial<Record<FileKind, Record<string, 'agreed' | 'left_out'>>>; /** The plan also confirmed the dates. */ timing?: boolean }
export async function confirmProfile(ctx: Ctx, id: string, input: Confirmation): Promise<RecordRow> {
  await applyDue(ctx); const record = await getRecord(ctx, 'exchange_profile', id, { system: true });
  if (record.is_reference) throw badRequest('The DHCS statewide layout is a reference and is not confirmed by a plan.'); if (record.status === 'fictional') throw badRequest('The sample plan is made up, so no plan can confirm it.');
  const cites = input.cites?.trim() || null; if (!input.documentId && !cites) throw fieldError('documentId', 'Attach what the plan sent, or name the document it stands in.'); if (input.documentId) await getRecord(ctx, 'document', input.documentId);
  const today = todayIn(ctx.agency.timezone, now()); if (input.confirmedOn && input.confirmedOn > today) throw fieldError('confirmedOn', 'The confirmation date cannot be in the future.');
  const files = structuredClone((record.files ?? {}) as Profile['files']); const ref = input.confirmationRef.trim();
  for (const kind of FILE_KINDS) {
    const spec = files[kind]; if (!spec) continue;
    if (spec.enabled === false) { spec.extraColumns = (spec.extraColumns ?? []).filter((x) => x.mutuallyAgreed); continue; }
    spec.extraColumns = (spec.extraColumns ?? []).flatMap((x) => { const say = input.columns?.[kind]?.[x.header]; if (x.mutuallyAgreed) return [x.agreementRef?.trim() ? x : { ...x, agreementRef: ref }]; if (say === 'left_out') return []; const { proposed: _, ...rest } = x; return [say === 'agreed' ? { ...rest, mutuallyAgreed: true, agreementRef: ref } : x]; });
    if (input.timing) for (const c of spec.cadences ?? []) c.confirmed = true;
  }
  const problems = checkProfile({ status: 'confirmed', confirmationRef: ref, files, editions: Object.fromEntries(FILE_KINDS.map((k) => [k, editionToday(ctx, k)])) }); if (problems.length) throw badRequest(problems[0]!);
  const saved = await saveVersion(ctx, record, { files, status: 'confirmed', ...(input.deliveryRoute ? { delivery_route: input.deliveryRoute } : {}), confirmation_ref: ref, confirmation_cites: cites, confirmation_document_id: input.documentId ?? null, confirmed_on: input.confirmedOn ?? today, confirmed_by: ctx.user.id }, { reason: `Confirmed by the plan: ${ref}` });
  await logEvent(ctx, null, 'profile_confirmed', `Recorded that the plan confirmed the file setup "${String(saved.name)}": ${ref}${cites ? ` (${cites})` : ''}`, { profileId: id, version: saved.version });
  return saved;
}

export async function unconfirmProfile(ctx: Ctx, id: string, reason: string): Promise<RecordRow> {
  const record = await getRecord(ctx, 'exchange_profile', id, { system: true }); if (record.status !== 'confirmed') return record; if (!reason.trim()) throw fieldError('reason', 'Reason is required.');
  const saved = await saveVersion(ctx, record, NOT_CONFIRMED, { reason: reason.trim() });
  await logEvent(ctx, null, 'profile_unconfirmed', `Marked the file setup "${String(saved.name)}" as not confirmed. Reason: ${reason.trim()}`, { profileId: id });
  return saved;
}
