// Reports, dashboards, schedules, ready-made library and the ECM provider summary.
// The contract for screens is in docs/api/reports.md.
import { requiredReportFile } from '../modules/reports/required.js';
import { heldKeys } from '../platform/by-role.js';
import { assertExport } from '../platform/record-rights.js';
import '../modules/reports/required.js';
import { executeSchedule, openTarget, recipientsOf, startReportJobs, stopReportJobs, whyNot, type ScheduleRow } from '../modules/reports/deliver.js';
import { RELEASE_BASES, RELEASE_PURPOSES } from '../modules/reports/release-members.js';
import { decideRelease, releasedFile, releasesOf, requestRelease } from '../modules/reports/release.js';
import '../modules/reports/shelf.js';
import { imageFile, keepImage } from '../modules/reports/boards.js';
import { runWidget } from '../modules/reports/widgets.js';
import { seesAgencyTotals } from '../modules/home/agency-totals.js';
import { saveView, viewsOf } from '../modules/reports/views.js';
import { howCounted } from '../modules/reports/metrics.js';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { query } from '../db/client.js';
import { env } from '../env.js';
import { now } from '../lib/clock.js';
import { assertCan, isUuid, requireMember, type Ctx } from '../lib/context.js';
import { badRequest, fieldError, forbidden, logFailure, notFound } from '../lib/errors.js';
import { audit } from '../platform/audit.js';
import { isEcmSql } from '../modules/casework/program-rules.js';
import { CONTENT_TYPES } from '../modules/reports/export.js';
import { FUNCTIONS, parseFormula } from '../modules/reports/formula.js';
import { deleteFolder, listFolders, saveFolder } from '../modules/reports/folders.js';
import { ensureLibrary, installLibrary, shippedFor, libraryCatalog, libraryReport } from '../modules/reports/library.js';
import { normalizeDefinition } from '../modules/reports/library-parts.js';
import { todayIn } from '../modules/reports/period.js';
import { mayRead, sourcesFor } from '../modules/reports/sources.js';
import { agencyPicklists } from '../platform/engine.js';
import { dashboardField, withAgingSteps, loadObjects, runReport } from '../modules/reports/run.js';
import { describeSchedule, isValidTimezone, nextRun, type ScheduleSpec } from '../modules/reports/schedule.js';
import {
  ecmSummary, exportDashboard, exportDefinition, exportEcmSummary, exportReport, periodText, checkAudience, readAs, runSaved, runWithComparison,
  type ExportedFile,
} from '../modules/reports/service.js';
import {
  audienceOf, canChange, fullName, createDashboard, createReport, ctxForUser, deleteDashboard, deleteReport, getDashboard, getReport, getSettings, homeDashboard, listDashboards, listReports, pinHome,
  reportVersion, reportVersions, saveSettings, setFavorite, touchRecent, updateDashboard, updateReport,
} from '../modules/reports/store.js';
import { MIN_SUPPRESSION_THRESHOLD, SUPPRESSION_SOURCE } from '../modules/reports/suppress.js';
import { AUDIENCES, seesAll } from '../modules/reports/audience.js';
import type { DashboardDefinition, ReportDefinition, WidgetSpec } from '../modules/reports/types.js';
import { readSealed } from '../platform/kept-files.js';

