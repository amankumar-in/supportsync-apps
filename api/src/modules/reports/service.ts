// What the report routes and the scheduler share: running saved reports, the outside-sharing
// approval rule, exports, report packs, and the ECM provider summary.
import { assertExport, mayExport } from '../../platform/record-rights.js';
import { count } from '../../lib/words.js';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, forbidden, ifRefused } from '../../lib/errors.js';
import { audit } from '../../platform/audit.js';
import { CONTENT_TYPES, describeFilters, PHI_NOTE, encodeText, pagesOf, toCsv, toPdf, toXlsx, type Contents, type Encoding, type ExportFormat, type ExportMeta } from './export.js';
import { publicBaseUrl } from '../scheduling/access.js';
import { MISCOUNTS } from './library-views.js';
import { NOT_SHOWN_NOTE } from './suppress.js';
import { countsAsShipped } from './library.js';
import { assertTotals, forLeadership, namesMembers, opensNone, seesAll, totalsCtx, totalsProblem, type Audience } from './audience.js';
import { ATTEMPT_COUNTS, normalizeDefinition, REACHED_OUTCOMES } from './library-parts.js';
import { addDays, namedRange, previousRange, samePart, todayIn } from './period.js';
import { ECM_TYPES } from '../casework/program-rules.js';
import { reportPicklists } from './sources.js';
import { askedFilters, loadObjects, resolveDateRange, runReport, type RunOptions } from './run.js';
import { fullName, getReport, getSettings, type DashboardRow, type ReportRow } from './store.js';
import type { DashboardFilters, ReportDefinition, ReportFilter, ReportResult } from './types.js';

const PERIOD_NAMES: Record<string, string> = {
  today: 'Today', yesterday: 'Yesterday', this_week: 'This week', last_week: 'Last week', this_month: 'This month', last_month: 'Last month', month_to_date: 'Month to date',
  this_quarter: 'This quarter', last_quarter: 'Last quarter', quarter_to_date: 'Quarter to date', this_year: 'This year', last_year: 'Last year', year_to_date: 'Year to date',
  last_7_days: 'Last 7 days', last_30_days: 'Last 30 days', last_90_days: 'Last 90 days', last_12_months: 'Last 12 months', all_time: 'All time',
};
const shortDate = (date: string) => new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

export function periodText(ctx: Ctx, date: DashboardFilters['date'], fiscalStart: number): string | null {
  if (!date) return null;
  const range = resolveDateRange(date, todayIn(ctx.agency.timezone, now()), fiscalStart);
  if (!range || (!range[0] && !range[1])) return typeof date === 'string' ? PERIOD_NAMES[date] ?? null : null;
  const span = range[0] && range[1] ? `${shortDate(range[0])} to ${shortDate(range[1])}` : range[0] ? `From ${shortDate(range[0])}` : `Up to ${shortDate(range[1]!)}`;
  return typeof date === 'string' && PERIOD_NAMES[date] ? `${PERIOD_NAMES[date]} (${span})` : span;
}

/**
 * Whose view a saved report is run with (audience.ts). Someone without access to the records gets the report exactly as it was saved: with a filter or a period
 * of their own they could take one total from another and find one person.
 */
