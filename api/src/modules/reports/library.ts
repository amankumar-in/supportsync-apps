// Ready-made reports, report packs and dashboards. They are ordinary saved items once installed:
// an agency can change, copy, re-share or delete any of them. Installing again only adds what is
// missing, so an agency's own changes are never overwritten.
//
// A report whose record type belongs to a module that is not installed yet is still listed; opening
// it says which module it is waiting for.
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import type { Audience } from './audience.js';
import { getSettings, saveSettings } from './store.js';
import { aging, ANSWERED, ATTEMPT_COUNTS, chart, cols, count, dueCalc, f, g, normalizeDefinition, OPEN_STAGES, OPEN_WITH_PAYER, PAID_CLAIMS, ranges, rate, REACHED_OUTCOMES, RECEIVED, REFERRAL_WAY, report, SENT, type LibraryReport } from './library-parts.js';
import { DAILY_REPORTS, withPrompts } from './library-daily.js';
import { MORE_REPORTS } from './library-more.js';
import { JOINED_PACKS, RETIRED, withViews } from './library-views.js';
import type { ChartType, DashboardDefinition, GroupSpec, ReportDefinition, ReportFilter, WidgetSpec } from './types.js';

/** Raised when ready-made reports or dashboards improve; untouched copies are brought up to date (see refreshUntouched). */
export const LIBRARY_VERSION = 22;

interface LibraryPack { key: string; name: string; description: string; period: string; items: string[]; /** Added when the period is a year or longer. */ yearItems?: string[] }
interface LibraryDashboard { key: string; name: string; description: string; roles: string[]; definition: DashboardDefinition }

/** What was sent, by payer, month, site or provider: billed, paid, adjusted, written off and still open. */
const arSummary = (row: GroupSpec, more: Partial<ReportDefinition> = {}): Partial<ReportDefinition> & { object: string } => ({
    object: 'service_line', filters: [f('status', 'ne', 'non_billable'), f('claim_id.submitted_at', 'is_not_empty'), f('claim_id.status', 'in', [...SENT, 'closed'])], rows: [row],
    measures: [{ id: 'claims', fn: 'count_distinct', field: 'claim_id', label: 'Claims' }, { id: 'billed', fn: 'sum', field: 'charge', label: 'Billed', format: 'currency' }, { id: 'paid', fn: 'sum', field: 'paid', label: 'Paid', format: 'currency' }, { id: 'adjusted', fn: 'sum', field: 'adjusted', label: 'Adjusted', format: 'currency' }, { id: 'written_off', fn: 'sum', field: 'written_off', label: 'Written off', format: 'currency' }, { id: 'balance', fn: 'sum', field: 'balance', label: 'Open balance', format: 'currency' }, rate('collected', 'Collected', 'paid', 'billed')],
    sort: { by: 'balance', dir: 'desc' }, chart: chart('bar', 'balance'), dashboardFields: { date: 'service_date' },
    ...more,
  });

