// Clinical documentation: forms and screening tools, form responses and assessments, care plans,
// the health record (problems, medications, allergies, vitals, immunizations, hospital stays, labs),
// consents and the disclosure log, referrals out, group sessions and supervision.
// The workflows on top of these records live in modules/clinical and routes/clinical.ts.
import { keepConsentClosed } from '../modules/documents/said-alone.js';
import type { Ctx } from '../lib/context.js';
import { MEMBER_WIDE } from './consent-types.js';
import { staffWitness, verbalAccepted } from '../modules/consents/verbal.js';
import { randomUUID } from 'node:crypto';
import { openTags } from '../db/scope.js';
import { now } from '../lib/clock.js';
import { badRequest, fieldError } from '../lib/errors.js';
import { rewritten } from '../platform/signed.js';
import { defineObject, definePicklist as list } from '../platform/registry.js';
import type { HookContext } from '../platform/types.js';
import { authorityFor, helperProblem, type HelperFacts, type MemberFacts } from '../modules/documents/who-signs.js';
import { rules as minorRules } from '../modules/documents/minor-rules.js';
import { checkDefinition, type FormDefinition } from '../modules/clinical/forms-eval.js';
import {
  addDays, ageOn, ascmiForms, ascmiProblems, bmi, consentExpiry, consentStatus, dayIn, isAscmi, isDay, resolveClinicalSettings, revocationEffective, NOT_NOW, saysNoNeed, toDay,
  type ClinicalSettings, type ConsentFacts,
} from '../modules/clinical/rules.js';
import { area, bool, date, datetime, email, json, money, multi, num, phone, pick, ref, tags, text, time, user } from './helpers.js';

/**
 * Marks a save made by the clinical module's own workflows (sign, approve, publish). A symbol cannot
 * arrive in a request body, so the generic record routes can never set it.
 */
export const SYSTEM_WRITE = Symbol.for('supportsync.system_write');
export const isSystemWrite = (next: Record<string, unknown>) => (next as Record<symbol, unknown>)[SYSTEM_WRITE] === true;

const c = (value: string, label: string, color?: string, closed?: boolean) => ({ value, label, color, closed });

async function agencyFacts(ctx: HookContext): Promise<{ timezone: string; settings: ClinicalSettings }> {
  const rows = await ctx.query<{ timezone: string; settings: Record<string, unknown> }>(`select timezone, settings from agency where id = $1`, [ctx.agencyId]);
  return { timezone: rows[0]?.timezone ?? 'America/Los_Angeles', settings: resolveClinicalSettings(rows[0]?.settings) };
}
const AFTER_SIGNING = new Set(['ended_on', 'ended_reason', 'superseded_on', 'superseded_by_id', 'guardianship_changed_on', 'reminder_on', 'reminder_task_id', 'notes', 'owner_id', 'sensitive_tags']);

const SENT_WITH = new Set(['member_id', 'episode_id', 'service', 'service_detail', 'organization_id', 'organization_name', 'reason', 'what_was_sent', 'shared_kinds']);

const changed = (next: Record<string, unknown>, existing: Record<string, unknown>, allowed: Set<string>) =>
  Object.keys(next).filter((k) => !allowed.has(k) && JSON.stringify(next[k] ?? null) !== JSON.stringify(existing[k] ?? null));

/** The engine saves read-only defaults (status, "entered by") only for record types that have a save hook. */
const keepDefaults = () => {};

// ----- Dropdown lists -----
list('form_category', 'Form category', [c('note_template', 'Note template'), c('instrument', 'Screening tool'), c('assessment', 'Assessment'), c('consent', 'Consent'), c('intake', 'Intake'), c('other', 'Other')]);
list('form_status', 'Form status', [c('draft', 'Draft', 'default'), c('published', 'Published', 'green'), c('retired', 'Retired', 'default', true)], true);
list('form_filler', 'Completed by', [c('staff', 'Staff'), c('member', 'Member (through a link)')], true);
list('form_license_status', 'License status', [c('public_domain', 'Public domain'), c('free_with_attribution', 'Free to use with credit'), c('permission_needed', 'Permission needed', 'red'), c('government_form', 'Government form'), c('agency_owned', 'Our own form'), c('not_recorded', 'License not recorded', 'red')], true);
list('form_response_status', 'Response status', [c('draft', 'In progress', 'default'), c('completed', 'Completed', 'blue'), c('signed', 'Signed', 'green'), c('amended', 'Amended', 'cyan')], true);
list('form_answer_source', 'Answers given', [c('in_person', 'In person'), c('phone', 'By phone'), c('video', 'By video'), c('paper', 'From paper')], true);
list('form_signature_status', 'Signature', [c('waiting', 'Waiting for signature', 'gold'), c('signed', 'Signed', 'green'), c('declined', 'Declined', 'orange')], true);
list('form_packet_status', 'Packet status', [c('active', 'Active', 'green'), c('retired', 'Retired', 'default', true)], true);
list('form_assignment_status', 'Assignment status', [c('open', 'Open', 'gold'), c('done', 'Done', 'green', true), c('cancelled', 'Canceled', 'default', true)], true);
list('form_fill_source', 'Completed by', [c('staff', 'Staff'), c('member', 'Member'), c('staff_assisted', 'Staff with the member')], true);
list('signature_meaning', 'Meaning of a signature', [c('author', 'Author'), c('reviewer', 'Reviewer'), c('approver', 'Approver')], true);
list('review_state', 'Review', [c('not_needed', 'Not needed', 'default'), c('pending', 'Pending review', 'gold'), c('approved', 'Approved', 'green'), c('returned', 'Returned for changes', 'orange')], true);
list('review_item_type', 'Review type', [c('cosign', 'Note co-signature'), c('assessment', 'Assessment'), c('care_plan', 'Care plan'), c('screening_override', 'Screening score override'), c('closure_request', 'Closure request'), c('unable_to_reach', 'Unable-to-reach proposal'), c('reauthorization', 'Reauthorization packet'), c('other', 'Other')]);
list('review_item_status', 'Review status', [c('pending', 'Pending', 'gold'), c('approved', 'Approved', 'green', true), c('returned', 'Returned for changes', 'orange', true), c('cancelled', 'Canceled', 'default', true)], true);
list('encounter_status', 'Encounter status', [c('completed', 'Completed', 'green'), c('attempted', 'Attempted, not reached', 'gold'), c('no_show', 'No-show', 'orange'), c('cancelled', 'Canceled', 'default'), c('absent', 'Absent', 'default'), c('excused', 'Excused', 'default'), c('failed', 'Failed', 'red')], true);
list('note_restriction_reason', 'Restriction reason', [c('part2', 'Substance use treatment record (42 CFR Part 2)'), c('minor_consent', 'Service a minor consented to'), c('safety', 'Safety'), c('county_service', 'Counseling or group for a county'), c('other', 'Other')]);
list('group_attendance_status', 'Attendance', [c('attended', 'Attended', 'green'), c('late', 'Arrived late', 'gold'), c('left_early', 'Left early', 'gold'), c('absent', 'Absent', 'default'), c('no_show', 'No-show', 'orange'), c('excused', 'Excused', 'default')], true);
list('group_session_status', 'Session status', [c('draft', 'Draft', 'default'), c('notes_created', 'Notes created', 'green')], true);

list('care_plan_status', 'Care plan status', [c('draft', 'Draft', 'default'), c('in_review', 'Pending approval', 'gold'), c('returned', 'Returned for changes', 'orange'), c('active', 'Approved and active', 'green'), c('superseded', 'Replaced by a newer version', 'default', true), c('closed', 'Closed', 'default', true)], true);
list('care_domain', 'Care domain', [
  c('physical_developmental', 'Physical and developmental health'), c('mental_health', 'Mental health'), c('dementia', 'Dementia'), c('substance_use', 'Substance use disorder'),
  c('ltss', 'Long-term services and supports'), c('oral_health', 'Oral health'), c('palliative', 'Palliative care'), c('community_social', 'Community-based and social services'), c('housing', 'Housing'),
  c('food', 'Food'), c('transportation', 'Transportation'), c('income_benefits', 'Income and benefits'), c('legal', 'Legal'), c('social_supports', 'Social supports'), c('functional', 'Daily living'),
  c('medications', 'Medications'), c('cognitive', 'Memory and thinking'), c('safety', 'Safety'), c('caregiver', 'Caregiver'), c('education_employment', 'Education and work'), c('other', 'Other'),
]);
list('goal_status', 'Goal status', [c('not_started', 'Not started', 'default'), c('in_progress', 'In progress', 'blue'), c('on_hold', 'On hold', 'gold'), c('met', 'Met', 'green', true), c('partly_met', 'Partly met', 'cyan'), c('not_met', 'Not met', 'orange'), c('discontinued', 'Discontinued', 'default', true)]);
list('intervention_status', 'Action status', [c('planned', 'Planned', 'default'), c('in_progress', 'In progress', 'blue'), c('done', 'Done', 'green', true), c('cancelled', 'Canceled', 'default', true)]);
list('need_status', 'Need status', [c('open', 'Open', 'gold'), c('working', 'Being worked on', 'blue'), c('resolved', 'Resolved', 'green', true), c('not_now', 'Member does not want help now', 'default')]);
list('action_service_type', 'Action service type', [c('coordination', 'Care coordination'), c('education', 'Health education'), c('referral', 'Referral or warm handoff'), c('accompany', 'Going along to a visit'), c('application', 'Help with an application'), c('support', 'Support and coaching'), c('transport', 'Transportation'), c('treatment', 'Treatment by a provider'), c('other', 'Other')]);
list('action_frequency', 'Action frequency', [c('once', 'Once'), c('daily', 'Daily'), c('weekly', 'Weekly'), c('every_2_weeks', 'Every 2 weeks'), c('monthly', 'Monthly'), c('every_3_months', 'Every 3 months'), c('as_needed', 'As needed'), c('after_stay', 'After each hospital stay')]);
list('action_duration', 'Action duration', [c('one_time', 'One time'), c('30_days', '30 days'), c('60_days', '60 days'), c('90_days', '90 days'), c('6_months', '6 months'), c('until_met', 'Until the goal is met')]);
list('signature_decline_reason', 'Reason for no signature', [c('declined', 'Member declined to sign'), c('unable', 'Member is not able to sign'), c('verbal', 'Member agreed but did not sign'), c('not_reached', 'Member could not be reached'), c('other', 'Other')]);
list('flex_fund_category', 'Flexible funds category', [c('housing', 'Housing or deposit'), c('utilities', 'Utilities'), c('food', 'Food'), c('transportation', 'Transportation'), c('clothing', 'Clothing or household items'), c('health', 'Health or medical items'), c('documents', 'Identification or documents'), c('other', 'Other')]);
list('flex_fund_status', 'Flexible funds status', [c('requested', 'Waiting for approval', 'gold'), c('approved', 'Approved', 'blue'), c('declined', 'Declined', 'default', true), c('paid', 'Paid', 'green', true)], true);
list('responsible_type', 'Responsible party', [c('member', 'Member'), c('staff', 'Staff'), c('family', 'Family or helper'), c('outside_provider', 'Outside provider')], true);
list('participation_method', 'Participation method', [c('in_person', 'In person'), c('phone', 'Phone'), c('video', 'Video'), c('not_present', 'Did not take part')]);
list('care_team_kind', 'Care team member type', [c('internal', 'Our staff'), c('outside', 'Outside provider or supporter')], true);
list('care_team_role', 'Care team role', ['Lead care manager', 'Care manager', 'Supervisor', 'Clinician', 'Primary care provider', 'Behavioral health provider', 'Psychiatrist', 'Specialist', 'Housing provider', 'Probation or parole contact', 'Social worker', 'Family supporter', 'Caregiver', 'Pharmacy', 'Health plan contact', 'School contact', 'Other']);
list('sharing_basis', 'Sharing basis', [c('treatment', 'Treatment, payment or care coordination'), c('ascmi', 'ASCMI consent on file'), c('release', 'Signed release of information'), c('member_present', 'Member present and agreed'), c('none', 'No basis recorded: do not share', 'red')]);
list('plan_template_kind', 'Template type', [c('goal', 'Goal'), c('intervention', 'Action')], true);

list('health_history_kind', 'History type', [c('procedure', 'Surgery or procedure'), c('family', 'Family history'), c('social', 'Social history')], true);
list('family_relationship', 'Relative', ['Mother', 'Father', 'Sister', 'Brother', 'Daughter', 'Son', 'Maternal grandmother', 'Maternal grandfather', 'Paternal grandmother', 'Paternal grandfather', 'Maternal aunt', 'Maternal uncle', 'Paternal aunt', 'Paternal uncle', 'Other relative', 'Unknown (adopted)']);
list('social_history_topic', 'Social history topic', ['Tobacco use', 'Vaping', 'Alcohol use', 'Drug use', 'Employment', 'Education', 'Living situation', 'Relationships and support', 'Diet and exercise', 'Military service', 'Religion or culture', 'Other']);
list('social_history_status', 'Status', [c('current', 'Current'), c('former', 'Former'), c('never', 'Never'), c('unknown', 'Unknown')], true);
list('sticky_note_category', 'Member note category', [c('contact', 'Contact'), c('access', 'Access and visits'), c('billing', 'Billing'), c('benefits', 'Benefits'), c('safety', 'Safety'), c('legal', 'Legal'), c('communication', 'Communication need'), c('other', 'Other')]);
list('sticky_note_visibility', 'Shown to', [c('staff', 'All staff'), c('me', 'Only the writer')], true);
list('diagnosis_kind', 'Type', [c('diagnosis', 'Diagnosis'), c('problem', 'Problem'), c('social_need', 'Social need (Z code)')]);
list('diagnosis_status', 'Status', [c('active', 'Active', 'blue'), c('resolved', 'Resolved', 'green', true), c('ruled_out', 'Ruled out', 'default', true), c('entered_in_error', 'Entered in error', 'red', true)], true);
list('med_status', 'Medication status', [c('active', 'Taking', 'green'), c('on_hold', 'On hold', 'gold'), c('stopped', 'Stopped', 'default', true), c('entered_in_error', 'Entered in error', 'red', true)], true);
list('med_route', 'Route', ['By mouth', 'Under the tongue', 'Injection', 'Into a vein', 'On the skin', 'Patch', 'Inhaled', 'Nasal', 'Eye', 'Ear', 'Rectal', 'Vaginal', 'Other']);
list('med_obtained', 'Prescribed or bought', [c('here', 'Prescribed here'), c('outside', 'Prescribed elsewhere'), c('otc', 'Over the counter')], true);
list('med_stop_reason', 'Medication stop reason', [c('completed', 'Treatment completed'), c('prescriber', 'Stopped by the prescriber'), c('replaced', 'Replaced by another medication'), c('side_effect', 'Side effect'), c('allergy', 'Allergic reaction'), c('not_working', 'Not working'), c('member_choice', 'Member chose to stop'), c('cost', 'Cost or coverage'), c('other', 'Other')]);
list('med_adherence', 'Adherence', [c('yes', 'Yes', 'green'), c('sometimes', 'Sometimes misses', 'gold'), c('no', 'Not taking', 'red'), c('unknown', 'Not known', 'default')]);
list('med_source', 'Source of information', [c('member', 'Member reported'), c('family', 'Family or helper'), c('prescriber', 'Prescriber'), c('pharmacy', 'Pharmacy'), c('discharge_summary', 'Discharge papers'), c('plan', 'Health plan record'), c('bottle', 'Medication bottle seen'), c('outside_record', 'Outside record'), c('other', 'Other')]);
list('med_rec_action', 'Reconciliation decision', [c('continue', 'Continue'), c('change', 'Changed'), c('stop', 'Stopped'), c('new', 'New'), c('clarify', 'Needs the prescriber')], true);
list('allergy_type', 'Allergy type', ['Medication', 'Food', 'Environmental', 'Latex', 'Other']);
list('allergy_severity', 'Severity', [c('mild', 'Mild', 'default'), c('moderate', 'Moderate', 'gold'), c('severe', 'Severe', 'orange'), c('life_threatening', 'Life-threatening', 'red'), c('unknown', 'Not known', 'default')]);
list('allergy_status', 'Status', [c('active', 'Active', 'red'), c('inactive', 'No longer active', 'default', true), c('entered_in_error', 'Entered in error', 'default', true)], true);
list('vaccine_route', 'Vaccine route', [c('im', 'Intramuscular'), c('sc', 'Subcutaneous'), c('id', 'Intradermal'), c('nasal', 'Nasal'), c('oral', 'Oral'), c('percutaneous', 'Percutaneous')], true);
list('vaccine_body_site', 'Vaccine body site', [c('LD', 'Left deltoid'), c('RD', 'Right deltoid'), c('LA', 'Left arm'), c('RA', 'Right arm'), c('LT', 'Left thigh'), c('RT', 'Right thigh'), c('LVL', 'Left vastus lateralis'), c('RVL', 'Right vastus lateralis'), c('LG', 'Left gluteus medius'), c('RG', 'Right gluteus medius'), c('LLFA', 'Left lower forearm'), c('RLFA', 'Right lower forearm')], true);
list('vaccine_eligibility', 'Vaccine eligibility', [c('V01', 'Not VFC eligible'), c('V02', 'VFC eligible, Medi-Cal'), c('V03', 'VFC eligible, uninsured'), c('V04', 'VFC eligible, American Indian or Alaska Native'), c('V05', 'VFC eligible, underinsured'), c('V23', '317 funded'), c('CAA01', 'State General Fund vaccine')], true);
list('vaccine_unit', 'Dose unit', [c('mL', 'mL'), c('mg', 'mg'), c('mcg', 'mcg'), c('kit', 'kit')], true);
list('vaccine_declined_by', 'Declined by', [c('member', 'Member'), c('parent', 'Parent or guardian')], true);
list('immunization_status', 'Status', [c('given', 'Given', 'green'), c('reported', 'Reported by member', 'blue'), c('declined', 'Declined', 'orange'), c('due', 'Due', 'gold')]);
list('transition_type', 'Event type', [c('ed_visit', 'Emergency department visit'), c('hospital_admission', 'Hospital stay'), c('psychiatric_admission', 'Psychiatric hospital stay'), c('snf', 'Skilled nursing stay'), c('residential_treatment', 'Residential treatment'), c('custody_release', 'Release from custody'), c('housing_change', 'Housing change'),
  c('plan_change', 'Change of health plan'), c('coverage_loss', 'Loss of coverage'), c('moved_away', 'Move out of the area'), c('incarceration', 'Went into custody'), c('provider_change', 'New ECM provider'), c('death', 'Death'), c('other', 'Other')]);
