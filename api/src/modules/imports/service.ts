// Importing a spreadsheet: the file is read and its columns matched, every row is checked by a save that is taken back,
// a person decides on possible duplicates, and the rows are saved in the background. A finished import can be undone.
// The import wizard, the API and an agency's move from its old system all come through here.
// Precedents: Salesforce Data Import Wizard and Bulk Data Load Jobs, HubSpot import history, Airtable CSV import.
import { sealedJson, sealedObject } from '../../platform/sealed-tables.js';
import { query, transaction } from '../../db/client.js';
import { inAgency } from '../../db/scope.js';
import { settleAgency } from '../../platform/facts.js';
import { systemCtx } from '../workflow/store.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, forbidden, HttpError, notFound, ifMissing, logFailure } from '../../lib/errors.js';
import { An, an, count } from '../../lib/words.js';
import { audit } from '../../platform/audit.js';
import { registerDdl, tableOf } from '../../platform/ddl.js';
import { deleteRecord, updateRecord } from '../../platform/engine.js';
import { allObjects, getObject } from '../../platform/registry.js';
import type { FieldDef } from '../../platform/types.js';
import { notify, registerNotificationEvent } from '../messaging/notify.js';
import { sha256Of } from '../documents/storage.js';
import { parseCsv, readTable, type Table } from '../exchange/table.js';
import { guessFields, guessValue, isCredential, norm, profile, sureMatch, type Profile } from './detect.js';
import { cellOf, HIDDEN, RowReader, type ColumnMap, type RowIssue } from './rows.js';
import { changedBy } from './touched.js';
import { importType, mayImport, recordOf, type ImportOptions, type ImportType } from './types.js';
import { every, type Job, inBackground } from '../../lib/jobs.js';
import { leaving } from '../../lib/leaving.js';

registerDdl(
  `create table if not exists import_batch (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, number integer not null, object text not null, source text not null default 'wizard', run_id uuid,
     file_name text not null, sha256 text, headers jsonb not null default '[]', row_count integer not null default 0, status text not null default 'matching', mode text not null default 'create', match_field text,
     mapping jsonb not null default '[]', options jsonb not null default '{}', counts jsonb not null default '{}', problem text, created_by text not null, created_by_name text not null, created_at timestamptz not null,
     started_at timestamptz, finished_at timestamptz, undo_until timestamptz, undone_at timestamptz, undone_by_name text, undo_result jsonb, lease_until timestamptz, rows_removed_at timestamptz)`,
  `create index if not exists import_batch_agency_idx on import_batch (agency_id, created_at desc)`,
  `create index if not exists import_batch_work_idx on import_batch (status) where status in ('checking', 'running', 'undoing')`,
  `create table if not exists import_row (
     batch_id uuid not null references import_batch(id) on delete cascade, n integer not null, raw jsonb not null, fixes jsonb not null default '{}', state text not null default 'new', issues jsonb not null default '[]', candidates jsonb not null default '[]',
     decision jsonb, record_id uuid, changed text[] not null default '{}', before jsonb, saved jsonb, done_at timestamptz, primary key (batch_id, n))`,
  `create index if not exists import_row_state_idx on import_row (batch_id, state, n)`,
  `create index if not exists import_row_record_idx on import_row (record_id) where record_id is not null`,
  `create table if not exists import_mapping (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, object text not null, name text not null, mapping jsonb not null, mode text not null default 'create', match_field text, created_by text, created_by_name text, updated_at timestamptz not null, unique (agency_id, object, name))`,
  // The record numbers an older system gave, kept so that a later file, and staff who still know them, can find the record.
  `create table if not exists import_external_id (agency_id uuid not null references agency(id) on delete cascade, object text not null, system text not null, external_id text not null, record_key text not null, created_at timestamptz not null, primary key (agency_id, object, system, external_id))`,
  `create index if not exists import_external_id_record_idx on import_external_id (agency_id, record_key)`,
);
registerNotificationEvent({ key: 'import.finished', group: 'Data', label: 'An import I started is finished', defaults: { email: 'instant' } });

export const MAX_ROWS = 50_000;
export type Status = 'matching' | 'checking' | 'ready' | 'running' | 'paused' | 'done' | 'cancelled' | 'undoing' | 'undone' | 'failed';
export type Mode = 'create' | 'update' | 'upsert';
export type RowState = 'new' | 'create' | 'update' | 'same' | 'duplicate' | 'error' | 'skip' | 'working' | 'created' | 'updated' | 'unchanged' | 'failed' | 'skipped' | 'undone' | 'kept';
export interface Batch {
  id: string; agency_id: string; number: number; object: string; source: 'wizard' | 'list' | 'api' | 'migration'; run_id: string | null; file_name: string; sha256: string | null; headers: string[]; row_count: number; status: Status; mode: Mode; match_field: string | null;
  mapping: ColumnMap[]; options: ImportOptions; counts: Partial<Record<RowState, number>>; problem: string | null; created_by: string; created_by_name: string; created_at: Date; started_at: Date | null; finished_at: Date | null; undo_until: Date | null; undone_at: Date | null; undone_by_name: string | null;
  undo_result: { undone: number; kept: number } | null; lease_until: Date | null; rows_removed_at: Date | null;
}
export interface Candidate { id: string; name: string; reasons: string[] }
export interface Row { batch_id: string; n: number; raw: string[]; fixes: Record<string, string>; state: RowState; issues: RowIssue[]; candidates: Candidate[]; decision: { do: 'skip' | 'update' | 'create'; id?: string | null } | null; record_id: string | null; changed: string[]; before: Record<string, unknown> | null; saved: Record<string, unknown> | null; done_at: Date | null }
const DEFAULT_OPTIONS: ImportOptions = { automations: true, notify: false };

/** How long an import can be undone, in days. The agency can change it. */
export const UNDO_DAYS = 30;
export const importSettings = (agency: { settings: Record<string, unknown> }) => ({ undo_days: UNDO_DAYS, ...((agency.settings.imports ?? {}) as { undo_days?: number }) });
const note = (ctx: Ctx, b: Pick<Batch, 'id' | 'number' | 'object'>, action: string, summary: string, reason?: string) => audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action, object: b.object, recordId: b.id, recordLabel: `Import ${b.number}`, summary, reason: reason ?? null, ip: ctx.ip, userAgent: ctx.userAgent });

// ---------- Reading a file ----------

export async function assertMayImport(ctx: Ctx, key: string): Promise<ImportType> {
  const type = await importType(ctx, key); if (!mayImport(ctx, type)) throw forbidden(`Your role does not allow you to import ${type.plural.toLowerCase()}.`); return type;
}
export function tableFromText(text: string): Table {
  const first = text.split(/\r?\n/, 1)[0] ?? ''; const lines = parseCsv(text, first.includes('\t') ? '\t' : ','); if (lines.length < 2) throw badRequest('Paste a header row and at least one row.');
  const headers = lines[0]!.map((h) => h.trim()); return { headers, rows: lines.slice(1).map((r) => headers.map((_, i) => (r[i] ?? '').trim())) };
}
export const tableFromFile = (data: Buffer, name: string, sheet?: string | null) => readTable(data, name, { sheet });

