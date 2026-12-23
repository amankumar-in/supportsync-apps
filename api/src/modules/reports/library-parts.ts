// Short words for writing ready-made reports, shared by library.ts and library-more.ts, and the rules several of them count by.
import type { Audience } from './audience.js';
import type { BucketSpec, CalcSpec, ChartType, GroupSpec, MeasureSpec, RelatedSpec, ReportDefinition, ReportFilter } from './types.js';

/** Claims the payer has: what accounts receivable counts. A draft, or one approved and not sent, is not owed yet. */
export const SENT = ['submitted', 'accepted', 'adjudicated'];
/** Charges a payer still has to pay, the same as in the billing module (WITH_PAYER in billing/open-balance.ts). Counted on the charge and not on the claim: after the first payer
 *  decided, the same balance stands on its claim and on the claim to the next payer. */
export const OPEN_WITH_PAYER: ReportFilter[] = [
  { field: 'balance', op: 'gt', value: 0 }, { field: 'status', op: 'in', value: ['on_claim', 'denied', 'paid'] }, { field: 'self_pay', op: 'ne', value: true }, { field: 'claim_id.submitted_at', op: 'is_not_empty' }, { field: 'claim_id.status', op: 'in', value: SENT },
];
/** Lines of a remittance on which the payer decided: posted, not a takeback, not undone, and not a line that is only reported for the record (denialReport in billing/reports.ts). */
export const ANSWERED: ReportFilter[] = [{ field: 'posted', op: 'eq', value: true }, { field: 'is_reversal', op: 'ne', value: true }, { field: 'reversed', op: 'ne', value: true }, { field: 'result', op: 'ne', value: 'zero_pay_encounter' }];

export function normalizeDefinition(partial: Partial<ReportDefinition> & { object: string }): ReportDefinition {
  return {
    object: partial.object, columns: partial.columns ?? [], filters: partial.filters ?? [], match: partial.match ?? 'and', logic: partial.logic, rows: partial.rows ?? [], cols: partial.cols ?? [],
    measures: partial.measures?.length ? partial.measures : [{ id: 'count', fn: 'count' }], calcs: partial.calcs ?? [], buckets: partial.buckets ?? [], ...(partial.related?.length ? { related: partial.related } : {}), highlights: partial.highlights ?? [],
    sort: partial.sort, limit: partial.limit ?? null, detailSort: partial.detailSort ?? [], showDetails: partial.showDetails ?? false, showSubtotals: partial.showSubtotals ?? true, showTotals: partial.showTotals ?? true,
    chart: partial.chart ?? { type: 'table' }, dashboardFields: partial.dashboardFields,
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
export const dueCalc = (field: string): CalcSpec => ({ id: 'due_status', label: 'Due', formula: `IF([${field}] < TODAY(), "Overdue", IF(DATEDIFF([${field}], TODAY()) <= 14, "Due in the next 14 days", "Due later"))` });
export const report = (key: string, name: string, folder: string, description: string, definition: Partial<ReportDefinition> & { object: string }): LibraryReport => ({ key, name, folder, description, definition: normalizeDefinition(definition) });

/**
 * An outreach attempt that counts, the same everywhere (outreachMade in programs/outreach.ts): a corrected attempt once, as it was corrected; no mass mailing;
 * nothing that was done without the member's consent to be contacted.
 */
export const CORRECTED: RelatedSpec = { id: 'corrected', label: 'Corrected by a later entry', object: 'outreach_attempt', via: 'corrects_id', fn: 'count' };
export const ATTEMPT_COUNTS: ReportFilter[] = [f('method', 'ne', 'mass'), f('not_billable_reason', 'ne', 'no_contact_consent'), f('rel:corrected', 'without')];
/** Somebody was spoken to: the member, a helper, or a member who said no. */
export const REACHED_OUTCOMES = ['reached', 'reached_helper', 'booked', 'declined'];
export const RECEIVED = f('direction', 'ne', 'out');
/** A referral's way to enrollment, worked out like the referral volume on the organization's page. */
export const REFERRAL_WAY = {
  related: [{ id: 'enrolled', label: 'Enrollment date', object: 'episode', via: 'referral_id', fn: 'min', field: 'enrolled_on' }] as RelatedSpec[],
  calcs: [{ id: 'days_to_enrollment', label: 'Days to enrollment', formula: 'DATEDIFF([rel:enrolled], [received_at])', format: 'days' }] as CalcSpec[],
  measures: [count('Referrals', undefined, 'total'), count('Accepted', [f('status', 'in', ['converted'])], 'accepted'), rate('conversion', 'Accepted rate', 'accepted', 'total'), count('Enrolled', [f('rel:enrolled', 'is_not_empty')], 'enrolled'),
    { id: 'enrollment_days', fn: 'avg', field: 'calc:days_to_enrollment', label: 'Average days to enrollment', format: 'days', decimals: 0 }, { id: 'last', fn: 'max', field: 'received_at', label: 'Last referral', format: 'date' }] as MeasureSpec[],
};

export const OPEN_STAGES = ['referral', 'outreach', 'enrolled', 'closing'];
