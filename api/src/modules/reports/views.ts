// Views of a report: what a person can choose on its page, and the ones that people save themselves. A saved view holds only the choices of the filter bar and takes
// everything else from its report, so it always counts like the report does. Precedent: Salesforce list views, Looker's saved filter sets.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, fieldError, forbidden } from '../../lib/errors.js';
import { defineAction } from '../../platform/actions.js';
import { forLeadership } from './audience.js';
import { mayRead } from './sources.js';
import { canChange, createReport, getReport, visibleSql, type ReportRow } from './store.js';
import type { DashboardFilters } from './types.js';

export interface ReportView { id: string; name: string; label: string; own: boolean; shared: boolean; filtersOnly: boolean }

/** The report a view belongs to and the views this person can open, the report itself first. Empty when there is nothing to choose. */
export async function viewsOf(ctx: Ctx, row: ReportRow): Promise<ReportView[]> {
  const params: unknown[] = [ctx.agency.id]; const visible = visibleSql(ctx, params); params.push(row.view_of ?? row.id); const lead = `$${params.length}`;
  const rows = await query<{ id: string; name: string; view_name: string | null; view_of: string | null; owner_id: string | null; visibility: string; audience: string; object: string; filters_only: boolean; library_key: string | null }>(
    `select r.id, r.name, r.view_name, r.view_of, r.owner_id, r.visibility, r.audience, r.library_key, r.definition->>'object' as object, r.preset is not null as filters_only from report r
      where r.agency_id = $1 and r.deleted_at is null and r.archived_at is null and ${visible} and (r.id = ${lead} or r.view_of = ${lead}) order by r.view_of nulls first, r.view_pos, lower(r.name)`, params);
  const open = rows.filter((r) => r.audience !== 'internal' || mayRead(ctx, r.object) || forLeadership(ctx, r, r.object));
  return open.length < 2 ? [] : open.map((r) => ({ id: r.id, name: r.name, label: r.view_name ?? (r.view_of ? r.name : 'Standard'), own: r.owner_id === ctx.user.id, shared: r.visibility === 'shared', filtersOnly: r.filters_only }));
}

interface ViewInput { name: string; filters: DashboardFilters; shared: boolean; viewId?: string | null }
export async function saveView(ctx: Ctx, reportId: string, input: ViewInput): Promise<ReportRow> {
  const from = await getReport(ctx, reportId); const report = from.preset_of ? await getReport(ctx, from.preset_of) : from;
  if (report.kind === 'pack') throw badRequest('A report pack has no views.');
  if (report.audience !== 'internal') throw badRequest('This report shows totals only, so it has no filters to keep.');
  if (input.shared && !canChange(ctx, { ...report, preset: null })) throw forbidden('Your role can save a view for yourself, not for everyone.');
  const lead = report.view_of ?? report.id; const name = input.name.trim(); const visibility = input.shared ? 'shared' : 'private';
  const [same] = await query(`select 1 from report where agency_id = $1 and (view_of = $2 or id = $2) and deleted_at is null and lower(coalesce(view_name, name)) = lower($3) and (owner_id = $4 or visibility = 'shared') and id is distinct from $5`, [ctx.agency.id, lead, name, ctx.user.id, input.viewId ?? null]);
  if (same) throw fieldError('name', 'A view with this name already exists.');
  if (input.viewId) {
    const old = await getReport(ctx, input.viewId);
    if (!old.preset || old.view_of !== lead) throw badRequest('Only a view with filters of its own can be changed here.');
    if (!canChange(ctx, old)) throw forbidden('This view belongs to someone else. Save your own.');
    await query(`update report set name = $3, preset = $4, visibility = $5, updated_by = $6, updated_at = $7 where id = $1 and agency_id = $2`, [old.id, ctx.agency.id, name, JSON.stringify(input.filters), visibility, ctx.user.id, now()]);
    return getReport(ctx, old.id);
  }
  // A view of a ready-made view (“Without a contact”) keeps the definition of that view and stands beside it.
  const made = await createReport(ctx, { name, description: report.description, folderId: report.folder_id, definition: report.definition, visibility, sharedRoles: input.shared ? report.shared_roles : [], note: 'View saved' });
  await query(`update report set view_of = $2, view_pos = 1000, preset = $3, preset_of = $4 where id = $1`, [made.id, lead, JSON.stringify(input.filters), report.id]);
  return getReport(ctx, made.id);
}

const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter the date as YYYY-MM-DD.');
defineAction({
  name: 'save_report_view', title: 'Save report view', effect: 'change', permission: ['reports.view'],
  description: 'Keeps the choices of a report’s filter bar (period, program, payer, care manager, team) under a name, for oneself or for everybody who opens the report. Give view_id to change a saved view. A period such as last month moves on with the calendar.',
  input: z.object({
    report_id: z.string().uuid().describe('The report, or the view the filters were chosen on.'), view_id: z.string().uuid().nullable().optional().describe('A saved view to change instead of making a new one.'),
    name: z.string().trim().min(1, 'Name is required.').max(80).describe('Name of the view.'), shared: z.boolean().default(false).describe('For everybody who can open the report.'),
    filters: z.object({
      date: z.union([z.string().max(40), z.tuple([isoDay.nullable(), isoDay.nullable()])]).nullable().optional().describe('A period such as last_month, or a first and a last day.'),
      program: z.array(z.string().uuid()).max(50).optional().describe('Programs.'), payer: z.array(z.string().uuid()).max(50).optional().describe('Payers.'), payerCategory: z.array(z.string().max(60)).max(30).optional().describe('Payer categories, such as Medi-Cal plans or grants. A record of any chosen payer or category counts.'),
      careManager: z.array(z.string().max(80)).max(100).optional().describe('People, or “me”.'), team: z.string().uuid().nullable().optional().describe('Team.'),
      site: z.array(z.string().uuid()).max(50).optional().describe('Sites.'), scope: z.enum(['all', 'team', 'mine']).optional().describe('Whose records: everything the reader may open, their team’s, or their own.'),
      asks: z.array(z.object({ field: z.string().max(160).describe('Field the report asks about.'), op: z.string().max(20).describe('Condition.'), value: z.unknown().optional().describe('Value.') })).max(12).optional().describe('Answers to the report’s own questions.'),
    }).describe('The choices of the filter bar.'),
  }),
  run: async (ctx, i) => { const row = await saveView(ctx, i.report_id, { name: i.name, filters: i.filters as DashboardFilters, shared: i.shared, viewId: i.view_id }); return { id: row.id, name: row.name }; },
});
