// The rules billing figures count by, as filters: the reports use them as they are, and figures.ts and open-balance.ts turn them into SQL with `whereOf`. Nothing but rules here.
import type { ReportFilter } from '../reports/types.js';

const f = (field: string, op: ReportFilter['op'], value?: unknown): ReportFilter => ({ field, op, ...(value === undefined ? {} : { value }) }) as ReportFilter;

/** A rule as a condition in SQL on `alias`. A field of the claim (`claim_id.status`) is read from `c`. */
export function whereOf(rule: ReportFilter[], alias: string): string {
  const text = (v: unknown) => (typeof v === 'number' || typeof v === 'boolean' ? String(v) : `'${String(v).replace(/'/g, "''")}'`);
  return `(${rule.map((r) => {
    const col = r.field.startsWith('claim_id.') ? `c.${r.field.slice(9)}` : `${alias}.${r.field}`; const list = () => (r.value as unknown[]).map(text).join(', ');
    switch (r.op) {
      case 'eq': return `${col} = ${text(r.value)}`;
      case 'ne': return `${col} is distinct from ${text(r.value)}`;
      case 'gt': return `${col} > ${text(r.value)}`;
      case 'in': return `${col} in (${list()})`;
      case 'not_in': return `(${col} is null or ${col} not in (${list()}))`;
      case 'is_empty': return `${col} is null`;
      case 'is_not_empty': return `${col} is not null`;
      default: throw new Error(`A billing rule cannot use "${r.op}".`);
    }
  }).join(' and ')})`;
}

/** Claims the payer has. A draft, one approved and not sent, and a rejected one are work for the biller, not money a payer has to pay. */
export const SENT = ['submitted', 'accepted', 'adjudicated'];
/** Charges a payer still has to pay. Counted on the charge and not on the claim: after the first payer decided, the same balance stands on its claim and on the claim to the next payer. */
export const OPEN_WITH_PAYER: ReportFilter[] = [f('balance', 'gt', 0), f('status', 'in', ['on_claim', 'denied', 'paid']), f('self_pay', 'ne', true), f('claim_id.submitted_at', 'is_not_empty'), f('claim_id.status', 'in', SENT)];
/** Lines of a remittance on which the payer decided: posted, not a takeback, not undone, and not a line that is only reported for the record. */
export const ANSWERED: ReportFilter[] = [f('posted', 'eq', true), f('is_reversal', 'ne', true), f('reversed', 'ne', true), f('result', 'ne', 'zero_pay_encounter')];
/** Claims sent for the first time to the first payer: not a correction, a void or a claim to the next payer. */
export const FIRST_SENT: ReportFilter[] = [f('submitted_at', 'is_not_empty'), f('frequency', 'not_in', ['7', '8']), f('primary_claim_id', 'is_empty')];
/** Of those, the ones that came to an answer. A corrected claim is one of them: it was not right the first time. A voided or waiting claim has no say. */
export const FIRST_ANSWERED: ReportFilter[] = [f('status', 'in', ['adjudicated', 'closed', 'rejected', 'superseded']), ...FIRST_SENT];
/** Follow-up that shows a claim was turned back or denied. */
export const TROUBLE: ReportFilter[] = [f('type', 'in', ['denial', 'rejection'])];
/** Decided, and still the claim as it was first sent. Together with no TROUBLE this is right the first time. */
export const DECIDED: ReportFilter[] = [f('status', 'in', ['adjudicated', 'closed'])];
/** Claims on which money came. A denial has a remittance too, but no payment. */
export const PAID_CLAIMS: ReportFilter[] = [f('paid_on', 'is_not_empty'), f('submitted_at', 'is_not_empty'), f('total_paid', 'gt', 0)];

/** Where the ranges of an aging end, in days: 0 to 30, 31 to 60, 61 to 90, 91 to 120, over 120. An agency sets its own in Report settings. */
export const AGING_DAYS = [30, 60, 90, 120];
export const agingDays = (value: unknown): number[] => { const v = Array.isArray(value) ? value.map(Number) : []; return v.length >= 1 && v.length <= 8 && v.every((x, i) => Number.isInteger(x) && x > (v[i - 1] ?? 0) && x <= 3650) ? v : AGING_DAYS; };
export const agingRanges = (days: number[]) => [...days.map((to, i) => ({ label: `${i ? days[i - 1]! + 1 : 0}–${to} days`, ...(i ? { from: days[i - 1]! + 1 } : {}), to: to + 1 })), { label: `Over ${days.at(-1)} days`, from: days.at(-1)! + 1 }];