list('case_decision', 'Case after a transition', [c('continues', 'Services continue', 'green'), c('ends', 'Services end here', 'orange')], true);
list('transition_status', 'Transition status', [c('open', 'Open', 'blue'), c('closed', 'Closed', 'default', true)], true);
list('transition_early_end', 'Reason', [c('died', 'Member died'), c('declined', 'Member declined further support'), c('changed', 'Member changed plan or provider'), c('error', 'Recorded in error')], true);
list('care_path', 'Care path', [c('review', 'Needs review', 'gold'), c('high', 'High risk', 'red'), c('lower', 'Lower risk', 'blue'), c('maternal_high', 'High intensity', 'red'), c('maternal_moderate', 'Moderate intensity', 'blue')], true);
list('yes_no_unknown', 'Answer', [c('yes', 'Yes'), c('no', 'No'), c('unknown', 'Not known')], true);
list('contact_purpose', 'Purpose', [c('member', 'Contact with the member'), c('visit', 'Provider visit')], true);
list('transition_contact_outcome', 'Outcome', [c('member', 'Spoke with the member', 'green'), c('representative', 'Spoke with the parent, guardian or representative', 'green'), c('someone_else', 'Spoke with someone else'), c('voicemail', 'Left a voicemail'), c('message', 'Sent a message'), c('no_answer', 'No answer'), c('declined', 'Member declined', 'orange'),
  c('completed', 'Visit completed', 'green'), c('booked', 'Visit booked', 'blue'), c('missed', 'Visit missed', 'red'), c('cancelled', 'Visit canceled')], true);
list('transition_contact_method', 'Contact method', [c('in_person', 'In person'), c('phone', 'Phone'), c('video', 'Video'), c('text', 'Text or email'), c('mail', 'Mail')], true);
list('visit_provider_role', 'Provider', [c('physician', 'Physician who can prescribe'), c('advanced_practice', 'Nurse practitioner, physician assistant or midwife'), c('other', 'Other provider')], true);
list('pregnancy_outcome', 'Outcome', [c('birth', 'Live birth'), c('loss', 'Pregnancy loss'), c('ended', 'Pregnancy ended'), c('not_shared', 'Member prefers not to say')], true);
list('transition_source', 'Source', [c('staff', 'Staff'), c('member', 'Member'), c('care_partner', 'Care partner'), c('plan', 'Health plan record'), c('facility', 'Facility')]);
list('lab_flag', 'Result flag', [c('normal', 'Normal', 'green'), c('low', 'Low', 'gold'), c('high', 'High', 'gold'), c('critical', 'Critical', 'red'), c('abnormal', 'Abnormal', 'orange'), c('unknown', 'Not flagged', 'default')]);

list('consent_type', 'Consent type', [
  c('ascmi_ab133', 'ASCMI, AB 133 form (DHCS 0303)'), c('ascmi_non_ab133', 'ASCMI, Non-AB 133 form (DHCS 0309)'), c('release_of_information', 'Release of information'),
  c('privacy_notice', 'Notice of privacy practices'), c('services', 'Consent for services'), c('telehealth_video', 'Telehealth by video'), c('telehealth_audio', 'Telehealth by phone'),
  c('recording', 'Recording'), c('ai_assistance', 'AI assistance'), c('text_messaging', 'Text messages'), c('photo', 'Photo'), c('medication_history', 'Medication history from pharmacies'), c('part2_own', 'Member’s own permission for substance use information'), c('electronic_records', 'Electronic records and signatures'), c('other', 'Other'),
]);
list('consent_method', 'Signature method', [c('written', 'Paper form (scanned)'), c('electronic', 'Electronic signature'), c('verbal', 'Recorded verbal consent')], true);
list('consent_status', 'Consent status', [c('not_signed', 'Not on file', 'default'), c('declined', 'Declined', 'orange'), c('active', 'Active', 'green'), c('expiring', 'Ending soon', 'gold'), c('expired', 'Expired', 'red', true), c('revoked', 'Revoked', 'red', true), c('superseded', 'Replaced', 'default', true), c('ended', 'Ended', 'default', true)], true);
list('consent_signer', 'Signers', [c('member', 'Member'), c('representative', 'Parent, guardian or legal representative')], true);
list('ascmi_contact_choice', 'Contact preference', ['Text and phone call', 'Text only', 'Phone call only', 'No'].map((v) => ({ value: v, label: v })), true);
list('disclosure_category', 'Information category', [
  c('general_medical', 'Medical information'), c('health_insurance', 'Health insurance information'), c('mental_health', 'Mental health information'), c('sud_part2', 'Substance use treatment records (Part 2)'),
  c('sud_other', 'Substance use information not under Part 2'), c('housing', 'Housing information'), c('idd', 'Intellectual and developmental disability information'), c('hiv', 'HIV test results'),
  c('genetic', 'Genetic test results'), c('criminal_legal', 'Criminal legal information'), c('minor_consent_service', 'Service a minor consented to'), c('reproductive_health', 'Reproductive health'), c('gender_affirming_care', 'Gender-affirming care'),
], true);
list('disclosure_purpose', 'Purpose', [c('care_coordination', 'Care coordination'), c('treatment', 'Treatment'), c('payment', 'Payment'), c('operations', 'Health care operations'), c('member_request', 'Member asked'), c('legal', 'Required by law'), c('mistake', 'Sent by mistake'), c('other', 'Other')]);
list('disclosure_basis', 'Legal basis', [c('ascmi_permission', 'ASCMI permission'), c('ab133', 'AB 133 (no extra consent needed)'), c('treatment_payment_operations', 'Treatment, payment, operations'), c('release_of_information', 'Signed release'), c('required_by_law', 'Required by law'), c('member_request', 'Member’s own request'), c('none', 'None')], true);
list('share_route', 'Submission method', ['Secure link', 'Secure message', 'Fax', 'Secure email', 'Plan portal', 'Phone', 'In person', 'Mail', 'Health information exchange', 'Member website', 'Other']);

list('referral_out_service', 'Service', ['Housing navigation', 'Housing deposits', 'Tenancy services', 'Recuperative care', 'Medically tailored meals', 'Food assistance', 'Transportation', 'Primary care', 'Mental health services', 'Substance use treatment', 'Dental', 'Vision', 'Benefits enrollment', 'Legal aid', 'In-home supportive services', 'Personal care', 'Respite', 'Employment', 'Education', 'Child care', 'Domestic violence services', 'Sobering center', 'Case management', 'Other']);
/** A referral, or a way the member is handed over to another service while the case here goes on (PROG-233). */
list('referral_handover', 'Kind', [c('referral', 'Referral'), c('transfer', 'Transfer'), c('warm_handoff', 'Warm handoff'), c('crisis_escalation', 'Crisis escalation')], true);
list('referral_loop_status', 'Referral status', [c('pending', 'Pending', 'default'), c('accepted', 'Accepted', 'blue'), c('declined', 'Declined', 'orange'), c('outreach_initiated', 'Outreach Initiated', 'cyan'), c('loop_closed', 'Referral Loop Closed', 'green', true)], true);
list('referral_loop_closure', 'Loop closure reason', [c('1', '1 Services Received'), c('2', '2 Service Provider Declined'), c('3', '3 Unable to Reach Member'), c('4', '4 Member No Longer Eligible for Services'), c('5', '5 Member No Longer Needs Services or Declines Services'), c('6', '6 Other'), c('7', '7 Authorization Denied (plan only)')], true);
// Where a referral stands that no health plan tracks. An agency renames, reorders, adds and hides these; `closed` ends the referral, `required` is what a person is asked for on the way in (EXCH-158).
list('referral_out_status', 'Status', [c('draft', 'Draft', 'default'), c('sent', 'Sent', 'blue'), c('needs_action', 'Needs action', 'gold'), c('in_review', 'In review', 'blue'), c('accepted', 'Accepted', 'green'), { ...c('declined', 'Declined', 'orange'), required: ['decline_reason'] }, c('service_scheduled', 'Service scheduled', 'blue'), c('service_provided', 'Service provided', 'green'),
  { ...c('closed_resolved', 'Closed, resolved', 'default', true), outcome: 'won' as const }, { ...c('closed_unresolved', 'Closed, unresolved', 'default', true), outcome: 'lost' as const, required: ['outcome'] }]);
// The plan's own answer about an authorization (DHCS Community Supports file guidance, codes 1 to 4).
list('plan_auth_status', 'Authorization status', [c('approved', 'Approved', 'green'), c('under_review', 'Under Review', 'blue'), c('more_information', 'Need Additional Information from Referral Source', 'gold'), c('denied', 'Denied', 'red')], true);
list('referral_network', 'External referral network', [c('unite_us', 'Unite Us'), c('findhelp', 'findhelp'), c('211', '211'), c('other', 'Other network')]);
list('answer_source', 'Recorded by', [c('staff', 'Staff'), c('receiver', 'Receiving organization'), c('plan', 'Health plan')], true);
list('referral_out_outcome', 'Outcome', [c('connected', 'Connected', 'green'), c('declined_by_member', 'Declined by member', 'orange'), c('declined_by_provider', 'Declined by provider', 'orange'), c('unable_to_reach', 'Unable to reach', 'gold'), c('no_longer_needed', 'No longer needed', 'default'), c('other', 'Other', 'default')]);
list('supervision_format', 'Format', ['Individual', 'Triadic', 'Group', 'Case conference', 'Field observation', 'Chart review']);

// ----- Forms -----
defineObject({
  key: 'form_definition', label: 'Form', plural: 'Forms', group: 'clinical', icon: 'form', route: '/forms',
  description: 'Form templates',
  nameField: 'name',
  fields: [
    text('key', 'Key', { required: true, unique: true, maxLength: 60 }), text('name', 'Form name', { required: true, searchable: true }),
    pick('category', 'Category', 'form_category', { required: true, default: 'other' }), pick('status', 'Status', 'form_status', { default: 'draft', readOnly: true }),
    area('description', 'Description'), multi('note_types', 'Note types', 'note_type'), ref('program_id', 'Program', 'program'),
    // Who a note template is offered to, and who approved it (CLIN-040, 055, 057).
    json('appointment_type_ids', 'Appointment types', { listOf: 'appointment_type' }), tags('credentials', 'Staff credentials'), json('program_ids', 'Programs', { listOf: 'program' }), json('role_ids', 'Roles', { listOf: 'role' }), bool('copy_forward', 'Copy forward allowed', { default: false }),
    num('approved_version', 'Approved version', { readOnly: true }), datetime('approved_at', 'Approved date', { readOnly: true }), user('approved_by', 'Approved by', { readOnly: true }),
    tags('languages', 'Languages'), multi('who_may_fill', 'Completed by', 'form_filler'),
    json('draft', 'Draft', { }),
    num('published_version', 'Published version', { readOnly: true }), datetime('published_at', 'Published date', { readOnly: true }), user('published_by', 'Published by', { readOnly: true }),
    bool('standard', 'Standard form', { readOnly: true }), bool('locked_content', 'Content locked', { readOnly: true }),
    bool('wording_pending', 'Wording pending', { readOnly: true }),
    pick('license_status', 'License status', 'form_license_status'), area('license_note', 'License terms'), bool('license_confirm_needed', 'License confirmation required', { readOnly: true }),
    datetime('license_confirmed_at', 'License confirmed date', { readOnly: true }), user('license_confirmed_by', 'License confirmed by', { readOnly: true }), text('license_reference', 'License reference', { readOnly: true }),
    json('rules', 'Limits, alerts and schedule', {}), json('translation_reviews', 'Translator reviews', { readOnly: true }), json('publish_request', 'Waiting for approval', { readOnly: true }),
    text('source_name', 'Source'), text('source_edition', 'Edition'), num('min_age', 'Minimum age', { min: 0, max: 120 }), num('max_age', 'Maximum age', { min: 0, max: 120 }),
  ],
  sections: [
    { key: 'main', label: 'Form', columns: 2, fields: ['name', 'key', 'category', 'status', 'description', 'note_types', 'program_id', 'appointment_type_ids', 'credentials', 'copy_forward', 'languages', 'who_may_fill', 'min_age', 'max_age'] },
    { key: 'version', label: 'Version', columns: 3, fields: ['published_version', 'published_at', 'published_by', 'approved_version', 'approved_at', 'approved_by', 'standard', 'locked_content', 'wording_pending'] },
    { key: 'license', label: 'Source and license', columns: 2, fields: ['source_name', 'source_edition', 'license_status', 'license_note', 'license_confirm_needed', 'license_confirmed_at', 'license_confirmed_by', 'license_reference'] },
  ],
  listColumns: ['name', 'category', 'status', 'published_version', 'published_at', 'languages'],
  related: [{ object: 'form_version', field: 'form_id', label: 'Versions' }, { object: 'form_response', field: 'form_id', label: 'Responses' }],
  defaultSort: { field: 'name', dir: 'asc' },
  hooks: {
    beforeSave: (_ctx, next, existing) => {
      if (next.key !== undefined && !/^[a-z][a-z0-9_]*$/.test(String(next.key))) throw badRequest('The short key must start with a letter and use lowercase letters, numbers and underscores.');
      if (existing && next.key !== undefined && next.key !== existing.key && existing.published_version) throw badRequest('The short key cannot change after the form is published.');
      if (next.draft !== undefined && next.draft !== null) {
        if (existing?.locked_content && !isSystemWrite(next) && JSON.stringify(next.draft) !== JSON.stringify(existing.draft)) {
          throw badRequest('This standard form’s wording and scoring are locked. Clone it to create your own version.');
        }
        const problems = checkDefinition(next.draft as FormDefinition);
        if (problems.length) throw badRequest(`This form cannot be saved yet. ${problems.slice(0, 5).join(' ')}`);
      }
    },
  },
});

defineObject({
  key: 'form_version', label: 'Form version', plural: 'Form versions', group: 'clinical', icon: 'history', hidden: true,
  description: 'Published form version',
  nameTemplate: 'Version {version}',
  fields: [
    ref('form_id', 'Form', 'form_definition', { required: true }), num('version', 'Version', { required: true, readOnly: true }),
    json('definition', 'Published definition', { readOnly: true }), datetime('published_at', 'Published date', { readOnly: true }), user('published_by', 'Published by', { readOnly: true }),
    text('change_note', 'Change note', { maxLength: 1000 }), text('checksum', 'Checksum', { readOnly: true }), date('retired_on', 'Retired date'), date('effective_on', 'Effective date', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'Version', columns: 2, fields: ['form_id', 'version', 'published_at', 'published_by', 'change_note', 'retired_on', 'checksum'] }],
  listColumns: ['form_id', 'version', 'published_at', 'published_by', 'change_note'],
  defaultSort: { field: 'version', dir: 'desc' },
  hooks: { beforeSave: (_ctx, next, existing) => { if (!isSystemWrite(next) && (!existing || changed(next, existing, new Set(['change_note', 'retired_on'])).length)) throw badRequest('Published versions cannot be changed. Edit the form and publish a new version.'); } },
});

defineObject({
  key: 'form_response', label: 'Completed form', plural: 'Completed forms', group: 'clinical', icon: 'file-done', numberPrefix: 'FR', phi: true, stageField: 'status', dateField: 'completed_at', route: '/forms/responses',
  description: 'Completed forms',
  nameTemplate: '{number} {form_name}', restrictedField: 'sensitive',
  fields: [
    ref('form_id', 'Form', 'form_definition', { required: true }), ref('form_version_id', 'Form version', 'form_version', { readOnly: true }), num('version', 'Form version', { readOnly: true }),
    text('form_key', 'Form key', { readOnly: true }), text('form_name', 'Form', { readOnly: true, searchable: true }), pick('category', 'Category', 'form_category', { readOnly: true }),
    ref('member_id', 'Member', 'member', { required: true }), ref('episode_id', 'Episode', 'episode'), ref('program_id', 'Program', 'program'),
    pick('status', 'Status', 'form_response_status', { default: 'draft', readOnly: true }), text('language', 'Language', { default: 'en', maxLength: 10 }),
    pick('fill_source', 'Completed by', 'form_fill_source', { default: 'staff' }), pick('answer_source', 'Answers given', 'form_answer_source'), json('carried', 'Carried forward', { readOnly: true, ownScreen: true }),
    pick('signature_status', 'Signature status', 'form_signature_status', { readOnly: true }), text('signature_request_id', 'Signature request', { readOnly: true }), json('sud_offer', 'Substance use referral', { readOnly: true }), date('administered_on', 'Date administered', { default: '$today' }), date('due_date', 'Due date'),
    json('answers', 'Answers', { ownScreen: true, sealed: 'whole' }), json('restricted_by', 'Sensitive answers typed by', { ownScreen: true, readOnly: true }), json('scores', 'Scores', { readOnly: true }), json('alerts', 'Alerts', { readOnly: true }), tags('flags', 'Flags', { readOnly: true }),
    text('outcome', 'Result', { readOnly: true, byAnswers: true }), num('total_score', 'Total score', { readOnly: true, byAnswers: true }), text('score_band', 'Score interpretation', { readOnly: true, byAnswers: true }), bool('score_restricted', 'Score from restricted answers', { readOnly: true, ownScreen: true }), text('stop_reason', 'Stop reason', { readOnly: true }),
    // One line of what a signed comprehensive assessment found, worked out from its open answers (own-assessment-work.ts).
    text('needs_summary', 'Needs found', { readOnly: true, maxLength: 1000 }),
    bool('practice_mode', 'Practice mode', { readOnly: true }),
    bool('verified', 'Verified', { readOnly: true }), user('verified_by', 'Verified by', { readOnly: true }), datetime('verified_at', 'Verified date', { readOnly: true }),
    json('writeback', 'Written back', { readOnly: true }), json('unanswered', 'Questions without an answer', { readOnly: true, ownScreen: true }),
    datetime('completed_at', 'Completion date', { readOnly: true }), user('completed_by', 'Completed by', { readOnly: true }),
    datetime('signed_at', 'Signed date', { readOnly: true }), user('signed_by', 'Signed by', { readOnly: true }), text('signer_name', 'Signer name', { readOnly: true }), pick('signed_as', 'Signed as', 'signature_meaning', { readOnly: true }), text('signer_credentials', 'Signer credentials', { readOnly: true }), text('content_hash', 'Signature hash', { readOnly: true }),
    pick('review_status', 'Review status', 'review_state', { default: 'not_needed', readOnly: true }), user('reviewed_by', 'Reviewed by', { readOnly: true }), datetime('reviewed_at', 'Review date', { readOnly: true }), area('review_comment', 'Reviewer comments', { readOnly: true }),
    ref('prior_response_id', 'Prior response', 'form_response', { readOnly: true }), bool('is_reassessment', 'Reassessment', { readOnly: true }), date('next_due', 'Next due date'),
    json('override', 'Score override', { readOnly: true }), json('level_of_care', 'Level of care', { readOnly: true }), json('amendments', 'Amendments', { readOnly: true, ownScreen: true }), json('history', 'Version history', { readOnly: true, ownScreen: true }),
    // A safety or crisis plan the member agreed to see on the member website (CLIN-159).
    datetime('shared_to_member_at', 'Shared with the member on', { readOnly: true }), user('shared_to_member_by', 'Shared by', { readOnly: true }),
    text('link_token_hash', 'Member link', { readOnly: true, sensitive: true }), datetime('link_expires_at', 'Link expiration', { readOnly: true }), datetime('link_used_at', 'Member submitted date', { readOnly: true }),
    // An assessment that a licensed clinician signs last (own-assessment.ts), and a screening that was opened inside one.
    bool('clinician_signs', 'Needs a clinician’s signature', { readOnly: true }), text('clinician_name', 'Clinician', { readOnly: true }), text('clinician_license', 'Clinician license', { readOnly: true }), ref('asked_in_id', 'Asked in assessment', 'form_response', { readOnly: true }), text('asked_in_field', 'Question in the assessment', { readOnly: true }),
    // An unfinished form that nobody goes on with: it stays in the record to read, and no longer counts as the open one (forms/results.ts, putAwayDraft).
    datetime('put_away_at', 'Put away on', { readOnly: true }), user('put_away_by', 'Put away by', { readOnly: true }), text('put_away_reason', 'Reason it was put away', { readOnly: true, maxLength: 500 }),
    ref('note_id', 'Note', 'note'), bool('sensitive', 'Restricted', { help: 'Only users with sensitive-record access can open it.' }),
  ],
  sections: [
    { key: 'main', label: 'Form', columns: 3, fields: ['number', 'form_id', 'version', 'member_id', 'episode_id', 'program_id', 'status', 'fill_source', 'answer_source', 'language', 'administered_on', 'due_date', 'next_due', 'sensitive', 'note_id'] },
    { key: 'result', label: 'Result', columns: 3, fields: ['total_score', 'score_band', 'outcome', 'stop_reason', 'flags', 'practice_mode'] },
    { key: 'sign', label: 'Signature', columns: 3, fields: ['completed_at', 'completed_by', 'verified', 'verified_by', 'verified_at', 'signed_at', 'signed_by', 'signer_name', 'signer_credentials', 'review_status', 'reviewed_by', 'reviewed_at', 'review_comment'] },
  ],
  listColumns: ['number', 'form_name', 'member_id', 'status', 'total_score', 'score_band', 'administered_on', 'completed_by'],
  defaultSort: { field: 'administered_on', dir: 'desc' },
  hooks: {
    beforeDelete: (_ctx, raw) => { if (['completed', 'signed', 'amended'].includes(String(raw.status))) throw badRequest('Completed forms are part of the legal record and can’t be deleted. Add an amendment, or remove an unsigned one from its results with a reason.'); },
    beforeSave: (_ctx, next, existing) => {
      if (existing && existing.status !== 'draft' && !isSystemWrite(next)) {
        const touched = changed(next, existing, new Set(['next_due', 'note_id', 'due_date']));
        if (touched.length) throw badRequest('This form is completed and locked. Add an amendment instead of changing it.');
      }
    },
  },
});

