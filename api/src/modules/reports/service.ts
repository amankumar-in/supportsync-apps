// What the report routes and the scheduler share: running saved reports, the outside-sharing
// approval rule, exports, report packs, the ECM provider summary and scheduled delivery.
import { moduleOn } from '../platform-console/holdings.js';
import { count } from '../../lib/words.js';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { query } from '../../db/client.js';
import { env } from '../../env.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, forbidden, ifRefused } from '../../lib/errors.js';
import { audit } from '../../platform/audit.js';
import { agencyPicklists, createRecord, updateRecord } from '../../platform/engine.js';
import { CONTENT_TYPES, describeFilters, formatValue, toCsv, toPdf, toXlsx, type ExportFormat, type ExportMeta } from './export.js';
import { NOT_SHOWN_NOTE } from './suppress.js';
import { assertTotals, seesAll, totalsCtx, type Audience } from './audience.js';
import { ATTEMPT_COUNTS, CORRECTED, normalizeDefinition, REACHED_OUTCOMES } from './library.js';
import { namedRange, previousRange, todayIn } from './period.js';
import { loadObjects, resolveDateRange, runReport, type RunOptions } from './run.js';
import { describeSchedule, nextRun, type ScheduleSpec } from './schedule.js';
import { ctxForUser, getDashboard, getReport, getSettings, notify, queueEmail, type DashboardRow, type ReportRow } from './store.js';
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
  if (report.kind === 'pack' || report.audience === 'internal') return { ctx, options: own, totalsOnly: false };
  const objects = await loadObjects(ctx.agency.id); if (!objects.has(report.definition.object)) return { ctx, options: own, totalsOnly: false };
  if (report.audience === 'totals' && seesAll(ctx, report.definition, objects)) return { ctx, options: own, totalsOnly: false };
  assertTotals(report.definition, objects); const hidden = { ...own, details: false as const, drill: null, suppress: settings.suppressThreshold };
  return { ctx: totalsCtx(ctx), options: report.audience === 'totals' ? { ...hidden, dashboard: null, extraFilters: undefined } : hidden, totalsOnly: report.audience === 'totals' };
}

/** Only somebody who sees all the records decides that others may see their totals, and the report has to be fit for it: it is tried once before it is saved. */
export async function checkAudience(ctx: Ctx, definition: ReportDefinition, audience: Audience): Promise<void> {
  if (audience === 'internal') return;
  const objects = await loadObjects(ctx.agency.id);
  if (!seesAll(ctx, definition, objects)) throw forbidden('Only people who can open all of the records in this report can share its totals with others.');
  assertTotals(definition, objects); await runReport(totalsCtx(ctx), definition, { suppress: (await getSettings(ctx.agency.id)).suppressThreshold, details: false });
}

/** Runs a saved report for the caller. */
export async function runSaved(ctx: Ctx, report: ReportRow, options: RunOptions = {}): Promise<ReportResult> {
  const as = await readAs(ctx, report, options);
  if (as.totalsOnly && options.drill) throw forbidden('Your role sees the totals of this report, not the records behind them.');
  const result = await runReport(as.ctx, report.definition, as.options);
  if (!as.totalsOnly) return result;
  const asked = options.dashboard ?? {}; const left = [asked.date ? 'date range' : null, asked.program?.length ? 'program' : null, asked.payer?.length ? 'payer' : null, asked.careManager?.length || asked.team ? 'care manager' : null].filter((x): x is string => Boolean(x));
  return { ...result, totalsOnly: true, notApplied: [...result.notApplied, ...left] };
}

