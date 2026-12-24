// Files for the import wizard: uploading one, the template of a record type, and the rows that failed. Everything else is an action.
import { count } from '../lib/words.js';
import type { FastifyInstance } from 'fastify';
import { env } from '../env.js';
import { query } from '../db/client.js';
import { requireMember } from '../lib/context.js';
import { badRequest } from '../lib/errors.js';
import { audit } from '../platform/audit.js';
import { assertClean, sha256Of } from '../modules/documents/storage.js';
import { writeCsv, writeXlsx } from '../modules/exchange/table.js';
import { picklistOptions } from '../platform/engine.js';
import '../modules/imports/actions.js';
import { incomingFile } from '../modules/documents/uploads.js';
import { assertMayImport, loadBatch, startBatch, startImportJobs, tableFromFile, type Row } from '../modules/imports/service.js';

const guard = (v: string) => (/^[=+\-@\t]/.test(v) ? `'${v}` : v); // A spreadsheet program must never run a cell as a formula.
export async function importRoutes(app: FastifyInstance) {
  app.post<{ Params: { object: string }; Querystring: { sheet?: string } }>('/api/imports/upload/:object', async (request, reply) => {
    const ctx = await requireMember(request); await assertMayImport(ctx, request.params.object);
    const file = await incomingFile(ctx, request, 50 * 1024 * 1024); if (!file) throw badRequest('File is required.'); const data = await file.toBuffer(); if (file.file.truncated) throw badRequest('The file is larger than 50 MB.'); await assertClean(data);
    const table = await tableFromFile(data, file.filename, request.query.sheet); const b = await startBatch(ctx, { object: request.params.object, fileName: file.filename, table, sha256: sha256Of(data) });
    return reply.code(201).send({ import_id: b.id, sheets: table.sheetNames ?? [], sheet: table.sheet ?? null });
  });
  app.get<{ Params: { object: string } }>('/api/imports/template/:object', async (request, reply) => {
    const ctx = await requireMember(request); const type = await assertMayImport(ctx, request.params.object); const words: string[][] = [['Field', 'Required', 'Allowed values']];
    for (const f of type.fields) { const list = f.picklist ? (await picklistOptions(ctx.agency.id, f.picklist)).filter((o) => o.active !== false).map((o) => o.label) : f.type === 'boolean' ? ['Yes', 'No'] : []; words.push([f.label, f.required && f.default === undefined ? 'Yes' : '', list.length ? list.join('; ') : { date: 'MM/DD/YYYY', datetime: 'MM/DD/YYYY HH:MM AM', time: 'HH:MM AM', email: 'Email address', phone: '10-digit phone number' }[f.type as string] ?? '']); }
    const file = await writeXlsx([{ name: type.plural, rows: [type.fields.map((f) => f.label)] }, { name: 'Fields', rows: words }]);
    return reply.header('content-type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').header('content-disposition', `attachment; filename="${type.key}-import-template.xlsx"`).send(file);
  });
  app.get<{ Params: { id: string } }>('/api/imports/:id/problems', async (request, reply) => {
    const ctx = await requireMember(request); const b = await loadBatch(ctx, request.params.id); if (b.rows_removed_at) throw badRequest('The rows of this file were deleted when its undo period ended.');
    const rows = await query<Row>(`select n, raw, fixes, issues from import_row where batch_id = $1 and (state in ('error', 'failed', 'kept') or (state = 'duplicate')) order by n`, [b.id]);
    const file = writeCsv([[...b.headers, 'Row', 'Problem'], ...rows.map((r) => [...b.headers.map((h, i) => guard(r.fixes[h] ?? r.raw[i] ?? '')), String(r.n + 1), r.issues.map((x) => x.message).join(' ') || 'Possible duplicate'])]);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'export', rows: rows.length, object: b.object, recordId: b.id, recordLabel: `Import ${b.number}`, summary: `Downloaded ${count(rows.length, 'row')} that were not imported`, ip: ctx.ip, userAgent: ctx.userAgent });
    return reply.header('content-type', 'text/csv; charset=utf-8').header('content-disposition', `attachment; filename="import-${b.number}-problems.csv"`).send(Buffer.concat([Buffer.from('\uFEFF'), file]));
  });
  if (!env.DISABLE_JOBS && env.NODE_ENV !== 'test') app.addHook('onReady', async () => { startImportJobs(app.log); });
}
