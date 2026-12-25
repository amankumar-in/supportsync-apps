// What a person reads before a return file leaves: every issue with its rule and source page, the warnings to accept, what changed since the last
// period, who works on the gaps, and afterwards the proof in one download. Precedent: the validation and SNIP reports of Edifecs XEngine.
import { z } from 'zod';
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest } from '../../lib/errors.js';
import { count, usDay } from '../../lib/words.js';
import { dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { getRecord } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { closeTask, createTask } from '../clinical/common.js';
import { buildZip, uniqueNames } from '../documents/zip.js';
import { readBlob } from '../documents/storage.js';
import { effective, producedColumns, SENT, type OutboundKind, type OutProblem, type StoredRow } from './outbound.js';
import { codesOf, columnsOf, FILE_NAMES, isFileKind, valueListFor, type FileKind } from './schema.js';
import type { Proof, SendRow } from './send.js';
import { logEvent } from './settings.js';
import { readKept } from './store.js';
import { writeCsv } from './table.js';

export interface AcceptedWarning { key: string; message: string; rows: number; reason: string; by: string; byName: string; at: string }
/** The rule behind a problem, in words. */
export const RULES: Record<string, string> = {
  unknown_column: 'Column is not part of the layout', required: 'Required on every row', conditional: 'Required under this condition', code: 'Value is not on the state’s code list', format: 'Wrong format', zip_placeholder: 'Placeholder ZIP code', homeless_placeholder: 'Placeholder for a member without an address', placeholder_wording: 'Placeholder in other words than the state’s',
  denial_without_denied: 'Denial reason without a denied status', protected_contact: 'Protected contact details', agency_phone: 'Agency number instead of the care manager’s', outreach_not_recorded: 'Outreach without an attempt', after_end: 'Contact after the end of ECM', two_cases: 'Two open cases', enrollment_unsupported: 'Enrollment without what it needs', uncounted: 'Contact method without a column',
};
export const ruleOf = (code: string) => RULES[code] ?? 'Check of the product';
const day = (value: unknown): string => (value instanceof Date ? value.toISOString().slice(0, 10) : String(value ?? '').slice(0, 10));
const included = (fileId: string, agencyId: string) => query<StoredRow>(`select * from exchange_file_row where agency_id = $1 and file_id = $2 and excluded = false order by row_index`, [agencyId, fileId]);

/** Warnings of one kind are accepted together: the same check on the same column. */
export async function warningGroups(agencyId: string, fileId: string): Promise<Array<{ key: string; message: string; rows: number }>> {
  const groups = new Map<string, { key: string; message: string; rows: Set<string> }>();
  for (const r of await included(fileId, agencyId)) for (const p of r.problems) if (p.level === 'warning') { const key = `${p.code}|${p.column ?? ''}`; const g = groups.get(key) ?? { key, message: p.message, rows: new Set<string>() }; g.rows.add(r.id); groups.set(key, g); }
  return [...groups.values()].map((g) => ({ ...g, rows: g.rows.size }));
}

export interface Issue { row: number; member: string | null; column: string | null; column_id: string | null; level: 'error' | 'warning'; rule: string; message: string; page: number | string | null }
/** Every issue of a file, received or prepared. */
export async function issuesOf(ctx: Ctx, file: RecordRow): Promise<Issue[]> {
  const labels = new Map(isFileKind(file.kind) ? columnsOf(file.kind, String(file.schema_version ?? '') || undefined).map((c) => [c.id, c]) : []);
  const rows = await query<{ row_index: number; member_label: string | null; problems: OutProblem[] }>(`select row_index, member_label, problems from exchange_file_row where agency_id = $1 and file_id = $2 and excluded = false and cardinality(levels) > 0 order by row_index`, [ctx.agency.id, file.id]);
  return rows.flatMap((r) => r.problems.map((p) => ({ row: r.row_index + 1, member: r.member_label, column: p.label ?? labels.get(p.column ?? '')?.label ?? null, column_id: p.column ?? null, level: p.level as Issue['level'], rule: ruleOf(p.code), message: p.message, page: p.page ?? labels.get(p.column ?? '')?.page ?? null })));
}
const reportCsv = (issues: Issue[]) => writeCsv([['Row', 'Member', 'Column', 'Severity', 'Rule', 'Problem', 'DHCS guide page'], ...issues.map((i) => [String(i.row), i.member ?? '', i.column ?? '', i.level === 'error' ? 'Error' : 'Warning', i.rule, i.message, i.page ? String(i.page) : '']), [], ['Errors', String(issues.filter((i) => i.level === 'error').length)], ['Warnings', String(issues.filter((i) => i.level === 'warning').length)]], ',', { encoding: 'utf-8-bom' });
export async function validationReport(ctx: Ctx, file: RecordRow, filter: { level?: string | null; column?: string | null }): Promise<{ issues: Issue[]; total: { errors: number; warnings: number }; columns: Array<{ id: string; label: string; n: number }> }> {
  const all = await issuesOf(ctx, file); const columns = new Map<string, { id: string; label: string; n: number }>();
  for (const i of all) if (i.column_id) { const c = columns.get(i.column_id) ?? { id: i.column_id, label: i.column ?? i.rule, n: 0 }; c.n += 1; columns.set(i.column_id, c); }
  return { issues: all.filter((i) => (!filter.level || i.level === filter.level) && (!filter.column || i.column_id === filter.column)), total: { errors: all.filter((i) => i.level === 'error').length, warnings: all.filter((i) => i.level === 'warning').length }, columns: [...columns.values()].sort((a, b) => b.n - a.n) };
}
export async function reportFile(ctx: Ctx, file: RecordRow, filter: { level?: string | null; column?: string | null }): Promise<Buffer> {
  const { issues } = await validationReport(ctx, file, filter); await logEvent(ctx, file.id, 'report_downloaded', 'Downloaded the validation report.');
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'export', rows: issues.length, object: 'exchange_file', recordId: file.id, recordLabel: String(file.number), summary: 'Downloaded the validation report of a plan data file', ip: ctx.ip, userAgent: ctx.userAgent }); return reportCsv(issues);
}