export async function readAs(ctx: Ctx, report: ReportRow, options: RunOptions = {}): Promise<{ ctx: Ctx; options: RunOptions; totalsOnly: boolean }> {
  const settings = await getSettings(ctx.agency.id); const own = { ...options, fiscalStart: settings.fiscalStart, suppress: null };
  if (report.kind === 'pack') return { ctx, options: own, totalsOnly: false };
  const objects = await loadObjects(ctx.agency.id); if (!objects.has(report.definition.object)) return { ctx, options: own, totalsOnly: false };
  if (report.audience === 'internal') {
    // Leadership reads the ready-made reports about appointments, leads and money as agency totals when it opens none of their records (R-3002).
    if (!forLeadership(ctx, report, report.definition.object) || !opensNone(ctx, report.definition, objects)) return { ctx, options: own, totalsOnly: false };
    // Only as it was shipped: a filter that somebody saved on it could single out one person (the difference between two totals is that person's).
    if (!countsAsShipped(report.library_key, report.definition)) throw forbidden('This ready-made report was changed. Your role sees agency totals of the ready-made version only.');
    if (namesMembers(report.definition) || totalsProblem(report.definition, objects)) throw forbidden('Your role sees agency totals, and this report lists single records.');
    return { ctx: totalsCtx(ctx), options: { ...own, details: false as const, drill: null, suppress: settings.suppressThreshold, hideZeros: report.hide_zeros, dashboard: null, extraFilters: undefined }, totalsOnly: true };
  }
  if (report.audience === 'totals' && seesAll(ctx, report.definition, objects)) return { ctx, options: own, totalsOnly: false };
  assertTotals(report.definition, objects); const hidden = { ...own, details: false as const, drill: null, suppress: settings.suppressThreshold, hideZeros: report.hide_zeros };
  return { ctx: totalsCtx(ctx), options: report.audience === 'totals' ? { ...hidden, dashboard: null, extraFilters: undefined } : hidden, totalsOnly: report.audience === 'totals' };
}

/** Only somebody who sees all the records decides that others may see their totals, and the report has to be fit for it: it is tried once before it is saved. */
export async function checkAudience(ctx: Ctx, definition: ReportDefinition, audience: Audience): Promise<void> {
  if (audience === 'internal') return;
  const objects = await loadObjects(ctx);
  if (!seesAll(ctx, definition, objects)) throw forbidden('Only people who can open all of the records in this report can share its totals with others.');
  assertTotals(definition, objects); await runReport(totalsCtx(ctx), definition, { suppress: (await getSettings(ctx.agency.id)).suppressThreshold, details: false });
}

/** Runs a saved report for the caller. A view with filters of its own uses them unless the caller brings others. */
export async function runSaved(ctx: Ctx, report: ReportRow, options: RunOptions = {}): Promise<ReportResult> {
  if (report.preset && !options.dashboard) options = { ...options, dashboard: report.preset };
  const as = await readAs(ctx, report, options);
  if (as.totalsOnly && options.drill) throw forbidden('Your role sees the totals of this report, not the records behind them.');
  const result = await runReport(as.ctx, report.definition, as.options);
  if (!as.totalsOnly) return result;
  const asked = options.dashboard ?? {}; const left = [asked.date ? 'date range' : null, asked.program?.length ? 'program' : null, asked.payer?.length || asked.payerCategory?.length ? 'payer' : null, asked.careManager?.length || asked.team ? 'care manager' : null].filter((x): x is string => Boolean(x));
  return { ...result, totalsOnly: true, notApplied: [...result.notApplied, ...left] };
}

/** The same report for the period before, or the same period a year ago: the grand total, and the total of each first group, so that a table can say "up 12%" row by row. */
export async function runWithComparison(ctx: Ctx, definition: ReportDefinition, options: RunOptions, against: 'previous' | 'year' = 'previous'): Promise<ReportResult> {
  const result = await runReport(ctx, definition, options);
  const today = todayIn(ctx.agency.timezone, now()); const start = options.fiscalStart ?? 1;
  // "Month to date" is the month that is running: its length is the month's.
  const asked = options.dashboard?.date; const whole = typeof asked === 'string' ? ({ month_to_date: 'this_month', quarter_to_date: 'this_quarter', year_to_date: 'this_year' } as Record<string, string>)[asked] ?? asked : asked;
  const range = resolveDateRange(whole, today, start) ?? ownPeriod(definition, today, start);
  if (!range?.[0] || !range[1] || result.missing || result.notApplied.includes('date range')) return result;
  const [first, last] = [range[0], range[1]];
  const yearAgo = (day: string) => `${Number(day.slice(0, 4)) - 1}${day.slice(4) === '-02-29' ? '-02-28' : day.slice(4)}`;
  // A period that is still running is compared with the same part of the earlier one. When records are dated ahead of today, the whole periods are compared.
  let running = first <= today && today < last;
  if (running) {
    const sofar = await runReport(ctx, definition, { ...options, dashboard: { ...options.dashboard, date: [first, today] }, details: false });
    running = JSON.stringify(sofar.rows.find((r) => r.total)?.cells.total?.v) === JSON.stringify(result.rows.find((r) => r.total)?.cells.total?.v);
  }
  const [from, to] = against === 'year' ? [yearAgo(first), yearAgo(running ? today : last)] : running ? samePart(first, last, today) : previousRange(first, last);
  const before = await runReport(ctx, definition, { ...options, dashboard: { ...options.dashboard, date: [from, to] }, details: false });
  const number = (v: unknown) => (typeof v === 'number' ? v : null); const totals = before.rows.find((r) => r.total)?.cells.total?.v ?? [];
  const byGroup = result.rowGroups[0] && result.rowGroups[0].kind !== 'date' ? Object.fromEntries(before.rows.filter((r) => !r.total && r.level === 1).map((r) => [r.id, (r.cells.total?.v ?? []).map(number)])) : undefined;
  return { ...result, previous: { value: number(totals[0]), values: result.measures.map((_, i) => number(totals[i])), from, to, ...(byGroup ? { rows: byGroup } : {}) } };
}
/** The period a report has by itself, when the reader chose none. */
const ownPeriod = (def: ReportDefinition, today: string, fiscalStart: number) => { const f = (def.filters ?? []).find((x) => x.op === 'relative' && PERIOD_NAMES[String(x.value)]); return f ? resolveDateRange(String(f.value), today, fiscalStart) : null; };

