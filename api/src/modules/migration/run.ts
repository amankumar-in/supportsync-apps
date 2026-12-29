// Runs of a migration. A trial run does everything a real run does inside one database transaction that is taken back at the end,
// so its results are the real results and nothing of it stays. A real run saves row by row, can be paused, and can be run again:
// a record that is already here and did not change is left alone. Nothing reacts to an imported record: no task, message, deadline
// or claim. What the software cannot decide goes to the review queue. Precedents: Salesforce sandbox loads and Bulk API jobs; PL-223, PL-224, PL-228.
import { sealedJson, sealedObject } from '../../platform/sealed-tables.js';
import { getObject } from '../../platform/registry.js';
import { matchKey } from '../../db/tags.js';
import { atOnce, outside, query, rehearse, rehearseStep, rehearsing } from '../../db/client.js';
import { inAgency } from '../../db/scope.js';
import { settleAgency } from '../../platform/facts.js';
import { dayOfValue } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, HttpError, logFailure, notFound } from '../../lib/errors.js';
import { tableOf } from '../../platform/ddl.js';
import { createRecord, deleteRecord, resolveObject, updateRecord } from '../../platform/engine.js';
import type { FieldDef } from '../../platform/types.js';
import { keepBuffer, keepUpload, sha256Of } from '../documents/storage.js';
import { splitMoment, toIsoDay } from '../imports/detect.js';
import { cellOf, findLinked, RowReader, type ColumnMap, keptRecord } from '../imports/rows.js';
import { systemCtx } from '../workflow/store.js';
import { postOpenings, takeBackOpenings } from '../billing/opening-balances.js';
import { closePrior } from './prior-tags.js';
import { currentFiles, raise, stagedBytes, stagedTable, warnPrivacy } from './files.js';
import { fieldsOf, latestMapping, sheetKey, staffNames, systemOf } from './mapping.js';
import { log, openProject, reach, loadProject, type FileRow, type Mapping, type Project, type Reason, type SheetMap, usDay } from './tables.js';
import { TARGETS, targetOf } from './targets.js';
import { loadOwn, OWN_EXPORT, ownKind, type OwnTable } from './own-export.js';
import { every, type Job, inBackground } from '../../lib/jobs.js';
import { leaving } from '../../lib/leaving.js';

export type Mode = 'dry' | 'real' | 'delta'; export type ResultState = 'created' | 'updated' | 'unchanged' | 'quarantined' | 'held' | 'skipped' | 'failed';
export const RESULT_STATES: ResultState[] = ['created', 'updated', 'unchanged', 'quarantined', 'held', 'skipped', 'failed'];
export interface Run { id: string; agency_id: string; project_id: string; wave_id: string | null; number: number; mode: Mode; status: 'running' | 'paused' | 'done' | 'cancelled' | 'failed' | 'undoing' | 'rolled_back'; mapping_version: number; files: Array<{ id: string; name: string; sha256: string; version: number }>; counts: Record<string, Partial<Record<ResultState, number>>>; cursor: { unit?: number; row?: number; done?: number; total?: number }; missing: Array<{ object: string; external_id: string }>; problem: string | null; started_by: string; started_by_name: string; started_at: Date; finished_at: Date | null; rolled_back_at: Date | null; rolled_back_by_name: string | null; rollback_reason: string | null; rollback_result: { removed: number; restored: number; kept: Array<{ object: string; record_id: string; added?: boolean; name?: string | null; why: string }> } | null }
export interface Decision { do: 'link' | 'create' | 'skip' | 'export' | 'release' | 'take' | 'keep'; id?: string | null; reason?: string | null; sensitivity?: string | null; row?: string }
export interface Candidate { id: string; name: string; reasons: string[] }
interface Result { file_id: string; n: number; object: string; external_id: string | null; member_key: string | null; state: ResultState; reason: string | null; detail: string | null; record_id: string | null; before: Record<string, unknown> | null }
interface Made { action: string; record_id: string; saved: { in: Record<string, unknown>; out: Record<string, unknown> }; row_hash: string }
interface Unit { sheet: SheetMap; file: FileRow; order: number[]; headers: string[]; rows: string[][]; fields: FieldDef[]; all: FieldDef[]; reader: RowReader }
/** “Same Medi-Cal ID (CIN), phone number, name and date of birth” from the single reasons. */
const whyAlike = (list: string[]): string => { const all = [...new Set(list)]; const same = all.filter((r) => r.startsWith('Same ')).map((r, i) => (i ? r.slice(5) : r)); return [same.join(', '), ...all.filter((r) => !r.startsWith('Same '))].filter(Boolean).join('. '); };
interface W { ctx: Ctx; p: Project; run: Run; m: Mapping; dry: boolean; units: Unit[]; seen: Map<string, ResultState>; items: Map<string, { reason: Reason; decision: Decision | null }>; docs: Map<string, FileRow[]>; used: Set<string> }

const tidy = (v: unknown): string => JSON.stringify(v ?? null);
const hashOf = (v: unknown) => sha256Of(JSON.stringify(v));

// ---------- Starting ----------

/** One prior system is imported by one migration. A second one would add every visit and case again, because each migration knows only its own rows. What stayed after a rollback stops nothing: it is found by its ID. */
export async function oneProject(agencyId: string, system: string, not: string | null = null): Promise<void> { const [x] = await query<{ name: string }>(`select p.name from mig_project p where p.agency_id = $1 and lower(trim(p.source_system)) = lower(trim($2)) and ($3::uuid is null or p.id <> $3) and exists (select 1 from mig_record r join mig_run u on u.id = r.run_id where r.project_id = p.id and u.status <> 'rolled_back') limit 1`, [agencyId, system, not]); if (x) throw conflict(`Records from ${system} are already imported by the migration “${x.name}”. Import later exports there, or roll its runs back first.`); }
export async function startRun(ctx: Ctx, projectId: string, mode: Mode, waveId: string | null = null): Promise<Run> {
  const p = await openProject(ctx, projectId, { lead: true }); if (p.closed_at) throw conflict('This migration is closed.'); const m = await latestMapping(p.id, true); if (!m) throw badRequest('Publish the field mapping first.'); const newer = await latestMapping(p.id); if (newer!.version > m.version) throw badRequest(`Version ${newer!.version} of the mapping is a draft. Publish it first.`);
  const files = (await currentFiles(p.id, waveId)).filter((f) => f.kind !== 'document'); if (!files.some((f) => f.kind === 'table')) throw badRequest('There is no spreadsheet to import.');
  if ((await query(`select 1 from mig_run where project_id = $1 and status in ('running', 'paused', 'undoing')`, [p.id])).length) throw conflict('Another run is in progress.');
  const open = (await staffNames(p)).filter((s) => !s.user_id); if (open.length) throw badRequest(`${open.length} staff ${open.length === 1 ? 'name is' : 'names are'} not matched yet: ${open.slice(0, 3).map((s) => s.source).join(', ')}.`);
  if (mode !== 'dry') { if (!(await query(`select 1 from mig_run where project_id = $1 and mode = 'dry' and status = 'done' and mapping_version = $2`, [p.id, m.version])).length) throw badRequest(`Do a trial run with version ${m.version} of the mapping first.`); }
  if (mode !== 'dry') await oneProject(p.agency_id, p.source_system, p.id);
  if (mode !== 'dry') { const stop = await query<{ title: string }>(`select title from mig_exception where project_id = $1 and critical and state = 'open' order by created_at`, [p.id]); if (stop.length) throw badRequest(`${stop.length} critical ${stop.length === 1 ? 'exception is' : 'exceptions are'} open: ${stop.slice(0, 3).map((e) => e.title).join('; ')}. Approvers must decide on them before anything is imported.`); }
  if (mode === 'delta' && !(await query(`select 1 from mig_run where project_id = $1 and mode <> 'dry' and status = 'done'`, [p.id])).length) throw badRequest('Import the full export before a later one.');
  const [r] = await query<Run>(`insert into mig_run (agency_id, project_id, wave_id, number, mode, status, mapping_version, files, started_by, started_by_name, started_at) values ($1,$2,$3,(select coalesce(max(number), 0) + 1 from mig_run where project_id = $2),$4,'running',$5,$6,$7,$8,$9) returning *`,
    [p.agency_id, p.id, waveId, mode, m.version, JSON.stringify(files.map((f) => ({ id: f.id, name: f.name, sha256: f.sha256, version: f.version }))), ctx.user.id, ctx.user.name, now()]);
  await log(ctx, p.id, 'run', `Run ${r!.number}, ${mode === 'dry' ? 'trial' : mode === 'delta' ? 'changes only' : 'import'}`); await reach(p.id, 'rehearsal'); kick(); return r!;
}
export async function controlRun(ctx: Ctx, projectId: string, runId: string, step: 'pause' | 'resume' | 'cancel'): Promise<Run> {
  const p = await openProject(ctx, projectId, { lead: true }); const r = await runOf(p.id, runId); if (step === 'pause' && r.mode === 'dry') throw badRequest('A trial run cannot be paused. Cancel it instead.'); const from = { pause: ['running'], resume: ['paused'], cancel: ['running', 'paused'] }[step]; if (!from.includes(r.status)) throw conflict('This run has already ended.');
  const [s] = await query<Run>(`update mig_run set status = $2, lease_until = null, finished_at = case when $2 = 'cancelled' then $3 end where id = $1 and status = $4 returning *`, [r.id, { pause: 'paused', resume: 'running', cancel: 'cancelled' }[step], now(), r.status]); if (!s) throw conflict('This run just changed. Refresh and try again.'); await log(ctx, p.id, `${step}_run`, `Run ${r.number}`); if (step === 'resume') kick(); return s;
}
export async function runOf(projectId: string, id: string): Promise<Run> { const [r] = await query<Run>(`select * from mig_run where id = $1 and project_id = $2`, [id, projectId]); if (!r) throw notFound('Run'); return r; }

