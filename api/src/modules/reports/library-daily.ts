// Ready-made reports of the front desk, the biller and the plan liaison: what is due to a plan, the money of the day, open balances one claim at a time, and lists of members to work from.
// Money is counted on charges, never on claims (figure-rules.ts). Precedents: day sheet, deposit slip and A/R detail of the leading practice systems; Epic's reporting workbench for the member list.
import { ATTEMPT_COUNTS, REACHED_OUTCOMES, chart, cols, count, dueCalc, f, g, OPEN_WITH_PAYER, rate, report, SENT, aging, type LibraryReport } from './library-parts.js';
import type { CalcSpec, GroupSpec, MeasureSpec, PromptSpec, ReportDefinition, ReportFilter } from './types.js';

const NO_DATE = { date: 'none' as const };
const measure = (id: string, fn: MeasureSpec['fn'], field: string, label: string, more: Partial<MeasureSpec> = {}): MeasureSpec => ({ id, fn, field, label, ...more });
const money = (id: string, field: string, label: string, filters?: ReportFilter[]) => measure(id, 'sum', field, label, { format: 'currency', ...(filters ? { filters } : {}) });
const members = measure('members', 'count_distinct', 'member_id', 'Members');
type Part = Partial<ReportDefinition> & { object: string };

const LIVE = f('voided_at', 'is_empty');
const POSTED = f('status', 'eq', 'posted');
const PAYER_MONEY = ['payment', 'recoupment'];
const VISIT = [f('kind', 'eq', 'appointment'), f('member_id', 'is_not_empty')];

const charges = (row: 'service_date' | 'created_at', filters: ReportFilter[] = []): Part => ({
  object: 'service_line', filters: [LIVE, f(row, 'relative', 'last_30_days'), ...filters], rows: [g(row, 'day')], measures: [count('Charges'), measure('units', 'sum', 'units', 'Units'), money('charge', 'charge', 'Charge amount'), count('No rate', [f('charge', 'is_empty')], 'no_rate')], chart: chart('column', 'count'),
  columns: cols('number', 'created_at', 'service_date', 'member_id', 'rendering_user_id', 'site_id', 'payer_id', 'service_code', 'modifier_1', 'units', 'charge', 'status', 'created_by'), detailSort: [{ field: row, dir: 'desc' }], showDetails: true, dashboardFields: { date: row, careManager: 'rendering_user_id' },
});
/** Charges beside what was posted from payers and taken from members, for the last 7 days. */
const reconciliation = (by: 'day' | 'site'): Part => ({
  object: 'service_line', filters: [LIVE, f('created_at', 'relative', 'last_7_days')], rows: [by === 'day' ? g('created_at', 'day', 'Day') : g('site_id')], measures: [count('Entered', undefined, 'charges'), money('charge', 'charge', 'Amount')], chart: chart('table'), dashboardFields: { date: 'created_at', careManager: 'rendering_user_id' },
  blocks: [
    { id: 'payer', label: 'Payer payments', object: 'billing_transaction', filters: [POSTED, f('type', 'in', PAYER_MONEY), f('posted_on', 'relative', 'last_7_days')], row: by === 'day' ? g('posted_on', 'day') : g('service_line_id.site_id'), measures: [count('Posted'), money('paid', 'amount', 'Amount')] },
    { id: 'member', label: 'Member payments', object: 'member_receipt', filters: [f('status', 'ne', 'voided'), f('received_on', 'relative', 'last_7_days')], row: by === 'day' ? g('received_on', 'day') : g('site_id'), measures: [count('Received'), money('taken', 'amount', 'Amount')] },
    { id: 'off', label: 'Adjusted and written off', object: 'billing_transaction', filters: [POSTED, f('type', 'in', ['adjustment', 'other_adjustment', 'write_off']), f('posted_on', 'relative', 'last_7_days')], row: by === 'day' ? g('posted_on', 'day') : g('service_line_id.site_id'), measures: [money('gone', 'amount', 'Amount')] },
  ],
});
const slipMembers: Part = {
  object: 'member_receipt', filters: [f('status', 'ne', 'voided'), f('received_on', 'relative', 'this_week')], rows: [g('received_on', 'day'), g('method')], measures: [count('Payments'), money('amount', 'amount', 'Amount')], chart: chart('table'),
  columns: cols('received_on', 'method', 'reference', 'number', 'member_id', 'payment_for', 'site_id', 'received_by', 'amount'), detailSort: [{ field: 'received_on', dir: 'asc' }, { field: 'method', dir: 'asc' }], showDetails: true, dashboardFields: { date: 'received_on', careManager: 'received_by' },
};
const slipPayers = (row: 'deposit_date' | 'received_on'): Part => ({
  object: 'remittance', filters: [f(row, 'relative', row === 'deposit_date' ? 'this_week' : 'last_30_days')], rows: [g(row, 'day'), g('payment_method')], measures: [count('Payments'), money('amount', 'total_paid', 'Paid'), money('posted', 'posted', 'Posted'), money('unposted', 'unposted', 'Not posted')], chart: chart('table'),
  columns: cols(row, 'payment_method', 'payment_reference', 'payer_id', 'number', 'status', 'payment_date', 'total_paid', 'posted', 'unposted'), detailSort: [{ field: row, dir: 'asc' }], showDetails: true, dashboardFields: { date: row },
});