defineObject({
  key: 'form_packet', label: 'Form packet', plural: 'Form packets', group: 'clinical', icon: 'form', route: '/setup/forms?tab=packets', description: 'Forms and consents given together', nameField: 'name',
  fields: [
    text('name', 'Packet name', { required: true, searchable: true }), area('description', 'Description'), pick('status', 'Status', 'form_packet_status', { default: 'active' }),
    json('items', 'Forms and consents', { ownScreen: true }), ref('program_id', 'Program', 'program'),
    json('triggers', 'Sent automatically', { ownScreen: true }), num('due_days', 'Due after (days)', { min: 0, max: 365 }), num('reminder_days', 'Remind every (days)', { min: 1, max: 90 }), json('schedule', 'Time points', { ownScreen: true }),
  ],
  sections: [{ key: 'main', label: 'Packet', columns: 2, fields: ['name', 'status', 'description', 'program_id', 'due_days', 'reminder_days'] }],
  listColumns: ['name', 'status', 'program_id'], defaultSort: { field: 'name', dir: 'asc' }, hooks: { beforeSave: keepDefaults },
});

defineObject({
  key: 'form_assignment', taggable: true, unsealed: ['source_key'], label: 'Assigned form', plural: 'Assigned forms', group: 'clinical', icon: 'file-done', numberPrefix: 'FA', phi: true, stageField: 'status', dateField: 'due_date', description: 'Forms asked of a member', nameTemplate: '{number} {name}',
  fields: [
    text('name', 'Name', { required: true, searchable: true }), ref('member_id', 'Member', 'member', { required: true }), ref('episode_id', 'Episode', 'episode'), ref('packet_id', 'Packet', 'form_packet', { readOnly: true }),
    pick('status', 'Status', 'form_assignment_status', { default: 'open', readOnly: true }), date('due_date', 'Due date'), num('reminder_days', 'Remind every (days)', { min: 1, max: 90 }), date('reminded_on', 'Last reminder', { readOnly: true }),
    json('items', 'Forms and consents', { readOnly: true, ownScreen: true }), text('language', 'Language', { default: 'en', maxLength: 10 }), text('sent_how', 'How it was sent', { readOnly: true }), text('source_key', 'Source', { readOnly: true }), datetime('done_at', 'Completion date', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'Assignment', columns: 3, fields: ['number', 'name', 'member_id', 'episode_id', 'packet_id', 'status', 'due_date', 'reminder_days', 'sent_how'] }],
  listColumns: ['number', 'name', 'member_id', 'status', 'due_date', 'sent_how'], defaultSort: { field: 'due_date', dir: 'asc' }, hooks: { beforeSave: keepDefaults },
});

// ----- Notes: draft history and group sessions -----
defineObject({
  key: 'note_version', label: 'Note draft version', plural: 'Note draft versions', group: 'clinical', icon: 'history', hidden: true, phi: true,
  description: 'Note draft versions',
  nameTemplate: 'Version {version}',
  fields: [
    ref('note_id', 'Note', 'note', { required: true }), num('version', 'Version', { readOnly: true }), json('snapshot', 'Content', { readOnly: true }),
    text('reason', 'Save reason', { readOnly: true }), datetime('saved_at', 'Saved date', { readOnly: true }), user('saved_by', 'Saved by', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'Version', columns: 2, fields: ['note_id', 'version', 'reason', 'saved_at', 'saved_by'] }],
  listColumns: ['note_id', 'version', 'reason', 'saved_at', 'saved_by'],
  defaultSort: { field: 'version', dir: 'desc' },
  hooks: { beforeSave: (_ctx, next) => { if (!isSystemWrite(next)) throw badRequest('Draft versions are saved automatically.'); } },
});

defineObject({
  key: 'group_session', label: 'Group session', plural: 'Group sessions', group: 'clinical', icon: 'team', numberPrefix: 'GS', phi: true, stageField: 'status', dateField: 'session_date',
  description: 'Group session',
  nameTemplate: '{number} {title}',
  fields: [
    text('title', 'Group name', { required: true, searchable: true }), ref('event_id', 'Calendar entry', 'calendar_event', { readOnly: true }), ref('program_id', 'Program', 'program'), ref('site_id', 'Site', 'site'),
    date('session_date', 'Session date', { required: true, default: '$today' }), time('start_time', 'Start time'), time('end_time', 'End time'), num('duration_minutes', 'Duration (minutes)', { min: 0, max: 1440 }),
    user('facilitator_id', 'Facilitator', { default: '$me' }), text('co_facilitators', 'Co-facilitators'), pick('contact_method', 'Contact method', 'outreach_method'), pick('place_of_service', 'Place of service', 'place_of_service'),
    ref('template_form_id', 'Note template', 'form_definition'), area('shared_narrative', 'Shared narrative'), json('shared_content', 'Shared template answers'),
    json('attendees', 'Each person’s part', { }), multi('core_services', 'ECM core services', 'ecm_core_service'),
    text('service_code', 'Procedure code', { format: 'hcpcs' }), text('modifiers', 'Modifiers'), bool('billable', 'Billable', { default: true }),
    pick('status', 'Status', 'group_session_status', { default: 'draft', readOnly: true }), datetime('notes_created_at', 'Notes created date', { readOnly: true }),
  ],
  sections: [
    { key: 'main', label: 'Session', columns: 3, fields: ['number', 'title', 'program_id', 'site_id', 'session_date', 'start_time', 'end_time', 'duration_minutes', 'facilitator_id', 'co_facilitators', 'contact_method', 'place_of_service', 'status'] },
    { key: 'body', label: 'Shared part', columns: 1, fields: ['template_form_id', 'shared_narrative'] },
    { key: 'billing', label: 'Billing', columns: 3, fields: ['billable', 'service_code', 'modifiers'] },
  ],
  listColumns: ['number', 'title', 'session_date', 'facilitator_id', 'program_id', 'status'],
  related: [{ object: 'note', field: 'group_session_id', label: 'Notes' }],
  defaultSort: { field: 'session_date', dir: 'desc' },
  hooks: { beforeSave: (_ctx, next, existing) => { if (existing?.status === 'notes_created' && !isSystemWrite(next) && changed(next, existing, new Set()).length) throw badRequest('The notes for this session were already created. Change each person’s note instead.'); } },
});

// ----- Care plans -----
const planLocked = (status: unknown) => ['in_review', 'active', 'superseded', 'closed'].includes(String(status));
async function parentPlanGuard(ctx: HookContext, next: Record<string, unknown>, existing: Record<string, unknown> | null, progressFields: Set<string>) {
  if (isSystemWrite(next)) return;
  const planId = (existing?.care_plan_id ?? next.care_plan_id) as string | undefined;
  if (!planId) return;
  const rows = await ctx.query<{ status: string }>(`select status from o_care_plan where id = $1 and agency_id = $2`, [planId, ctx.agencyId]);
  const status = rows[0]?.status;
  if (!planLocked(status)) return;
  if (status === 'active' && existing && !changed(next, existing, progressFields).length) return; // progress on an approved plan is allowed
  throw badRequest(status === 'in_review' ? 'This care plan is waiting for approval and cannot be changed until it is approved or returned.' : 'This care plan version is approved and locked. Start a new version to change it.');
}

defineObject({
  key: 'care_plan', taggable: true, unsealed: ['lineage_id'], label: 'Care plan', plural: 'Care plans', group: 'clinical', icon: 'profile', numberPrefix: 'CP', phi: true, stageField: 'status', dateField: 'review_due',
  description: 'Care plan',
  nameTemplate: '{number} v{version}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), ref('episode_id', 'Episode', 'episode', { required: true }), num('version', 'Version', { readOnly: true, default: 1 }),
    pick('status', 'Status', 'care_plan_status', { default: 'draft', readOnly: true }), ref('prior_version_id', 'Prior version', 'care_plan', { readOnly: true }), text('lineage_id', 'Plan lineage', { readOnly: true }),
    text('change_reason', 'Change reason'), ref('assessment_id', 'Assessment', 'form_response'),
    date('start_date', 'Start date', { default: '$today' }), num('review_cycle_months', 'Review cycle (months)', { min: 1, max: 36 }), date('review_due', 'Review due date'), date('last_reviewed_on', 'Last review date', { readOnly: true }),
    area('summary', 'Summary'), area('strengths', 'Strengths'), area('barriers', 'Barriers'), area('member_words', 'Member’s words'),
    area('preferences', 'Preferences'), area('culture', 'Culture, language and beliefs'), area('graduation', 'Ready to leave the program when'),
    json('domains', 'Domains with no identified need', { }), json('no_need_reasons', 'Why an area has no need', { readOnly: true, ownScreen: true }),
    bool('member_participated', 'Member participated'), pick('participation_method', 'Participation method', 'participation_method'), date('participation_date', 'Participation date'), text('participants', 'Other participants'),
    datetime('member_signed_at', 'Member signed date', { readOnly: true }), date('member_signed_on', 'Date the member signed', { readOnly: true }), ref('member_signature_file_id', 'Signed paper', 'document', { readOnly: true }), text('member_signer_name', 'Signer name', { readOnly: true }), pick('member_signer_relationship', 'Signer relationship', 'relationship', { readOnly: true }),
    pick('member_signature_method', 'Signature method', 'consent_method', { readOnly: true }), text('member_signature_note', 'Signature note', { readOnly: true }), bool('member_declined_signature', 'Member declined signature', { readOnly: true }), pick('member_decline_reason', 'Reason for no signature', 'signature_decline_reason', { readOnly: true }),
    datetime('summary_shared_at', 'Summary shared date', { readOnly: true }), text('summary_shared_how', 'Summary shared method', { readOnly: true }),
    user('author_id', 'Author', { default: '$me', readOnly: true }), datetime('submitted_at', 'Submitted for approval', { readOnly: true }), user('submitted_by', 'Submitted by', { readOnly: true }), user('reviewer_id', 'Approver'),
    datetime('approved_at', 'Approval date', { readOnly: true }), user('approved_by', 'Approved by', { readOnly: true }), text('approver_name', 'Approver name', { readOnly: true }), pick('approved_as', 'Approval signed as', 'signature_meaning', { readOnly: true }), text('approver_credentials', 'Approver credentials', { readOnly: true }),
    area('approval_comment', 'Approver comment', { readOnly: true }), area('return_comment', 'Return comments', { readOnly: true }), datetime('returned_at', 'Returned date', { readOnly: true }), user('returned_by', 'Returned by', { readOnly: true }),
    text('started_from', 'Started from', { readOnly: true }), json('snapshot', 'Approved snapshot', { readOnly: true }), json('returned_snapshot', 'Version returned', { readOnly: true }), text('content_hash', 'Approval hash', { readOnly: true }), date('superseded_on', 'Superseded date', { readOnly: true }),
  ],
  sections: [
    { key: 'main', label: 'Care plan', columns: 3, fields: ['number', 'member_id', 'episode_id', 'version', 'status', 'prior_version_id', 'change_reason', 'assessment_id', 'start_date', 'review_cycle_months', 'review_due', 'last_reviewed_on'] },
    { key: 'person', label: 'Member', columns: 1, fields: ['summary', 'member_words', 'preferences', 'culture', 'strengths', 'barriers', 'graduation'] },
    { key: 'take_part', label: 'Member participation', columns: 3, fields: ['member_participated', 'participation_method', 'participation_date', 'participants', 'member_signed_at', 'member_signer_name', 'member_signer_relationship', 'member_signature_method', 'member_declined_signature', 'summary_shared_at', 'summary_shared_how'] },
    { key: 'approval', label: 'Approval', columns: 3, fields: ['author_id', 'submitted_at', 'submitted_by', 'reviewer_id', 'approved_at', 'approved_by', 'approval_comment', 'returned_at', 'return_comment'] },
  ],
  listColumns: ['number', 'member_id', 'episode_id', 'version', 'status', 'review_due', 'author_id', 'approved_at'],
  related: [{ object: 'care_plan_goal', field: 'care_plan_id', label: 'Goals' }, { object: 'care_plan_intervention', field: 'care_plan_id', label: 'Actions' }],
  defaultSort: { field: 'created_at', dir: 'desc' },
  hooks: {
    beforeDelete: (_ctx, raw) => { if (raw.approved_at || ['active', 'superseded', 'closed'].includes(String(raw.status))) throw badRequest('Approved care plans are part of the legal record and can’t be deleted. Make a new version or close the plan.'); },
    beforeSave: async (ctx, next, existing) => {
      if (!existing && !isSystemWrite(next)) {
        // One plan per episode at a time, whichever screen creates it. A change to an approved plan is a new version.
        const open = await ctx.query(`select 1 from o_care_plan where agency_id = $1 and episode_id = $2 and deleted_at is null and status in ('draft','returned','in_review','active') limit 1`, [ctx.agencyId, next.episode_id]);
        if (open.length) throw badRequest('This episode already has a care plan. Open it, or start a new version to change an approved plan.');
      }
      // An area without a need is a mark on the area. Its words, however they were written, become that mark.
      if (next.domains && typeof next.domains === 'object') next.domains = Object.fromEntries(Object.entries(next.domains as Record<string, unknown>).filter(([, v]) => v).map(([area, v]) => { if (v === NOT_NOW) return [area, NOT_NOW]; if (!saysNoNeed(v)) throw badRequest('You can only mark an area as having no need. Add needs as goals.'); return [area, 'no_need']; }));
      // A mark against what the member answered needs its reason, which the care plan page asks for.
      if (next.domains && !isSystemWrite(next)) { const had = (existing?.domains ?? {}) as Record<string, unknown>; const added = Object.entries(next.domains as Record<string, unknown>).filter(([area, v]) => v === 'no_need' && had[area] !== 'no_need').map(([area]) => area); const episode = next.episode_id ?? existing?.episode_id; if (added.length && episode) await (await import('../modules/clinical/plan-start.js')).refuseNoNeed(ctx.agencyId, String(episode), existing ? String(existing.id) : null, added); }
      if (next.participation_date && next.participation_date !== existing?.participation_date && !isSystemWrite(next) && String(next.participation_date).slice(0, 10) > (await agencyToday(ctx))) throw badRequest('The participation date cannot be in the future.');
      if (existing && planLocked(existing.status) && !isSystemWrite(next)) {
        const touched = changed(next, existing, new Set(['reviewer_id']));
        if (touched.length) throw badRequest(existing.status === 'in_review' ? 'This care plan is waiting for approval and cannot be changed until it is approved or returned.' : 'This care plan version is approved and locked. Start a new version to change it.');
      }
    },
  },
});

defineObject({
  key: 'care_plan_goal', taggable: true, unsealed: ['lineage_id'], label: 'Goal', plural: 'Goals', group: 'clinical', icon: 'aim', hidden: true, phi: true, stageField: 'status', dateField: 'target_date',
  description: 'Care plan goal',
  nameField: 'goal',
  fields: [
    ref('care_plan_id', 'Care plan', 'care_plan', { required: true }), ref('member_id', 'Member', 'member', { required: true }), text('lineage_id', 'Goal lineage', { readOnly: true }),
    pick('domain', 'Care domain', 'care_domain', { required: true }), /* What the goal is about in a few words, for the list of goals. */ text('topic', 'Topic'), area('problem', 'Problem'), area('goal', 'Goal', { required: true, searchable: true }), area('member_words', 'Member’s words'),
    area('specific', 'Specific'), area('measurable', 'Measurable'), area('achievable', 'Achievable'), area('relevant', 'Relevant'), area('time_bound', 'Time-bound'),
    date('start_date', 'Start date', { default: '$today' }), date('target_date', 'Target date'), pick('status', 'Status', 'goal_status', { default: 'not_started', required: true }), num('progress_pct', 'Progress (%)', { min: 0, max: 100, default: 0 }),
    pick('priority', 'Priority', 'priority', { default: 'normal' }), area('strengths', 'Strengths'), area('barriers', 'Barriers'),
    json('objectives', 'Objectives', { }), multi('core_services', 'ECM core services', 'ecm_core_service'),
    ref('diagnosis_id', 'Related diagnosis', 'diagnosis'), date('met_on', 'Date met'), json('progress_log', 'Progress log', { readOnly: true }), num('position', 'Order'),
    area('steps_for', 'Goal these steps belong to', { readOnly: true }), text('came_from', 'From outside record', { readOnly: true }), user('owner_id', 'Responsible for the goal'), pick('need_status', 'Need status', 'need_status', { default: 'open' }),
    json('barrier_plans', 'Barriers and plans to address them', { }), json('found_in', 'Assessment findings', { }), bool('withheld', 'Left out of the member’s copy', { default: false }),
  ],
  sections: [
    { key: 'main', label: 'Goal', columns: 2, fields: ['care_plan_id', 'member_id', 'domain', 'priority', 'problem', 'need_status', 'owner_id', 'goal', 'came_from', 'member_words', 'status', 'progress_pct', 'start_date', 'target_date', 'met_on', 'diagnosis_id', 'core_services'] },
    { key: 'smart', label: 'SMART goal', columns: 1, fields: ['specific', 'measurable', 'achievable', 'relevant', 'time_bound'] },
    { key: 'context', label: 'Strengths and barriers', columns: 2, fields: ['strengths', 'barriers'] },
  ],
  listColumns: ['goal', 'domain', 'status', 'progress_pct', 'target_date', 'priority'],
  related: [{ object: 'care_plan_intervention', field: 'goal_id', label: 'Actions' }],
  defaultSort: { field: 'position', dir: 'asc' },
  hooks: {
    beforeSave: async (ctx, next, existing) => {
      if (!existing) await fromParentPlan(ctx, next);
      if (next.goal !== undefined && saysNoNeed(next.goal)) throw badRequest('An area without a need has no goal. Under “Care domains reviewed”, mark the area as “No need”.');
      if (next.progress_pct !== undefined && next.progress_pct !== null && (Number(next.progress_pct) < 0 || Number(next.progress_pct) > 100)) throw badRequest('Progress is between 0 and 100.');
      if (next.status === 'met' && existing?.status !== 'met') { next.progress_pct = 100; if (!next.met_on && !existing?.met_on) next.met_on = (await agencyToday(ctx)); }
      await parentPlanGuard(ctx, next, existing, new Set(['status', 'progress_pct', 'met_on', 'progress_log', 'objectives']));
      if (Array.isArray(next.objectives)) next.objectives = withStepIds(next.objectives as Step[], (existing?.objectives ?? []) as Step[]);
      // A reworded goal keeps the wording its steps were made for, until a person has gone over the steps (goal-steps.ts).
      if (existing && next.goal !== undefined && next.goal !== existing.goal && !existing.steps_for && next.steps_for === undefined) next.steps_for = existing.goal;
    },
  },
});