/** A metric with the same period before it, for "up 12% on last month". */
export async function runWithComparison(ctx: Ctx, definition: ReportDefinition, options: RunOptions): Promise<ReportResult & { previous?: { value: number | null; from: string; to: string } }> {
  const result = await runReport(ctx, definition, options);
  const range = resolveDateRange(options.dashboard?.date, todayIn(ctx.agency.timezone, now()), options.fiscalStart ?? 1);
  if (!range?.[0] || !range[1] || result.missing || result.notApplied.includes('date range')) return result;
  const [from, to] = previousRange(range[0], range[1]);
  const before = await runReport(ctx, definition, { ...options, dashboard: { ...options.dashboard, date: [from, to] }, details: false });
  const value = before.rows.find((r) => r.total)?.cells.total?.v[0];
  return { ...result, previous: { value: typeof value === 'number' ? value : null, from, to } };
}

// ---------- Outside sharing: approval before export ----------

export interface ReleaseRow { id: string; number: string; report_id: string; report_version: number; status: string; recipient: string; purpose: string; requested_by: string; expires_on: string | null }

export async function approvedRelease(ctx: Ctx, report: ReportRow): Promise<ReleaseRow | null> {
  const rows = await query<ReleaseRow>(
    `select id, number, report_id, report_version, status, recipient, purpose, requested_by, expires_on from o_report_release
      where agency_id = $1 and deleted_at is null and report_id = $2 and status = 'approved' and report_version = $3 and (expires_on is null or expires_on >= $4::date) order by decided_at desc limit 1`,
    [ctx.agency.id, report.id, report.version, todayIn(ctx.agency.timezone, now())],
  );
  return rows[0] ?? null;
}

export async function requestRelease(ctx: Ctx, report: ReportRow, input: { recipient: string; purpose: string }) {
  if (!report.outside_sharing) throw badRequest('Only reports marked "for outside sharing" need an approval.');
  if (!ctx.can('data.export')) throw forbidden('Your role cannot export reports.');
  const settings = await getSettings(ctx.agency.id);
  const pending = await query(`select 1 from o_report_release where agency_id = $1 and deleted_at is null and report_id = $2 and report_version = $3 and status = 'requested'`, [ctx.agency.id, report.id, report.version]);
  if (pending.length) throw badRequest('This version of the report is already waiting for approval.');
  const record = await createRecord(ctx, 'report_release', {
    report_id: report.id, report_name: report.name, report_version: report.version, status: 'requested', recipient: input.recipient, purpose: input.purpose,
    threshold: settings.suppressThreshold, requested_by: ctx.user.id, requested_at: now().toISOString(), export_count: 0,
  }, { system: true });
  // Tell everyone who can approve, except the person asking.
  const approvers = await query<{ user_id: string }>(
    `select m.user_id from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.status = 'active' and 'report_release.edit' = any(r.permissions) and m.user_id <> $2`,
    [ctx.agency.id, ctx.user.id],
  );
  for (const approver of approvers) await notify(ctx.agency.id, approver.user_id, 'A report is waiting for your approval', `${ctx.user.name} asked to share "${report.name}" with ${input.recipient}.`, '/reports/approvals', 'approval');
  return record;
}

export async function decideRelease(ctx: Ctx, id: string, input: { approve: boolean; note?: string | null; expiresOn?: string | null }) {
  if (!ctx.can('report_release.edit')) throw forbidden('Your role cannot approve reports for outside sharing.');
  const rows = await query<ReleaseRow>(`select id, number, report_id, report_version, status, recipient, purpose, requested_by, expires_on from o_report_release where agency_id = $1 and id = $2 and deleted_at is null`, [ctx.agency.id, id]);
  const release = rows[0];
  if (!release) throw badRequest('That request no longer exists.');
  if (release.status !== 'requested') throw badRequest('This request has already been decided.');
  if (release.requested_by === ctx.user.id) throw forbidden('You asked for this approval, so someone else has to decide it.');
  if (!input.approve && !input.note?.trim()) throw badRequest('Say why the request is declined.');
  const record = await updateRecord(ctx, 'report_release', id, {
    status: input.approve ? 'approved' : 'declined', decided_by: ctx.user.id, decided_at: now().toISOString(), decision_note: input.note?.trim() || null, expires_on: input.approve ? input.expiresOn ?? null : null,
  }, { system: true, reason: input.approve ? 'Approved for outside sharing' : 'Declined for outside sharing' });
  await notify(ctx.agency.id, release.requested_by, input.approve ? 'Your report was approved for outside sharing' : 'Your report was not approved for outside sharing', input.note?.trim() || null, `/reports/${release.report_id}`, 'approval');
  return record;
}

