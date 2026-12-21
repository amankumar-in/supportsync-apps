// Clinical documentation: forms and screening tools, form responses and assessments, care plans,
// the health record (problems, medications, allergies, vitals, immunizations, hospital stays, labs),
// consents and the disclosure log, referrals out, group sessions and supervision.
// The workflows on top of these records live in modules/clinical and routes/clinical.ts.
import { randomUUID } from 'node:crypto';
import { now } from '../lib/clock.js';
import { badRequest } from '../lib/errors.js';
import { defineObject, definePicklist as list } from '../platform/registry.js';
import type { HookContext } from '../platform/types.js';
import { checkDefinition, type FormDefinition } from '../modules/clinical/forms-eval.js';
import {
  addDays, ascmiForms, ascmiProblems, bmi, consentExpiry, consentStatus, dayIn, isAscmi, isDay, resolveClinicalSettings, revocationEffective, toDay,
  type ClinicalSettings, type ConsentFacts,
} from '../modules/clinical/rules.js';
import { area, bool, date, datetime, email, json, multi, num, phone, pick, ref, tags, text, time, user } from './helpers.js';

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
const changed = (next: Record<string, unknown>, existing: Record<string, unknown>, allowed: Set<string>) =>
  Object.keys(next).filter((k) => !allowed.has(k) && JSON.stringify(next[k] ?? null) !== JSON.stringify(existing[k] ?? null));

/** The engine saves read-only defaults (status, "entered by") only for record types that have a save hook. */
const keepDefaults = () => {};

// ----- Dropdown lists -----
list('form_category', 'Form category', [c('note_template', 'Note template'), c('instrument', 'Screening tool'), c('assessment', 'Assessment'), c('consent', 'Consent'), c('intake', 'Intake'), c('other', 'Other')], true);
list('form_status', 'Form status', [c('draft', 'Draft', 'default'), c('published', 'Published', 'green'), c('retired', 'Retired', 'default', true)], true);
list('form_filler', 'Who may fill it in', [c('staff', 'Staff'), c('member', 'Member (through a link)')], true);
list('form_license_status', 'Licence', [c('public_domain', 'Public domain'), c('free_with_attribution', 'Free to use with credit'), c('permission_needed', 'Permission needed', 'red'), c('government_form', 'Government form'), c('agency_owned', 'Our own form')], true);
list('form_response_status', 'Response status', [c('draft', 'In progress', 'default'), c('completed', 'Completed', 'blue'), c('signed', 'Signed', 'green'), c('amended', 'Amended', 'cyan')], true);
list('form_fill_source', 'Filled in by', [c('staff', 'Staff'), c('member', 'Member'), c('staff_assisted', 'Staff with the member')], true);
list('review_state', 'Review', [c('not_needed', 'Not needed', 'default'), c('pending', 'Waiting for review', 'gold'), c('approved', 'Approved', 'green'), c('returned', 'Returned for changes', 'orange')], true);
list('review_item_type', 'Review type', [c('cosign', 'Note co-signature'), c('assessment', 'Assessment'), c('care_plan', 'Care plan'), c('screening_override', 'Screening score override'), c('closure_request', 'Closure request'), c('unable_to_reach', 'Unable-to-reach proposal'), c('reauthorization', 'Reauthorization packet'), c('other', 'Other')]);
list('review_item_status', 'Review status', [c('pending', 'Waiting', 'gold'), c('approved', 'Approved', 'green', true), c('returned', 'Returned for changes', 'orange', true), c('cancelled', 'Cancelled', 'default', true)], true);
list('encounter_status', 'Did the contact happen?', [c('completed', 'Completed', 'green'), c('attempted', 'Attempted, not reached', 'gold'), c('no_show', 'No-show', 'orange'), c('cancelled', 'Cancelled', 'default'), c('failed', 'Failed', 'red')], true);
list('note_restriction_reason', 'Why the note is restricted', [c('part2', 'Substance use treatment record (42 CFR Part 2)'), c('minor_consent', 'Service a minor consented to'), c('safety', 'Safety'), c('other', 'Other')]);
list('group_attendance_status', 'Attendance', [c('attended', 'Attended', 'green'), c('late', 'Arrived late', 'gold'), c('left_early', 'Left early', 'gold'), c('absent', 'Absent', 'default'), c('no_show', 'No-show', 'orange'), c('excused', 'Excused', 'default')], true);
list('group_session_status', 'Session status', [c('draft', 'Draft', 'default'), c('notes_created', 'Notes created', 'green')], true);

list('care_plan_status', 'Care plan status', [c('draft', 'Draft', 'default'), c('in_review', 'Waiting for approval', 'gold'), c('returned', 'Returned for changes', 'orange'), c('active', 'Approved and active', 'green'), c('superseded', 'Replaced by a newer version', 'default', true), c('closed', 'Closed', 'default', true)], true);
list('care_domain', 'Area of need', [
  c('physical_developmental', 'Physical and developmental health'), c('mental_health', 'Mental health'), c('dementia', 'Dementia'), c('substance_use', 'Substance use disorder'),
  c('ltss', 'Long-term services and supports'), c('oral_health', 'Oral health'), c('palliative', 'Palliative care'), c('community_social', 'Community-based and social services'), c('housing', 'Housing'),
  c('food', 'Food'), c('transportation', 'Transportation'), c('income_benefits', 'Income and benefits'), c('legal', 'Legal'), c('social_supports', 'Social supports'), c('functional', 'Daily living'),
  c('medications', 'Medications'), c('cognitive', 'Memory and thinking'), c('safety', 'Safety'), c('caregiver', 'Caregiver'), c('education_employment', 'Education and work'), c('other', 'Other'),
]);
list('goal_status', 'Goal status', [c('not_started', 'Not started', 'default'), c('in_progress', 'In progress', 'blue'), c('on_hold', 'On hold', 'gold'), c('met', 'Met', 'green', true), c('partly_met', 'Partly met', 'cyan'), c('not_met', 'Not met', 'orange'), c('discontinued', 'Discontinued', 'default', true)]);
list('intervention_status', 'Action status', [c('planned', 'Planned', 'default'), c('in_progress', 'In progress', 'blue'), c('done', 'Done', 'green', true), c('cancelled', 'Cancelled', 'default', true)]);
list('responsible_type', 'Who is responsible', [c('member', 'Member'), c('staff', 'Staff'), c('family', 'Family or helper'), c('outside_provider', 'Outside provider')], true);
list('participation_method', 'How the member took part', [c('in_person', 'In person'), c('phone', 'Phone'), c('video', 'Video'), c('not_present', 'Did not take part')]);
list('care_team_kind', 'Care team member type', [c('internal', 'Our staff'), c('outside', 'Outside provider or supporter')], true);
list('care_team_role', 'Care team role', ['Lead care manager', 'Care manager', 'Supervisor', 'Clinician', 'Primary care provider', 'Behavioral health provider', 'Psychiatrist', 'Specialist', 'Housing provider', 'Probation or parole contact', 'Social worker', 'Family supporter', 'Caregiver', 'Pharmacy', 'Health plan contact', 'School contact', 'Other']);
list('sharing_basis', 'Basis for sharing', [c('treatment', 'Treatment, payment or care coordination'), c('ascmi', 'ASCMI consent on file'), c('release', 'Signed release of information'), c('member_present', 'Member present and agreed'), c('none', 'No basis recorded: do not share', 'red')]);
list('plan_template_kind', 'Template type', [c('goal', 'Goal'), c('intervention', 'Action')], true);

list('diagnosis_kind', 'Type', [c('diagnosis', 'Diagnosis'), c('problem', 'Problem'), c('social_need', 'Social need (Z code)')]);
list('diagnosis_status', 'Status', [c('active', 'Active', 'blue'), c('resolved', 'Resolved', 'green', true), c('ruled_out', 'Ruled out', 'default', true), c('entered_in_error', 'Entered in error', 'red', true)], true);
list('med_status', 'Medication status', [c('active', 'Taking', 'green'), c('on_hold', 'On hold', 'gold'), c('stopped', 'Stopped', 'default', true), c('entered_in_error', 'Entered in error', 'red', true)], true);
list('med_route', 'Route', ['By mouth', 'Under the tongue', 'Injection', 'Into a vein', 'On the skin', 'Patch', 'Inhaled', 'Nasal', 'Eye', 'Ear', 'Rectal', 'Vaginal', 'Other']);
list('med_adherence', 'Taking as prescribed?', [c('yes', 'Yes', 'green'), c('sometimes', 'Sometimes misses', 'gold'), c('no', 'Not taking', 'red'), c('unknown', 'Not known', 'default')]);
list('med_source', 'Source of information', [c('member', 'Member reported'), c('family', 'Family or helper'), c('prescriber', 'Prescriber'), c('pharmacy', 'Pharmacy'), c('discharge_summary', 'Discharge papers'), c('plan', 'Health plan record'), c('bottle', 'Medication bottle seen'), c('other', 'Other')]);
list('med_rec_action', 'Reconciliation decision', [c('continue', 'Continue'), c('change', 'Changed'), c('stop', 'Stopped'), c('new', 'New'), c('clarify', 'Needs the prescriber')], true);
list('allergy_type', 'Allergy type', ['Medication', 'Food', 'Environmental', 'Latex', 'Other']);
list('allergy_severity', 'Severity', [c('mild', 'Mild', 'default'), c('moderate', 'Moderate', 'gold'), c('severe', 'Severe', 'orange'), c('life_threatening', 'Life-threatening', 'red'), c('unknown', 'Not known', 'default')]);
list('allergy_status', 'Status', [c('active', 'Active', 'red'), c('inactive', 'No longer active', 'default', true), c('entered_in_error', 'Entered in error', 'default', true)], true);
list('immunization_status', 'Status', [c('given', 'Given', 'green'), c('reported', 'Reported by member', 'blue'), c('declined', 'Declined', 'orange'), c('due', 'Due', 'gold')]);
list('transition_type', 'Event type', [c('ed_visit', 'Emergency department visit'), c('hospital_admission', 'Hospital stay'), c('psychiatric_admission', 'Psychiatric hospital stay'), c('snf', 'Skilled nursing stay'), c('residential_treatment', 'Residential treatment'), c('custody_release', 'Release from custody'), c('housing_change', 'Housing change'),
  c('plan_change', 'Change of health plan'), c('coverage_loss', 'Loss of coverage'), c('moved_away', 'Move out of the area'), c('incarceration', 'Went into custody'), c('provider_change', 'New ECM provider'), c('death', 'Death'), c('other', 'Other')]);