// ---------- Exports ----------

export interface ExportedFile { buffer: Buffer; fileName: string; contentType: string; rowCount: number; format: ExportFormat }
const slugName = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'report';

async function peopleMap(agencyId: string) {
  return new Map((await query<{ id: string; name: string }>(`select u.id, u.name from membership m join "user" u on u.id = m.user_id where m.agency_id = $1`, [agencyId])).map((u) => [u.id, u.name]));
}

/** What the reader chose in the filter bar beside the period, in words: a file that holds one payer or one person says so. */
async function chosenWords(ctx: Ctx, asked: DashboardFilters | null | undefined, who = 'Care manager'): Promise<string[]> {
  if (!asked) return [];
  const names = async (table: 'o_program' | 'o_payer' | 'team', ids: string[]) => (ids.length ? (await query<{ name: string }>(`select name from ${table} where agency_id = $1 and id = any($2::uuid[]) order by name`, [ctx.agency.id, ids])).map((r) => r.name) : []);
  const out: string[] = []; const say = (label: string, list: string[]) => { if (list.length) out.push(`${label}: ${list.join(', ')}`); };
  say('Program', await names('o_program', asked.program ?? []));
  const words = asked.payerCategory?.length ? (await reportPicklists(ctx.agency.id)).get('payer_category') ?? [] : [];
  say('Payer', [...(asked.payerCategory ?? []).map((c) => words.find((o) => o.value === c)?.label ?? c), ...(await names('o_payer', asked.payer ?? []))]);
  if (asked.careManager?.length) { const people = await peopleMap(ctx.agency.id); say(who, asked.careManager.map((id) => (id === 'me' ? ctx.user.name : people.get(id) ?? '')).filter(Boolean)); }
  say('Team', await names('team', asked.team ? [asked.team] : []));
  say('Site', asked.site?.length ? (await query<{ name: string }>(`select name from o_site where agency_id = $1 and id = any($2::uuid[]) order by name`, [ctx.agency.id, asked.site])).map((r) => r.name) : []);
  return out;
}
const miscounted = (key: string | null): string[] => { const m = MISCOUNTS[key ?? '']; return m ? [`${m.words} ${publicBaseUrl()}${m.to}`] : []; };
async function metaFor(ctx: Ctx, title: string, description: string | null, def: ReportDefinition | null, result: ReportResult | null, period: string | null, asked: DashboardFilters | null = null, extraNotes: string[] = [], who?: string): Promise<ExportMeta> {
  const filters: string[] = []; let phi = false;
  if (def && def.object !== 'pack') {
    const [objects, picklists, people] = await Promise.all([loadObjects(ctx), reportPicklists(ctx.agency.id), peopleMap(ctx.agency.id)]);
    filters.push(...describeFilters(def, objects, picklists, people, askedFilters(def, asked?.asks))); phi = Boolean(result?.phi);
  }
  if (period) filters.push(`Period: ${period}`);
  filters.push(...(await chosenWords(ctx, asked, who)));
  const scope = asked?.scope ?? def?.scope; if (scope && scope !== 'all') filters.push(scope === 'mine' ? `Records: ${ctx.user.name}’s own` : 'Records: own team');
  const notes = [...(phi ? [PHI_NOTE] : []), ...extraNotes];
  if (result?.suppressed) notes.push(NOT_SHOWN_NOTE);
  if (result?.notApplied.length) notes.push(`Not filtered by: ${result.notApplied.join(', ')} (these records don’t have that field).`);
  return { title, description, agencyName: ctx.agency.name, preparedBy: ctx.user.name, filters, notes, asOf: now().toISOString(), timezone: ctx.agency.timezone, phi };
}