/** What became of a service, one state for each charge. Where the claim stands says more than the charge once it is on a claim. */
const STATES: Array<[value: string, label: string]> = [['non_billable', 'Not billable'], ['encounter_only', 'For the record only'], ['held', 'On hold'], ['ready', 'Ready to bill'], ['draft', 'On a claim, not approved'], ['approved', 'Claim approved, not sent'], ['submitted', 'Claim sent'], ['accepted', 'Claim accepted'], ['rejected', 'Claim rejected'],
  ['denied', 'Denied'], ['part', 'Partly paid'], ['paid', 'Paid'], ['member_bill', 'Billed to the member'], ['written_off', 'Written off'], ['other', 'Closed without payment']];
const STATE: CalcSpec = { id: 'state', label: 'State', formula: 'IF([status] = "paid" AND [balance] > 0, "part", IF([status] <> "on_claim", [status], IF([claim_id.status] = "draft" OR [claim_id.status] = "approved" OR [claim_id.status] = "submitted" OR [claim_id.status] = "accepted" OR [claim_id.status] = "rejected", [claim_id.status], "other")))' };
const revenue: Part = {
  object: 'service_line', filters: [LIVE, f('service_date', 'relative', 'last_90_days')], calcs: [STATE], buckets: [{ id: 'state', label: 'Status', source: 'calc:state', other: 'Closed without payment', ranges: STATES.filter(([v]) => v !== 'other').map(([v, label]) => ({ label, values: [v] })) }],
  rows: [g('bucket:state')], cols: [g('service_date', 'month')], measures: [count('Services'), money('charge', 'charge', 'Charge amount'), money('balance', 'balance', 'Outstanding')], chart: chart('stacked_bar', 'count'),
  columns: cols('number', 'service_date', 'member_id', 'payer_id', 'service_code', 'charge', 'paid', 'balance', 'status', 'claim_id'), detailSort: [{ field: 'service_date', dir: 'desc' }], showDetails: true, dashboardFields: { date: 'service_date', careManager: 'rendering_user_id' },
};

const AGE = { calcs: [{ id: 'age', label: 'Days since service', formula: 'DATEDIFF(TODAY(), [service_date])', format: 'days' }] as CalcSpec[] };
const claimDetail = (filters: ReportFilter[]): Part => ({
  object: 'service_line', filters, ...AGE, rows: [g('payer_id'), g('claim_id')], measures: [count('Charges'), money('charge', 'charge', 'Billed'), money('paid', 'paid', 'Paid'), money('adjusted', 'adjusted', 'Adjusted'), money('balance', 'balance', 'Balance')], chart: chart('table'),
  columns: cols('claim_id', 'number', 'member_id', 'service_date', 'calc:age', 'service_code', 'charge', 'paid', 'adjusted', 'balance', 'claim_id.status', 'claim_id.submitted_at'), detailSort: [{ field: 'service_date', dir: 'asc' }], showDetails: true, dashboardFields: { date: 'service_date', careManager: 'rendering_user_id' },
});
const SENT_CHARGES = [LIVE, f('claim_id.submitted_at', 'is_not_empty'), f('claim_id.status', 'in', [...SENT, 'closed'])];
const NOT_PAID = [...OPEN_WITH_PAYER, f('paid', 'lte', 0)];
const DENIED_OPEN = [...OPEN_WITH_PAYER, f('status', 'eq', 'denied')];
const balances = (filters: ReportFilter[]): Part => ({ ...aging(g('member_id')), filters, sort: { by: 'balance', dir: 'desc' }, chart: chart('table') });
const WITH_MEMBER = [LIVE, f('balance', 'gt', 0), f('status', 'eq', 'member_bill')];

