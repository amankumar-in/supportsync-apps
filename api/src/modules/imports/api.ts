// Rows sent straight to a record type's import address by another program. Same checks, history and undo as the wizard;
// the answer comes back at once, row by row. A possible duplicate is added, because no person is there to decide, unless
// a unique number says it is the same record.
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, forbidden } from '../../lib/errors.js';
import { assertMayImport, finish, planRow, recount, saveRow, startBatch, undoUntil, workOf, type Batch, type Row } from './service.js';

const text = (v: unknown): string => (v === null || v === undefined ? '' : Array.isArray(v) ? v.join('; ') : typeof v === 'object' ? JSON.stringify(v) : String(v));
export interface ApiResult { row: number; status: 'created' | 'updated' | 'unchanged' | 'error' | 'ok'; message?: string; id?: string }
export async function importRowsNow(ctx: Ctx, object: string, input: { rows: Array<Record<string, unknown>>; dryRun?: boolean; matchField?: string }): Promise<{ results: ApiResult[]; import_id: string | null }> {
  const type = await assertMayImport(ctx, object); const headers = [...new Set(input.rows.flatMap((r) => Object.keys(r)))]; if (!headers.length) throw badRequest('The import file has no fields.');
  const known = new Set([...type.fields.map((f) => f.key), ...type.matchFields.map((m) => m.key)]); const odd = headers.find((h) => !known.has(h)); if (odd) throw badRequest(`“${odd}” is not a field that can be imported into ${type.plural.toLowerCase()}.`);
  if (input.matchField && !type.matchFields.some((m) => m.key === input.matchField)) throw badRequest('Match by: choose a field that is unique.');
  const b = await startBatch(ctx, { object, source: 'api', fileName: 'API', table: { headers, rows: input.rows.map((r) => headers.map((h) => text(r[h]))) }, mapping: headers.map((h) => ({ column: h, field: h, date_order: 'ymd' })), mode: input.matchField ? 'upsert' : 'create', matchField: input.matchField ?? null });
  const w = await workOf(b, ctx); if (!w) throw forbidden(); const rows = await query<Row>(`select * from import_row where batch_id = $1 order by n`, [b.id]); const results: ApiResult[] = [];
  if (input.dryRun) {
    for (const r of rows) { const p = await planRow(w, { ...r, decision: { do: 'create' } }); const bad = p.issues.filter((i) => i.level === 'error' || p.state === 'duplicate'); results.push(['create', 'update', 'same'].includes(p.state) ? { row: r.n, status: 'ok' } : { row: r.n, status: 'error', message: bad.map((i) => i.message).join(' ') }); }
    await query(`delete from import_batch where id = $1`, [b.id]); return { results, import_id: null };
  }
  const [live] = await query<Batch>(`update import_batch set status = 'running', started_at = $2, lease_until = $3 where id = $1 returning *`, [b.id, now(), new Date(now().getTime() + 30 * 60_000)]); w.b = live!;
  // A row whose match value is empty is a new record here, as it always was.
  for (const r of rows) await saveRow({ ...w, b: { ...live!, mode: input.matchField && r.raw[headers.indexOf(input.matchField)] ? 'upsert' : 'create' } }, { ...r, decision: { do: 'create' } });
  await recount(b.id); await finish(live!, 'done', null, undoUntil(ctx));
  for (const r of await query<Row>(`select n, state, issues, record_id from import_row where batch_id = $1 order by n`, [b.id])) results.push(r.state === 'failed' ? { row: r.n, status: 'error', message: r.issues.map((i) => i.message).join(' ') } : { row: r.n, status: r.state as ApiResult['status'], id: r.record_id ?? undefined });
  return { results, import_id: b.id };
}