/** How the reader wants the file: which part, which columns in which order, which pages, and how letters are written in a CSV. */
export interface FileChoices { contents?: Contents; encoding?: Encoding; pages?: { from: number; to: number } | null; /** Columns of the records, by field, in order. */ columns?: string[]; /** Shown on screen to be printed instead of downloaded. */ print?: boolean }

async function build(format: ExportFormat, result: ReportResult, def: ReportDefinition, meta: ExportMeta, choose: FileChoices = {}): Promise<Buffer> {
  const contents = choose.contents ?? 'all'; const grouped = result.rowGroups.length + result.colGroups.length > 0;
  if (contents === 'totals' && !grouped && result.details) throw badRequest('This report is a list. It has no totals of its own to export.');
  if (contents === 'records' && !result.details) throw badRequest('This report shows figures only. It has no records to export.');
  if (choose.columns?.length && result.details) {
    const order = choose.columns.map((field) => result.details!.columns.findIndex((c) => c.field === field)).filter((i) => i >= 0);
    if (order.length) result = { ...result, details: { ...result.details, columns: order.map((i) => result.details!.columns[i]!), rows: result.details.rows.map((r) => ({ ...r, values: order.map((i) => r.values[i]!) })) } };
  }
  if (format === 'csv') return encodeText(toCsv(result, def, contents, meta.timezone), choose.encoding ?? 'utf-8');
  if (format === 'xlsx') return toXlsx(result, def, meta, contents);
  const shown = contents === 'totals' ? { ...result, details: null } : contents === 'records' ? { ...result, rowGroups: [], colGroups: [] } : result;
  const pdf = await toPdf([{ title: meta.title, description: meta.description, filters: meta.filters, notes: meta.notes, result: shown, def }], meta);
  return choose.pages ? pagesOf(pdf, choose.pages.from, choose.pages.to) : pdf;
}
const contentType = (format: ExportFormat, choose: FileChoices) => (format === 'csv' && choose.encoding && choose.encoding !== 'utf-8' ? `text/csv; charset=${choose.encoding === 'utf-16' ? 'utf-16le' : 'windows-1252'}` : CONTENT_TYPES[format]);

