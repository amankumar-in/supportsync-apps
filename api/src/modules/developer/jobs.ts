// Large loads and extracts, as jobs that the other system asks about. A load goes through the same checks and history as the import wizard, a thousand rows at a time, and
// can be undone there. An extract waits for the privacy officer every time, like a data export from the screens, and its files stand in the same list for seven days.
// Precedent: Salesforce Bulk API 2.0 (jobs, states, results by row).
import { query } from '../../db/client.js';
import { keepFile } from '../../platform/kept-files.js';
import { across, inAgency } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import type { AgencyRow, Ctx } from '../../lib/context.js';
import { badRequest, conflict, fieldError, HttpError, logFailure, notFound } from '../../lib/errors.js';
import { audit } from '../../platform/audit.js';
import { listChanged } from '../../platform/engine.js';
import { closeTask, createTask, notify } from '../clinical/common.js';
import { officerFor } from '../compliance/settings.js';
import { dropBuffer, readBlob } from '../documents/storage.js';
import { setApiReader, type ExportRow } from '../export/agency-export.js';
import { importRowsNow } from '../imports/api.js';
import { importType } from '../imports/types.js';
import { assertNotOff } from '../platform-console/switches.js';
import { systemCtx } from '../workflow/store.js';
import { offered } from './catalog.js';
import { ctxOfKey, type Caller, type KeyRow } from './keys.js';
import { shape, typeFor, writableFields } from './records.js';
import { LIMITS } from './versions.js';

type Sent = Record<string, unknown>; interface RowResult { row: number; status: string; id?: string; message?: string }
export interface JobRow { id: string; agency_id: string; key_id: string; object: string; mode: 'create' | 'upsert'; match_field: string | null; state: 'queued' | 'running' | 'done' | 'failed' | 'stopped'; total: number; done: number; failed: number; results: RowResult[]; imports: string[]; problem: string | null; created_at: Date; started_at: Date | null; finished_at: Date | null }
const COLUMNS = 'id, agency_id, key_id, object, mode, match_field, state, total, done, failed, results, imports, problem, created_at, started_at, finished_at'; const PART = 1000;
const when = (d: Date | null) => (d ? new Date(d).toISOString() : null);
export const jobView = (j: JobRow) => ({ id: j.id, kind: 'load' as const, record_type: j.object, mode: j.mode, match_field: j.match_field, state: j.state, records: j.total, finished: j.done, failed: j.failed, problem: j.problem, created_at: when(j.created_at), started_at: when(j.started_at), finished_at: when(j.finished_at) });

