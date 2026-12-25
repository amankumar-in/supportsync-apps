// Who a report is made for, and with whose eyes it is run.
//   internal   Each reader sees the records their role shows them, and numbers of just those.
//   totals     Agency totals for readers who may not open the records behind them (leadership, community relations). They get the whole agency's numbers with
//              small ones not shown; a reader who sees all of the records anyway gets the full report.
//   outside    Totals for somebody outside the agency. Small numbers are never shown and a second person approves each copy that leaves.
// Precedent: "run as" of the leading report builders, with the state's de-identification rule (suppress.ts) in place of the runner's full view.
import type { Ctx } from '../../lib/context.js';
import { badRequest } from '../../lib/errors.js';
import type { ResolvedObject } from '../../platform/engine.js';
import { formulaRefs, parseFormula } from './formula.js';
import type { ReportDefinition, ReportFilter } from './types.js';
import { mayRead } from './sources.js';

export const AUDIENCES = ['internal', 'totals', 'outside'] as const;
export type Audience = (typeof AUDIENCES)[number];

const formulaFields = (formula: string | undefined): string[] => (formula ? [...formulaRefs(parseFormula(formula))] : []);

/** The record types a report reads: its own, the ones it follows links to and its related records. */
export function objectsRead(def: ReportDefinition, objects: Map<string, ResolvedObject>): Set<string> {
  const out = new Set<string>([def.object]);
  const follow = (start: string, ref: string | undefined) => {
    let object = objects.get(start); const parts = (ref ?? '').split('.');
    for (const key of parts.slice(0, -1)) { const next = object?.fieldMap.get(key)?.ref; if (!next) return; out.add(next); object = objects.get(next); }
    // A group or a column that is a linked record shows that record's name.
    const last = object?.fieldMap.get(parts.at(-1)!)?.ref; if (last) out.add(last);
  };
  const filters = (list: ReportFilter[] | undefined, start = def.object) => (list ?? []).forEach((f) => follow(start, f.field));
  [...(def.columns ?? []), ...(def.rows ?? []), ...(def.cols ?? [])].forEach((x) => follow(def.object, x.field));
  filters(def.filters);
  for (const m of def.measures ?? []) { follow(def.object, m.field); filters(m.filters); }
  for (const c of def.calcs ?? []) formulaFields(c.formula).forEach((ref) => follow(def.object, ref));
  for (const b of def.buckets ?? []) follow(def.object, b.source);
  for (const b of def.blocks ?? []) { out.add(b.object); follow(b.object, b.row.field); filters(b.filters, b.object); }
  for (const p of def.prompts ?? []) follow(def.object, p.field);
  for (const r of def.related ?? []) { out.add(r.object); follow(r.object, r.field); filters(r.filters, r.object); }
  return out;
}

/** Whether this person may open every record behind the report. */
export function seesAll(ctx: Ctx, def: ReportDefinition, objects: Map<string, ResolvedObject>): boolean {
  return ctx.role.record_access === 'all' && [...objectsRead(def, objects)].every((key) => mayRead(ctx, key));
}

/** What a report cannot hold when its readers may not see the records. The rest (names, days of birth) is refused where the groups are built. */
export function totalsProblem(def: ReportDefinition, objects: Map<string, ResolvedObject>): string | null {
  const mine = (list: ReportFilter[] | undefined) => (list ?? []).some((f) => [f.value].flat().includes('me'));
  if (mine(def.filters) || (def.measures ?? []).some((m) => mine(m.filters)) || (def.related ?? []).some((r) => mine(r.filters))) return 'A report of agency totals cannot be limited to “me”.';
  if (def.blocks?.length) return 'A report with several kinds of records side by side is only for people who may open the records.';
  if (!(def.rows ?? []).length && !(def.cols ?? []).length) return 'Group the report first, so that it shows totals and not individual records.';
  const closed = [...objectsRead(def, objects)].map((key) => objects.get(key)?.base).find((o) => o?.ownAccessRule);
  return closed ? `${closed.plural} are visible only to people named on them, so agency total reports can’t include them.` : null;
}
export function assertTotals(def: ReportDefinition, objects: Map<string, ResolvedObject>): void { const problem = totalsProblem(def, objects); if (problem) throw badRequest(problem); }