export async function exportReport(ctx: Ctx, report: ReportRow, format: ExportFormat, options: { dashboard?: DashboardFilters | null; extraFilters?: ReportFilter[]; search?: string; scheduled?: boolean; seconds?: number } & FileChoices = {}): Promise<ExportedFile> {
  if (!ctx.can('data.export')) throw forbidden('Your role cannot export reports.');
  if (report.kind === 'pack') return exportPack(ctx, report, options.dashboard?.date ?? null);
  if (report.audience === 'outside') throw forbidden('This report is for external readers, so only an approved copy can be downloaded. Request approval first.');
  assertExport(ctx, report.definition.object);
  const settings = await getSettings(ctx.agency.id); const name = fullName(report); const dashboard = options.dashboard ?? report.preset;
  const result = await runSaved(ctx, report, { dashboard, extraFilters: options.extraFilters, search: options.search, seconds: options.seconds, details: { page: 1, pageSize: 50_000 } });
  if (result.missing) throw badRequest(result.missing.message);
  const meta = await metaFor(ctx, name, report.description, report.definition, result, periodText(ctx, dashboard?.date, settings.fiscalStart), dashboard, [...miscounted(report.library_key), ...(options.search ? [`Only records with “${options.search}”.`] : [])]);
  const made = await build(format, result, report.definition, meta, options);
  // A CSV has no place for notes, so the warning is its last line.
  const buffer = format === 'csv' && miscounted(report.library_key).length ? Buffer.concat([made, encodeText(`\r\n"${miscounted(report.library_key)[0]}"\r\n`, options.encoding === 'utf-16' ? 'utf-8' : options.encoding ?? 'utf-8')]) : made;
  const rowCount = result.details?.total ?? result.rows.length;
  await audit({
    agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: options.print ? 'print' : 'export', rows: rowCount, object: 'report', recordId: report.id, recordLabel: name,
    summary: `${options.print ? 'Print preview of' : 'Exported'} report "${name}" as ${format.toUpperCase()}${options.contents === 'records' ? ', records only' : options.contents === 'totals' ? ', totals only' : ''} (${count(rowCount.toLocaleString('en-US'), 'row')}${options.scheduled ? ', scheduled' : ''})`,
    reason: [...meta.filters].join(' | ').slice(0, 1000) || null, ip: ctx.ip, userAgent: ctx.userAgent,
  });
  return { buffer, fileName: `${slugName(name)}${meta.phi ? '-PHI' : ''}-${todayIn(ctx.agency.timezone, now())}.${format}`, contentType: contentType(format, options), rowCount, format };
}

/** An unsaved report (the builder's "export what I see"). Never allowed for outside sharing, which needs a saved, approved report. */
export async function exportDefinition(ctx: Ctx, name: string, definition: ReportDefinition, format: ExportFormat, options: RunOptions = {}, choose: FileChoices = {}): Promise<ExportedFile> {
  if (!ctx.can('data.export')) throw forbidden('Your role cannot export reports.');
  assertExport(ctx, definition.object);
  const settings = await getSettings(ctx.agency.id);
  const result = await runReport(ctx, definition, { ...options, fiscalStart: settings.fiscalStart, details: { page: 1, pageSize: 50_000 } });
  if (result.missing) throw badRequest(result.missing.message);
  const meta = await metaFor(ctx, name, null, definition, result, periodText(ctx, options.dashboard?.date, settings.fiscalStart), options.dashboard);
  const buffer = await build(format, result, definition, meta, choose);
  const rowCount = result.details?.total ?? result.rows.length;
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: choose.print ? 'print' : 'export', rows: rowCount, object: 'report', recordLabel: name, summary: `${choose.print ? 'Print preview of' : 'Exported'} "${name}" as ${format.toUpperCase()} (${count(rowCount.toLocaleString('en-US'), 'row')})`, reason: meta.filters.join(' | ').slice(0, 1000) || null, ip: ctx.ip, userAgent: ctx.userAgent });
  return { buffer, fileName: `${slugName(name)}${meta.phi ? '-PHI' : ''}-${todayIn(ctx.agency.timezone, now())}.${format}`, contentType: contentType(format, choose), rowCount, format };
}

/** A period of a year or longer; without a first day it is all time. */
export const isYear = (range: readonly [string | null, string | null] | null): boolean => !range?.[0] || !range[1] ? true : addDays(range[0], 364) <= range[1];

