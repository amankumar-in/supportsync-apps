// What one part of a dashboard shows: a saved report or a definition of its own, narrowed to one figure, another grouping or a few rows, beside an earlier period and
// with the line of the last periods. The page and the PDF ask here, so both show the same. Precedent: Looker tiles and Tableau dashboards that "run as owner".
//   Kept answers   For up to five minutes, one for each person and choice, and never after a record it reads was saved or while restricted records are open.
//   One reader     A dashboard can be shown to everybody with the numbers of one person (run_as). Then it holds totals only, without small numbers and records.
import { createHash } from 'node:crypto';
import { closedTags, openedTags } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, forbidden, HttpError } from '../../lib/errors.js';
import { onRecordEvent } from '../../platform/engine.js';
import { heldIds } from '../../platform/staff-roles.js';
import { objectsRead, totalsProblem } from './audience.js';
import { addDays, bucketLabel, bucketStart, todayIn, type Grain } from './period.js';
import { dashboardField, loadObjects, resolveDateRange, runReport } from './run.js';
import { runSaved, runWithComparison } from './service.js';
import { ctxForUser, fullName, getReport, getSettings, type DashboardRow, type ReportRow } from './store.js';
import type { DashboardDefinition, DashboardFilters, ReportDefinition, ReportResult, WidgetSpec } from './types.js';

export interface WidgetAnswer { title: string; description: string | null; definition: ReportDefinition; result: ReportResult; /** The figure over the last periods, oldest first. */ trend?: Array<{ key: string; label: string; value: number }>; /** When the numbers were read. */ at: string }

/** The report as this widget wants it. */
export function shaped(def: ReportDefinition, w: WidgetSpec): ReportDefinition {
  const measure = w.measure && def.measures.some((m) => m.id === w.measure) ? w.measure : undefined; const lead = measure ? [...def.measures.filter((m) => m.id === measure), ...def.measures.filter((m) => m.id !== measure)] : def.measures;
  return {
    ...def, measures: lead, ...(w.group ? { rows: [w.group], blocks: undefined } : {}), ...(w.sort ? { sort: w.sort } : {}), ...(w.limit ? { limit: w.limit } : {}), showDetails: false,
    chart: { ...def.chart, ...(measure ? { measure } : {}), ...(w.kind === 'metric' ? { type: 'metric' as const } : w.chart ? { type: w.chart } : {}), ...(w.target !== undefined ? { target: w.target, goal: w.goal ?? 'at_least' } : {}) },
  };
}

// ---------- Kept answers ----------

const KEEP_MS = 5 * 60_000; const MOST = 3000;
const kept = new Map<string, { at: number; agency: string; reads: string[]; answer: WidgetAnswer }>(); const saved = new Map<string, number>();
onRecordEvent(({ ctx, object }) => { saved.set(`${ctx.agency.id}:${object}`, Date.now()); });
/** Everything that decides what a person sees. Null: this answer is not kept. */
function keyFor(ctx: Ctx, of: unknown): string | null {
  if (openedTags()) return null;
  return createHash('sha256').update(JSON.stringify([ctx.agency.id, ctx.user.id, heldIds(ctx), ctx.role.record_access, ctx.membership.team_id, [...ctx.permissions].sort(), todayIn(ctx.agency.timezone, now()), of])).digest('base64');
}
function recall(key: string): WidgetAnswer | null {
  const hit = kept.get(key); if (!hit) return null;
  if (Date.now() - hit.at < KEEP_MS && hit.reads.every((object) => (saved.get(`${hit.agency}:${object}`) ?? 0) < hit.at)) return hit.answer;
  kept.delete(key); return null;
}
function remember(key: string, at: number, agency: string, reads: string[], answer: WidgetAnswer): void { if (kept.size >= MOST) kept.delete(kept.keys().next().value!); kept.set(key, { at, agency, reads, answer }); }
export const forgetKept = (): void => { kept.clear(); };

// ---------- One reader for everybody ----------

/** Why a dashboard cannot be shown to everybody with one person's numbers. */
export async function oneReaderProblem(ctx: Ctx, definition: DashboardDefinition): Promise<string | null> {
  const objects = await loadObjects(ctx.agency.id);
  for (const w of definition.widgets) {
    if (w.kind === 'text' || w.kind === 'image') continue; if (w.kind === 'tasks') return 'A list of tasks belongs to one person. Remove it first.';
    const report = w.reportId ? await getReport(ctx, w.reportId) : null; const def = report?.definition ?? w.definition; if (!def) continue; const name = w.title ?? (report ? fullName(report) : 'A widget'); const wanted = shaped(def, w);
    if (report?.audience === 'outside') return `“${name}” is for readers outside the agency.`;
    // A single figure has no groups: it is the total itself.
    const problem = totalsProblem(w.kind === 'metric' && !wanted.rows.length ? { ...wanted, rows: [{ field: 'created_at', grain: 'year' }] } : wanted, objects); if (problem) return `“${name}”: ${problem}`;
    if ([...objectsRead(wanted, objects)].some((o) => objects.get(o)?.base.restrictedField) || JSON.stringify(wanted).includes('sensitive')) return `“${name}” reads records that are open to some people only.`;
  }
  return null;
}

// ---------- Running ----------

export interface WidgetAsk { filters?: DashboardFilters | null; compare?: 'previous' | 'year' | 'none' | null; fresh?: boolean }