// ---------- Exports ----------

export interface ExportedFile { buffer: Buffer; fileName: string; contentType: string; rowCount: number; format: ExportFormat }
const slugName = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'report';

async function peopleMap(agencyId: string) {
  return new Map((await query<{ id: string; name: string }>(`select u.id, u.name from membership m join "user" u on u.id = m.user_id where m.agency_id = $1`, [agencyId])).map((u) => [u.id, u.name]));
}

async function metaFor(ctx: Ctx, title: string, description: string | null, def: ReportDefinition | null, result: ReportResult | null, period: string | null, extraNotes: string[] = []): Promise<ExportMeta> {
  const filters: string[] = [];
  if (def && def.object !== 'pack') {
    const [objects, picklists, people] = await Promise.all([loadObjects(ctx.agency.id), agencyPicklists(ctx.agency.id), peopleMap(ctx.agency.id)]);
    filters.push(...describeFilters(def, objects, new Map(picklists.map((p) => [p.key, p.options])), people));
  }
  if (period) filters.push(`Period: ${period}`);
  const notes = [...extraNotes];
  if (result?.suppressed) notes.push(NOT_SHOWN_NOTE);
  if (result?.notApplied.length) notes.push(`Not limited by: ${result.notApplied.join(', ')} (this report’s records do not have that field).`);
  return { title, description, agencyName: ctx.agency.name, preparedBy: ctx.user.name, filters, notes, asOf: now().toISOString(), timezone: ctx.agency.timezone };
}

async function build(format: ExportFormat, result: ReportResult, def: ReportDefinition, meta: ExportMeta): Promise<Buffer> {
  if (format === 'csv') return Buffer.from(toCsv(result, def, result.rowGroups.length + result.colGroups.length > 0 || !result.details, meta.timezone), 'utf8');
  if (format === 'xlsx') return toXlsx(result, def, meta);
  return toPdf([{ title: meta.title, description: meta.description, filters: meta.filters, notes: meta.notes, result, def }], meta);
}

export async function exportReport(ctx: Ctx, report: ReportRow, format: ExportFormat, options: { dashboard?: DashboardFilters | null; extraFilters?: ReportFilter[]; scheduled?: boolean } = {}): Promise<ExportedFile> {
  if (!ctx.can('data.export')) throw forbidden('Your role cannot export reports.');
  if (report.kind === 'pack') return exportPack(ctx, report, options.dashboard?.date ?? null);
  let release: ReleaseRow | null = null;
  if (report.outside_sharing) {
    release = await approvedRelease(ctx, report);
    if (!release) throw forbidden('This report is marked for outside sharing. An approver has to approve this version before it can be exported.');
  }
  const settings = await getSettings(ctx.agency.id);
  const result = await runSaved(ctx, report, { dashboard: options.dashboard, extraFilters: options.extraFilters, details: report.outside_sharing ? false : { page: 1, pageSize: 50_000 } });
  if (result.missing) throw badRequest(result.missing.message);
  if (report.outside_sharing && !result.rowGroups.length && !result.colGroups.length) throw badRequest('A report for outside sharing has to be grouped, so that it shows totals and not individual records.');
  const meta = await metaFor(ctx, report.name, report.description, report.definition, result, periodText(ctx, options.dashboard?.date, settings.fiscalStart), release ? [`Approved for sharing with ${release.recipient} (${release.number}).`] : []);
  const buffer = await build(format, result, report.definition, meta);
  const rowCount = result.details?.total ?? result.rows.length;
  await audit({
    agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'export', object: 'report', recordId: report.id, recordLabel: report.name,
    summary: `Exported report "${report.name}" as ${format.toUpperCase()} (${count(rowCount.toLocaleString('en-US'), 'row')}${options.scheduled ? ', scheduled' : ''}${release ? `, outside sharing approved in ${release.number} for ${release.recipient}` : ''})`,
    reason: [...meta.filters].join(' | ').slice(0, 1000) || null, ip: ctx.ip, userAgent: ctx.userAgent,
  });
  if (release) await query(`update o_report_release set export_count = coalesce(export_count, 0) + 1, last_exported_at = $3 where id = $1 and agency_id = $2`, [release.id, ctx.agency.id, now()]);
  return { buffer, fileName: `${slugName(report.name)}-${todayIn(ctx.agency.timezone, now())}.${format}`, contentType: CONTENT_TYPES[format], rowCount, format };
}