const ALL_REPORTS: LibraryReport[] = [
  // ----- Care management -----
  report('caseload_by_manager_stage', 'Caseload by care manager and stage', 'Care management', 'Open episodes for each lead care manager, split by stage.', {
    object: 'episode', filters: [f('stage', 'in', OPEN_STAGES)], rows: [g('care_manager_id')], cols: [g('stage')], measures: [count('Episodes')], chart: chart('stacked_bar'),
    columns: cols('number', 'member_id', 'program_id', 'stage', 'care_manager_id', 'enrolled_on', 'next_contact_due'), showDetails: true,
  }),
  report('enrollment_trend', 'Enrollment trend', 'Care management', 'Members enrolled each month.', {
    object: 'episode', filters: [f('enrolled_on', 'is_not_empty'), f('enrolled_on', 'relative', 'last_12_months')], rows: [g('enrolled_on', 'month')], measures: [count('Enrollments')], chart: chart('line'), dashboardFields: { date: 'enrolled_on' },
  }),
  report('assessments_due', 'Assessments due and overdue', 'Care management', 'Open episodes whose assessment is not completed yet.', {
    object: 'episode', filters: [f('stage', 'in', ['outreach', 'enrolled']), f('assessment_done', 'is_empty'), f('assessment_due', 'is_not_empty')], calcs: [dueCalc('assessment_due')], rows: [g('calc:due_status')],
    measures: [count('Episodes')], chart: chart('bar'), columns: cols('number', 'member_id', 'care_manager_id', 'assessment_due', 'enrolled_on'), detailSort: [{ field: 'assessment_due', dir: 'asc' }], showDetails: true, dashboardFields: { date: 'none' },
    highlights: [{ target: 'count', op: 'gt', value: 0, color: 'gold' }],
  }),
  report('care_plans_due', 'Care plans due and overdue', 'Care management', 'Open episodes whose care plan is not completed yet.', {
    object: 'episode', filters: [f('stage', 'in', ['outreach', 'enrolled']), f('care_plan_done', 'is_empty'), f('care_plan_due', 'is_not_empty')], calcs: [dueCalc('care_plan_due')], rows: [g('calc:due_status')],
    measures: [count('Episodes')], chart: chart('bar'), columns: cols('number', 'member_id', 'care_manager_id', 'care_plan_due', 'enrolled_on'), detailSort: [{ field: 'care_plan_due', dir: 'asc' }], showDetails: true, dashboardFields: { date: 'none' },
  }),
  report('authorizations_expiring', 'Authorizations expiring', 'Care management', 'Approved authorizations for services that end in the next 90 days, on open cases, without a later one approved.', {
    object: 'authorization', filters: [f('status', 'in', ['approved', 'partial']), f('end_date', 'relative', 'next_90_days'), f('type', 'ne', 'outreach'), f('case_open', 'eq', true), f('renewed', 'eq', false)],
    calcs: [{ id: 'days_left', label: 'Days left', formula: 'DATEDIFF([end_date], TODAY())', format: 'days' }],
    buckets: [{ id: 'window', label: 'Ends in', source: 'calc:days_left', other: 'Later', ranges: [{ label: '0–30 days', from: 0, to: 31 }, { label: '31–60 days', from: 31, to: 61 }, { label: '61–90 days', from: 61, to: 91 }] }],
    rows: [g('bucket:window')], measures: [count('Authorizations')], chart: chart('column'), columns: cols('number', 'member_id', 'payer_id', 'end_date', 'calc:days_left', 'units_authorized', 'units_used', 'renewal_due'),
    detailSort: [{ field: 'end_date', dir: 'asc' }], showDetails: true, dashboardFields: { date: 'none' },
  }),
  report('plan_forms_by_status', 'Plan forms by plan and status', 'Care management', 'Every form of a health plan and where it stands.', {
    object: 'plan_form', filters: [f('status', 'not_in', ['superseded', 'cancelled'])], rows: [g('payer_id')], cols: [g('status')], measures: [count('Forms')], chart: chart('stacked_bar'),
    columns: cols('number', 'form_title', 'member_id', 'version', 'status', 'finalized_at', 'sent_at', 'acknowledged_at', 'answer'), showDetails: true, dashboardFields: { date: 'created_at' },
  }),
  report('plan_forms_waiting', 'Plan forms waiting for the plan', 'Care management', 'Forms that were sent and have no receipt or no answer yet.', {
    object: 'plan_form', filters: [f('status', 'in', ['sent', 'acknowledged']), f('answer', 'is_empty')], calcs: [{ id: 'days_waiting', label: 'Days since sent', formula: 'DATEDIFF(TODAY(), [sent_at])', format: 'days' }], rows: [g('payer_id')], measures: [count('Forms'), { id: 'avg_wait', fn: 'avg', field: 'calc:days_waiting', label: 'Average days since sent' }], chart: chart('bar', 'count'),
    columns: cols('number', 'form_title', 'member_id', 'sent_at', 'acknowledge_by', 'answer_by', 'calc:days_waiting'), detailSort: [{ field: 'sent_at', dir: 'asc' }], showDetails: true, dashboardFields: { date: 'sent_at' },
  }),
  report('plan_forms_rejected', 'Plan forms the plan rejected', 'Care management', 'How many answers were rejections, by form, and why.', {
    object: 'plan_form', filters: [f('answer', 'in', ['accepted', 'rejected'])], rows: [g('form_title')], measures: [count('Answers'), count('Rejected', [f('answer', 'eq', 'rejected')], 'rejected'), rate('rejected_rate', 'Rejected', 'rejected', 'count')], chart: chart('bar', 'rejected_rate'),
    columns: cols('number', 'form_title', 'payer_id', 'answered_on', 'answer', 'rejection_reason', 'answer_note'), showDetails: true, dashboardFields: { date: 'answered_on' },
  }),
  report('closure_reasons', 'Closure reasons', 'Care management', 'Why services ended, by DHCS reason.', {
    object: 'episode', filters: [f('stage', 'in', ['closed'])], rows: [g('closure_reason')], measures: [count('Episodes closed'), { id: 'share', fn: 'count', label: 'Share', show: 'pct_total' }], chart: chart('donut'), dashboardFields: { date: 'closed_on' },
  }),
  report('ecm_populations_mix', 'ECM populations of focus', 'Care management', 'Open episodes by population of focus. A member in two populations is counted in both.', {
    object: 'episode', filters: [f('stage', 'in', OPEN_STAGES)], rows: [g('populations')], measures: [count('Episodes')], sort: { by: 'count', dir: 'desc' }, chart: chart('bar'),
  }),
  // ----- Members -----
  report('members_by_age_band', 'Members by age band', 'Members', 'Active members by age today.', {
    object: 'member', filters: [f('status', 'in', ['active'])], calcs: [{ id: 'age', label: 'Age', formula: 'AGE([date_of_birth])' }], buckets: [ranges('age_band', 'Age band', 'calc:age', [0, 18, 26, 45, 65])],
    rows: [g('bucket:age_band')], measures: [count('Members')], chart: chart('column'),
  }),
  report('members_by_language', 'Members by language', 'Members', 'Active members by the language they speak.', { object: 'member', filters: [f('status', 'in', ['active'])], rows: [g('spoken_language')], measures: [count('Members')], sort: { by: 'count', dir: 'desc' }, chart: chart('bar') }),
  report('members_by_county', 'Members by county', 'Members', 'Active members by county of residence.', { object: 'member', filters: [f('status', 'in', ['active'])], rows: [g('county')], measures: [count('Members')], sort: { by: 'count', dir: 'desc' }, chart: chart('bar') }),
  report('members_by_housing', 'Members by housing status', 'Members', 'Active members by housing status.', { object: 'member', filters: [f('status', 'in', ['active'])], rows: [g('housing_status')], measures: [count('Members')], sort: { by: 'count', dir: 'desc' }, chart: chart('donut') }),
  report('eligibility_verification_coverage', 'Eligibility verification coverage', 'Members', 'Active coverage that was verified within the days set in Eligibility settings, by payer.', {
    object: 'coverage', filters: [f('in_use', 'eq', true)],
    calcs: [{ id: 'verified', label: 'Verification', formula: 'IF(ISBLANK([last_verified_on]), "Never verified", IF([verified_in_time], "Up to date", "Too long ago"))' }],
    rows: [g('calc:verified')], cols: [g('payer_id')], measures: [count('Coverages')], chart: chart('stacked_column'), columns: cols('member_id', 'payer_id', 'plan_name', 'last_verified_on', 'last_verified_result'), showDetails: true, dashboardFields: { date: 'none' },
  }),
  // ----- Referrals and outreach -----
  report('referrals_by_source', 'Referrals by source', 'Referrals and outreach', 'Referrals received by source: how many were accepted and enrolled, time to enrollment, and date of the latest.', {
    object: 'referral', filters: [RECEIVED], rows: [g('origin')], ...REFERRAL_WAY,
    sort: { by: 'total', dir: 'desc' }, chart: chart('bar', 'total'), dashboardFields: { date: 'received_at' },
  }),
  report('referrals_by_organization', 'Referrals by organization', 'Referrals and outreach', 'Referrals from each organization: how many were accepted and enrolled, time to enrollment, and date of the latest.', {
    object: 'referral', filters: [RECEIVED, f('source_organization_id', 'is_not_empty')], rows: [g('source_organization_id')], ...REFERRAL_WAY,
    sort: { by: 'total', dir: 'desc' }, chart: chart('bar', 'total'), dashboardFields: { date: 'received_at' },
  }),
  report('time_to_first_contact', 'Time to acknowledge referrals', 'Referrals and outreach', 'Days from receiving a referral to acknowledging it, month by month.', {
    object: 'referral', filters: [RECEIVED, f('acknowledged_at', 'is_not_empty')], rows: [g('received_at', 'month')], calcs: [{ id: 'days', label: 'Days to acknowledge', formula: 'DATEDIFF([acknowledged_at], [received_at])', format: 'days' }],
    measures: [{ id: 'avg_days', fn: 'avg', field: 'calc:days', label: 'Average days', format: 'days', decimals: 1 }, { id: 'median_days', fn: 'median', field: 'calc:days', label: 'Median days', format: 'days', decimals: 1 }, count('Referrals')], chart: chart('line', 'avg_days'), dashboardFields: { date: 'received_at' },
  }),
  report('outreach_attempts_success', 'Outreach attempts and success rate', 'Referrals and outreach', 'Outreach attempts by method and how often the member or a helper was reached.', {
    object: 'outreach_attempt', filters: ATTEMPT_COUNTS, rows: [g('method')],
    measures: [count('Attempts', undefined, 'attempts'), count('Reached', [f('outcome', 'in', REACHED_OUTCOMES)], 'reached'), rate('success', 'Success rate', 'reached', 'attempts')],
    sort: { by: 'attempts', dir: 'desc' }, chart: chart('table'), dashboardFields: { date: 'attempted_at', careManager: 'staff_id' },
  }),
  report('outreach_by_outcome', 'Outreach attempts by outcome', 'Referrals and outreach', 'What happened on each outreach attempt, by method.', {
    object: 'outreach_attempt', filters: ATTEMPT_COUNTS, rows: [g('outcome')], cols: [g('method')], measures: [count('Attempts')], chart: chart('heatmap'), dashboardFields: { date: 'attempted_at', careManager: 'staff_id' },
  }),
  // ----- Billing -----
  report('charges_by_status', 'Charges by status', 'Billing', 'Charges and their dollar value by status.', {
    object: 'service_line', rows: [g('status')], measures: [count('Charges'), { id: 'charge', fn: 'sum', field: 'charge', label: 'Charge amount', format: 'currency' }], chart: chart('bar', 'count'), dashboardFields: { date: 'service_date', careManager: 'rendering_user_id' }, // counted, so charges with no price yet still show
  }),
  report('claims_by_status', 'Claims by status', 'Billing', 'Claims with the amounts billed and paid, by status.', {
    object: 'claim', rows: [g('status')], measures: [count('Claims'), { id: 'charge', fn: 'sum', field: 'total_charge', label: 'Billed' }, { id: 'paid', fn: 'sum', field: 'total_paid', label: 'Paid' }],
    chart: chart('column', 'count'), dashboardFields: { date: 'service_from' }, showTotals: false, // a corrected claim and the one it replaced both bill the same service, so the amounts do not add up to one total
  }),
  report('ar_aging', 'Accounts receivable aging', 'Billing', 'What payers still have to pay, by age of the service date and by payer.', aging(g('payer_id'))),
  report('denial_rate', 'Denial rate', 'Billing', 'Share of the service lines a payer decided that it denied, by month of the remittance.', {
    object: 'remittance_line', filters: ANSWERED, rows: [g('remittance_id.payment_date', 'month')], measures: [count('Lines answered', undefined, 'lines'), count('Denied', [f('is_denial', 'eq', true)], 'denied'), rate('rate', 'Denial rate', 'denied', 'lines')], chart: chart('line', 'rate'), dashboardFields: { date: 'remittance_id.payment_date', careManager: 'service_line_id.rendering_user_id', site: 'service_line_id.site_id' },
  }),
  report('top_denial_reasons', 'Top denial reasons', 'Billing', 'Denials and rejections by root cause, largest first.', {
    object: 'work_item', filters: [f('type', 'in', ['denial', 'rejection'])], rows: [g('root_cause')], measures: [count('Items'), { id: 'amount', fn: 'sum', field: 'amount', label: 'Amount at risk' }], sort: { by: 'count', dir: 'desc' }, limit: 10, chart: chart('bar'),
    dashboardFields: { date: 'received_on' },
  }),
  report('days_to_payment', 'Days to payment', 'Billing', 'Days from sending a claim to the payer’s payment, by payer.', {
    object: 'claim', filters: [...PAID_CLAIMS, f('calc:days', 'gte', 0)], calcs: [{ id: 'days', label: 'Days to payment', formula: 'DATEDIFF([paid_on], [submitted_at])', format: 'days' }], rows: [g('payer_id')],
    measures: [{ id: 'avg_days', fn: 'avg', field: 'calc:days', label: 'Average days', format: 'days', decimals: 1 }, { id: 'median_days', fn: 'median', field: 'calc:days', label: 'Median days', format: 'days', decimals: 1 }, count('Claims paid')], chart: chart('bar', 'avg_days'), dashboardFields: { date: 'paid_on', careManager: 'staff_ids', site: 'site_ids' },
  }),
  report('unbilled_charges', 'Unbilled charges', 'Billing', 'Charges ready to bill, for the record only or on hold that are not on a claim yet.', {
    object: 'service_line', filters: [f('status', 'in', ['ready', 'encounter_only', 'held']), f('claim_id', 'is_empty')], rows: [g('status'), g('hold_reason')], measures: [count('Charges'), { id: 'charge', fn: 'sum', field: 'charge', label: 'Charge amount', format: 'currency' }], chart: chart('bar', 'count'), // counted, so charges with no price yet still show
    columns: cols('number', 'member_id', 'service_date', 'service_code', 'units', 'charge', 'status', 'hold_reason', 'filing_deadline'), detailSort: [{ field: 'filing_deadline', dir: 'asc' }], showDetails: true, dashboardFields: { date: 'none', careManager: 'rendering_user_id' },
  }),
  report('released_without_authorization', 'Charges released without an authorization', 'Billing', 'Charges a person let go to the plan without a linked authorization, by date of service, with the plan’s rule or answer that allows each one.', {
    object: 'service_line', filters: [f('voided_at', 'is_empty'), f('auth_release', 'is_not_empty'), f('service_date', 'relative', 'last_90_days')], rows: [g('payer_id')], measures: [count('Charges'), { id: 'charge', fn: 'sum', field: 'charge', label: 'Charge amount', format: 'currency' }], chart: chart('table'),
    columns: cols('number', 'service_date', 'member_id', 'payer_id', 'service_code', 'units', 'charge', 'auth_release', 'status'), detailSort: [{ field: 'service_date', dir: 'desc' }], showDetails: true, dashboardFields: { date: 'service_date' },
  }),
  report('authorization_utilization', 'Authorization utilization', 'Billing', 'Units approved, used and left on the authorizations in effect today. An authorization without a number of units is not counted. Units booked for later visits still count as left.', {
    object: 'authorization', filters: [f('in_effect', 'eq', true), f('units_authorized', 'gt', 0)], rows: [g('payer_id'), g('program_id'), g('unit_type')],
    measures: [count('Authorizations'), { id: 'authorized', fn: 'sum', field: 'units_authorized', label: 'Units authorized' }, { id: 'used', fn: 'sum', field: 'units_used', label: 'Units used' }, { id: 'left', fn: 'sum', field: 'units_left', label: 'Units left' }, rate('utilization', 'Used', 'used', 'authorized')], chart: chart('gauge', 'utilization'), columns: cols('number', 'member_id', 'service_code', 'start_date', 'end_date', 'units_authorized', 'units_used', 'units_left'), detailSort: [{ field: 'end_date', dir: 'asc' }], showDetails: true,
    dashboardFields: { date: 'none' }, highlights: [{ target: 'utilization', op: 'gte', value: 90, color: 'red' }, { target: 'utilization', op: 'between', value: 75, value2: 90, color: 'gold' }],
  }),
  report('diagnosis_utilization', 'Diagnosis utilization', 'Billing', 'Charges, members and dollars by primary diagnosis.', {
    object: 'service_line', filters: [f('status', 'not_in', ['non_billable'])], rows: [g('diagnosis_1')],
    measures: [count('Charges'), { id: 'members', fn: 'count_distinct', field: 'member_id', label: 'Members' }, { id: 'units', fn: 'sum', field: 'units', label: 'Units' }, { id: 'charge', fn: 'sum', field: 'charge', label: 'Charge amount', format: 'currency' }],
    sort: { by: 'count', dir: 'desc' }, chart: chart('bar', 'count'), dashboardFields: { date: 'service_date', careManager: 'rendering_user_id' },
  }),
  report('procedure_utilization', 'Procedure utilization', 'Billing', 'Charges, members, units and money by service code.', {
    object: 'service_line', filters: [f('status', 'not_in', ['non_billable'])], rows: [g('service_code')],
    measures: [count('Charges'), { id: 'members', fn: 'count_distinct', field: 'member_id', label: 'Members' }, { id: 'units', fn: 'sum', field: 'units', label: 'Units' }, { id: 'charge', fn: 'sum', field: 'charge', label: 'Charge amount', format: 'currency' }, { id: 'paid', fn: 'sum', field: 'paid', label: 'Paid', format: 'currency' }],
    sort: { by: 'count', dir: 'desc' }, chart: chart('bar', 'count'), dashboardFields: { date: 'service_date', careManager: 'rendering_user_id' },
  }),
  report('ar_summary', 'Accounts receivable summary', 'Billing', 'Billed, allowed, paid, adjusted, written off and still open, by payer.', arSummary(g('payer_id'))),
  report('ar_summary_by_month', 'Accounts receivable summary by month', 'Billing', 'Billed, paid, adjusted, written off and still open, by month of service.', arSummary(g('service_date', 'month'), { sort: undefined, chart: chart('column', 'balance') })),
  report('ar_summary_by_site', 'Accounts receivable summary by site', 'Billing', 'Billed, paid, adjusted, written off and still open, by site.', arSummary(g('site_id'))),
  report('ar_summary_by_provider', 'Accounts receivable summary by provider', 'Billing', 'Billed, paid, adjusted, written off and still open, by staff member who gave the service.', arSummary(g('rendering_user_id'))),
  report('ar_summary_posted', 'Payments and adjustments by posting month', 'Billing', 'Paid, adjusted and written off, by the month in which it was posted.', {
    object: 'billing_transaction', filters: [f('status', 'eq', 'posted'), f('posted_on', 'relative', 'last_12_months')], rows: [g('posted_on', 'month')],
    measures: ([['paid', 'Paid by payers', ['payment', 'recoupment']], ['members', 'Paid by members', ['patient_payment', 'refund']], ['adjusted', 'Adjusted', ['adjustment', 'other_adjustment']], ['written_off', 'Written off', ['write_off']]] as const).map(([id, label, types]) => ({ id, fn: 'sum' as const, field: 'amount', label, format: 'currency' as const, filters: [f('type', 'in', [...types])] })),
    chart: chart('column', 'paid'), dashboardFields: { date: 'posted_on' },
  }),
  report('ar_summary_with_credits', 'Accounts receivable with payer credits', 'Billing', 'Open balance of each payer beside the payer money that is on no charge yet.', {
    object: 'service_line', filters: OPEN_WITH_PAYER, rows: [g('payer_id')], measures: [count('Charges', undefined, 'charges'), { id: 'balance', fn: 'sum', field: 'balance', label: 'Open balance', format: 'currency' }], chart: chart('table'), dashboardFields: { date: 'none' },
    blocks: [{ id: 'credit', label: 'Credits', object: 'payer_balance', filters: [f('left_amount', 'gt', 0)], row: g('payer_id'), measures: [count('Credits', undefined, 'credits'), { id: 'left', fn: 'sum', field: 'left_amount', label: 'Not applied', format: 'currency' }] }],
  }),
  report('ar_aging_by_procedure', 'Accounts receivable aging by procedure', 'Billing', 'Open balances of sent charges by age of the service date and by service code.', aging(g('service_code'))),
  report('ar_aging_from_sent', 'Accounts receivable aging from the day sent', 'Billing', 'What payers still have to pay, by days since the claim was sent and by payer.', aging(g('payer_id'), '[claim_id.submitted_at]', 'Days since sent')),
  report('ar_aging_by_class', 'Accounts receivable aging by financial class', 'Billing', 'What payers still have to pay, by age of the service date and by payer category.', aging(g('payer_id.category', undefined, 'Financial class'))),
  report('ar_aging_by_contract', 'Accounts receivable aging by contract', 'Billing', 'What payers still have to pay, by age of the service date and by contract.', aging(g('contract_id'))),
  report('ar_aging_by_program', 'Accounts receivable aging by program', 'Billing', 'What payers still have to pay, by age of the service date and by program.', aging(g('program_id'))),
  report('ar_aging_by_staff', 'Accounts receivable aging by provider', 'Billing', 'What payers still have to pay, by age of the service date and by rendering provider.', aging(g('rendering_user_id'))),
  report('payments_by_payer', 'Payments by payer', 'Billing', 'Payments posted each month, net of recoupments, by payer.', {
    object: 'billing_transaction', filters: [f('status', 'eq', 'posted'), f('type', 'in', ['payment', 'recoupment']), f('posted_on', 'relative', 'last_12_months')], rows: [g('payer_id')], cols: [g('posted_on', 'month')],
    measures: [{ id: 'amount', fn: 'sum', field: 'amount', label: 'Payments' }], chart: chart('stacked_column', 'amount'), dashboardFields: { date: 'posted_on', careManager: 'service_line_id.rendering_user_id', site: 'service_line_id.site_id' },
  }),
  report('daily_payments', 'Daily payments', 'Billing', 'Money posted each day from payers and members in the last 30 days.', {
    object: 'billing_transaction', filters: [f('status', 'eq', 'posted'), f('type', 'in', ['payment', 'recoupment', 'patient_payment', 'refund']), f('posted_on', 'relative', 'last_30_days')], rows: [g('posted_on', 'day')], cols: [g('type')],
    measures: [{ id: 'amount', fn: 'sum', field: 'amount', label: 'Amount' }, count('Entries')], chart: chart('column', 'amount'), dashboardFields: { date: 'posted_on', careManager: 'service_line_id.rendering_user_id', site: 'service_line_id.site_id' },
  }),
  report('payment_detail', 'Payment detail', 'Billing', 'Every payment, adjustment and write-off posted this month, one line each.', {
    object: 'billing_transaction', filters: [f('status', 'eq', 'posted'), f('posted_on', 'relative', 'this_month')], rows: [g('type')], measures: [count('Entries'), { id: 'amount', fn: 'sum', field: 'amount', label: 'Amount' }], chart: chart('table'),
    columns: cols('number', 'posted_on', 'type', 'amount', 'member_id', 'payer_id', 'claim_id', 'service_line_id', 'reason_code', 'reference'), detailSort: [{ field: 'posted_on', dir: 'desc' }], showDetails: true, dashboardFields: { date: 'posted_on' },
  }),
  report('adjustments_by_reason', 'Adjustments by reason code', 'Billing', 'Contract and other adjustments by the payer’s group and reason code.', {
    object: 'billing_transaction', filters: [f('status', 'eq', 'posted'), f('type', 'in', ['adjustment', 'other_adjustment', 'patient_responsibility'])], rows: [g('group_code'), g('reason_code')], measures: [count('Entries'), { id: 'amount', fn: 'sum', field: 'amount', label: 'Amount' }],
    sort: { by: 'amount', dir: 'desc' }, chart: chart('bar', 'amount'), dashboardFields: { date: 'posted_on', careManager: 'service_line_id.rendering_user_id', site: 'service_line_id.site_id' },
  }),
  report('bank_deposits', 'Bank deposits', 'Billing', 'Deposits by month and whether each was matched to a remittance.', {
    object: 'bank_deposit', rows: [g('deposit_date', 'month')], cols: [g('status')], measures: [{ id: 'amount', fn: 'sum', field: 'amount', label: 'Deposited' }, count('Deposits')], chart: chart('stacked_column', 'amount'),
    columns: cols('deposit_date', 'amount', 'description', 'reference', 'status', 'remittance_id'), detailSort: [{ field: 'deposit_date', dir: 'desc' }], showDetails: true, dashboardFields: { date: 'deposit_date' },
  }),
  report('rejection_analysis', 'Rejection analysis', 'Billing', 'Claims the clearinghouse or payer refused before processing, by payer and cause.', {
    object: 'work_item', filters: [f('type', 'eq', 'rejection')], rows: [g('root_cause')], cols: [g('payer_id')], measures: [count('Rejections'), { id: 'amount', fn: 'sum', field: 'amount', label: 'Amount held up' }], sort: { by: 'count', dir: 'desc' }, chart: chart('stacked_bar', 'count'),
    columns: cols('number', 'received_on', 'claim_id', 'payer_id', 'root_cause', 'amount', 'status'), detailSort: [{ field: 'received_on', dir: 'desc' }], showDetails: true, dashboardFields: { date: 'received_on' },
  }),
  // ----- Scheduling -----
  report('appointments_kept_missed', 'Appointments kept and missed', 'Scheduling', 'Finished appointments by staff member, with the share missed.', {
    object: 'calendar_event', filters: [f('kind', 'eq', 'appointment'), f('status', 'in', ['completed', 'no_show', 'cancelled_by_member', 'cancelled_by_agency']), f('start_at', 'relative', 'last_90_days')], rows: [g('staff_id')],
    measures: [count('Appointments', undefined, 'total'), count('Kept', [f('status', 'eq', 'completed')], 'kept'), count('Missed', [f('status', 'eq', 'no_show')], 'missed'), count('Canceled', [f('status', 'in', ['cancelled_by_member', 'cancelled_by_agency'])], 'cancelled'), rate('rate', 'Missed rate', 'missed', 'total')],
    sort: { by: 'total', dir: 'desc' }, chart: chart('bar', 'rate'), dashboardFields: { date: 'start_at', careManager: 'staff_id' },
  }),
  report('missed_by_type', 'Missed appointments by type', 'Scheduling', 'Which kinds of appointment are missed most.', {
    object: 'calendar_event', filters: [f('kind', 'eq', 'appointment'), f('status', 'in', ['completed', 'no_show'])], rows: [g('appointment_type_id')],
    measures: [count('Appointments', undefined, 'total'), count('Missed', [f('status', 'eq', 'no_show')], 'missed'), rate('rate', 'Missed rate', 'missed', 'total')], sort: { by: 'missed', dir: 'desc' }, chart: chart('bar', 'rate'), dashboardFields: { date: 'start_at', careManager: 'staff_id' },
  }),
  report('cancellation_reasons', 'Cancellation reasons', 'Scheduling', 'Why appointments were canceled and who canceled them.', {
    object: 'calendar_event', filters: [f('kind', 'eq', 'appointment'), f('status', 'in', ['cancelled_by_member', 'cancelled_by_agency'])], rows: [g('cancel_reason')], cols: [g('status')], measures: [count('Appointments')], sort: { by: 'count', dir: 'desc' }, chart: chart('stacked_bar'), dashboardFields: { date: 'start_at', careManager: 'staff_id' },
  }),
  // ----- Clinical -----
  report('active_diagnoses', 'Active diagnoses', 'Clinical', 'Members with each active diagnosis.', {
    object: 'diagnosis', filters: [f('status', 'eq', 'active')], rows: [g('code'), g('description')], measures: [{ id: 'members', fn: 'count_distinct', field: 'member_id', label: 'Members' }], sort: { by: 'members', dir: 'desc' }, limit: 50, chart: chart('bar', 'members'), dashboardFields: { date: 'none' },
  }),
  // ----- Productivity -----
  report('notes_signed_on_time', 'Notes signed on time', 'Productivity', 'Signed notes per author and the share signed by their due time.', {
    object: 'note', filters: [f('status', 'in', ['signed', 'amended'])], calcs: [{ id: 'on_time', label: 'Signed on time', formula: 'IF(ISBLANK([sign_due_at]) OR [signed_at] <= [sign_due_at], 1, 0)' }], rows: [g('author_id')],
    measures: [count('Notes signed', undefined, 'notes'), { id: 'on_time', fn: 'sum', field: 'calc:on_time', label: 'Signed on time' }, rate('pct', 'On time', 'on_time', 'notes')], chart: chart('bar', 'pct'), dashboardFields: { date: 'service_date', careManager: 'author_id' },
  }),
  report('billable_units_per_staff_week', 'Billable units per staff per week', 'Productivity', 'Units on charges by the person who gave the service, week by week.', {
    object: 'service_line', filters: [f('status', 'not_in', ['non_billable']), f('service_date', 'relative', 'last_90_days')], rows: [g('rendering_user_id')], cols: [g('service_date', 'week')], measures: [{ id: 'units', fn: 'sum', field: 'units', label: 'Units' }],
    chart: chart('heatmap', 'units'), dashboardFields: { date: 'service_date', careManager: 'rendering_user_id' },
  }),
  report('task_activity_counts', 'Activity counts', 'Productivity', 'Tasks completed by each person, by type of work.', {
    object: 'task', filters: [f('status', 'in', ['done'])], rows: [g('assignee_id')], cols: [g('type')], measures: [count('Tasks completed')], chart: chart('stacked_bar'), dashboardFields: { date: 'completed_at', careManager: 'assignee_id' },
  }),
  // ----- Relationships (CRM) -----
  report('lead_funnel', 'Lead funnel', 'Relationships', 'Leads by status, from new to converted.', { object: 'lead', rows: [g('status')], measures: [count('Leads')], chart: chart('funnel') }),
  report('source_roi_by_campaign', 'Leads by campaign', 'Relationships', 'Leads each campaign brought in and how many converted.', {
    object: 'lead', filters: [f('campaign_id', 'is_not_empty')], rows: [g('campaign_id')],
    measures: [count('Leads', undefined, 'leads'), count('Converted', [f('status', 'in', ['converted'])], 'converted'), rate('conversion', 'Conversion rate', 'converted', 'leads')],
    sort: { by: 'leads', dir: 'desc' }, chart: chart('bar', 'leads'),
  }),
  report('leads_by_source', 'Leads by source', 'Relationships', 'Where leads come from and how many convert.', {
    object: 'lead', rows: [g('source')], measures: [count('Leads', undefined, 'leads'), count('Converted', [f('status', 'in', ['converted'])], 'converted'), rate('conversion', 'Conversion rate', 'converted', 'leads')], sort: { by: 'leads', dir: 'desc' }, chart: chart('bar', 'leads'),
  }),
  report('pipeline_by_stage', 'Pipeline by stage and forecast', 'Relationships', 'Open opportunities by stage with their value and a forecast weighted by probability.', {
    object: 'opportunity', filters: [f('result', 'in', ['open'])], calcs: [{ id: 'weighted', label: 'Weighted amount', formula: '[amount] * COALESCE([probability], 0) / 100', format: 'currency' }], rows: [g('stage')],
    measures: [count('Opportunities'), { id: 'amount', fn: 'sum', field: 'amount', label: 'Value' }, { id: 'forecast', fn: 'sum', field: 'calc:weighted', label: 'Weighted forecast', format: 'currency', decimals: 0 }, { id: 'members', fn: 'sum', field: 'expected_members', label: 'Expected members' }],
    chart: chart('funnel', 'amount'), columns: cols('name', 'organization_id', 'stage', 'amount', 'probability', 'close_date', 'next_step'), showDetails: true, dashboardFields: { date: 'close_date' },
  }),
  report('crm_stage_duration', 'Time in each opportunity stage', 'Relationships', 'How many days opportunities stood in each stage before they moved on.', {
    object: 'stage_time', rows: [g('stage')], measures: [{ id: 'avg', fn: 'avg', field: 'days', label: 'Average days', decimals: 1 }, { id: 'median', fn: 'median', field: 'days', label: 'Median days', decimals: 1 }, count('Moves')], chart: chart('bar', 'avg'),
    columns: cols('opportunity_id', 'stage', 'days', 'left_on'), showDetails: true, dashboardFields: { date: 'left_on' },
  }),
  report('crm_activity_by_user', 'Calls, meetings and emails by person', 'Relationships', 'What each person did with leads, contacts, organizations and opportunities.', {
    object: 'crm_activity', filters: [f('done_on', 'relative', 'last_90_days')], rows: [g('user_id')], cols: [g('kind')], measures: [count('Activities')], chart: chart('stacked_bar'), dashboardFields: { date: 'done_on', careManager: 'user_id' },
  }),
  report('partner_leaderboard', 'Partner organization leaderboard', 'Relationships', 'Organizations that send the most referrals, and how many are accepted.', {
    object: 'referral', filters: [RECEIVED, f('source_organization_id', 'is_not_empty')], rows: [g('source_organization_id')],
    measures: [count('Referrals', undefined, 'total'), count('Accepted', [f('status', 'in', ['converted'])], 'accepted'), rate('conversion', 'Accepted rate', 'accepted', 'total')], sort: { by: 'total', dir: 'desc' }, limit: 15, chart: chart('bar', 'total'), dashboardFields: { date: 'received_at' },
  }),
  // ----- Compliance -----
  report('unsigned_notes_aging', 'Unsigned notes aging', 'Compliance', 'Notes still in draft or waiting for a co-signature, by how long ago the service was.', {
    object: 'note', filters: [f('status', 'in', ['draft', 'pending_cosign'])], calcs: [{ id: 'age', label: 'Days since service', formula: 'DATEDIFF(TODAY(), [service_date])', format: 'days' }],
    buckets: [{ id: 'aging', label: 'Age', source: 'calc:age', other: 'No service date', ranges: [{ label: '0–3 days', to: 4 }, { label: '4–7 days', from: 4, to: 8 }, { label: '8–14 days', from: 8, to: 15 }, { label: 'Over 14 days', from: 15 }] }],
    rows: [g('author_id')], cols: [g('bucket:aging')], measures: [count('Notes')], chart: chart('stacked_bar'), columns: cols('number', 'member_id', 'type', 'status', 'service_date', 'calc:age', 'author_id'), detailSort: [{ field: 'service_date', dir: 'asc' }], showDetails: true,
    dashboardFields: { date: 'none', careManager: 'author_id' }, highlights: [{ target: 'count', op: 'gt', value: 0, color: 'gold' }],
  }),
  report('consents_expiring', 'Consents expiring', 'Compliance', 'Consents that end in the next 90 days.', {
    object: 'consent', filters: [f('expires_on', 'relative', 'next_90_days')], rows: [g('expires_on', 'month')], measures: [count('Consents')], chart: chart('column'), showDetails: true, dashboardFields: { date: 'none' },
  }),
  report('members_served_by_county_outside', 'Members served by county (for outside sharing)', 'Compliance', 'A count of active members by county and age band, prepared for sharing outside the agency. Small numbers are hidden.', {
    object: 'member', filters: [f('status', 'in', ['active'])], calcs: [{ id: 'age', label: 'Age', formula: 'AGE([date_of_birth])' }], buckets: [ranges('age_band', 'Age band', 'calc:age', [0, 18, 26, 45, 65])],
    rows: [g('county')], cols: [g('bucket:age_band')], measures: [count('Members')], chart: chart('pivot'),
  }),
  ...MORE_REPORTS, ...DAILY_REPORTS,
];
ALL_REPORTS.find((r) => r.key === 'members_served_by_county_outside')!.audience = 'outside';
// Community relations and leadership work with these without opening the referrals: they get the agency's totals.
for (const key of ['referrals_by_source', 'referrals_by_program', 'referrals_by_organization']) ALL_REPORTS.find((r) => r.key === key)!.audience = 'totals';
// Reports of how things stand today: the period of a dashboard would leave out records that still count.
for (const key of ['caseload_by_manager_stage', 'ecm_populations_mix', 'members_by_age_band', 'members_by_county', 'members_by_gender', 'members_by_housing', 'members_by_language', 'members_by_race', 'members_served_by_county_outside', 'members_by_diagnosis', 'members_by_medication', 'member_credits', 'plan_forms_waiting']) {
  const { definition } = ALL_REPORTS.find((r) => r.key === key)!; definition.dashboardFields = { ...definition.dashboardFields, date: 'none' };
}
export const LIBRARY_REPORTS: LibraryReport[] = withViews(ALL_REPORTS).map(withPrompts);

