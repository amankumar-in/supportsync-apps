// What can be done with a dashboard beside changing it: its earlier versions, the ready-made layout, whose numbers it shows, the pictures on it, and a report that is
// made in the background. Precedent: version history of Google Docs, "revert to standard" of Salesforce home pages, "run as" of its dashboards.
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { inAgency } from '../../db/scope.js';
import { env } from '../../env.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, forbidden, HttpError, logFailure, notFound } from '../../lib/errors.js';
import { defineAction } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { registerDdl } from '../../platform/ddl.js';
import { assertClean } from '../documents/storage.js';
import { exportReport } from './service.js';
import { canChange, ctxForUser, fullName, getDashboard, getReport, notify, updateDashboard, type DashboardRow } from './store.js';
import type { DashboardFilters } from './types.js';
import { oneReaderProblem } from './widgets.js';
import { keepFile, keepSealed } from '../../platform/kept-files.js';

registerDdl(`create table if not exists dashboard_image (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, mime text not null, bytes text not null, width int not null, height int not null, created_by text, created_at timestamptz not null)`);

const id = z.string().uuid().describe('The dashboard.');
const told = (ctx: Ctx, row: { id: string; name: string }, summary: string) => audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'dashboard', recordId: row.id, recordLabel: row.name, summary, ip: ctx.ip, userAgent: ctx.userAgent });

// ---------- Versions ----------

defineAction({
  name: 'list_dashboard_versions', title: 'List dashboard versions', effect: 'read', permission: ['reports.view'],
  description: 'The earlier versions of a dashboard with who saved each and when, newest first, and their widgets so that one can be looked at before it is put back.',
  input: z.object({ id }),
  run: async (ctx, i) => {
    const board = await getDashboard(ctx, i.id); if (!canChange(ctx, board)) throw forbidden('Only people who can change this dashboard see its versions.');
    return { current: board.version, versions: await query(`select version, name, description, definition, note, saved_by_name, saved_at from dashboard_version where agency_id = $1 and dashboard_id = $2 order by version desc limit 100`, [ctx.agency.id, board.id]) };
  },
});
defineAction({
  name: 'restore_dashboard_version', title: 'Restore an earlier dashboard version', effect: 'change', permission: ['reports.build'],
  description: 'Puts an earlier version of a dashboard back, as a new version. Who can open it does not change.',
  input: z.object({ id, version: z.number().int().min(1).describe('The version number.') }),
  run: async (ctx, i) => {
    const [old] = await query<Pick<DashboardRow, 'name' | 'description' | 'definition'>>(`select name, description, definition from dashboard_version where agency_id = $1 and dashboard_id = $2 and version = $3`, [ctx.agency.id, (await getDashboard(ctx, i.id)).id, i.version]); if (!old) throw notFound('Version');
    return { ok: true, version: (await updateDashboard(ctx, i.id, { ...old, note: `Went back to version ${i.version}` })).version };
  },
});
defineAction({
  name: 'reset_library_dashboard', title: 'Reset ready-made dashboard', effect: 'change', permission: ['reports.build'],
  description: 'Puts a ready-made dashboard back to how SupportSync delivers it, as a new version. The agency’s own layout stays in the version history.',
  input: z.object({ id }),
  run: async (ctx, i) => {
    const { shippedDashboard } = await import('./library.js'); const board = await getDashboard(ctx, i.id); const item = board.library_key ? await shippedDashboard(ctx.agency.id, board.library_key) : null; if (!item) throw badRequest('This is not a ready-made dashboard.');
    return { ok: true, version: (await updateDashboard(ctx, board.id, { ...item, note: 'Reset to the ready-made version' })).version };
  },
});

// ---------- One reader ----------

defineAction({
  name: 'set_dashboard_reader', title: 'Choose whose numbers a dashboard shows', effect: 'final', permission: ['reports.build', 'reports.run_as'],
  description: 'Everybody who opens the dashboard then sees the numbers of the person chosen, as totals: small numbers are left out and no records can be opened. Without a person each reader sees their own numbers again. A dashboard with member-level or restricted records is refused.',
  input: z.object({ id, user_id: z.string().max(80).nullable().describe('The person whose numbers everybody sees. Empty: each reader’s own.') }),
  run: async (ctx, i) => {
    const board = await getDashboard(ctx, i.id); if (!canChange(ctx, board)) throw forbidden('You can open this dashboard but not change it.'); let name = '';
    if (i.user_id) {
      const person = await ctxForUser(ctx.agency.id, i.user_id); if (!person?.can('reports.view')) throw badRequest('Choose somebody active who can open reports.'); name = person.user.name;
      const problem = await oneReaderProblem(person, board.definition); if (problem) throw badRequest(problem);
    }
    await query(`update dashboard set run_as = $3, updated_by = $4, updated_at = $5 where id = $1 and agency_id = $2`, [board.id, ctx.agency.id, i.user_id, ctx.user.id, now()]);
    await told(ctx, board, i.user_id ? `“${board.name}” now shows everybody the numbers of ${name}` : `“${board.name}” shows each reader their own numbers again`);
    return { ok: true };
  },
});