list('transition_source', 'How we learned of it', [c('staff', 'Staff'), c('member', 'Member'), c('care_partner', 'Care partner'), c('plan', 'Health plan record'), c('facility', 'Facility')]);
list('lab_flag', 'Result flag', [c('normal', 'Normal', 'green'), c('low', 'Low', 'gold'), c('high', 'High', 'gold'), c('critical', 'Critical', 'red'), c('abnormal', 'Abnormal', 'orange'), c('unknown', 'Not flagged', 'default')]);

list('consent_type', 'Consent type', [
  c('ascmi_ab133', 'ASCMI, AB 133 form (DHCS 0303)'), c('ascmi_non_ab133', 'ASCMI, Non-AB 133 form (DHCS 0309)'), c('release_of_information', 'Release of information'),
  c('privacy_notice', 'Notice of privacy practices'), c('services', 'Consent for services'), c('telehealth_video', 'Telehealth by video'), c('telehealth_audio', 'Telehealth by phone'),
  c('recording', 'Recording'), c('ai_assistance', 'AI assistance'), c('text_messaging', 'Text messages'), c('photo', 'Photo'), c('other', 'Other'),
]);
list('consent_method', 'How it was signed', [c('written', 'Paper form (scanned)'), c('electronic', 'Electronic signature'), c('verbal', 'Recorded verbal consent')], true);
list('consent_status', 'Consent status', [c('not_signed', 'Not on file', 'default'), c('declined', 'Declined', 'orange'), c('active', 'Active', 'green'), c('expiring', 'Ending soon', 'gold'), c('expired', 'Expired', 'red', true), c('revoked', 'Taken back', 'red', true), c('superseded', 'Replaced', 'default', true), c('ended', 'Ended', 'default', true)], true);
list('consent_signer', 'Who signed', [c('member', 'Member'), c('representative', 'Parent, guardian or legal representative')], true);
list('ascmi_contact_choice', 'Text or phone contact', ['Text and phone call', 'Text only', 'Phone call only', 'No'].map((v) => ({ value: v, label: v })), true);
list('disclosure_category', 'Kind of information', [
  c('general_medical', 'Medical information'), c('health_insurance', 'Health insurance information'), c('mental_health', 'Mental health information'), c('sud_part2', 'Substance use treatment records (Part 2)'),
  c('sud_other', 'Substance use information not under Part 2'), c('housing', 'Housing information'), c('idd', 'Intellectual and developmental disability information'), c('hiv', 'HIV test results'),
  c('genetic', 'Genetic test results'), c('criminal_legal', 'Criminal legal information'), c('minor_consent_service', 'Service a minor consented to'), c('reproductive_health', 'Reproductive health'), c('gender_affirming_care', 'Gender-affirming care'),
], true);
list('disclosure_purpose', 'Purpose', [c('care_coordination', 'Care coordination'), c('treatment', 'Treatment'), c('payment', 'Payment'), c('operations', 'Health care operations'), c('member_request', 'Member asked'), c('legal', 'Required by law'), c('other', 'Other')]);
list('disclosure_basis', 'Legal basis', [c('ascmi_permission', 'ASCMI permission'), c('ab133', 'AB 133 (no extra consent needed)'), c('treatment_payment_operations', 'Treatment, payment, operations'), c('release_of_information', 'Signed release'), c('required_by_law', 'Required by law'), c('none', 'None')], true);
list('share_route', 'How it was sent', ['Secure message', 'Fax', 'Secure email', 'Plan portal', 'Phone', 'In person', 'Mail', 'Health information exchange', 'Other']);

list('referral_out_service', 'Service', ['Housing navigation', 'Housing deposits', 'Tenancy services', 'Recuperative care', 'Medically tailored meals', 'Food assistance', 'Transportation', 'Primary care', 'Mental health services', 'Substance use treatment', 'Dental', 'Vision', 'Benefits enrollment', 'Legal aid', 'In-home supportive services', 'Personal care', 'Respite', 'Employment', 'Education', 'Child care', 'Domestic violence services', 'Sobering center', 'Other']);
list('referral_loop_status', 'Referral status', [c('pending', 'Pending', 'default'), c('accepted', 'Accepted', 'blue'), c('declined', 'Declined', 'orange'), c('outreach_initiated', 'Outreach Initiated', 'cyan'), c('loop_closed', 'Referral Loop Closed', 'green', true)], true);
list('referral_loop_closure', 'Reason the loop closed', [c('1', '1 Services Received'), c('2', '2 Service Provider Declined'), c('3', '3 Unable to Reach Member'), c('4', '4 Member No Longer Eligible for Services'), c('5', '5 Member No Longer Needs Services or Declines Services'), c('6', '6 Other'), c('7', '7 Authorization Denied (plan only)')], true);
list('referral_out_outcome', 'Outcome', [c('connected', 'Connected', 'green'), c('declined_by_member', 'Declined by member', 'orange'), c('declined_by_provider', 'Declined by provider', 'orange'), c('unable_to_reach', 'Unable to reach', 'gold'), c('no_longer_needed', 'No longer needed', 'default'), c('other', 'Other', 'default')]);
list('supervision_format', 'Format', ['Individual', 'Group', 'Case conference', 'Field observation', 'Chart review']);

// ----- Forms -----
defineObject({
  key: 'form_definition', label: 'Form', plural: 'Forms', group: 'clinical', icon: 'form', route: '/forms',
  description: 'Forms the agency fills in: note templates, screening tools, assessments, consents and intake forms. Each change is published as a new version.',
  nameField: 'name',
  fields: [
    text('key', 'Short key', { required: true, unique: true, maxLength: 60, help: 'Lowercase letters, numbers and underscores.' }), text('name', 'Form name', { required: true, searchable: true }),
    pick('category', 'Category', 'form_category', { required: true, default: 'other' }), pick('status', 'Status', 'form_status', { default: 'draft', readOnly: true }),
    area('description', 'What it is for'), multi('note_types', 'Use for these note types', 'note_type'), ref('program_id', 'Only for this program', 'program'),
    tags('languages', 'Languages'), multi('who_may_fill', 'Who may fill it in', 'form_filler'),
    json('draft', 'Working copy', { help: 'The form as it is being edited. Publishing makes it the version people fill in.' }),
    num('published_version', 'Published version', { readOnly: true }), datetime('published_at', 'Published', { readOnly: true }), user('published_by', 'Published by', { readOnly: true }),
    bool('standard', 'Standard form', { readOnly: true, help: 'Shipped with SupportSync.' }), bool('locked_content', 'Wording is locked', { readOnly: true, help: 'The wording, order and scoring come from an outside standard.' }),
    bool('wording_pending', 'Wording not loaded', { readOnly: true }),
    pick('license_status', 'Licence', 'form_license_status'), area('license_note', 'Licence terms and credit'), bool('license_confirm_needed', 'Licence must be confirmed before use', { readOnly: true }),
    datetime('license_confirmed_at', 'Licence confirmed', { readOnly: true }), user('license_confirmed_by', 'Licence confirmed by', { readOnly: true }), text('license_reference', 'Licence or permission reference', { readOnly: true }),
    text('source_name', 'Source'), text('source_edition', 'Edition'), num('min_age', 'Youngest age', { min: 0, max: 120 }), num('max_age', 'Oldest age', { min: 0, max: 120 }),
  ],
  sections: [
    { key: 'main', label: 'Form', columns: 2, fields: ['name', 'key', 'category', 'status', 'description', 'note_types', 'program_id', 'languages', 'who_may_fill', 'min_age', 'max_age'] },
    { key: 'version', label: 'Version', columns: 3, fields: ['published_version', 'published_at', 'published_by', 'standard', 'locked_content', 'wording_pending'] },
    { key: 'license', label: 'Source and licence', columns: 2, fields: ['source_name', 'source_edition', 'license_status', 'license_note', 'license_confirm_needed', 'license_confirmed_at', 'license_confirmed_by', 'license_reference'] },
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
          throw badRequest('The wording and scoring of this standard form are locked. Make a copy to create your own version.');
        }
        const problems = checkDefinition(next.draft as FormDefinition);
        if (problems.length) throw badRequest(`This form cannot be saved yet. ${problems.slice(0, 5).join(' ')}`);
      }
    },
  },
});