/**
 * Reads the whole agency as nobody in particular, so that a report has the same numbers whoever opens it. Records marked as restricted and private rosters stay
 * out. Only ever used with small numbers left out and without the records themselves.
 */
export const totalsCtx = (ctx: Ctx): Ctx => ({
  ...ctx, user: { id: '', name: 'Agency totals', email: '' }, membership: { ...ctx.membership, id: '', team_id: null }, role: { ...ctx.role, record_access: 'all' }, permissions: new Set(),
  // Appointments on colleagues' calendars count only for a reader whose own role sees those calendars; private entries stay out as for everybody.
  can: (permission) => (permission.endsWith('.view') || (permission === 'scheduling.view_others' && ctx.can(permission))) && !ctx.withheld?.has(permission),
});

/**
 * Ready-made reports that leadership follows without opening a record (R-3002): appointments and visits, leads and money. A reader who cannot open the
 * records behind one gets the agency's totals, as with an audience of totals. Whoever opens some of the records keeps their own view of it.
 */
const LEADERSHIP_OBJECTS = new Set(['calendar_event', 'lead', 'service_line', 'claim', 'claim_submission', 'billing_transaction', 'remittance', 'remittance_line', 'work_item', 'bank_deposit', 'payer_balance', 'payer_appeal', 'overpayment_case']);
/** Of those, the ones that list single members, claims, days or free text: nobody reads them as totals (the run refuses the same, group by group). */
const SINGLE_RECORDS = new Set(['appeals', 'ar_detail', 'ar_detail_all', 'ar_detail_members', 'ar_detail_unpaid', 'ar_summary_with_credits', 'balances_by_member', 'balances_denied', 'balances_unpaid', 'billable_units_per_staff_week', 'booked_hours', 'daily_charges',
  'daily_charges_entered', 'daily_payments', 'daily_reconciliation', 'denials_by_code', 'deposit_slip_both', 'deposit_slip_payers', 'diagnosis_utilization', 'drug_code_use', 'member_financial_summary', 'member_visits', 'payer_credits', 'payer_payments_received',
  'reconciliation_by_site', 'rejections_by_attempt']);
/** Leadership: a role that reaches the whole agency, opens no member and approves the agency's reports (the Executive Director, and a role an agency made like it). */
const leads = (ctx: Ctx): boolean => ctx.role.record_access === 'all' && !ctx.can('member.view') && ctx.can('reports.approve');
export const forLeadership = (ctx: Ctx, report: { library_key?: string | null; audience: string; kind?: string }, object: string | null | undefined): boolean =>
  leads(ctx) && Boolean(report.library_key) && !SINGLE_RECORDS.has(report.library_key!) && report.audience === 'internal' && report.kind !== 'pack' && LEADERSHIP_OBJECTS.has(object ?? '');

/** Whether this person opens none of the records behind a report: a record type is closed to the role, or the records are about members and the role opens no member. */
export function opensNone(ctx: Ctx, def: ReportDefinition, objects: Map<string, ResolvedObject>): boolean {
  const read = [...objectsRead(def, objects)];
  // A lead about a person who asks for care is closed to a role that opens no members (objects/crm.ts).
  return read.some((key) => !mayRead(ctx, key)) || (!ctx.can('member.view') && read.some((key) => key === 'lead' || objects.get(key)?.fieldMap.has('member_id')));
}

/** A report that names single members in its groups is never read as totals. */
export const namesMembers = (def: ReportDefinition): boolean => [...(def.rows ?? []), ...(def.cols ?? [])].some((g) => g.field === 'member_id' || g.field.endsWith('.member_id'));