/** Column names must be told apart, so a repeated or empty heading gets a number. */
function distinct(headers: string[]): string[] { const seen = new Map<string, number>(); return headers.map((h, i) => { const base = h || `Column ${i + 1}`; const n = (seen.get(base) ?? 0) + 1; seen.set(base, n); return n === 1 ? base : `${base} (${n})`; }); }

export async function startBatch(ctx: Ctx, input: { object: string; fileName: string; table: Table; source?: Batch['source']; sha256?: string | null; mapping?: ColumnMap[]; mode?: Mode; matchField?: string | null; options?: Partial<ImportOptions>; runId?: string | null }): Promise<Batch> {
  const type = await assertMayImport(ctx, input.object); const headers = distinct(input.table.headers); const rows = input.table.rows;
  if (!rows.length) throw badRequest('The file has a header row and no other rows.'); if (rows.length > MAX_ROWS) throw badRequest(`The file has ${rows.length.toLocaleString('en-US')} rows. An import holds up to ${MAX_ROWS.toLocaleString('en-US')}.`);
  const mapping = input.mapping ?? await firstGuess(ctx, type, headers, rows);
  return transaction(async (q) => {
    const [c] = await q<{ value: number }>(`insert into counter (agency_id, key, value) values ($1, 'import_batch', 1) on conflict (agency_id, key) do update set value = counter.value + 1 returning value`, [ctx.agency.id]);
    const [b] = await q<Batch>(`insert into import_batch (agency_id, number, object, source, run_id, file_name, sha256, headers, row_count, mode, match_field, mapping, options, created_by, created_by_name, created_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) returning *`,
      [ctx.agency.id, c!.value, type.key, input.source ?? 'wizard', input.runId ?? null, input.fileName.slice(0, 200), input.sha256 ?? sha256Of(JSON.stringify([headers, rows])), JSON.stringify(headers), rows.length, input.mode ?? 'create', input.matchField ?? null, JSON.stringify(mapping), JSON.stringify({ ...DEFAULT_OPTIONS, ...input.options }), ctx.user.id, ctx.user.name, now()]);
    for (let i = 0; i < rows.length; i += 1000) await q(`insert into import_row (batch_id, n, raw) select $1, x.n, x.raw from jsonb_to_recordset($2::jsonb) as x(n integer, raw jsonb)`, [b!.id, JSON.stringify(rows.slice(i, i + 1000).map((raw, k) => ({ n: i + k + 1, raw: sealedObject(ctx.agency.id, raw) })))]);
    return b!;
  });
}

/** A mass update: every record of a filtered list gets the same new values. It runs like an update from a file: checked first, with the counts to
 *  confirm, saved in the background, and undone in one step. Precedent: Salesforce Mass Update and HubSpot bulk edit. */
export async function startMassUpdate(ctx: Ctx, input: { object: string; list: import('../../platform/engine.js').ListOptions; set: Record<string, unknown>; automations: boolean }): Promise<Batch> {
  const type = await assertMayImport(ctx, input.object); const { listIds, objectFor } = await import('../../platform/engine.js'); const { importsOf } = await import('./types.js'); const o = await objectFor(ctx, input.object);
  if (importsOf(o.base) !== 'change') throw badRequest(`${type.plural} cannot be changed in one step from a list.`); if (!ctx.can('data.bulk_edit') || !ctx.can(`${input.object}.edit`)) throw forbidden(`Your role does not allow you to change ${type.plural.toLowerCase()}.`);
  const keys = Object.keys(input.set); if (!keys.length) throw badRequest('Choose at least one field.');
  for (const k of keys) { const f = type.fields.find((x) => x.key === k); if (!f || f.unique || f.sensitive) throw badRequest(`${f?.label ?? k} cannot be set for many records at once.`); if (f.required && (input.set[k] === null || input.set[k] === '')) throw badRequest(`${f.label} is required.`); }
  const { ids, total } = await listIds(ctx, input.object, input.list, MAX_ROWS); if (!total) throw badRequest(`No ${type.plural.toLowerCase()} match the list.`); if (!ids.length) throw badRequest(`The list has ${total.toLocaleString('en-US')} ${type.plural.toLowerCase()}. One update holds up to ${MAX_ROWS.toLocaleString('en-US')}. Add a filter.`);
  const b = await startBatch(ctx, { object: input.object, fileName: `Update of ${count(total, 'record')}`, source: 'list', table: { headers: ['Record ID'], rows: ids.map((id) => [id]) }, mapping: [{ column: 'Record ID', field: 'id' }], mode: 'update', matchField: 'id', options: { set: input.set, automations: input.automations } });
  return startCheck(ctx, b.id);
}

/** What the headings and the words in the file suggest, and what this agency chose for the same headings before. */
async function firstGuess(ctx: Ctx, type: ImportType, headers: string[], rows: string[][]): Promise<ColumnMap[]> {
  const earlier = await query<{ mapping: ColumnMap[] }>(`(select mapping, updated_at as at from import_mapping where agency_id = $1 and object = $2) union all (select mapping, created_at as at from import_batch where agency_id = $1 and object = $2 and status = 'done' order by created_at desc limit 10) order by at`, [ctx.agency.id, type.key]);
  const remembered: Record<string, string> = {}; for (const e of earlier) for (const m of e.mapping) if (m.field && !m.split_by) remembered[norm(m.column)] = m.field;
  const all = [...type.fields, ...type.matchFields.filter((m) => !type.fields.some((x) => x.key === m.key))];
  const guesses = guessFields(headers, all, remembered); const reader = new RowReader(ctx, new Map(), []);
  // A record with one name field takes the first and the last name together; the first alone would lose the last.
  const first = headers.findIndex((h) => norm(h) === 'firstname'); const last = headers.findIndex((h) => norm(h) === 'lastname');
  const joined = first >= 0 && last >= 0 && all.some((f) => f.key === 'name') && !all.some((f) => f.key === 'first_name' || f.key === 'last_name') && guesses.every((g, i) => i === first || g.field !== 'name');
  return Promise.all(headers.map(async (column, i): Promise<ColumnMap> => (joined && i === first ? { column, field: 'name', join: [headers[last]!] } : fillColumn(reader, type, { column, field: joined && i === last ? null : guesses[i]!.field }, rows.map((r) => r[i] ?? '')))));
}
/** The dates and list words of one column, as far as they are certain. */
async function fillColumn(reader: RowReader, type: ImportType, map: ColumnMap, values: string[]): Promise<ColumnMap> {
  const field = type.fields.find((x) => x.key === map.field); if (!field) return map; const p = profile(values);
  if ((field.type === 'date' || field.type === 'datetime') && map.date_order === undefined) return { ...map, date_order: (p.dates ?? profile(values.map((v) => v.split(/[ T]/)[0]!)).dates)?.order ?? null };
  if (field.type === 'picklist' && !map.values) { const options = await reader.options(field.picklist!); const known: Record<string, string | null> = {}; for (const v of new Set(values.map((x) => x.trim()).filter(Boolean))) { const g = guessValue(v, options); if (g.target !== null) known[v] = g.target; } return { ...map, values: known }; }
  return map;
}