defineObject({
  key: 'form_version', label: 'Form version', plural: 'Form versions', group: 'clinical', icon: 'history', hidden: true,
  description: 'A published version of a form. Versions never change; answers keep the version they were given on.',
  nameTemplate: 'Version {version}',
  fields: [
    ref('form_id', 'Form', 'form_definition', { required: true }), num('version', 'Version', { required: true, readOnly: true }),
    json('definition', 'Form as published', { readOnly: true }), datetime('published_at', 'Published', { readOnly: true }), user('published_by', 'Published by', { readOnly: true }),
    text('change_note', 'What changed', { maxLength: 1000 }), text('checksum', 'Checksum', { readOnly: true }), date('retired_on', 'Retired on'),
  ],
  sections: [{ key: 'main', label: 'Version', columns: 2, fields: ['form_id', 'version', 'published_at', 'published_by', 'change_note', 'retired_on', 'checksum'] }],
  listColumns: ['form_id', 'version', 'published_at', 'published_by', 'change_note'],
  defaultSort: { field: 'version', dir: 'desc' },
  hooks: { beforeSave: (_ctx, next, existing) => { if (!isSystemWrite(next) && (!existing || changed(next, existing, new Set(['change_note', 'retired_on'])).length)) throw badRequest('Published versions cannot be changed. Edit the form and publish a new version.'); } },
});

defineObject({
  key: 'form_response', label: 'Completed form', plural: 'Completed forms', group: 'clinical', icon: 'file-done', numberPrefix: 'FR', phi: true, stageField: 'status', dateField: 'completed_at', route: '/forms/responses',
  description: 'One filled-in form: screening tools, assessments, consents and intake forms, with the answers, scores and signature.',
  nameTemplate: '{number} {form_name}',
  fields: [
    ref('form_id', 'Form', 'form_definition', { required: true }), ref('form_version_id', 'Form version', 'form_version', { readOnly: true }), num('version', 'Version answered', { readOnly: true }),
    text('form_key', 'Form key', { readOnly: true }), text('form_name', 'Form', { readOnly: true, searchable: true }), pick('category', 'Category', 'form_category', { readOnly: true }),
    ref('member_id', 'Member', 'member', { required: true }), ref('episode_id', 'Episode', 'episode'), ref('program_id', 'Program', 'program'),
    pick('status', 'Status', 'form_response_status', { default: 'draft', readOnly: true }), text('language', 'Language', { default: 'en', maxLength: 5 }),
    pick('fill_source', 'Filled in by', 'form_fill_source', { default: 'staff' }), date('administered_on', 'Date given', { default: '$today' }), date('due_date', 'Due'),
    json('answers', 'Answers'), json('scores', 'Scores', { readOnly: true }), json('alerts', 'Alerts', { readOnly: true }), tags('flags', 'Flags', { readOnly: true }),
    text('outcome', 'Result', { readOnly: true }), num('total_score', 'Main score', { readOnly: true }), text('score_band', 'Score meaning', { readOnly: true }), text('stop_reason', 'Stopped early', { readOnly: true }),
    bool('practice_mode', 'Practice only, not for referral', { readOnly: true }),
    bool('verified', 'Answers checked by staff', { readOnly: true }), user('verified_by', 'Checked by', { readOnly: true }), datetime('verified_at', 'Checked', { readOnly: true }),
    json('writeback', 'Saved to records', { readOnly: true }),
    datetime('completed_at', 'Completed', { readOnly: true }), user('completed_by', 'Completed by', { readOnly: true }),
    datetime('signed_at', 'Signed', { readOnly: true }), user('signed_by', 'Signed by', { readOnly: true }), text('signer_name', 'Signer name', { readOnly: true }), text('signer_credentials', 'Credentials at signing', { readOnly: true }), text('content_hash', 'Signature checksum', { readOnly: true }),
    pick('review_status', 'Review', 'review_state', { default: 'not_needed', readOnly: true }), user('reviewed_by', 'Reviewed by', { readOnly: true }), datetime('reviewed_at', 'Reviewed', { readOnly: true }), area('review_comment', 'Reviewer comment', { readOnly: true }),
    ref('prior_response_id', 'Earlier one', 'form_response', { readOnly: true }), bool('is_reassessment', 'Reassessment', { readOnly: true }), date('next_due', 'Next one due'),
    json('override', 'Score override', { readOnly: true }), json('amendments', 'Amendments', { readOnly: true }), json('history', 'Saved versions', { readOnly: true }),
    text('link_token_hash', 'Member link', { readOnly: true, sensitive: true }), datetime('link_expires_at', 'Link expires', { readOnly: true }), datetime('link_used_at', 'Member submitted', { readOnly: true }),
    ref('note_id', 'Note', 'note'), bool('sensitive', 'Restricted', { help: 'Only people with access to sensitive records can open it.' }),
  ],
  sections: [
    { key: 'main', label: 'Form', columns: 3, fields: ['number', 'form_id', 'version', 'member_id', 'episode_id', 'program_id', 'status', 'fill_source', 'language', 'administered_on', 'due_date', 'next_due', 'sensitive', 'note_id'] },
    { key: 'result', label: 'Result', columns: 3, fields: ['total_score', 'score_band', 'outcome', 'stop_reason', 'flags', 'practice_mode'] },
    { key: 'sign', label: 'Completion and signature', columns: 3, fields: ['completed_at', 'completed_by', 'verified', 'verified_by', 'verified_at', 'signed_at', 'signed_by', 'signer_name', 'signer_credentials', 'review_status', 'reviewed_by', 'reviewed_at', 'review_comment'] },
  ],
  listColumns: ['number', 'form_name', 'member_id', 'status', 'total_score', 'score_band', 'administered_on', 'completed_by'],
  defaultSort: { field: 'administered_on', dir: 'desc' },
  hooks: {
    beforeSave: (_ctx, next, existing) => {
      if (existing && existing.status !== 'draft' && !isSystemWrite(next)) {
        const touched = changed(next, existing, new Set(['next_due', 'note_id', 'due_date']));
        if (touched.length) throw badRequest('This form is completed and locked. Add an amendment instead of changing it.');
      }
    },
  },
});

// ----- Notes: draft history and group sessions -----
defineObject({
  key: 'note_version', label: 'Note draft version', plural: 'Note draft versions', group: 'clinical', icon: 'history', hidden: true, phi: true,
  description: 'Saved versions of a note while it is being written, and the copy taken at signing.',
  nameTemplate: 'Version {version}',
  fields: [
    ref('note_id', 'Note', 'note', { required: true }), num('version', 'Version', { readOnly: true }), json('snapshot', 'Content', { readOnly: true }),
    text('reason', 'Saved because', { readOnly: true }), datetime('saved_at', 'Saved', { readOnly: true }), user('saved_by', 'Saved by', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'Version', columns: 2, fields: ['note_id', 'version', 'reason', 'saved_at', 'saved_by'] }],
  listColumns: ['note_id', 'version', 'reason', 'saved_at', 'saved_by'],
  defaultSort: { field: 'version', dir: 'desc' },
  hooks: { beforeSave: (_ctx, next) => { if (!isSystemWrite(next)) throw badRequest('Draft versions are saved by the system.'); } },
});