/** An unsaved report (the builder's "export what I see"). Never allowed for outside sharing, which needs a saved, approved report. */
export async function exportDefinition(ctx: Ctx, name: string, definition: ReportDefinition, format: ExportFormat, options: RunOptions = {}): Promise<ExportedFile> {
  if (!ctx.can('data.export')) throw forbidden('Your role cannot export reports.');
  const settings = await getSettings(ctx.agency.id);
  const result = await runReport(ctx, definition, { ...options, fiscalStart: settings.fiscalStart, details: { page: 1, pageSize: 50_000 } });
  if (result.missing) throw badRequest(result.missing.message);
  const meta = await metaFor(ctx, name, null, definition, result, periodText(ctx, options.dashboard?.date, settings.fiscalStart));
  const buffer = await build(format, result, definition, meta);
  const rowCount = result.details?.total ?? result.rows.length;
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'export', object: 'report', recordLabel: name, summary: `Exported "${name}" as ${format.toUpperCase()} (${count(rowCount.toLocaleString('en-US'), 'row')})`, reason: meta.filters.join(' | ').slice(0, 1000) || null, ip: ctx.ip, userAgent: ctx.userAgent });
  return { buffer, fileName: `${slugName(name)}-${todayIn(ctx.agency.timezone, now())}.${format}`, contentType: CONTENT_TYPES[format], rowCount, format };
}

/** Several reports in one PDF behind a cover page, all for the same period. */
export async function exportPack(ctx: Ctx, pack: ReportRow, period: DashboardFilters['date'] | null): Promise<ExportedFile> {
  if (!ctx.can('data.export')) throw forbidden('Your role cannot export reports.');
  const settings = await getSettings(ctx.agency.id);
  const date = period ?? pack.definition.period ?? 'last_month';
  const sections = [];
  let rows = 0;
  for (const id of (pack.definition.items ?? []).slice(0, 40)) {
    let report: ReportRow;
    try { report = await getReport(ctx, id); } catch { continue; }
    if (report.kind !== 'report') continue;
    if (report.outside_sharing && !(await approvedRelease(ctx, report))) continue;
    try {
      const result = await runSaved(ctx, report, { dashboard: { date }, details: false });
      const meta = await metaFor(ctx, report.name, report.description, report.definition, result, null);
      sections.push({ title: report.name, description: report.description, filters: meta.filters, notes: meta.notes, result, def: report.definition });
      rows += result.rows.length;
    } catch (error) {
      // One report the person may not open does not stop the pack; the page says why it is empty.
      const empty = await runReport(ctx, normalizeDefinition({ object: '__none__' }), {});
      sections.push({ title: report.name, description: report.description, filters: [], notes: [], result: { ...empty, missing: { object: '', module: '', message: (error as Error).message } }, def: report.definition });
    }
  }
  if (!sections.length) throw badRequest('This pack has no reports you can open. Add reports to it first.');
  const meta = await metaFor(ctx, pack.name, pack.description, null, null, null);
  const buffer = await toPdf(sections, meta, { title: pack.name, subtitle: pack.description ?? undefined, period: periodText(ctx, date, settings.fiscalStart) ?? undefined, lines: ['Internal summary for the agency’s own use.'] });
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'export', object: 'report', recordId: pack.id, recordLabel: pack.name, summary: `Exported report pack "${pack.name}" as PDF (${count(sections.length, 'report')})`, ip: ctx.ip, userAgent: ctx.userAgent });
  return { buffer, fileName: `${slugName(pack.name)}-${todayIn(ctx.agency.timezone, now())}.pdf`, contentType: CONTENT_TYPES.pdf, rowCount: rows, format: 'pdf' };
}