// ---------- Pictures ----------

/** Keeps a picture for a dashboard, without what the camera wrote into it. Only people signed in to the agency can load it. */
export async function keepImage(ctx: Ctx, file: Buffer): Promise<{ id: string }> {
  await assertClean(file); const picture = sharp(file, { limitInputPixels: 40_000_000 }); const info = await picture.metadata().catch(() => null); if (!info || !['png', 'jpeg', 'webp'].includes(info.format ?? '')) throw badRequest('Choose a PNG, JPG or WebP picture.');
  const { data, info: out } = await picture.rotate().resize(1600, 1600, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 86 }).toBuffer({ resolveWithObject: true }).catch(() => { throw badRequest('This picture could not be read. Save it again as a PNG file.'); });
  return (await query<{ id: string }>(`insert into dashboard_image (agency_id, mime, bytes, width, height, created_by, created_at) values ($1, 'image/webp', $2, $3, $4, $5, $6) returning id`, [ctx.agency.id, await keepFile(ctx.agency.id, data), out.width, out.height, ctx.user.id, now()]))[0]!;
}
export const imageFile = async (ctx: Ctx, key: string): Promise<Buffer | null> => (await query<{ bytes: Buffer }>(`select bytes from dashboard_image where agency_id = $1 and id = $2`, [ctx.agency.id, key]))[0]?.bytes ?? null;

// ---------- In the background ----------

const LONGEST = 15 * 60;
defineAction({
  name: 'run_report_in_background', title: 'Make a report in the background', effect: 'change', permission: ['reports.view', 'data.export'],
  description: 'Makes the file of a large report while the person goes on working, with up to 15 minutes for the database. A notification opens it when it is ready. Nobody else receives it.',
  input: z.object({ id: z.string().uuid().describe('The report.'), format: z.enum(['csv', 'xlsx', 'pdf']).describe('File format.'), filters: z.record(z.string(), z.unknown()).nullable().optional().describe('Filters of the report page: date, program, payer, careManager, team, site, scope, asks.') }),
  run: async (ctx, i) => {
    const report = await getReport(ctx, i.id); if (report.audience === 'outside') throw forbidden('A report for readers outside the agency is downloaded after approval.');
    const busy = await query(`select 1 from report_run where agency_id = $1 and triggered_by = $2 and schedule_id is null and status = 'running' and started_at > $3`, [ctx.agency.id, ctx.user.id, new Date(now().getTime() - LONGEST * 1000)]); if (busy.length >= 2) throw badRequest('Two of your reports are still being made. Wait for one of them.');
    const [made] = await query<{ id: string }>(`insert into report_run (agency_id, target_kind, target_id, target_name, status, started_at, triggered_by, triggered_by_name) values ($1,'report',$2,$3,'running',$4,$5,$6) returning id`, [ctx.agency.id, report.id, fullName(report), now(), ctx.user.id, ctx.user.name]);
    void inAgency(ctx.agency.id, () => makeLater(ctx.agency.id, ctx.user.id, made!.id, report.id, i.format, (i.filters ?? null) as DashboardFilters | null));
    return { ok: true, run_id: made!.id };
  },
});

/** Reads the person's access again, so that a role changed meanwhile counts, and never leaves a run that looks as if it were still going. */
async function makeLater(agencyId: string, userId: string, runId: string, reportId: string, format: 'csv' | 'xlsx' | 'pdf', filters: DashboardFilters | null): Promise<void> {
  const link = `/reports/runs/${runId}`; const end = (status: string, message: string | null) => query(`update report_run set status = $2, message = $3, finished_at = $4 where id = $1 and agency_id = $5`, [runId, status, message, now(), agencyId]);
  try {
    const ctx = await ctxForUser(agencyId, userId); if (!ctx) return void (await end('failed', 'No longer active')); const report = await getReport(ctx, reportId); const name = fullName(report);
    const file = await exportReport(ctx, report, report.kind === 'pack' ? 'pdf' : format, { dashboard: filters, seconds: LONGEST });
    const dir = path.resolve(env.UPLOAD_DIR, 'reports', agencyId); const at = path.join(dir, `${runId}-${ctx.membership.id}.${file.format}`); await keepSealed(agencyId, at, file.buffer);
    await query(`insert into report_run_copy (agency_id, run_id, user_id, user_name, status, via, row_count, file_name, file_path, file_format, created_at) values ($1,$2,$3,$4,'sent','{app}',$5,$6,$7,$8,$9)`, [agencyId, runId, userId, ctx.user.name, file.rowCount, file.fileName, at, file.format, now()]);
    await end('sent', null); await notify(agencyId, userId, `${name} is ready`, null, link);
  } catch (error) {
    const why = error instanceof HttpError && error.statusCode < 500 ? error.message : 'The report could not be made. Try a shorter period.';
    await end('failed', why).then(() => notify(agencyId, userId, 'A report could not be made', why, link)).catch(logFailure('A report in the background'));
  }
}