const ref = z.string().min(1).max(160).regex(/^(calc:|bucket:|rel:)?[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*){0,2}$/, 'Choose a field.');
const id = z.string().min(1).max(40).regex(/^[A-Za-z][A-Za-z0-9_]*$/, 'Names inside a report use letters, numbers and _.');
const filter = z.object({ field: ref, op: z.string().max(20), value: z.unknown().optional() });
const format = z.enum(['number', 'currency', 'percent', 'days', 'date', 'text']);
const group = z.object({ field: ref, grain: z.enum(['day', 'week', 'month', 'quarter', 'year']).optional(), label: z.string().max(80).optional() });
const chartType = z.enum(['table', 'pivot', 'bar', 'column', 'stacked_bar', 'stacked_column', 'line', 'area', 'pie', 'donut', 'funnel', 'scatter', 'gauge', 'metric', 'heatmap', 'combo', 'map']);
const measureSpec = z.object({
  id, fn: z.enum(['count', 'count_distinct', 'sum', 'avg', 'min', 'max', 'median', 'p90', 'formula']), field: ref.optional(), formula: z.string().max(2000).optional(), label: z.string().max(80).optional(),
  format: format.optional(), decimals: z.number().int().min(0).max(4).optional(), filters: z.array(filter).max(10).optional(), show: z.enum(['value', 'pct_row', 'pct_col', 'pct_total']).optional(), metric: z.object({ key: z.string().max(80), version: z.number().int().min(1) }).optional(),
});
const scope = z.enum(['all', 'team', 'mine']);
const definitionSchema = z.object({
  object: z.string().regex(/^[a-z][a-z0-9_]*$/, 'Choose a record type.'),
  columns: z.array(z.object({ field: ref, label: z.string().max(80).optional(), fill: z.array(z.object({ label: z.string().max(80), field: ref })).max(20).optional() })).max(40).default([]),
  filters: z.array(filter).max(30).default([]),
  match: z.enum(['and', 'or']).default('and'),
  logic: z.string().max(200).optional().nullable().transform((v) => v ?? undefined),
  rows: z.array(group).max(3, 'A report can group rows by three fields at most.').default([]),
  cols: z.array(group).max(2, 'A report can group columns by two fields at most.').default([]),
  measures: z.array(measureSpec).max(12).default([]),
  calcs: z.array(z.object({ id, label: z.string().min(1).max(80), formula: z.string().min(1).max(2000), format: format.optional(), decimals: z.number().int().min(0).max(4).optional() })).max(20).default([]),
  buckets: z.array(z.object({
    id, label: z.string().min(1).max(80), source: ref, other: z.string().max(80).optional(), steps: z.literal('aging').optional(),
    ranges: z.array(z.object({ label: z.string().min(1).max(80), from: z.number().nullable().optional(), to: z.number().nullable().optional(), values: z.array(z.string().max(200)).max(200).optional() })).min(1).max(30),
  })).max(10).default([]),
  related: z.array(z.object({
    id, label: z.string().min(1).max(80), object: z.string().regex(/^[a-z][a-z0-9_]*$/, 'Choose a record type.'), via: ref, from: ref.optional(), fn: z.enum(['count', 'count_distinct', 'sum', 'avg', 'min', 'max']), field: ref.optional(),
    filters: z.array(filter).max(10).optional(), match: z.enum(['and', 'or']).optional(),
  })).max(10).default([]),
  highlights: z.array(z.object({ target: z.string().max(160), op: z.enum(['gt', 'gte', 'lt', 'lte', 'eq', 'between']), value: z.number(), value2: z.number().optional(), color: z.enum(['green', 'gold', 'red', 'blue']) })).max(20).default([]),
  sort: z.object({ by: z.string().max(60), dir: z.enum(['asc', 'desc']) }).optional().nullable().transform((v) => v ?? undefined),
  limit: z.number().int().min(1).max(5000).nullable().optional(),
  detailSort: z.array(z.object({ field: ref, dir: z.enum(['asc', 'desc']) })).max(3).default([]),
  showDetails: z.boolean().default(true),
  showSubtotals: z.boolean().default(true),
  showTotals: z.boolean().default(true),
  chart: z.object({ type: chartType, measure: z.string().max(60).optional(), measure2: z.string().max(60).optional(), target: z.number().optional(), goal: z.enum(['at_least', 'at_most']).optional(), showLabels: z.boolean().optional() }).default({ type: 'table' }),
  // A null value means "work it out automatically", the same as leaving the dimension out. Screens echo
  // back the resolved fields (null where none applies), so nulls are dropped here rather than refused.
  dashboardFields: z.preprocess(
    (v) => (v && typeof v === 'object' ? Object.fromEntries(Object.entries(v as Record<string, unknown>).filter(([, x]) => x !== null && x !== undefined)) : v),
    z.partialRecord(z.enum(['date', 'program', 'payer', 'careManager', 'site']), z.union([ref, z.literal('none')])).optional(),
  ),
  prompts: z.array(z.object({ field: ref, label: z.string().max(80).optional(), op: z.string().max(20).optional(), value: z.unknown().optional() })).max(20, 'A report can have 20 filters for its reader at most.').optional(),
  scope: scope.optional(),
  blocks: z.array(z.object({
    id, label: z.string().trim().min(1, 'Give each block a name.').max(60), object: z.string().regex(/^[a-z][a-z0-9_]*$/, 'Choose a record type.'), row: group, measures: z.array(measureSpec).min(1, 'Each block needs a figure.').max(6),
    filters: z.array(filter).max(15).optional(), match: z.enum(['and', 'or']).optional(),
  })).max(4, 'A report can put five kinds of records side by side at most.').optional(),
});
const packSchema = z.object({ object: z.literal('pack'), period: z.string().max(40).default('last_month'), items: z.array(z.string().uuid()).max(40), yearItems: z.array(z.string().uuid()).max(40).optional() });
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter the date as YYYY-MM-DD.');
const dashFilters = z.object({
  date: z.union([z.string().max(40), z.tuple([isoDate.nullable(), isoDate.nullable()])]).nullable().optional(),
  program: z.array(z.string().uuid()).max(50).optional(),
  payer: z.array(z.string().uuid()).max(50).optional(),
  payerCategory: z.array(z.string().max(60)).max(30).optional(),
  careManager: z.array(z.string().max(80)).max(100).optional(),
  team: z.string().uuid().nullable().optional(),
  site: z.array(z.string().uuid()).max(50).optional(),
  scope: scope.optional(),
  asks: z.array(filter).max(20).optional(),
}).optional().nullable();
const runOptions = z.object({
  dashboard: dashFilters,
  extraFilters: z.array(filter).max(20).optional(),
  page: z.number().int().min(1).optional(),
  pageSize: z.number().int().min(1).max(1000).optional(),
  details: z.boolean().optional(),
  drill: z.object({ rows: z.array(z.string().nullable()).max(3).optional(), cols: z.array(z.string().nullable()).max(2).optional(), measure: z.string().max(60).optional() }).optional().nullable(),
  compare: z.union([z.boolean(), z.enum(['previous', 'year'])]).optional(),
  search: z.string().trim().max(120).optional(),
});
const fileChoices = {
  format: z.enum(['csv', 'xlsx', 'pdf']), contents: z.enum(['all', 'records', 'totals']).optional(), encoding: z.enum(['utf-8', 'utf-16', 'windows-1252']).optional(), columns: z.array(ref).max(40).optional(), print: z.boolean().optional(),
  pages: z.object({ from: z.number().int().min(1), to: z.number().int().min(1) }).refine((v) => v.from <= v.to, 'The first page comes before the last one.').nullable().optional(),
};
const sharing = { visibility: z.enum(['private', 'shared']).optional(), sharedRoles: z.array(z.string().max(60)).max(50).optional() };
const reportInput = z.object({
  name: z.string().trim().min(1, 'Give the report a name.').max(120), description: z.string().max(1000).nullable().optional(), folderId: z.string().uuid().nullable().optional(),
  definition: z.unknown(), outsideSharing: z.boolean().optional(), audience: z.enum(AUDIENCES).optional(), kind: z.enum(['report', 'pack']).optional(), note: z.string().max(300).nullable().optional(), ...sharing,
});
const widget = z.object({
  id: z.string().min(1).max(40), title: z.string().max(120).optional(), kind: z.enum(['report', 'metric', 'text', 'tasks', 'image']), reportId: z.string().uuid().optional(), libraryKey: z.string().max(80).optional(),
  definition: definitionSchema.optional(), chart: chartType.optional(), text: z.string().max(4000).optional(), compare: z.boolean().optional(),
  trend: z.enum(['week', 'month', 'quarter']).optional(), measure: z.string().max(60).optional(), group: group.optional(), sort: z.object({ by: z.string().max(60), dir: z.enum(['asc', 'desc']) }).optional(), limit: z.number().int().min(1).max(200).optional(),
  target: z.number().optional(), goal: z.enum(['at_least', 'at_most']).optional(), image: z.string().uuid().optional(), alt: z.string().trim().max(200).optional(),
  x: z.number().int().min(0).max(11), y: z.number().int().min(0).max(2000), w: z.number().int().min(1).max(12), h: z.number().int().min(1).max(40),
});
const dashboardDefinition = z.object({ widgets: z.array(widget).max(40), filters: dashFilters.transform((v) => v ?? {}), refreshSeconds: z.number().int().min(30).max(86_400).nullable().optional(), compare: z.enum(['previous', 'year']).nullable().optional(), people: z.enum(['provider']).optional() });
const dashboardInput = z.object({ name: z.string().trim().min(1, 'Give the dashboard a name.').max(120), description: z.string().max(1000).nullable().optional(), definition: dashboardDefinition, folderId: z.string().uuid().nullable().optional(), note: z.string().max(300).nullable().optional(), defaultRoles: z.array(z.string().max(60)).max(50).optional(), ...sharing });
const scheduleInput = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  targetKind: z.enum(['report', 'dashboard']),
  targetId: z.string().uuid(),
  spec: z.object({
    frequency: z.enum(['daily', 'weekly', 'monthly', 'quarterly', 'annually']), time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Enter the time as HH:MM.'), weekdaysOnly: z.boolean().optional(),
    weekdays: z.array(z.number().int().min(0).max(6)).max(7).optional(), dayOfMonth: z.union([z.number().int().min(1).max(31), z.literal('last')]).optional(), monthOfQuarter: z.number().int().min(1).max(3).optional(), month: z.number().int().min(1).max(12).optional(),
  }),
  timezone: z.string().max(60).optional(),
  format: z.enum(['pdf', 'xlsx', 'csv']).default('pdf'),
  recipients: z.object({ users: z.array(z.string().max(80)).max(100).default([]), roles: z.array(z.string().max(60)).max(30).default([]) }).default({ users: [], roles: [] }),
  deliverInApp: z.boolean().default(true),
  deliverEmail: z.boolean().default(false),
  onlyIfRows: z.boolean().default(false),
  alert: z.object({ measure: z.string().max(60), op: z.enum(['gt', 'gte', 'lt', 'lte']), value: z.number(), repeat: z.boolean().optional() }).nullable().optional(),
  filters: dashFilters,
  paused: z.boolean().optional(),
});