const SUMMARY_ITEMS = ['enrollment_trend', 'caseload_by_manager_stage', 'referrals_by_source', 'outreach_attempts_success', 'closure_reasons', 'ecm_populations_mix', 'members_by_age_band', 'claims_by_status', 'ar_aging', 'denial_rate', 'notes_signed_on_time', 'lead_funnel'];
export const LIBRARY_PACKS: LibraryPack[] = [
  { key: 'pack_monthly', name: 'Agency summary', description: 'One document for a month, a quarter or a year: enrollment, caseload, referrals, outreach, closures, billing and documentation.', period: 'last_month', items: SUMMARY_ITEMS, yearItems: ['members_by_language', 'members_by_county', 'members_by_housing', 'partner_leaderboard'] },
];

// ----- Dashboards -----

let widgetSerial = 0;
const metric = (title: string, object: string, filters: ReportFilter[], extra: Partial<ReportDefinition> = {}, compare = false): Omit<WidgetSpec, 'x' | 'y' | 'w' | 'h'> => ({
  id: `w${(widgetSerial += 1)}`, title, kind: 'metric', compare,
  definition: normalizeDefinition({ object, filters, measures: [count(title)], chart: { type: 'metric' }, ...extra }),
});
const lib = (libraryKey: string, title?: string, type?: ChartType): Omit<WidgetSpec, 'x' | 'y' | 'w' | 'h'> => ({ id: `w${(widgetSerial += 1)}`, kind: 'report', libraryKey, ...(title ? { title } : {}), ...(type ? { chart: type } : {}) });
/** One figure of a ready-made report: its title opens the report behind it. */
const figure = (libraryKey: string, title: string, measure: string, more: Partial<WidgetSpec> = {}): Omit<WidgetSpec, 'x' | 'y' | 'w' | 'h'> => ({ id: `w${(widgetSerial += 1)}`, title, kind: 'metric', libraryKey, measure, ...more });
const tasks = (): Omit<WidgetSpec, 'x' | 'y' | 'w' | 'h'> => ({ id: `w${(widgetSerial += 1)}`, kind: 'tasks', title: 'My next tasks' });