/** Several reports in one PDF behind a cover page, all for the same period. */
export async function exportPack(ctx: Ctx, pack: ReportRow, period: DashboardFilters['date'] | null): Promise<ExportedFile> {
  if (!ctx.can('data.export')) throw forbidden('Your role cannot export reports.');
  const settings = await getSettings(ctx.agency.id);
  const date = period ?? pack.definition.period ?? 'last_month';
  const sections = [];
  let rows = 0; let phi = false;
  const range = Array.isArray(date) ? date : namedRange(String(date), todayIn(ctx.agency.timezone, now()), settings.fiscalStart);
  for (const id of [...(pack.definition.items ?? []), ...(isYear(range) ? pack.definition.yearItems ?? [] : [])].slice(0, 40)) {
    let report: ReportRow;
    try { report = await getReport(ctx, id); } catch { continue; }
    if (report.kind !== 'report') continue;
    if (report.audience === 'outside') continue;
    try {
      assertExport(ctx, report.definition.object);
      const result = await runSaved(ctx, report, { dashboard: { ...report.preset, date }, details: false });
      const meta = await metaFor(ctx, fullName(report), report.description, report.definition, result, null, report.preset ?? null); phi ||= Boolean(meta.phi);
      sections.push({ title: fullName(report), description: report.description, filters: meta.filters, notes: meta.notes, result, def: report.definition });
      rows += result.rows.length;
    } catch (error) {
      // One report the person may not open does not stop the pack; the page says why it is empty.
      const empty = await runReport(ctx, normalizeDefinition({ object: '__none__' }), {});
      sections.push({ title: fullName(report), description: report.description, filters: [], notes: [], result: { ...empty, missing: { object: '', module: '', message: (error as Error).message } }, def: report.definition });
    }
  }
  if (!sections.length) throw badRequest('This pack has no reports you can open. Add reports to it first.');
  const meta = await metaFor(ctx, pack.name, pack.description, null, null, null);
  const buffer = await toPdf(sections, meta, { title: pack.name, subtitle: pack.description ?? undefined, period: periodText(ctx, date, settings.fiscalStart) ?? undefined, lines: ['Internal summary for the agency’s own use.'] });
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'export', rows: rows, object: 'report', recordId: pack.id, recordLabel: pack.name, summary: `Exported report pack "${pack.name}" as PDF (${count(sections.length, 'report')})`, ip: ctx.ip, userAgent: ctx.userAgent });
  return { buffer, fileName: `${slugName(pack.name)}${phi ? '-PHI' : ''}-${todayIn(ctx.agency.timezone, now())}.pdf`, contentType: CONTENT_TYPES.pdf, rowCount: rows, format: 'pdf' };
}

export async function exportDashboard(ctx: Ctx, board: DashboardRow, filters: DashboardFilters | null): Promise<ExportedFile> {
  if (!ctx.can('data.export')) throw forbidden('Your role cannot export reports.');
  const settings = await getSettings(ctx.agency.id);
  const applied = filters ?? board.definition.filters ?? {};
  const sections = []; let phi = false; const notExported: string[] = [];
  for (const widget of board.definition.widgets ?? []) {
    if (widget.kind === 'text' || widget.kind === 'tasks' || widget.kind === 'image') continue;
    try {
      const { runWidget } = await import('./widgets.js'); const { title, description, definition, result } = await runWidget(ctx, widget, { filters: applied, compare: board.definition.compare === null ? 'none' : board.definition.compare }, board);
      if (!mayExport(ctx, definition.object)) { notExported.push(title); continue; }
      const about = await metaFor(ctx, title, description, definition, result, null, applied, [], board.definition.people === 'provider' ? 'Provider' : undefined); phi ||= Boolean(about.phi);
      sections.push({ title, description, filters: about.filters, notes: about.notes, result, def: definition });
    } catch (error) { ifRefused(null)(error); /* a widget the person may not open is left out */ }
  }
  if (!sections.length) throw notExported.length ? forbidden('Your role does not allow you to export the records of this dashboard.') : badRequest('This dashboard has nothing to export yet.');
  const meta = await metaFor(ctx, board.name, board.description, null, null, null);
  const buffer = await toPdf(sections, meta, { title: board.name, subtitle: board.description ?? undefined, period: periodText(ctx, applied.date, settings.fiscalStart) ?? undefined, ...(notExported.length ? { lines: [`Not included, because the role of ${ctx.user.name} does not allow exporting them: ${notExported.join(', ')}.`] } : {}) });
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'export', rows: sections.reduce((n, s) => n + s.result.rows.length, 0), object: 'dashboard', recordId: board.id, recordLabel: board.name, summary: `Exported dashboard "${board.name}" as PDF (${count(sections.length, 'widget')})`, ip: ctx.ip, userAgent: ctx.userAgent });
  return { buffer, fileName: `${slugName(board.name)}${phi ? '-PHI' : ''}-${todayIn(ctx.agency.timezone, now())}.pdf`, contentType: CONTENT_TYPES.pdf, rowCount: sections.length, format: 'pdf' };
}