/** Checks the parts of a definition that zod cannot: formulas must parse before a report is saved. */
function parseDefinition(input: unknown): ReportDefinition {
  const definition = definitionSchema.parse(input) as ReportDefinition;
  for (const calc of definition.calcs) parseFormula(calc.formula);
  for (const measure of definition.measures) if (measure.fn === 'formula') parseFormula(measure.formula ?? '');
  const ids = [...definition.calcs.map((c) => `calc:${c.id}`), ...definition.buckets.map((b) => `bucket:${b.id}`), ...definition.measures.map((m) => `measure:${m.id}`), ...(definition.related ?? []).map((r) => `rel:${r.id}`), ...(definition.blocks ?? []).map((b) => `block:${b.id}`)];
  if (new Set(ids).size !== ids.length) throw badRequest('Two calculated columns, range sets, related records or measures in this report have the same name.');
  return definition;
}

const send = (reply: FastifyReply, file: ExportedFile) => reply.header('Content-Type', file.contentType).header('Content-Disposition', `attachment; filename="${file.fileName}"`).send(file.buffer);

async function fiscal(ctx: Ctx) { return (await getSettings(ctx.agency.id)).fiscalStart; }

/** A dashboard as this person can read it: a widget about records their role may not see is left out, not shown as an error. */
const nameOf = async (ctx: Ctx, id: string | null): Promise<string | null> => (id ? (await query<{ name: string }>(`select u.name from membership m join "user" u on u.id = m.user_id where m.agency_id = $1 and m.user_id = $2`, [ctx.agency.id, id]))[0]?.name ?? null : null);
async function forReader(ctx: Ctx, d: DashboardDefinition): Promise<DashboardDefinition> {
  const ids = d.widgets.map((w) => w.reportId).filter((x): x is string => Boolean(x)); const about = new Map((await query<{ id: string; object: string }>(`select id::text, case when audience = 'totals' then null else definition->>'object' end as object from report where agency_id = $1 and id = any($2::uuid[])`, [ctx.agency.id, ids])).map((r) => [r.id, r.object]));
  return { ...d, widgets: closeUp(d.widgets, (w) => { const object = w.definition?.object ?? about.get(w.reportId ?? ''); return !object || mayRead(ctx, object); }) };
}
/** The parts that stay, moved together where one was taken out, so that no hole is left on the page. */
function closeUp(all: DashboardDefinition['widgets'], stays: (w: DashboardDefinition['widgets'][number]) => boolean): DashboardDefinition['widgets'] {
  const left = all.filter(stays); if (left.length === all.length) return all; const COLUMNS = 12; let x = 0; let y = 0; let row = 0;
  return [...left].sort((a, b) => a.y - b.y || a.x - b.x).map((w) => { if (x + w.w > COLUMNS) { x = 0; y += row; row = 0; } const at = { ...w, x, y }; x += w.w; row = Math.max(row, w.h); return at; });
}