/** Lays widgets out left to right on a 12-column grid: metrics are 3 wide and 2 tall, everything else 6 wide and 5 tall. */
/** Charts with one bar for each of many values need the taller tile; the others would stand in a hole. */
const MANY_BARS = ['revenue_by_status', 'claims_by_status', 'charges_by_status', 'referrals_by_source', 'closure_reasons', 'adjustments_by_reason'];
function layout(widgets: Array<Omit<WidgetSpec, 'x' | 'y' | 'w' | 'h'>>): WidgetSpec[] {
  let x = 0;
  let y = 0;
  let rowHeight = 0;
  return widgets.map((widget) => {
    const w = widget.kind === 'metric' ? 3 : 6;
    const h = widget.kind === 'metric' ? 2 : MANY_BARS.includes(widget.libraryKey ?? '') ? 5 : 4;
    if (x + w > 12) { x = 0; y += rowHeight; rowHeight = 0; }
    const placed = { ...widget, x, y, w, h };
    x += w;
    rowHeight = Math.max(rowHeight, h);
    return placed;
  });
}
const dashboard = (key: string, name: string, description: string, roles: string[], widgets: Array<Omit<WidgetSpec, 'x' | 'y' | 'w' | 'h'>>, date: string | null = null, people?: 'provider'): LibraryDashboard => ({
  key, name, description, roles, definition: { widgets: layout(widgets), filters: date ? { date } : {}, refreshSeconds: null, ...(people ? { people } : {}) },
});