defineObject({
  key: 'group_session', label: 'Group session', plural: 'Group sessions', group: 'clinical', icon: 'team', numberPrefix: 'GS', phi: true, stageField: 'status', dateField: 'session_date',
  description: 'One group session. The shared part is written once; each person who came gets their own note with their own part.',
  nameTemplate: '{number} {title}',
  fields: [
    text('title', 'Group or topic', { required: true, searchable: true }), ref('program_id', 'Program', 'program'), ref('site_id', 'Site', 'site'),
    date('session_date', 'Date', { required: true, default: '$today' }), time('start_time', 'Start'), time('end_time', 'End'), num('duration_minutes', 'Minutes', { min: 0, max: 1440 }),
    user('facilitator_id', 'Facilitator', { default: '$me' }), text('co_facilitators', 'Co-facilitators'), pick('contact_method', 'How', 'outreach_method'), pick('place_of_service', 'Place of service', 'place_of_service'),
    ref('template_form_id', 'Note template', 'form_definition'), area('shared_narrative', 'What the group did (goes on every note)'), json('shared_content', 'Shared template answers'),
    json('attendees', 'People', { help: 'Each person: member, attendance and their own part of the note.' }),
    text('service_code', 'Procedure code', { format: 'hcpcs' }), text('modifiers', 'Modifiers'), bool('billable', 'Billable', { default: true }),
    pick('status', 'Status', 'group_session_status', { default: 'draft', readOnly: true }), datetime('notes_created_at', 'Notes created', { readOnly: true }),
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
  key: 'care_plan', label: 'Care plan', plural: 'Care plans', group: 'clinical', icon: 'profile', numberPrefix: 'CP', phi: true, stageField: 'status', dateField: 'review_due',
  description: 'The member’s plan for one episode: needs, goals, actions and the care team. An approved version is locked; a change starts a new version.',
  nameTemplate: '{number} v{version}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), ref('episode_id', 'Episode', 'episode', { required: true }), num('version', 'Version', { readOnly: true, default: 1 }),
    pick('status', 'Status', 'care_plan_status', { default: 'draft', readOnly: true }), ref('prior_version_id', 'Earlier version', 'care_plan', { readOnly: true }), text('lineage_id', 'Plan family', { readOnly: true }),
    text('change_reason', 'Why this version was started'), ref('assessment_id', 'Based on assessment', 'form_response'),
    date('start_date', 'Plan start', { default: '$today' }), num('review_cycle_months', 'Review every (months)', { min: 1, max: 36 }), date('review_due', 'Next review due'), date('last_reviewed_on', 'Last reviewed', { readOnly: true }),
    area('summary', 'Summary'), area('strengths', 'Strengths'), area('barriers', 'Barriers'), area('member_words', 'In the member’s own words'),
    json('domains', 'Areas with no need identified', { help: 'For each area of need: a goal, or “no need identified”.' }),
    bool('member_participated', 'Member took part'), pick('participation_method', 'How', 'participation_method'), date('participation_date', 'Date'), text('participants', 'Who else took part'),
    datetime('member_signed_at', 'Member signed', { readOnly: true }), text('member_signer_name', 'Signed by', { readOnly: true }), pick('member_signer_relationship', 'Relationship', 'relationship', { readOnly: true }),
    pick('member_signature_method', 'How it was signed', 'consent_method', { readOnly: true }), text('member_signature_note', 'Signature note', { readOnly: true }), bool('member_declined_signature', 'Member declined to sign', { readOnly: true }),
    datetime('summary_shared_at', 'Summary shared with member', { readOnly: true }), text('summary_shared_how', 'Shared how', { readOnly: true }),
    user('author_id', 'Written by', { default: '$me', readOnly: true }), datetime('submitted_at', 'Sent for approval', { readOnly: true }), user('submitted_by', 'Sent by', { readOnly: true }), user('reviewer_id', 'Approver'),
    datetime('approved_at', 'Approved', { readOnly: true }), user('approved_by', 'Approved by', { readOnly: true }), text('approver_name', 'Approver name', { readOnly: true }), text('approver_credentials', 'Approver credentials', { readOnly: true }),
    area('approval_comment', 'Approver comment', { readOnly: true }), area('return_comment', 'Changes asked for', { readOnly: true }), datetime('returned_at', 'Returned', { readOnly: true }),
    json('snapshot', 'Approved copy', { readOnly: true }), text('content_hash', 'Approval checksum', { readOnly: true }), date('superseded_on', 'Replaced on', { readOnly: true }),
  ],
  sections: [
    { key: 'main', label: 'Care plan', columns: 3, fields: ['number', 'member_id', 'episode_id', 'version', 'status', 'prior_version_id', 'change_reason', 'assessment_id', 'start_date', 'review_cycle_months', 'review_due', 'last_reviewed_on'] },
    { key: 'person', label: 'About the member', columns: 1, fields: ['summary', 'member_words', 'strengths', 'barriers'] },
    { key: 'take_part', label: 'Member participation and signature', columns: 3, fields: ['member_participated', 'participation_method', 'participation_date', 'participants', 'member_signed_at', 'member_signer_name', 'member_signer_relationship', 'member_signature_method', 'member_declined_signature', 'summary_shared_at', 'summary_shared_how'] },
    { key: 'approval', label: 'Approval', columns: 3, fields: ['author_id', 'submitted_at', 'submitted_by', 'reviewer_id', 'approved_at', 'approved_by', 'approval_comment', 'returned_at', 'return_comment'] },
  ],
  listColumns: ['number', 'member_id', 'episode_id', 'version', 'status', 'review_due', 'author_id', 'approved_at'],
  related: [{ object: 'care_plan_goal', field: 'care_plan_id', label: 'Goals' }, { object: 'care_plan_intervention', field: 'care_plan_id', label: 'Actions' }],
  defaultSort: { field: 'created_at', dir: 'desc' },
  hooks: {
    beforeSave: async (ctx, next, existing) => {
      if (!existing && !isSystemWrite(next)) {
        // One plan per episode at a time, whichever screen creates it. A change to an approved plan is a new version.
        const open = await ctx.query(`select 1 from o_care_plan where agency_id = $1 and episode_id = $2 and deleted_at is null and status in ('draft','returned','in_review','active') limit 1`, [ctx.agencyId, next.episode_id]);
        if (open.length) throw badRequest('This episode already has a care plan. Open it, or start a new version to change an approved plan.');
      }
      if (existing && planLocked(existing.status) && !isSystemWrite(next)) {
        const touched = changed(next, existing, new Set(['reviewer_id']));
        if (touched.length) throw badRequest(existing.status === 'in_review' ? 'This care plan is waiting for approval and cannot be changed until it is approved or returned.' : 'This care plan version is approved and locked. Start a new version to change it.');
      }
    },
  },
});

defineObject({
  key: 'care_plan_goal', label: 'Goal', plural: 'Goals', group: 'clinical', icon: 'aim', hidden: true, phi: true, stageField: 'status', dateField: 'target_date',
  description: 'A goal on a care plan, with the need behind it and how progress is measured.',
  nameField: 'goal',
  fields: [
    ref('care_plan_id', 'Care plan', 'care_plan', { required: true }), ref('member_id', 'Member', 'member', { required: true }), text('lineage_id', 'Goal family', { readOnly: true }),
    pick('domain', 'Area of need', 'care_domain', { required: true }), area('problem', 'Need or problem'), area('goal', 'Goal', { required: true, searchable: true }), area('member_words', 'In the member’s own words'),
    area('specific', 'Specific: what exactly will happen'), area('measurable', 'Measurable: how we will know'), area('achievable', 'Achievable: why it is realistic'), area('relevant', 'Relevant: why it matters to the member'), area('time_bound', 'Time-bound: by when'),
    date('start_date', 'Start', { default: '$today' }), date('target_date', 'Target date'), pick('status', 'Status', 'goal_status', { default: 'not_started', required: true }), num('progress_pct', 'Progress %', { min: 0, max: 100, default: 0 }),
    pick('priority', 'Priority', 'priority', { default: 'normal' }), area('strengths', 'Strengths'), area('barriers', 'Barriers'),
    json('objectives', 'Objectives', { help: 'Smaller steps toward the goal, each with a target date and status.' }), multi('core_services', 'ECM core services', 'ecm_core_service'),
    ref('diagnosis_id', 'Related problem', 'diagnosis'), date('met_on', 'Met on'), json('progress_log', 'Progress updates', { readOnly: true }), num('position', 'Order'),
  ],
  sections: [
    { key: 'main', label: 'Goal', columns: 2, fields: ['care_plan_id', 'member_id', 'domain', 'priority', 'problem', 'goal', 'member_words', 'status', 'progress_pct', 'start_date', 'target_date', 'met_on', 'diagnosis_id', 'core_services'] },
    { key: 'smart', label: 'SMART', columns: 1, fields: ['specific', 'measurable', 'achievable', 'relevant', 'time_bound'] },
    { key: 'context', label: 'Strengths and barriers', columns: 2, fields: ['strengths', 'barriers'] },
  ],
  listColumns: ['goal', 'domain', 'status', 'progress_pct', 'target_date', 'priority'],
  related: [{ object: 'care_plan_intervention', field: 'goal_id', label: 'Actions' }],
  defaultSort: { field: 'position', dir: 'asc' },
  hooks: {
    beforeSave: async (ctx, next, existing) => {
      if (!existing) await fromParentPlan(ctx, next);
      if (next.progress_pct !== undefined && next.progress_pct !== null && (Number(next.progress_pct) < 0 || Number(next.progress_pct) > 100)) throw badRequest('Progress is between 0 and 100.');
      if (next.status === 'met' && existing?.status !== 'met') { next.progress_pct = 100; if (!next.met_on && !existing?.met_on) next.met_on = (await agencyToday(ctx)); }
      await parentPlanGuard(ctx, next, existing, new Set(['status', 'progress_pct', 'met_on', 'progress_log', 'objectives']));
    },
  },
});

defineObject({
  key: 'care_plan_intervention', label: 'Action', plural: 'Actions', group: 'clinical', icon: 'check-circle', hidden: true, phi: true, stageField: 'status', dateField: 'due_date',
  description: 'An intervention toward a goal, with its owner, frequency and target date.',
  nameField: 'description',
  fields: [
    ref('care_plan_id', 'Care plan', 'care_plan', { required: true }), ref('goal_id', 'Goal', 'care_plan_goal', { required: true }), ref('member_id', 'Member', 'member', { required: true }),
    text('lineage_id', 'Action family', { readOnly: true }), area('description', 'Action', { required: true, searchable: true }),
    pick('responsible_type', 'Who is responsible', 'responsible_type', { required: true, default: 'staff' }), user('responsible_user_id', 'Staff member'), text('responsible_name', 'Name (member, family or provider)'),
    ref('care_team_member_id', 'Care team member', 'care_team_member'), text('frequency', 'How often'), date('start_date', 'Start', { default: '$today' }), date('due_date', 'Due'),
    pick('status', 'Status', 'intervention_status', { default: 'planned', required: true }), date('completed_on', 'Done on'), ref('task_id', 'Task', 'task', { readOnly: true }), area('notes', 'Notes'), num('position', 'Order'),
  ],
  sections: [{ key: 'main', label: 'Action', columns: 2, fields: ['care_plan_id', 'goal_id', 'member_id', 'description', 'responsible_type', 'responsible_user_id', 'responsible_name', 'care_team_member_id', 'frequency', 'start_date', 'due_date', 'status', 'completed_on', 'task_id', 'notes'] }],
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
  key: 'care_team_member', label: 'Care team member', plural: 'Care team', group: 'clinical', icon: 'usergroup-add', hidden: true, phi: true,
  description: 'People involved in a member’s care, inside and outside the agency, with the basis for sharing information with each.',
  nameField: 'name',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), ref('episode_id', 'Episode', 'episode'), pick('kind', 'Type', 'care_team_kind', { required: true, default: 'outside' }),
    user('user_id', 'Staff member'), text('name', 'Name', { required: true, searchable: true }), pick('role', 'Role', 'care_team_role', { required: true }),
    ref('organization_id', 'Organization', 'organization'), text('organization_name', 'Organization name'), phone('phone', 'Phone'), text('fax', 'Fax', { maxLength: 30 }), email('email', 'Email'), text('npi', 'NPI', { format: 'npi' }),
    pick('sharing_basis', 'Basis for sharing', 'sharing_basis', { required: true, default: 'none' }), ref('consent_id', 'Consent or release', 'consent'), area('sharing_note', 'What may be shared'),
    bool('is_primary', 'Main contact for this role'), date('start_date', 'From'), date('end_date', 'Until'), bool('active', 'Active', { default: true }), area('notes', 'Notes'),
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
    },
  },
});