export async function loadBatch(ctx: Ctx, id: string): Promise<Batch> { const [b] = await query<Batch>(`select * from import_batch where id = $1 and agency_id = $2`, [id, ctx.agency.id]); if (!b) throw notFound('Import'); await assertMayImport(ctx, b.object); return b; }
/** Only the person who started an import, or an administrator, changes it. */
function assertMine(ctx: Ctx, b: Batch) { if (b.created_by !== ctx.user.id && !ctx.can('setup.customize')) throw forbidden(`${b.created_by_name} started this import. An administrator can change it.`); }

// ---------- Matching columns ----------

export interface ColumnView { column: string; profile: Profile; map: ColumnMap[]; /** Words of the file with the list value each stands for. */ words: Array<{ word: string; count: number; target: string | null | undefined; suggested: string | null }>; ask_date_order: boolean; mixed_dates: boolean; example: string | null }
export interface BatchView { batch: Omit<Batch, 'lease_until'>; type: Pick<ImportType, 'key' | 'label' | 'plural' | 'fields' | 'canUpdate' | 'matchFields'>; columns: ColumnView[]; problems: string[]; /** The same file, imported before and not taken back. */ before: { number: number; on: string } | null; options: Record<string, Array<{ value: string; label: string }>>; /** A mass update: each field with its new value, and the name of a linked record or person. */ set: Array<{ key: string; value: unknown; name: string | null }> }
export async function viewBatch(ctx: Ctx, b: Batch): Promise<BatchView> {
  const type = await importType(ctx, b.object); const { lease_until: _l, ...batch } = b; const reader = new RowReader(ctx, new Map(), []); const columns: ColumnView[] = []; const options: BatchView['options'] = {};
  if (['matching', 'checking', 'ready'].includes(b.status)) {
    const rows = (await query<{ raw: string[] }>(`select raw from import_row where batch_id = $1 order by n`, [b.id])).map((r) => r.raw);
    for (const [i, column] of b.headers.entries()) {
      const values = rows.map((r) => (isCredential(column) ? '' : r[i] ?? '')); const map = b.mapping.filter((m) => m.column === column); const p = profile(values); const main = map[0]; const field = type.fields.find((x) => x.key === main?.field); let words: ColumnView['words'] = [];
      if (field?.picklist && (field.type === 'picklist' || field.type === 'multipicklist')) {
        const list = await reader.options(field.picklist); options[field.key] = list.filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label })); const seen = new Map<string, number>();
        for (const r of rows) { const text = cellOf(main!, (c) => r[b.headers.indexOf(c)] ?? ''); for (const w of field.type === 'multipicklist' ? text.split(/[;|]/).map((x) => x.trim()) : [text]) if (w && !HIDDEN.test(w)) seen.set(w, (seen.get(w) ?? 0) + 1); }
        words = [...seen].slice(0, 200).map(([word, n]) => { const g = guessValue(word, list); const chosen = main!.values?.[word]; return { word, count: n, target: chosen !== undefined ? chosen : g.target ?? undefined, suggested: g.suggested }; });
      }
      const dates = field?.type === 'date' || field?.type === 'datetime' ? profile(values.map((v) => (field.type === 'datetime' ? v.split(/[ T]/)[0]! : v))).dates : null;
      columns.push({ column, profile: p, map, words, ask_date_order: Boolean(dates?.ambiguous && !main?.date_order), mixed_dates: Boolean(dates?.mixed), example: dates?.example ?? null });
    }
  }
  for (const x of type.fields) if (x.required && x.picklist && !options[x.key] && !b.mapping.some((m) => m.field === x.key)) options[x.key] = (await reader.options(x.picklist)).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }));
  const [before] = ['matching', 'checking', 'ready'].includes(b.status) && b.source !== 'list' ? await query<{ number: number; on: string }>(`select number, agency_day($1, created_at)::text as on from import_batch where agency_id = $1 and object = $2 and sha256 = $3 and id <> $4 and status in ('running', 'paused', 'done') order by number desc limit 1`, [ctx.agency.id, b.object, b.sha256, b.id]) : [];
  return { before: before ?? null, batch, type: { key: type.key, label: type.label, plural: type.plural, fields: type.fields, canUpdate: type.canUpdate, matchFields: type.matchFields }, columns, options, problems: problemsOf(b, type, columns), set: await Promise.all(Object.entries(b.options.set ?? {}).map(async ([key, value]) => ({ key, value, name: await nameOfValue(ctx, type.fields.find((x) => x.key === key), value) }))) };
}
async function nameOfValue(ctx: Ctx, field: FieldDef | undefined, value: unknown): Promise<string | null> {
  if (typeof value !== 'string' || !value || !field) return null; const { lookupNamed } = await import('../../platform/engine.js');
  if (field.type === 'user') return (await query<{ name: string }>(`select u.name from membership m join "user" u on u.id = m.user_id where m.agency_id = $1 and u.id = $2`, [ctx.agency.id, value]))[0]?.name ?? null; return field.type === 'lookup' && field.ref ? (await lookupNamed(ctx, field.ref, [value]))[0]?.name ?? null : null;
}
/** What still stops the check, in the order of the screen. */
function problemsOf(b: Batch, type: ImportType, columns: ColumnView[]): string[] {
  const out: string[] = []; const mapped = new Set(b.mapping.map((m) => m.field).filter(Boolean));
  if (!mapped.size) out.push('No column is matched to a field.');
  if (b.mode !== 'update') { const missing = type.fields.filter((x) => x.required && x.default === undefined && !mapped.has(x.key) && !b.options.same?.[x.key]); if (missing.length) out.push(`Required: ${missing.map((x) => x.label).join(', ')}.`); }
  if (b.mode !== 'create') { if (!b.match_field) out.push('Match by is required.'); else if (!mapped.has(b.match_field)) out.push(`${type.matchFields.find((m) => m.key === b.match_field)?.label ?? 'The match field'} is not matched to a column.`); }
  for (const c of columns) { if (c.ask_date_order) out.push(`Date format is required for “${c.column}”.`); if (c.mixed_dates && !c.map[0]?.date_order) out.push(`“${c.column}” mixes month-first and day-first dates.`); }
  return out;
}