export async function exportDashboard(ctx: Ctx, board: DashboardRow, filters: DashboardFilters | null): Promise<ExportedFile> {
  if (!ctx.can('data.export')) throw forbidden('Your role cannot export reports.');
  const settings = await getSettings(ctx.agency.id);
  const applied = filters ?? board.definition.filters ?? {};
  const sections = [];
  for (const widget of board.definition.widgets ?? []) {
    if (widget.kind === 'text' || widget.kind === 'tasks') continue;
    try {
      let definition = widget.definition;
      let title = widget.title;
      let description: string | null = null;
      let saved: ReportRow | null = null;
      if (widget.reportId) {
        const report = saved = await getReport(ctx, widget.reportId);
        if (report.outside_sharing) continue;
        definition = report.definition;
        title = title ?? report.name;
        description = report.description;
      }
      if (!definition) continue;
      const result = saved ? await runSaved(ctx, saved, { dashboard: applied, details: false }) : await runReport(ctx, definition, { dashboard: applied, fiscalStart: settings.fiscalStart, details: false });
      sections.push({ title: title ?? 'Widget', description, filters: [], notes: [...(result.suppressed ? [NOT_SHOWN_NOTE] : []), ...(result.notApplied.length ? [`Not limited by: ${result.notApplied.join(', ')}`] : [])], result, def: definition });
    } catch (error) { ifRefused(null)(error); /* a widget the person may not open is left out */ }
  }
  if (!sections.length) throw badRequest('This dashboard has nothing to export yet.');
  const meta = await metaFor(ctx, board.name, board.description, null, null, null);
  const buffer = await toPdf(sections, meta, { title: board.name, subtitle: board.description ?? undefined, period: periodText(ctx, applied.date, settings.fiscalStart) ?? undefined });
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'export', object: 'dashboard', recordId: board.id, recordLabel: board.name, summary: `Exported dashboard "${board.name}" as PDF (${sections.length} widgets)`, ip: ctx.ip, userAgent: ctx.userAgent });
  return { buffer, fileName: `${slugName(board.name)}-${todayIn(ctx.agency.timezone, now())}.pdf`, contentType: CONTENT_TYPES.pdf, rowCount: sections.length, format: 'pdf' };
}

// ---------- ECM provider summary (internal, not an official submission format) ----------

export interface EcmSummaryInput { from: string; to: string; programId?: string | null; payerId?: string | null }