// ---------- Preparing ----------

async function prepare(run: Run): Promise<W> {
  const ctx = await systemCtx(run.agency_id); const p = await loadProject(run.agency_id, run.project_id); const [m] = await query<Mapping>(`select * from mig_mapping where project_id = $1 and version = $2`, [p.id, run.mapping_version]); const files = await currentFiles(p.id, run.wave_id); const units: Unit[] = [];
  for (const file of files) {
    if (file.kind !== 'table') continue; const sheet = m!.content.sheets.find((s) => s.file_name === sheetKey(file)); if (!sheet) continue; const t = await stagedTable(p.agency_id, file); const fields = await fieldsOf(p.agency_id, sheet.object); const amends = sheet.columns.find((c) => c.field === 'amends_id'); const idx = t.rows.map((_, i) => i);
    // An amendment follows its original, wherever it stands in the file.
    const late = (i: number) => Number(Boolean(amends && cellOf(amends, (c) => t.rows[i]![file.headers.indexOf(c)] ?? ''))); units.push({ sheet, file, headers: file.headers, rows: t.rows, order: idx.sort((a, b) => late(a) - late(b) || a - b), fields, all: (await resolveObject(p.agency_id, sheet.object)).fields, reader: new RowReader({ ...ctx, agency: { ...ctx.agency, timezone: p.source_zone } }, new Map(fields.map((f) => [f.key, f])), sheet.columns, systemOf(p)) });
  }
  units.sort((a, b) => TARGETS[a.sheet.object]!.order - TARGETS[b.sheet.object]!.order || a.file.name.localeCompare(b.file.name));
  const docs = new Map<string, FileRow[]>(); for (const f of files) if (f.kind === 'document') for (const k of [f.name, f.folder ? `${f.folder}/${f.name}` : f.name]) docs.set(k.toLowerCase(), [...(docs.get(k.toLowerCase()) ?? []).filter((x) => x.id !== f.id), f]);
  const items = new Map((await query<{ object: string; external_id: string; reason: Reason; decision: Decision | null; state: string }>(`select object, external_id, reason, decision, state from mig_item where project_id = $1`, [p.id])).map((i) => [`${i.object}|${i.external_id}|${i.reason}`, { reason: i.reason, decision: i.state === 'decided' ? i.decision : null }]));
  const seen = new Map((await query<{ object: string; external_id: string; state: ResultState }>(`select object, external_id, state from mig_result where run_id = $1 and external_id is not null`, [run.id])).map((r) => [`${r.object}|${r.external_id}`, r.state]));
  // A file that a row names is not a loose one, also when the row itself has to wait.
  const w: W = { ctx, p, run, m: m!, dry: run.mode === 'dry', units, seen, items, docs, used: new Set() };
  for (const u of units) if (u.sheet.object === 'legacy_record' && u.sheet.special.file) for (const r of u.rows) for (const f of docsOf(w, r[u.headers.indexOf(u.sheet.special.file)] ?? '')) w.used.add(f.id);
  return w;
}

// ---------- One row ----------

type Outcome = Omit<Result, 'file_id' | 'n' | 'object' | 'external_id' | 'member_key'>;
const out = (state: ResultState, more: Partial<Outcome> = {}): Outcome => ({ state, reason: null, detail: null, record_id: null, before: null, ...more });
class Stop extends Error { constructor(readonly outcome: Outcome) { super(outcome.detail ?? outcome.state); } }

async function item(w: W, u: { file: Pick<FileRow, 'id'> }, n: number, object: string, ext: string, reason: Reason, detail: string, more: { critical?: boolean; restricted?: boolean; candidates?: Candidate[] } = {}): Promise<Outcome> {
  const write = () => query(`insert into mig_item (agency_id, project_id, number, object, external_id, reason, detail, critical, restricted, file_id, n, candidates, owner_id, first_seen, last_run) values ($1,$2,(select coalesce(max(number), 0) + 1 from mig_item where project_id = $2),$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
    on conflict (project_id, object, external_id, reason) do update set detail = excluded.detail, candidates = excluded.candidates, file_id = excluded.file_id, n = excluded.n, last_run = excluded.last_run, restricted = excluded.restricted, state = case when mig_item.state = 'released' then 'open' else mig_item.state end`,
    [w.p.agency_id, w.p.id, object, ext, reason, detail.slice(0, 500), Boolean(more.critical), Boolean(more.restricted), u.file.id, n, JSON.stringify(more.candidates ?? []), more.restricted ? w.p.approvers.privacy ?? null : w.p.lead_id, now(), w.run.id]);
  // A candidate that exists only in the rehearsal is gone after it, so only records people can open are offered.
  if (rehearsing()) { const ids = (more.candidates ?? []).map((c) => c.id); const real = ids.length ? new Set((await outside(() => query<{ id: string }>(`select id from ${tableOf(object)} where id = any($1::uuid[])`, [ids]))).map((r) => r.id)) : new Set<string>(); more.candidates = (more.candidates ?? []).map((c) => (real.has(c.id) ? c : { ...c, id: '', name: `${c.name} (same export)` })); await outside(write); } else await write();
  return out('quarantined', { reason, detail });
}
const decided = (w: W, object: string, ext: string, reason: Reason): Decision | null => w.items.get(`${object}|${ext}|${reason}`)?.decision ?? null;

async function row(w: W, u: Unit, i: number): Promise<Result> {
  const { sheet, file } = u; const object = sheet.object; const cells = u.rows[i]!; const cell = (c: string) => cells[u.headers.indexOf(c)] ?? ''; const special = (k: keyof SheetMap['special']) => (sheet.special[k] ? cell(sheet.special[k]!).trim() : ''); const ext = special('external_id');
  const memberMap = sheet.columns.find((c) => c.field === 'member_id'); const member = object === 'member' ? ext : memberMap ? cellOf(memberMap, cell) : ''; const done = (o: Outcome): Result => ({ file_id: file.id, n: i + 1, object, external_id: ext || null, member_key: member || null, ...o });
  if (cells.every((c) => !c.trim())) return done(out('skipped', { reason: 'empty', detail: 'The row is empty.' })); if (!ext) return done(out('failed', { reason: 'no_id', detail: 'ID in prior system is empty.' }));
  const key = `${object}|${ext}`; if (w.seen.has(key)) return done(out('skipped', { reason: 'duplicate_row', detail: 'The same ID is in the export twice.' }));
  let o: Outcome;
  try { o = await step(w, u, i, ext, { cell, special }); } catch (e) { if (e instanceof Stop) o = e.outcome; else if (e instanceof HttpError) o = out('failed', { reason: 'refused', detail: e.message.slice(0, 500) }); else { console.error('Migration row failed', w.run.id, object, e); o = out('failed', { reason: 'error', detail: 'This row could not be saved.' }); } }
  w.seen.set(key, o.state); return done(o);
}

