// Keeping the report library in order: what is archived, what the agency marks as its official version of a number, and putting a ready-made report back to
// how it came. Precedent: Looker's unused content and certified content; Tableau's certified sources.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, forbidden } from '../../lib/errors.js';
import { defineAction } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { libraryReport } from './library.js';
import { canChange, getDashboard, getReport, updateReport, type DashboardRow, type ReportRow } from './store.js';

const kind = z.enum(['report', 'dashboard']).describe('Report (also a report pack) or dashboard.');
const id = z.string().uuid().describe('The report or dashboard.');
const open = (ctx: Ctx, of: 'report' | 'dashboard', key: string): Promise<ReportRow | DashboardRow> => (of === 'report' ? getReport(ctx, key) : getDashboard(ctx, key));
const told = (ctx: Ctx, of: string, row: { id: string; name: string }, summary: string) => audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: of, recordId: row.id, recordLabel: row.name, summary, ip: ctx.ip, userAgent: ctx.userAgent });

defineAction({
  name: 'archive_report', title: 'Archive report', effect: 'change', permission: ['reports.build'],
  description: 'Takes a report, report pack or dashboard out of the lists, or puts it back. An archived one keeps its history, can be opened by its link, and its schedules are paused. Nothing is deleted.',
  input: z.object({ kind, id, archived: z.boolean().describe('Out of the lists, or back in.') }),
  run: async (ctx, i) => {
    const row = await open(ctx, i.kind, i.id); if (!canChange(ctx, row)) throw forbidden('You can open this but not archive it.');
    if (i.kind === 'dashboard' && i.archived && (row as DashboardRow).default_roles.length) throw badRequest('This dashboard is the home page of a role. Choose another one for the role first.');
    await query(`update ${i.kind} set archived_at = $3, updated_by = $4 where id = $1 and agency_id = $2`, [row.id, ctx.agency.id, i.archived ? now() : null, ctx.user.id]);
    let paused = 0;
    if (i.archived) {
      paused = (await query(`update report_schedule set paused = true, updated_at = $3 where agency_id = $2 and target_id = $1 and deleted_at is null and not paused returning id`, [row.id, ctx.agency.id, now()])).length;
      if (i.kind === 'dashboard') await query(`delete from report_home where agency_id = $1 and dashboard_id = $2`, [ctx.agency.id, row.id]);
    }
    await told(ctx, i.kind, row, i.archived ? `Archived “${row.name}”` : `Took “${row.name}” out of the archive`);
    return { ok: true, paused };
  },
});

defineAction({
  name: 'mark_report_official', title: 'Mark report as official', effect: 'change', permission: ['setup.customize'],
  description: 'Marks a shared report or dashboard as the agency’s official version, so that people know which one to use, or takes the mark away. Changing the report takes the mark away too.',
  input: z.object({ kind, id, official: z.boolean().describe('Official or not.') }),
  run: async (ctx, i) => {
    const row = await open(ctx, i.kind, i.id); if (i.official && row.visibility !== 'shared') throw badRequest('Share it with the agency before marking it as official.');
    await query(`update ${i.kind} set official_at = $3, official_by = $4 where id = $1 and agency_id = $2`, [row.id, ctx.agency.id, i.official ? now() : null, i.official ? ctx.user.id : null]);
    await told(ctx, i.kind, row, i.official ? `Marked “${row.name}” as official` : `Took the official mark off “${row.name}”`);
    return { ok: true };
  },
});

defineAction({
  name: 'reset_library_report', title: 'Reset ready-made report', effect: 'change', permission: ['reports.build'],
  description: 'Puts a ready-made report back to how SupportSync delivers it, as a new version. The agency’s own changes stay in the version history.',
  input: z.object({ id: z.string().uuid().describe('The report.') }),
  run: async (ctx, i) => {
    const row = await getReport(ctx, i.id); const item = row.library_key && row.kind === 'report' ? libraryReport(row.library_key) : undefined; if (!item) throw badRequest('This is not a ready-made report.');
    const saved = await updateReport(ctx, row.id, { name: item.name, description: item.description, definition: item.definition, audience: item.audience ?? 'internal', note: 'Reset to the ready-made version' });
    return { ok: true, version: saved.version };
  },
});

defineAction({
  name: 'record_report_print', title: 'Record a report print', effect: 'change', permission: ['reports.view'],
  description: 'Writes a print of a report or dashboard to the audit log. The screens call it when the person prints; it does not print anything.',
  input: z.object({ kind, id }),
  run: async (ctx, i) => {
    const row = await open(ctx, i.kind, i.id);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'print', object: i.kind, recordId: row.id, recordLabel: row.name, summary: `Printed the ${i.kind} “${row.name}”`, ip: ctx.ip, userAgent: ctx.userAgent });
    return { recorded: true };
  },
});