export async function ecmSummary(ctx: Ctx, input: EcmSummaryInput) {
  const settings = await getSettings(ctx.agency.id);
  const period: [string, string] = [input.from, input.to];
  const scope: ReportFilter[] = [];
  if (input.programId) scope.push({ field: 'program_id', op: 'in', value: [input.programId] });
  if (input.payerId) scope.push({ field: 'payer_id', op: 'in', value: [input.payerId] });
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
    run('Members served', 'Different members with an episode that was open at any time in the period (enrolled on or before the last day, and not closed before the first day).', {
      object: 'episode', filters: [f('enrolled_on', 'lte', input.to), f('enrolled_on', 'is_not_empty'), f('closed_on', 'gte', input.from), f('closed_on', 'is_empty'), ...scope], logic: scope.length ? `1 AND 2 AND (3 OR 4) AND ${scope.map((_, i) => i + 5).join(' AND ')}` : '1 AND 2 AND (3 OR 4)',
      rows: [{ field: 'program_id' }], measures: [{ id: 'members', fn: 'count_distinct', field: 'member_id', label: 'Members served' }, { id: 'episodes', fn: 'count', label: 'Episodes' }],
    }),
    run('Outreach attempts by method and outcome', 'Outreach attempts made in the period. A corrected attempt counts once; mass mailings and contacts without consent do not count.', {
      object: 'outreach_attempt', filters: [within('attempted_at'), ...ATTEMPT_COUNTS, ...viaEpisode], related: [CORRECTED], rows: [{ field: 'method' }], cols: [{ field: 'outcome' }], measures: [{ id: 'attempts', fn: 'count', label: 'Attempts' }],
    }),
    run('Members with at least one outreach attempt', 'Different members who had an outreach attempt in the period, and how many of those were reached.', {
      object: 'outreach_attempt', filters: [within('attempted_at'), ...ATTEMPT_COUNTS, ...viaEpisode], related: [CORRECTED],
      measures: [{ id: 'members', fn: 'count_distinct', field: 'member_id', label: 'Members with an attempt' }, { id: 'reached', fn: 'count_distinct', field: 'member_id', label: 'Members reached', filters: [f('outcome', 'in', REACHED_OUTCOMES)] }, { id: 'attempts', fn: 'count', label: 'Attempts' }],
    }),
    run('Enrollments', 'Episodes whose enrollment date falls in the period.', {
      object: 'episode', filters: [within('enrolled_on'), ...scope], rows: [{ field: 'enrolled_on', grain: 'month' }], measures: [{ id: 'enrollments', fn: 'count', label: 'Enrollments' }, { id: 'members', fn: 'count_distinct', field: 'member_id', label: 'Members' }],
    }),
    run('Enrollments by population of focus', 'A member in two populations is counted in both.', {
      object: 'episode', filters: [within('enrolled_on'), ...scope], rows: [{ field: 'populations' }], measures: [{ id: 'enrollments', fn: 'count', label: 'Enrollments' }],
    }),
    run('Discontinuations by DHCS reason code', 'Episodes closed in the period, by the reason services ended.', {
      object: 'episode', filters: [within('closed_on'), f('stage', 'in', ['closed']), ...scope], rows: [{ field: 'closure_reason' }], measures: [{ id: 'closed', fn: 'count', label: 'Episodes closed' }, { id: 'members', fn: 'count_distinct', field: 'member_id', label: 'Members' }],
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
  const summary = await ecmSummary(ctx, input);
  const meta = await metaFor(ctx, 'ECM provider summary', null, null, null, summary.period.text, [summary.label]);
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
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'export', object: 'report', recordLabel: 'ECM provider summary', summary: `Exported the ECM provider summary for ${summary.period.text} as ${format.toUpperCase()}`, ip: ctx.ip, userAgent: ctx.userAgent });
  return { buffer, fileName: `ecm-provider-summary-${input.from}-to-${input.to}.${format}`, contentType: CONTENT_TYPES[format], rowCount: usable.length, format };
}

// ---------- Scheduled delivery ----------

export interface ScheduleRow {
  id: string; agency_id: string; name: string; target_kind: 'report' | 'dashboard'; target_id: string; spec: ScheduleSpec; timezone: string; format: ExportFormat;
  recipients: { users?: string[]; emails?: string[] }; deliver_in_app: boolean; deliver_email: boolean; only_if_rows: boolean;
  alert: { measure: string; op: 'gt' | 'gte' | 'lt' | 'lte'; value: number; repeat?: boolean } | null; alert_state: { met?: boolean; value?: number | null } | null;
  filters: DashboardFilters | null; paused: boolean; next_run_at: string | null; last_run_at: string | null; last_status: string | null; owner_id: string;
}

const meets = (value: number, op: string, limit: number) => (op === 'gt' ? value > limit : op === 'gte' ? value >= limit : op === 'lt' ? value < limit : value <= limit);
const OP_TEXT: Record<string, string> = { gt: 'is more than', gte: 'is at least', lt: 'is less than', lte: 'is at most' };