export async function startLoad(c: Caller, i: { record_type: string; mode: 'create' | 'upsert'; match_field?: string | null; records: Sent[] }): Promise<ReturnType<typeof jobView>> {
  const { object: o } = await typeFor(c, i.record_type, 'write'); if (!c.key.scopes.load) throw new HttpError(403, 'not_in_scope', 'This key does not include load jobs.');
  if (i.records.length > LIMITS.loadRows) throw fieldError('records', `records: a job holds up to ${LIMITS.loadRows.toLocaleString('en-US')} records.`); const type = await importType(c.ctx, o.key); const may = new Set(writableFields(o).map((f) => f.key).filter((k) => type.fields.some((f) => f.key === k)));
  if (i.mode === 'upsert' && !i.match_field) throw fieldError('match_field', 'match_field is required when mode is upsert.'); if (i.match_field && !type.matchFields.some((m) => m.key === i.match_field)) throw fieldError('match_field', `match_field: choose ${type.matchFields.map((m) => m.key).join(', ') || 'another mode, because this record type has no unique field'}.`);
  const odd = [...new Set(i.records.flatMap((r) => Object.keys(r)))].find((k) => !may.has(k) && k !== i.match_field && k !== 'owner_id'); if (odd) throw fieldError('records', `“${odd}” is not a field that can be loaded into ${o.plural.toLowerCase()}.`);
  const [w] = await query<{ n: number }>(`select count(*)::int as n from api_job where key_id = $1 and state in ('queued', 'running')`, [c.key.id]); if (w!.n >= LIMITS.loadsWaiting) throw new HttpError(429, 'too_many_jobs', `${LIMITS.loadsWaiting} jobs of this key are waiting. Ask again when one has finished.`);
  // What was sent waits in the file store and is erased when the job has ended.
  const [j] = await query<JobRow>(`insert into api_job (agency_id, key_id, object, mode, match_field, total, body, created_at) values ($1,$2,$3,$4,$5,$6,$7,$8) returning ${COLUMNS}`, [c.agency.id, c.key.id, o.key, i.mode, i.mode === 'upsert' ? i.match_field : null, i.records.length, await keepFile(c.agency.id, Buffer.from(JSON.stringify(i.records))), now()]);
  await audit({ agencyId: c.agency.id, userId: c.ctx.user.id, userName: c.ctx.user.name, action: 'import', object: o.key, summary: `Started a load of ${i.records.length} ${o.plural.toLowerCase()} through the API`, ip: c.ctx.ip, userAgent: c.ctx.userAgent }); return jobView(j!);
}
async function runLoad(id: string): Promise<void> {
  const at = now(); const [j] = await query<JobRow & { body: Buffer; key: KeyRow; agency: AgencyRow }>(`update api_job j set state = 'running', started_at = coalesce(j.started_at, $2), lease_until = $3 from api_key k, agency a where j.id = $1 and (j.state = 'queued' or (j.state = 'running' and j.lease_until < $2)) and k.id = j.key_id and a.id = j.agency_id returning ${COLUMNS.split(', ').map((x) => `j.${x}`).join(', ')}, j.body, row_to_json(k) as key, row_to_json(a) as agency`, [id, at, new Date(at.getTime() + 15 * 60_000)]); if (!j) return;
  const end = (state: JobRow['state'], problem: string | null) => query(`update api_job set state = $2, problem = $3, body = null, lease_until = null, finished_at = $4 where id = $1 and state = 'running'`, [id, state, problem, now()]);
  try {
    if (j.key.state !== 'active') { await end('stopped', 'The key was ended.'); return; } const ctx = await ctxOfKey(j.agency, j.key, 'job', 'SupportSync API'); const rows = JSON.parse(j.body.toString()) as Sent[];
    // Parts that were saved before the server stopped are not saved again.
    for (let from = j.results.length; from < rows.length; from += PART) {
      const { results, import_id: made } = await importRowsNow(ctx, j.object, { rows: rows.slice(from, from + PART), matchField: j.match_field ?? undefined }); const mine: RowResult[] = results.map((r) => ({ row: from + r.row, status: r.status, ...(r.id ? { id: r.id } : {}), ...(r.message ? { message: r.message } : {}) }));
      const [on] = await query(`update api_job set results = results || $2::jsonb, done = done + $3, failed = failed + $4, imports = imports || $5::uuid[], lease_until = $6 where id = $1 and state = 'running' returning 1`, [id, JSON.stringify(mine), mine.length, mine.filter((r) => r.status === 'error').length, made ? [made] : [], new Date(now().getTime() + 15 * 60_000)]); if (!on) return;
    }
    await end('done', null);
  } catch (e) { const known = e instanceof HttpError; if (!known) console.error('A load job failed', id, (e as Error).message); await end('failed', known ? (e as Error).message : 'The job stopped before it was finished. The records listed in the results were saved.'); }
}
export async function runJobs(): Promise<void> {
  const at = now(); const due = await across('jobs', () => query<{ id: string; agency_id: string }>(`select distinct on (agency_id) id, agency_id from api_job where state = 'queued' or (state = 'running' and lease_until < $1) order by agency_id, created_at limit 10`, [at]));
  for (const j of due) await inAgency(j.agency_id, () => runLoad(j.id)).catch(logFailure('A load job could not run'));
}