async function trendOf(ctx: Ctx, def: ReportDefinition, grain: Exclude<Grain, 'day' | 'year'>, filters: DashboardFilters, fiscalStart: number, suppress: number | null): Promise<WidgetAnswer['trend']> {
  const objects = await loadObjects(ctx); const root = objects.get(def.object); const field = root && dashboardField(objects, root, def, 'date'); const first = def.measures[0]; if (!field || !first) return undefined;
  const today = todayIn(ctx.agency.timezone, now()); const range = resolveDateRange(filters.date, today, fiscalStart); const end = range?.[1] && range[1] < today ? range[1] : today;
  const keys = [bucketStart(end, grain, fiscalStart)]; while (keys.length < (grain === 'month' ? 12 : 8)) keys.unshift(bucketStart(addDays(keys[0]!, -1), grain, fiscalStart));
  const over: ReportDefinition = { ...def, rows: [{ field, grain }], cols: [], measures: def.measures, sort: undefined, limit: null, blocks: undefined, filters: def.filters.filter((f) => f.field !== field), chart: { type: 'line' } };
  const result = await runReport(ctx, over, { dashboard: { ...filters, date: [keys[0]!, end] }, details: false, fiscalStart, suppress });
  const values = new Map(result.rows.filter((r) => !r.total && r.level === 1).map((r) => [r.id, r.cells.total?.v[0]]));
  // A rate has no value in a month without records; a count is zero.
  const empty = first.fn === 'count' || first.fn === 'count_distinct' || first.fn === 'sum';
  return keys.flatMap((key) => { const v = values.get(key); return typeof v === 'number' ? [{ key, label: bucketLabel(key, grain, fiscalStart), value: v }] : empty && !values.has(key) ? [{ key, label: bucketLabel(key, grain, fiscalStart), value: 0 }] : []; });
}

/** One widget for this person. With a board it is the one that was saved, and the board says with whose eyes it is read. */
export async function runWidget(viewer: Ctx, widget: WidgetSpec, ask: WidgetAsk = {}, board: DashboardRow | null = null): Promise<WidgetAnswer> {
  const one = board?.run_as ? await ctxForUser(viewer.agency.id, board.run_as) : null;
  if (board?.run_as && !one?.can('reports.view')) throw badRequest('This dashboard shows the numbers of somebody who can no longer open reports. Choose another person in its settings.');
  return one ? closedTags(() => run(one, widget, ask, board)) : run(viewer, widget, ask, null);
}

async function run(ctx: Ctx, widget: WidgetSpec, ask: WidgetAsk, single: DashboardRow | null): Promise<WidgetAnswer> {
  let report: ReportRow | null = null; if (widget.reportId) { report = await getReport(ctx, widget.reportId); if (report.kind === 'pack') throw badRequest('A report pack holds several reports. Choose one of them.'); }
  if (report?.audience === 'outside') throw forbidden('This report is for readers outside the agency. It is opened by itself.');
  // A tile that this person's role cannot read keeps its name: the refusal carries it.
  const titled = (error: unknown): never => { if (error instanceof HttpError && error.statusCode === 403) { const title = widget.title ?? (report ? fullName(report) : undefined); if (title) Object.assign(error, { details: { title } }); } throw error; };
  const base = report?.definition ?? widget.definition; if (!base) throw badRequest('Choose what this widget shows.');
  const settings = await getSettings(ctx.agency.id); const definition = shaped(base, widget); const filters = ask.filters ?? {}; const against = ask.compare === 'none' ? null : ask.compare ?? (widget.compare ? 'previous' : null);
  if (single) { const problem = await oneReaderProblem(ctx, { ...single.definition, widgets: [widget] }); if (problem) throw badRequest(problem); }
  const key = keyFor(ctx, [definition, report?.audience, report?.preset, report?.hide_zeros, filters, against, widget.trend, settings, Boolean(single)]); const found = key && !ask.fresh ? recall(key) : null; if (found) return { ...found, title: widget.title ?? (report ? fullName(report) : found.title) };
  const started = Date.now(); const options = { dashboard: filters, details: false as const, fiscalStart: settings.fiscalStart }; const small = settings.suppressThreshold; let result!: ReportResult; let trend: WidgetAnswer['trend'];
  try {
    if (single) result = { ...(await runReport(ctx, definition, { ...options, suppress: small })), totalsOnly: true };
    else if (report && report.audience === 'totals') result = await runSaved(ctx, { ...report, definition }, options);
    else result = against ? await runWithComparison(ctx, definition, { ...options, dashboard: report?.preset ? { ...report.preset, ...filters } : filters }, against) : report ? await runSaved(ctx, { ...report, definition }, { ...options, dashboard: { ...report.preset, ...filters } }) : await runReport(ctx, definition, options);
  } catch (error) { titled(error); }
  if (widget.trend && widget.kind === 'metric' && !result.missing && (single || !result.totalsOnly)) trend = await trendOf(ctx, definition, widget.trend, filters, settings.fiscalStart, single ? small : null);
  const answer: WidgetAnswer = { title: widget.title ?? (report ? fullName(report) : 'Report'), description: report?.description ?? null, definition, result, ...(trend?.length ? { trend } : {}), at: now().toISOString() };
  if (key) remember(key, started, ctx.agency.id, [...objectsRead(definition, await loadObjects(ctx.agency.id))], answer);
  return answer;
}