defineObject({
  key: 'care_plan_intervention', taggable: true, unsealed: ['lineage_id'], label: 'Action', plural: 'Actions', group: 'clinical', icon: 'check-circle', hidden: true, phi: true, stageField: 'status', dateField: 'due_date',
  description: 'Care plan intervention',
  nameField: 'description',
  fields: [
    ref('care_plan_id', 'Care plan', 'care_plan', { required: true }), ref('goal_id', 'Goal', 'care_plan_goal', { required: true }), ref('member_id', 'Member', 'member', { required: true }),
    text('lineage_id', 'Intervention lineage', { readOnly: true }), area('description', 'Intervention', { required: true, searchable: true }), /* The id of the goal’s step that this action gets done. */ text('step_id', 'Step', { ownControl: true }),
    pick('responsible_type', 'Responsible party', 'responsible_type', { required: true, default: 'staff' }), user('responsible_user_id', 'Responsible staff'), text('responsible_name', 'Responsible name'),
    ref('care_team_member_id', 'Care team member', 'care_team_member'), pick('service_type', 'Service type', 'action_service_type'), text('frequency', 'Frequency'), text('duration', 'Duration'), date('start_date', 'Start date', { default: '$today' }), date('due_date', 'Due date'),
    pick('status', 'Status', 'intervention_status', { default: 'planned', required: true }), date('completed_on', 'Completion date'), ref('task_id', 'Task', 'task', { readOnly: true }), area('notes', 'Notes'), num('position', 'Order'),
  ],
  sections: [{ key: 'main', label: 'Action', columns: 2, fields: ['care_plan_id', 'goal_id', 'member_id', 'description', 'responsible_type', 'responsible_user_id', 'responsible_name', 'care_team_member_id', 'service_type', 'frequency', 'duration', 'start_date', 'due_date', 'status', 'completed_on', 'task_id', 'notes'] }],
  listColumns: ['description', 'goal_id', 'responsible_type', 'responsible_user_id', 'frequency', 'due_date', 'status'],
  defaultSort: { field: 'position', dir: 'asc' },
  hooks: {
    beforeSave: async (ctx, next, existing) => {
      if (!existing) {
        if (!next.care_plan_id && next.goal_id) {
          const goals = await ctx.query<{ care_plan_id: string }>(`select care_plan_id from o_care_plan_goal where id = $1 and agency_id = $2`, [next.goal_id, ctx.agencyId]);
          if (goals[0]) next.care_plan_id = goals[0].care_plan_id;
        }
        await fromParentPlan(ctx, next);
      }
      const type = next.responsible_type ?? existing?.responsible_type;
      if (type === 'staff' && next.responsible_user_id === undefined && !existing) next.responsible_user_id = ctx.userId;
      if (next.status === 'done' && existing?.status !== 'done' && !next.completed_on) next.completed_on = await agencyToday(ctx);
      await parentPlanGuard(ctx, next, existing, new Set(['status', 'completed_on', 'notes', 'task_id']));
    },
  },
});

type Step = { id?: string; text?: string };
/** Each step has an id of its own, so that an action can stand under it. A step that comes back without its id keeps it by its words. */
function withStepIds(steps: Step[], before: Step[]): Step[] {
  const taken = new Set(steps.flatMap((o) => (o.id ? [o.id] : [])));
  return steps.map((o) => { if (o.id) return o; const id = before.find((b) => b.id && b.text === o.text && !taken.has(b.id))?.id ?? randomUUID().slice(0, 8); taken.add(id); return { ...o, id }; });
}

/** New goals and actions take the member from their plan and get a family id that later versions keep, so versions can be compared. */
async function fromParentPlan(ctx: HookContext, next: Record<string, unknown>) {
  if (!isSystemWrite(next) || !next.lineage_id) next.lineage_id = randomUUID();
  if (!next.member_id && next.care_plan_id) {
    const plans = await ctx.query<{ member_id: string }>(`select member_id from o_care_plan where id = $1 and agency_id = $2`, [next.care_plan_id, ctx.agencyId]);
    if (plans[0]) next.member_id = plans[0].member_id;
  }
}

async function agencyToday(ctx: HookContext): Promise<string> {
  return dayIn((await agencyFacts(ctx)).timezone, now());
}

defineObject({
  key: 'care_team_member', taggable: true, label: 'Care team member', plural: 'Care team', items: 'Care team members', group: 'clinical', icon: 'usergroup-add', hidden: true, phi: true,
  description: 'Care team',
  nameField: 'name',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), ref('episode_id', 'Episode', 'episode'), pick('kind', 'Type', 'care_team_kind', { required: true, default: 'outside' }),
    user('user_id', 'Staff member'), text('name', 'Name', { required: true, searchable: true }), pick('role', 'Role', 'care_team_role', { required: true }),
    ref('organization_id', 'Organization', 'organization'), text('organization_name', 'Organization name'), phone('phone', 'Phone'), text('fax', 'Fax', { maxLength: 30 }), email('email', 'Email'), text('npi', 'NPI', { format: 'npi' }),
    pick('sharing_basis', 'Sharing basis', 'sharing_basis', { required: true, default: 'none' }), ref('consent_id', 'Consent', 'consent'), area('sharing_note', 'Sharing scope'),
    bool('is_primary', 'Primary contact'), date('start_date', 'Start date'), date('end_date', 'End date'), bool('active', 'Active', { default: true }), area('notes', 'Notes'),
  ],
  sections: [
    { key: 'main', label: 'Care team member', columns: 2, fields: ['member_id', 'episode_id', 'kind', 'user_id', 'name', 'role', 'organization_id', 'organization_name', 'phone', 'fax', 'email', 'npi', 'is_primary', 'start_date', 'end_date', 'active'] },
    { key: 'sharing', label: 'Sharing', columns: 2, fields: ['sharing_basis', 'consent_id', 'sharing_note', 'notes'] },
  ],
  listColumns: ['name', 'role', 'kind', 'organization_name', 'phone', 'sharing_basis', 'active'],
  defaultSort: { field: 'name', dir: 'asc' },
  hooks: {
    beforeSave: async (ctx, next, existing) => {
      const kind = next.kind ?? existing?.kind;
      if (kind === 'internal' && next.user_id && !next.name) {
        const rows = await ctx.query<{ name: string }>(`select name from "user" where id = $1`, [next.user_id]);
        if (rows[0]) next.name = rows[0].name;
      }
      if (kind === 'internal' && next.sharing_basis === undefined && !existing) next.sharing_basis = 'treatment';
      // The care team opens the chart, so nobody adds themselves, and nobody opens a case they do not have themselves (PROG-038).
      if (!ctx.system && kind === 'internal' && (next.user_id ?? existing?.user_id) && ['user_id', 'episode_id', 'member_id', 'active', 'end_date'].some((k) => next[k] !== undefined && next[k] !== existing?.[k])) {
        const [me] = await ctx.query<{ access: string; team: string | null }>(`select r.record_access as access, m.team_id as team from membership m join role r on (r.id = m.role_id or r.id in (select s.role_id from staff_role s where s.agency_id = m.agency_id and s.user_id = m.user_id and (s.starts_on is null or s.starts_on <= agency_day(m.agency_id, $3)) and (s.ends_on is null or s.ends_on >= agency_day(m.agency_id, $3)))) and 'care_team_member.view' = any(r.permissions)
          where m.agency_id = $1 and m.user_id = $2 and m.status = 'active' order by array_position(array['all', 'team', 'own'], r.record_access) limit 1`, [ctx.agencyId, ctx.userId, now()]);
        const ends = next.active === false && existing;
        if (me?.access !== 'all' && !ends) {
          if ((next.user_id ?? existing?.user_id) === ctx.userId) throw fieldError('user_id', 'Another person must add you to a care team.');
          const { casesSql } = await import('../platform/care-access.js'); const users = me?.access === 'team' && me.team ? `select user_id from membership where agency_id = $1 and team_id = '${me.team}'` : 'select $2::text';
          const episode = next.episode_id !== undefined ? next.episode_id : existing?.episode_id ?? null;
          const closed = await ctx.query(`select 1 from o_episode e where e.agency_id = $1 and e.member_id = $3 and e.deleted_at is null and ($4::uuid is null or e.id = $4::uuid) and e.id not in ${casesSql('$1', users)} and $2::text is not null limit 1`, [ctx.agencyId, ctx.userId, next.member_id ?? existing?.member_id, episode]);
          if (closed.length) throw fieldError('episode_id', 'Choose a case you work on. The care team of another case adds people to it.');
        }
      }
      // One person leads a case (MEMB-156, 167). The system swaps the lead when a case is reassigned.
      if (!ctx.system && (next.role ?? existing?.role) === 'Lead care manager' && (next.active ?? existing?.active ?? true) === true) {
        const [other] = await ctx.query<{ name: string }>(`select name from o_care_team_member where agency_id = $1 and deleted_at is null and member_id = $2 and coalesce(episode_id::text, '') = coalesce($3::text, '') and role = 'Lead care manager' and active and id is distinct from $4`,
          [ctx.agencyId, next.member_id ?? existing?.member_id, next.episode_id ?? existing?.episode_id ?? null, existing?.id ?? null]);
        if (other) throw fieldError('role', `${other.name} is the lead care manager. Change the lead on the case, or make that entry inactive first.`);
      }
    },
  },
});

// Money spent for one member as part of the plan (a deposit, a bus pass). One person asks, another approves, and only then can it be marked paid.
defineObject({
  key: 'flex_fund', taggable: true, noTagsFrom: ['receipt_id'], label: 'Flexible funds entry', plural: 'Flexible funds', group: 'clinical', icon: 'dollar', hidden: true, phi: true, numberPrefix: 'FF', stageField: 'status', dateField: 'requested_on', noClone: true,
  description: 'Flexible funds', nameTemplate: '{number}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), ref('episode_id', 'Episode', 'episode', { required: true }), ref('care_plan_id', 'Care plan', 'care_plan', { required: true }), ref('goal_id', 'Goal', 'care_plan_goal'),
    pick('category', 'Category', 'flex_fund_category', { required: true }), money('amount', 'Amount', { required: true, min: 0.01, max: 1000000 }), text('vendor', 'Vendor', { required: true, searchable: true }), area('purpose', 'What it is for'),
    pick('status', 'Status', 'flex_fund_status', { default: 'requested', readOnly: true }), date('requested_on', 'Date requested', { default: '$today', readOnly: true }), user('requested_by', 'Requested by', { default: '$me', readOnly: true }),
    user('approver_id', 'Approver', { readOnly: true }), text('approver_name', 'Approver name', { readOnly: true }), datetime('approved_at', 'Approval date', { readOnly: true }), area('decision_note', 'Approver’s note', { readOnly: true }),
    date('paid_on', 'Date paid', { readOnly: true }), user('paid_by', 'Marked paid by', { readOnly: true }), ref('receipt_id', 'Receipt', 'document'),
  ],
  sections: [{ key: 'main', label: 'Flexible funds', columns: 2, fields: ['number', 'member_id', 'episode_id', 'care_plan_id', 'goal_id', 'category', 'amount', 'vendor', 'purpose', 'status', 'requested_on', 'requested_by', 'approver_id', 'approved_at', 'decision_note', 'paid_on', 'receipt_id'] }],
  listColumns: ['number', 'member_id', 'category', 'vendor', 'amount', 'status', 'approver_id', 'paid_on'],
  defaultSort: { field: 'created_at', dir: 'desc' },
  hooks: {
    beforeSave: (_ctx, next, existing) => {
      if (existing && !isSystemWrite(next) && existing.status !== 'requested' && changed(next, existing, new Set(['receipt_id'])).length) throw badRequest('This entry has been decided. Only the receipt can still be added.');
    },
    beforeDelete: (_ctx, raw) => { if (['approved', 'paid'].includes(String(raw.status))) throw badRequest('You can’t delete an approved or paid entry.'); },
  },
});

defineObject({
  key: 'care_plan_template', label: 'Goal or action template', plural: 'Goal and action library', items: 'Goal and action templates', group: 'clinical', icon: 'book', route: '/care-plans/library',
  description: 'Goal and intervention templates',
  nameField: 'title',
  fields: [
    pick('kind', 'Type', 'plan_template_kind', { required: true, default: 'goal' }), text('title', 'Title', { required: true, searchable: true }), pick('domain', 'Care domain', 'care_domain'),
    area('problem', 'Problem'), area('text', 'Wording', { required: true, searchable: true }), area('measurable', 'Measurement'),
    num('target_days', 'Target days', { min: 0 }), text('frequency', 'Frequency'), pick('responsible_type', 'Responsible party', 'responsible_type'),
    json('objectives', 'Objectives'), json('interventions', 'Interventions'), multi('core_services', 'ECM core services', 'ecm_core_service'), ref('program_id', 'Program', 'program'),
    pick('status', 'Status', 'active_status', { default: 'active' }), text('source', 'Source', { maxLength: 400 }), text('library_key', 'Starter key', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'Template', columns: 2, fields: ['kind', 'title', 'domain', 'program_id', 'problem', 'text', 'measurable', 'target_days', 'frequency', 'responsible_type', 'core_services', 'status'] }],
  listColumns: ['title', 'kind', 'domain', 'frequency', 'status'],
  defaultSort: { field: 'title', dir: 'asc' },
});

// Whole plans to start from. A published template never changes: an edit makes the next version, and plans keep what they were started with.
list('plan_set_status', 'Template status', [{ value: 'draft', label: 'Draft', color: 'default' }, { value: 'active', label: 'Published', color: 'green' }, { value: 'retired', label: 'Retired', color: 'default', closed: true }], true);
defineObject({
  key: 'care_plan_set', label: 'Care plan template', plural: 'Care plan templates', group: 'clinical', icon: 'book', hidden: true, route: '/care-plans/templates', noClone: true,
  description: 'Whole-plan templates',
  nameTemplate: '{name} v{version}',
  fields: [
    text('name', 'Name', { required: true, searchable: true, maxLength: 160 }), num('version', 'Version', { readOnly: true, default: 1 }), pick('status', 'Status', 'plan_set_status', { default: 'draft', readOnly: true }), text('lineage_id', 'Template', { readOnly: true }),
    pick('program_type', 'Program', 'program_type'), pick('population', 'Population of focus', 'ecm_population'), text('condition', 'Condition', { maxLength: 160, searchable: true }), text('summary', 'Summary', { maxLength: 300 }),
    json('goals', 'Goals'), json('consider', 'Areas to ask about'), text('source', 'Source', { maxLength: 400 }), text('library_key', 'Starter key', { readOnly: true }), text('change_note', 'What changed', { maxLength: 400 }),
    text('reviewed_by_name', 'Reviewed by', { readOnly: true }), date('reviewed_on', 'Review date', { readOnly: true }), date('published_on', 'Published date', { readOnly: true }), date('retired_on', 'Retired date', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'Template', columns: 3, fields: ['name', 'version', 'status', 'program_type', 'population', 'condition', 'summary', 'source', 'reviewed_by_name', 'reviewed_on', 'published_on', 'retired_on', 'change_note'] }],
  listColumns: ['name', 'version', 'status', 'program_type', 'population', 'condition', 'reviewed_by_name'], defaultSort: { field: 'name', dir: 'asc' },
  hooks: { beforeSave: (_ctx, next, existing) => { if (!isSystemWrite(next)) throw badRequest(existing ? 'Change a template on its own page.' : 'Add a template on the care plan templates page.'); } },
});

// ----- Health record -----
defineObject({
  key: 'diagnosis', label: 'Problem or diagnosis', plural: 'Problems and diagnoses', group: 'clinical', icon: 'medicine-box', phi: true, hidden: true, restrictedField: 'sensitive', stageField: 'status',
  description: 'Problem list',
  nameTemplate: '{code} {description}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), ref('episode_id', 'Episode', 'episode'), pick('kind', 'Type', 'diagnosis_kind', { default: 'diagnosis' }),
    text('code', 'ICD-10 code', { format: 'icd10', searchable: true }), text('snomed_code', 'SNOMED CT code', { maxLength: 18, help: 'If known, for example from an outside record.' }), text('description', 'Description', { required: true, searchable: true }),
    pick('status', 'Status', 'diagnosis_status', { default: 'active', required: true }), bool('is_primary', 'Primary diagnosis'), num('rank', 'Claim order', { min: 1, max: 12 }),
    date('onset_date', 'Onset date', { dates: 'not_future' }), date('diagnosed_on', 'Diagnosis date', { dates: 'not_future' }), date('resolved_date', 'Resolved date', { dates: 'not_future' }), text('diagnosed_by', 'Diagnosed by'), pick('source', 'Source', 'med_source'),
    bool('sensitive', 'Restricted', { }), area('notes', 'Notes'),
  ],
  sections: [{ key: 'main', label: 'Problem or diagnosis', columns: 2, fields: ['member_id', 'episode_id', 'kind', 'code', 'snomed_code', 'description', 'status', 'is_primary', 'rank', 'onset_date', 'diagnosed_on', 'resolved_date', 'diagnosed_by', 'source', 'sensitive', 'notes'] }],
  listColumns: ['code', 'description', 'kind', 'status', 'is_primary', 'onset_date', 'resolved_date'],
  defaultSort: { field: 'onset_date', dir: 'desc' },
  hooks: {
    beforeSave: (_ctx, next, existing) => {
      const onset = toDay(next.onset_date ?? existing?.onset_date); const resolved = toDay(next.resolved_date ?? existing?.resolved_date);
      if (onset && resolved && resolved < onset) throw badRequest('The resolved date is before the start date.');
      if (next.resolved_date && next.status === undefined && existing?.status === 'active') next.status = 'resolved';
      if (next.status === 'resolved' && !resolved) throw badRequest('Enter the date the problem was resolved.');
    },
    afterSave: async (ctx, saved) => {
      if (saved.is_primary === true && saved.status === 'active') {
        await ctx.query(`update o_diagnosis set is_primary = false where agency_id = $1 and member_id = $2 and id <> $3 and is_primary = true and deleted_at is null`, [ctx.agencyId, saved.member_id, saved.id]);
      }
    },
  },
});