// ---------- Extracts ----------
export async function startExtract(c: Caller, i: { record_types?: string[]; updated_since?: string | null; reason: string }): Promise<Record<string, unknown>> {
  if (!c.key.scopes.extract) throw new HttpError(403, 'not_in_scope', 'This key does not include extract jobs.'); await assertNotOff('exports', c.agency.id); const types = i.record_types?.length ? [...new Set(i.record_types)] : Object.keys(c.key.scopes.records); for (const t of types) await typeFor(c, t);
  if ((await query(`select 1 from data_export where agency_id = $1 and app_id = $2 and state in ('waiting', 'queued', 'running')`, [c.agency.id, c.key.id])).length >= LIMITS.extractsWaiting) throw new HttpError(429, 'too_many_jobs', 'An extract of this key is waiting or running.');
  const [r] = await query<ExportRow>(`insert into data_export (agency_id, kind, state, app_id, reason, options, requested_name, requested_at) values ($1,'api','waiting',$2,$3,$4,$5,$6) returning *`, [c.agency.id, c.key.id, i.reason, JSON.stringify({ types, since: i.updated_since ?? null }), c.ctx.user.name, now()]);
  await audit({ agencyId: c.agency.id, userId: c.ctx.user.id, userName: c.ctx.user.name, action: 'export', object: 'data_export', recordId: r!.id, summary: `Asked for an extract through the API: ${types.length === 1 ? '1 record type' : `${types.length} record types`}`, reason: i.reason, ip: c.ctx.ip, userAgent: c.ctx.userAgent });
  const system = await systemCtx(c.agency.id); const officer = await officerFor(c.agency.id, [c.key.created_by]); if (officer) { await createTask(system, { subject: 'Approve or decline a data export', short: 'Decide on a data export', about: c.key.name, assignee_id: officer, due_date: null, source: 'Data export', source_key: `data_export:${r!.id}:decide`, priority: 'high' }); await notify(system, officer, `${c.ctx.user.name} asked for a data export`, 'Open it to approve or decline.', '/admin/data-export'); }
  return extractView(r!);
}
const extractView = (r: ExportRow) => ({ id: r.id, kind: 'extract' as const, record_types: r.options.types, updated_since: r.options.since ?? null, state: r.state === 'waiting' ? 'waiting_for_approval' : r.state === 'ready' ? 'done' : r.state, progress: r.progress ?? null, problem: r.problem ?? (r.state === 'declined' ? r.decline_reason : null), created_at: when(r.requested_at), finished_at: when(r.finished_at), expires_at: when(r.expires_at), files: r.state === 'ready' ? r.files.map((f) => ({ name: f.name, record_type: f.type, records: f.count, size: f.size, sha256: f.sha256 })) : [] });
const mine = async (c: Caller, id: string) => (await query<ExportRow>(`select * from data_export where agency_id = $1 and id = $2 and app_id = $3 and kind = 'api'`, [c.agency.id, id, c.key.id]))[0] ?? null;
export async function jobFor(c: Caller, id: string): Promise<Record<string, unknown>> {
  const [j] = await query<JobRow>(`select ${COLUMNS} from api_job where agency_id = $1 and id = $2 and key_id = $3`, [c.agency.id, id, c.key.id]); if (j) return jobView(j); const e = await mine(c, id); if (e) return extractView(e); throw notFound('Job');
}
export async function jobResults(c: Caller, id: string, from: number, limit: number): Promise<{ data: RowResult[]; next_cursor: string | null }> {
  const [j] = await query<JobRow>(`select ${COLUMNS} from api_job where agency_id = $1 and id = $2 and key_id = $3`, [c.agency.id, id, c.key.id]); if (!j) throw notFound('Job'); return { data: j.results.slice(from, from + limit), next_cursor: from + limit < j.results.length ? String(from + limit) : null };
}
export async function stopJob(c: Caller, id: string): Promise<Record<string, unknown>> {
  const [j] = await query<JobRow>(`update api_job set state = 'stopped', body = null, finished_at = $4, problem = 'Stopped by the caller.' where agency_id = $1 and id = $2 and key_id = $3 and state in ('queued', 'running') returning ${COLUMNS}`, [c.agency.id, id, c.key.id, now()]); if (j) return jobView(j);
  const e = await mine(c, id); if (!e) throw (await query(`select 1 from api_job where agency_id = $1 and id = $2 and key_id = $3`, [c.agency.id, id, c.key.id])).length ? conflict('This job has already ended.') : notFound('Job'); if (!['waiting', 'queued', 'running', 'ready'].includes(e.state)) throw conflict('This job has already ended.');
  await query(`update data_export set state = $2, files = '[]' where id = $1`, [id, e.state === 'ready' ? 'expired' : 'cancelled']); for (const f of e.files) await dropBuffer(c.agency.id, f.sha256); await closeTask(await systemCtx(c.agency.id), `data_export:${id}:decide`); return extractView((await mine(c, id))!);
}
export async function extractFile(c: Caller, id: string, name: string): Promise<Buffer> {
  const e = await mine(c, id); const f = e?.state === 'ready' ? e.files.find((x) => x.name === name) : null; if (!f) throw notFound('File');
  await audit({ agencyId: c.agency.id, userId: c.ctx.user.id, userName: c.ctx.user.name, action: 'export', object: 'data_export', recordId: id, rows: f.count, summary: `Collected ${name} of an extract through the API`, ip: c.ctx.ip, userAgent: c.ctx.userAgent }); return readBlob(c.agency.id, f.sha256);
}
/** The records of one type for an extract, page by page, with what the key may see at that moment. */
setApiReader(async (ctx: Ctx, row, step, keep) => {
  const [key] = await query<KeyRow>(`select * from api_key where agency_id = $1 and id = $2 and state = 'active'`, [row.agency_id, row.app_id]); if (!key) throw badRequest('The key was ended.'); const as = await ctxOfKey(ctx.agency, key, 'job', 'SupportSync API'); const all = await offered(ctx.agency); const out = [];
  for (const t of row.options.types as string[]) {
    const o = all.get(t)?.object; if (!o || !as.can(`${t}.view`)) continue; await step(o.plural); const lines: string[] = []; let after: { at: string; id: string } | null = null;
    do { const page: Awaited<ReturnType<typeof listChanged>> = await listChanged(as, t, { after, since: row.options.since ? new Date(String(row.options.since)) : null, limit: 1000 }); lines.push(...(await shape({ ctx: as }, o, page.records)).map((r) => JSON.stringify(r))); after = page.next; } while (after);
    out.push(await keep(`${t}.ndjson`, t, lines.length, Buffer.from(lines.length ? `${lines.join('\n')}\n` : '', 'utf8'), 'application/x-ndjson'));
  }
  return out;
});
