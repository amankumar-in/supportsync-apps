// Ready-made reports that ask the same question in another way are one report with named views. A view keeps its own definition, name and id, so a favorite, a dashboard,
// a schedule or a link that was made on it goes on working and shows the same figures. The Reports page lists the report; its views are on its page and in the search.
// Precedent: Salesforce list views and saved views of a Looker report.
import type { LibraryReport } from './library-parts.js';

interface Family { /** The report that is listed. */ of: string; /** What its own cut is called in the list of views. */ first: string; views: Array<[key: string, label: string]>; name?: string; description?: string }

export const FAMILIES: Family[] = [
  { of: 'outreach_summary', first: 'By staff member', name: 'Outreach summary', views: [['outreach_by_care_manager', 'By care manager'], ['outreach_attempts_success', 'By method'], ['outreach_by_outcome', 'By outcome']] },
  { of: 'referrals_by_organization', first: 'All figures', views: [['partner_leaderboard', 'Leaderboard']] },
  { of: 'referrals_by_source', first: 'By source', name: 'Referrals received', views: [['referrals_by_program', 'By program']] },
  { of: 'leads_and_referrals_sent', first: 'By service', name: 'Referrals sent', description: 'Outgoing referrals: accepted, days to acceptance, service received and still open.', views: [['referrals_sent_by_need', 'By need'], ['referrals_sent_by_organization', 'By organization']] },
  { of: 'referral_loops_open', first: 'Received', views: [['sent_loops_open', 'Sent']] },
  { of: 'referral_loop_results', first: 'Received', views: [['sent_loops_closed', 'Sent']] },
  { of: 'service_intensity', first: 'All enrolled members', views: [['members_without_contact', 'Without a contact']] },
  { of: 'plan_forms_by_status', first: 'All forms', views: [['plan_forms_waiting', 'Waiting for the plan']] },
  { of: 'outcomes_by_program', first: 'By program', views: [['closure_reasons', 'By reason']] },
  { of: 'members_by_age_band', first: 'By age', name: 'Members by demographics', description: 'Active members by age, county, gender identity, housing status, language, race and ethnicity.',
    views: [['members_by_county', 'By county'], ['members_by_gender', 'By gender identity and age'], ['members_by_housing', 'By housing status'], ['members_by_language', 'By language'], ['members_by_race', 'By race and ethnicity']] },
  { of: 'ar_aging', first: 'By payer', views: [['ar_aging_by_procedure', 'By service code'], ['ar_aging_by_contract', 'By contract'], ['ar_aging_by_program', 'By program'], ['ar_aging_by_staff', 'By provider'], ['ar_aging_by_class', 'By financial class'], ['ar_aging_from_sent', 'By payer, from the day sent']] },
  { of: 'ar_summary', first: 'By payer', views: [['ar_summary_by_month', 'By month'], ['ar_summary_by_site', 'By site'], ['ar_summary_by_provider', 'By provider'], ['ar_summary_posted', 'By posting month'], ['ar_summary_with_credits', 'With payer credits']] },
  { of: 'days_to_payment', first: 'From sending, by payer', views: [['days_to_payment_by_month', 'From receipt, by month']] },
  { of: 'daily_payments', first: 'By day', name: 'Money received', description: 'Money posted from payers and members, less recoupments and refunds.', views: [['cash_flow', 'By month'], ['payer_payments_received', 'From payers, by method'], ['payment_detail', 'Every entry']] },
  { of: 'daily_reconciliation', first: 'By day', views: [['reconciliation_by_site', 'By site']] },
  { of: 'daily_charges', first: 'By date of service', views: [['daily_charges_entered', 'By date entered']] },
  { of: 'deposit_slip_members', first: 'Member payments', name: 'Deposit slips', description: 'Payments of the week by day and method, with check numbers, for the bank.', views: [['deposit_slip_payers', 'Payer payments'], ['deposit_slip_both', 'Both']] },
  { of: 'payer_credits', first: 'From payers', name: 'Unapplied credits', description: 'Money from payers and members that is on no charge yet.', views: [['member_credits', 'From members']] },
  { of: 'ar_detail', first: 'Open balance', views: [['ar_detail_all', 'Zero balances included'], ['ar_detail_unpaid', 'No payer payment'], ['ar_detail_members', 'Billed to members']] },
  { of: 'balances_by_member', first: 'All open', views: [['balances_denied', 'Denied only'], ['balances_unpaid', 'No payer payment']] },
  { of: 'follow_up_aging', first: 'By payer', views: [['follow_up_by_provider', 'By provider'], ['follow_up_denials', 'Denials only']] },
  { of: 'diagnosis_utilization', first: 'Primary diagnosis', views: [['diagnosis_by_position', 'By position']] },
  { of: 'care_plan_reviews', first: 'Due and overdue', name: 'Care plan reviews', views: [['care_plan_reviews_on_time', 'Reviewed on time']] },
  { of: 'plan_forms_rejected', first: 'By form', views: [['plan_forms_rejected_why', 'By reason']] },
  { of: 'plan_forms_due', first: 'Due and overdue', views: [['plan_forms_on_time', 'Sent on time']] },
  { of: 'top_denial_reasons', first: 'Denials and rejections', views: [['denials_by_code', 'Denials, by payer code'], ['denials_by_payer', 'Denials, by payer'], ['rejection_analysis', 'Rejections, by cause'], ['rejections_by_attempt', 'Rejections, by attempt']] },
  { of: 'procedure_utilization', first: 'By service code', views: [['procedure_by_modifier', 'By code and modifier'], ['procedure_by_staff', 'By staff member'], ['procedure_by_site', 'By site'], ['procedure_by_payer', 'By payer'], ['drug_code_use', 'By drug code']] },
  { of: 'services_per_staff', first: 'Notes and time', views: [['billable_units_per_staff_week', 'Billable units by week']] },
  { of: 'first_pass_rate', first: 'Without a rejection, denial or correction', views: [['clean_claim_rate', 'Without a rejection']] },
  { of: 'appointments_by_site', first: 'By site and staff member', name: 'Appointments', views: [['appointments_by_type_status', 'By type and status'], ['appointments_kept_missed', 'Kept and missed by staff member']] },
  { of: 'missed_by_type', first: 'Missed, by type', name: 'Missed and canceled appointments', description: 'Which appointments did not take place, and why.', views: [['missed_reasons', 'Missed, by reason'], ['cancellation_reasons', 'Canceled, by reason']] },
  { of: 'notes_signed_on_time', first: 'Signatures', views: [['cosign_turnaround', 'Co-signatures']] },
  { of: 'unsigned_notes_aging', first: 'All unsigned notes', views: [['cosign_waiting', 'Waiting for a co-signature']] },
  { of: 'training_status', first: 'Completed and overdue', views: [['training_on_time', 'Completed on time'], ['training_before_contact', 'Before the first member contact']] },
  { of: 'source_roi_by_campaign', first: 'By campaign', name: 'Lead sources and campaigns', views: [['leads_by_source', 'By source']] },
];