async function step(w: W, u: Unit, i: number, ext: string, read: { cell: (c: string) => string; special: (k: keyof SheetMap['special']) => string }): Promise<Outcome> {
  const { ctx, p } = w; const { sheet, file } = u; const object = sheet.object; const target = TARGETS[object]!; const n = i + 1; const hold = (reason: Reason, detail: string, more?: Parameters<typeof item>[7]) => item(w, u, n, object, ext, reason, detail, more);
  if (['legacy_claim', 'legacy_open_item'].includes(object) && !(p.billing.legacy_on && p.billing.approved_by)) return out('skipped', { reason: 'billing_off', detail: 'The billing approver has not approved the import of billing history.' });
  for (const [k, item_] of w.items) if (k.startsWith(`${object}|${ext}|`) && item_.decision?.do === 'skip') return out('skipped', { reason: 'decided', detail: item_.decision.reason ?? 'Excluded by a user.' });
  // Work about a person waits until it is settled who the person is; a person this migration already imported is settled, whatever else is asked about them. The same ID can still lead to somebody from an import before, and the visit would stand with one person while the review asks who it is.
  for (const key of target.parents) { const map = sheet.columns.find((c) => c.field === key); const field = u.fields.find((f) => f.key === key); if (!map || field?.type !== 'lookup') continue; const text = cellOf(map, read.cell); const state = text ? w.seen.get(`${field.ref}|${text}`) : undefined; if (state && !['created', 'updated', 'unchanged'].includes(state) && !(await query(`select 1 from mig_record where project_id = $1 and object = $2 and external_id = $3`, [p.id, field.ref, text])).length) return out('held', { reason: 'parent', detail: `${field.label} ${text} was not imported yet.` }); }
  const { data, issues } = await u.reader.read(read.cell);
  for (const x of issues) {
    const map = sheet.columns.find((c) => c.field === x.field)!; const field = u.fields.find((f) => f.key === x.field)!; const text = cellOf(map, read.cell);
    if (field.type === 'lookup' && target.parents.includes(field.key)) {
      return hold(object === 'legacy_record' ? 'orphan' : 'inaccessible', `${field.label} ${text || '(empty)'} is not in the export.`);
    }
    if (object === 'legacy_record' && field.key === 'sensitivity') { if (decided(w, object, ext, 'restriction')?.do === 'release') continue; return hold('restriction', `The label “${text}” is not matched to a sensitivity.`, { restricted: true, critical: true }); }
    if ((field.type === 'picklist' || field.type === 'multipicklist' || field.type === 'lookup') && p.settings.unmatched === 'quarantine') { const d = decided(w, object, ext, 'value'); if (d?.do === 'create') continue; return hold('value', x.message); }
    throw badRequest(x.message);
  }
  if (target.parents.includes('member_id') && !data.member_id && object !== 'task') return hold(object === 'legacy_record' ? 'orphan' : 'inaccessible', 'The row names no member.');
  const extra = await prepareData(w, u, n, ext, data, read, hold);
  const [made] = await query<Made>(`select action, record_id, saved, row_hash from mig_record where agency_id = $1 and object = $2 and external_id = $3 and project_id = $4`, [p.agency_id, object, ext, p.id]); if (made) made.record_id = await keptRecord(p.agency_id, object, made.record_id); const rowHash = hashOf([data, extra.hash]); const dates = { created: read.special('created') || undefined, modified: read.special('modified') || undefined };
  if (made) {
    const current = await raw(object, made.record_id, p.agency_id); if (!current) return out('skipped', { reason: 'removed_here', detail: 'The record was deleted here after it was imported.', record_id: made.record_id }); if (made.row_hash === rowHash) return out('unchanged', { record_id: made.record_id });
    return change(w, u, n, ext, made, data, current, rowHash, dates, extra, hold);
  }
  let link: string | null = null; const said = decided(w, object, ext, 'identity');
  // Known by its ID: kept when an earlier import was rolled back, because people had worked on it. It is the same record, never a second one.
  const known = said?.do ? null : await knownById(w, object, ext); if (known) link = known;
  if (target.identity && !link) {
    if (said?.do === 'link' && said.id) link = said.id; else if (said?.do !== 'create') {
      link = await strong(w, object, data); if (!link) { const { findDuplicates } = await import('../../routes/crm.js'); const found = (await findDuplicates(ctx, object, data)).filter((c) => c.reasons.some((r) => (object === 'organization' ? /name|NPI|tax/i : /^same (medi|medicare|social)|name/i).test(r))).slice(0, 5); if (found.length) return hold('identity', whyAlike(found.flatMap((c) => c.reasons)), { critical: object === 'member', candidates: found.map((c) => ({ id: c.id, name: c.name, reasons: c.reasons })) }); }
    }
  }
  const reason = why(w, file, n);
  if (link) {
    // A record that is already here keeps what it says. The export only fills what is empty.
    const current = await raw(object, link, p.agency_id); if (!current) throw badRequest('The record chosen for this row no longer exists.'); const fill = Object.fromEntries(Object.entries(object.startsWith('legacy_') ? {} : data).filter(([k]) => empty(valueOf(current, k)))); const before = pick(current, Object.keys(fill)); if (Object.keys(fill).length) await updateRecord(ctx, object, link, { ...fill, ...MARK }, { system: true, quiet: true, incomplete: true, reason });
    await remember(w, u, n, ext, link, 'linked', data, rowHash, dates, []); return out('updated', { record_id: link, before, detail: known ? 'Already imported with the same ID' : 'Linked to an existing record' });
  }
  const missing = u.all.filter((f) => f.required && !f.readOnly && f.type !== 'autonumber' && empty(data[f.key])).map((f) => f.key);
  // What nobody wrote down stays empty: a default of today's forms is not a fact of the old record.
  const blank = Object.fromEntries(u.all.filter((f) => !f.required && !f.readOnly && f.default !== undefined && data[f.key] === undefined).map((f) => [f.key, null]));
  const id = String((await createRecord(ctx, object, { ...blank, ...data, ...extra.data, ...(['coverage', 'authorization'].includes(object) ? { imported_unverified: true } : {}), ...MARK }, { system: true, quiet: true, incomplete: true, reason })).id);
  if (object === 'episode' && data.stage === 'closed' && !data.closed_on) { await query(`update o_episode set closed_on = null where id = $1`, [id]); missing.push('closed_on'); }
  if (object === 'legacy_record' && !w.dry) await closePrior(p.agency_id, id);
  await remember(w, u, n, ext, id, 'created', data, rowHash, dates, missing); await extra.after?.(id); if (extra.original) await summaryOf(w, extra.original, String(data.member_id ?? ''), extra.data.restricted === true); return out('created', { record_id: id });
}
const MARK = { [Symbol.for('supportsync.system_write')]: true };
const empty = (v: unknown) => v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length);
const why = (w: W, f: Pick<FileRow, 'name'>, n: number) => `Imported from prior system: run ${w.run.number}, ${f.name}, row ${n + 1}`;
const raw = async (object: string, id: string, agencyId: string) => (await query<Record<string, unknown>>(`select * from ${tableOf(object)} where id = $1 and agency_id = $2 and deleted_at is null`, [id, agencyId]))[0] ?? null;
const valueOf = (r: Record<string, unknown>, k: string) => (k in r ? r[k] : (r.custom as Record<string, unknown> | null)?.[k]); const pick = (r: Record<string, unknown>, keys: string[]) => Object.fromEntries(keys.map((k) => [k, valueOf(r, k) ?? null]));