export async function setColumns(ctx: Ctx, id: string, input: { mapping?: ColumnMap[]; mode?: Mode; match_field?: string | null; options?: Partial<ImportOptions>; use_mapping?: string | null }): Promise<Batch> {
  const b = await loadBatch(ctx, id); assertMine(ctx, b); if (!['matching', 'ready'].includes(b.status)) throw conflict('This import can no longer be changed.'); if (b.source === 'list') throw badRequest('This update was started from a list. Cancel it and start again to change what it sets.');
  const type = await importType(ctx, b.object); let { mapping } = input; let mode = input.mode ?? b.mode; let match = input.match_field === undefined ? b.match_field : input.match_field;
  if (input.use_mapping) { const [m] = await query<{ mapping: ColumnMap[]; mode: Mode; match_field: string | null }>(`select mapping, mode, match_field from import_mapping where id = $1 and agency_id = $2 and object = $3`, [input.use_mapping, ctx.agency.id, b.object]); if (!m) throw notFound('Saved mapping'); const by = new Map(m.mapping.map((x) => [norm(x.column), x])); mapping = b.headers.flatMap((column) => { const all = m.mapping.filter((x) => norm(x.column) === norm(column)); return all.length ? all.map((x) => ({ ...x, column })) : [{ column, field: null }]; }); void by; mode = m.mode; match = m.match_field; }
  if (mapping) {
    const allowed = new Set([...type.fields.map((x) => x.key), ...type.matchFields.map((m) => m.key)]); const seen = new Set<string>();
    for (const m of mapping) { if (![m.column, ...(m.join ?? [])].every((c) => b.headers.includes(c))) throw badRequest(`“${m.column}” is not a column of this file.`); if (!m.field) continue; if (!allowed.has(m.field)) throw badRequest(`“${m.field}” cannot be imported.`); if (seen.has(m.field)) throw badRequest(`Two columns are matched to ${type.fields.find((x) => x.key === m.field)?.label ?? m.field}.`); seen.add(m.field); }
    const rows = (await query<{ raw: string[] }>(`select raw from import_row where batch_id = $1 order by n`, [b.id])).map((r) => r.raw); const reader = new RowReader(ctx, new Map(), []);
    mapping = await Promise.all(mapping.map((m) => fillColumn(reader, type, m, rows.map((r) => cellOf({ ...m, fallback: null }, (c) => r[b.headers.indexOf(c)] ?? '')))));
  }
  for (const [k, v] of Object.entries(input.options?.same ?? {})) { const f = type.fields.find((x) => x.key === k); if (!f?.picklist) throw badRequest(`“${k}” cannot be set for every row.`); if (!(await new RowReader(ctx, new Map(), []).options(f.picklist)).some((o) => o.value === v && o.active !== false)) throw badRequest(`${f.label}: select a value from the list.`); }
  if (mode !== 'create' && !type.canUpdate) throw badRequest(`${type.plural} can only be added by an import.`); if (match && !type.matchFields.some((m) => m.key === match)) throw badRequest('Match by: choose a field that is unique.');
  const [saved] = await query<Batch>(`update import_batch set mapping = $2, mode = $3, match_field = $4, options = options || $5::jsonb, status = 'matching', counts = '{}' where id = $1 returning *`, [b.id, JSON.stringify(mapping ?? b.mapping), mode, mode === 'create' ? null : match, JSON.stringify(input.options ?? {})]); return saved!;
}

export async function saveMapping(ctx: Ctx, id: string, name: string): Promise<{ id: string }> {
  const b = await loadBatch(ctx, id); if (!name.trim()) throw badRequest('Name is required.');
  const [m] = await query<{ id: string }>(`insert into import_mapping (agency_id, object, name, mapping, mode, match_field, created_by, created_by_name, updated_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9) on conflict (agency_id, object, name) do update set mapping = excluded.mapping, mode = excluded.mode, match_field = excluded.match_field, updated_at = excluded.updated_at returning id`, [ctx.agency.id, b.object, name.trim().slice(0, 80), JSON.stringify(b.mapping), b.mode, b.match_field, ctx.user.id, ctx.user.name, now()]); return m!;
}

// ---------- Checking ----------

export async function startCheck(ctx: Ctx, id: string): Promise<Batch> {
  const b = await loadBatch(ctx, id); assertMine(ctx, b); if (!['matching', 'ready'].includes(b.status)) throw conflict('This import can’t be checked right now.'); const { problems } = await viewBatch(ctx, b); if (problems.length) throw badRequest(problems.join(' '));
  await query(`update import_row set state = 'new', issues = '[]', candidates = '[]', record_id = null, decision = case when decision->>'do' = 'skip' then decision end where batch_id = $1`, [b.id]);
  const [s] = await query<Batch>(`update import_batch set status = 'checking', counts = '{}', problem = null, lease_until = null where id = $1 returning *`, [b.id]); kick(); return s!;
}

export interface Work { ctx: Ctx; b: Batch; type: ImportType; reader: RowReader }
export async function workOf(b: Batch, given?: Ctx): Promise<Work | null> {
  const { ctxForUser } = await import('../reports/store.js'); const ctx = given ?? await ctxForUser(b.agency_id, b.created_by); if (!ctx) return null; const type = await importType(ctx, b.object); if (!mayImport(ctx, type)) return null;
  const extra: FieldDef[] = type.matchFields.filter((m) => !type.fields.some((x) => x.key === m.key)).map((m) => ({ key: m.key, label: m.label, type: 'text' }));
  return { ctx: given ?? { ...ctx, userAgent: 'SupportSync import' }, b, type, reader: new RowReader(ctx, new Map([...type.fields, ...extra].map((x) => [x.key, x])), b.mapping) };
}
const reasonOf = (b: Batch, n: number) => `Import ${b.number}, row ${n}`;
const cellReader = (b: Batch, r: Row) => (column: string) => r.fixes[column] ?? r.raw[b.headers.indexOf(column)] ?? '';