defineObject({
  key: 'care_plan_template', label: 'Goal or action template', plural: 'Goal and action library', group: 'clinical', icon: 'book', route: '/care-plans/library',
  description: 'Reusable goals and actions the agency’s staff can pick from when writing a care plan.',
  nameField: 'title',
  fields: [
    pick('kind', 'Type', 'plan_template_kind', { required: true, default: 'goal' }), text('title', 'Title', { required: true, searchable: true }), pick('domain', 'Area of need', 'care_domain'),
    area('problem', 'Need or problem'), area('text', 'Goal or action wording', { required: true, searchable: true }), area('measurable', 'How progress is measured'),
    num('target_days', 'Usual days to reach it', { min: 0 }), text('frequency', 'How often'), pick('responsible_type', 'Who is usually responsible', 'responsible_type'),
    json('objectives', 'Objectives'), json('interventions', 'Actions that go with this goal'), multi('core_services', 'ECM core services', 'ecm_core_service'), ref('program_id', 'Program', 'program'),
    pick('status', 'Status', 'active_status', { default: 'active' }),
  ],
  sections: [{ key: 'main', label: 'Template', columns: 2, fields: ['kind', 'title', 'domain', 'program_id', 'problem', 'text', 'measurable', 'target_days', 'frequency', 'responsible_type', 'core_services', 'status'] }],
  listColumns: ['title', 'kind', 'domain', 'frequency', 'status'],
  defaultSort: { field: 'title', dir: 'asc' },
});

// ----- Health record -----
defineObject({
  key: 'diagnosis', label: 'Problem or diagnosis', plural: 'Problems and diagnoses', group: 'clinical', icon: 'medicine-box', phi: true, hidden: true, stageField: 'status',
  description: 'The member’s problem list: diagnoses and social needs with their ICD-10 codes.',
  nameTemplate: '{code} {description}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), ref('episode_id', 'Episode', 'episode'), pick('kind', 'Type', 'diagnosis_kind', { default: 'diagnosis' }),
    text('code', 'ICD-10 code', { format: 'icd10', searchable: true }), text('description', 'Description', { required: true, searchable: true }),
    pick('status', 'Status', 'diagnosis_status', { default: 'active', required: true }), bool('is_primary', 'Primary diagnosis'), num('rank', 'Order on claims', { min: 1, max: 12 }),
    date('onset_date', 'Started'), date('diagnosed_on', 'Diagnosed on'), date('resolved_date', 'Resolved'), text('diagnosed_by', 'Diagnosed by'), pick('source', 'Source of information', 'med_source'),
    bool('sensitive', 'Restricted', { help: 'For example a substance use treatment diagnosis.' }), area('notes', 'Notes'),
  ],
  sections: [{ key: 'main', label: 'Problem or diagnosis', columns: 2, fields: ['member_id', 'episode_id', 'kind', 'code', 'description', 'status', 'is_primary', 'rank', 'onset_date', 'diagnosed_on', 'resolved_date', 'diagnosed_by', 'source', 'sensitive', 'notes'] }],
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
  key: 'medication', label: 'Medication', plural: 'Medications', group: 'clinical', icon: 'experiment', phi: true, hidden: true, stageField: 'status',
  description: 'The member’s medication list as reported or prescribed. SupportSync does not send prescriptions.',
  nameTemplate: '{name} {dose}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), text('name', 'Medication', { required: true, searchable: true }), text('dose', 'Dose'), pick('route', 'Route', 'med_route'), text('frequency', 'How often'),
    bool('as_needed', 'As needed'), text('indication', 'What it is for'), text('prescriber', 'Prescriber'), text('pharmacy', 'Pharmacy'),
    date('start_date', 'Started'), date('stop_date', 'Stopped'), text('stop_reason', 'Why it was stopped'), pick('status', 'Status', 'med_status', { default: 'active', required: true }),
    pick('adherence', 'Taking as prescribed?', 'med_adherence'), pick('source', 'Source of information', 'med_source', { required: true, default: 'member' }), date('last_verified_on', 'Last checked'),
    text('rxnorm_code', 'RxNorm code', { maxLength: 20 }), bool('controlled', 'Controlled substance'), bool('sensitive', 'Restricted'), text('erx_reference', 'E-prescribing reference', { readOnly: true }), area('notes', 'Notes'),
  ],
  sections: [{ key: 'main', label: 'Medication', columns: 2, fields: ['member_id', 'name', 'dose', 'route', 'frequency', 'as_needed', 'indication', 'prescriber', 'pharmacy', 'start_date', 'stop_date', 'stop_reason', 'status', 'adherence', 'source', 'last_verified_on', 'rxnorm_code', 'controlled', 'sensitive', 'notes'] }],
  listColumns: ['name', 'dose', 'frequency', 'prescriber', 'status', 'adherence', 'start_date', 'source'],
  defaultSort: { field: 'name', dir: 'asc' },
  hooks: {
    beforeSave: (_ctx, next, existing) => {
      const start = toDay(next.start_date ?? existing?.start_date); const stop = toDay(next.stop_date ?? existing?.stop_date);
      if (start && stop && stop < start) throw badRequest('The stop date is before the start date.');
      if (next.stop_date && next.status === undefined && (existing?.status ?? 'active') === 'active') next.status = 'stopped';
    },
  },
});

defineObject({
  key: 'medication_reconciliation', label: 'Medication review', plural: 'Medication reviews', group: 'clinical', icon: 'reconciliation', phi: true, hidden: true, dateField: 'performed_on',
  description: 'Medication reconciliation after a hospital stay or other transition.',
  nameTemplate: 'Medication review {performed_on}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), ref('transition_event_id', 'After this event', 'transition_event'), date('performed_on', 'Date', { required: true, default: '$today' }), user('performed_by', 'Done by', { default: '$me' }),
    multi('sources', 'Sources checked', 'med_source'), json('items', 'Each medication and the decision'), area('discrepancies', 'Differences found'), area('actions', 'What was done about them'),
    bool('prescriber_notified', 'Prescriber told'), date('prescriber_notified_on', 'Prescriber told on'), bool('member_has_list', 'Member has an updated list'),
    datetime('completed_at', 'Completed', { readOnly: true }), text('completed_by_name', 'Completed by', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'Medication review', columns: 2, fields: ['member_id', 'transition_event_id', 'performed_on', 'performed_by', 'sources', 'discrepancies', 'actions', 'prescriber_notified', 'prescriber_notified_on', 'member_has_list', 'completed_at', 'completed_by_name'] }],
  listColumns: ['performed_on', 'member_id', 'transition_event_id', 'performed_by', 'completed_at'],
  defaultSort: { field: 'performed_on', dir: 'desc' },
});

defineObject({
  key: 'allergy', label: 'Allergy', plural: 'Allergies', group: 'clinical', icon: 'alert', phi: true, hidden: true,
  description: 'Allergies and adverse reactions.',
  nameField: 'allergen',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), text('allergen', 'Allergic to', { required: true, searchable: true }), pick('type', 'Type', 'allergy_type'), text('reaction', 'Reaction'),
    pick('severity', 'Severity', 'allergy_severity', { default: 'unknown' }), pick('status', 'Status', 'allergy_status', { default: 'active', required: true }), date('onset_date', 'First noticed'),
    pick('source', 'Source of information', 'med_source', { default: 'member' }), bool('no_known_allergies', 'No known allergies', { help: 'Record this instead of leaving the list empty.' }), area('notes', 'Notes'),
  ],
  sections: [{ key: 'main', label: 'Allergy', columns: 2, fields: ['member_id', 'allergen', 'type', 'reaction', 'severity', 'status', 'onset_date', 'source', 'no_known_allergies', 'notes'] }],
  listColumns: ['allergen', 'type', 'reaction', 'severity', 'status'],
  defaultSort: { field: 'allergen', dir: 'asc' },
});

defineObject({
  key: 'vital_sign', label: 'Vital signs', plural: 'Vital signs', group: 'clinical', icon: 'heart', phi: true, hidden: true, dateField: 'taken_at',
  description: 'Vital signs and measurements. BMI is calculated from height and weight.',
  nameTemplate: 'Vitals {taken_at}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), datetime('taken_at', 'Taken', { required: true, default: '$now' }), user('taken_by', 'Taken by', { default: '$me' }), pick('source', 'Source of information', 'med_source'),
    num('height_in', 'Height (inches)', { min: 5, max: 108 }), num('weight_lb', 'Weight (pounds)', { min: 1, max: 1500 }), num('bmi', 'Body mass index', { readOnly: true }),
    num('systolic', 'Blood pressure, top number', { min: 30, max: 300 }), num('diastolic', 'Blood pressure, bottom number', { min: 10, max: 200 }), num('pulse', 'Pulse (per minute)', { min: 10, max: 300 }),
    num('respirations', 'Breaths (per minute)', { min: 2, max: 100 }), num('temperature_f', 'Temperature (°F)', { min: 80, max: 115 }), num('oxygen_saturation', 'Oxygen level (%)', { min: 30, max: 100 }),
    num('pain', 'Pain (0 to 10)', { min: 0, max: 10 }), num('glucose', 'Blood sugar (mg/dL)', { min: 10, max: 1500 }), num('a1c', 'A1c (%)', { min: 2, max: 25 }), area('notes', 'Notes'),
  ],
  sections: [{ key: 'main', label: 'Vital signs', columns: 3, fields: ['member_id', 'taken_at', 'taken_by', 'source', 'height_in', 'weight_lb', 'bmi', 'systolic', 'diastolic', 'pulse', 'respirations', 'temperature_f', 'oxygen_saturation', 'pain', 'glucose', 'a1c', 'notes'] }],
  listColumns: ['taken_at', 'height_in', 'weight_lb', 'bmi', 'systolic', 'diastolic', 'pulse', 'taken_by'],
  defaultSort: { field: 'taken_at', dir: 'desc' },
  hooks: {
    beforeSave: (_ctx, next, existing) => {
      const weight = next.weight_lb !== undefined ? next.weight_lb : existing?.weight_lb; const height = next.height_in !== undefined ? next.height_in : existing?.height_in;
      next.bmi = bmi(weight === null ? null : Number(weight), height === null ? null : Number(height));
      const sys = next.systolic ?? existing?.systolic; const dia = next.diastolic ?? existing?.diastolic;
      if (sys != null && dia != null && Number(dia) >= Number(sys)) throw badRequest('The bottom blood pressure number should be lower than the top number.');
    },
  },
});

