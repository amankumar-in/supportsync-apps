// Short words for writing ready-made reports, shared by library.ts and library-more.ts, and the rules several of them count by.
import { AGING_DAYS, agingRanges, OPEN_WITH_PAYER } from '../billing/figure-rules.js';
import type { Audience } from './audience.js';
import type { BucketSpec, CalcSpec, ChartType, GroupSpec, MeasureSpec, RelatedSpec, ReportDefinition, ReportFilter } from './types.js';

/** What billing figures count is written down in billing, once: the billing pages use the same rules (billing/figures.ts). */
export { ANSWERED, DECIDED, FIRST_ANSWERED, FIRST_SENT, OPEN_WITH_PAYER, PAID_CLAIMS, SENT, TROUBLE } from '../billing/figure-rules.js';

export function normalizeDefinition(partial: Partial<ReportDefinition> & { object: string }): ReportDefinition {
  return {
    object: partial.object, columns: partial.columns ?? [], filters: partial.filters ?? [], match: partial.match ?? 'and', logic: partial.logic, rows: partial.rows ?? [], cols: partial.cols ?? [],
    measures: partial.measures?.length ? partial.measures : [{ id: 'count', fn: 'count' }], calcs: partial.calcs ?? [], buckets: partial.buckets ?? [], ...(partial.related?.length ? { related: partial.related } : {}), highlights: partial.highlights ?? [],
    sort: partial.sort, limit: partial.limit ?? null, detailSort: partial.detailSort ?? [], showDetails: partial.showDetails ?? false, showSubtotals: partial.showSubtotals ?? true, showTotals: partial.showTotals ?? true,
    chart: partial.chart ?? { type: 'table' }, dashboardFields: partial.dashboardFields,
    ...(partial.prompts?.length ? { prompts: partial.prompts } : {}), ...(partial.scope ? { scope: partial.scope } : {}), ...(partial.blocks?.length ? { blocks: partial.blocks } : {}),
  };
}

export interface LibraryReport {
  key: string; name: string; folder: string; description: string; definition: ReportDefinition; audience?: Audience;
  /** Views (library-views.ts): the report it belongs to, what its cut is called there, its place, and a name it had before that people may still search for. */
  viewOf?: string; viewName?: string; viewPos?: number; formerly?: string;
}
export const f = (field: string, op: string, value?: unknown): ReportFilter => ({ field, op, value });
export const g = (field: string, grain?: GroupSpec['grain'], label?: string): GroupSpec => ({ field, ...(grain ? { grain } : {}), ...(label ? { label } : {}) });
export const count = (label?: string, filters?: ReportFilter[], id = 'count'): MeasureSpec => ({ id, fn: 'count', ...(label ? { label } : {}), ...(filters ? { filters } : {}) });
export const rate = (id: string, label: string, top: string, bottom: string): MeasureSpec => ({ id, fn: 'formula', label, formula: `${top} / ${bottom} * 100`, format: 'percent', decimals: 1 });
export const cols = (...fields: string[]) => fields.map((field) => ({ field }));
export const chart = (type: ChartType, measure?: string) => ({ type, ...(measure ? { measure } : {}) });
export const ranges = (id: string, label: string, source: string, edges: number[], unit = ''): BucketSpec => ({
  id, label, source, other: 'Not known',
  ranges: [
    ...edges.slice(0, -1).map((from, i) => ({ label: `${from}–${edges[i + 1]! - 1}${unit}`, from, to: edges[i + 1]! })),
    { label: `${edges[edges.length - 1]}${unit ? `${unit} or more` : '+'}`, from: edges[edges.length - 1]! },
  ],
});
/** The age of an open balance, in the agency's own steps. `from` says what it is counted from. */
export const AGING: BucketSpec[] = [{ id: 'aging', label: 'Age', source: 'calc:age', other: 'Not known', steps: 'aging', ranges: agingRanges(AGING_DAYS) }];
export const aging = (row: GroupSpec, from = '[service_date]', label = 'Days since service'): Partial<ReportDefinition> & { object: string } => ({
  object: 'service_line', filters: OPEN_WITH_PAYER, calcs: [{ id: 'age', label, formula: `DATEDIFF(TODAY(), ${from})`, format: 'days' }], buckets: AGING, rows: [row], cols: [g('bucket:aging')], measures: [{ id: 'balance', fn: 'sum', field: 'balance', label: 'Open balance', format: 'currency' }],
  chart: chart('stacked_bar', 'balance'), columns: cols('claim_id', 'number', 'member_id', 'payer_id', 'contract_id', 'service_date', 'claim_id.submitted_at', 'calc:age', 'charge', 'balance', 'claim_id.status'), showDetails: true, dashboardFields: { date: 'none' }, highlights: [{ target: 'balance', op: 'gt', value: 5000, color: 'red' }],
});
export const dueCalc = (field: string): CalcSpec => ({ id: 'due_status', label: 'Due', formula: `IF([${field}] < TODAY(), "Overdue", IF(DATEDIFF([${field}], TODAY()) <= 14, "Due in the next 14 days", "Due later"))` });
export const report = (key: string, name: string, folder: string, description: string, definition: Partial<ReportDefinition> & { object: string }): LibraryReport => ({ key, name, folder, description, definition: normalizeDefinition(definition) });

/** An outreach attempt that counts: attemptCountsSql in programs/outreach.ts, read through the worked-out field of sources.ts. */
export const ATTEMPT_COUNTS: ReportFilter[] = [f('counts', 'eq', true)];
/** Somebody was spoken to: the member, a helper, or a member who said no. */
export const REACHED_OUTCOMES = ['reached', 'reached_helper', 'booked', 'declined'];
export const RECEIVED = f('direction', 'ne', 'out');
/** A referral's way to enrollment, worked out like the referral volume on the organization's page. */
export const REFERRAL_WAY = {
  related: [{ id: 'enrolled', label: 'Enrollment date', object: 'episode', via: 'referral_id', fn: 'min', field: 'enrolled_on' }] as RelatedSpec[],
  calcs: [{ id: 'days_to_enrollment', label: 'Days to enrollment', formula: 'DATEDIFF([rel:enrolled], [received_at])', format: 'days' }, { id: 'days_to_decision', label: 'Days to acceptance', formula: 'IF([status] = "converted", DATEDIFF([decided_at], [received_at]), NULL)', format: 'days' }] as CalcSpec[],
  measures: [count('Referrals', undefined, 'total'), count('Accepted', [f('status', 'in', ['converted'])], 'accepted'), rate('conversion', 'Accepted rate', 'accepted', 'total'), { id: 'decision_days', fn: 'median', field: 'calc:days_to_decision', label: 'Median days to acceptance', format: 'days', decimals: 0 }, count('Enrolled', [f('rel:enrolled', 'is_not_empty')], 'enrolled'), rate('enrolled_rate', 'Enrolled, share', 'enrolled', 'total'),
    { id: 'enrollment_days', fn: 'avg', field: 'calc:days_to_enrollment', label: 'Average days to enrollment', format: 'days', decimals: 0 }, { id: 'last', fn: 'max', field: 'received_at', label: 'Last referral', format: 'date' }] as MeasureSpec[],
};

export const OPEN_STAGES = ['referral', 'outreach', 'enrolled', 'closing'];