// ---------- ECM provider summary (internal, not an official submission format) ----------

export interface EcmSummaryInput { from: string; to: string; programId?: string | null; payerId?: string | null }

export async function ecmSummary(ctx: Ctx, input: EcmSummaryInput) {
  const settings = await getSettings(ctx.agency.id);
  const period: [string, string] = [input.from, input.to];
  const scope: ReportFilter[] = [];
  if (input.programId) scope.push({ field: 'program_id', op: 'in', value: [input.programId] });
  if (input.payerId) scope.push({ field: 'payer_id', op: 'in', value: [input.payerId] });
  // An agency runs other programs beside ECM; their cases, contacts and charges are not in this summary.
  scope.push({ field: 'program_id.type', op: 'in', value: [...ECM_TYPES] });
  const viaEpisode = scope.map((s) => ({ ...s, field: `episode_id.${s.field}` }));
  const f = (field: string, op: string, value?: unknown): ReportFilter => ({ field, op, value });
  const run = async (title: string, help: string, partial: Parameters<typeof normalizeDefinition>[0]) => {
    const definition = normalizeDefinition(partial);
    try {
      return { title, help, definition, result: await runReport(ctx, definition, { fiscalStart: settings.fiscalStart, details: false }), error: null as string | null };
    } catch (error) {
      return { title, help, definition, result: null, error: (error as Error).message };
    }
  };
  const within = (field: string) => f(field, 'between', period);
  const sections = await Promise.all([
    run('Members enrolled', 'Unique members with an enrolled case at any time in the period, with or without a service.', {
      object: 'episode', filters: [f('enrolled_on', 'lte', input.to), f('enrolled_on', 'is_not_empty'), f('closed_on', 'gte', input.from), f('closed_on', 'is_empty'), ...scope], logic: `1 AND 2 AND (3 OR 4) AND ${scope.map((_, i) => i + 5).join(' AND ')}`,
      rows: [{ field: 'program_id' }], measures: [{ id: 'members', fn: 'count_distinct', field: 'member_id', label: 'Members enrolled' }, { id: 'episodes', fn: 'count', label: 'Episodes' }],
    }),
    run('Outreach attempts by method and outcome', 'Outreach attempts made in the period. A corrected attempt counts once; mass mailings and contacts without consent do not count.', {
      object: 'outreach_attempt', filters: [within('attempted_at'), ...ATTEMPT_COUNTS, ...viaEpisode], rows: [{ field: 'method' }], cols: [{ field: 'outcome' }], measures: [{ id: 'attempts', fn: 'count', label: 'Attempts' }],
    }),
    run('Members with at least one outreach attempt', 'Unique members with an outreach attempt in the period, and how many were reached.', {
      object: 'outreach_attempt', filters: [within('attempted_at'), ...ATTEMPT_COUNTS, ...viaEpisode],
      measures: [{ id: 'members', fn: 'count_distinct', field: 'member_id', label: 'Members with an attempt' }, { id: 'reached', fn: 'count_distinct', field: 'member_id', label: 'Members reached', filters: [f('outcome', 'in', REACHED_OUTCOMES)] }, { id: 'attempts', fn: 'count', label: 'Attempts' }],
    }),
    run('Enrollments', 'Episodes whose enrollment date falls in the period.', {
      object: 'episode', filters: [within('enrolled_on'), ...scope], rows: [{ field: 'enrolled_on', grain: 'month' }], measures: [{ id: 'enrollments', fn: 'count', label: 'Enrollments' }, { id: 'members', fn: 'count_distinct', field: 'member_id', label: 'Members' }],
    }),
    run('Enrollments by population of focus', 'A member in two populations is counted in both.', {
      object: 'episode', filters: [within('enrolled_on'), ...scope], rows: [{ field: 'populations' }], measures: [{ id: 'enrollments', fn: 'count', label: 'Enrollments' }],
    }),
    run('Closed cases by reason', 'Cases closed in the period, by the reason services ended. Some were closed before the member enrolled.', {
      object: 'episode', filters: [within('closed_on'), f('stage', 'in', ['closed']), ...scope], rows: [{ field: 'closure_reason' }], measures: [{ id: 'closed', fn: 'count', label: 'Cases closed' }, { id: 'enrolled', fn: 'count', label: 'After enrollment', filters: [f('enrolled_on', 'is_not_empty')] }, { id: 'members', fn: 'count_distinct', field: 'member_id', label: 'Members' }],
    }),
    run('Encounters by procedure code and modifier', 'Charges with a service date in the period (billable and encounter-only), by code and modifiers.', {
      object: 'service_line', filters: [within('service_date'), f('status', 'not_in', ['non_billable', 'written_off']), ...scope], rows: [{ field: 'service_code' }, { field: 'modifier_1' }, { field: 'modifier_2' }],
      measures: [{ id: 'encounters', fn: 'count', label: 'Encounters' }, { id: 'units', fn: 'sum', field: 'units', label: 'Units' }, { id: 'members', fn: 'count_distinct', field: 'member_id', label: 'Members' }, { id: 'charge', fn: 'sum', field: 'charge', label: 'Charges' }],
    }),
  ]);
  return {
    label: 'Internal summary. This is not an official DHCS or health plan submission format.',
    note: 'Use it to check your own numbers before you fill in a plan’s return file or portal. Each plan sets its own file layout and due dates; confirm them with the plan.',
    period: { from: input.from, to: input.to, text: `${shortDate(input.from)} to ${shortDate(input.to)}` },
    asOf: now().toISOString(),
    sections: sections.map(({ title, help, result, error }) => ({ title, help, result, error })),
    definitions: sections.map((s) => s.definition),
  };
}