/** Works out what one row would do. Nothing is kept: the check is a save that is taken back. */
export async function planRow(w: Work, r: Row): Promise<Pick<Row, 'state' | 'issues' | 'candidates' | 'record_id' | 'changed'> & { data: Record<string, unknown> }> {
  const { ctx, b, type } = w; const cell = cellReader(b, r); const { data, issues } = await w.reader.read(cell); if (b.mode !== 'update') for (const [k, v] of Object.entries(b.options.same ?? {})) if (data[k] === undefined || data[k] === null || data[k] === '') data[k] = v; Object.assign(data, b.options.set ?? {}); const fail = (state: RowState = 'error') => ({ state, issues, candidates: [] as Candidate[], record_id: null, changed: [], data });
  if (r.decision?.do === 'skip') return fail('skip');
  if (b.mapping.every((m) => !m.field || !cellOf({ ...m, fallback: null }, cell))) { issues.push({ field: null, column: null, message: 'The row is empty.', level: 'error' }); return fail(); }
  let id: string | null = null;
  if (b.mode !== 'create') {
    const key = b.match_field!; const value = data[key]; const label = type.matchFields.find((m) => m.key === key)!.label; const column = b.mapping.find((m) => m.field === key)?.column ?? null;
    if (value === undefined || value === null || value === '') { issues.push({ field: key, column, message: `${label} is empty.`, level: 'error' }); return fail(); }
    const found = await matching(ctx, type, key, String(value));
    if (found.length > 1) { issues.push({ field: key, column, message: `${label}: more than one ${type.label.toLowerCase()} has “${String(value)}”.`, level: 'error' }); return fail(); }
    id = found[0] ?? null; if (!id && b.mode === 'update') { issues.push({ field: key, column, message: `${label}: no ${type.label.toLowerCase()} has “${String(value)}”.`, level: 'error' }); return fail(); }
    if (key === 'id' || key === 'number') delete data[key]; if (!id && key === 'id') { issues.push({ field: key, column, message: `No ${type.label.toLowerCase()} has this record ID.`, level: 'error' }); return fail(); }
  }
  for (const k of ['id', 'number']) if (!type.fields.some((x) => x.key === k)) delete data[k];
  if (!id && r.decision?.do === 'update' && r.decision.id) id = r.decision.id;
  if (id) {
    const current = await recordOf(ctx, type, id).catch(ifMissing(null)); if (!current) { issues.push({ field: null, column: null, message: `You cannot change this ${type.label.toLowerCase()}.`, level: 'error' }); return fail(); }
    // The export writes linked records by name. A name that is already there is no change and needs no lookup.
    const labels = (current._labels ?? {}) as Record<string, string>;
    for (let i = issues.length - 1; i >= 0; i--) { const x = issues[i]!; const m = b.mapping.find((y) => y.field === x.field); if (x.field && m && labels[x.field] && labels[x.field]!.toLowerCase() === cellOf(m, cell).toLowerCase()) issues.splice(i, 1); }
  }
  if (issues.some((i) => i.level === 'error')) return { ...fail(), record_id: id };
  let candidates: Candidate[] = [];
  if (!id && type.key !== 'staff') {
    const { findDuplicates, identifies } = await import('../../routes/crm.js'); const found = await findDuplicates(ctx, type.key, data);
    // Records this same import has just added or changed were compared with each other in the check.
    const own = found.length ? new Set((await query<{ id: string }>(`select record_id as id from import_row where batch_id = $1 and state in ('created', 'updated') and record_id = any($2::uuid[])`, [b.id, found.map((x) => x.id)])).map((x) => x.id)) : new Set<string>();
    // A record this person may not open is told only when the row already says who it is, and never by name (the same rule as for a referral or a scanned card).
    const { visibleIds } = await import('../../platform/engine.js'); const open = await visibleIds(ctx, type.key, found.map((x) => x.id));
    candidates = found.filter((x) => !own.has(x.id) && (open.has(x.id) || identifies(x.reasons))).slice(0, 5).map(({ id: cid, name, reasons }) => ({ id: cid, name: open.has(cid) ? name : `${An(type.label.toLowerCase())} you cannot open`, reasons }));
  }
  try {
    const changes = await type.check(ctx, id, data, b.options, reasonOf(b, r.n)); const changed = Object.keys(changes); for (const x of (await type.notes?.(ctx, data)) ?? []) issues.push({ ...x, column: b.mapping.find((m) => m.field === x.field)?.column ?? null, level: 'warning' });
    if (id && !changed.length) return { state: 'same', issues, candidates, record_id: id, changed, data };
    return { state: !id && candidates.length && r.decision?.do !== 'create' ? 'duplicate' : id ? 'update' : 'create', issues, candidates, record_id: id, changed: id ? changed : [], data };
  } catch (error) {
    issues.push(...issuesOf(w, error)); const uniqueHit = candidates.length > 0 && !id && issues.every((i) => /already has this value/.test(i.message));
    // A number that must be unique is already on the possible duplicate: the person decides, and "create" is not on offer.
    return uniqueHit ? { state: 'duplicate', issues: issues.map((i) => ({ ...i, level: 'warning' as const })), candidates, record_id: null, changed: [], data } : { ...fail(), candidates, record_id: id };
  }
}
function issuesOf(w: Work, error: unknown): RowIssue[] {
  if (!(error instanceof HttpError)) { console.error('Import row failed', w.b.id, error); return [{ field: null, column: null, message: 'This row could not be saved.', level: 'error' }]; }
  const fields = (error as HttpError & { fields?: Array<{ path: string; message: string }> }).fields;
  return fields?.length ? fields.map((x) => ({ field: x.path, column: w.b.mapping.find((m) => m.field === x.path)?.column ?? null, message: x.message, level: 'error' as const })) : [{ field: null, column: null, message: error.message, level: 'error' }];
}
async function matching(ctx: Ctx, type: ImportType, key: string, value: string): Promise<string[]> {
  const def = getObject(type.key)!; const { listRecords, normalizePhone } = await import('../../platform/engine.js'); const field = def.fields.find((x) => x.key === key);
  if (key === 'id') { const { isUuid } = await import('../../lib/context.js'); if (!isUuid(value)) return []; }
  const wanted = field?.type === 'phone' ? normalizePhone(value) ?? value : field?.format === 'cin' ? value.toUpperCase().replace(/[\s-]/g, '') : value;
  if (key === 'id') return (await query<{ id: string }>(`select id from ${tableOf(def)} where agency_id = $1 and id = $2 and deleted_at is null`, [ctx.agency.id, wanted])).map((r) => r.id);
  return (await listRecords(ctx, type.key, { filters: [{ field: key, op: 'starts_with', value: wanted }], pageSize: 10 })).records.filter((r) => String(r[key] ?? '').toLowerCase() === wanted.toLowerCase()).map((r) => r.id);
}

/** Rows of one file compared with each other. The same unique value twice is an error; the same person twice is a question. */
async function repeated(w: Work): Promise<void> {
  const { b, type } = w; const by = (k: string) => b.mapping.find((m) => m.field === k); const keys = b.mapping.filter((m) => m.field && (m.field === b.match_field || type.fields.find((x) => x.key === m.field)?.unique));
  const name = [by('first_name') ?? by('person_first_name') ?? by('name'), by('last_name') ?? by('person_last_name')].filter((m): m is ColumnMap => Boolean(m)); const proof = [by('date_of_birth') ?? by('person_dob'), by('email'), by('phone') ?? by('person_phone')].filter((m): m is ColumnMap => Boolean(m)); if (!keys.length && !(name.length && proof.length)) return;
  const plain = (r: Row, m: ColumnMap) => { const t = cellOf(m, cellReader(b, r)); return HIDDEN.test(t) ? '' : t.toLowerCase().replace(/[^a-z0-9@.]/g, ''); }; const seen = new Map<string, number>(); const hits: Array<{ n: number; state: RowState; issue: RowIssue }> = [];
  for (const r of await query<Row>(`select n, raw, fixes, state, decision from import_row where batch_id = $1 and state in ('create', 'update', 'duplicate') order by n`, [b.id])) {
    let hit = false; const first = (key: string) => { const at = seen.get(key); if (!at) seen.set(key, r.n); return at; };
    for (const m of keys) { const t = plain(r, m); const at = t ? first(`${m.field}|${t}`) : undefined; if (at) { hit = true; hits.push({ n: r.n, state: 'error', issue: { field: m.field, column: m.column, message: `${m.column}: the same value is in row ${at + 1}.`, level: 'error' } }); } }
    const who = name.map((m) => plain(r, m)).join('|'); if (hit || b.mode !== 'create' || !who.replace('|', '')) continue;
    for (const m of proof) { const t = plain(r, m); const at = t ? first(`${who}|${m.field}|${t}`) : undefined; if (at && r.decision?.do !== 'create') { hits.push({ n: r.n, state: 'duplicate', issue: { field: m.field, column: m.column, message: `Same name and ${type.fields.find((x) => x.key === m.field)!.label.toLowerCase()} as row ${at + 1}.`, level: 'warning' } }); break; } }
  }
  for (const h of hits) await query(`update import_row set state = $3, issues = issues || $4::jsonb where batch_id = $1 and n = $2`, [b.id, h.n, h.state, JSON.stringify([h.issue])]);
}
/** The row beside one existing record: which fields an update would change. */
export async function compareRow(ctx: Ctx, id: string, n: number, recordId: string): Promise<{ changed: string[]; problems: string[]; sure: boolean }> {
  const b = await loadBatch(ctx, id); const [r] = await query<Row>(`select * from import_row where batch_id = $1 and n = $2`, [b.id, n]); if (!r || !r.candidates.some((c) => c.id === recordId)) throw notFound('Row'); const w = await workOf(b, ctx); if (!w) throw forbidden();
  const p = await planRow(w, { ...r, decision: { do: 'update', id: recordId } }); return { changed: p.changed, problems: p.issues.map((i) => i.message), sure: sureMatch(r.candidates.find((c) => c.id === recordId)!.reasons, p.data, await recordOf(ctx, w.type, recordId)) };
}