/** The only way two people are joined without a person: every field of the key the project set agrees with exactly one member. */
async function knownById(w: W, object: string, ext: string): Promise<string | null> {
  const [x] = await query<{ record_key: string }>(`select record_key from import_external_id where agency_id = $1 and object = $2 and system = $3 and external_id = $4`, [w.p.agency_id, object, systemOf(w.p), ext]); if (!x) return null;
  const id = await keptRecord(w.p.agency_id, object, x.record_key); return (await raw(object, id, w.p.agency_id)) ? id : null;
}
const SEALED = (k: string) => getObject('member')?.fields.some((f) => f.key === k && f.sealed === true) ?? false;
async function strong(w: W, object: string, data: Record<string, unknown>): Promise<string | null> {
  const keys = object === 'member' ? w.p.settings.strong_key : []; if (!keys.length || keys.some((k) => empty(data[k])) || !keys.some((k) => ['cin', 'mbi', 'ssn', 'plan_member_id'].includes(k))) return null;
  const rows = await query<{ id: string }>(`select id from o_member t where agency_id = $1 and deleted_at is null and ${keys.map((k, i) => (SEALED(k) ? `t."${k}__match" = $${i + 2}` : `upper(t."${k}"::text) = upper($${i + 2})`)).join(' and ')} and not exists (select 1 from mig_record r where r.project_id = $${keys.length + 2} and r.record_id = t.id) limit 2`, [w.p.agency_id, ...keys.map((k) => (SEALED(k) ? matchKey(w.p.agency_id, k, String(data[k])) : String(data[k]))), w.p.id]); return rows.length === 1 ? rows[0]!.id : null;
}

async function remember(w: W, u: { file: FileRow; sheet: { object: string } }, n: number, ext: string, id: string, action: string, data: Record<string, unknown>, rowHash: string, dates: Record<string, string | undefined>, missing: string[]): Promise<void> {
  const object = u.sheet.object; const now_ = await raw(object, id, w.p.agency_id); const saved = { in: data, out: pick(now_ ?? {}, Object.keys(data)) };
  // What was brought in is kept, encrypted, to compare the next export with. An authorization stays readable, unless its record is tagged: the units used before are added up from it (reconcile.ts).
  await query(`insert into mig_record (agency_id, project_id, object, external_id, record_id, run_id, file_id, n, mapping_version, row_hash, saved, source_dates, missing, action, imported_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,case when $16 then ss_seal_json($11::jsonb, $1) else $11::jsonb end,$12,$13,$14,$15)
    on conflict (agency_id, project_id, object, external_id) do update set run_id = excluded.run_id, file_id = excluded.file_id, n = excluded.n, mapping_version = excluded.mapping_version, row_hash = excluded.row_hash, saved = excluded.saved, source_dates = excluded.source_dates, record_id = excluded.record_id`,
    [w.p.agency_id, w.p.id, object, ext, id, w.run.id, u.file.id, n, w.run.mapping_version, rowHash, object === 'authorization' ? JSON.stringify(saved) : sealedJson(w.p.agency_id, saved), JSON.stringify(dates), missing, action, now(), Boolean((now_?.sensitive_tags as string[] | null | undefined)?.length)]);
  await query(`insert into import_external_id (agency_id, object, system, external_id, record_key, created_at) values ($1,$2,$3,$4,$5,$6) on conflict (agency_id, object, system, external_id) do update set record_key = excluded.record_key`, [w.p.agency_id, object, systemOf(w.p), ext, id, now()]);
}

type Hold = (reason: Reason, detail: string, more?: { critical?: boolean; restricted?: boolean; candidates?: Candidate[] }) => Promise<Outcome>;
interface Extra { data: Record<string, unknown>; hash: unknown; after?: (id: string) => Promise<void>; original?: FileRow }
/** What each kind of record needs besides its fields: the original of a signed note, the calendar of a visit, the open item of a claim. */
async function prepareData(w: W, u: Unit, n: number, ext: string, data: Record<string, unknown>, read: { special: (k: keyof SheetMap['special']) => string }, hold: Hold): Promise<Extra> {
  const { p, ctx } = w; const object = u.sheet.object; const stop = async (o: Promise<Outcome>): Promise<never> => { throw new Stop(await o); };
  const person = async (name: string) => (name ? (await query<{ user_id: string | null }>(`select user_id from mig_staff where project_id = $1 and source = $2`, [p.id, name]))[0]?.user_id ?? null : null);
  if (object === 'calendar_event') {
    const { duration, ...d } = data; if (typeof d.start_at !== 'string') throw badRequest('Start date and time is required.'); const end = d.end_at ?? (duration ? new Date(new Date(d.start_at).getTime() + Number(duration) * 60_000).toISOString() : null); if (!end) throw badRequest('End date and time, or a duration, is required.'); delete data.duration;
    const { ensurePersonalCalendar } = await import('../scheduling/access.js'); const staff = typeof d.staff_id === 'string' ? d.staff_id : p.lead_id; const [has] = await query<{ id: string }>(`select id from o_calendar where agency_id = $1 and staff_id = $2 and type = 'personal' and deleted_at is null limit 1`, [p.agency_id, staff]); const calendar = has?.id ?? (await ensurePersonalCalendar(ctx, staff)).id;
    // The old system reminds people until the change of system, and the past reminds nobody.
    const silent = !p.cutover_on || d.start_at.slice(0, 10) < p.cutover_on; return { data: { kind: 'appointment', title: 'Appointment', calendar_id: calendar, end_at: end, organizer_id: null, ...(silent ? { use_default_reminders: false, reminders: [] } : { use_default_reminders: true }) }, hash: end };
  }
  if (object === 'legacy_claim') {
    const author = read.special('author'); const status = String(data.status ?? 'open'); const balance = Number(data.balance ?? 0);
    return { data: { rendering_name: author || null, rendering_user_id: data.rendering_user_id ?? (await person(author)), as_of: p.billing.as_of ?? dayOfValue(p.source_zone, u.file.uploaded_at), source_system: p.source_system, external_id: ext, status }, hash: author, after: async (id) => { if (!['open', 'denied', 'partly_paid'].includes(status) && balance <= 0) return; await createRecord(ctx, 'legacy_open_item', { type: status === 'denied' ? 'denial' : status === 'open' ? 'claim' : 'balance', status: 'open', member_id: data.member_id, payer_id: data.payer_id ?? null, legacy_claim_id: id, reference: String(data.claim_number ?? ext), service_date: data.service_date ?? null, amount: balance || data.billed || null, reason: data.denial_reason ?? null, source: { system: p.source_system, external_id: ext, run: w.run.number } }, { system: true, quiet: true, incomplete: true, reason: why(w, u.file, n) }); } };
  }
  if (object === 'legacy_open_item') return { data: { reference: String(data.reference ?? ext), source: { system: p.source_system, external_id: ext, run: w.run.number } }, hash: null };
  if (object !== 'legacy_record') return { data: {}, hash: null };

  // ---- a signed note or document: its original is kept exactly as it came ----
  const label = read.special('label'); const type = String(data.type ?? 'document'); let sensitivity = typeof data.sensitivity === 'string' ? data.sensitivity : null; const said = decided(w, object, ext, 'restriction');
  if (said?.do === 'release' && said.sensitivity) sensitivity = said.sensitivity;
  // "Not restricted" is never assumed: a label nobody matched, and a kind of record the privacy approver named, wait for that person.
  if (!sensitivity && (label || p.settings.sensitive_types.includes(type))) await stop(hold('restriction', label ? `The label “${label}” is not matched to a sensitivity.` : 'This kind of record may be restricted and has no label.', { restricted: true, critical: true }));
  // An amendment is at least as restricted as the record it amends.
  const [first] = data.amends_id && (!sensitivity || sensitivity === 'none') ? await query<{ sensitivity: string }>(`select sensitivity from o_legacy_record where agency_id = $1 and id = $2 and restricted`, [p.agency_id, data.amends_id]) : []; if (first?.sensitivity && first.sensitivity !== 'none') sensitivity = first.sensitivity;
  const name = read.special('file'); const found = docsOf(w, name);
  if (!found.length) { const bad = name ? (await query<{ problem: string }>(`select problem from mig_file where project_id = $1 and kind = 'unreadable' and lower(name) = lower($2) and replaced_by is null limit 1`, [p.id, name.split(/[\\/]/).at(-1)]))[0] : null; await stop(hold(bad ? 'unreadable' : 'missing_original', bad ? `${name}: ${bad.problem}` : name ? `The original “${name}” is not in the export.` : 'The export names no original for this record.', { restricted: Boolean(sensitivity && sensitivity !== 'none'), critical: true })); }
  // Who wrote it and who signed it should be one person. A co-signature or a member's own signature on a consent is a matter for a person to look at.
  const wrote = read.special('author'); const evidence = String(data.signature_evidence ?? ''); if (type !== 'consent' && wrote && signedByOther(wrote, evidence) && decided(w, object, ext, 'signature')?.do !== 'create') await stop(hold('signature', `The author is ${wrote}. The signature reads “${evidence}”.`, { critical: true, restricted: Boolean(sensitivity && sensitivity !== 'none') }));
  if (found.length > 1) await stop(hold('orphan', `${found.length} files in the export are named “${name}”.`, { critical: true }));
  const f = found[0]!; const author = read.special('author'); return { hash: [f.sha256, author, label, sensitivity], original: f, data: { ...(await originalOf(w, f)).data, type, title: data.title ?? f.name, author_name: author || null, author_user_id: await person(author), sensitivity: sensitivity ?? 'none', restricted: Boolean(sensitivity && sensitivity !== 'none'), source_label: label || null, needs_review: type === 'consent', source_system: p.source_system, external_id: ext, source_created: read.special('created') || null, source_modified: read.special('modified') || null, position: data.amends_id ? (await query(`select 1 from o_legacy_record where amends_id = $1 and deleted_at is null`, [data.amends_id])).length + 1 : null, signed: data.signed ?? Boolean(data.signed_on) } };
}
/** True when the signature names a person, and nothing of the author's name is in it. */
export function signedByOther(author: string, evidence: string): boolean { const flat = (s: string) => s.normalize('NFKD').toLowerCase().replace(/[^a-z ]/g, ' '); const named = /\bby\s+(?!member|patient|client)([A-Z][\p{L}.'’-]+(?:\s+[A-Z][\p{L}.'’-]+)+)/u.exec(evidence); if (!named) return false; const words = flat(author).split(/\s+/).filter((x) => x.length > 1); const signer = new Set(flat(named[1]!).split(/\s+/)); return words.length > 0 && !words.some((x) => signer.has(x)); }
const isSummary = (f: Pick<FileRow, 'mime'>, data: Buffer) => f.mime === 'application/xml' && /<(\w+:)?(ClinicalDocument|ContinuityOfCareRecord)[\s>]/.test(data.subarray(0, 4000).toString('utf8'));
/** A C-CDA or CCR is kept as it is and also goes to the outside records queue, where a clinician accepts or rejects each entry. Nothing reaches the chart by itself. */
async function summaryOf(w: W, f: FileRow, memberId: string, restricted = false): Promise<void> {
  if (w.dry || f.mime !== 'application/xml' || !memberId) return; const data = await stagedBytes(w.p.agency_id, f); if (!isSummary(f, data)) return; const { receiveRecord } = await import('../health-exchange/receive.js');
  await receiveRecord(w.ctx, { data, fileName: f.name, memberId, connection: { id: w.p.id, name: w.p.source_system }, restricted }).catch(async (e: Error) => { await log(w.ctx, w.p.id, 'summary_failed', e.message, f.name); const { raise } = await import('./files.js'); await raise(w.p.id, `summary:${f.id}`, `The entries of the health summary ${f.name} could not be read`, false); });
}
/** The member a health summary names for certain: same ID number, birth date and last name. */
async function namedBy(w: W, f: FileRow): Promise<string | null> {
  if (f.mime !== 'application/xml') return null; const data = await stagedBytes(w.p.agency_id, f); if (!isSummary(f, data)) return null; const { certainMember, readAny } = await import('../health-exchange/receive.js');
  // A file that cannot be read names nobody; a failed look-up is a fault and stops the step.
  let person: Parameters<typeof certainMember>[1] = null; try { person = readAny(data, w.ctx.agency.timezone).summaries[0]?.person ?? null; } catch { return null; }
  return (await certainMember(w.ctx, person))?.id ?? null;
}
/** Copies an original out of staging into the agency's own store, where it stays. A trial run only reads it. */
async function originalOf(w: W, f: FileRow): Promise<{ data: Record<string, unknown> }> {
  const data = await stagedBytes(w.p.agency_id, f); let text: string | null = null;
  if (!w.dry) { await keepUpload(w.p.agency_id, data, f.mime ?? 'application/octet-stream'); const { extractText } = await import('../documents/text.js'); text = (await extractText(data, f.mime ?? ''))?.text ?? null; }
  return { data: { file_name: f.name, mime: f.mime, size: f.size, pages: f.pages, sha256: f.sha256, text_layer: text } };
}