export async function exportEcmSummary(ctx: Ctx, input: EcmSummaryInput, format: 'pdf' | 'xlsx'): Promise<ExportedFile> {
  if (!ctx.can('data.export')) throw forbidden('Your role cannot export reports.');
  const summary = await ecmSummary(ctx, input); assertExport(ctx, ...new Set(summary.definitions.map((d) => d.object)));
  const meta = await metaFor(ctx, 'ECM provider summary', null, null, null, summary.period.text, null, [summary.label]);
  const usable = summary.sections.map((s, i) => ({ ...s, def: summary.definitions[i]! })).filter((s) => s.result);
  let buffer: Buffer;
  if (format === 'pdf') {
    buffer = await toPdf(usable.map((s) => ({ title: s.title, description: s.help, filters: [], notes: [], result: s.result!, def: s.def })), meta, { title: 'ECM provider summary', subtitle: summary.label, period: summary.period.text, lines: [summary.note] });
  } else {
    const ExcelJS = (await import('exceljs')).default;
    const book = new ExcelJS.Workbook();
    const { summaryTable } = await import('./export.js');
    const cover = book.addWorksheet('About');
    cover.addRow(['ECM provider summary']).font = { bold: true, size: 14 };
    for (const line of [ctx.agency.name, `Period: ${summary.period.text}`, summary.label, summary.note]) cover.addRow([line]);
    cover.getColumn(1).width = 120;
    usable.forEach((section, i) => {
      const table = summaryTable(section.result!, section.def);
      const sheet = book.addWorksheet(`${i + 1} ${section.title}`.replace(/[\\/*?:[\]]/g, ' ').slice(0, 31));
      sheet.addRow([section.title]).font = { bold: true };
      sheet.addRow([section.help]);
      sheet.addRow([]);
      sheet.addRow(table.header).font = { bold: true };
      for (const row of table.rows) sheet.addRow(row.cells);
      sheet.columns.forEach((column) => { column.width = 24; });
    });
    buffer = Buffer.from(await book.xlsx.writeBuffer());
  }
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'export', rows: usable.length, object: 'report', recordLabel: 'ECM provider summary', summary: `Exported the ECM provider summary for ${summary.period.text} as ${format.toUpperCase()}`, ip: ctx.ip, userAgent: ctx.userAgent });
  return { buffer, fileName: `ecm-provider-summary-${input.from}-to-${input.to}.${format}`, contentType: CONTENT_TYPES[format], rowCount: usable.length, format };
}

export { namedRange };