/** A stored code with its label, for every column that has a list. */
export const labelsOf = (kind: FileKind, version?: string): Record<string, Record<string, string>> => Object.fromEntries(columnsOf(kind, version).flatMap((c) => {
  const codes: Array<[string, string]> = c.codes ? codesOf(c.codes, kind, version).map((x) => [x.code, x.meaning]) : c.format === 'ind1' || c.format.startsWith('ind10') ? [['1', 'Yes'], ['0', 'No'], ['NA', 'Not applicable']] : (valueListFor(c)?.values ?? []).map((v) => (typeof v === 'string' ? [v, v] : [v.code, v.meaning]) as [string, string]);
  return codes.length ? [[c.id, Object.fromEntries(codes)]] : [];
}));

const kindOf = (file: RecordRow) => file.kind as OutboundKind;
/** Columns that differ in every file by themselves. */
const always = (kind: OutboundKind) => new Set([...producedColumns(kind), ...columnsOf(kind).filter((c) => /Reporting Period$/i.test(c.label)).map((c) => c.id)]);
const shown = (row: StoredRow) => effective(row);
const same = (kind: OutboundKind, a: StoredRow, b: StoredRow) => { const skip = always(kind); const text = (r: StoredRow) => JSON.stringify([Object.entries(shown(r)).filter(([k]) => !skip.has(k)).sort(([x], [y]) => (x < y ? -1 : 1)), Object.entries(r.extras ?? {}).sort(([x], [y]) => (x < y ? -1 : 1))]); return text(a) === text(b); };
/** Whether a corrected version says exactly what the version before it said, in the same packaging. */
export async function sameAsBefore(ctx: Ctx, file: RecordRow): Promise<boolean> {
  const before = await getRecord(ctx, 'exchange_file', String(file.previous_file_id), { system: true }); if (Number(before.profile_version ?? 1) !== Number(file.profile_version ?? 1) || before.schema_version !== file.schema_version || before.entered_by_hand === true) return false;
  const [a, b] = [await included(before.id, ctx.agency.id), await included(file.id, ctx.agency.id)]; if (a.length !== b.length) return false; const old = new Map(a.map((r) => [r.row_key, r])); return b.every((r) => { const o = old.get(r.row_key); return o !== undefined && same(kindOf(file), o, r); });
}
export interface Changed { row: number; member: string; cells: Array<{ column: string; before: string; after: string }> }
/** This file beside the last one the plan got: the version it corrects, else the period before. */
export async function comparePeriods(ctx: Ctx, file: RecordRow): Promise<{ with: { id: string; number: string; period_start: string; period_end: string } | null; added: string[]; removed: string[]; changed: Changed[]; unchanged: number }> {
  const kind = kindOf(file);
  const [before] = await query<{ id: string; number: string; period_start: string; period_end: string }>(`select id, number, period_start::text as period_start, period_end::text as period_end from o_exchange_file where agency_id = $1 and deleted_at is null and ${file.previous_file_id ? 'id = $2' : `kind = $2 and payer_id = $3 and direction = 'outbound' and row_count is not null and status = any($4::text[]) and period_end < $5::date`} order by period_end desc, version desc limit 1`,
    file.previous_file_id ? [ctx.agency.id, file.previous_file_id] : [ctx.agency.id, kind, file.payer_id, SENT, day(file.period_start)]);
  if (!before) return { with: null, added: [], removed: [], changed: [], unchanged: 0 };
  // One row per member: a member's further status rows are not a second member. A new case of the same member is a change, not a new member.
  const main = (rows: StoredRow[]) => { const out = new Map<string, StoredRow>(); for (const r of rows) { const k = kind === 'OUTREACH' ? String(r.row_key) : String(r.member_id ?? r.row_key); if (!out.has(k)) out.set(k, r); } return out; };
  const old = main(await included(before.id, ctx.agency.id)); const next = main(await included(file.id, ctx.agency.id)); const labels = labelsOf(kind); const skip = always(kind); const changed: Changed[] = []; let unchanged = 0; const added: string[] = [];
  const say = (id: string, v: string | undefined) => (v ? labels[id]?.[v] ?? v : '');
  for (const [k, r] of next) {
    const o = old.get(k); if (!o) { added.push(r.member_label ?? ''); continue; } old.delete(k); const [a, b] = [shown(o), shown(r)];
    const cells = columnsOf(kind).filter((c) => !skip.has(c.id) && (a[c.id] ?? '') !== (b[c.id] ?? '')).map((c) => ({ column: c.label, before: say(c.id, a[c.id]), after: say(c.id, b[c.id]) })); if (cells.length) changed.push({ row: r.row_index + 1, member: r.member_label ?? '', cells }); else unchanged += 1;
  }
  return { with: before, added: [...new Set(added)], removed: [...new Set([...old.values()].map((r) => r.member_label ?? ''))], changed, unchanged };
}