/** The export says something new about a record that is already here. */
async function change(w: W, u: Unit, n: number, ext: string, made: Made, data: Record<string, unknown>, current: Record<string, unknown>, rowHash: string, dates: Record<string, string | undefined>, extra: Extra, hold: Hold): Promise<Outcome> {
  const { ctx, p } = w; const object = u.sheet.object; const reason = why(w, u.file, n); const fresh = Object.keys(data).filter((k) => tidy(data[k]) !== tidy(made.saved.in[k])); const edited = fresh.filter((k) => tidy(valueOf(current, k)) !== tidy(made.saved.out[k]) && tidy(valueOf(current, k)) !== tidy(data[k]));
  if (object === 'legacy_record' && extra.original && extra.original.sha256 !== current.sha256) {
    // A signed original is never replaced. The new file is a later version beside it.
    const id = String((await createRecord(ctx, object, { ...data, ...extra.data, version: Number(current.version ?? 1) + 1, ...MARK }, { system: true, quiet: true, incomplete: true, reason })).id); if (!w.dry) await closePrior(p.agency_id, id, (current.sensitive_tags as string[] | null) ?? []); if (current.restricted && !extra.data.restricted) await query(`update o_legacy_record set restricted = true where agency_id = $1 and id = $2`, [p.agency_id, id]); await updateRecord(ctx, object, made.record_id, { replaced_by_id: id, ...MARK }, { system: true, quiet: true, incomplete: true, reason }); await remember(w, u, n, ext, id, 'version', data, rowHash, dates, []); return out('created', { record_id: id, detail: 'A later version of the original' });
  }
  const said = decided(w, object, ext, 'conflict'); const settled = said?.row === rowHash ? said : null;
  if (edited.length && !settled) { const label = (k: string) => u.fields.find((f) => f.key === k)?.label ?? k; return hold('conflict', `${edited.map(label).join(', ')} changed in the prior system and here.`, { candidates: [{ id: made.record_id, name: rowHash, reasons: edited }] }); }
  const take = fresh.filter((k) => !edited.includes(k) || settled?.do === 'take'); const patch = { ...Object.fromEntries(take.map((k) => [k, data[k]])), ...(object === 'legacy_claim' || object === 'legacy_record' ? extra.data : {}) }; if (object === 'legacy_record' && current.restricted) patch.restricted = true; /* Only the privacy officer takes a restriction off, never a later export. */ const before = pick(current, Object.keys(patch));
  if (Object.keys(patch).length) await updateRecord(ctx, object, made.record_id, { ...patch, ...MARK }, { system: true, quiet: true, incomplete: true, reason }); if (object === 'legacy_record' && !w.dry) await closePrior(p.agency_id, made.record_id); await remember(w, u, n, ext, made.record_id, made.action, data, rowHash, dates, []);
  if (object === 'legacy_claim' && ['paid', 'void', 'written_off'].includes(String(data.status))) for (const x of await query<{ id: string }>(`select id from o_legacy_open_item where agency_id = $1 and legacy_claim_id = $2 and status <> 'resolved' and deleted_at is null`, [p.agency_id, made.record_id])) await updateRecord(ctx, 'legacy_open_item', x.id, { status: 'resolved', outcome: data.status === 'paid' ? 'paid' : 'written_off' }, { system: true, quiet: true, reason });
  return out(take.length || Object.keys(patch).length ? 'updated' : 'unchanged', { record_id: made.record_id, before });
}

// ---------- After the rows ----------