defineObject({
  key: 'immunization', label: 'Immunization', plural: 'Immunizations', group: 'clinical', icon: 'safety', phi: true, hidden: true, dateField: 'given_on',
  description: 'Vaccines given or reported.',
  nameTemplate: '{vaccine}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), text('vaccine', 'Vaccine', { required: true, searchable: true }), text('cvx_code', 'CVX code', { maxLength: 10 }), date('given_on', 'Date'),
    pick('status', 'Status', 'immunization_status', { default: 'reported', required: true }), text('dose_number', 'Dose in series'), text('lot_number', 'Lot number'), text('site', 'Where on the body'), text('administered_by', 'Given by'),
    pick('source', 'Source of information', 'med_source', { default: 'member' }), date('next_due', 'Next dose due'), text('decline_reason', 'Why it was declined'), area('notes', 'Notes'),
  ],
  sections: [{ key: 'main', label: 'Immunization', columns: 2, fields: ['member_id', 'vaccine', 'cvx_code', 'given_on', 'status', 'dose_number', 'lot_number', 'site', 'administered_by', 'source', 'next_due', 'decline_reason', 'notes'] }],
  listColumns: ['vaccine', 'given_on', 'status', 'dose_number', 'next_due', 'source'],
  defaultSort: { field: 'given_on', dir: 'desc' },
});

defineObject({
  key: 'transition_event', label: 'Hospital stay or transition', plural: 'Transitions of care', group: 'clinical', icon: 'swap', numberPrefix: 'TR', phi: true, dateField: 'admit_date', route: '/clinical/hospital-follow-ups',
  description: 'Transitions of care: ED visits, admissions, discharges and releases from custody, with post-transition follow-up.',
  nameTemplate: '{number} {facility}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), ref('episode_id', 'Episode', 'episode'), pick('type', 'Event type', 'transition_type', { required: true }),
    text('facility', 'Facility', { searchable: true }), ref('facility_organization_id', 'Facility (organization)', 'organization'), date('admit_date', 'Admitted or arrived'), date('discharge_date', 'Discharged or left'),
    text('reason', 'Reason'), text('diagnosis_code', 'Main diagnosis code', { format: 'icd10' }), text('disposition', 'Went to'), bool('planned', 'Planned'),
    pick('source', 'How we learned of it', 'transition_source', { required: true, default: 'staff' }), date('learned_on', 'Date we learned of it', { default: '$today' }),
    date('follow_up_due', 'Follow-up due', { help: 'Worked out from the discharge date and the agency’s follow-up setting.' }), date('follow_up_done_on', 'Follow-up done'), text('follow_up_how', 'Follow-up how'), ref('follow_up_note_id', 'Follow-up note', 'note'),
    date('pcp_visit_on', 'Doctor’s visit after discharge'), bool('discharge_papers_received', 'Discharge papers received'), ref('medication_reconciliation_id', 'Medication review', 'medication_reconciliation', { readOnly: true }),
    user('owner_user_id', 'Follow-up owner', { default: '$me' }), user('backup_user_id', 'Backup'), datetime('acknowledged_at', 'Acknowledged', { readOnly: true }), user('acknowledged_by', 'Acknowledged by', { readOnly: true }),
    bool('readmission', 'Back within 30 days of an earlier stay', { readOnly: true }), area('notes', 'Notes'),
    datetime('ack_due_at', 'Acknowledge by', { readOnly: true }), datetime('escalated_at', 'Escalated', { readOnly: true }), bool('ends_service', 'May end ECM with this agency', { readOnly: true }), user('taken_over_from', 'Taken over from', { readOnly: true }), text('source_detail', 'Who or what told us', { help: 'The person, the facility or the plan record that this came from.' }),
  ],
  sections: [
    { key: 'main', label: 'Event', columns: 3, fields: ['number', 'member_id', 'episode_id', 'type', 'facility', 'facility_organization_id', 'admit_date', 'discharge_date', 'reason', 'diagnosis_code', 'disposition', 'planned', 'source', 'source_detail', 'learned_on', 'readmission', 'ends_service'] },
    { key: 'follow', label: 'Follow-up', columns: 3, fields: ['owner_user_id', 'backup_user_id', 'follow_up_due', 'follow_up_done_on', 'follow_up_how', 'follow_up_note_id', 'pcp_visit_on', 'discharge_papers_received', 'medication_reconciliation_id', 'ack_due_at', 'acknowledged_at', 'acknowledged_by', 'escalated_at', 'taken_over_from', 'notes'] },
  ],
  listColumns: ['number', 'member_id', 'type', 'facility', 'admit_date', 'discharge_date', 'follow_up_due', 'follow_up_done_on'],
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
  key: 'lab_result', label: 'Lab result', plural: 'Lab results', group: 'clinical', icon: 'experiment', phi: true, hidden: true, dateField: 'collected_on',
  description: 'Lab results typed in from a report. Results are not received electronically.',
  nameTemplate: '{test_name}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), text('test_name', 'Test', { required: true, searchable: true }), text('loinc_code', 'LOINC code', { maxLength: 20 }),
    text('value', 'Result', { required: true }), text('unit', 'Unit'), text('reference_range', 'Normal range'), pick('flag', 'Flag', 'lab_flag', { default: 'unknown' }),
    date('collected_on', 'Collected'), date('resulted_on', 'Reported'), text('ordering_provider', 'Ordered by'), text('lab_name', 'Lab'), pick('source', 'Source of information', 'med_source', { default: 'other' }),
    user('entered_by', 'Typed in by', { default: '$me', readOnly: true }), bool('sensitive', 'Restricted', { help: 'For example HIV or genetic test results.' }), area('notes', 'Notes'),
  ],
  sections: [{ key: 'main', label: 'Lab result', columns: 2, fields: ['member_id', 'test_name', 'loinc_code', 'value', 'unit', 'reference_range', 'flag', 'collected_on', 'resulted_on', 'ordering_provider', 'lab_name', 'source', 'entered_by', 'sensitive', 'notes'] }],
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
async function signatureProof(ctx: HookContext, method: string, requestId: string | null | undefined, documentId: string | null | undefined, memberId: string | null | undefined): Promise<string[]> {
  if (method === 'electronic') {
    if (!requestId) return ['An electronic signature is collected in the signer’s own session: send the form for signature (Documents › Signature requests), then pick the completed request here.'];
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
  key: 'consent', label: 'Consent', plural: 'Consents', group: 'clinical', icon: 'safety-certificate', numberPrefix: 'CON', phi: true, stageField: 'status', dateField: 'expires_on',
  description: 'Every consent, authorization and notice for a member: what was chosen, who signed, how, when it ends and whether it was taken back.',
  nameTemplate: '{number} {type}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), ref('episode_id', 'Episode', 'episode'), pick('type', 'Consent type', 'consent_type', { required: true }),
    text('form_number', 'Form number'), text('form_edition', 'Form edition'), text('title', 'Title', { searchable: true }),
    pick('status', 'Status', 'consent_status', { readOnly: true, default: 'not_signed' }), bool('declined', 'Member declined'), date('declined_on', 'Declined on'),
    json('criteria', 'AB 133 questions', { help: 'Staff answers: enrolled in a Medi-Cal managed care plan; receiving behavioral health services under Medi-Cal; involved in the criminal legal system and qualifying for pre-release Medi-Cal benefits.' }),
    json('choices', 'What the member chose', { help: 'Each permission exactly as the member answered it. Nothing is pre-selected.' }),
    pick('contact_choice', 'Text or phone contact', 'ascmi_contact_choice'), phone('contact_phone', 'Phone for contact'),
    multi('categories', 'Kinds of information covered', 'disclosure_category'), text('recipient_name', 'Who may receive it'), ref('recipient_organization_id', 'Recipient organization', 'organization'), text('purpose', 'Purpose'),
    multi('signers', 'Who signed', 'consent_signer'), text('signer_name', 'Signer name'), pick('signer_relationship', 'Relationship to member', 'relationship'), bool('legal_rep_authority', 'Legal representative’s authority is on file'),
    user('determined_by', 'Staff who determined who signs'), pick('method', 'How it was signed', 'consent_method'), date('signed_on', 'Date signed'), date('received_on', 'Date received'),
    date('expires_on', 'Ends on', { help: 'ASCMI forms end one year after signing, or at the 18th birthday or a guardianship change if sooner.' }), text('expiry_event', 'Or ends when'),
    date('guardianship_changed_on', 'Guardianship changed on'),
    date('revocation_signed_on', 'Revocation signed'), date('revocation_received_on', 'Revocation received'), date('revocation_effective_on', 'Revocation applies from', { readOnly: true }), pick('revocation_method', 'How it was revoked', 'consent_method'), text('revocation_form', 'Revocation form', { readOnly: true }),
    date('superseded_on', 'Replaced on', { readOnly: true }), ref('superseded_by_id', 'Replaced by', 'consent', { readOnly: true }), date('ended_on', 'Ended on'), text('ended_reason', 'Why it ended'),
    ref('signature_request_id', 'Electronic signature request', 'signature_request'), ref('document_id', 'Scanned signed copy', 'document'), text('document_ref', 'Signed copy (document)', { help: 'The document holding the signed form.' }), text('document_sha256', 'Checksum of the signed copy', { maxLength: 64 }), text('recording_ref', 'Recording (verbal consent)'), text('witness', 'Witness'),
    ref('form_response_id', 'Completed form', 'form_response'), user('collected_by', 'Collected by', { default: '$me' }), date('reminder_on', 'Reminder date', { readOnly: true }), ref('reminder_task_id', 'Reminder task', 'task', { readOnly: true }), area('notes', 'Notes'),
  ],
  sections: [
    { key: 'main', label: 'Consent', columns: 3, fields: ['number', 'member_id', 'episode_id', 'type', 'title', 'form_number', 'form_edition', 'status', 'declined', 'declined_on'] },
    { key: 'scope', label: 'What it covers', columns: 2, fields: ['contact_choice', 'contact_phone', 'categories', 'recipient_name', 'recipient_organization_id', 'purpose'] },
    { key: 'sign', label: 'Signature', columns: 3, fields: ['signers', 'signer_name', 'signer_relationship', 'legal_rep_authority', 'determined_by', 'method', 'signed_on', 'received_on', 'expires_on', 'expiry_event', 'guardianship_changed_on', 'collected_by', 'document_ref', 'document_sha256', 'recording_ref', 'witness', 'form_response_id'] },
    { key: 'end', label: 'Revocation and end', columns: 3, fields: ['revocation_signed_on', 'revocation_received_on', 'revocation_effective_on', 'revocation_method', 'superseded_on', 'superseded_by_id', 'ended_on', 'ended_reason', 'reminder_on', 'notes'] },
  ],
  listColumns: ['number', 'member_id', 'type', 'status', 'signed_on', 'expires_on', 'method', 'collected_by'],
  defaultSort: { field: 'signed_on', dir: 'desc' },
  hooks: {
    beforeSave: async (ctx, next, existing) => {
      const value = <T>(key: string) => (next[key] !== undefined ? next[key] : existing?.[key]) as T;
      const type = String(value('type') ?? '');
      const memberId = value<string>('member_id');
      const { timezone, settings } = await agencyFacts(ctx);
      const today = dayIn(timezone, now());
      const signedOn = toDay(value('signed_on'));
      const declined = value<boolean>('declined') === true;
      if (signedOn && signedOn > today) throw badRequest('The date signed cannot be in the future.');
      if (existing?.signed_on && !isSystemWrite(next)) {
        // What the member signed is never edited afterwards. A change of choices is a new form.
        const frozen = ['type', 'choices', 'signed_on', 'signers', 'method', 'contact_choice', 'criteria', 'categories', 'recipient_name', 'recipient_organization_id'];
        const touched = frozen.filter((k) => next[k] !== undefined && JSON.stringify(next[k] ?? null) !== JSON.stringify(existing[k] ?? null) && !(k === 'signed_on' && toDay(next[k]) === toDay(existing[k])));
        if (touched.length) throw badRequest('A signed consent cannot be changed. To change the choices, record a new form; to end it, record a revocation.');
      }
      const members = memberId ? await ctx.query<{ date_of_birth: string | null }>(`select date_of_birth from o_member where id = $1 and agency_id = $2`, [memberId, ctx.agencyId]) : [];
      const dob = toDay(members[0]?.date_of_birth);
      if (isAscmi(type)) {
        next.form_number = ascmiForms[type].number;
        if (!value('form_edition')) next.form_edition = ascmiForms[type].edition;
        if (signedOn && !existing?.signed_on && !declined) {
          const problems = ascmiProblems({
            type, choices: (value('choices') ?? {}) as Record<string, string>, contact_choice: String(value('contact_choice') ?? ''), contact_phone: value<string>('contact_phone'),
            signers: (value('signers') ?? []) as string[], determined_by: value<string>('determined_by'), method: String(value('method') ?? ''), signed_on: signedOn, date_of_birth: dob,
            legal_rep_authority: value<boolean>('legal_rep_authority') === true, criteria: (value('criteria') ?? undefined) as { managed_care?: unknown } | undefined,
          }, settings);
          if (!value('criteria')) problems.push('Answer the three AB 133 questions so the right form is used.');
          problems.push(...await signatureProof(ctx, String(value('method') ?? ''), value<string>('signature_request_id'), value<string>('document_id'), memberId));
          if (problems.length) throw badRequest(problems.join(' '));
        }
      } else if (signedOn && !existing?.signed_on && !declined) {
        if (!value('method')) throw badRequest('Choose how it was signed.');
        const proof = await signatureProof(ctx, String(value('method') ?? ''), value<string>('signature_request_id'), value<string>('document_id'), memberId);
        if (proof.length) throw badRequest(proof.join(' '));
        if (value('method') === 'verbal' && !settings.verbalConsentAccepted) throw badRequest('A recorded verbal consent can be used only after the agency records that its plans accept it.');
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
      // The AB 133 answers given here are the episode's answers too, so the workflow step that asks them is answered.
      const criteria = saved.criteria as { managed_care?: unknown; bh_services?: unknown; ji_prerelease?: unknown } | null;
      if (isAscmi(saved.type) && criteria && JSON.stringify(criteria) !== JSON.stringify(existing?.criteria ?? null)) {
        const answers = [criteria.managed_care, criteria.bh_services, criteria.ji_prerelease];
        if (answers.every((a) => typeof a === 'boolean')) {
          await ctx.query(
            `update o_episode set ab133_managed_care = $3, ab133_bh_services = $4, ab133_ji_prerelease = $5, updated_at = $6
              where agency_id = $1 and deleted_at is null and coalesce(stage, 'referral') <> 'closed' and (id = $2 or ($2::uuid is null and member_id = $7))`,
            [ctx.agencyId, saved.episode_id ?? null, answers[0], answers[1], answers[2], now(), saved.member_id],
          );
        }
      }
      // A new ASCMI form takes effect the day it is signed; the earlier one is marked as replaced that day.
      if (isAscmi(saved.type) && saved.signed_on && !existing?.signed_on && !saved.declined) {
        await ctx.query(
          `update o_consent set superseded_on = $4::date, superseded_by_id = $3, status = case when $4::date <= $5::date then 'superseded' else status end, updated_at = $6
            where agency_id = $1 and member_id = $2 and id <> $3 and deleted_at is null and type in ('ascmi_ab133','ascmi_non_ab133') and signed_on is not null and signed_on <= $4::date
              and superseded_on is null and coalesce(declined, false) = false`,
          [ctx.agencyId, saved.member_id, saved.id, toDay(saved.signed_on), dayIn((await agencyFacts(ctx)).timezone, now()), now()],
        );
      }
    },
  },
});