// ---------- gaps as tasks ----------
const gapKey = (fileId: string, rowKey: string) => `exchange_file_row:${fileId}:${rowKey}`;
/** Who has which row: row key to the person's name. */
export async function gapOwners(ctx: Ctx, fileId: string): Promise<Record<string, string>> {
  return Object.fromEntries((await query<{ source_key: string; name: string | null }>(`select t.source_key, u.name from o_task t left join "user" u on u.id = t.assignee_id where t.agency_id = $1 and t.source_key like $2 and t.deleted_at is null and t.status not in ('done', 'cancelled')`, [ctx.agency.id, `${gapKey(fileId, '')}%`])).map((t) => [t.source_key.slice(gapKey(fileId, '').length), t.name ?? '']));
}
/** A row without problems, left out or gone has nothing left to do. */
export async function syncGapTasks(ctx: Ctx, fileId: string): Promise<void> {
  const owned = Object.keys(await gapOwners(ctx, fileId)); if (!owned.length) return; const file = await getRecord(ctx, 'exchange_file', fileId, { system: true });
  const open = file.status === 'cancelled' ? new Set<string>() : new Set((await included(fileId, ctx.agency.id)).filter((r) => r.problems.length).map((r) => r.row_key)); for (const key of owned) if (!open.has(key)) await closeTask(ctx, gapKey(fileId, key));
}
defineAction({
  name: 'assign_plan_file_gaps', title: 'Assign gaps of a return file', effect: 'change', permission: ['plan_files.send'], description: 'Gives rows of a return file with missing or wrong facts to a person, one task per case. A task closes by itself when the row is clean.',
  input: z.object({ row_ids: z.array(z.uuid()).min(1, 'Choose at least one row.').max(500).describe('The rows.'), user_id: z.string().min(1, 'Owner is required.').describe('Who records what is missing.'), due_date: z.iso.date().nullish().describe('Due date.') }),
  run: async (ctx, i) => {
    const rows = await query<StoredRow & { number: string; status: string }>(`select r.*, f.number, f.status from exchange_file_row r join o_exchange_file f on f.id = r.file_id where r.agency_id = $1 and r.id = any($2::uuid[]) and f.direction = 'outbound' and f.deleted_at is null`, [ctx.agency.id, i.row_ids]);
    if (rows.length < new Set(i.row_ids).size || rows.some((r) => r.status !== 'draft')) throw badRequest('This file changed meanwhile. Reload the page.'); const open = rows.filter((r) => r.problems.length && !r.excluded); if (!open.length) throw badRequest('These rows have nothing to fix.');
    const [who] = await query(`select 1 from membership where agency_id = $1 and user_id = $2 and status = 'active'`, [ctx.agency.id, i.user_id]); if (!who) throw fieldError('user_id', 'Choose somebody who works here.');
    for (const r of open) {
      const key = gapKey(r.file_id, String(r.row_key)); await closeTask(ctx, key); const episode = r.links.find((l) => l.object === 'episode')?.id ?? null;
      await createTask(ctx, { subject: 'Complete the record: the plan file shows what is missing', short: 'Complete the record', lines: [['File', `${String(r.number)}, row ${r.row_index + 1}`], r.problems.map((p) => p.message).join('\n').slice(0, 2000)], type: 'follow_up', priority: r.problems.some((p) => p.level === 'error') ? 'high' : 'normal', due_date: i.due_date ?? null, assignee_id: i.user_id, member_id: r.member_id, episode_id: episode, ...(episode ? { words: true as const } : {}), source: 'Plan data files', source_key: key });
    }
    await logEvent(ctx, open[0]!.file_id, 'gaps_assigned', `${count(open.length, 'row')} assigned.`); return { assigned: open.length };
  },
});