/** Files that no row names. A folder or file name may say whose they are; the rest wait for a person. */
async function looseFiles(w: W): Promise<Result[]> {
  const done: Result[] = []; const files = await currentFiles(w.p.id, w.run.wave_id); const rule = pattern(w.p.settings.file_pattern);
  for (const f of files) {
    if (f.kind === 'table' || w.used.has(f.id)) continue; const ext = `file:${f.folder ? `${f.folder}/` : ''}${f.name}`; const base = { file_id: f.id, n: 0, object: 'legacy_record', external_id: ext }; const said = [decided(w, 'legacy_record', ext, 'orphan'), decided(w, 'legacy_record', ext, 'unreadable')].find(Boolean);
    if (said?.do === 'skip') { done.push({ ...base, member_key: null, ...out('skipped', { reason: 'decided', detail: said.reason ?? 'Excluded by a user.' }) }); continue; }
    if (f.kind === 'unreadable') { done.push({ ...base, member_key: null, ...(await item(w, { file: f }, 0, 'legacy_record', ext, 'unreadable', f.problem ?? 'The file could not be read.', { critical: true })) }); continue; }
    const hit = rule?.exec(`${f.folder ? `${f.folder}/` : ''}${f.name}`)?.groups; let member = said?.do === 'link' ? said.id ?? null : null; if (!member && hit?.member) member = (await findLinked(w.ctx, 'member', hit.member.trim(), systemOf(w.p))).id; if (!member) member = await namedBy(w, f);
    if (!member) { done.push({ ...base, member_key: hit?.member ?? null, ...(await item(w, { file: f }, 0, 'legacy_record', ext, 'orphan', hit?.member ? `Member ${hit.member} is not in the export.` : 'No record in the export refers to this file.')) }); continue; }
    const hash = hashOf([f.sha256, member]); const [made] = await query<Made>(`select * from mig_record where agency_id = $1 and project_id = $2 and object = 'legacy_record' and external_id = $3`, [w.p.agency_id, w.p.id, ext]); if (made?.row_hash === hash) { done.push({ ...base, member_key: hit?.member ?? null, ...out('unchanged', { record_id: made.record_id }) }); continue; }
    const data = { member_id: member, type: 'document', title: hit?.title?.trim() || f.name, ...(hit?.date ? { service_date: toIsoDay(hit.date, 'mdy', now().getUTCFullYear()) } : {}) }; const id = String((await createRecord(w.ctx, 'legacy_record', { ...data, ...(await originalOf(w, f)).data, version: made ? 2 : 1, source_system: w.p.source_system, external_id: ext, ...MARK }, { system: true, quiet: true, incomplete: true, reason: why(w, f, 0) })).id);
    if (made) { const old = await raw('legacy_record', made.record_id, w.p.agency_id); if (!w.dry) await closePrior(w.p.agency_id, id, (old?.sensitive_tags as string[] | null) ?? []); if (old?.restricted) await query(`update o_legacy_record set restricted = true where agency_id = $1 and id = $2`, [w.p.agency_id, id]); }
    if (made) await updateRecord(w.ctx, 'legacy_record', made.record_id, { replaced_by_id: id, ...MARK }, { system: true, quiet: true, incomplete: true }); await remember(w, { file: f, sheet: { object: 'legacy_record' } }, 0, ext, id, 'created', data, hash, {}, []); await summaryOf(w, f, member); done.push({ ...base, member_key: hit?.member ?? null, ...out('created', { record_id: id }) });
  }
  return done;
}
/** "{member}/{date} {title}.pdf" as a pattern for folder and file names. */
export function pattern(rule: string | null): RegExp | null { if (!rule?.includes('{member}')) return null; const p = rule.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{(member|date|title|type)\}/g, (_m, k: string) => (k === 'date' ? '(?<date>\\d{1,4}[-_.]\\d{1,2}[-_.]\\d{1,4})' : `(?<${k}>[^/]+?)`)); try { return new RegExp(`^(?:.*/)?${p}(?:\\.[a-z0-9]+)?$`, 'i'); } catch { return null; } }

/** Visits the old system calls documented or billed must have their signed note in the export. No placeholder is made for one that is gone. */
async function missingNotes(w: W): Promise<void> {
  const field = (u: Unit, key: string) => u.sheet.columns.find((c) => c.field === key); const text = (u: Unit, r: string[], c?: ColumnMap) => (c ? cellOf(c, (x) => r[u.headers.indexOf(x)] ?? '') : ''); const day = (v: string, c?: ColumnMap) => toIsoDay(splitMoment(v).day, c?.date_order ?? null, now().getUTCFullYear() + 20) ?? ''; const have = new Set<string>();
  for (const u of w.units) if (u.sheet.object === 'legacy_record') for (const r of u.rows) if (!text(u, r, field(u, 'amends_id')) && docsOf(w, r[u.headers.indexOf(u.sheet.special.file!)] ?? '').length) have.add(`${text(u, r, field(u, 'member_id'))}|${day(text(u, r, field(u, 'service_date')), field(u, 'service_date'))}`);
  for (const u of w.units) {
    if (u.sheet.object !== 'calendar_event' || !u.sheet.special.documented) continue; const col = u.headers.indexOf(u.sheet.special.documented); const idCol = u.headers.indexOf(u.sheet.special.external_id!);
    for (const [i, r] of u.rows.entries()) {
      if (!/^(y|yes|true|1|x|documented|billed|signed|complete)/i.test((r[col] ?? '').trim())) continue; const ext = (r[idCol] ?? '').trim(); if (!['created', 'updated', 'unchanged'].includes(w.seen.get(`calendar_event|${ext}`) ?? '') || decided(w, 'calendar_event', ext, 'missing_original')) continue;
      const on = day(text(u, r, field(u, 'start_at')), field(u, 'start_at')); if (!have.has(`${text(u, r, field(u, 'member_id'))}|${on}`)) await item(w, u, i + 1, 'calendar_event', ext, 'missing_original', `The visit of ${on ? usDay(on) : 'an unknown day'} is marked as documented, and no note of that day is in the export.`, { critical: true });
    }
  }
}
const docsOf = (w: W, name: string): FileRow[] => { const path = name.trim().replace(/\\/g, '/').toLowerCase(); return path ? w.docs.get(path) ?? w.docs.get(path.split('/').at(-1)!) ?? [] : []; };

// ---------- Working through a run ----------

const store = async (w: W, list: Result[]) => { if (!list.length) return; const write = () => query(`insert into mig_result (run_id, file_id, n, object, external_id, member_key, state, reason, detail, record_id, before) select $1, x.file_id, x.n, x.object, x.external_id, x.member_key, x.state, x.reason, x.detail, x.record_id, case when x.object = 'legacy_record' and x.before is not null and exists (select 1 from o_legacy_record l where l.id = x.record_id and l.sensitive_tags is not null) then ss_seal_json(x.before, $3) else x.before end from jsonb_to_recordset($2::jsonb) as x(file_id uuid, n integer, object text, external_id text, member_key text, state text, reason text, detail text, record_id uuid, before jsonb) on conflict (run_id, file_id, n) do update set state = excluded.state, reason = excluded.reason, detail = excluded.detail, record_id = excluded.record_id, before = excluded.before`, [w.run.id, JSON.stringify(w.dry ? list.map((r) => ({ ...r, record_id: null, before: null })) : list.map((r) => ({ ...r, before: sealedObject(w.p.agency_id, r.before) }))), w.p.agency_id]); await (rehearsing() ? outside(write) : write()); };
const total = (w: W) => w.units.reduce((n, u) => n + u.rows.length, 0);
async function progress(w: W, unit: number, at: number): Promise<boolean> { const done = w.units.slice(0, unit).reduce((n, u) => n + u.rows.length, 0) + at; const write = () => query(`update mig_run set cursor = $2, lease_until = $3 where id = $1 and status = 'running' returning id`, [w.run.id, JSON.stringify({ unit, row: at, done, total: total(w) }), new Date(now().getTime() + LEASE_MS)]); return (await (rehearsing() ? outside(write) : write())).length > 0; }
const CHUNK = 40; const LEASE_MS = 120_000;