const mine = f('care_manager_id', 'in', ['me']);
const noDate = { dashboardFields: { date: 'none' as const } };
const myOpenTasks = [f('assignee_id', 'in', ['me']), f('status', 'in', ['open', 'in_progress', 'waiting'])];

export const LIBRARY_DASHBOARDS: LibraryDashboard[] = [
  dashboard('home_care_manager', 'Care manager home', 'My caseload, what is due and my outreach.', ['care_manager', 'clinician', 'trainee'], [
    metric('My open episodes', 'episode', [mine, f('stage', 'in', OPEN_STAGES)], noDate),
    metric('Contacts due this week', 'episode', [mine, f('stage', 'in', OPEN_STAGES), f('next_contact_due', 'relative', 'this_week')], noDate),
    metric('My assessments overdue', 'episode', [mine, f('stage', 'in', ['outreach', 'enrolled']), f('assessment_done', 'is_empty'), f('assessment_due', 'relative', 'past')], noDate),
    metric('My overdue tasks', 'task', [...myOpenTasks, f('due_date', 'relative', 'past')], noDate),
    tasks(),
    { ...metric('My caseload by stage', 'episode', [mine, f('stage', 'in', OPEN_STAGES)], { rows: [g('stage')], chart: { type: 'donut' }, ...noDate }), kind: 'report' },
    { ...metric('My outreach attempts', 'outreach_attempt', [f('staff_id', 'in', ['me']), ...ATTEMPT_COUNTS], { rows: [g('outcome')], chart: { type: 'bar' }, dashboardFields: { date: 'attempted_at' } }), kind: 'report' },
    lib('authorizations_expiring'),
  ], 'last_30_days'),
  dashboard('home_supervisor', 'Supervisor home', 'Team caseload, due work and documentation.', ['supervisor'], [
    metric('Open episodes', 'episode', [f('stage', 'in', OPEN_STAGES)], noDate),
    metric('Referrals to review', 'referral', [RECEIVED, f('status', 'in', ['new', 'in_review', 'waiting'])], noDate),
    metric('Enrolled in period', 'episode', [f('enrolled_on', 'is_not_empty')], { dashboardFields: { date: 'enrolled_on' } }, true),
    metric('Unsigned notes', 'note', [f('status', 'in', ['draft', 'pending_cosign'])], noDate),
    lib('caseload_by_manager_stage'), lib('assessments_due'), lib('care_plans_due'), lib('unsigned_notes_aging'), lib('outreach_attempts_success'), lib('plan_forms_due'), lib('plan_forms_rejected'), tasks(),
  ], 'this_month'),
  dashboard('home_intake', 'Intake home', 'New referrals, first contact and eligibility.', ['intake_coordinator'], [
    metric('New referrals', 'referral', [RECEIVED, f('status', 'in', ['new'])], noDate),
    metric('Referrals received in period', 'referral', [RECEIVED], { dashboardFields: { date: 'received_at' } }, true),
    metric('Waiting on information', 'referral', [RECEIVED, f('status', 'in', ['waiting'])], noDate),
    metric('Open leads', 'lead', [f('result', 'in', ['open'])], noDate),
    tasks(), lib('referrals_by_source'), lib('time_to_first_contact'), lib('eligibility_verification_coverage'),
  ], 'this_month'),
  dashboard('home_biller', 'Billing home', 'Charges, claims, balances and denials.', ['billing_specialist'], [
    metric('Charges ready to bill', 'service_line', [f('status', 'in', ['ready'])], noDate),
    metric('Charges on hold', 'service_line', [f('status', 'in', ['held'])], noDate),
    metric('Claims rejected', 'claim', [f('status', 'in', ['rejected'])], noDate),
    metric('Open A/R', 'service_line', OPEN_WITH_PAYER, { measures: [{ id: 'balance', fn: 'sum', field: 'balance', label: 'Open balance', format: 'currency' }], ...noDate }),
    lib('claims_by_status'), lib('ar_aging'), lib('denial_rate'), lib('top_denial_reasons'), lib('unbilled_charges'), lib('days_to_payment'), tasks(),
  ], 'this_month'),
  // The money of the practice for owners and billing leads, by site, provider and date of service. A goal is set on each figure (Edit, Change). Precedent: the practice
  // management dashboards of athenaOne and AdvancedMD: charges, payments, adjustments, clean claims, cash flow and aging, each opening its report.
  dashboard('revenue', 'Practice management', 'Charges, payments, adjustments, clean claims, cash flow and open balances.', [], [
    figure('charge_totals', 'Charges', 'charge', { compare: true }), figure('charge_totals', 'Payments', 'paid', { compare: true }), figure('charge_totals', 'Adjustments', 'adjusted', { compare: true }), figure('clean_claim_rate', 'Clean claim rate', 'rate', { compare: true }),
    figure('charge_totals', 'Open with payers', 'open'), figure('charge_totals', 'Written off', 'written_off'), figure('denial_rate', 'Denial rate', 'rate'), figure('days_to_payment', 'Median days to payment', 'median_days'),
    lib('cash_flow'), lib('charge_totals'), lib('ar_aging'), lib('payments_by_payer'), lib('revenue_by_status'), lib('unbilled_charges'), lib('adjustments_by_reason'), lib('write_offs'),
  ], 'last_90_days', 'provider'),
  dashboard('home_executive', 'Executive home', 'Enrollment, referrals, revenue and quality at a glance.', ['agency_admin', 'privacy_officer'], [
    metric('Members enrolled now', 'episode', [f('stage', 'in', ['enrolled'])], noDate),
    metric('Enrolled in period', 'episode', [f('enrolled_on', 'is_not_empty')], { dashboardFields: { date: 'enrolled_on' } }, true),
    metric('Referrals received in period', 'referral', [RECEIVED], { dashboardFields: { date: 'received_at' } }, true),
    metric('Open A/R', 'service_line', OPEN_WITH_PAYER, { measures: [{ id: 'balance', fn: 'sum', field: 'balance', label: 'Open balance', format: 'currency' }], ...noDate }),
    // Care first (CM-S19), then money (research revenue dashboard BL-S09: unbilled and held, aging, days to payment).
    lib('enrollment_trend'), lib('caseload_by_manager_stage'), lib('referrals_by_source'), lib('ecm_populations_mix'), lib('unbilled_charges'), lib('ar_aging'), lib('days_to_payment'), lib('closure_reasons'), tasks(),
  ], 'this_quarter'),
  dashboard('home_community_relations', 'Community relations home', 'Leads, partners and pipeline.', ['outreach_marketing'], [
    metric('Open leads', 'lead', [f('result', 'in', ['open'])], noDate),
    metric('Leads created in period', 'lead', [], { dashboardFields: { date: 'created_at' } }, true),
    metric('Open opportunities', 'opportunity', [f('result', 'in', ['open'])], noDate),
    metric('Follow-ups due this week', 'organization', [f('next_follow_up', 'relative', 'this_week')], noDate),
    tasks(), lib('lead_funnel'), lib('leads_by_source'), lib('pipeline_by_stage'), lib('partner_leaderboard'), lib('source_roi_by_campaign'),
  ], 'this_quarter'),
  // Referral partners and closed loops, for a supervisor (EXCH-204, 205). Precedent: the referral dashboards of the large community referral networks: sent, accepted, days to acceptance, resolved.
  dashboard('referral_results', 'Referral dashboard', 'Referrals received and sent, acceptance, results and open loops.', [], [
    metric('Referrals received', 'referral', [RECEIVED], { dashboardFields: { date: 'received_at' } }, true),
    metric('Referrals sent', 'referral_out', [f('sent_on', 'is_not_empty')], { dashboardFields: { date: 'sent_on' } }, true),
    metric('Referrals to review', 'referral', [RECEIVED, f('status', 'in', ['new', 'in_review', 'waiting'])], noDate),
    metric('Referrals sent, no answer yet', 'referral_out', [f('sent_on', 'is_not_empty'), f('accepted_on', 'is_empty'), f('closed_on', 'is_empty')], noDate),
    lib('referrals_by_program'), lib('referrals_by_organization'), lib('referrals_sent_by_need'), lib('referrals_sent_by_organization'), lib('referral_loops_open', 'Open loops, referrals received'), lib('sent_loops_open', 'Open loops, referrals sent'), lib('referral_loop_results', 'Closed loops, referrals received'), lib('sent_loops_closed', 'Closed loops, referrals sent'),
  ], 'last_90_days'),
  dashboard('home_general', 'Agency overview', 'A general starting dashboard for any role.', [], [
    metric('My open tasks', 'task', myOpenTasks, noDate),
    metric('My overdue tasks', 'task', [...myOpenTasks, f('due_date', 'relative', 'past')], noDate),
    metric('Referrals to review', 'referral', [RECEIVED, f('status', 'in', ['new', 'in_review', 'waiting'])], noDate),
    metric('Members enrolled now', 'episode', [f('stage', 'in', ['enrolled'])], noDate),
    tasks(), lib('caseload_by_manager_stage'), lib('enrollment_trend'), lib('lead_funnel'),
  ], 'this_month'),
];