defineObject({
  key: 'disclosure', label: 'Disclosure', plural: 'Disclosure log', group: 'clinical', icon: 'export', numberPrefix: 'DIS', phi: true, dateField: 'disclosed_at',
  description: 'Each time a member’s information was shared outside the agency: who received it, why, what was sent and the legal basis. Entries cannot be changed.',
  nameTemplate: '{number} {recipient_name}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), ref('episode_id', 'Episode', 'episode'), text('recipient_name', 'Who received it', { required: true, searchable: true }),
    ref('recipient_organization_id', 'Recipient organization', 'organization'), ref('care_team_member_id', 'Care team member', 'care_team_member'), bool('out_of_state', 'Recipient is outside California'),
    pick('purpose', 'Purpose', 'disclosure_purpose', { required: true }), text('purpose_detail', 'Purpose details'), multi('categories', 'Kinds of information', 'disclosure_category', { required: true }),
    area('description', 'What was shared', { required: true }), pick('route', 'How it was sent', 'share_route'), pick('legal_basis', 'Legal basis', 'disclosure_basis', { required: true }),
    ref('consent_id', 'Consent or release', 'consent'), area('basis_detail', 'Why it was allowed', { readOnly: true }), json('check_result', 'Sharing check', { readOnly: true }),
    datetime('disclosed_at', 'When', { required: true, default: '$now' }), user('disclosed_by', 'Shared by', { default: '$me', readOnly: true }),
    ref('referral_out_id', 'Referral', 'referral_out'), text('document_ref', 'Document sent'), bool('member_requested_accounting', 'Include in an accounting of disclosures', { default: true }),
    area('correction', 'Correction note', { help: 'Entries are never edited. Add a correction note if something was recorded wrongly.' }),
  ],
  sections: [
    { key: 'main', label: 'Disclosure', columns: 2, fields: ['number', 'member_id', 'episode_id', 'recipient_name', 'recipient_organization_id', 'care_team_member_id', 'out_of_state', 'purpose', 'purpose_detail', 'categories', 'description', 'route', 'disclosed_at', 'disclosed_by', 'document_ref', 'referral_out_id'] },
    { key: 'basis', label: 'Legal basis', columns: 2, fields: ['legal_basis', 'consent_id', 'basis_detail', 'member_requested_accounting', 'correction'] },
  ],
  listColumns: ['number', 'disclosed_at', 'member_id', 'recipient_name', 'purpose', 'categories', 'legal_basis', 'disclosed_by'],
  defaultSort: { field: 'disclosed_at', dir: 'desc' },
  hooks: {
    beforeSave: (_ctx, next, existing) => {
      if (existing && !isSystemWrite(next) && changed(next, existing, new Set(['correction'])).length) throw badRequest('Disclosure log entries cannot be changed. Add a correction note instead.');
      if (!existing && next.legal_basis === 'none') throw badRequest('Information cannot be shared without a legal basis.');
    },
  },
});