defineObject({
  key: 'medication', label: 'Medication', plural: 'Medications', group: 'clinical', icon: 'experiment', phi: true, hidden: true, restrictedField: 'sensitive', stageField: 'status',
  description: 'Medication list',
  nameTemplate: '{name} {dose}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), text('name', 'Medication', { required: true, searchable: true, drugName: 'drug' }), text('dose', 'Dose'), pick('route', 'Route', 'med_route'), text('frequency', 'Frequency'),
    bool('as_needed', 'As needed'), text('indication', 'Indication'), pick('obtained', 'Prescribed or bought', 'med_obtained'), text('prescriber', 'Prescriber'), text('pharmacy', 'Pharmacy'),
    date('start_date', 'Start date'), date('stop_date', 'Stop date'), text('stop_reason', 'Stop reason', { visibleWhen: { field: 'status', in: ['stopped'] } }), pick('status', 'Status', 'med_status', { default: 'active', required: true }),
    pick('adherence', 'Adherence', 'med_adherence'), pick('source', 'Source', 'med_source', { required: true, default: 'member' }), date('last_verified_on', 'Last verified date'),
    text('rxnorm_code', 'RxNorm code', { maxLength: 20 }), bool('controlled', 'Controlled substance'), bool('sensitive', 'Restricted'), text('erx_reference', 'E-prescribing reference', { readOnly: true }), area('notes', 'Notes'),
    bool('long_acting', 'Long-acting injection'), num('injection_every_days', 'Injection every (days)', { min: 1, max: 400, visibleWhen: { field: 'long_acting', in: [true] } }), date('injection_last_on', 'Last injection date', { visibleWhen: { field: 'long_acting', in: [true] } }), date('injection_next_on', 'Next injection due', { visibleWhen: { field: 'long_acting', in: [true] } }),
    // What the chart said against this medication when somebody entered it, and why they entered it all the same (modules/meds/safety.ts).
    json('warnings', 'Warnings when entered', { readOnly: true }), text('override_reason', 'Reason for entering it despite a warning', { readOnly: true, maxLength: 500 }), text('override_by', 'Reason given by', { readOnly: true }), datetime('override_at', 'Reason given on', { readOnly: true }),
  ],
  // Somebody writes down what a member says they take: the medication, the dose, how often, what for and who prescribed it. The rest is one line until it is wanted;
  // what belongs to a stopped medication or to an injection shows only for one (precedent: the medication entry of Epic and athenaOne, name and sig first, details behind them).
  sections: [
    { key: 'main', label: 'Medication', columns: 2, fields: ['member_id', 'name', 'dose', 'frequency', 'indication', 'prescriber'] },
    { key: 'details', label: 'More details', columns: 2, collapsed: true, fields: ['route', 'as_needed', 'obtained', 'pharmacy', 'start_date', 'status', 'stop_date', 'stop_reason', 'adherence', 'source', 'last_verified_on', 'rxnorm_code', 'controlled', 'sensitive', 'long_acting', 'injection_every_days', 'injection_last_on', 'injection_next_on', 'notes', 'override_reason', 'override_by'] },
  ],
  listColumns: ['name', 'dose', 'frequency', 'prescriber', 'status', 'adherence', 'start_date', 'source'],
  defaultSort: { field: 'name', dir: 'asc' },
  hooks: {
    beforeSave: (ctx, next, existing) => {
      const start = toDay(next.start_date ?? existing?.start_date); const stop = toDay(next.stop_date ?? existing?.stop_date);
      if (start && stop && stop < start) throw badRequest('The stop date is before the start date.');
      // Taken again after it was stopped: the old stop date and reason go, or a record sent elsewhere still reads as ended. A new date in the same save is a planned end and stays.
      if (existing?.status === 'stopped' && next.status !== undefined && next.status !== 'stopped') {
        if (next.stop_date === undefined || toDay(next.stop_date) === toDay(existing.stop_date)) next.stop_date = null;
        next.stop_reason = null;
      }
      if (next.stop_date && next.status === undefined && (existing?.status ?? 'active') === 'active') next.status = 'stopped';
      if (!ctx.system && next.status === 'stopped' && existing && existing.status !== 'stopped' && !String(next.stop_reason ?? existing.stop_reason ?? '').trim()) throw badRequest('Stop reason is required.');
      // The next injection follows from the last one and the interval, unless a date is given.
      if ((next.injection_last_on !== undefined || next.injection_every_days !== undefined) && next.injection_next_on === undefined) {
        const last = toDay(next.injection_last_on !== undefined ? next.injection_last_on : existing?.injection_last_on); const every = Number(next.injection_every_days ?? existing?.injection_every_days ?? 0);
        if (last && every >= 1) { next.injection_next_on = addDays(last, every); next.long_acting = true; }
      }
    },
  },
});

defineObject({
  key: 'medication_reconciliation', label: 'Medication review', plural: 'Medication reviews', group: 'clinical', icon: 'reconciliation', phi: true, hidden: true, dateField: 'performed_on',
  description: 'Medication reconciliation',
  nameTemplate: 'Medication review {performed_on}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), ref('transition_event_id', 'Transition event', 'transition_event'), date('performed_on', 'Date performed', { required: true, default: '$today', dates: 'not_future' }), user('performed_by', 'Performed by', { default: '$me' }),
    multi('sources', 'Sources', 'med_source'), json('items', 'Medications and decisions'), area('discrepancies', 'Discrepancies'), area('actions', 'Actions taken'),
    bool('prescriber_notified', 'Prescriber notified'), date('prescriber_notified_on', 'Prescriber notified date'), bool('member_has_list', 'Member has updated list'), bool('no_medications', 'Takes no medication', { readOnly: true }),
    datetime('completed_at', 'Completion date', { readOnly: true }), text('completed_by_name', 'Completed by', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'Medication review', columns: 2, fields: ['member_id', 'transition_event_id', 'performed_on', 'performed_by', 'sources', 'discrepancies', 'actions', 'prescriber_notified', 'prescriber_notified_on', 'member_has_list', 'completed_at', 'completed_by_name'] }],
  listColumns: ['performed_on', 'member_id', 'transition_event_id', 'performed_by', 'completed_at'],
  defaultSort: { field: 'performed_on', dir: 'desc' },
});

defineObject({
  key: 'allergy', label: 'Allergy', plural: 'Allergies', group: 'clinical', icon: 'alert', phi: true, hidden: true,
  description: 'Allergies and adverse reactions',
  nameField: 'allergen',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), text('allergen', 'Allergen', { required: true, searchable: true, drugName: 'allergy' }), pick('type', 'Type', 'allergy_type'), text('reaction', 'Reaction'),
    pick('severity', 'Severity', 'allergy_severity', { default: 'unknown' }), pick('status', 'Status', 'allergy_status', { default: 'active', required: true }), date('onset_date', 'Onset date', { dates: 'not_future' }),
    pick('source', 'Source', 'med_source', { default: 'member' }), bool('no_known_allergies', 'No known allergies', { }), user('reviewed_by', 'Reviewed by', { readOnly: true }), date('reviewed_on', 'Review date', { readOnly: true }), area('notes', 'Notes'),
  ],
  sections: [{ key: 'main', label: 'Allergy', columns: 2, fields: ['member_id', 'allergen', 'type', 'reaction', 'severity', 'status', 'onset_date', 'source', 'reviewed_by', 'reviewed_on', 'notes'] }],
  listColumns: ['allergen', 'type', 'reaction', 'severity', 'status'],
  defaultSort: { field: 'allergen', dir: 'asc' },
});

defineObject({
  key: 'vital_sign', label: 'Vital signs', plural: 'Vital signs', group: 'clinical', icon: 'heart', phi: true, hidden: true, dateField: 'taken_at',
  description: 'Vital signs',
  nameTemplate: 'Vitals {taken_at}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), datetime('taken_at', 'Date taken', { required: true, default: '$now', dates: 'not_future' }), user('taken_by', 'Taken by', { default: '$me' }), pick('source', 'Source', 'med_source'),
    num('height_in', 'Height (in)', { min: 5, max: 108 }), num('weight_lb', 'Weight (lb)', { min: 1, max: 1500 }), num('bmi', 'BMI', { readOnly: true }),
    num('systolic', 'Systolic', { min: 30, max: 300 }), num('diastolic', 'Diastolic', { min: 10, max: 200 }), num('pulse', 'Pulse (bpm)', { min: 10, max: 300 }),
    num('respirations', 'Respirations (per minute)', { min: 2, max: 100 }), num('temperature_f', 'Temperature (°F)', { min: 80, max: 115 }), num('oxygen_saturation', 'Oxygen saturation (%)', { min: 30, max: 100 }),
    num('pain', 'Pain (0-10)', { min: 0, max: 10 }), num('glucose', 'Glucose (mg/dL)', { min: 10, max: 1500 }), num('a1c', 'A1c (%)', { min: 2, max: 25 }), area('notes', 'Notes'),
  ],
  sections: [{ key: 'main', label: 'Vital signs', columns: 3, fields: ['member_id', 'taken_at', 'taken_by', 'source', 'height_in', 'weight_lb', 'bmi', 'systolic', 'diastolic', 'pulse', 'respirations', 'temperature_f', 'oxygen_saturation', 'pain', 'glucose', 'a1c', 'notes'] }],
  listColumns: ['taken_at', 'height_in', 'weight_lb', 'bmi', 'systolic', 'diastolic', 'pulse', 'taken_by'],
  defaultSort: { field: 'taken_at', dir: 'desc' },
  hooks: {
    beforeSave: (_ctx, next, existing) => {
      // A reading says what was measured: a line with a time and nothing else is no reading. And nothing is measured in the days to come.
      const of = (k: string) => (next[k] !== undefined ? next[k] : existing?.[k]);
      if (!['height_in', 'weight_lb', 'systolic', 'diastolic', 'pulse', 'respirations', 'temperature_f', 'oxygen_saturation', 'pain', 'glucose', 'a1c'].some((k) => of(k) !== null && of(k) !== undefined && of(k) !== '') && !String(of('notes') ?? '').trim()) throw badRequest('Enter at least one reading.');
      if (next.taken_at && new Date(String(next.taken_at)).getTime() > now().getTime() + 5 * 60_000) throw fieldError('taken_at', 'Date taken cannot be in the future.');
      const weight = next.weight_lb !== undefined ? next.weight_lb : existing?.weight_lb; const height = next.height_in !== undefined ? next.height_in : existing?.height_in;
      next.bmi = bmi(weight === null ? null : Number(weight), height === null ? null : Number(height));
      const sys = next.systolic ?? existing?.systolic; const dia = next.diastolic ?? existing?.diastolic;
      if (sys != null && dia != null && Number(dia) >= Number(sys)) throw fieldError('diastolic', 'The bottom blood pressure number should be lower than the top number.');
    },
  },
});

defineObject({
  key: 'immunization', label: 'Immunization', plural: 'Immunizations', group: 'clinical', icon: 'safety', phi: true, hidden: true, dateField: 'given_on',
  description: 'Immunizations',
  nameTemplate: '{vaccine}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), text('vaccine', 'Vaccine', { required: true, searchable: true }), text('cvx_code', 'CVX code', { maxLength: 10 }), date('given_on', 'Date given', { dates: 'not_future' }),
    pick('status', 'Status', 'immunization_status', { default: 'reported', required: true }), text('dose_number', 'Dose number'), text('lot_number', 'Lot number'), text('site', 'Body site in words'), text('administered_by', 'Administered by'),
    text('ndc_code', 'NDC', { maxLength: 14 }), text('maker_code', 'Manufacturer code (MVX)', { maxLength: 5 }), date('expires_on', 'Expiration date'), num('amount', 'Dose amount', { min: 0 }), pick('amount_unit', 'Dose unit', 'vaccine_unit', { default: 'mL' }), pick('route', 'Route', 'vaccine_route'), pick('body_site', 'Body site', 'vaccine_body_site'), pick('eligibility', 'Vaccine eligibility', 'vaccine_eligibility'), date('vis_given_on', 'Information statement given'),
    user('given_by', 'Given by'), user('ordered_by', 'Ordered by'), ref('site_id', 'Site', 'site'), pick('declined_by', 'Declined by', 'vaccine_declined_by'),
    pick('source', 'Source', 'med_source', { default: 'member' }), date('next_due', 'Next dose due date'), text('decline_reason', 'Decline reason'), area('notes', 'Notes'),
  ],
  sections: [{ key: 'main', label: 'Immunization', columns: 2, fields: ['member_id', 'vaccine', 'cvx_code', 'given_on', 'status', 'dose_number', 'source', 'administered_by', 'site', 'next_due', 'declined_by', 'decline_reason', 'notes'] },
    { key: 'given', label: 'Given here', columns: 2, fields: ['given_by', 'ordered_by', 'site_id', 'lot_number', 'maker_code', 'expires_on', 'ndc_code', 'amount', 'amount_unit', 'route', 'body_site', 'eligibility', 'vis_given_on'] }],
  listColumns: ['vaccine', 'given_on', 'status', 'dose_number', 'next_due', 'source'],
  defaultSort: { field: 'given_on', dir: 'desc' },
  hooks: { beforeSave: (_ctx, next, existing) => {
    const v = (k: string) => (next[k] === undefined ? existing?.[k] : next[k]);
    if (next.cvx_code) { next.cvx_code = String(next.cvx_code).trim(); if (!/^\d{2,3}$/.test(String(next.cvx_code))) throw badRequest('A CVX code has two or three digits.'); }
    if (next.ndc_code && !/^\d{10,11}$/.test(String(next.ndc_code).replace(/-/g, ''))) throw badRequest('An NDC has 10 or 11 digits.');
    if (next.maker_code) next.maker_code = String(next.maker_code).trim().toUpperCase();
    if (v('status') === 'given' && !v('given_on')) throw badRequest('Date given is required.');
  } },
});

defineObject({
  key: 'health_history', label: 'History entry', plural: 'Health history', items: 'History entries', group: 'clinical', icon: 'history', phi: true, hidden: true, restrictedField: 'sensitive',
  description: 'Surgeries and procedures, family history and social history', nameTemplate: '{name}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), pick('kind', 'Type', 'health_history_kind', { required: true }), text('name', 'Name', { required: true, searchable: true, maxLength: 200 }), text('code', 'Code', { maxLength: 20 }), pick('topic', 'Topic', 'social_history_topic'),
    pick('relationship', 'Relative', 'family_relationship'), num('age_at_onset', 'Age at onset', { min: 0, max: 120 }), bool('deceased', 'Relative is deceased'), date('happened_on', 'Date'), text('happened_text', 'Date in words', { maxLength: 60 }), text('provider', 'Provider', { maxLength: 120 }), text('facility', 'Facility', { maxLength: 160 }),
    pick('status', 'Status', 'social_history_status'), area('detail', 'Details'), pick('source', 'Source', 'med_source', { default: 'member' }), bool('sensitive', 'Restricted', { default: false }), area('notes', 'Notes'),
  ],
  sections: [{ key: 'main', label: 'History', columns: 2, fields: ['member_id', 'kind', 'name', 'topic', 'relationship', 'age_at_onset', 'deceased', 'happened_on', 'happened_text', 'provider', 'facility', 'status', 'detail', 'source', 'sensitive'] }],
  listColumns: ['name', 'kind', 'relationship', 'happened_on', 'status'], defaultSort: { field: 'happened_on', dir: 'desc' },
  hooks: { beforeSave: (_ctx, next, existing) => {
    const v = (k: string) => (next[k] === undefined ? existing?.[k] : next[k]);
    if (v('kind') === 'family' && !v('relationship')) throw badRequest('Relative is required.');
  } },
});

defineObject({
  key: 'sticky_note', label: 'Sticky note', plural: 'Sticky notes', group: 'care', icon: 'pushpin', hidden: true, phi: true, nameTemplate: '{text}', description: 'Short reminders at the top of a member’s chart',
  fields: [ref('member_id', 'Member', 'member', { required: true }), text('text', 'Text', { required: true, maxLength: 500 }), pick('category', 'Category', 'sticky_note_category'), bool('is_alert', 'Alert'), pick('visibility', 'Shown to', 'sticky_note_visibility', { required: true, default: 'staff' }), date('show_until', 'Show until')],
  sections: [{ key: 'main', label: 'Sticky note', columns: 1, fields: ['member_id', 'text', 'visibility', 'show_until'] }], listColumns: ['text', 'visibility', 'show_until'],
  rowFilter: (ctx, p) => `(t.visibility = 'staff' or t.created_by = ${p(ctx.user.id)})`,
});