async function workThrough(w: W): Promise<'done' | 'stopped'> {
  for (let a = w.run.cursor.unit ?? 0; a < w.units.length; a++) {
    const u = w.units[a]!; let at = a === (w.run.cursor.unit ?? 0) ? w.run.cursor.row ?? 0 : 0;
    while (at < u.order.length) {
      const part = u.order.slice(at, at + CHUNK); const list: Result[] = [];
      // In a trial run a change to an existing record is taken back at once, so nobody who is working on it has to wait.
      for (const i of part) list.push(w.dry ? await rehearseStep(() => row(w, u, i), (r) => r.state === 'created') : await row(w, u, i));
      await store(w, list); at += part.length; if (!(await progress(w, a, at))) return 'stopped';
    }
  }
  if (!(await fullExport(w))) return 'stopped';
  await store(w, await looseFiles(w)); await missingNotes(w); return 'done';
}

/** Files of our own full export: loaded as they are, with every record type and the documents. */
async function fullExport(w: W): Promise<boolean> {
  const files = (await currentFiles(w.p.id, w.run.wave_id)).filter((f) => f.kind === 'table' && f.object === OWN_EXPORT); if (!files.length) return true; const tables: OwnTable[] = []; for (const file of files) tables.push({ file, kind: ownKind(file.name, file.headers)!, headers: file.headers, rows: (await stagedTable(w.p.agency_id, file)).rows });
  const staff = new Map((await query<{ source: string; user_id: string }>(`select source, user_id from mig_staff where project_id = $1 and user_id is not null`, [w.p.id])).map((s) => [s.source, s.user_id])); const { extractText } = await import('../documents/text.js'); const { blobPath } = await import('../documents/storage.js'); const safe = (v: string) => v.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').slice(0, 120);
  // The files of documents belong to their rows, also when a row is already here.
  const numbers = new Set(tables.filter((t) => t.kind === 'document').flatMap((t) => { const at = t.headers.findIndex((h) => /number$/i.test(h)); return t.rows.map((r) => (r[at] ?? '').toLowerCase()); })); for (const f of new Set([...w.docs.values()].flat())) if (numbers.has(f.name.split(' ')[0]!.toLowerCase()) || f.name === 'files not included.csv') w.used.add(f.id);
  return loadOwn({ ctx: w.ctx, dry: w.dry, staff, reason: `Loaded from a full export: run ${w.run.number}`,
    document: async (number, name, plain = false) => { const want = safe(`${number} ${name}`).toLowerCase(); const f = [...w.docs.values()].flat().find((x) => x.name.toLowerCase() === want || x.name.toLowerCase().startsWith(`${number.toLowerCase()} `)); if (!f) return null; w.used.add(f.id); const data = await stagedBytes(w.p.agency_id, f); if (w.dry || plain) return { data, text: null }; await keepBuffer(w.p.agency_id, data, f.mime ?? 'application/octet-stream'); return { data, text: (await extractText(data, f.mime ?? ''))?.text ?? null }; },
    keep: async (data, mime) => { if (!w.dry) await keepBuffer(w.p.agency_id, data, mime); }, known: async (object, ext) => (await query<{ record_id: string }>(`select record_id from mig_record where agency_id = $1 and project_id = $2 and object = $3 and external_id = $4`, [w.p.agency_id, w.p.id, object, ext]))[0]?.record_id ?? null,
    remember: async (object, file, n, ext, id, missing) => { const [now_] = await query<Record<string, unknown>>(`select * from ${tableOf(object)} where id = $1`, [id]); await query(`insert into mig_record (agency_id, project_id, object, external_id, record_id, run_id, file_id, n, mapping_version, row_hash, saved, source_dates, missing, action, imported_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'{"in":{},"out":{}}','{}',$11,'created',$12) on conflict do nothing`, [w.p.agency_id, w.p.id, object, ext, id, w.run.id, file.id, n, w.run.mapping_version, hashOf(now_?.updated_at ?? null), missing, now()]); },
    done: async (rows) => { await store(w, rows as Result[]); return (await outsideIf(() => query(`update mig_run set lease_until = $2 where id = $1 and status = 'running' returning id`, [w.run.id, new Date(now().getTime() + LEASE_MS)]))).length > 0; } }, tables);
}
const outsideIf = <T>(run: () => Promise<T>): Promise<T> => (rehearsing() ? outside(run) : run());

async function close(w: W): Promise<void> {
  const counts: Run['counts'] = {}; for (const r of await query<{ object: string; state: ResultState; n: number }>(`select object, state, count(*)::int as n from mig_result where run_id = $1 group by 1, 2`, [w.run.id])) (counts[r.object] ??= {})[r.state] = r.n;
  const missing = w.run.mode === 'delta' ? await query<{ object: string; external_id: string }>(`select object, external_id from mig_record m where m.project_id = $1 and m.external_id not like 'file:%' and m.object = any($3) and not exists (select 1 from mig_result r where r.run_id = $2 and r.object = m.object and r.external_id = m.external_id) order by 1, 2 limit 5000`, [w.p.id, w.run.id, [...new Set(w.units.map((u) => u.sheet.object))]]) : [];
  const [s] = await query<Run>(`update mig_run set status = 'done', counts = $2, missing = $3, finished_at = $4, lease_until = null where id = $1 and status = 'running' returning *`, [w.run.id, JSON.stringify(counts), JSON.stringify(missing), now()]); if (!s) return;
  // A balance that arrives after the change of system goes into the ledger too.
  if (w.run.mode !== 'dry' && w.p.cut_over_at) await atOnce(() => postOpenings(w.ctx, w.p.id, w.p.source_system));
  if (w.run.mode !== 'dry') await settleAgency(w.ctx).catch(logFailure('Working out the kept facts after a migration run'));
  // An item that this run no longer met has solved itself, for example with a better export.
  await query(`update mig_item set state = 'released', decided_at = $3 where project_id = $1 and state = 'open' and last_run is distinct from $2 and ($4::uuid is null)`, [w.p.id, w.run.id, now(), w.run.wave_id]);
  if (w.run.mode !== 'dry' && counts.legacy_record?.created) { await query(`update agency set settings = jsonb_set(settings, '{prior_system}', '{"on": true}'), updated_at = $2 where id = $1`, [w.p.agency_id, now()]); }
  if (w.run.mode !== 'dry') { await reach(w.p.id, 'reconciling'); await raise(w.p.id, 'open_exceptions', 'Rows were left out of the import', false).then(() => query(`update mig_exception set state = case when $2 then 'open' else 'closed' end, owner_id = coalesce(owner_id, $3) where project_id = $1 and key = 'open_exceptions' and decided_by_name is null`, [w.p.id, Object.values(counts).some((c) => (c.failed ?? 0) + (c.held ?? 0) > 0), w.p.lead_id])); }
  const { notifyMany } = await import('../messaging/notify.js'); const n = (st: ResultState) => Object.values(counts).reduce((a, c) => a + (c[st] ?? 0), 0); await notifyMany(w.p.agency_id, [w.run.started_by], { event: 'import.finished', title: `${w.dry ? 'Trial run' : 'Run'} ${w.run.number} is finished`, body: `${n('created')} added, ${n('updated')} updated, ${n('quarantined')} to review, ${n('failed') + n('held')} not imported`, link: `/migrations/${w.p.id}?tab=runs` });
}

export async function migrationStep(): Promise<boolean> {
  const at = now(); const [run] = await query<Run>(`update mig_run set lease_until = $2 where id = (select id from mig_run where status in ('running', 'undoing') and (lease_until is null or lease_until < $1) order by started_at limit 1 for update skip locked) returning *`, [at, new Date(at.getTime() + LEASE_MS)]); return run ? inAgency(run.agency_id, () => partOf(run)) : false;
}
async function partOf(run: Run): Promise<boolean> {
  try {
    if (run.status === 'undoing') { await undo(run); return true; }
    if (run.mode === 'dry') { await query(`delete from mig_result where run_id = $1`, [run.id]); const w = await prepare({ ...run, cursor: {} }); w.seen.clear(); if ((await rehearse(() => workThrough(w))) === 'done') await close(w); }
    else { const w = await prepare(run); if ((await workThrough(w)) === 'done') await close(w); }
  } catch (e) { console.error('Migration run stopped', run.id, e); await query(`update mig_run set status = 'failed', problem = $2, finished_at = $3, lease_until = null where id = $1`, [run.id, e instanceof HttpError ? e.message : 'The run stopped before it was finished.', now()]); const ctx = await systemCtx(run.agency_id); await warnPrivacy(ctx, await loadProject(run.agency_id, run.project_id), `Migration run ${run.number} stopped`); }
  return true;
}