/**
 * Runs one schedule now, as its owner (so the owner's record access and permissions apply), stores
 * the file, delivers it and writes the run history. Never throws: a failure becomes a failed run.
 */
export async function executeSchedule(schedule: ScheduleRow, trigger: { userId: string | null; userName: string } = { userId: null, userName: 'Schedule' }): Promise<{ runId: string; status: string; message: string | null }> {
  const started = now();
  const runs = await query<{ id: string }>(`insert into report_run (agency_id, schedule_id, target_kind, target_id, status, started_at, triggered_by, triggered_by_name) values ($1,$2,$3,$4,'running',$5,$6,$7) returning id`,
    [schedule.agency_id, schedule.id, schedule.target_kind, schedule.target_id, started, trigger.userId, trigger.userName]);
  const runId = runs[0]!.id;
  const finish = async (status: string, message: string | null, extra: { rows?: number; fileName?: string; filePath?: string; format?: string; delivered?: unknown[]; targetName?: string; alertState?: ScheduleRow['alert_state'] } = {}) => {
    await query(`update report_run set status = $2, message = $3, finished_at = $4, row_count = $5, file_name = $6, file_path = $7, file_format = $8, delivered = $9, target_name = $10 where id = $1`,
      [runId, status, message, now(), extra.rows ?? null, extra.fileName ?? null, extra.filePath ?? null, extra.format ?? null, JSON.stringify(extra.delivered ?? []), extra.targetName ?? null]);
    await query(`update report_schedule set last_run_at = $2, last_status = $3, alert_state = coalesce($4, alert_state) where id = $1`, [schedule.id, started, status, extra.alertState ? JSON.stringify(extra.alertState) : null]);
    return { runId, status, message };
  };
  try {
    const ctx = await ctxForUser(schedule.agency_id, schedule.owner_id);
    if (!ctx) return await finish('failed', 'The person who set up this schedule is no longer active in the agency. Someone else needs to take it over.');
    if (!ctx.can('reports.view')) return await finish('failed', 'The schedule’s owner can no longer open reports.');
    let file: ExportedFile;
    let targetName: string;
    let link: string;
    let alertState: ScheduleRow['alert_state'] | undefined;
    let alertLine: string | null = null;
    if (schedule.target_kind === 'dashboard') {
      const board = await getDashboard(ctx, schedule.target_id);
      targetName = board.name;
      link = `/dashboards/${board.id}`;
      file = await exportDashboard(ctx, board, schedule.filters);
    } else {
      const report = await getReport(ctx, schedule.target_id);
      targetName = report.name;
      link = `/reports/${report.id}`;
      if (report.kind === 'report' && (schedule.only_if_rows || schedule.alert)) {
        const check = await runSaved(ctx, report, { dashboard: schedule.filters, details: false });
        const total = check.rows.find((r) => r.total)?.cells.total;
        if (schedule.only_if_rows && !(check.recordCount ?? 0)) return await finish('skipped', 'Nothing to send: the report had no records.', { targetName, rows: 0 });
        if (schedule.alert) {
          const index = check.measures.findIndex((m) => m.id === schedule.alert!.measure);
          const value = index >= 0 ? total?.v[index] : null;
          const met = typeof value === 'number' && meets(value, schedule.alert.op, Number(schedule.alert.value));
          alertState = { met, value: typeof value === 'number' ? value : null };
          const measure = check.measures[Math.max(index, 0)];
          if (!met) return await finish('skipped', `No alert: ${measure?.label ?? 'the measure'} is ${typeof value === 'number' ? formatValue(value, measure?.format, measure?.decimals) : 'not available'}.`, { targetName, alertState });
          if (schedule.alert_state?.met && !schedule.alert.repeat) return await finish('skipped', 'The alert was already sent and the measure has not gone back across the line since.', { targetName, alertState });
          alertLine = `${measure?.label ?? 'The measure'} ${OP_TEXT[schedule.alert.op]} ${formatValue(Number(schedule.alert.value), measure?.format, measure?.decimals)}: it is now ${formatValue(value as number, measure?.format, measure?.decimals)}.`;
        }
      }
      file = await exportReport(ctx, report, report.kind === 'pack' ? 'pdf' : schedule.format, { dashboard: schedule.filters, scheduled: true });
    }
    // The file is kept on disk, outside the database, under the agency's own folder.
    const dir = path.resolve(env.UPLOAD_DIR, 'reports', schedule.agency_id);
    await mkdir(dir, { recursive: true });
    const filePath = path.join(dir, `${runId}.${file.format}`);
    await writeFile(filePath, file.buffer);

    const title = alertLine ? `Alert: ${targetName}` : `${targetName} is ready`;
    const body = alertLine ?? `${describeSchedule(schedule.spec)}. Open it to see the report or download the file.`;
    const delivered: Array<{ to: string; how: string }> = [];
    const users = [...new Set(schedule.recipients.users?.length ? schedule.recipients.users : [schedule.owner_id])];
    const members = await query<{ user_id: string; email: string; name: string }>(`select m.user_id, u.email, u.name from membership m join "user" u on u.id = m.user_id where m.agency_id = $1 and m.status = 'active' and m.user_id = any($2::text[])`, [schedule.agency_id, users]);
    for (const member of members) {
      if (schedule.deliver_in_app) { await notify(schedule.agency_id, member.user_id, title, body, `/reports/runs/${runId}`, alertLine ? 'alert' : 'report'); delivered.push({ to: member.name, how: 'in the app' }); }
      if (schedule.deliver_email) {
        // The email carries no member information: it says the report is ready and links to it behind sign-in.
        await queueEmail({ agencyId: schedule.agency_id, to: member.email, subject: title, body: `${body}\n\nSign in to SupportSync to open it: ${link}\nThe file is under Reports > Schedules > Run history.`, relatedId: runId, createdBy: schedule.owner_id, meta: { run_id: runId, schedule_id: schedule.id, attachment: { path: filePath, file_name: file.fileName, content_type: file.contentType, attach: false } } });
        delivered.push({ to: member.email, how: 'by email' });
      }
    }
    return await finish('sent', alertLine, { rows: file.rowCount, fileName: file.fileName, filePath, format: file.format, delivered, targetName, alertState });
  } catch (error) {
    return finish('failed', (error as Error).message.slice(0, 500));
  }
}