defineObject({
  key: 'transition_event', taggable: true, label: 'Hospital stay or transition', plural: 'Transitions of care', group: 'clinical', icon: 'swap', numberPrefix: 'TR', phi: true, dateField: 'admit_date', route: '/clinical/hospital-follow-ups',
  description: 'Transitions of care',
  nameTemplate: '{number} {facility}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), ref('episode_id', 'Episode', 'episode'), pick('type', 'Event type', 'transition_type', { required: true }),
    text('facility', 'Facility', { searchable: true }), ref('facility_organization_id', 'Facility organization', 'organization'), date('admit_date', 'Admission date'), date('discharge_date', 'Discharge date'),
    text('reason', 'Reason'), text('diagnosis_code', 'Primary diagnosis code', { format: 'icd10' }), text('disposition', 'Disposition'), bool('planned', 'Planned'),
    pick('source', 'Source', 'transition_source', { required: true, default: 'staff' }), date('learned_on', 'Date learned', { default: '$today' }),
    date('follow_up_due', 'Follow-up due date', { }), date('follow_up_done_on', 'Live contact', { readOnly: true }), text('follow_up_how', 'Follow-up method', { readOnly: true }), ref('follow_up_note_id', 'Follow-up note', 'note', { readOnly: true }),
    date('pcp_visit_on', 'Provider visit completed', { readOnly: true }), bool('discharge_papers_received', 'Discharge documents received'), ref('medication_reconciliation_id', 'Medication reconciliation', 'medication_reconciliation', { readOnly: true }),
    user('owner_user_id', 'Follow-up owner', { help: 'Leave blank to assign the lead of a recent transition or the care manager.' }), user('backup_user_id', 'Backup owner'), datetime('acknowledged_at', 'Acknowledgment date', { readOnly: true }), user('acknowledged_by', 'Acknowledged by', { readOnly: true }),
    bool('readmission', 'Readmission within 30 days', { readOnly: true }), area('notes', 'Notes'),
    datetime('ack_due_at', 'Acknowledgment due', { readOnly: true }), datetime('escalated_at', 'Escalation date', { readOnly: true }), bool('ends_service', 'Ends ECM services', { readOnly: true }), user('taken_over_from', 'Transferred from', { readOnly: true }), text('source_detail', 'Source detail', { }),
    pick('case_decision', 'Case after this', 'case_decision', { readOnly: true }), user('case_decided_by', 'Decided by', { readOnly: true }), user('case_decided_with', 'Decided with', { readOnly: true }), date('case_decided_on', 'Decided on', { readOnly: true }), area('case_decision_reason', 'Reason for the decision', { readOnly: true }),
    // Transitional care (rules in modules/clinical/tcs-rules.ts): who confirmed the path, what was found, and the clocks that follow.
    pick('status', 'Status', 'transition_status', { default: 'open', readOnly: true }), json('steps', 'Step history', { readOnly: true }),
    pick('care_path', 'Care path', 'care_path', { readOnly: true }), json('screen_answers', 'Risk screen', { readOnly: true }), user('screened_by', 'Path confirmed by', { readOnly: true }), date('screened_on', 'Path confirmed on', { readOnly: true }), area('screen_note', 'Risk screen note', { readOnly: true }),
    datetime('plan_aware_at', 'Plan notified of the event', { max: 0 }), datetime('manager_told_at', 'Care manager notified', { readOnly: true }), bool('direct_notice', 'Notice came directly from the facility'), ref('custody_stay_id', 'Custody stay', 'custody_stay', { readOnly: true }),
    date('visit_due', 'Provider visit due', { readOnly: true }), text('visit_provider', 'Follow-up provider', { readOnly: true }), ref('visit_moved_to_id', 'Visit counts from transition', 'transition_event', { readOnly: true }), ref('prior_transition_id', 'Earlier transition', 'transition_event', { readOnly: true }),
    date('assessed_on', 'Discharge risk assessment', { readOnly: true }), user('assessed_by', 'Assessed by', { readOnly: true }), area('destination', 'Destination and support', { readOnly: true }), area('safety_barriers', 'Home safety', { readOnly: true }), area('medical_barriers', 'Medical needs', { readOnly: true }), area('social_barriers', 'Social barriers', { readOnly: true }), text('assessment_shared_with', 'Assessment shared with', { readOnly: true }),
    date('summary_requested_on', 'Discharge summary requested', { readOnly: true }), date('summary_received_on', 'Discharge summary received', { readOnly: true }), pick('plan_accepted', 'Member agrees with the discharge plan', 'yes_no_unknown', { readOnly: true }), pick('plan_understood', 'Member explained the plan back', 'yes_no_unknown', { readOnly: true }), text('plan_language', 'Language of the discharge plan', { readOnly: true }),
    date('pcp_sent_on', 'Sent to primary care', { readOnly: true }), date('pcp_received_on', 'Primary care confirmed receipt', { readOnly: true }), date('facility_sent_on', 'Sent to the next facility', { readOnly: true }), date('facility_received_on', 'Next facility confirmed receipt', { readOnly: true }),
    date('facility_med_review_on', 'Facility medication reconciliation', { readOnly: true }), text('facility_med_review_by', 'Facility reconciliation by', { readOnly: true }), date('licensed_med_review_on', 'Licensed medication reconciliation after discharge', { readOnly: true }), text('licensed_med_review_by', 'Licensed reconciliation by', { readOnly: true }), text('med_barriers', 'Medication problems found', { readOnly: true }),
    json('supports', 'Services and supports', { readOnly: true }), date('team_told_on', 'Care team contact given to the member', { readOnly: true }), text('team_told_how', 'How it was given', { readOnly: true }),
    date('contact_missed_on', 'Contact deadline missed', { readOnly: true }), date('visit_missed_on', 'Visit deadline missed', { readOnly: true }), date('closed_on', 'Closed on', { readOnly: true }), user('closed_by', 'Closed by', { readOnly: true }), area('closing_note', 'Closing note', { readOnly: true }),
  ],
  sections: [
    { key: 'main', label: 'Event', columns: 3, fields: ['number', 'member_id', 'episode_id', 'type', 'facility', 'facility_organization_id', 'admit_date', 'discharge_date', 'reason', 'diagnosis_code', 'disposition', 'planned', 'source', 'source_detail', 'learned_on', 'readmission', 'ends_service'] },
    { key: 'follow', label: 'Follow-up', columns: 3, fields: ['owner_user_id', 'backup_user_id', 'follow_up_due', 'follow_up_done_on', 'follow_up_how', 'follow_up_note_id', 'pcp_visit_on', 'discharge_papers_received', 'medication_reconciliation_id', 'ack_due_at', 'acknowledged_at', 'acknowledged_by', 'escalated_at', 'taken_over_from', 'case_decision', 'case_decided_by', 'case_decided_with', 'case_decided_on', 'case_decision_reason', 'notes'] },
    { key: 'path', label: 'Transitional care', columns: 3, fields: ['status', 'care_path', 'screened_on', 'screened_by', 'plan_aware_at', 'direct_notice', 'manager_told_at', 'visit_due', 'visit_provider', 'prior_transition_id', 'visit_moved_to_id', 'team_told_on', 'team_told_how', 'screen_note'] },
    { key: 'discharge', label: 'Discharge plan', columns: 3, fields: ['assessed_on', 'assessed_by', 'assessment_shared_with', 'destination', 'safety_barriers', 'medical_barriers', 'social_barriers', 'summary_requested_on', 'summary_received_on', 'plan_language', 'plan_accepted', 'plan_understood', 'pcp_sent_on', 'pcp_received_on', 'facility_sent_on', 'facility_received_on'] },
    { key: 'medicines', label: 'Medication reconciliation', columns: 3, fields: ['facility_med_review_on', 'facility_med_review_by', 'licensed_med_review_on', 'licensed_med_review_by', 'med_barriers'] },
    { key: 'closing', label: 'Closing', columns: 3, fields: ['closed_on', 'closed_by', 'closing_note'] },
  ],
  listColumns: ['number', 'member_id', 'type', 'facility', 'care_path', 'admit_date', 'discharge_date', 'follow_up_due', 'follow_up_done_on', 'visit_due', 'pcp_visit_on', 'status'],
  defaultSort: { field: 'admit_date', dir: 'desc' },
  hooks: {
    beforeSave: async (ctx, next, existing) => {
      const admit = toDay(next.admit_date ?? existing?.admit_date); const discharge = toDay(next.discharge_date !== undefined ? next.discharge_date : existing?.discharge_date);
      if (admit && discharge && discharge < admit) throw badRequest('The discharge date is before the admission date.');
      const { timezone, settings } = await agencyFacts(ctx);
      const today = dayIn(timezone, now());
      if (admit && admit > today) throw badRequest('The admission date cannot be in the future.');
      if (discharge && (next.discharge_date !== undefined) && discharge !== toDay(existing?.discharge_date) && next.follow_up_due === undefined) next.follow_up_due = addDays(discharge, settings.transitionFollowUpDays);
      const done = toDay(next.follow_up_done_on ?? existing?.follow_up_done_on);
      if (done && discharge && done < discharge) throw badRequest('The follow-up date is before the discharge date.');
      if (!existing && admit) {
        const memberId = next.member_id;
        const earlier = await ctx.query(`select 1 from o_transition_event where agency_id = $1 and member_id = $2 and deleted_at is null and discharge_date is not null and discharge_date <= $3::date and discharge_date >= ($3::date - 30) and type in ('hospital_admission','psychiatric_admission') limit 1`, [ctx.agencyId, memberId, admit]);
        if (earlier.length && ['hospital_admission', 'psychiatric_admission'].includes(String(next.type))) next.readmission = true;
      }
    },
  },
});

defineObject({
  key: 'pregnancy', taggable: true, label: 'Pregnancy', plural: 'Pregnancies', group: 'clinical', icon: 'heart', numberPrefix: 'PG', phi: true, dateField: 'due_date', route: '/clinical/pregnancies',
  description: 'Pregnancy and postpartum support',
  nameTemplate: '{number}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), ref('episode_id', 'Episode', 'episode'), pick('status', 'Status', 'transition_status', { default: 'open', readOnly: true }), date('identified_on', 'Date identified', { required: true, default: '$today' }), pick('source', 'Source', 'transition_source', { required: true, default: 'staff' }),
    date('due_date', 'Estimated due date'), text('provider_name', 'Prenatal provider'), phone('provider_phone', 'Provider phone'), date('first_visit_on', 'First prenatal visit'), date('plan_told_on', 'Plan notified on', { readOnly: true }), text('plan_told_how', 'How the plan was notified', { readOnly: true }), user('owner_user_id', 'Lead', { default: '$me' }), user('backup_user_id', 'Backup'),
    pick('care_path', 'Intensity', 'care_path', { readOnly: true }), json('screen_answers', 'Risk screen', { readOnly: true }), user('screened_by', 'Intensity confirmed by', { readOnly: true }), date('screened_on', 'Intensity confirmed on', { readOnly: true }), area('screen_note', 'Risk screen note', { readOnly: true }), date('rescreen_due', 'Screen again by', { readOnly: true }), text('rescreen_why', 'Reason for rescreening', { readOnly: true }),
    date('started_on', 'Support started', { readOnly: true }), date('ended_on', 'Date the pregnancy ended', { readOnly: true }), pick('outcome', 'Outcome', 'pregnancy_outcome', { readOnly: true }), bool('infant_support', 'Infant support applies', { readOnly: true }), date('contact_on', 'Live contact after the pregnancy ended', { readOnly: true }), date('contact_due', 'Live contact due', { readOnly: true }), date('later_discharge_on', 'Latest unrelated discharge', { readOnly: true }),
    date('support_until', 'Support continues at least until', { readOnly: true }), json('supports', 'Birthing supports', { readOnly: true }), date('contact_missed_on', 'Contact deadline missed', { readOnly: true }), date('closed_on', 'Closed on', { readOnly: true }), user('closed_by', 'Closed by', { readOnly: true }), area('closing_note', 'Closing note', { readOnly: true }), area('notes', 'Notes'), json('steps', 'Step history', { readOnly: true }),
  ],
  sections: [
    { key: 'main', label: 'Pregnancy', columns: 3, fields: ['number', 'member_id', 'episode_id', 'status', 'identified_on', 'source', 'due_date', 'provider_name', 'provider_phone', 'first_visit_on', 'plan_told_on', 'plan_told_how', 'owner_user_id', 'backup_user_id', 'notes'] },
    { key: 'path', label: 'Support', columns: 3, fields: ['care_path', 'screened_on', 'screened_by', 'screen_note', 'rescreen_due', 'rescreen_why', 'started_on', 'ended_on', 'outcome', 'infant_support', 'contact_due', 'contact_on', 'later_discharge_on', 'support_until'] },
    { key: 'closing', label: 'Closing', columns: 3, fields: ['closed_on', 'closed_by', 'closing_note'] },
  ],
  listColumns: ['number', 'member_id', 'care_path', 'due_date', 'owner_user_id', 'contact_due', 'contact_on', 'support_until', 'status'],
  defaultSort: { field: 'created_at', dir: 'desc' },
  // How a pregnancy ended is private: the people working on it, whoever recorded it, and staff allowed to see sensitive information.
  rowFilter: (ctx, p) => (ctx.can('phi.sensitive') ? null : `(t.owner_user_id = ${p(ctx.user.id)} or t.backup_user_id = ${p(ctx.user.id)} or t.created_by = ${p(ctx.user.id)} or exists (select 1 from o_episode e where e.agency_id = t.agency_id and e.member_id = t.member_id and e.deleted_at is null and (e.care_manager_id = ${p(ctx.user.id)} or e.backup_care_manager_id = ${p(ctx.user.id)})))`),
  hooks: { beforeSave: async (ctx, next, existing) => {
    const identified = toDay(next.identified_on ?? existing?.identified_on); const { timezone } = await agencyFacts(ctx); const today = dayIn(timezone, now());
    if (identified && identified > today) throw badRequest('The date identified cannot be in the future.');
    if (!existing) {
      const [open] = await ctx.query<{ number: string }>(`select number from o_pregnancy where agency_id = $1 and member_id = $2 and deleted_at is null and status = 'open' limit 1`, [ctx.agencyId, next.member_id]);
      if (open) throw badRequest(`This member already has an open pregnancy record, ${open.number}.`);
    }
  } },
});

defineObject({
  key: 'transition_contact', taggable: true, noTagsFrom: ['note_id'], label: 'Transition contact', plural: 'Transition contacts', group: 'clinical', icon: 'phone', phi: true, hidden: true, dateField: 'happened_on',
  description: 'Contacts and provider visits after a transition or a pregnancy',
  nameTemplate: '{purpose} {happened_on}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true, readOnly: true }), ref('transition_event_id', 'Transition', 'transition_event', { readOnly: true }), ref('pregnancy_id', 'Pregnancy', 'pregnancy', { readOnly: true }), pick('purpose', 'Purpose', 'contact_purpose', { required: true, readOnly: true }),
    date('happened_on', 'Date', { required: true, readOnly: true }), pick('outcome', 'Outcome', 'transition_contact_outcome', { required: true, readOnly: true }), pick('method', 'Contact method', 'transition_contact_method', { readOnly: true }), date('booked_for', 'Visit date', { readOnly: true }),
    text('provider_name', 'Provider name', { readOnly: true }), pick('provider_role', 'Provider', 'visit_provider_role', { readOnly: true }), ref('note_id', 'Note', 'note', { readOnly: true }), user('staff_id', 'Staff', { readOnly: true }), area('details', 'Details', { readOnly: true }), bool('entered_in_error', 'Entered in error', { readOnly: true }), text('error_reason', 'Reason for the correction', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'Contact', columns: 2, fields: ['member_id', 'transition_event_id', 'pregnancy_id', 'purpose', 'happened_on', 'outcome', 'method', 'booked_for', 'provider_name', 'provider_role', 'note_id', 'staff_id', 'details', 'entered_in_error', 'error_reason'] }],
  listColumns: ['happened_on', 'member_id', 'purpose', 'outcome', 'method', 'provider_name', 'staff_id'], defaultSort: { field: 'happened_on', dir: 'desc' },
  // A contact logged for a pregnancy is read by the same people as the pregnancy.
  rowFilter: (ctx, p) => (ctx.can('phi.sensitive') ? null : `(t.pregnancy_id is null or t.created_by = ${p(ctx.user.id)} or exists (select 1 from o_pregnancy g where g.id = t.pregnancy_id and (g.owner_user_id = ${p(ctx.user.id)} or g.backup_user_id = ${p(ctx.user.id)} or exists (select 1 from o_episode e where e.agency_id = g.agency_id and e.member_id = g.member_id and e.deleted_at is null and (e.care_manager_id = ${p(ctx.user.id)} or e.backup_care_manager_id = ${p(ctx.user.id)})))))`),
  hooks: { beforeSave: keepDefaults },
});

defineObject({
  key: 'lab_result', label: 'Lab result', plural: 'Lab results', group: 'clinical', icon: 'experiment', phi: true, hidden: true, restrictedField: 'sensitive', dateField: 'collected_on',
  description: 'Lab results',
  nameTemplate: '{test_name}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), text('test_name', 'Test name', { required: true, searchable: true }), text('loinc_code', 'LOINC code', { maxLength: 20 }),
    text('value', 'Result', { required: true }), text('unit', 'Unit'), text('reference_range', 'Reference range'), pick('flag', 'Flag', 'lab_flag', { default: 'unknown' }),
    date('collected_on', 'Collection date', { dates: 'not_future' }), date('resulted_on', 'Result date', { dates: 'not_future' }), text('ordering_provider', 'Ordering provider'), text('lab_name', 'Laboratory'), pick('source', 'Source', 'med_source', { default: 'other' }),
    user('entered_by', 'Entered by', { default: '$me', readOnly: true }), bool('sensitive', 'Restricted', { }), area('notes', 'Notes'),
    // Set when the result answers an order: who reviewed it, whether the member can see it, and the result that replaced it.
    ref('order_id', 'Order', 'clinical_order', { readOnly: true }), pick('result_status', 'Result status', 'result_status', { default: 'final' }), pick('review', 'Review', 'result_review', { readOnly: true }), user('reviewed_by', 'Reviewed by', { readOnly: true }), datetime('reviewed_at', 'Reviewed', { readOnly: true }), text('review_comment', 'Review comment', { readOnly: true }),
    user('performed_by', 'Performed by'), text('lot_number', 'Test kit lot', { maxLength: 60 }), date('kit_expires_on', 'Test kit expiration date'), ref('document_id', 'Report on file', 'document'), datetime('released_at', 'Shared with the member', { readOnly: true }), text('member_comment', 'Comment for the member', { readOnly: true }), text('withheld_reason', 'Reason not shared', { readOnly: true }), ref('replaced_by_id', 'Replaced by', 'lab_result', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'Lab result', columns: 2, fields: ['member_id', 'test_name', 'loinc_code', 'value', 'unit', 'reference_range', 'flag', 'collected_on', 'resulted_on', 'ordering_provider', 'lab_name', 'source', 'entered_by', 'result_status', 'performed_by', 'lot_number', 'kit_expires_on', 'document_id', 'sensitive', 'notes'] }],
  listColumns: ['test_name', 'value', 'unit', 'flag', 'collected_on', 'lab_name'],
  defaultSort: { field: 'collected_on', dir: 'desc' },
  hooks: { beforeSave: keepDefaults },
});

// ----- Consents and disclosures -----

/**
 * A consent is recorded as signed only with proof that someone signed: an electronic signature is a completed
 * signature request the signer finished in their own session (sealed copy); a paper signature names where the
 * scanned copy is kept. Typing a name is not a signature.
 */
/** The agreement to electronic records is given on the signing page itself, before anything is signed: its event in the signing trail is the proof. */
/** The representative who signs for an adult: one of the member's own contacts, whose authority was checked and was in force that day. */
async function signsForAdult(ctx: HookContext, memberId: string, contactId: string | null | undefined, on: string): Promise<{ name: string; relationship: string | null }> {
  if (!contactId) throw fieldError('signer_contact_id', 'Choose who signed for the member. Their authority must be on file and checked.');
  const [contact] = await ctx.query<HelperFacts & { name: string; relationship: string | null }>(`select concat_ws(' ', first_name, last_name) as name, relationship, may_sign, authority_basis, authority_covers, valid_from::text, valid_until::text, revoked_on::text, authority_verified_on::text, outside_safety_hold from o_member_contact where id = $1 and member_id = $2 and agency_id = $3 and deleted_at is null`, [contactId, memberId, ctx.agencyId]);
  if (!contact) throw fieldError('signer_contact_id', 'This person is not among the member’s family and helpers.');
  const [member] = await ctx.query<MemberFacts>(`select date_of_birth::text as date_of_birth, is_minor_consent, safety_hold from o_member where id = $1 and agency_id = $2`, [memberId, ctx.agencyId]);
  const problem = helperProblem(contact, on, authorityFor(member!, on)); if (problem) throw fieldError('signer_contact_id', `${contact.name} cannot sign for the member. ${problem}`);
  return { name: contact.name, relationship: contact.relationship };
}