// ---------- Decisions on rows ----------

const OPEN = `state in ('create', 'update', 'same', 'duplicate', 'error', 'skip')`;
async function replan(ctx: Ctx, b: Batch, rows: Row[]): Promise<void> {
  const w = await workOf(b); if (!w) throw forbidden(); void ctx;
  for (const r of rows) await keepPlan(b, r.n, await planRow(w, r)); await repeated(w); await recount(b.id);
}
const keepPlan = (b: Batch, n: number, p: Awaited<ReturnType<typeof planRow>>) => query(`update import_row set state = $3, issues = $4, candidates = $5, record_id = $6, changed = $7 where batch_id = $1 and n = $2`, [b.id, n, p.state, JSON.stringify(p.issues), sealedJson(b.agency_id, p.candidates), p.record_id, p.changed]);
const readyBatch = async (ctx: Ctx, id: string) => { const b = await loadBatch(ctx, id); assertMine(ctx, b); if (b.status !== 'ready') throw conflict('Rows can be changed after the check and before the import starts.'); return b; };

export async function fixRow(ctx: Ctx, id: string, n: number, values: Record<string, string>): Promise<Row> {
  const b = await readyBatch(ctx, id); const [r] = await query<Row>(`select * from import_row where batch_id = $1 and n = $2 and ${OPEN}`, [b.id, n]); if (!r) throw notFound('Row'); const bad = Object.keys(values).find((c) => !b.headers.includes(c)); if (bad) throw badRequest(`“${bad}” is not a column of this file.`);
  const fixes = { ...r.fixes, ...Object.fromEntries(Object.entries(values).map(([k, v]) => [k, v.slice(0, 5000)])) }; await query(`update import_row set fixes = $3, decision = null where batch_id = $1 and n = $2`, [b.id, n, sealedJson(ctx.agency.id, fixes)]); await replan(ctx, b, [{ ...r, fixes, decision: null }]);
  return (await query<Row>(`select * from import_row where batch_id = $1 and n = $2`, [b.id, n]))[0]!;
}
export async function decideRows(ctx: Ctx, id: string, input: { rows: number[] | null; decision: 'skip' | 'update' | 'create' | 'none'; record_id?: string | null }): Promise<{ changed: number }> {
  const b = await readyBatch(ctx, id); const type = await importType(ctx, b.object); if (input.decision === 'update' && !type.canUpdate) throw badRequest(`${type.plural} can only be added by an import.`);
  const rows = await query<Row>(`select * from import_row where batch_id = $1 and ${input.rows ? `n = any($2::int[]) and ${OPEN}` : `state = 'duplicate' and $2::int[] is null`} order by n`, [b.id, input.rows]); if (!rows.length) throw badRequest('No rows need a decision.');
  const next: Row[] = []; let left = 0;
  for (const r of rows) {
    if (input.decision === 'none') { next.push({ ...r, decision: null }); continue; }
    if (input.decision === 'create' && r.issues.some((i) => /already has this value/.test(i.message))) { left++; continue; }
    const target = input.decision === 'update' ? input.record_id ?? r.candidates[0]?.id ?? null : null; if (input.decision === 'update' && (!target || !r.candidates.some((c) => c.id === target))) { left++; continue; }
    // Several rows at once are joined only where the match is sure. For the others a person names the record.
    if (input.decision === 'update' && !input.record_id && !(await compareRow(ctx, b.id, r.n, target!).then((c) => c.sure, () => false))) { left++; continue; }
    next.push({ ...r, decision: { do: input.decision, id: target } });
  }
  if (!next.length) throw badRequest(input.decision === 'create' ? 'A record with the same unique number exists, so a second one cannot be added.' : 'Choose the record for each of these rows.');
  for (const r of next) await query(`update import_row set decision = $3 where batch_id = $1 and n = $2`, [b.id, r.n, r.decision ? JSON.stringify(r.decision) : null]); await replan(ctx, b, next); return { changed: next.length };
}
export async function rowsOf(ctx: Ctx, id: string, input: { state?: RowState[] | null; page: number; page_size: number }): Promise<{ rows: Array<Row & { record?: Record<string, unknown> }>; total: number }> {
  const b = await loadBatch(ctx, id); const p = [b.id, input.state?.length ? input.state : null]; const where = `batch_id = $1 and ($2::text[] is null or state = any($2))`;
  const [rows, [t]] = await Promise.all([query<Row>(`select n, raw, fixes, state, issues, candidates, decision, record_id, changed, saved, done_at from import_row where ${where} order by n limit $3 offset $4`, [...p, input.page_size, (input.page - 1) * input.page_size]), query<{ n: number }>(`select count(*)::int as n from import_row where ${where}`, p)]);
  // A finished row shows what was saved, not the words of the file. Names of linked records and hidden values come from the record as this person sees it.
  const list = b.source === 'list'; const done = rows.filter((r) => r.record_id && (list || (r.saved && ['created', 'updated', 'kept'].includes(r.state)))); const seen = new Map<string, Record<string, unknown>>();
  if (done.length && b.object !== 'staff') { const { listRecords } = await import('../../platform/engine.js'); for (const x of (await listRecords(ctx, b.object, { filters: [{ field: 'id', op: 'in', value: done.map((r) => r.record_id) }], pageSize: done.length })).records) seen.set(x.id, x); }
  return { total: t!.n, rows: rows.map(({ saved, ...r }) => {
    const x = r.record_id ? seen.get(r.record_id) : undefined; if (x && list && !saved) return { ...r, saved: null, record: x }; if (!x || !saved) return { ...r, saved: null }; const hidden = new Set(x._masked as string[]);
    return { ...r, saved: null, record: { ...x, ...Object.fromEntries(Object.entries(saved).filter(([k]) => !hidden.has(k))) } };
  }) };
}