const follow = (row: string, filters: ReportFilter[] = []): Part => ({
  object: 'work_item', filters: [f('status', 'in', ['open', 'working']), ...filters], calcs: [{ id: 'age', label: 'Days open', formula: 'DATEDIFF(TODAY(), [received_on])', format: 'days' }],
  buckets: [{ id: 'aging', label: 'Days open', source: 'calc:age', other: 'Not known', ranges: [{ label: '0–30 days', to: 31 }, { label: '31–60 days', from: 31, to: 61 }, { label: '61–90 days', from: 61, to: 91 }, { label: 'Over 90 days', from: 91 }] }],
  rows: [g(row)], cols: [g('bucket:aging')], measures: [count('Items'), money('amount', 'amount', 'Amount at risk')], sort: { by: 'amount', dir: 'desc' }, chart: chart('stacked_bar', 'amount'),
  columns: cols('number', 'type', 'claim_id', 'member_id', 'payer_id', 'service_line_id.rendering_user_id', 'claim_id.tags', 'root_cause', 'amount', 'received_on', 'calc:age', 'deadline', 'assignee_id'), detailSort: [{ field: 'deadline', dir: 'asc' }], showDetails: true, dashboardFields: { ...NO_DATE, careManager: 'assignee_id' },
});
const denials = (rows: GroupSpec[]): Part => ({
  object: 'work_item', filters: [f('type', 'eq', 'denial')], rows, measures: [count('Denials'), money('amount', 'amount', 'Amount at risk'), money('recovered', 'recovered', 'Recovered')], sort: { by: 'amount', dir: 'desc' }, chart: chart('bar', 'amount'),
  columns: cols('number', 'received_on', 'claim_id', 'member_id', 'payer_id', 'payer_reason_codes', 'payer_reason_text', 'root_cause', 'amount', 'status'), detailSort: [{ field: 'received_on', dir: 'desc' }], showDetails: true, dashboardFields: { date: 'received_on' },
});
const use = (rows: string[]): Part => ({
  object: 'service_line', filters: [LIVE, f('status', 'not_in', ['non_billable']), f('service_date', 'relative', 'last_90_days')], rows: rows.map((r) => g(r)), measures: [count('Charges'), members, measure('units', 'sum', 'units', 'Units'), money('charge', 'charge', 'Charge amount'), money('paid', 'paid', 'Paid')], sort: { by: 'count', dir: 'desc' },
  chart: chart('bar', 'count'), dashboardFields: { date: 'service_date', careManager: 'rendering_user_id' },
});