export const libraryReport = (key: string) => LIBRARY_REPORTS.find((r) => r.key === key);

/**
 * Whether a ready-made report still counts what it was shipped to count: the same records, filters, measures and questions. How it is grouped, sorted and
 * drawn may differ (a dashboard tile does that). A reader who gets it as agency totals gets it only so: one more filter would lead to a single person.
 */
export function countsAsShipped(key: string | null | undefined, definition: ReportDefinition): boolean {
  const item = key ? libraryReport(key) : undefined; if (!item) return false;
  return counted(definition) === counted(item.definition);
}

/** A definition without what only says how it is drawn, and with what an editor writes in where nothing was chosen (empty lists, "all of these", the count) read as left out: saving a report unchanged keeps it the ready-made one (R-2923). */
function counted({ rows: _rows, sort: _sort, limit: _limit, showDetails: _details, showSubtotals: _subtotals, showTotals: _totals, highlights: _highlights, detailSort: _order, chart: _chart, blocks: _blocks, ...rest }: ReportDefinition): string {
  const measures = rest.measures?.length ? [...rest.measures].sort((a, b) => a.id.localeCompare(b.id)) : [{ id: 'count', fn: 'count' }];
  const said = Object.entries({ ...rest, measures }).filter(([key, v]) => v !== null && v !== '' && !(Array.isArray(v) && !v.length) && !(key === 'match' && v === 'and'));
  return canonical(Object.fromEntries(said));
}