// ---------- Saving ----------

export async function startRun(ctx: Ctx, id: string): Promise<Batch> {
  const b = await readyBatch(ctx, id); const c = b.counts; if (!((c.create ?? 0) + (c.update ?? 0))) throw badRequest('No row is ready to import.');
  const [s] = await query<Batch>(`update import_batch set status = 'running', started_at = $2, lease_until = null where id = $1 and status = 'ready' returning *`, [b.id, now()]); if (!s) throw conflict('This import has already started.');
  await note(ctx, b, 'import', `Started an import: ${count((c.create ?? 0), 'record')} to add, ${c.update ?? 0} to update`); kick(); return s;
}
export async function controlBatch(ctx: Ctx, id: string, what: 'pause' | 'resume' | 'cancel'): Promise<Batch> {
  const b = await loadBatch(ctx, id); assertMine(ctx, b); const from: Record<typeof what, Status[]> = { pause: ['running'], resume: ['paused'], cancel: ['matching', 'checking', 'ready', 'running', 'paused'] }; if (!from[what].includes(b.status)) throw conflict(`This import can’t be ${what === 'cancel' ? 'canceled' : `${what}d`} right now.`);
  const started = Boolean(b.started_at); const to: Status = what === 'pause' ? 'paused' : what === 'resume' ? 'running' : 'cancelled';
  const [s] = await query<Batch>(`update import_batch set status = $2, lease_until = null, finished_at = case when $2 = 'cancelled' then $3 else finished_at end, undo_until = case when $2 = 'cancelled' and $4 then $5::timestamptz else undo_until end where id = $1 and status = $6 returning *`, [b.id, to, now(), started, undoUntil(ctx), b.status]); if (!s) throw conflict('This import just changed. Review it again.');
  await note(ctx, b, 'import', `${{ pause: 'Paused', resume: 'Resumed', cancel: 'Canceled' }[what]} an import`); if (what === 'resume') kick(); return s;
}
export const undoUntil = (ctx: { agency: { settings: Record<string, unknown> } }) => new Date(now().getTime() + importSettings(ctx.agency).undo_days * 86_400_000);

/** The values a record had, for the fields the row changes, so that an undo can put them back. */
async function beforeOf(b: Batch, id: string, keys: string[]): Promise<Record<string, unknown>> {
  const [r] = await query<Record<string, unknown>>(`select * from ${tableOf(b.object)} where id = $1 and agency_id = $2`, [id, b.agency_id]); const custom = (r?.custom ?? {}) as Record<string, unknown>; return Object.fromEntries(keys.map((k) => [k, r && k in r ? r[k] : custom[k] ?? null]));
}
export async function saveRow(w: Work, r: Row): Promise<void> {
  const { b, ctx, type } = w; const done = (state: RowState, more: Partial<Row> = {}) => query(`update import_row set state = $3, issues = $4, record_id = coalesce($5, record_id), changed = $6, before = $7, saved = $8, done_at = $9 where batch_id = $1 and n = $2`, [b.id, r.n, state, JSON.stringify(more.issues ?? []), more.record_id ?? null, more.changed ?? [], sealedJson(ctx.agency.id, more.before), sealedJson(ctx.agency.id, more.saved), now()]);
  // The server stopped while this row was being saved. The history of the record says whether it got there.
  if (r.state === 'working') { const [made] = await query<{ record_id: string; action: string }>(`select record_id, action from audit_log where agency_id = $1 and object = $2 and reason = $3 and at >= $4 order by at limit 1`, [b.agency_id, type.key === 'staff' ? 'staff_profile' : b.object, reasonOf(b, r.n), b.started_at]); if (made) { await done(made.action === 'create' ? 'created' : 'updated', { record_id: made.record_id }); return; } }
  await query(`update import_row set state = 'working' where batch_id = $1 and n = $2`, [b.id, r.n]);
  const p = await planRow(w, r); if (p.state !== 'create' && p.state !== 'update') { await done(p.state === 'same' ? 'unchanged' : p.state === 'skip' ? 'skipped' : 'failed', { issues: p.state === 'duplicate' && !p.issues.length ? [{ field: null, column: null, message: 'A possible duplicate was added after the check.', level: 'error' }] : p.issues, record_id: p.record_id }); return; }
  try {
    const before = p.record_id ? await beforeOf(b, p.record_id, p.changed) : null; const saved = await type.save(ctx, p.record_id, p.data, { ...b.options, file: b.file_name }, reasonOf(b, r.n)); const target = type.key === 'staff' ? {} : await beforeOf(b, saved.id, p.record_id ? p.changed : Object.keys(p.data));
    await done(p.record_id ? 'updated' : 'created', { record_id: saved.id, changed: p.record_id ? p.changed : [], before: before ?? undefined, saved: target });
  } catch (error) { await done('failed', { issues: issuesOf(w, error), record_id: p.record_id }); }
}

export async function recount(id: string): Promise<Batch['counts']> { const rows = await query<{ state: RowState; n: number }>(`select state, count(*)::int as n from import_row where batch_id = $1 group by state`, [id]); const counts = Object.fromEntries(rows.map((r) => [r.state, r.n])); await query(`update import_batch set counts = $2 where id = $1`, [id, JSON.stringify(counts)]); return counts; }

// ---------- Undo ----------

