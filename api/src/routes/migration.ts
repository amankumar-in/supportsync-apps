// Files of a migration: uploading an export, looking at one original, a source file under step-up, and what the reports download.
import { marked, markLine } from '../platform/print-marks.js';
import { count } from '../lib/words.js';
import { incomingFile } from '../modules/documents/uploads.js';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { fromNodeHeaders } from 'better-auth/node';
import { z } from 'zod';
import { auth } from '../auth/auth.js';
import { query } from '../db/client.js';
import { env } from '../env.js';
import { assertCan, requireMember, type Ctx } from '../lib/context.js';
import { badRequest, forbidden } from '../lib/errors.js';
import { audit } from '../platform/audit.js';
import { getRecord } from '../platform/engine.js';
import { readBlob } from '../modules/documents/storage.js';
import { writeCsv } from '../modules/exchange/table.js';
import { checkIdentity } from '../modules/security/signing.js';
import '../modules/migration/actions.js';
import { fileOf, stage, stagedBytes } from '../modules/migration/files.js';
import { itemFile } from '../modules/migration/items.js';
import { disposalUpkeep } from '../modules/migration/project.js';
import { snapshotOf } from '../modules/migration/reconcile.js';
import { reportPdf, reportRows } from '../modules/migration/report.js';
import { startMigrationJobs } from '../modules/migration/run.js';
import { loadProject, log, openProject } from '../modules/migration/tables.js';

type P = { Params: Record<string, string>; Querystring: Record<string, string | undefined> };
const attach = (reply: FastifyReply, name: string, mime: string, data: Buffer, inline = false) => reply.header('content-type', mime).header('cache-control', 'no-store').header('content-security-policy', "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:").header('content-disposition', `${inline ? 'inline' : 'attachment'}; filename="${name.replace(/["\r\n\\]/g, '')}"`).send(data);
const guard = (v: unknown) => { const s = v === null || v === undefined ? '' : String(v); return /^[=+\-@\t]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s) ? `'${s}` : s; };
const session = async (request: FastifyRequest) => (await auth.api.getSession({ headers: fromNodeHeaders(request.headers) }))!.session.id;
const note = (ctx: Ctx, id: string, summary: string, rows?: number | 'all') => audit({ rows, agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'export', object: 'migration', recordId: id, summary, ip: ctx.ip, userAgent: ctx.userAgent });