const FORM_COLUMNS = cols('member_id', 'form', 'due_on', 'program_id', 'payer_id', 'care_manager_id', 'form_status', 'plan_form_id');
export const DAILY_REPORTS: LibraryReport[] = [
  // ----- What a plan is still waiting for -----
  report('plan_forms_due', 'Plan forms due and overdue', 'Care management', 'Assessments, care plans and discontinuation forms not sent to the health plan yet, by due date.', {
    object: 'plan_form_due', filters: [f('sent_on', 'is_empty')], calcs: [dueCalc('due_on')], rows: [g('form')], cols: [g('calc:due_status')], measures: [count('Forms')], chart: chart('stacked_bar'), columns: FORM_COLUMNS, detailSort: [{ field: 'due_on', dir: 'asc' }], showDetails: true, dashboardFields: { ...NO_DATE, careManager: 'care_manager_id' },
    prompts: [{ field: 'payer_id' }, { field: 'program_id' }, { field: 'care_manager_id' }, { field: 'form_status' }],
  }),
  report('plan_forms_rejected_why', 'Plan form rejections by reason', 'Care management', 'Forms that a health plan rejected, by kind of reason and form.', {
    object: 'plan_form', filters: [f('answer', 'eq', 'rejected')], rows: [g('rejection_reason')], cols: [g('form_kind')], measures: [count('Rejected')], sort: { by: 'count', dir: 'desc' }, chart: chart('stacked_bar', 'count'), columns: cols('number', 'form_title', 'member_id', 'payer_id', 'answered_on', 'rejection_reason', 'answer_note'), detailSort: [{ field: 'answered_on', dir: 'desc' }], showDetails: true, dashboardFields: { date: 'answered_on' },
  }),
  report('care_plan_reviews_on_time', 'Care plans reviewed on time', 'Care management', 'New versions of care plans by whether they were approved by the review date of the version before.', {
    object: 'care_plan', filters: [f('approved_at', 'is_not_empty'), f('prior_version_id.review_due', 'is_not_empty'), f('approved_at', 'relative', 'last_12_months')], calcs: [{ id: 'on_time', label: 'Reviewed', format: 'text', formula: 'IF(DATEDIFF([approved_at], [prior_version_id.review_due]) <= 0, "On time", "Late")' }],
    rows: [g('episode_id.program_id')], measures: [count('Reviews', undefined, 'all'), count('On time', [f('calc:on_time', 'eq', 'On time')], 'ok'), rate('rate', 'On time, share', 'ok', 'all')], chart: chart('bar', 'rate'),
    columns: cols('number', 'member_id', 'author_id', 'prior_version_id.review_due', 'approved_at', 'calc:on_time'), detailSort: [{ field: 'approved_at', dir: 'desc' }], showDetails: true, dashboardFields: { date: 'approved_at', careManager: 'author_id', program: 'episode_id.program_id' },
  }),
  report('outreach_by_care_manager', 'Outreach by care manager', 'Referrals and outreach', 'Members assigned for outreach, how many were tried, reached and enrolled, by care manager.', {
    object: 'episode', filters: [f('outreach_started_on', 'relative', 'last_90_days')],
    related: [{ id: 'tries', label: 'Attempts', object: 'outreach_attempt', via: 'episode_id', fn: 'count', filters: ATTEMPT_COUNTS }, { id: 'hits', label: 'Times reached', object: 'outreach_attempt', via: 'episode_id', fn: 'count', filters: [...ATTEMPT_COUNTS, f('outcome', 'in', REACHED_OUTCOMES)] }, { id: 'minutes', label: 'Minutes', object: 'outreach_attempt', via: 'episode_id', fn: 'sum', field: 'duration_minutes', filters: ATTEMPT_COUNTS }],
    rows: [g('care_manager_id')], measures: [measure('members', 'count_distinct', 'member_id', 'Members'), measure('tried', 'count_distinct', 'member_id', 'Tried', { filters: [f('rel:tries', 'gt', 0)] }), measure('reached', 'count_distinct', 'member_id', 'Reached', { filters: [f('rel:hits', 'gt', 0)] }), measure('enrolled', 'count_distinct', 'member_id', 'Enrolled', { filters: [f('enrolled_on', 'is_not_empty')] }), measure('tries', 'sum', 'rel:tries', 'Attempts'), measure('minutes', 'sum', 'rel:minutes', 'Minutes')],
    chart: chart('bar', 'members'), columns: cols('number', 'member_id', 'care_manager_id', 'outreach_started_on', 'rel:tries', 'rel:hits', 'rel:minutes', 'enrolled_on'), detailSort: [{ field: 'outreach_started_on', dir: 'asc' }], showDetails: true, dashboardFields: { date: 'outreach_started_on' },
  }),
  report('training_before_contact', 'Trainings before the first member contact', 'Staff', 'Required trainings by whether they were completed before the person’s first signed contact with a member.', {
    object: 'training_assignment', filters: [f('status', 'ne', 'no_longer_required')], calcs: [{ id: 'when', label: 'Completed', format: 'text', formula: 'IF(ISBLANK([first_member_contact]), IF(ISBLANK([completion_id.completed_on]), "Not completed, no contact yet", "Before the first contact"), IF(ISBLANK([completion_id.completed_on]), "Not completed", IF([completion_id.completed_on] <= [first_member_contact], "Before the first contact", "After the first contact")))' }],
    rows: [g('course_title')], cols: [g('calc:when')], measures: [count('Trainings')], chart: chart('stacked_bar'), columns: cols('user_id', 'course_title', 'completion_id.completed_on', 'first_member_contact', 'calc:when'), detailSort: [{ field: 'user_id', dir: 'asc' }], showDetails: true, dashboardFields: { date: 'assigned_on', careManager: 'user_id' },
  }),
  report('plan_forms_on_time', 'Plan forms sent on time', 'Care management', 'Assessments, care plans and discontinuations sent to a health plan, and the share sent by their due date.', {
    object: 'plan_form_due', filters: [f('sent_on', 'is_not_empty')], calcs: [{ id: 'on_time', label: 'On time', formula: 'IF([sent_on] <= [due_on], 1, 0)' }], rows: [g('form')], measures: [count('Sent', undefined, 'sent'), measure('on_time', 'sum', 'calc:on_time', 'On time'), rate('share', 'On time, share', 'on_time', 'sent')], chart: chart('bar', 'share'),
    columns: cols('member_id', 'form', 'due_on', 'sent_on', 'care_manager_id', 'plan_form_id'), detailSort: [{ field: 'sent_on', dir: 'desc' }], showDetails: true, dashboardFields: { date: 'sent_on', careManager: 'care_manager_id' },
  }),
  report('cases_by_workflow_phase', 'Cases by workflow phase', 'Care management', 'Open episodes by the phase and step of your agency’s own workflow.', {
    object: 'episode', filters: [f('stage', 'in', ['referral', 'outreach', 'enrolled', 'closing']), f('workflow_phase', 'is_not_empty')], rows: [g('workflow_phase'), g('workflow_step')], measures: [count('Episodes')], chart: chart('funnel', 'count'),
    columns: cols('number', 'member_id', 'program_id', 'care_manager_id', 'workflow_phase', 'workflow_step', 'stage'), showDetails: true, dashboardFields: { ...NO_DATE, careManager: 'care_manager_id' }, prompts: [{ field: 'program_id' }, { field: 'care_manager_id' }, { field: 'workflow_phase' }],
  }),
  // ----- The day at the desk and in billing -----
  report('daily_reconciliation', 'Daily reconciliation', 'Billing', 'Charges entered, payments posted and member payments taken in the last 7 days, side by side.', reconciliation('day')),
  report('reconciliation_by_site', 'Daily reconciliation by site', 'Billing', 'Charges entered, payments posted and member payments taken in the last 7 days, for each site.', reconciliation('site')),
  report('daily_charges', 'Daily charges', 'Billing', 'Charges by date of service, with units, amount and those without a rate.', charges('service_date')),
  report('daily_charges_entered', 'Daily charges by date entered', 'Billing', 'Charges by the day they were entered, with units, amount and those without a rate.', charges('created_at')),
  report('deposit_slip_members', 'Deposit slip, member payments', 'Billing', 'Member payments of the week by day and method, with check numbers, for the bank.', slipMembers),
  report('deposit_slip_payers', 'Deposit slip, payer payments', 'Billing', 'Payer payments of the week by deposit date and method, with check and EFT numbers, for the bank.', slipPayers('deposit_date')),
  report('deposit_slip_both', 'Deposit slip, all payments', 'Billing', 'Payer and member payments of the week, side by side for each day.', {
    object: 'remittance', filters: [f('deposit_date', 'relative', 'this_week')], rows: [g('deposit_date', 'day', 'Day')], measures: [count('Payments'), money('paid', 'total_paid', 'Amount')], chart: chart('table'), dashboardFields: { date: 'deposit_date' },
    blocks: [{ id: 'member', label: 'Member payments', object: 'member_receipt', filters: [f('status', 'ne', 'voided'), f('received_on', 'relative', 'this_week')], row: g('received_on', 'day'), measures: [count('Payments'), money('taken', 'amount', 'Amount')] }],
  }),
  report('payer_payments_received', 'Payer payments received', 'Billing', 'Payer payments by the day received and method, with check or EFT number, status and what is not posted yet.', slipPayers('received_on')),
  report('copays_collected', 'Copays due and collected', 'Billing', 'Copays due for visits and what was taken for them, by the person who collected.', {
    object: 'copay', filters: [f('service_date', 'relative', 'last_30_days')], rows: [g('collected_by')], measures: [count('Copays'), measure('due', 'sum', 'due', 'Due', { format: 'currency' }), measure('collected', 'sum', 'collected', 'Collected', { format: 'currency' }), measure('missing', 'sum', 'missing', 'Not collected', { format: 'currency' }), rate('share', 'Collected, share', 'collected', 'due')],
    chart: chart('bar', 'collected'), columns: cols('member_id', 'service_date', 'due', 'collected', 'missing', 'collected_on', 'collected_by', 'method', 'site_id'), detailSort: [{ field: 'service_date', dir: 'desc' }], showDetails: true, dashboardFields: { date: 'service_date', careManager: 'collected_by' }, highlights: [{ target: 'missing', op: 'gt', value: 0, color: 'gold' }],
    prompts: [{ field: 'collected_by' }, { field: 'site_id' }, { field: 'method' }, { field: 'member_id' }],
  }),
  report('revenue_by_status', 'Revenue by status', 'Billing', 'Services by billing status, from held and ready to bill to paid, denied and written off.', revenue),
  // ----- Open balances -----
  report('ar_detail', 'Accounts receivable detail', 'Billing', 'Claims with an open balance, one by one, by payer.', claimDetail(OPEN_WITH_PAYER)),
  report('ar_detail_all', 'Accounts receivable detail, zero balances included', 'Billing', 'Every claim that was sent, also those with nothing left to pay.', claimDetail(SENT_CHARGES)),
  report('ar_detail_unpaid', 'Claims without a payer payment', 'Billing', 'Claims sent on which the payer has paid nothing yet.', claimDetail(NOT_PAID)),
  report('ar_detail_members', 'Balances billed to members', 'Billing', 'Charges with a balance that is billed to the member.', { ...claimDetail(WITH_MEMBER), rows: [g('member_id')] }),
  report('balances_by_member', 'Outstanding balances by member', 'Billing', 'What payers still have to pay for each member, by age.', balances(OPEN_WITH_PAYER)),
  report('balances_denied', 'Denied balances by member', 'Billing', 'Denied charges that are still open for each member, by age.', balances(DENIED_OPEN)),
  report('balances_unpaid', 'Balances by member without a payer payment', 'Billing', 'Open balances for each member on which the payer has paid nothing yet, by age.', balances(NOT_PAID)),
  report('follow_up_aging', 'Claim follow-up', 'Billing', 'Claims that need action, by days open and payer.', follow('payer_id')),
  report('follow_up_by_provider', 'Claim follow-up by provider', 'Billing', 'Claims that need action, by days open and rendering provider.', follow('service_line_id.rendering_user_id')),
  report('follow_up_denials', 'Claim follow-up, denials only', 'Billing', 'Denied claims that need action, by days open and payer.', follow('payer_id', [f('type', 'eq', 'denial')])),
  report('denials_by_code', 'Denials by payer code', 'Billing', 'Denials by the payer’s reason code, with what each code means, largest amount first.', denials([g('payer_reason_codes', undefined, 'Code'), g('payer_reason_text', undefined, 'Meaning')])),
  report('denials_by_payer', 'Denials by payer', 'Billing', 'Denials by payer and cause, largest amount first.', denials([g('payer_id'), g('root_cause')])),
  report('rejections_by_attempt', 'Rejections by attempt', 'Billing', 'Claims turned back before processing, by cause and by whether it was the first, second or a later try.', {
    object: 'work_item', filters: [f('type', 'eq', 'rejection')], rows: [g('root_cause')], cols: [g('attempt')], measures: [count('Rejections'), money('amount', 'amount', 'Amount held up')], sort: { by: 'count', dir: 'desc' }, chart: chart('stacked_bar', 'count'),
    columns: cols('number', 'received_on', 'claim_id', 'payer_id', 'root_cause', 'attempt', 'amount', 'status'), detailSort: [{ field: 'received_on', dir: 'desc' }], showDetails: true, dashboardFields: { date: 'received_on' },
  }),
  // ----- What was given -----
  report('procedure_by_modifier', 'Procedure utilization by code and modifier', 'Billing', 'Charges, members, units and money by service code and first modifier.', use(['service_code', 'modifier_1'])),
  report('procedure_by_staff', 'Procedure utilization by staff member', 'Billing', 'Charges, members, units and money by rendering provider and service code.', use(['rendering_user_id', 'service_code'])),
  report('procedure_by_site', 'Procedure utilization by site', 'Billing', 'Charges, members, units and money by site and service code.', use(['site_id', 'service_code'])),
  report('procedure_by_payer', 'Procedure utilization by payer', 'Billing', 'Charges, members, units and money by payer and service code.', use(['payer_id', 'service_code'])),
  report('diagnosis_by_position', 'Diagnoses on charges by position', 'Billing', 'How often each diagnosis stands first, second, third or fourth on a charge.', {
    object: 'charge_diagnosis', filters: [f('status', 'not_in', ['non_billable']), f('service_date', 'relative', 'last_90_days')], rows: [g('category'), g('code')], cols: [g('position')], measures: [count('Charges'), members], sort: { by: 'count', dir: 'desc' }, chart: chart('table'), dashboardFields: { date: 'service_date', careManager: 'rendering_user_id' },
    prompts: [{ field: 'code', op: 'starts_with' }, { field: 'position' }, { field: 'service_code', op: 'starts_with' }, { field: 'payer_id' }, { field: 'site_id' }, { field: 'rendering_user_id' }],
  }),
  // ----- Members -----
  report('member_list', 'Member list', 'Members', 'Members with their current coverage and episode.', {
    object: 'member', filters: [f('status', 'eq', 'active')], rows: [], measures: [count('Members')], chart: chart('table'),
    columns: cols('number', 'last_name', 'first_name', 'date_of_birth', 'phone', 'county', 'spoken_language', 'current_coverage.payer_id', 'current_coverage.member_number_text', 'current_coverage.end_date', 'current_episode.program_id', 'current_episode.stage', 'current_episode.care_manager_id', 'current_episode.enrolled_on'),
    detailSort: [{ field: 'last_name', dir: 'asc' }, { field: 'first_name', dir: 'asc' }], showDetails: true, dashboardFields: { ...NO_DATE, payer: 'current_coverage.payer_id', program: 'current_episode.program_id', careManager: 'current_episode.care_manager_id' },
    prompts: [{ field: 'current_coverage.payer_id', label: 'Payer' }, { field: 'current_episode.program_id', label: 'Program' }, { field: 'current_episode.stage', label: 'Stage' }, { field: 'current_episode.care_manager_id', label: 'Care manager' }, { field: 'county' }, { field: 'spoken_language' }],
  }),
  report('member_visits', 'Member visits', 'Members', 'Visits that took place in the last 30 days, with the first and last one of each member.', {
    object: 'calendar_event', filters: [...VISIT, f('status', 'eq', 'completed'), f('start_at', 'relative', 'last_30_days')], rows: [g('member_id')], measures: [count('Visits'), measure('first', 'min', 'start_at', 'First', { format: 'date' }), measure('last', 'max', 'start_at', 'Last', { format: 'date' })], sort: { by: 'count', dir: 'desc' }, chart: chart('table'),
    columns: cols('member_id', 'start_at', 'appointment_type_id', 'staff_id', 'site_id', 'location_type'), detailSort: [{ field: 'start_at', dir: 'desc' }], showDetails: true, dashboardFields: { date: 'start_at', careManager: 'staff_id' }, prompts: [{ field: 'staff_id' }, { field: 'site_id' }, { field: 'appointment_type_id' }, { field: 'location_type' }],
  }),
  report('services_left', 'Authorized services not given yet', 'Members', 'Authorizations in effect with units left, by service and the day they end.', {
    object: 'authorization', filters: [f('in_effect', 'eq', true), f('units_left', 'gt', 0)], rows: [g('service_code')], measures: [count('Authorizations'), members, measure('left', 'sum', 'units_left', 'Units left')], sort: { by: 'left', dir: 'desc' }, chart: chart('bar', 'left'),
    columns: cols('member_id', 'service_code', 'payer_id', 'program_id', 'start_date', 'end_date', 'units_authorized', 'units_used', 'units_left'), detailSort: [{ field: 'end_date', dir: 'asc' }], showDetails: true, dashboardFields: NO_DATE,
  }),
  report('vital_signs', 'Vital signs', 'Clinical', 'Vital signs taken in the last 30 days, by member.', {
    object: 'vital_sign', filters: [f('taken_at', 'relative', 'last_30_days')], rows: [g('member_id')], measures: [count('Readings'), measure('last', 'max', 'taken_at', 'Last taken', { format: 'date' })], sort: { by: 'last', dir: 'desc' }, chart: chart('table'),
    columns: cols('member_id', 'taken_at', 'systolic', 'diastolic', 'pulse', 'temperature_f', 'oxygen_saturation', 'weight_lb', 'bmi', 'glucose', 'taken_by'), detailSort: [{ field: 'taken_at', dir: 'desc' }], showDetails: true, dashboardFields: { date: 'taken_at', careManager: 'taken_by' },
  }),
  // ----- Language and help -----
  report('language_access', 'Language access', 'Members', 'Active members by written language, and how many have consent forms with approved wording in that language.', {
    object: 'member', filters: [f('status', 'eq', 'active')], rows: [g('written_language')], measures: [count('Members', undefined, 'all'), count('With approved wording', [f('wording_ready', 'eq', true)], 'ready'), rate('share', 'With approved wording, share', 'ready', 'all'), count('Interpreter needed', [f('interpreter_needed', 'eq', true)], 'interpreter')],
    sort: { by: 'all', dir: 'desc' }, chart: chart('bar', 'all'), dashboardFields: NO_DATE,
  }),
  report('signed_with_help', 'Signatures with staff help', 'Members', 'Completed signature requests to members, and the share signed with a staff member present or by voice.', {
    object: 'signature_request', filters: [f('completed_at', 'is_not_empty'), f('member_id', 'is_not_empty')], rows: [g('completed_at', 'month')], measures: [count('Signed', undefined, 'all'), count('With staff help', [f('with_help', 'eq', true)], 'helped'), rate('share', 'With staff help, share', 'helped', 'all')], chart: chart('line', 'share'), dashboardFields: { date: 'completed_at' },
  }),
];