/** What the library holds, for the "ready-made reports" list. */
export function libraryCatalog() {
  return {
    reports: LIBRARY_REPORTS.filter((r) => !r.viewOf).map((r) => ({ key: r.key, name: r.name, folder: r.folder, description: r.description, object: r.definition.object, views: LIBRARY_REPORTS.filter((v) => v.viewOf === r.key).map((v) => v.name) })),
    packs: LIBRARY_PACKS.map((p) => ({ key: p.key, name: p.name, description: p.description })),
    dashboards: LIBRARY_DASHBOARDS.map((d) => ({ key: d.key, name: d.name, description: d.description, roles: d.roles })),
  };
}

/**
 * Adds the ready-made items an agency does not have yet. With `restore`, items the agency deleted
 * come back too; otherwise a deleted item stays deleted. Never changes an existing item.
 */
export async function installLibrary(agencyId: string, by: Pick<Ctx['user'], 'id' | 'name'> | null, options: { restore?: boolean; keys?: string[] } = {}): Promise<{ reports: number; dashboards: number }> {
  const at = now();
  const lead = new Map(LIBRARY_REPORTS.map((r) => [r.key, r.viewOf])); const wanted = (key: string) => !options.keys?.length || options.keys.includes(key) || options.keys.includes(lead.get(key) ?? '');
  const existing = await query<{ library_key: string; id: string; deleted: boolean }>(`select library_key, id, deleted_at is not null as deleted from report where agency_id = $1 and library_key is not null order by deleted_at nulls first`, [agencyId]);
  const live = new Map(existing.filter((r) => !r.deleted).map((r) => [r.library_key, r.id]));
  const everInstalled = new Set(existing.map((r) => r.library_key));
  const folders = new Map((await query<{ id: string; name: string }>(`select id, coalesce(library_key, name) as name from report_folder where agency_id = $1 and owner_id is null`, [agencyId])).map((row) => [row.name, row.id]));
  const folderId = async (name: string) => {
    if (!folders.has(name)) {
      const rows = await query<{ id: string }>(`insert into report_folder (agency_id, name, library_key, position, created_by, created_at) values ($1,$2,$2,$3,$4,$5) returning id`, [agencyId, name, folders.size, by?.id ?? null, at]);
      folders.set(name, rows[0]!.id);
    }
    return folders.get(name)!;
  };
  let reports = 0;
  const insert = async (key: string, kind: 'report' | 'pack', name: string, description: string, folder: string, definition: unknown, audience: Audience = 'internal') => {
    if (live.has(key) || !wanted(key) || (everInstalled.has(key) && !options.restore)) return;
    const rows = await query<{ id: string }>(
      `insert into report (agency_id, kind, name, description, folder_id, definition, visibility, shared_roles, outside_sharing, library_key, owner_id, created_by, created_at, updated_by, updated_at, audience)
       values ($1,$2,$3,$4,$5,$6,'shared','{}',$7,$8,null,$9,$10,$9,$10,$11) on conflict do nothing returning id`,
      [agencyId, kind, name, description, await folderId(folder), JSON.stringify(definition), audience === 'outside', key, by?.id ?? null, at, audience],
    );
    if (!rows[0]) return;
    live.set(key, rows[0].id);
    reports += 1;
    await query(`insert into report_version (agency_id, report_id, version, name, description, definition, note, saved_by, saved_by_name, saved_at) values ($1,$2,1,$3,$4,$5,'Ready-made report installed',$6,$7,$8)`,
      [agencyId, rows[0].id, name, description, JSON.stringify(definition), by?.id ?? null, by?.name ?? 'SupportSync', at]);
  };
  for (const item of LIBRARY_REPORTS) await insert(item.key, 'report', item.name, item.description, item.folder, item.definition, item.audience);
  for (const pack of LIBRARY_PACKS) await insert(pack.key, 'pack', pack.name, pack.description, 'Agency summary packs', packDefinition(pack, live));
  await placeViews(agencyId, live);

  const boards = await query<{ library_key: string; deleted: boolean }>(`select library_key, deleted_at is not null as deleted from dashboard where agency_id = $1 and library_key is not null`, [agencyId]);
  const liveBoards = new Set(boards.filter((b) => !b.deleted).map((b) => b.library_key));
  const everBoards = new Set(boards.map((b) => b.library_key));
  const takenRoles = new Set((await query<{ role: string }>(`select unnest(default_roles) as role from dashboard where agency_id = $1 and deleted_at is null`, [agencyId])).map((r) => r.role));
  let dashboards = 0;
  for (const board of LIBRARY_DASHBOARDS) {
    if (liveBoards.has(board.key) || !wanted(board.key) || (everBoards.has(board.key) && !options.restore)) continue;
    const widgets = board.definition.widgets.map((widget) => (widget.libraryKey ? { ...widget, reportId: live.get(widget.libraryKey) } : widget)).filter((widget) => !widget.libraryKey || widget.reportId);
    const roles = board.roles.filter((role) => !takenRoles.has(role));
    const rows = await query(
      `insert into dashboard (agency_id, name, description, definition, visibility, shared_roles, default_roles, library_key, owner_id, created_by, created_at, updated_by, updated_at)
       values ($1,$2,$3,$4,'shared','{}',$5,$6,null,$7,$8,$7,$8) on conflict do nothing returning id`,
      [agencyId, board.name, board.description, JSON.stringify({ ...board.definition, widgets }), roles, board.key, by?.id ?? null, at],
    );
    if (rows.length) { dashboards += 1; roles.forEach((role) => takenRoles.add(role)); }
  }
  const settings = await getSettings(agencyId);
  if (settings.libraryVersion < LIBRARY_VERSION) {
    await retire(agencyId, live, at);
    await refreshUntouched(agencyId, live, at);
    await saveSettings(agencyId, { libraryVersion: LIBRARY_VERSION });
  }
  return { reports, dashboards };
}