async function signatureProof(ctx: HookContext, method: string, requestId: string | null | undefined, documentId: string | null | undefined, memberId: string | null | undefined): Promise<string[]> {
  if (method === 'electronic') {
    if (!requestId) return ['Collect electronic signatures with a signature request (Documents › Signature requests), then select the completed request here.'];
    const [request] = await ctx.query<{ status: string; member_id: string | null }>(`select status, member_id from o_signature_request where id = $1 and agency_id = $2 and deleted_at is null`, [requestId, ctx.agencyId]);
    if (!request) return ['That signature request was not found.'];
    if (request.status !== 'completed') return ['That signature request is not signed yet. The consent can be recorded once everyone has signed.'];
    if (memberId && request.member_id && request.member_id !== memberId) return ['That signature request is for another member.'];
    return [];
  }
  if (method === 'written') {
    // A paper signature is the scan itself, uploaded to the member's documents; a typed location is not proof.
    if (!documentId) return ['Upload the scanned signed form. A paper signature is recorded with its scan.'];
    const [doc] = await ctx.query<{ id: string }>(`select id from o_document where id = $1 and agency_id = $2 and deleted_at is null`, [documentId, ctx.agencyId]);
    if (!doc) return ['The scanned form was not found.'];
  }
  return [];
}

defineObject({
  // Who receives what, and what a member permits inside a restricted case, is closed with the case. A form that counts for the member everywhere is not, unless its words give the case away (platform/types.ts).
  key: 'consent', taggable: true, aboutMemberOnly: (row) => MEMBER_WIDE.has(String(row.type)), tellsRestricted: async (agencyId, row) => (await import('../modules/security/telling-words.js')).tellingWords(agencyId, row), label: 'Consent', plural: 'Consents', group: 'clinical', icon: 'safety-certificate', numberPrefix: 'CON', phi: true, stageField: 'status', dateField: 'expires_on',
  description: 'Consents, authorizations and notices',
  nameTemplate: '{number} {type}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), ref('episode_id', 'Episode', 'episode'), pick('type', 'Consent type', 'consent_type', { required: true }),
    text('form_number', 'Form number'), text('form_edition', 'Form edition'), text('title', 'Title', { searchable: true }),
    pick('status', 'Status', 'consent_status', { readOnly: true, default: 'not_signed' }), bool('declined', 'Declined'), date('declined_on', 'Declined date'),
    json('criteria', 'AB 133 questions', { }),
    json('choices', 'Member choices', { }),
    pick('contact_choice', 'Contact preference', 'ascmi_contact_choice'), phone('contact_phone', 'Contact phone'),
    multi('categories', 'Information categories', 'disclosure_category'), text('recipient_name', 'Recipient'), ref('recipient_organization_id', 'Recipient organization', 'organization'), text('purpose', 'Purpose'),
    multi('signers', 'Signers', 'consent_signer'), text('signer_name', 'Signer name'), pick('signer_relationship', 'Relationship to member', 'relationship'), bool('legal_rep_authority', 'Representative authority on file'),
    user('determined_by', 'Signer determined by'), pick('method', 'Signature method', 'consent_method'), date('signed_on', 'Date signed'), date('received_on', 'Date received'),
    date('expires_on', 'Expiration date', { help: 'ASCMI forms end one year after signing, or at age 18 or a guardianship change if sooner.' }), text('expiry_event', 'Expiration event'),
    date('guardianship_changed_on', 'Guardianship change date', { later: true }),
    date('revocation_signed_on', 'Revocation signed date', { later: true }), date('revocation_received_on', 'Revocation received date', { later: true }), date('revocation_effective_on', 'Revocation effective date', { readOnly: true }), pick('revocation_method', 'Revocation method', 'consent_method', { later: true }), text('revocation_form', 'Revocation form', { readOnly: true }),
    date('superseded_on', 'Superseded date', { readOnly: true }), ref('superseded_by_id', 'Superseded by', 'consent', { readOnly: true }), date('ended_on', 'End date', { later: true }), text('ended_reason', 'End reason', { later: true }),
    ref('signature_request_id', 'Signature request', 'signature_request'), ref('document_id', 'Signed copy', 'document'), text('document_ref', 'Signed copy', { }), text('document_sha256', 'Signed copy hash', { maxLength: 64, later: true }), text('recording_ref', 'Recording reference'), bool('recording_agreed', 'Everyone on the call agreed to the recording'), text('witness', 'Witness'),
    bool('child_treatment', 'Child gets substance use treatment', { sensitive: true, help: 'Asked only for a young child. It decides whether the child signs beside the parent.' }),
    text('consent_basis', 'Consent basis', { readOnly: true, maxLength: 400, help: 'Determined from records at signing. It doesn’t change.' }),
    pick('language', 'Language', 'language', { readOnly: true }), ref('template_id', 'Consent form', 'document_template', { readOnly: true }), num('template_version', 'Form version', { readOnly: true }),
    ref('signer_contact_id', 'Signed for the member by', 'member_contact', { help: 'The person whose authority to sign was checked.' }), ref('form_response_id', 'Form response', 'form_response'), user('collected_by', 'Collected by', { default: '$me' }), date('reminder_on', 'Reminder date', { readOnly: true }), ref('reminder_task_id', 'Reminder task', 'task', { readOnly: true }), area('notes', 'Notes'),
  ],
  sections: [
    { key: 'main', label: 'Consent', columns: 3, fields: ['number', 'member_id', 'episode_id', 'type', 'title', 'form_number', 'form_edition', 'language', 'template_id', 'template_version', 'status', 'declined', 'declined_on'] },
    { key: 'scope', label: 'Scope', columns: 2, fields: ['contact_choice', 'contact_phone', 'categories', 'recipient_name', 'recipient_organization_id', 'purpose'] },
    { key: 'sign', label: 'Signature', columns: 3, fields: ['signers', 'signer_name', 'signer_relationship', 'legal_rep_authority', 'determined_by', 'method', 'signed_on', 'received_on', 'expires_on', 'expiry_event', 'guardianship_changed_on', 'collected_by', 'document_ref', 'document_sha256', 'recording_agreed', 'recording_ref', 'witness', 'form_response_id'] },
    { key: 'end', label: 'Revocation', columns: 3, fields: ['revocation_signed_on', 'revocation_received_on', 'revocation_effective_on', 'revocation_method', 'superseded_on', 'superseded_by_id', 'ended_on', 'ended_reason', 'reminder_on', 'notes'] },
  ],
  listColumns: ['number', 'member_id', 'type', 'status', 'signed_on', 'expires_on', 'method', 'collected_by'],
  defaultSort: { field: 'signed_on', dir: 'desc' },
  hooks: {
    beforeDelete: (_ctx, raw) => { if (raw.signed_on) throw badRequest('Signed consents are part of the legal record and can’t be deleted. Record a revocation.'); },
    beforeSave: async (ctx, next, existing) => {
      const value = <T>(key: string) => (next[key] !== undefined ? next[key] : existing?.[key]) as T;
      const type = String(value('type') ?? '');
      const memberId = value<string>('member_id');
      const { timezone, settings } = await agencyFacts(ctx);
      const today = dayIn(timezone, now());
      const signedOn = toDay(value('signed_on'));
      // A recorded verbal consent: only where the member's plan takes it, the form allows it, and with a staff witness or a
      // recording. A verbal agreement to a telehealth visit, noted in the chart, is not one of these.
      const spoken = value('method') === 'verbal' && !String(type).startsWith('telehealth') && Boolean(signedOn) && !existing?.signed_on && !isSystemWrite(next);
      const plan = spoken ? await verbalAccepted({ agency: { id: ctx.agencyId } }, memberId) : { ok: false, why: null };
      if (spoken) {
        if (!plan.ok) throw badRequest(plan.why!);
        if (value('template_id') && (await ctx.query<{ verbal_allowed: boolean | null }>(`select verbal_allowed from o_document_template where id = $1 and agency_id = $2`, [value('template_id'), ctx.agencyId]))[0]?.verbal_allowed === false) throw badRequest('This form does not allow a verbal consent.');
        await staffWitness(ctx.agencyId, value<string>('witness'), value<string>('recording_ref'), ctx.userName, value<boolean>('recording_agreed'));
      }
      const declined = value<boolean>('declined') === true;
      if (signedOn && signedOn > today) throw badRequest('The date signed cannot be in the future.');
      if (existing?.signed_on && !isSystemWrite(next)) {
        // What the member signed is never edited afterwards, nor the words about it. Only what happens to it later is added: a revocation, an end, a note.
        const touched = rewritten(next, existing, (k) => k.startsWith('revocation_') || AFTER_SIGNING.has(k), ['episode_id', 'document_id', 'document_ref', 'document_sha256', 'recording_ref']);
        if (touched.length) throw badRequest('A signed consent cannot be changed. To change the choices, record a new form; to end it, record a revocation.');
      }
      const members = memberId ? await ctx.query<{ date_of_birth: string | null; is_minor_consent?: boolean | null }>(`select date_of_birth, is_minor_consent from o_member where id = $1 and agency_id = $2`, [memberId, ctx.agencyId]) : [];
      const dob = toDay(members[0]?.date_of_birth);
      // Somebody signs for an adult only with an authority on file that was checked. What staff tick proves nothing (CLIN-181).
      const signs = (value('signers') ?? []) as string[];
      if (signedOn && !existing?.signed_on && !declined && !isSystemWrite(next) && memberId && dob && ageOn(dob, signedOn) >= minorRules.adultAge && signs.includes('representative') && !signs.includes('member')) {
        const person = await signsForAdult(ctx, memberId, value<string>('signer_contact_id'), signedOn);
        next.signer_name = person.name; next.signer_relationship = person.relationship; next.legal_rep_authority = true;
      }
      if (isAscmi(type)) {
        next.form_number = ascmiForms[type].number;
        if (!value('form_edition')) next.form_edition = ascmiForms[type].edition;
        if (signedOn && !existing?.signed_on && !declined) {
          const problems = ascmiProblems({
            type, choices: (value('choices') ?? {}) as Record<string, string>, contact_choice: String(value('contact_choice') ?? ''), contact_phone: value<string>('contact_phone'),
            signers: (value('signers') ?? []) as string[], determined_by: value<string>('determined_by'), method: String(value('method') ?? ''), signed_on: signedOn, date_of_birth: dob,
            sud_treatment: value<boolean | null>('child_treatment') ?? null, minor_consent: members[0]?.is_minor_consent === true,
            legal_rep_authority: value<boolean>('legal_rep_authority') === true, criteria: (value('criteria') ?? undefined) as { managed_care?: unknown } | undefined,
          }, { verbalConsentAccepted: plan.ok || isSystemWrite(next) });
          if (!isSystemWrite(next)) { const edition = value('form_edition') === ascmiForms[type].edition ? await (await import('../modules/consents/forms.js')).editionProblem(ctx.agencyId, type) : null; if (edition) problems.push(edition); }
          if (!value('criteria')) problems.push('Answer the three AB 133 questions to select the correct form.');
          problems.push(...await signatureProof(ctx, String(value('method') ?? ''), value<string>('signature_request_id'), value<string>('document_id'), memberId));
          if (problems.length) throw badRequest(problems.join(' '));
        }
      } else if (signedOn && !existing?.signed_on && !declined) {
        if (!value('method')) throw badRequest('Choose how it was signed.');
        // Agreeing to electronic records is each person's own act, on their own signing page or in the member website (PORT-103).
        if (type === 'electronic_records' && !isSystemWrite(next)) throw badRequest('Only the person can agree to electronic records, on their own signing page or in the member website.');
        const proof = type === 'electronic_records' ? [] : await signatureProof(ctx, String(value('method') ?? ''), value<string>('signature_request_id'), value<string>('document_id'), memberId);
        if (proof.length) throw badRequest(proof.join(' '));
        if (type === 'release_of_information') {
          if (!((value('categories') ?? []) as string[]).length) throw badRequest('Choose the kinds of information this release covers.');
          if (!value('recipient_name') && !value('recipient_organization_id')) throw badRequest('Name who may receive the information.');
          if (!value('expires_on') && !value('expiry_event')) throw badRequest('A release needs an end date or an event that ends it.');
        }
      }
      if (signedOn) {
        const expiry = consentExpiry({ type, signed_on: signedOn, date_of_birth: dob, guardianship_changed_on: toDay(value('guardianship_changed_on')), expires_on: toDay(value('expires_on')) });
        if (isAscmi(type)) next.expires_on = expiry;
        else if (expiry && expiry < signedOn) throw badRequest('The end date is before the date signed.');
      }
      const revSigned = toDay(value('revocation_signed_on')); const revReceived = toDay(value('revocation_received_on'));
      if (revSigned || revReceived) {
        if (!signedOn) throw badRequest('There is no signed consent to revoke.');
        if (!revSigned || !revReceived) throw badRequest('Enter both the date the revocation was signed and the date it was received.');
        if (!isDay(revSigned) || !isDay(revReceived)) throw badRequest('Enter the revocation dates.');
        if (revReceived < revSigned) throw badRequest('The revocation cannot be received before it is signed.');
        if (revSigned < signedOn) throw badRequest('The revocation is dated before the consent.');
        if (revReceived > today) throw badRequest('The date received cannot be in the future.');
        const method = value<string>('revocation_method');
        if (isAscmi(type) && method === 'verbal') throw badRequest('A revocation is made in writing (paper or electronic signature).');
        if (!method) throw badRequest('Choose how the revocation was signed.');
        next.revocation_effective_on = revocationEffective(revSigned, revReceived);
        if (isAscmi(type)) next.revocation_form = 'DHCS 0310';
      }
      if (declined && !value('declined_on')) next.declined_on = today;
      const facts: ConsentFacts = {
        type, signed_on: signedOn, expires_on: toDay(next.expires_on !== undefined ? next.expires_on : existing?.expires_on), declined,
        revocation_signed_on: revSigned, revocation_received_on: revReceived, superseded_on: toDay(value('superseded_on')), ended_on: toDay(value('ended_on')),
      };
      next.status = consentStatus(facts, today, settings.consentReminderDays);
      if (facts.expires_on) next.reminder_on = addDays(facts.expires_on, -settings.consentReminderDays);
    },
    afterSave: async (ctx, saved, existing) => {
      await keepConsentClosed(ctx.agencyId, saved.id);
      // The AB 133 answers given here are the episode's answers too, so the workflow step that asks them is answered.
      const criteria = saved.criteria as { managed_care?: unknown; bh_services?: unknown; ji_prerelease?: unknown } | null;
      if (isAscmi(saved.type) && criteria && JSON.stringify(criteria) !== JSON.stringify(existing?.criteria ?? null)) {
        const answers = [criteria.managed_care, criteria.bh_services, criteria.ji_prerelease];
        // The answers are about the member, so they reach a restricted case as well; nothing of it is read here.
        if (answers.every((a) => typeof a === 'boolean')) {
          await openTags('follow-up', () => ctx.query(
            `update o_episode set ab133_managed_care = $3, ab133_bh_services = $4, ab133_ji_prerelease = $5, updated_at = $6
              where agency_id = $1 and deleted_at is null and coalesce(stage, 'referral') <> 'closed' and (id = $2 or ($2::uuid is null and member_id = $7))`,
            [ctx.agencyId, saved.episode_id ?? null, answers[0], answers[1], answers[2], now(), saved.member_id],
          ));
        }
      }
      // A new ASCMI form takes effect the day it is signed; the earlier one is marked as replaced that day.
      if (isAscmi(saved.type) && saved.signed_on && !existing?.signed_on && !saved.declined) {
        const today = dayIn((await agencyFacts(ctx)).timezone, now());
        await openTags('consent check', () => ctx.query(
          `update o_consent set superseded_on = $4::date, superseded_by_id = $3, status = case when $4::date <= $5::date then 'superseded' else status end, updated_at = $6
            where agency_id = $1 and member_id = $2 and id <> $3 and deleted_at is null and type in ('ascmi_ab133','ascmi_non_ab133') and signed_on is not null and signed_on <= $4::date
              and superseded_on is null and coalesce(declined, false) = false`,
          [ctx.agencyId, saved.member_id, saved.id, toDay(saved.signed_on), today, now()],
        ));
      }
    },
  },
});

list('disclosure_delivery', 'Delivery', [c('waiting', 'Not confirmed', 'gold'), c('received', 'Received', 'green'), c('failed', 'Failed', 'red')], true);
defineObject({
  key: 'disclosure', label: 'Disclosure', plural: 'Disclosure log', items: 'Disclosures', group: 'clinical', icon: 'export', numberPrefix: 'DIS', phi: true, addOnly: true, kept: true, route: '/compliance/disclosures', dateField: 'disclosed_at',
  description: 'Disclosures of member information',
  nameTemplate: '{number} {recipient_name}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), ref('episode_id', 'Episode', 'episode'), text('recipient_name', 'Recipient', { required: true, searchable: true }),
    ref('recipient_organization_id', 'Recipient organization', 'organization'), ref('care_team_member_id', 'Care team member', 'care_team_member'), pick('recipient_state', 'Recipient state', 'us_state'), text('recipient_address', 'Recipient address'), bool('out_of_state', 'Out-of-state recipient'),
    pick('purpose', 'Purpose', 'disclosure_purpose', { required: true }), text('purpose_detail', 'Purpose details'), multi('categories', 'Information categories', 'disclosure_category', { required: true }),
    area('description', 'Description', { required: true }), pick('route', 'Submission method', 'share_route'), pick('legal_basis', 'Legal basis', 'disclosure_basis', { required: true }),
    ref('consent_id', 'Consent', 'consent'), area('basis_detail', 'Basis detail', { readOnly: true }), json('check_result', 'Sharing check result', { readOnly: true }),
    datetime('disclosed_at', 'Date and time', { required: true, default: '$now', dates: 'not_future' }), user('disclosed_by', 'Disclosed by', { default: '$me', readOnly: true }),
    ref('referral_out_id', 'Referral', 'referral_out'), text('document_ref', 'Document'), json('files', 'Files sent', { readOnly: true }), ref('route_id', 'Confirmed address or number', 'partner_route', { readOnly: true }), pick('delivery', 'Delivery', 'disclosure_delivery', { readOnly: true }), date('delivery_on', 'Delivery date', { readOnly: true }), user('delivery_by', 'Delivery recorded by', { readOnly: true }), area('delivery_note', 'Delivery comments', { readOnly: true }), bool('part2_notice', 'Part 2 notice sent with it', { readOnly: true }),
    ref('corrects_id', 'Corrects', 'disclosure', { readOnly: true }), area('correction', 'Correction', { readOnly: true }), bool('voided', 'Entered in error', { readOnly: true }),
    date('suspended_until', 'Not shown to the member until', { readOnly: true }), text('suspended_for', 'Requested by agency', { readOnly: true }), pick('suspended_form', 'Request', 'delay_form', { readOnly: true }), date('suspended_stated_on', 'Request date', { readOnly: true }),
  ],
  sections: [
    { key: 'main', label: 'Disclosure', columns: 2, fields: ['number', 'member_id', 'episode_id', 'recipient_name', 'recipient_organization_id', 'recipient_state', 'recipient_address', 'care_team_member_id', 'purpose', 'purpose_detail', 'categories', 'description', 'route', 'route_id', 'disclosed_at', 'disclosed_by', 'delivery', 'delivery_on', 'delivery_by', 'delivery_note', 'document_ref', 'files', 'referral_out_id'] },
    { key: 'basis', label: 'Legal basis', columns: 2, fields: ['legal_basis', 'consent_id', 'basis_detail', 'part2_notice'] },
  ],
  listColumns: ['disclosed_at', 'member_id', 'recipient_name', 'purpose', 'categories', 'legal_basis', 'disclosed_by'],
  defaultSort: { field: 'disclosed_at', dir: 'desc' },
  hooks: {
    beforeSave: (_ctx, next, existing) => {
      if (existing && !isSystemWrite(next)) throw badRequest('Disclosure log entries can’t be edited. Correct the entry instead.');
      // Every entry comes through writeDisclosure (modules/compliance/disclosures.ts), after the check of its own path.
      if (!existing && !isSystemWrite(next)) throw badRequest('Log disclosures from the member’s record so the consent check runs.');
      // One without a legal basis is only what already happened, and says why (logDisclosure, `happened`).
      if (!existing && next.legal_basis === 'none' && !next.basis_detail) throw badRequest('Information cannot be shared without a legal basis.');
    },
    beforeDelete: () => { throw badRequest('Disclosure log entries can’t be deleted. Correct the entry instead.'); },
  },
});