export async function startUndo(ctx: Ctx, id: string): Promise<Batch> {
  const b = await loadBatch(ctx, id); assertMine(ctx, b); if (b.object === 'staff') throw badRequest('Undo doesn’t remove staff. Deactivate them on their staff record.'); if (!['done', 'cancelled'].includes(b.status) || !b.undo_until) throw conflict('Only a finished import can be undone.'); if (new Date(b.undo_until) < now()) throw conflict('The time to undo this import has passed.');
  if (!ctx.can(`${b.object}.delete`) && (b.counts.created ?? 0)) throw forbidden('Your role does not allow you to delete these records, so an administrator must undo this import.');
  const [s] = await query<Batch>(`update import_batch set status = 'undoing', undone_at = $2, undone_by_name = $3, lease_until = null where id = $1 returning *`, [b.id, now(), ctx.user.name]); await note(ctx, b, 'import', 'Undid an import'); kick(); return s!;
}
/** Why a record stays: a person has worked on it since, or something now depends on it. */
async function keptBecause(b: Batch, r: Row): Promise<string | null> {
  const key = b.object; const reason = reasonOf(b, r.n);
  const who = await changedBy(b.agency_id, key, r.record_id!, r.done_at!, reason); if (who) return `Changed by ${who} after the import.`;
  if (r.state !== 'created') return null;
  for (const o of allObjects()) for (const x of o.fields) if (x.type === 'lookup' && x.ref === key) {
    const [used] = await query<{ id: string }>(`select t.id from ${tableOf(o)} t where t.agency_id = $1 and t."${x.key}" = $2 and t.deleted_at is null and coalesce(t.created_by, '') not in ('system', 'system-automation') and not exists (select 1 from import_row i where i.batch_id = $3 and i.record_id = t.id) limit 1`, [b.agency_id, r.record_id, b.id]); if (used) return `Used by ${an(o.label.toLowerCase())} added after the import.`;
  }
  return null;
}
/** Records whose own rule keeps them once signed or sent. Undoing the import that made one takes it back: it was never the agency's own. */
const PART_OF_IMPORT = new Set(['consent', 'referral_out', 'care_plan', 'form_response', 'partner_agreement']);
async function undoRow(ctx: Ctx, b: Batch, r: Row): Promise<void> {
  const reason = `Undo of import ${b.number}`; let why = await keptBecause(b, r);
  if (!why) try {
    // Undoing an import takes back its draft notes too; a signed one stays (the note's own hook refuses it).
    if (r.state === 'created') await deleteRecord(ctx, b.object, r.record_id!, { system: true, reason, skipHooks: PART_OF_IMPORT.has(b.object) || b.object === 'note' && (await query(`select 1 from o_note where id = $1 and agency_id = $2 and status = 'draft'`, [r.record_id, ctx.agency.id])).length > 0 });
    else { const current = await beforeOf(b, r.record_id!, r.changed); const back = Object.fromEntries(r.changed.filter((k) => JSON.stringify(current[k] ?? null) === JSON.stringify(r.saved?.[k] ?? null)).map((k) => [k, r.before?.[k] ?? null])); if (Object.keys(back).length) await updateRecord(ctx, b.object, r.record_id!, { ...back, [Symbol.for('supportsync.system_write')]: true }, { system: true, quiet: true, reason }); }
  } catch (e) { why = e instanceof HttpError ? e.message : 'It could not be undone.'; }
  await query(`update import_row set state = $3, issues = $4 where batch_id = $1 and n = $2`, [b.id, r.n, why ? 'kept' : 'undone', JSON.stringify(why ? [{ field: null, column: null, message: why, level: 'warning' }] : [])]);
}

// ---------- The line of work ----------

const CHUNK = 20; const LEASE_MS = 60_000;
/** Takes the next import with work left, does a part of it, and gives it back. Two servers never take the same one. */
export async function importStep(): Promise<boolean> {
  const at = now(); const [b] = await query<Batch>(`update import_batch set lease_until = $2 where id = (select id from import_batch where status in ('checking', 'running', 'undoing') and (lease_until is null or lease_until < $1) order by created_at limit 1 for update skip locked) returning *`, [at, new Date(at.getTime() + LEASE_MS)]); return b ? inAgency(b.agency_id, () => partOf(b)) : false;
}
async function partOf(b: Batch): Promise<boolean> {
  try {
    const w = await workOf(b); if (!w) { await finish(b, 'failed', 'The person who started this import no longer has access.'); return true; }
    const states: Record<string, string[]> = { checking: ['new'], running: ['working', 'create', 'update'], undoing: ['created', 'updated'] }; const wanted = states[b.status]!;
    const rows = await query<Row>(`select * from import_row where batch_id = $1 and state = any($2) order by ${b.status === 'undoing' ? 'n desc' : `(state = 'working') desc, n`} limit ${CHUNK}`, [b.id, wanted]);
    for (const r of rows) { if (b.status === 'checking') await keepPlan(b, r.n, await planRow(w, r)); else if (b.status === 'running') await saveRow(w, r); else await undoRow(w.ctx, b, r); }
    const c = await recount(b.id); if (rows.length === CHUNK) return true;
    if (b.status === 'checking') { await repeated(w); await recount(b.id); await query(`update import_batch set status = 'ready' where id = $1 and status = 'checking'`, [b.id]); }
    else if (b.status === 'running') await finish(b, 'done', null, undoUntil(w.ctx)); else { await query(`update import_batch set undo_result = $2 where id = $1`, [b.id, JSON.stringify({ undone: c.undone ?? 0, kept: c.kept ?? 0 })]); await finish(b, 'undone', null); }
  } catch (error) { console.error('Import stopped', b.id, error); await finish(b, 'failed', 'The import stopped before it was finished.'); } finally { await query(`update import_batch set lease_until = null where id = $1`, [b.id]); }
  return true;
}
export async function finish(b: Batch, status: Status, problem: string | null, until: Date | null = null): Promise<void> {
  const [s] = await query<Batch>(`update import_batch set status = $2, problem = $3, finished_at = coalesce($4, finished_at), undo_until = coalesce($5, undo_until) where id = $1 and status = $6 returning *`, [b.id, status, problem, status === 'undone' ? null : now(), until, b.status]); if (!s || !['wizard', 'list'].includes(b.source)) return;
  // An import tells nobody, so what other records keep of these facts is worked out here (platform/facts.ts).
  if (status === 'done' || status === 'undone') await inAgency(b.agency_id, async () => settleAgency(await systemCtx(b.agency_id))).catch(logFailure('Working out the kept facts after an import'));
  const c = s.counts; const words = status === 'done' ? `${c.created ?? 0} added, ${c.updated ?? 0} updated, ${c.failed ?? 0} failed` : status === 'undone' ? `${c.undone ?? 0} undone, ${c.kept ?? 0} kept` : problem;
  await audit({ agencyId: b.agency_id, userId: b.created_by, userName: b.created_by_name, action: 'import', object: b.object, recordId: b.id, recordLabel: `Import ${b.number}`, summary: status === 'failed' ? 'An import stopped' : `Import finished: ${words}` });
  // Counts only: a notice never says who is in the file.
  await notify(b.agency_id, b.created_by, { event: 'import.finished', title: status === 'failed' ? `Import ${b.number} stopped` : status === 'undone' ? `Import ${b.number} was undone` : `Import ${b.number} is finished`, body: words, link: `/imports/${b.id}`, countsOnly: true });
}
let busy = false; let timer: Job | null = null;
export async function drainImports(): Promise<void> { if (busy) return; busy = true; try { while (!leaving() && await importStep()); } finally { busy = false; } }
const kick = () => { if (process.env.NODE_ENV !== 'test' && timer) setImmediate(() => inBackground(drainImports().catch((e: Error) => console.error('Imports failed', e)))); };
export function startImportJobs(log: { error: (o: object, m: string) => void }): void { if (timer) return; timer = every(() => drainImports().then(forgetRows).catch((e: Error) => log.error({ error: e.message }, 'Imports failed')), 5_000); }
/** The rows of a file hold what people wrote about members. They are needed for the undo and are removed after it; the counts stay. */
export async function forgetRows(): Promise<void> {
  const old = await query<{ id: string }>(`update import_batch set rows_removed_at = $1 where rows_removed_at is null and source <> 'migration' and status not in ('checking', 'running', 'undoing') and coalesce(undo_until, created_at + interval '30 days') < $1 returning id`, [now()]);
  if (old.length) await query(`update import_row set raw = '[]', fixes = '{}', before = null, saved = null, candidates = '[]' where batch_id = any($1::uuid[])`, [old.map((o) => o.id)]);
}