export async function migrationRoutes(app: FastifyInstance) {
  app.post<P>('/api/migrations/:id/files', { bodyLimit: 600 * 1024 * 1024 }, async (request, reply) => {
    const ctx = await requireMember(request); await openProject(ctx, request.params.id!); const file = await incomingFile(ctx, request, 512 * 1024 * 1024); if (!file) throw badRequest('File is required.'); const data = await file.toBuffer(); if (file.file.truncated) throw badRequest('The file is larger than 512 MB. Split it into smaller files.');
    return reply.code(201).send(await stage(ctx, request.params.id!, file.filename, data, request.query.wave || null));
  });
  app.get<P>('/api/migrations/:id/items/:item/original', async (request, reply) => { const ctx = await requireMember(request); const f = await itemFile(ctx, request.params.id!, z.uuid().parse(request.params.item)); return attach(reply, f.name, f.mime, f.data, true); });
  /** Taking a source file out of staging: the person confirms who they are and says why, every time. */
  app.post<P>('/api/migrations/:id/files/:file/download', async (request, reply) => {
    const ctx = await requireMember(request); const p = await openProject(ctx, request.params.id!, { lead: true }); const b = z.object({ secret: z.string().min(1, 'Password is required.').max(200), reason: z.string().trim().min(5, 'Reason is required.').max(500) }).parse(request.body); await checkIdentity(ctx, b.secret, await session(request), false); const f = await fileOf(p.id, z.uuid().parse(request.params.file)); const data = await stagedBytes(p.agency_id, f); await log(ctx, p.id, 'download', b.reason, f.name); await note(ctx, p.id, `Downloaded a source file of a migration: ${b.reason}`, 'all'); return attach(reply, f.name, f.mime ?? 'application/octet-stream', data);
  });
  app.get<P>('/api/migrations/:id/runs/:run/rows', async (request, reply) => { const ctx = await requireMember(request); const p = await openProject(ctx, request.params.id!); const rows = await query<Record<string, unknown>>(`select f.name, r.n + 1 as n, r.object, r.external_id, r.state, r.detail from mig_result r join mig_file f on f.id = r.file_id join mig_run u on u.id = r.run_id where r.run_id = $1 and u.project_id = $2 and r.state in ('quarantined', 'held', 'skipped', 'failed') order by f.name, r.n`, [z.uuid().parse(request.params.run), p.id]); await log(ctx, p.id, 'download_rows', `${count(rows.length, 'row')}`); return attach(reply, 'rows-not-imported.csv', 'text/csv; charset=utf-8', writeCsv([['File', 'Row', 'Record type', 'ID in prior system', 'Result', 'Reason'], ...rows.map((r) => Object.values(r).map(guard))])); });
  app.get<P>('/api/migrations/:id/reports/:report/:format', async (request, reply) => { const ctx = await requireMember(request); const format = z.enum(['csv', 'pdf']).parse(request.params.format); const p = await openProject(ctx, request.params.id!); const s = await snapshotOf(ctx, p.id, z.uuid().parse(request.params.report)); const rows = reportRows(s); await log(ctx, p.id, 'export_report', `Report ${s.number}, ${format.toUpperCase()}`); await note(ctx, p.id, `Exported reconciliation report ${s.number} (${count(rows.length, 'row')})`, rows.length); return format === 'csv' ? attach(reply, `reconciliation-${s.number}.csv`, 'text/csv; charset=utf-8', writeCsv(rows.map((r) => r.map(guard)))) : attach(reply, `reconciliation-${s.number}.pdf`, 'application/pdf', await reportPdf(p, s)); });
  app.get<P>('/api/migrations/:id/log', async (request, reply) => { const ctx = await requireMember(request); const p = await loadProject(ctx.agency.id, z.uuid().parse(request.params.id)); if (p.approvers.privacy !== ctx.user.id) assertCan(ctx, 'compliance.manage'); const rows = await query<Record<string, unknown>>(`select at, user_name, action, file_name, detail, ip from mig_log where project_id = $1 order by id`, [p.id]); await log(ctx, p.id, 'export_log', `${count(rows.length, 'entry', 'entries')}`); return attach(reply, 'staging-log.csv', 'text/csv; charset=utf-8', writeCsv([['Date', 'User', 'Action', 'File', 'Detail', 'IP address'], ...rows.map((r) => Object.values(r).map((v) => guard(v instanceof Date ? v.toISOString() : v)))])); });
  /** The original of a prior system record. Every look, print and download is on its history. */
  app.get<P>('/api/prior-records/:id/file', async (request, reply) => {
    const ctx = await requireMember(request); const use = z.enum(['view', 'print', 'download']).default('view').parse(request.query.use); const r = await getRecord(ctx, 'legacy_record', z.uuid().parse(request.params.id)); if (use === 'download' && !ctx.can('legacy_record.view')) throw forbidden(); let data = await readBlob(ctx.agency.id, String(r.sha256)); if (use === 'print' && data.subarray(0, 5).toString('latin1') === '%PDF-') data = await marked(data, markLine(ctx, 'Printed')); await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: use, object: 'legacy_record', recordId: r.id, recordLabel: String(r.number), summary: { view: 'Opened the original', print: 'Printed the original', download: 'Downloaded the original' }[use], ip: ctx.ip, userAgent: ctx.userAgent }); return attach(reply, String(r.file_name ?? 'record'), String(r.mime ?? 'application/octet-stream'), data, use !== 'download');
  });
  if (!env.DISABLE_JOBS && env.NODE_ENV !== 'test') app.addHook('onReady', async () => { startMigrationJobs(app.log, disposalUpkeep); });
}
