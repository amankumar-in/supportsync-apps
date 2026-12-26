// The executive director's Home: the agency's totals. The role opens no member records, so each figure is read as nobody in particular (reports/audience.ts),
// holds no names, and leaves out small numbers by the state's rule (reports/suppress.ts). The figures and how they are split are fixed here: nothing a person can
// edit, filter or choose changes what is counted, so no number can be taken from another to find one person.
// Precedent: the overview of Stripe's and Mercury's Home: a few figures, each opening what it is made of.
import type { Ctx } from '../../lib/context.js';
import { agencyToday } from '../../lib/agency-date.js';
import { hasRole } from '../../platform/by-role.js';
import { totalsCtx } from '../reports/audience.js';
import { count, f, g, normalizeDefinition, OPEN_WITH_PAYER } from '../reports/library-parts.js';
import { runReport } from '../reports/run.js';
import { getSettings } from '../reports/store.js';
import type { ReportFilter } from '../reports/types.js';
import { OPEN_TASK } from '../tasks/standing.js';

export interface Total { key: string; label: string; value: number | null; by: string; parts: Array<{ label: string; value: number | null }>; /** Set when the figure itself is a small number: the limit it is under. */ under?: number; /** Counts under this are not said exactly (the agency's report setting). */ limit: number }

interface Figure { key: string; label: string; object: string; filters: (today: string) => ReportFilter[]; by: string; byLabel: string; claims?: boolean }
const FIGURES: Figure[] = [
  { key: 'active', label: 'Active members', object: 'episode', filters: () => [f('stage', 'in', ['enrolled'])], by: 'program_id', byLabel: 'By program' },
  { key: 'new', label: 'New this month', object: 'episode', filters: () => [f('enrolled_on', 'relative', 'this_month')], by: 'program_id', byLabel: 'By program' },
  { key: 'closed', label: 'Closed this month', object: 'episode', filters: () => [f('closed_on', 'relative', 'this_month')], by: 'program_id', byLabel: 'By program' },
  { key: 'referrals', label: 'Open referrals', object: 'referral', filters: () => [f('direction', 'ne', 'out'), f('status', 'in', ['new', 'in_review', 'waiting'])], by: 'status', byLabel: 'By status' },
  { key: 'late', label: 'Late tasks', object: 'task', filters: (today) => [f('status', 'in', [...OPEN_TASK]), f('due_date', 'lt', today)], by: 'assignee_id', byLabel: 'By staff member' },
  { key: 'unpaid', label: 'Claims not paid', object: 'service_line', filters: () => OPEN_WITH_PAYER, by: 'claim_id.payer_id', byLabel: 'By payer', claims: true },
];

export const seesAgencyTotals = (ctx: Ctx): boolean => hasRole(ctx, 'executive_director') && ctx.can('reports.view');

export async function agencyTotals(ctx: Ctx): Promise<Total[]> {
  const settings = await getSettings(ctx.agency.id); const reader = totalsCtx(ctx); const today = agencyToday(ctx);
  return Promise.all(FIGURES.filter((x) => !ctx.withheld?.has(`${x.object}.view`)).map(async (x) => {
    const measure = x.claims ? { id: 'count', fn: 'count_distinct' as const, field: 'claim_id', label: 'Claims' } : count(x.label);
    const definition = normalizeDefinition({ object: x.object, filters: x.filters(today), rows: [g(x.by)], measures: [measure], sort: { by: 'count', dir: 'desc' } });
    const who = x.key === 'late' ? { ...reader, countsRegisterWork: true } : reader;
    const result = await runReport(who, definition, { details: false, fiscalStart: settings.fiscalStart, suppress: settings.suppressThreshold });
    const value = (row: (typeof result.rows)[number]) => { const cell = row.cells.total; const v = cell?.v[0]; return cell?.s ? null : typeof v === 'number' ? v : 0; };
    const total = result.rows.find((r) => r.total); const parts = result.rows.filter((r) => !r.total && r.level === 1).map((r) => ({ label: r.labels.at(-1) || 'Not recorded', value: value(r) }));
    const shown = total ? value(total) : 0;
    // "Under 11" is said only of a figure that is small itself: the same count, unsplit, is then left out too. One left out for its parts' sake reads "Not shown".
    let under: number | undefined;
    if (shown === null) {
      const whole = await runReport(who, normalizeDefinition({ ...definition, rows: [], sort: undefined }), { details: false, fiscalStart: settings.fiscalStart, suppress: settings.suppressThreshold });
      if (whole.rows.some((r) => r.cells.total?.s)) under = settings.suppressThreshold;
    }
    return { key: x.key, label: x.label, value: shown, by: x.byLabel, parts, under, limit: settings.suppressThreshold };
  }));
}