/** Reports whose name covers all their views, so that the name alone does not say which one it is. */
export const NAMED_WIDER = new Set(FAMILIES.filter((f) => f.name).map((f) => f.of));

/** Reports of earlier editions that nobody acts on. They are not installed any more, and an agency that never used one finds it under Archived. */
// booked_hours: Booked and available time has the hours week by week and counts repeating appointments date by date, which a report over records cannot.
export const RETIRED = ['task_activity_counts', 'blood_pressure', 'booked_hours'];

/** A retired report that is still on file where somebody uses it, and counts wrongly: its files and messages say so and lead to what counts right. */
export const MISCOUNTS: Record<string, { words: string; to: string }> = { booked_hours: { words: 'Repeating and all-day appointments are not counted correctly in this report. Use Booked and available time.', to: '/reports/booked-time' } };

/** Quarterly and annual were the same pack for another period. */
export const JOINED_PACKS: Array<{ key: string; into: string; period: string }> = [{ key: 'pack_quarterly', into: 'pack_monthly', period: 'last_quarter' }, { key: 'pack_annual', into: 'pack_monthly', period: 'last_year' }];

/** The library with every report told what it is a view of. Families stand together, the listed report first. */
export function withViews(reports: LibraryReport[]): LibraryReport[] {
  const byKey = new Map(reports.filter((r) => !RETIRED.includes(r.key)).map((r) => [r.key, r]));
  for (const family of FAMILIES) {
    const lead = byKey.get(family.of)!; byKey.set(lead.key, { ...lead, formerly: family.name ? lead.name : undefined, name: family.name ?? lead.name, description: family.description ?? lead.description, viewName: family.first });
    family.views.forEach(([key, label], i) => { byKey.set(key, { ...byKey.get(key)!, viewOf: family.of, viewName: label, viewPos: i + 1 }); });
  }
  return [...byKey.values()];
}