let timer: NodeJS.Timeout | null = null;
let running = false;

/** Runs every schedule that is due. One at a time; a schedule is moved to its next time before it runs so it can never run twice. */
export async function runDueSchedules(): Promise<number> {
  if (running) return 0;
  running = true;
  let count = 0;
  try {
    for (let i = 0; i < 50; i += 1) {
      const due = await query<ScheduleRow>(`select * from report_schedule where deleted_at is null and paused = false and next_run_at is not null and next_run_at <= $1 and ${moduleOn('agency_id', 'reports')} order by next_run_at limit 1`, [now()]);
      const schedule = due[0];
      if (!schedule) break;
      const next = nextRun(schedule.spec, now(), schedule.timezone);
      const claimed = await query(`update report_schedule set next_run_at = $2 where id = $1 and next_run_at <= $3 returning id`, [schedule.id, next, now()]);
      if (!claimed.length) continue;
      await executeSchedule(schedule);
      count += 1;
    }
  } finally {
    running = false;
  }
  return count;
}

export function startReportJobs(log: { info: (o: object, m: string) => void; error: (o: object, m: string) => void }): void {
  if (timer) return;
  const tick = () => { runDueSchedules().then((n) => { if (n) log.info({ runs: n }, 'Scheduled reports delivered'); }).catch((error: Error) => log.error({ error: error.message }, 'Scheduled reports failed')); };
  timer = setInterval(tick, 60_000);
  timer.unref();
  setTimeout(tick, 20_000).unref();
}
export function stopReportJobs(): void { if (timer) clearInterval(timer); timer = null; }

export { namedRange };