export async function reportRoutes(app: FastifyInstance) {
  if (!env.DISABLE_JOBS && env.NODE_ENV !== 'test') {
    app.addHook('onReady', async () => { startReportJobs(app.log); });
    app.addHook('onClose', async () => { stopReportJobs(); });
  }

  // ----- Home of the Reports area -----

  app.get('/api/reports/home', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'reports.view');
    await ensureLibrary(ctx);
    const [reports, dashboards, folders, settings, roles, pending] = await Promise.all([
      listReports(ctx), listDashboards(ctx), listFolders(ctx), getSettings(ctx.agency.id),
      query(`select key, name from role where agency_id = $1 and retired_at is null order by name`, [ctx.agency.id]),
      ctx.can('report_release.view') ? query<{ count: number }>(`select count(*)::int as count from o_report_release where agency_id = $1 and deleted_at is null and status = 'requested'`, [ctx.agency.id]) : Promise.resolve([{ count: 0 }]),
    ]);
    return {
      // A name that a ready-made report had before still finds it.
      reports: reports.map((r) => ({ ...r, also: r.library_key ? libraryReport(r.library_key)?.formerly ?? null : null })), dashboards, folders, roles,
      settings: { fiscalStart: settings.fiscalStart, suppressThreshold: settings.suppressThreshold, agingDays: settings.agingDays, minSuppressThreshold: MIN_SUPPRESSION_THRESHOLD, thresholdSource: SUPPRESSION_SOURCE, outside: settings.outside },
      can: { build: ctx.can('reports.build'), export: ctx.can('data.export'), approve: ctx.can('report_release.edit'), customize: ctx.can('setup.customize') },
      pendingApprovals: pending[0]?.count ?? 0,
      today: todayIn(ctx.agency.timezone, now()),
    };
  });

  app.get('/api/reports/settings', async (request) => {
    const ctx = await requireMember(request);
    const settings = await getSettings(ctx.agency.id);
    return { fiscalStart: settings.fiscalStart, suppressThreshold: settings.suppressThreshold, agingDays: settings.agingDays, minSuppressThreshold: MIN_SUPPRESSION_THRESHOLD, thresholdSource: SUPPRESSION_SOURCE, outside: settings.outside, sources: await sourcesFor(ctx) };
  });
  app.put('/api/reports/settings', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'setup.customize');
    const body = z.object({ fiscalStart: z.number().int().min(1).max(12).optional(), suppressThreshold: z.number().int().min(MIN_SUPPRESSION_THRESHOLD, `Small numbers are hidden below ${MIN_SUPPRESSION_THRESHOLD} at least. The number can be raised but not lowered.`).max(1000).optional(),
      agingDays: z.array(z.number().int().min(1, 'Aging ranges start at 1 day or more.').max(3650)).min(1, 'At least one aging range is required.').max(8, 'You can add up to eight aging ranges.').refine((v) => v.every((x, i) => x > (v[i - 1] ?? 0)), 'Enter the days of the aging ranges from the smallest to the largest.').optional() }).parse(request.body ?? {});
    const before = await getSettings(ctx.agency.id);
    const saved = await saveSettings(ctx.agency.id, body);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'report_settings', summary: 'Changed report settings', changes: { fiscalStart: { from: before.fiscalStart, to: saved.fiscalStart }, suppressThreshold: { from: before.suppressThreshold, to: saved.suppressThreshold }, agingDays: { from: before.agingDays, to: saved.agingDays } }, ip: ctx.ip, userAgent: ctx.userAgent });
    return saved;
  });

  app.get('/api/reports/formula-help', async (request) => {
    await requireMember(request);
    return { functions: Object.entries(FUNCTIONS).map(([name, spec]) => ({ name, help: spec.help, where: spec.summary ? 'summary' : spec.rowOnly ? 'column' : 'both' })) };
  });

  // ----- Ready-made library -----

  app.get('/api/reports/library', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'reports.view');
    const objects = await loadObjects(ctx);
    const installed = new Set((await query<{ library_key: string }>(`select library_key from report where agency_id = $1 and deleted_at is null and library_key is not null union select library_key from dashboard where agency_id = $1 and deleted_at is null and library_key is not null`, [ctx.agency.id])).map((r) => r.library_key));
    const catalog = libraryCatalog();
    return {
      reports: catalog.reports.map((r) => ({ ...r, installed: installed.has(r.key), available: objects.has(r.object) })),
      packs: catalog.packs.map((p) => ({ ...p, installed: installed.has(p.key) })),
      dashboards: catalog.dashboards.map((d) => ({ ...d, installed: installed.has(d.key) })),
    };
  });
  app.post('/api/reports/library/install', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'reports.build');
    const body = z.object({ keys: z.array(z.string().max(80)).max(200).optional() }).parse(request.body ?? {});
    return installLibrary(ctx.agency.id, ctx.user, { restore: true, keys: body.keys });
  });

  // ----- Running -----

  /** Runs a definition that is not saved (the builder's live preview, inline dashboard widgets). */
  app.post('/api/reports/run', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'reports.view');
    const body = runOptions.extend({ definition: z.unknown(), preview: z.boolean().optional() }).parse(request.body ?? {});
    const definition = parseDefinition(body.definition);
    const options = { dashboard: body.dashboard, extraFilters: body.extraFilters, drill: body.drill, search: body.search, fiscalStart: await fiscal(ctx), details: body.details === false ? (false as const) : { page: body.page, pageSize: body.pageSize ?? (body.preview ? 25 : 50) } };
    return body.compare ? runWithComparison(ctx, definition, options, body.compare === 'year' ? 'year' : 'previous') : runReport(ctx, definition, options);
  });

  app.post('/api/reports/export', async (request, reply) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'reports.view');
    const body = runOptions.extend({ definition: z.unknown(), name: z.string().trim().min(1).max(120).default('Report'), ...fileChoices }).parse(request.body ?? {});
    return send(reply, await exportDefinition(ctx, body.name, parseDefinition(body.definition), body.format, { dashboard: body.dashboard, extraFilters: body.extraFilters, search: body.search }, body));
  });

  // ----- Saved reports -----

  app.post('/api/reports', async (request, reply) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'reports.build');
    const body = reportInput.parse(request.body ?? {});
    const definition = body.kind === 'pack' ? packSchema.parse(body.definition) : parseDefinition(body.definition);
    if (body.kind !== 'pack') await checkAudience(ctx, definition as ReportDefinition, audienceOf(body) ?? 'internal');
    reply.code(201);
    return createReport(ctx, { ...body, definition });
  });

  app.get<{ Params: { id: string }; Querystring: { opened?: string } }>('/api/reports/:id', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'reports.view');
    const report = await getReport(ctx, request.params.id);
    if (request.query.opened === 'true') await touchRecent(ctx, 'report', report.id);
    const [favorite, releases, settings, objects] = await Promise.all([
      query(`select 1 from report_favorite where agency_id = $1 and user_id = $2 and kind = 'report' and item_id = $3`, [ctx.agency.id, ctx.user.id, report.id]),
      report.audience === 'outside' ? releasesOf(ctx, report.id) : Promise.resolve([]),
      getSettings(ctx.agency.id),
      loadObjects(ctx),
    ]);
    const root = objects.get(report.definition.object);
    return {
      ...report, definition: report.kind === 'report' ? await withAgingSteps(ctx.agency.id, report.definition) : report.definition, full_name: fullName(report), views: report.kind === 'report' ? await viewsOf(ctx, report) : [], favorite: favorite.length > 0, canChange: canChange(ctx, report), releases, totalsOnly: report.audience === 'totals' && !seesAll(ctx, report.definition, objects), threshold: report.outside_sharing ? settings.suppressThreshold : null,
      dashboardFields: root && report.kind === 'report' ? Object.fromEntries((['date', 'program', 'payer', 'careManager', 'site'] as const).map((d) => [d, dashboardField(objects, root, report.definition, d)])) : {},
    };
  });

  /** How the numbers of a report are counted: for a saved report, a tile or one that is still being built. */
  app.post('/api/reports/how-counted', async (request) => {
    const ctx = await requireMember(request); assertCan(ctx, 'reports.view');
    const body = z.object({ reportId: z.string().uuid().optional(), definition: z.unknown().optional() }).parse(request.body ?? {});
    const report = body.reportId ? await getReport(ctx, body.reportId) : null; if (report?.kind === 'pack') throw badRequest('A report pack holds several reports. Open one of them.');
    const definition = report ? report.definition : parseDefinition(body.definition); const objects = await loadObjects(ctx); const root = objects.get(definition.object);
    return howCounted(ctx, definition, root ? dashboardField(objects, root, definition, 'date') : null, report?.audience);
  });

  app.patch<{ Params: { id: string } }>('/api/reports/:id', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'reports.build');
    const body = reportInput.partial().parse(request.body ?? {});
    const existing = await getReport(ctx, request.params.id);
    const definition = body.definition === undefined ? undefined : existing.kind === 'pack' ? packSchema.parse(body.definition) : parseDefinition(body.definition);
    if (existing.kind === 'report' && (definition || audienceOf(body))) await checkAudience(ctx, (definition ?? existing.definition) as ReportDefinition, audienceOf(body) ?? existing.audience);
    return updateReport(ctx, request.params.id, { ...body, name: body.name, definition });
  });

  app.delete<{ Params: { id: string } }>('/api/reports/:id', async (request, reply) => {
    const ctx = await requireMember(request);
    // Somebody who may not build reports still deletes the views they saved.
    if (!(await getReport(ctx, request.params.id)).preset) assertCan(ctx, 'reports.build');
    await deleteReport(ctx, request.params.id);
    return reply.code(204).send();
  });

  app.post<{ Params: { id: string } }>('/api/reports/:id/duplicate', async (request, reply) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'reports.build');
    const source = await getReport(ctx, request.params.id);
    const body = z.object({ name: z.string().trim().min(1).max(120).optional() }).parse(request.body ?? {});
    reply.code(201);
    if (source.preset) return saveView(ctx, source.id, { name: body.name ?? `${source.name} (copy)`, filters: source.preset, shared: false });
    return createReport(ctx, { name: body.name ?? `${source.name} (copy)`, description: source.description, folderId: source.folder_id, definition: source.definition, kind: source.kind, audience: 'internal', visibility: 'private', note: `Copied from "${source.name}"` });
  });

  app.post<{ Params: { id: string } }>('/api/reports/:id/favorite', async (request) => {
    const ctx = await requireMember(request);
    const body = z.object({ on: z.boolean() }).parse(request.body ?? {});
    const report = await getReport(ctx, request.params.id);
    await setFavorite(ctx, 'report', report.id, body.on);
    return { ok: true };
  });

  app.get<{ Params: { id: string } }>('/api/reports/:id/versions', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'reports.view');
    return { versions: await reportVersions(ctx, request.params.id) };
  });
  app.get<{ Params: { id: string; version: string } }>('/api/reports/:id/versions/:version', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'reports.view');
    return reportVersion(ctx, request.params.id, Number(request.params.version));
  });
  app.post<{ Params: { id: string; version: string } }>('/api/reports/:id/versions/:version/restore', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'reports.build');
    const old = await reportVersion(ctx, request.params.id, Number(request.params.version)); const current = await getReport(ctx, request.params.id);
    if (current.kind === 'report') await checkAudience(ctx, old.definition, current.audience);
    return updateReport(ctx, request.params.id, { name: old.name, description: old.description, definition: old.definition, note: `Restored version ${old.version}` });
  });

  app.post<{ Params: { id: string } }>('/api/reports/:id/run', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'reports.view');
    const body = runOptions.parse(request.body ?? {});
    const report = await getReport(ctx, request.params.id);
    if (report.kind === 'pack') throw badRequest('A report pack is exported as one PDF. Use Export.');
    if (body.drill && report.outside_sharing) throw forbidden('Reports for outside sharing show totals only. Open a copy that is not marked for outside sharing to see the records.');
    const options = { dashboard: body.dashboard, extraFilters: body.extraFilters, drill: body.drill, search: body.search, details: body.details === false ? (false as const) : { page: body.page, pageSize: body.pageSize ?? 50 } };
    const as = await readAs(ctx, report, options);
    if (body.compare && !as.options.suppress) return runWithComparison(ctx, report.definition, as.options, body.compare === 'year' ? 'year' : 'previous');
    return runSaved(ctx, report, options);
  });

  app.post<{ Params: { id: string } }>('/api/reports/:id/export', async (request, reply) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'reports.view');
    const body = runOptions.extend(fileChoices).parse(request.body ?? {});
    const report = await getReport(ctx, request.params.id);
    return send(reply, await exportReport(ctx, report, body.format, { dashboard: body.dashboard, extraFilters: body.extraFilters, search: body.search, contents: body.contents, encoding: body.encoding, columns: body.columns, pages: body.pages, print: body.print }));
  });

  // ----- Folders -----

  const folderInput = z.object({ name: z.string().trim().min(1).max(80), parentId: z.string().uuid().nullable().optional() });
  app.post('/api/reports/folders', async (request, reply) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'reports.build');
    reply.code(201);
    return saveFolder(ctx, null, folderInput.parse(request.body ?? {}));
  });
  app.patch<{ Params: { id: string } }>('/api/reports/folders/:id', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'reports.build');
    if (!isUuid(request.params.id)) throw notFound('Folder');
    return saveFolder(ctx, request.params.id, folderInput.parse(request.body ?? {}));
  });
  app.delete<{ Params: { id: string } }>('/api/reports/folders/:id', async (request, reply) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'reports.build');
    await deleteFolder(ctx, request.params.id);
    return reply.code(204).send();
  });

  // ----- Outside-sharing approvals -----

  app.post<{ Params: { id: string } }>('/api/reports/:id/release-requests', async (request, reply) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'reports.view');
    const body = z.object({
      recipient: z.string().trim().min(2, 'Recipient is required.').max(300), recipientType: z.enum(['plan', 'funder', 'county', 'state', 'provider', 'board', 'public']).nullable().optional(), state: z.string().regex(/^[A-Z]{2}$/).nullable().optional(), organizationId: z.uuid().nullable().optional(), purpose: z.string().trim().min(5, 'Reason for sharing is required.').max(2000),
      date: z.union([z.string().max(40), z.tuple([isoDate.nullable(), isoDate.nullable()])]).nullable().optional(),
      names: z.object({ basis: z.enum(RELEASE_BASES), basisDetail: z.string().max(500).nullable().optional(), categories: z.array(z.string().max(60)).max(20), purpose: z.enum(RELEASE_PURPOSES) }).nullable().optional(),
    }).parse(request.body ?? {});
    reply.code(201);
    return requestRelease(ctx, await getReport(ctx, request.params.id), body);
  });
  app.get('/api/reports/releases', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'reports.view');
    // Approvers see every request; everyone else sees their own.
    const all = ctx.can('report_release.view');
    const rows = await query(
      `select r.id, r.number, r.report_id, r.report_name, r.report_version, r.status, r.recipient, r.recipient_type, coalesce(r.names_members, false) as names_members, r.member_count::int as member_count, r.purpose, r.threshold, r.requested_by, ru.name as requested_by_name, r.requested_at, r.decided_by, du.name as decided_by_name, r.decided_at, r.decision_note, r.expires_on, r.export_count, r.last_exported_at
         from o_report_release r left join "user" ru on ru.id = r.requested_by left join "user" du on du.id = r.decided_by
        where r.agency_id = $1 and r.deleted_at is null and (r.requested_by = $3 or (coalesce(r.names_members, false) and $4::boolean) or (not coalesce(r.names_members, false) and $2::boolean)) order by (r.status = 'requested') desc, r.requested_at desc limit 300`,
      [ctx.agency.id, all, ctx.user.id, ctx.can('compliance.manage')],
    );
    return { releases: rows, canApprove: ctx.can('report_release.edit'), canApproveNames: ctx.can('compliance.manage'), me: ctx.user.id };
  });
  /** The approved copy. Nothing else leaves for an outside reader. */
  app.get<{ Params: { id: string }; Querystring: { format?: string; route?: string } }>('/api/reports/releases/:id/file', async (request, reply) => {
    const ctx = await requireMember(request); return send(reply, await releasedFile(ctx, request.params.id, request.query.format === 'xlsx' ? 'xlsx' : 'pdf', request.query.route?.slice(0, 80) || null));
  });
  app.post<{ Params: { id: string } }>('/api/reports/releases/:id/decide', async (request) => {
    const ctx = await requireMember(request);
    if (!isUuid(request.params.id)) throw notFound('Request');
    const body = z.object({ approve: z.boolean(), note: z.string().max(2000).nullable().optional(), expiresOn: isoDate.nullable().optional() }).parse(request.body ?? {});
    return decideRelease(ctx, request.params.id, body);
  });

  // ----- Dashboards -----

  app.get('/api/dashboards/home', async (request) => {
    const ctx = await requireMember(request);
    if (!ctx.can('reports.view')) return { dashboard: null, chosen: false, canBuild: false };
    await ensureLibrary(ctx);
    const board = await homeDashboard(ctx); const chosen = Boolean(board && ((board as { rank?: number }).rank === 0 || ![ctx.role.key, ctx.role.based_on].some((key) => key && shippedFor(board.library_key, key))));
    // Home shows only what the person may see, and not their tasks again: those stand above it. It is changed under Reports, where all of it is shown.
    const seen = board ? await forReader(ctx, board.definition as DashboardDefinition) : null;
    // A biller's charges stand above as lines of the list (the billing queues), so their counts are not said a second time.
    const queued = board?.library_key === 'home_biller' && ctx.can('claim.view') && [ctx.role.key, ctx.role.based_on].includes('billing_specialist');
    const again = queued ? new Set((await query<{ id: string }>(`select id::text from report where agency_id = $1 and library_key = 'unbilled_charges'`, [ctx.agency.id])).map((r) => r.id)) : null;
    // Nor the members enrolled for whoever reads the agency's totals: "Active members" there is the same count.
    const widgets = closeUp(seen?.widgets ?? [], (w) => !(seesAgencyTotals(ctx) && w.title === 'Members enrolled now') && w.kind !== 'tasks' && w.definition?.object !== 'task' && !(again && (again.has(w.reportId ?? '') || ['Charges ready to bill', 'Charges on hold'].includes(w.title ?? ''))));
    const dashboard = board && seen && widgets.length ? { ...board, definition: { ...seen, widgets }, canChange: false, run_as_name: await nameOf(ctx, board.run_as) } : null;
    // The figures come with the page, so that Home asks once and not once for every widget. One that fails here is asked for again by itself and says why.
    const answers: Record<string, unknown> = {};
    // A supervisor who pinned nothing reads the supervisor's figures instead, so these are not worked out.
    if (dashboard && !(ctx.role.key === 'supervisor' && !chosen)) {
      const ask = { filters: seen!.filters ?? {}, compare: seen!.compare ?? null };
      await Promise.all(widgets.filter((w) => w.kind === 'metric' || w.kind === 'report').map(async (w) => {
        const stored = ((board!.definition as DashboardDefinition).widgets ?? []).find((x) => x.id === w.id);
        if (stored && (stored.reportId || stored.definition)) await runWidget(ctx, stored, ask, board).then((a) => { answers[w.id] = a; }, logFailure('A figure of Home'));
      }));
    }
    // Somebody who reads only totals cannot narrow them (modules/reports/service.ts): there is then no period to choose.
    const shown = Object.values(answers) as Array<{ result?: { totalsOnly?: boolean } }>;
    const fixed = shown.length > 0 && shown.every((a) => a.result?.totalsOnly);
    return { dashboard: dashboard && { ...dashboard, fixed }, answers, chosen, canBuild: ctx.can('reports.build') };
  });
  app.post('/api/dashboards/home', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'reports.view');
    const body = z.object({ dashboardId: z.string().uuid().nullable() }).parse(request.body ?? {});
    await pinHome(ctx, body.dashboardId);
    return { ok: true };
  });

  app.post('/api/dashboards', async (request, reply) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'reports.build');
    const body = dashboardInput.parse(request.body ?? {});
    reply.code(201);
    return createDashboard(ctx, { ...body, definition: body.definition as DashboardDefinition });
  });
  app.get<{ Params: { id: string } }>('/api/dashboards/:id', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'reports.view');
    const board = await getDashboard(ctx, request.params.id);
    await touchRecent(ctx, 'dashboard', board.id);
    const [favorite, home] = await Promise.all([
      query(`select 1 from report_favorite where agency_id = $1 and user_id = $2 and kind = 'dashboard' and item_id = $3`, [ctx.agency.id, ctx.user.id, board.id]),
      query(`select 1 from report_home where agency_id = $1 and user_id = $2 and dashboard_id = $3`, [ctx.agency.id, ctx.user.id, board.id]),
    ]);
    return { ...board, run_as_name: await nameOf(ctx, board.run_as), definition: canChange(ctx, board) || board.run_as ? board.definition : await forReader(ctx, board.definition as DashboardDefinition), favorite: favorite.length > 0, isHome: home.length > 0, canChange: canChange(ctx, board) };
  });
  app.patch<{ Params: { id: string } }>('/api/dashboards/:id', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'reports.build');
    const body = dashboardInput.partial().parse(request.body ?? {});
    return updateDashboard(ctx, request.params.id, body as Parameters<typeof updateDashboard>[2]);
  });
  app.delete<{ Params: { id: string } }>('/api/dashboards/:id', async (request, reply) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'reports.build');
    await deleteDashboard(ctx, request.params.id);
    return reply.code(204).send();
  });
  app.post<{ Params: { id: string } }>('/api/dashboards/:id/duplicate', async (request, reply) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'reports.build');
    const source = await getDashboard(ctx, request.params.id);
    const body = z.object({ name: z.string().trim().min(1).max(120).optional() }).parse(request.body ?? {});
    reply.code(201);
    return createDashboard(ctx, { name: body.name ?? `${source.name} (copy)`, description: source.description, definition: source.definition, visibility: 'private' });
  });
  app.post<{ Params: { id: string } }>('/api/dashboards/:id/favorite', async (request) => {
    const ctx = await requireMember(request);
    const body = z.object({ on: z.boolean() }).parse(request.body ?? {});
    const board = await getDashboard(ctx, request.params.id);
    await setFavorite(ctx, 'dashboard', board.id, body.on);
    return { ok: true };
  });
  app.post<{ Params: { id: string } }>('/api/dashboards/:id/export', async (request, reply) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'reports.view');
    const body = z.object({ filters: dashFilters }).parse(request.body ?? {});
    return send(reply, await exportDashboard(ctx, await getDashboard(ctx, request.params.id), body.filters ?? null));
  });
  /** One widget: a saved one by its dashboard, or one that is being made. */
  app.post('/api/dashboards/run-widget', async (request) => {
    const ctx = await requireMember(request); assertCan(ctx, 'reports.view');
    const body = z.object({ dashboardId: z.string().uuid().optional(), widgetId: z.string().max(40).optional(), widget: widget.optional(), filters: dashFilters, compare: z.enum(['previous', 'year']).nullable().optional(), fresh: z.boolean().optional() }).parse(request.body ?? {});
    const ask = { filters: body.filters, compare: body.compare, fresh: body.fresh };
    if (!body.dashboardId) { if (!body.widget) throw badRequest('Choose what this widget shows.'); return runWidget(ctx, { ...body.widget, definition: body.widget.definition && parseDefinition(body.widget.definition) } as WidgetSpec, ask); }
    const board = await getDashboard(ctx, body.dashboardId); const found = (board.definition.widgets ?? []).find((w) => w.id === body.widgetId); if (!found) throw notFound('Widget');
    return runWidget(ctx, found, ask, board);
  });
  app.post('/api/dashboards/images', async (request) => {
    const ctx = await requireMember(request); assertCan(ctx, 'reports.build'); const file = await request.file({ limits: { fileSize: 8 * 1024 * 1024 } }); if (!file) throw badRequest('Choose a picture.');
    const data = await file.toBuffer().catch(() => null); if (!data || file.file.truncated) throw badRequest('The picture can be up to 8 MB.'); return keepImage(ctx, data);
  });
  app.get<{ Params: { id: string } }>('/api/dashboards/images/:id', async (request, reply) => {
    const ctx = await requireMember(request); assertCan(ctx, 'reports.view'); const data = isUuid(request.params.id) ? await imageFile(ctx, request.params.id) : null; if (!data) throw notFound('Picture');
    return reply.header('content-type', 'image/webp').header('cache-control', 'private, max-age=86400').header('x-content-type-options', 'nosniff').send(data);
  });
  /** What the dashboard filter bar offers. */
  app.get('/api/dashboards/filter-options', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'reports.view');
    const [programs, payers, teams, people, settings, sites] = await Promise.all([
      ctx.can('program.view') ? query(`select id, name, ${isEcmSql('o_program')} as ecm from o_program where agency_id = $1 and deleted_at is null order by name`, [ctx.agency.id]) : Promise.resolve([]),
      ctx.can('payer.view') ? query<{ id: string; name: string; category: string | null }>(`select id, name, category from o_payer where agency_id = $1 and deleted_at is null order by name`, [ctx.agency.id]) : Promise.resolve([]),
      query(`select id, name from team where agency_id = $1 order by name`, [ctx.agency.id]),
      query(`select u.id, u.name from membership m join "user" u on u.id = m.user_id where m.agency_id = $1 and m.status = 'active' order by u.name`, [ctx.agency.id]),
      getSettings(ctx.agency.id),
      ctx.can('site.view') ? query<{ id: string; name: string }>(`select id, name from o_site where agency_id = $1 and deleted_at is null order by name`, [ctx.agency.id]) : Promise.resolve([]),
    ]);
    const used = new Set(payers.map((p) => p.category)); const payerCategories = used.size ? ((await agencyPicklists(ctx.agency.id)).find((p) => p.key === 'payer_category')?.options ?? []).filter((o) => used.has(o.value)).map((o) => ({ id: o.value, name: o.label })) : [];
    return { programs, payers: payers.map(({ id, name }) => ({ id, name })), payerCategories, teams, people, sites, team: ctx.membership.team_id, fiscalStart: settings.fiscalStart, today: todayIn(ctx.agency.timezone, now()) };
  });
  app.post('/api/dashboards/period-text', async (request) => {
    const ctx = await requireMember(request);
    const body = z.object({ date: z.union([z.string().max(40), z.tuple([isoDate.nullable(), isoDate.nullable()])]).nullable() }).parse(request.body ?? {});
    return { text: periodText(ctx, body.date, await fiscal(ctx)) };
  });

  // ----- Schedules and run history -----

  const scheduleView = <T extends ScheduleRow>(row: T) => ({ ...row, description: describeSchedule(row.spec) });
  async function scheduleValues(ctx: Ctx, body: z.infer<typeof scheduleInput>) {
    const timezone = body.timezone && isValidTimezone(body.timezone) ? body.timezone : ctx.agency.timezone;
    const target = body.targetKind === 'dashboard' ? await getDashboard(ctx, body.targetId) : await getReport(ctx, body.targetId);
    if (body.alert && body.targetKind !== 'report') throw badRequest('An alert watches one measure of a report.');
    if (body.alert && 'definition' in target && !(target.definition as ReportDefinition).measures?.some((m) => m.id === body.alert!.measure)) throw badRequest('Choose one of the report’s measures for the alert.');
    if ('outside_sharing' in target && target.outside_sharing) throw badRequest('A report for readers outside the agency is downloaded after approval. It cannot run on a schedule.');
    if (!body.deliverInApp && !body.deliverEmail) throw badRequest('Choose at least one way to deliver: in the app or by email.');
    const users = [...new Set(body.recipients.users)];
    if (users.length) {
      const found = await query(`select user_id from membership where agency_id = $1 and status = 'active' and user_id = any($2::text[])`, [ctx.agency.id, users]);
      if (found.length !== users.length) throw badRequest('Every recipient has to be an active person in this agency.');
    }
    const roles = [...new Set(body.recipients.roles)];
    if (roles.length && (await query(`select key from role where agency_id = $1 and key = any($2::text[])`, [ctx.agency.id, roles])).length !== roles.length) throw badRequest('Choose recipients from the agency’s roles.');
    if (!users.length && !roles.length) throw fieldError('recipients', 'Recipients are required.');
    const spec: ScheduleSpec = { ...body.spec, fiscalStart: await fiscal(ctx) };
    return { timezone, target, spec, to: JSON.stringify({ users, roles }), next: nextRun(spec, now(), timezone) };
  }

  app.get('/api/reports/schedules', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'reports.view');
    // People see the schedules they own or receive; people who manage roles see all of them.
    const rows = await query<ScheduleRow & Record<string, unknown>>(
      `select s.*, u.name as owner_name, coalesce(case when r.preset is not null and p.name is not null then p.name || ': ' || r.name end, r.name, d.name) as target_name
         from report_schedule s left join "user" u on u.id = s.owner_id left join report r on r.id = s.target_id and s.target_kind = 'report' left join report p on p.id = r.view_of left join dashboard d on d.id = s.target_id and s.target_kind = 'dashboard'
        where s.agency_id = $1 and s.deleted_at is null and ($2::boolean or s.owner_id = $3 or s.recipients->'users' ? $3 or s.recipients->'roles' ?| $4::text[]) order by s.paused, s.next_run_at nulls last`,
      [ctx.agency.id, ctx.can('setup.roles'), ctx.user.id, heldKeys(ctx)],
    );
    // What stopped for somebody is for the person who looks after the schedule, not for the other recipients.
    return { schedules: rows.map((row) => { const mine = row.owner_id === ctx.user.id || ctx.can('setup.roles'); return { ...scheduleView(row), mine, dropped: mine ? row.dropped : [], alert_state: null }; }), timezone: ctx.agency.timezone, canBuild: ctx.can('reports.build') };
  });
  app.post('/api/reports/schedules', async (request, reply) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'reports.build');
    assertCan(ctx, 'data.export');
    const body = scheduleInput.parse(request.body ?? {});
    const v = await scheduleValues(ctx, body);
    const rows = await query<ScheduleRow>(
      `insert into report_schedule (agency_id, name, target_kind, target_id, spec, timezone, format, recipients, deliver_in_app, deliver_email, only_if_rows, alert, filters, paused, next_run_at, owner_id, created_at, updated_at)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$17) returning *`,
      [ctx.agency.id, body.name ?? v.target.name, body.targetKind, body.targetId, JSON.stringify(v.spec), v.timezone, body.format, v.to, body.deliverInApp, body.deliverEmail, body.onlyIfRows,
        body.alert ? JSON.stringify(body.alert) : null, body.filters ? JSON.stringify(body.filters) : null, body.paused ?? false, v.next, ctx.user.id, now()],
    );
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'create', object: 'report_schedule', recordId: rows[0]!.id, recordLabel: rows[0]!.name, summary: `Scheduled "${v.target.name}": ${describeSchedule(v.spec)}`, ip: ctx.ip, userAgent: ctx.userAgent });
    reply.code(201);
    return scheduleView(rows[0]!);
  });
  async function ownSchedule(ctx: Ctx, scheduleId: string): Promise<ScheduleRow> {
    if (!isUuid(scheduleId)) throw notFound('Schedule');
    const rows = await query<ScheduleRow>(`select * from report_schedule where id = $1 and agency_id = $2 and deleted_at is null`, [scheduleId, ctx.agency.id]);
    if (!rows[0]) throw notFound('Schedule');
    if (rows[0].owner_id !== ctx.user.id && !ctx.can('setup.roles')) throw forbidden('Only the person who set up this schedule can change it.');
    return rows[0];
  }
  app.patch<{ Params: { id: string } }>('/api/reports/schedules/:id', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'reports.build');
    const existing = await ownSchedule(ctx, request.params.id);
    const raw = (request.body ?? {}) as Record<string, unknown>;
    // Pausing and resuming do not need the whole form.
    if (Object.keys(raw).every((k) => k === 'paused')) {
      const paused = z.boolean().parse(raw.paused);
      const rows = await query<ScheduleRow>(`update report_schedule set paused = $2, next_run_at = $3, updated_at = $4 where id = $1 returning *`, [existing.id, paused, paused ? existing.next_run_at : nextRun(existing.spec, now(), existing.timezone), now()]);
      return scheduleView(rows[0]!);
    }
    const body = scheduleInput.parse(raw);
    const v = await scheduleValues(ctx, body);
    const rows = await query<ScheduleRow>(
      `update report_schedule set name = $2, target_kind = $3, target_id = $4, spec = $5, timezone = $6, format = $7, recipients = $8, deliver_in_app = $9, deliver_email = $10, only_if_rows = $11, alert = $12, alert_state = null, dropped = '[]', filters = $13, paused = $14, next_run_at = $15, updated_at = $16 where id = $1 returning *`,
      [existing.id, body.name ?? v.target.name, body.targetKind, body.targetId, JSON.stringify(v.spec), v.timezone, body.format, v.to, body.deliverInApp, body.deliverEmail, body.onlyIfRows,
        body.alert ? JSON.stringify(body.alert) : null, body.filters ? JSON.stringify(body.filters) : null, body.paused ?? existing.paused, v.next, now()],
    );
    return scheduleView(rows[0]!);
  });
  app.delete<{ Params: { id: string } }>('/api/reports/schedules/:id', async (request, reply) => {
    const ctx = await requireMember(request);
    const existing = await ownSchedule(ctx, request.params.id);
    await query(`update report_schedule set deleted_at = $2 where id = $1`, [existing.id, now()]);
    return reply.code(204).send();
  });
  app.post<{ Params: { id: string } }>('/api/reports/schedules/:id/run-now', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'reports.build');
    const existing = await ownSchedule(ctx, request.params.id);
    return executeSchedule(existing, { userId: ctx.user.id, userName: ctx.user.name });
  });
  /** Who would get nothing, and why, while the recipients are being chosen. */
  app.post('/api/reports/schedules/recipients', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'reports.build');
    const body = scheduleInput.pick({ targetKind: true, targetId: true, recipients: true }).parse(request.body ?? {});
    await openTarget(ctx, body.targetKind, body.targetId);
    const people = await recipientsOf(ctx.agency.id, body.recipients, ctx.user.id); const without: Array<{ id: string; name: string; why: string }> = []; const tried = new Set<string>();
    for (const person of people) { const why = await whyNot(person.active ? await ctxForUser(ctx.agency.id, person.id) : null, body.targetKind, body.targetId, tried); if (why) without.push({ id: person.id, name: person.name, why }); }
    return { people: people.length, without };
  });
  /** Preview of the next few run times while a schedule is being set up. */
  app.post('/api/reports/schedules/preview', async (request) => {
    const ctx = await requireMember(request);
    const body = z.object({ spec: scheduleInput.shape.spec, timezone: z.string().max(60).optional() }).parse(request.body ?? {});
    const timezone = body.timezone && isValidTimezone(body.timezone) ? body.timezone : ctx.agency.timezone;
    const spec: ScheduleSpec = { ...body.spec, fiscalStart: await fiscal(ctx) };
    const runs: string[] = [];
    let after = now();
    for (let i = 0; i < 3; i += 1) { after = nextRun(spec, after, timezone); runs.push(after.toISOString()); }
    return { description: describeSchedule(spec), timezone, runs };
  });

  // A run is seen by the people who got a copy, by the owner and by those who manage roles. The file of a copy is only for the person it was made for.
  const RUN = `select x.id, x.schedule_id, x.target_kind, x.target_id, coalesce(x.target_name, s.name) as target_name, x.started_at, x.finished_at, x.triggered_by_name, s.name as schedule_name,
      case when $2::boolean or s.owner_id = $3 then x.status else c.status end as status, case when $2::boolean or s.owner_id = $3 then x.message else c.message end as message,
      case when $2::boolean or s.owner_id = $3 then (select count(*)::int from report_run_copy k where k.run_id = x.id and k.status = 'sent') end as sent_count,
      coalesce(c.file_name, case when s.owner_id = $3 then x.file_name end) as file_name, coalesce(c.file_format, case when s.owner_id = $3 then x.file_format end) as file_format, coalesce(c.file_path, case when s.owner_id = $3 then x.file_path end) as file_path,
      coalesce(c.row_count, case when s.owner_id = $3 then x.row_count end) as row_count, s.filters, ($2::boolean or s.owner_id = $3) as mine
    from report_run x left join report_schedule s on s.id = x.schedule_id left join report_run_copy c on c.run_id = x.id and c.user_id = $3
   where x.agency_id = $1 and ($2::boolean or s.owner_id = $3 or c.id is not null or (x.schedule_id is null and x.triggered_by = $3))`;
  type Run = { id: string; target_kind: 'report' | 'dashboard'; target_id: string; target_name: string | null; mine: boolean; file_path: string | null; file_name: string | null; file_format: 'csv' | 'xlsx' | 'pdf' | null; row_count: number | null };
  const runsOf = (ctx: Ctx, more: string, value: string | null) => query<Run>(`${RUN} and ${more}`, [ctx.agency.id, ctx.can('setup.roles'), ctx.user.id, value]);
  const shownRun = ({ file_path: _path, ...run }: Run) => run;
  app.get<{ Querystring: { scheduleId?: string } }>('/api/reports/runs', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'reports.view');
    return { runs: (await runsOf(ctx, `($4::uuid is null or x.schedule_id = $4) order by x.started_at desc limit 200`, isUuid(request.query.scheduleId) ? request.query.scheduleId! : null)).map(shownRun) };
  });
  app.get<{ Params: { id: string } }>('/api/reports/runs/:id', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'reports.view');
    const run = isUuid(request.params.id) ? (await runsOf(ctx, 'x.id = $4', request.params.id))[0] : undefined;
    if (!run) throw notFound('Run');
    const copies = run.mine ? await query(`select user_id, user_name, status, message, via from report_run_copy where run_id = $1 and agency_id = $2 order by status = 'sent', user_name`, [run.id, ctx.agency.id]) : [];
    return { ...shownRun(run), copies };
  });
  app.get<{ Params: { id: string } }>('/api/reports/runs/:id/file', async (request, reply) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'reports.view');
    assertCan(ctx, 'data.export');
    const run = isUuid(request.params.id) ? (await runsOf(ctx, 'x.id = $4', request.params.id))[0] : undefined;
    // The stored path must sit inside this agency's own report folder.
    const root = path.resolve(env.UPLOAD_DIR, 'reports', ctx.agency.id);
    if (!run?.file_path || !run.file_format || !path.resolve(run.file_path).startsWith(root + path.sep)) throw notFound('File');
    try { await stat(run.file_path); } catch { throw notFound('File'); }
    // A copy from last month is closed too when the person's role has changed since.
    const why = await whyNot(ctx, run.target_kind, run.target_id); if (why) throw forbidden(`You can no longer open this file. ${why}.`);
    if (run.target_kind === 'report') { const report = await getReport(ctx, run.target_id); if (report.kind === 'report') assertExport(ctx, report.definition.object); }
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'export', rows: Number(run.row_count ?? 0), object: 'report_run', recordId: request.params.id, recordLabel: run.target_name, summary: `Downloaded the delivered file "${run.file_name}"`, ip: ctx.ip, userAgent: ctx.userAgent });
    return reply.header('Content-Type', CONTENT_TYPES[run.file_format]).header('Content-Disposition', `attachment; filename="${run.file_name ?? `report.${run.file_format}`}"`).send(await readSealed(ctx.agency.id, run.file_path));
  });

  // ----- ECM provider summary -----

  const ecmInput = z.object({ from: isoDate, to: isoDate, programId: z.string().uuid().nullable().optional(), payerId: z.string().uuid().nullable().optional() }).refine((v) => v.from <= v.to, 'The period’s first day has to be on or before its last day.');
  app.post<{ Params: { id: string } }>('/api/reports/required/:id/file', async (request, reply) => { const f = await requiredReportFile(await requireMember(request), z.uuid().parse(request.params.id)); return reply.header('Content-Type', f.mime).header('Content-Disposition', `attachment; filename="${encodeURIComponent(f.name)}"`).send(f.bytes); });
  app.post('/api/reports/ecm-summary', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'reports.view');
    const { definitions: _definitions, ...summary } = await ecmSummary(ctx, ecmInput.parse(request.body ?? {}));
    return summary;
  });
  app.post('/api/reports/ecm-summary/export', async (request, reply) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'reports.view');
    const body = z.object({ format: z.enum(['pdf', 'xlsx']) }).and(ecmInput).parse(request.body ?? {});
    return send(reply, await exportEcmSummary(ctx, body, body.format));
  });
}

export { normalizeDefinition };