// ----- Referrals out -----
defineObject({
  key: 'referral_out', label: 'Outgoing referral', plural: 'Outgoing referrals', group: 'clinical', icon: 'send', numberPrefix: 'RO', phi: true, stageField: 'loop_status', dateField: 'follow_up_date', route: '/referrals-out',
  description: 'Referrals to outside providers and community resources, tracked to closed loop.',
  nameTemplate: '{number} {service}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), ref('episode_id', 'Episode', 'episode'), pick('service', 'Service', 'referral_out_service', { required: true }), text('service_detail', 'Service details', { searchable: true }),
    ref('organization_id', 'Receiving organization', 'organization'), text('organization_name', 'Organization name', { searchable: true }), ref('contact_id', 'Contact there', 'contact'), text('contact_name', 'Contact name'), phone('contact_phone', 'Contact phone'),
    area('reason', 'Why the member needs it'), area('what_was_sent', 'What was sent'), pick('route', 'How it was sent', 'share_route'), date('sent_on', 'Sent on', { default: '$today' }), user('sent_by', 'Sent by', { default: '$me' }),
    pick('consent_basis', 'Basis for sharing', 'sharing_basis', { required: true, default: 'none' }), ref('consent_id', 'Consent or release', 'consent'), ref('disclosure_id', 'Disclosure log entry', 'disclosure', { readOnly: true }),
    bool('plan_tracked', 'Service the plan authorizes (state referral statuses apply)'), date('authorization_decision_on', 'Plan’s authorization decision date'), bool('plan_denied', 'Plan denied authorization'),
    pick('loop_status', 'Referral status', 'referral_loop_status', { default: 'pending', readOnly: true }), date('last_status_on', 'Last status date', { readOnly: true }), json('status_history', 'Status history', { readOnly: true }),
    pick('closure_reason', 'Reason the loop closed', 'referral_loop_closure', { readOnly: true }), date('closed_on', 'Closed on', { readOnly: true }),
    pick('outcome', 'Outcome', 'referral_out_outcome'), date('outcome_date', 'Outcome date'), area('outcome_notes', 'Outcome notes'), date('first_service_on', 'First service received'),
    date('follow_up_date', 'Next follow-up'), user('follow_up_owner_id', 'Follow-up owner', { default: '$me' }), ref('follow_up_task_id', 'Follow-up task', 'task', { readOnly: true }), num('follow_up_count', 'Follow-ups made', { readOnly: true, default: 0 }),
    ref('prior_referral_id', 'Earlier referral', 'referral_out'), ref('goal_id', 'Care plan goal', 'care_plan_goal'), ref('note_id', 'From note', 'note'), pick('priority', 'Priority', 'priority', { default: 'normal' }),
  ],
  sections: [
    { key: 'main', label: 'Referral', columns: 3, fields: ['number', 'member_id', 'episode_id', 'service', 'service_detail', 'priority', 'organization_id', 'organization_name', 'contact_id', 'contact_name', 'contact_phone', 'reason', 'goal_id', 'prior_referral_id'] },
    { key: 'sent', label: 'What was sent', columns: 3, fields: ['what_was_sent', 'route', 'sent_on', 'sent_by', 'consent_basis', 'consent_id', 'disclosure_id'] },
    { key: 'loop', label: 'Status and outcome', columns: 3, fields: ['plan_tracked', 'authorization_decision_on', 'plan_denied', 'loop_status', 'last_status_on', 'closure_reason', 'closed_on', 'outcome', 'outcome_date', 'first_service_on', 'outcome_notes'] },
    { key: 'follow', label: 'Follow-up', columns: 3, fields: ['follow_up_date', 'follow_up_owner_id', 'follow_up_task_id', 'follow_up_count'] },
  ],
  listColumns: ['number', 'member_id', 'service', 'organization_name', 'sent_on', 'loop_status', 'outcome', 'follow_up_date', 'follow_up_owner_id'],
  defaultSort: { field: 'sent_on', dir: 'desc' },
  hooks: {
    beforeSave: async (ctx, next, existing) => {
      const value = (key: string) => (next[key] !== undefined ? next[key] : existing?.[key]);
      if (!existing && !next.organization_name && next.organization_id) {
        const rows = await ctx.query<{ name: string }>(`select name from o_organization where id = $1 and agency_id = $2`, [next.organization_id, ctx.agencyId]);
        if (rows[0]) next.organization_name = rows[0].name;
      }
      if (!value('organization_id') && !value('organization_name')) throw badRequest('Name the organization the member is referred to.');
      const { timezone, settings } = await agencyFacts(ctx);
      const today = dayIn(timezone, now());
      const sent = toDay(value('sent_on'));
      if (sent && sent > today) throw badRequest('The sent date cannot be in the future.');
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
  key: 'review_item', label: 'Review item', plural: 'Review queue', group: 'clinical', icon: 'audit', numberPrefix: 'RV', phi: true, stageField: 'status', dateField: 'requested_at', route: '/supervision',
  description: 'Items pending supervisor review: note co-signatures, assessment and care plan approvals, closure requests.',
  nameTemplate: '{number} {summary}',
  fields: [
    pick('type', 'Review type', 'review_item_type', { required: true }), text('object', 'Record type', { readOnly: true }), text('record_id', 'Record', { readOnly: true }), text('summary', 'What needs review', { searchable: true }),
    ref('member_id', 'Member', 'member'), ref('episode_id', 'Episode', 'episode'), user('requested_by', 'Sent by', { default: '$me', readOnly: true }), datetime('requested_at', 'Sent', { default: '$now', readOnly: true }),
    user('reviewer_id', 'Reviewer'), date('due_date', 'Due'), pick('status', 'Status', 'review_item_status', { default: 'pending', readOnly: true }),
    datetime('decided_at', 'Decided', { readOnly: true }), user('decided_by', 'Decided by', { readOnly: true }), area('comment', 'Reviewer comment', { readOnly: true }),
    json('checklist', 'Evidence checklist'), json('history', 'History', { readOnly: true }), num('round', 'Round', { readOnly: true, default: 1 }),
  ],
  sections: [{ key: 'main', label: 'Review item', columns: 3, fields: ['number', 'type', 'summary', 'member_id', 'episode_id', 'requested_by', 'requested_at', 'reviewer_id', 'due_date', 'status', 'decided_at', 'decided_by', 'comment', 'round'] }],
  listColumns: ['number', 'type', 'summary', 'member_id', 'requested_by', 'requested_at', 'reviewer_id', 'status'],
  defaultSort: { field: 'requested_at', dir: 'asc' },
  hooks: { beforeSave: keepDefaults },
});

defineObject({
  key: 'supervision_session', label: 'Supervision session', plural: 'Supervision sessions', group: 'clinical', icon: 'solution', numberPrefix: 'SUP', dateField: 'session_date', route: '/supervision',
  description: 'Notes from supervision between a supervisor and a staff member.',
  nameTemplate: '{number}',
  fields: [
    user('supervisor_id', 'Supervisor', { required: true, default: '$me' }), user('supervisee_id', 'Staff member', { required: true }), text('other_attendees', 'Others present'),
    date('session_date', 'Date', { required: true, default: '$today' }), time('start_time', 'Start'), num('duration_minutes', 'Minutes', { min: 0, max: 600 }), pick('format', 'Format', 'supervision_format', { default: 'individual' }),
    tags('topics', 'Topics'), area('notes', 'Notes'), json('cases_discussed', 'Cases discussed', { help: 'Member, what was discussed and what was decided.' }), area('feedback', 'Feedback given'),
    json('action_items', 'Action items'), area('training_needs', 'Training needs'), date('next_session_on', 'Next session'),
    bool('counts_toward_hours', 'Counts toward required supervision hours'), datetime('signed_at', 'Supervisor signed', { readOnly: true }), text('signer_name', 'Signed by', { readOnly: true }),
    datetime('acknowledged_at', 'Staff member acknowledged', { readOnly: true }), text('acknowledged_name', 'Acknowledged by', { readOnly: true }),
  ],
  sections: [
    { key: 'main', label: 'Session', columns: 3, fields: ['number', 'supervisor_id', 'supervisee_id', 'other_attendees', 'session_date', 'start_time', 'duration_minutes', 'format', 'topics', 'counts_toward_hours', 'next_session_on'] },
    { key: 'body', label: 'Notes', columns: 1, fields: ['notes', 'feedback', 'training_needs'] },
    { key: 'sign', label: 'Signatures', columns: 2, fields: ['signed_at', 'signer_name', 'acknowledged_at', 'acknowledged_name'] },
  ],
  listColumns: ['number', 'session_date', 'supervisor_id', 'supervisee_id', 'format', 'duration_minutes', 'signed_at'],
  defaultSort: { field: 'session_date', dir: 'desc' },
  hooks: {
    beforeSave: (ctx, next, existing) => {
      if (existing?.signed_at && !isSystemWrite(next) && changed(next, existing, new Set(['next_session_on'])).length) throw badRequest('This supervision note is signed and locked.');
      if (existing && !isSystemWrite(next) && existing.supervisor_id !== ctx.userId && existing.created_by !== ctx.userId) throw badRequest('Only the supervisor who wrote this note can change it.');
    },
  },
});