// ---------- Rolling back ----------

export async function rollBack(ctx: Ctx, projectId: string, runId: string, reason: string): Promise<Run> {
  const p = await openProject(ctx, projectId, { lead: true }); const r = await runOf(p.id, runId); if (!reason.trim()) throw badRequest('Reason is required.'); if (r.mode === 'dry') throw badRequest('A trial run leaves nothing to roll back.'); if (!['done', 'cancelled', 'failed'].includes(r.status)) throw conflict('This run cannot be rolled back now.');
  if (p.cut_over_at && p.closed_at) throw conflict('The prior system is retired, so its import can no longer be rolled back.'); const [later] = await query<{ number: number }>(`select number from mig_run where project_id = $1 and mode <> 'dry' and number > $2 and status not in ('rolled_back') and coalesce(wave_id::text, '') = coalesce($3, '') order by number desc limit 1`, [p.id, r.number, r.wave_id]); if (later) throw conflict(`Roll back run ${later.number} first.`);
  if (p.cut_over_at) await atOnce(() => takeBackOpenings(ctx, p.id));
  const [s] = await query<Run>(`update mig_run set status = 'undoing', rolled_back_by_name = $2, rollback_reason = $3, rolled_back_at = $4, lease_until = null where id = $1 returning *`, [r.id, ctx.user.name, reason.trim(), now()]); await log(ctx, p.id, 'roll_back', `Run ${r.number}: ${reason.trim()}`); await query(`update mig_signoff set withdrawn_at = $2 where project_id = $1 and withdrawn_at is null`, [p.id, now()]);
  // What was proved about this import is no longer proof: the samples are drawn again, and a recorded change of system is taken back.
  await query(`delete from mig_sample where project_id = $1`, [p.id]); await query(`delete from mig_check where project_id = $1 and kind = 'parallel'`, [p.id]); await query(`update mig_project set signed_off_at = null, cut_over_at = null where id = $1`, [p.id]); await reach(p.id, 'reconciling', true); kick(); return s!;
}
/** The health summary that came with an original leaves the queue too, unless someone already used entries from it. */
async function takeBackSummary(ctx: Ctx, recordId: string, reason: string): Promise<void> {
  const [x] = await query<{ id: string }>(`select o.id from o_outside_record o join o_legacy_record l on l.sha256 = o.sha256 and l.source_system = o.connection where l.id = $1 and o.agency_id = $2 and o.deleted_at is null and o.status <> 'discarded' limit 1`, [recordId, ctx.agency.id]); if (!x) return;
  const { discardRecord } = await import('../health-exchange/receive.js'); await discardRecord(ctx, x.id, reason);
}
async function undo(run: Run): Promise<void> {
  const ctx = await systemCtx(run.agency_id); const kept: NonNullable<Run['rollback_result']>['kept'] = []; let removed = 0; let restored = 0; const reason = `Rolled back run ${run.number}: ${run.rollback_reason}`; const { keptBecause } = await import('./kept.js');
  const rows = await query<{ object: string; record_id: string; state: ResultState; external_id: string; before: Record<string, unknown> | null }>(`select r.object, r.record_id, r.state, r.external_id, r.before from mig_result r where r.run_id = $1 and r.state in ('created', 'updated') and r.record_id is not null`, [run.id]); rows.sort((a, b) => targetOf(b.object).order - targetOf(a.object).order);
  for (const r of rows) {
    const why_ = await keptBecause(run, r); if (why_) { kept.push({ object: r.object, record_id: r.record_id, added: r.state === 'created', why: why_ }); continue; }
    try {
      if (r.state === 'created') {
        for (const x of await query<{ id: string }>(`select id from o_legacy_open_item where agency_id = $1 and legacy_claim_id = $2 and deleted_at is null`, [run.agency_id, r.object === 'legacy_claim' ? r.record_id : null])) await deleteRecord(ctx, 'legacy_open_item', x.id, { system: true, skipHooks: true, reason });
        if (r.object === 'legacy_record') await takeBackSummary(ctx, r.record_id, reason);
        if (r.object === 'legacy_record') await query(`update o_legacy_record set replaced_by_id = null where agency_id = $1 and replaced_by_id = $2`, [run.agency_id, r.record_id]);
        await deleteRecord(ctx, r.object, r.record_id, { system: true, skipHooks: true, reason }); removed++; await query(`delete from mig_record where project_id = $1 and record_id = $2`, [run.project_id, r.record_id]); await query(`delete from import_external_id where agency_id = $1 and object = $2 and record_key = $3`, [run.agency_id, r.object, r.record_id]);
        // The version it replaced is the current one again.
        const [older] = await query<{ id: string; n: number; file_id: string }>(`select l.id, 0 as n, '' as file_id from o_legacy_record l where $2 = 'legacy_record' and l.agency_id = $1 and l.external_id = $3 and l.deleted_at is null order by version desc limit 1`, [run.agency_id, r.object, r.external_id]); if (older) await query(`insert into import_external_id (agency_id, object, system, external_id, record_key, created_at) select agency_id, 'legacy_record', lower(source_system), $2, id::text, $3 from o_legacy_record where id = $1 on conflict do nothing`, [older.id, r.external_id, now()]);
      } else { if (r.before && Object.keys(r.before).length) await updateRecord(ctx, r.object, r.record_id, { ...r.before, ...MARK }, { system: true, quiet: true, incomplete: true, reason }); restored++; await query(`delete from mig_record where project_id = $1 and object = $2 and external_id = $3 and run_id = $4`, [run.project_id, r.object, r.external_id, run.id]); }
    } catch (e) { kept.push({ object: r.object, record_id: r.record_id, added: r.state === 'created', why: e instanceof HttpError ? e.message : 'It couldn’t be reversed.' }); }
    if ((removed + restored) % 50 === 0) await query(`update mig_run set lease_until = $2 where id = $1`, [run.id, new Date(now().getTime() + LEASE_MS)]);
  }
  await settleAgency(ctx).catch(logFailure('Working out the kept facts after a migration was taken back'));
  await query(`update mig_run set status = 'rolled_back', rollback_result = $2, lease_until = null where id = $1`, [run.id, JSON.stringify({ removed, restored, kept })]);
}

let busy = false; let timer: Job | null = null;
export async function drainMigrations(): Promise<void> { if (busy) return; busy = true; try { while (!leaving() && await migrationStep()); } finally { busy = false; } }
const kick = () => { if (process.env.NODE_ENV !== 'test' && timer) setImmediate(() => inBackground(drainMigrations().catch((e: Error) => console.error('Migrations failed', e)))); };
export function startMigrationJobs(log_: { error: (o: object, m: string) => void }, daily: () => Promise<unknown>): void { if (timer) return; let last = 0; timer = every(() => drainMigrations().then(async () => { if (now().getTime() - last > 3_600_000) { last = now().getTime(); await daily(); } }).catch((e: Error) => log_.error({ error: e.message }, 'Migrations failed')), 5_000); }
/** What a rollback takes back, and what a loaded full export leaves behind: setup, messages and history have no undo of their own. */
export async function rollbackPreview(ctx: Ctx, projectId: string, runId: string): Promise<{ removes: number; restores: number; stays: Array<{ label: string; n: number }> }> {
  const p = await openProject(ctx, projectId); const rows = await query<{ object: string; state: string; own: boolean; n: number }>(`select r.object, r.state, r.record_id is null as own, count(*)::int as n from mig_result r join mig_run u on u.id = r.run_id where r.run_id = $1 and u.project_id = $2 and r.state in ('created', 'updated') group by 1, 2, 3`, [runId, p.id]); const sum = (f: (r: (typeof rows)[number]) => boolean) => rows.filter(f).reduce((n, r) => n + r.n, 0);
  return { removes: sum((r) => !r.own && r.state === 'created'), restores: sum((r) => !r.own && r.state === 'updated'), stays: rows.filter((r) => r.own && r.state === 'created').map((r) => ({ label: targetOf(r.object).plural, n: r.n })) };
}