const packDefinition = (pack: LibraryPack, live: Map<string, string>) => ({
  object: 'pack', period: pack.period, items: pack.items.map((key) => live.get(key)).filter(Boolean), ...(pack.yearItems ? { yearItems: pack.yearItems.map((key) => live.get(key)).filter(Boolean) } : {}),
});

/** Puts every ready-made view under its report. One whose report the agency deleted stands by itself; one that the agency renamed keeps its name in the list of views. */
async function placeViews(agencyId: string, live: Map<string, string>): Promise<void> {
  const rows = LIBRARY_REPORTS.filter((r) => r.viewName && live.has(r.key)).map((r) => ({ id: live.get(r.key), of: r.viewOf ? live.get(r.viewOf) ?? null : null, label: r.viewName, pos: r.viewPos ?? 0, name: r.name, was: r.formerly ?? r.name }));
  await query(
    `update report r set view_of = x.of, view_pos = x.pos, view_name = case when r.name in (x.name, x.was) then x.label end
       from jsonb_to_recordset($2::jsonb) as x(id uuid, of uuid, label text, pos int, name text, was text)
      where r.id = x.id and r.agency_id = $1 and (r.view_of is distinct from x.of or r.view_pos <> x.pos or r.view_name is distinct from case when r.name in (x.name, x.was) then x.label end)`, [agencyId, JSON.stringify(rows)]);
}

/** Nobody at the agency saved it again: only SupportSync wrote to it after it was installed. */
export const UNTOUCHED = `not exists (select 1 from report_version v where v.report_id = r.id and v.saved_by_name <> 'SupportSync' and v.version > 1)`;

/** Takes ready-made items out that a newer edition dropped or joined. What the agency changed or uses stays. */
async function retire(agencyId: string, live: Map<string, string>, at: Date): Promise<void> {
  await query(
    `update report r set archived_at = $3 where r.agency_id = $1 and r.library_key = any($2::text[]) and r.deleted_at is null and r.archived_at is null and ${UNTOUCHED}
        and not exists (select 1 from report_favorite f where f.agency_id = r.agency_id and f.kind = 'report' and f.item_id = r.id)
        and not exists (select 1 from report_schedule s where s.agency_id = r.agency_id and s.target_id = r.id and s.deleted_at is null)
        and not exists (select 1 from dashboard d where d.agency_id = r.agency_id and d.deleted_at is null and d.definition::text like '%' || r.id::text || '%')
        and not exists (select 1 from report p where p.agency_id = r.agency_id and p.kind = 'pack' and p.deleted_at is null and p.definition::text like '%' || r.id::text || '%')`, [agencyId, RETIRED, at]);
  for (const pack of JOINED_PACKS) {
    const into = live.get(pack.into); if (!into) continue;
    const [old] = await query<{ id: string }>(`select r.id from report r where r.agency_id = $1 and r.library_key = $2 and r.deleted_at is null and ${UNTOUCHED}`, [agencyId, pack.key]); if (!old) continue;
    for (const table of ['report_favorite', 'report_recent']) {
      await query(`insert into ${table} (agency_id, user_id, kind, item_id) select agency_id, user_id, kind, $3 from ${table} where agency_id = $1 and kind = 'report' and item_id = $2 on conflict do nothing`, [agencyId, old.id, into]);
    }
    // A schedule goes on for the period its pack had.
    await query(`update report_schedule set target_id = $3, filters = case when coalesce(filters->>'date', '') = '' then coalesce(filters, '{}'::jsonb) || jsonb_build_object('date', $4::text) else filters end, updated_at = $5 where agency_id = $1 and target_id = $2 and deleted_at is null`, [agencyId, old.id, into, pack.period, at]);
    await query(`update report set deleted_at = $3, moved_to = $4 where id = $2 and agency_id = $1`, [agencyId, old.id, at, into]);
  }
}

const canonical = (value: unknown): string => JSON.stringify(value, (_key, v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v as Record<string, unknown>).filter(([, x]) => x !== undefined).sort(([a], [b]) => a.localeCompare(b))) : v));

/** Brings ready-made reports and dashboards the agency never changed up to the current library. A report someone
 *  saved again (more than its first version) or a dashboard someone edited keeps the agency's own version. */
async function refreshUntouched(agencyId: string, live: Map<string, string>, at: Date): Promise<void> {
  const untouched = await query<{ id: string; library_key: string; definition: unknown; name: string }>(
    `select r.id, r.library_key, r.name, r.definition from report r where r.agency_id = $1 and r.deleted_at is null and r.library_key is not null
        and ${UNTOUCHED}`, [agencyId]);
  const packs = LIBRARY_PACKS.map((p) => ({ ...p, definition: packDefinition(p, live), audience: undefined }));
  for (const row of untouched) {
    const item = LIBRARY_REPORTS.find((r) => r.key === row.library_key) ?? packs.find((p) => p.key === row.library_key);
    // Stored definitions come back from jsonb with keys reordered, so compare with keys sorted.
    if (!item || (canonical(item.definition) === canonical(row.definition) && item.name === row.name)) continue;
    await query(`update report set definition = $2, updated_at = $3, name = $4, description = $5, audience = $6, outside_sharing = $6 = 'outside', version = version + 1 where id = $1`, [row.id, JSON.stringify(item.definition), at, item.name, item.description, item.audience ?? 'internal']);
    await query(`insert into report_version (agency_id, report_id, version, name, description, definition, note, saved_by, saved_by_name, saved_at) values ($1,$2,(select coalesce(max(version), 0) + 1 from report_version where report_id = $2),$3,$4,$5,'Ready-made report updated',null,'SupportSync',$6)`,
      [agencyId, row.id, item.name, item.description, JSON.stringify(item.definition), at]);
  }
  const boards = await query<{ id: string; library_key: string }>(
    `select id, library_key from dashboard where agency_id = $1 and deleted_at is null and library_key is not null and updated_at = created_at`, [agencyId]);
  for (const row of boards) {
    const board = LIBRARY_DASHBOARDS.find((b) => b.key === row.library_key);
    if (!board) continue;
    const widgets = board.definition.widgets.map((widget) => (widget.libraryKey ? { ...widget, reportId: live.get(widget.libraryKey) } : widget)).filter((widget) => !widget.libraryKey || widget.reportId);
    await query(`update dashboard set definition = $2, name = $3, description = $4 where id = $1`, [row.id, JSON.stringify({ ...board.definition, widgets }), board.name, board.description]);
  }
}

/** Installs the library the first time an agency opens Reports or Home. */
/** Whether this dashboard is the one the role comes with, and not one that somebody chose for it. */
export const shippedFor = (key: string | null, role: string): boolean => LIBRARY_DASHBOARDS.some((b) => b.key === key && b.roles.includes(role));

/** A ready-made dashboard as this agency gets it: its widgets point at the agency's own copies of the ready-made reports. */
export async function shippedDashboard(agencyId: string, key: string): Promise<{ name: string; description: string; definition: DashboardDefinition } | null> {
  const board = LIBRARY_DASHBOARDS.find((b) => b.key === key); if (!board) return null;
  const live = new Map((await query<{ id: string; library_key: string }>(`select id, library_key from report where agency_id = $1 and deleted_at is null and library_key is not null`, [agencyId])).map((r) => [r.library_key, r.id]));
  return { name: board.name, description: board.description, definition: { ...board.definition, widgets: board.definition.widgets.map((w) => (w.libraryKey ? { ...w, reportId: live.get(w.libraryKey) } : w)).filter((w) => !w.libraryKey || w.reportId) } };
}

export async function ensureLibrary(ctx: Ctx): Promise<void> {
  const settings = await getSettings(ctx.agency.id);
  if (settings.libraryVersion >= LIBRARY_VERSION) return;
  await installLibrary(ctx.agency.id, null);
}