// ----- Referrals out -----
defineObject({
  key: 'referral_out', taggable: true, label: 'Outgoing referral', plural: 'Outgoing referrals', group: 'clinical', icon: 'send', numberPrefix: 'RO', phi: true, stageField: 'status', dateField: 'follow_up_date', route: '/referrals-out',
  description: 'Outgoing referrals',
  nameTemplate: '{number} {service}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), ref('episode_id', 'Episode', 'episode'), pick('service', 'Service', 'referral_out_service', { required: true }), pick('handover', 'Kind', 'referral_handover', { default: 'referral' }), text('taken_over_by', 'Taken over by', { maxLength: 200, visibleWhen: { field: 'handover', in: ['warm_handoff', 'crisis_escalation'] } }), datetime('taken_over_at', 'Taken over', { visibleWhen: { field: 'handover', in: ['warm_handoff', 'crisis_escalation'] } }), text('case_management_team', 'Case management team', { readOnly: true }), text('service_detail', 'Service details', { searchable: true }), ref('need_id', 'Need', 'need_category'), ref('resource_id', 'Directory listing', 'resource'),
    ref('organization_id', 'Receiving organization', 'organization'), text('organization_name', 'Organization name', { searchable: true }), ref('contact_id', 'Contact', 'contact'), text('contact_name', 'Contact name'), phone('contact_phone', 'Contact phone'),
    area('reason', 'Referral reason'), area('what_was_sent', 'Information sent'), multi('shared_kinds', 'Information disclosed', 'disclosure_category', { readOnly: true }), pick('route', 'Submission method', 'share_route'), ref('route_id', 'Referral route', 'partner_route'), pick('external_network', 'External referral network', 'referral_network'), text('external_reference', 'Network reference number', { maxLength: 100, visibleWhen: { field: 'external_network', in: ['unite_us', 'findhelp', '211', 'other'] } }), date('sent_on', 'Date sent'), user('sent_by', 'Sent by'),
    pick('consent_basis', 'Sharing basis', 'sharing_basis', { required: true, default: 'none' }), ref('consent_id', 'Consent', 'consent'), ref('disclosure_id', 'Disclosure', 'disclosure', { readOnly: true }),
    bool('plan_tracked', 'Tracked by the health plan'), ref('payer_id', 'Health plan', 'payer', { requiredWhen: [{ field: 'plan_tracked', in: [true] }] }), pick('referral_type', 'Referral type', 'referral_type', { visibleWhen: { field: 'plan_tracked', in: [true] } }), pick('referrer_kind', 'Referring individual relationship', 'referrer_kind', { visibleWhen: { field: 'plan_tracked', in: [true] } }),
    pick('authorization_status', 'Authorization status', 'plan_auth_status', { readOnly: true }), date('authorization_decision_on', 'Authorization decision date', { readOnly: true }), bool('plan_denied', 'Authorization denied', { readOnly: true }),
    pick('status', 'Status', 'referral_out_status', { readOnly: true }), text('decline_reason', 'Reason declined', { maxLength: 500, readOnly: true }), pick('loop_status', 'Referral status', 'referral_loop_status', { readOnly: true }), date('last_status_on', 'Last status date', { readOnly: true }), date('accepted_on', 'Acceptance date', { readOnly: true }), json('status_history', 'Status history', { readOnly: true }),
    /** The receiver sent it back and named somebody else. Nothing goes there before staff check the consent for that organization (EXCH-198). */ json('forwarded', 'Suggested organization', { readOnly: true }),
    pick('closure_reason', 'Loop closure reason', 'referral_loop_closure', { readOnly: true }), date('closed_on', 'Closed date', { readOnly: true }),
    pick('outcome', 'Outcome', 'referral_out_outcome'), date('outcome_date', 'Outcome date'), area('outcome_notes', 'Outcome notes'), pick('outcome_source', 'Outcome recorded by', 'answer_source', { readOnly: true }), text('outcome_by', 'Outcome recorded by (name)', { readOnly: true }), date('first_service_on', 'First service date'),
    ref('screening_response_id', 'Screening', 'form_response', { readOnly: true }), area('screening_summary', 'Screening result', { readOnly: true }),
    date('follow_up_date', 'Next follow-up date'), user('follow_up_owner_id', 'Follow-up owner', { default: '$me' }), ref('follow_up_task_id', 'Follow-up task', 'task', { readOnly: true }), datetime('stale_since', 'Needs follow-up since', { readOnly: true }), num('follow_up_count', 'Follow-up count', { readOnly: true, default: 0 }),
    ref('prior_referral_id', 'Prior referral', 'referral_out'), /** The incoming referral it answers, when the person was referred elsewhere: a sensitive tag comes along (engine, tagsFrom). */ ref('referral_id', 'From referral', 'referral'), ref('goal_id', 'Care plan goal', 'care_plan_goal'), ref('note_id', 'From note', 'note'), pick('priority', 'Priority', 'priority', { default: 'normal' }),
  ],
  sections: [
    { key: 'main', label: 'Referral', columns: 3, fields: ['number', 'member_id', 'episode_id', 'handover', 'taken_over_by', 'taken_over_at', 'service', 'service_detail', 'case_management_team', 'need_id', 'resource_id', 'priority', 'organization_id', 'organization_name', 'contact_id', 'contact_name', 'contact_phone', 'reason', 'goal_id', 'referral_id', 'prior_referral_id', 'screening_response_id', 'screening_summary'] },
    { key: 'sent', label: 'Information sent', columns: 3, fields: ['what_was_sent', 'shared_kinds', 'route', 'route_id', 'external_network', 'external_reference', 'sent_on', 'sent_by', 'consent_basis', 'consent_id', 'disclosure_id'] },
    { key: 'loop', label: 'Status and outcome', columns: 3, fields: ['status', 'decline_reason', 'plan_tracked', 'payer_id', 'referral_type', 'referrer_kind', 'authorization_status', 'authorization_decision_on', 'plan_denied', 'loop_status', 'last_status_on', 'accepted_on', 'closure_reason', 'closed_on', 'outcome', 'outcome_date', 'outcome_source', 'outcome_by', 'first_service_on', 'outcome_notes'] },
    { key: 'follow', label: 'Follow-up', columns: 3, fields: ['follow_up_date', 'follow_up_owner_id', 'follow_up_task_id', 'follow_up_count'] },
  ],
  listColumns: ['number', 'member_id', 'service', 'organization_name', 'sent_on', 'status', 'loop_status', 'follow_up_date', 'follow_up_owner_id'],
  defaultSort: { field: 'sent_on', dir: 'desc' },
  hooks: {
    beforeDelete: (_ctx, raw) => { if (raw.sent_on) throw badRequest('Sent referrals are part of the legal record and can’t be deleted. Close the referral.'); },
    beforeSave: async (ctx, next, existing) => {
      const value = (key: string) => (next[key] !== undefined ? next[key] : existing?.[key]);
      // How and when it was sent is written only by the step that checks the route, the agreement and what may be shared (modules/clinical/referrals.ts). Any other way of making one leaves a draft.
      if (!isSystemWrite(next) && (!ctx.system || existing?.sent_on)) for (const key of ['sent_on', 'sent_by', 'route', 'route_id', 'external_network', 'external_reference', 'consent_basis', 'consent_id'] as const) {
        const [was, will] = [existing?.[key] ?? (key === 'consent_basis' ? 'none' : null), next[key]]; const same = key === 'sent_on' ? toDay(was) === toDay(will) : (will ?? null) === was; if (will === undefined || same) continue;
        if (existing?.sent_on || key === 'sent_on') throw fieldError(key, existing?.sent_on ? 'How a referral was sent cannot be changed afterward.' : 'Send the draft from the referral, so that the route and the member’s consent are checked.');
      }
      // Nor is what was sent: the words and the recipient stay as they left.
      if (existing?.sent_on && !isSystemWrite(next)) {
        const touched = rewritten(next, existing, (k) => !SENT_WITH.has(k));
        if (touched.length) throw fieldError(touched[0]!, 'This referral has been sent. What was sent cannot be changed.');
      }
      if (!existing && !next.organization_name && next.organization_id) {
        const rows = await ctx.query<{ name: string }>(`select name from o_organization where id = $1 and agency_id = $2`, [next.organization_id, ctx.agencyId]);
        if (rows[0]) next.organization_name = rows[0].name;
      }
      if (!value('organization_id') && !value('organization_name')) throw badRequest('Name the organization the member is referred to.');
      const { timezone, settings } = await agencyFacts(ctx);
      const today = dayIn(timezone, now());
      const sent = toDay(value('sent_on'));
      if (sent && sent > today) throw badRequest('The sent date cannot be in the future.');
      if (!existing && sent && !ctx.system && !String(value('reason') ?? '').trim()) throw badRequest('Referral reason is required.');
      // A referral follows one of two paths: the state's statuses when a health plan tracks it, the agency's own when none does.
      const tracked = value('plan_tracked') === true;
      if (tracked && value('service') === 'sobering_center') throw fieldError('plan_tracked', 'The state leaves Sobering Centers out of closed-loop tracking. Record this referral without the plan.');
      if (tracked && !value('payer_id')) next.payer_id = (await ctx.query<{ id: string }>(`select c.payer_id as id from o_coverage c join o_payer p on p.id = c.payer_id and p.type = 'medi_cal_mcp' where c.agency_id = $1 and c.member_id = $2 and c.deleted_at is null and c.status = 'active' order by c.rank nulls last, c.effective_date desc nulls last limit 1`, [ctx.agencyId, value('member_id')]))[0]?.id ?? null;
      if (tracked) { if (value('status')) next.status = null; } else { if (value('loop_status')) next.loop_status = null; if (!value('status')) next.status = sent ? 'sent' : 'draft'; }
      if (next.outcome && !value('closed_on')) next.closed_on = toDay(value('outcome_date')) ?? today;
      if (!existing && next.follow_up_date === undefined && sent) next.follow_up_date = addDays(sent, settings.referralFollowUpDays);
      if (next.outcome && !value('outcome_date')) next.outcome_date = today;
      const outcomeDate = toDay(value('outcome_date'));
      if (outcomeDate && sent && outcomeDate < sent) throw badRequest('The outcome date is before the referral was sent.');
      if (value('plan_denied') === true && !value('authorization_decision_on')) throw badRequest('Enter the date of the plan’s decision.');
    },
  },
});

// ----- Supervision -----
defineObject({
  key: 'review_item', label: 'Review item', plural: 'Review queue', items: 'Review items', group: 'clinical', icon: 'audit', numberPrefix: 'RV', phi: true, stageField: 'status', dateField: 'requested_at', route: '/supervision',
  description: 'Items pending supervisor review',
  nameTemplate: '{number} {summary}',
  fields: [
    pick('type', 'Review type', 'review_item_type', { required: true }), text('object', 'Record type', { readOnly: true }), text('record_id', 'Record', { readOnly: true }), text('summary', 'Summary', { searchable: true }),
    ref('member_id', 'Member', 'member'), ref('episode_id', 'Episode', 'episode'), user('requested_by', 'Requested by', { default: '$me', readOnly: true }), datetime('requested_at', 'Request date', { default: '$now', readOnly: true }),
    user('reviewer_id', 'Reviewer'), text('reviewer_role_id', 'Reviewer role', { readOnly: true }), date('due_date', 'Due date'), pick('status', 'Status', 'review_item_status', { default: 'pending', readOnly: true }),
    datetime('decided_at', 'Decision date', { readOnly: true }), user('decided_by', 'Decided by', { readOnly: true }), area('comment', 'Reviewer comments', { readOnly: true }),
    json('checklist', 'Evidence checklist'), json('history', 'History', { readOnly: true }), num('round', 'Round', { readOnly: true, default: 1 }),
  ],
  sections: [{ key: 'main', label: 'Review item', columns: 3, fields: ['number', 'type', 'summary', 'member_id', 'episode_id', 'requested_by', 'requested_at', 'reviewer_id', 'due_date', 'status', 'decided_at', 'decided_by', 'comment', 'round'] }],
  listColumns: ['number', 'type', 'summary', 'member_id', 'requested_by', 'requested_at', 'reviewer_id', 'status'],
  defaultSort: { field: 'requested_at', dir: 'asc' },
  hooks: { beforeSave: keepDefaults },
});

/** Who of the staff may read one supervision session (alias `t`), beside who manages staff. */
export const supervisionSql = (ctx: Ctx, t: string, p: (value: unknown) => string): string => {
  const me = p(ctx.user.id);
  return `(${t}.supervisee_id = ${me} or ${t}.supervisor_id = ${me} or ${t}.created_by = ${me} or exists (select 1 from o_staff_profile sp where sp.agency_id = ${t}.agency_id and sp.user_id = ${t}.supervisee_id and sp.supervisor_id = ${me} and sp.deleted_at is null))`;
};

defineObject({
  key: 'supervision_session', label: 'Supervision session', plural: 'Supervision sessions', group: 'clinical', icon: 'solution', numberPrefix: 'SUP', dateField: 'session_date', route: '/supervision',
  description: 'Supervision notes',
  nameTemplate: '{number}',
  // A note is about a colleague: who was supervised, who supervised, whoever is their supervisor on file and who manages staff. Every role can read their own.
  ownAccessRule: true, everyoneViews: true, rowFilter: (ctx, p) => (ctx.can('workforce.manage') ? null : supervisionSql(ctx, 't', p)),
  fields: [
    user('supervisor_id', 'Supervisor', { required: true, default: '$me' }), user('supervisee_id', 'Supervisee', { required: true }), text('other_attendees', 'Other attendees'),
    date('session_date', 'Session date', { required: true, default: '$today' }), time('start_time', 'Start time'), num('duration_minutes', 'Duration (minutes)', { min: 0, max: 600 }), pick('format', 'Format', 'supervision_format', { default: 'individual' }),
    tags('topics', 'Topics'), area('notes', 'Notes'), json('cases_discussed', 'Cases discussed', { }), area('feedback', 'Feedback'),
    json('action_items', 'Action items'), area('training_needs', 'Training needs'), date('next_session_on', 'Next session date'),
    bool('counts_toward_hours', 'Counts toward supervision hours'), datetime('signed_at', 'Supervisor signed date', { readOnly: true }), text('signer_name', 'Signed by', { readOnly: true }), pick('signed_as', 'Signed as', 'signature_meaning', { readOnly: true }),
    datetime('acknowledged_at', 'Supervisee acknowledgment date', { readOnly: true }), text('acknowledged_name', 'Acknowledged by', { readOnly: true }),
  ],
  sections: [
    { key: 'main', label: 'Session', columns: 3, fields: ['number', 'supervisor_id', 'supervisee_id', 'other_attendees', 'session_date', 'start_time', 'duration_minutes', 'format', 'topics', 'counts_toward_hours', 'next_session_on'] },
    { key: 'body', label: 'Notes', columns: 1, fields: ['notes', 'feedback', 'training_needs'] },
    { key: 'sign', label: 'Signatures', columns: 2, fields: ['signed_at', 'signer_name', 'acknowledged_at', 'acknowledged_name'] },
  ],
  listColumns: ['number', 'session_date', 'supervisor_id', 'supervisee_id', 'format', 'duration_minutes', 'signed_at'],
  defaultSort: { field: 'session_date', dir: 'desc' },
  hooks: {
    beforeDelete: (_ctx, raw) => { if (raw.signed_at) throw badRequest('A signed supervision session is part of the record and can’t be deleted.'); },
    beforeSave: async (ctx, next, existing) => {
      if (existing?.signed_at && !isSystemWrite(next) && changed(next, existing, new Set(['next_session_on'])).length) throw badRequest('This supervision note is signed and locked.');
      // A note says what took place: a session on a later day has not been held. Imports keep what a prior system had.
      if (!ctx.system && next.session_date && (!existing || String(next.session_date) !== String(existing.session_date)) && String(next.session_date) > (await agencyToday(ctx))) throw fieldError('session_date', 'A session on a later day has not been held yet. Write the note when it is over.');
      if (existing && !isSystemWrite(next) && existing.supervisor_id !== ctx.userId && existing.created_by !== ctx.userId) throw badRequest('Only the supervisor who wrote this note can change it.');
      // A note about a colleague is written by who supervises them, or who manages staff: it stands in their record (R-904).
      if (!ctx.system && !isSystemWrite(next) && (!existing || next.supervisee_id !== existing.supervisee_id) && !ctx.can('workforce.manage')) {
        const [theirs] = await ctx.query(`select 1 from o_supervision_assignment where agency_id = $1 and supervisee_id = $2 and supervisor_id = $3 and deleted_at is null and start_date <= $4::date and (end_date is null or end_date >= $4::date)
            union all select 1 from staff_account where agency_id = $1 and user_id = $2 and supervisor_user_id = $3 limit 1`, [ctx.agencyId, next.supervisee_id, ctx.userId, await agencyToday(ctx)]);
        if (!theirs) throw fieldError('supervisee_id', 'You can write a supervision note only about somebody you supervise.');
      }
    },
  },
});