/** Billing reports ask the same questions, each by the fields of the records it reads. The first four stand on the page, the rest behind “More filters”.
 *  Records side by side have none: an answer would narrow only the first of them. */
const p = (field: string, label?: string): PromptSpec => ({ field, ...(label ? { label } : {}) });
const LINE = [p('payer_id'), p('site_id'), p('rendering_user_id', 'Rendering provider'), p('payer_id.category', 'Financial class'), p('program_id'), p('service_code'), p('supervising_user_id', 'Supervising provider'), p('referring_provider_id', 'Referring provider'), p('claim_id.billing_provider_id', 'Billing provider'), p('contract_id'),
  p('claim_id.tags', 'Claim tags'), p('charge_source'), p('self_pay', 'Self-pay'), p('created_by', 'Entered by')];
const BILLING_PROMPTS: Record<string, PromptSpec[]> = {
  service_line: LINE,
  claim: [p('payer_id'), p('payer_id.category', 'Financial class'), p('billing_provider_id'), p('tags', 'Claim tags'), p('form'), p('status'), p('send_by'), p('submitted_by')],
  billing_transaction: [p('payer_id'), p('type'), p('remittance_id.payment_method', 'Payment method'), p('service_line_id.site_id', 'Site'), p('remittance_id.payment_reference', 'Check or EFT number'), p('service_line_id.rendering_user_id', 'Rendering provider'), p('payer_id.category', 'Financial class'), p('claim_id.billing_provider_id', 'Billing provider'), p('claim_id.tags', 'Claim tags'), p('reason_code'), p('created_by', 'Posted by')],
  member_receipt: [p('site_id'), p('method'), p('received_by'), p('payment_for'), p('reference'), p('provider_id'), p('member_id')],
  remittance: [p('payer_id'), p('payment_method'), p('payment_reference', 'Check or EFT number'), p('status'), p('payer_id.category', 'Financial class')],
  remittance_line: [p('remittance_id.payer_id', 'Payer'), p('service_line_id.site_id', 'Site'), p('service_line_id.rendering_user_id', 'Rendering provider'), p('service_code'), p('remittance_id.payment_method', 'Payment method'), p('claim_id.tags', 'Claim tags')],
  work_item: [p('payer_id'), p('type'), p('root_cause'), p('claim_id.tags', 'Claim tags'), p('assignee_id'), p('service_line_id.rendering_user_id', 'Rendering provider'), p('service_line_id.site_id', 'Site'), p('payer_id.category', 'Financial class')],
};
export const withPrompts = (r: LibraryReport): LibraryReport => (r.folder !== 'Billing' || r.definition.prompts?.length || r.definition.blocks?.length || !BILLING_PROMPTS[r.definition.object] ? r : { ...r, definition: { ...r.definition, prompts: BILLING_PROMPTS[r.definition.object]! } });