// ---------- the proof ----------
/** Everything that shows what was sent and received: the file, its fingerprint, the report, the accepted warnings, each delivery, the plan's answer, the history and the receipts. */
export async function proofPack(ctx: Ctx, file: RecordRow): Promise<{ data: Buffer; name: string }> {
  const zone = ctx.agency.timezone; const at = (v: unknown) => (v ? new Date(String(v)).toLocaleString('en-US', { timeZone: zone, dateStyle: 'medium', timeStyle: 'short' }) : ''); const entries: Array<{ name: string; data: Buffer }> = []; const csv = (rows: string[][]) => writeCsv(rows, ',', { encoding: 'utf-8-bom' });
  if (file.sha256) entries.push({ name: String(file.file_name), data: await readKept(ctx.agency.id, String(file.sha256)) });
  const [payer] = await query<{ name: string }>(`select name from o_payer where agency_id = $1 and id = $2`, [ctx.agency.id, file.payer_id]); const sends = await query<SendRow>(`select * from exchange_send where agency_id = $1 and file_id = $2 order by recorded_at`, [ctx.agency.id, file.id]);
  entries.push({ name: 'Summary.csv', data: csv([['File', isFileKind(file.kind) ? FILE_NAMES[file.kind].name : 'Other file'], ['Number', String(file.number)], ['Version', String(file.version ?? 1)], ['Health plan', payer?.name ?? ''], ['Period', file.period_start ? `${usDay(day(file.period_start))} to ${usDay(day(file.period_end))}` : ''], ['File name', String(file.file_name ?? '')], ['SHA-256 fingerprint', String(file.sha256 ?? '')], ['Rows', String(file.row_count ?? '')],
    ['Plan confirmed on', file.ack_on ? usDay(day(file.ack_on)) : ''], ['Plan’s reference', String(file.ack_reference ?? '')], ['Prepared', usDay(dayIn(zone, now()))]]) });
  if (isFileKind(file.kind)) entries.push({ name: 'Validation report.csv', data: reportCsv(await issuesOf(ctx, file)) });
  const accepted = (file.warning_reasons as AcceptedWarning[] | null) ?? []; if (accepted.length) entries.push({ name: 'Accepted warnings.csv', data: csv([['Warning', 'Rows', 'Reason', 'Accepted by', 'On'], ...accepted.map((a) => [a.message, String(a.rows), a.reason, a.byName, at(a.at)])]) });
  if (sends.length) entries.push({ name: 'Deliveries.csv', data: csv([['Destination', 'State', 'Sent', 'By', 'Manually', 'Reference', 'File name', 'File hash', 'Encrypted', 'Attempts', 'Send key'], ...sends.map((s) => [s.destination, s.state, at(s.sent_at), s.user_name ?? '', s.by_hand ? 'Yes' : 'No', s.reference ?? '', s.sent_name ?? '', s.sent_sha256 ?? String(file.sha256 ?? ''), s.encrypted ? 'Yes' : 'No', String(s.tries), s.send_key])]) });
  const events = await query<{ at: Date; user_name: string; summary: string }>(`select at, user_name, summary from exchange_event where agency_id = $1 and file_id = $2 order by at`, [ctx.agency.id, file.id]); entries.push({ name: 'History.csv', data: csv([['When', 'Who', 'What'], ...events.map((e) => [at(e.at), e.user_name ?? '', e.summary])]) });
  for (const p of (file.proof as Proof[] | null) ?? []) { const d = await getRecord(ctx, 'document', p.document_id); entries.push({ name: String(d.name), data: await readBlob(ctx.agency.id, String(d.sha256)) }); }
  const names = uniqueNames(entries.map((e) => e.name)); await logEvent(ctx, file.id, 'proof_downloaded', 'Downloaded the proof pack.');
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'export', rows: Number(file.row_count ?? 0), object: 'exchange_file', recordId: file.id, recordLabel: String(file.number), summary: 'Downloaded the proof pack of a plan data file', ip: ctx.ip, userAgent: ctx.userAgent });
  return { data: buildZip(entries.map((e, n) => ({ ...e, name: names[n]! })), now()), name: `${String(file.number)}_proof.zip` };
}
