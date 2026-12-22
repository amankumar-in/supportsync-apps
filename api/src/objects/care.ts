// Members and the work done for them: referrals, program episodes, outreach, authorizations,
// notes and tasks. Names follow the research scope (Person, Episode, Referral, Outreach Attempt,
// Authorization, Note, Task) so requirements trace to records one to one.
import { now } from '../lib/clock.js';
import { enrollmentGaps } from '../modules/casework/gates.js';
import { missingElements } from '../modules/intake/elements.js';
import { badRequest } from '../lib/errors.js';
import { guardSetup } from './setup-guard.js';
import { defineObject } from '../platform/registry.js';
import { lateEntry, resolveClinicalSettings, signDueAt, toDay } from '../modules/clinical/rules.js';
import { parseRule } from '../modules/tasks/recurrence.js';
import { fillAuthorization, fillCoverage, fillEpisode, fillNote } from '../modules/casework/defaults.js';
import type { HookContext, RecordRow } from '../platform/types.js';
import { address, addressKeys, area, bool, date, datetime, email, json, money, multi, num, phone, pick, ref, tags, text, time, user } from './helpers.js';

defineObject({
  key: 'program', label: 'Program', plural: 'Programs', group: 'setup', icon: 'apartment',
  description: 'Services the agency delivers, each with its own workflow, forms and billing rules.',
  nameField: 'name',
  fields: [
    text('name', 'Program name', { required: true, searchable: true }), text('code', 'Short code', { maxLength: 20, unique: true }),
    pick('type', 'Program type', 'program_type', { required: true }), pick('status', 'Status', 'active_status', { default: 'active' }),
    date('start_date', 'Started'), num('capacity', 'Member capacity'), num('caseload_target', 'Target caseload per care manager'),
    user('manager_id', 'Program manager'), area('description', 'Description'),
  ],
  sections: [{ key: 'main', label: 'Program', columns: 2, fields: ['name', 'code', 'type', 'status', 'start_date', 'capacity', 'caseload_target', 'manager_id', 'description'] }],
  listColumns: ['name', 'code', 'type', 'status', 'capacity', 'manager_id'],
  related: [{ object: 'episode', field: 'program_id' }, { object: 'referral', field: 'program_id' }],
  defaultSort: { field: 'name', dir: 'asc' },
});

defineObject({
  key: 'site', label: 'Site', plural: 'Sites', group: 'setup', icon: 'environment',
  description: 'Offices and service locations. Used for scheduling, place of service and claims.',
  nameField: 'name',
  fields: [
    text('name', 'Site name', { required: true, searchable: true }), phone('phone', 'Phone'), phone('fax', 'Fax'), ...address(),
    pick('county', 'County', 'county_ca'), pick('place_of_service', 'Default place of service', 'place_of_service'),
    text('npi', 'Site NPI', { format: 'npi' }), pick('status', 'Status', 'active_status', { default: 'active' }),
    text('hours', 'Opening hours'), num('rooms', 'Rooms'),
  ],
  sections: [{ key: 'main', label: 'Site', columns: 2, fields: ['name', 'status', 'phone', 'fax', ...addressKeys(), 'county', 'place_of_service', 'npi', 'hours', 'rooms'] }],
  listColumns: ['name', 'city', 'county', 'phone', 'status'],
  defaultSort: { field: 'name', dir: 'asc' },
});

defineObject({
  key: 'payer', label: 'Payer', plural: 'Payers', group: 'billing', icon: 'safety-certificate',
  description: 'Health plans and other payers, with eligibility and claims routing.',
  nameField: 'name',
  fields: [
    text('name', 'Payer name', { required: true, searchable: true }), text('short_name', 'Short name'),
    pick('type', 'Payer type', 'payer_type', { required: true }), pick('status', 'Status', 'active_status', { default: 'active' }),
    ref('organization_id', 'Organization', 'organization'),
    text('payer_id', 'Payer ID (claims)', { help: 'The ID clearinghouses use for this payer on electronic claims.' }), text('eligibility_payer_id', 'Payer ID (eligibility)'),
    text('edi_receiver_id', 'Receiver ID (ISA08)'), text('dhcs_plan_code', 'Plan code'),
    pick('incident_to_reporting', 'Incident-to reporting', 'incident_to_reporting'),
    pick('eligibility_transport', 'How eligibility is checked', 'eligibility_transport', { default: 'default', help: 'The system default is set by SupportSync for your agency. Choose “By hand” when staff look members up on the payer’s portal.' }),
    text('eligibility_endpoint', 'Eligibility web address', { help: 'Only for a direct connection to the payer. Sign-in details are kept on the server, never here.' }),
    text('eligibility_credential_key', 'Eligibility sign-in name', { help: 'The short name SupportSync gave this connection, for example CENCAL. Not a password.' }),
    num('eligibility_recheck_days', 'Re-check eligibility every (days)', { min: 1, max: 365, help: 'Coverage not checked within this many days counts as not verified. Leave empty to use the agency default.' }),
    pick('claim_route', 'How claims are sent', 'claim_route'), bool('edi_test_mode', 'Send this payer test files only', { default: false, help: 'While on, every electronic file to this payer is marked as a test (ISA15 = T) and can never count as a claim sent for payment, even when the agency sends production files to other payers. Turn it off only after the payer confirms test files passed.' }), pick('correction_method', 'How the payer takes corrections', 'correction_method', { default: 'not_confirmed', help: 'Whether this payer accepts an electronic replacement (frequency 7) and void (8), or wants corrections on its website or its own form. Set it only from the payer’s written guidance.' }), num('timely_filing_days', 'Timely filing limit (days)', { help: 'Days from the date of service to submit a clean claim.' }), text('change_source', 'Source for this change', { help: "Required when you change a field that decides what is billed or paid. Name the document and page: the enrollment letter, the payer's companion guide or the contract amendment. It goes with the change request for a second person to check and is not kept on this record." }),
    text('provider_portal_url', 'Provider portal'), phone('provider_services_phone', 'Provider services phone'), email('edi_support_email', 'EDI support email'),
    text('claims_address', 'Paper claims address'), multi('counties', 'Counties served', 'county_ca'),
    bool('requires_auth_ecm', 'Authorization required before services'), num('ack_window_days', 'Days allowed to acknowledge a referral'),
    pick('form_set', 'Plan’s own forms', 'plan_form_set', { help: 'The plan’s fillable forms that staff complete here (referral, assessment, care plan, discontinuation). Leave empty to use the set made for this payer ID, or choose “None” to turn them off.' }), num('form_ack_days', 'Days the plan takes to confirm a form it received', { min: 1, max: 90, help: 'A sent form with no confirmation after this many days is flagged. Leave empty until the plan tells you.' }),
area('renewal_items', 'What else the plan wants with a renewal', { help: 'One item per line. Each shows on the renewal checklist as “to confirm with the plan” until the plan’s written answer is recorded below. Leave empty when the plan asks for nothing more.' }), text('renewal_items_confirmed_ref', 'Where the plan confirmed its renewal list', { help: 'The document, page or message where the plan said what a renewal needs. While this is empty the items above are shown as not confirmed.' }),
    pick('assessment_source', 'Comprehensive assessment is done', 'assessment_source', { help: 'Where a plan publishes its own assessment form, that form is the member’s assessment and its questions are asked once. Leave empty to use the plan’s form whenever the plan has one. Choose the agency’s own form only if the plan has told you in writing that it accepts it.' }),
    area('notes', 'Notes'),
  ],
  sections: [
    { key: 'main', label: 'Payer', columns: 2, fields: ['name', 'short_name', 'type', 'status', 'organization_id', 'counties'] },
    { key: 'edi', label: 'Electronic connection', columns: 2, fields: ['payer_id', 'eligibility_payer_id', 'edi_receiver_id', 'dhcs_plan_code', 'claim_route', 'edi_test_mode', 'correction_method', 'timely_filing_days', 'eligibility_transport', 'eligibility_endpoint', 'eligibility_credential_key', 'eligibility_recheck_days', 'change_source'] },
    { key: 'contact', label: 'Contacts', columns: 2, fields: ['provider_portal_url', 'provider_services_phone', 'edi_support_email', 'claims_address'] },
    { key: 'rules', label: 'Rules', columns: 2, fields: ['requires_auth_ecm', 'ack_window_days', 'form_set', 'form_ack_days', 'assessment_source', 'renewal_items', 'renewal_items_confirmed_ref', 'notes'] },
  ],
  listColumns: ['name', 'type', 'payer_id', 'claim_route', 'timely_filing_days', 'status'],
  related: [{ object: 'coverage', field: 'payer_id', label: 'Members covered' }, { object: 'authorization', field: 'payer_id' }],
  defaultSort: { field: 'name', dir: 'asc' },
  hooks: { beforeSave: guardSetup('payer', { allowCreate: true }) },
});

defineObject({
  key: 'member', label: 'Member', plural: 'Members', group: 'care', icon: 'team', numberPrefix: 'M', phi: true,
  description: 'People the agency serves: one record per person across all programs.',
  nameTemplate: '{last_name}, {first_name}',
  fields: [
    text('first_name', 'First name', { required: true, searchable: true }), text('middle_name', 'Middle name'), text('last_name', 'Last name', { required: true, searchable: true }),
    text('suffix', 'Suffix', { maxLength: 10 }), text('preferred_name', 'Goes by', { searchable: true }), text('former_names', 'Other names used'),
    date('date_of_birth', 'Date of birth', { required: true }), date('date_of_death', 'Date of death'),
    pick('sex_at_birth', 'Sex assigned at birth', 'sex_at_birth'), pick('gender_identity', 'Gender identity', 'gender'), pick('pronouns', 'Pronouns', 'pronouns'),
    multi('race', 'Race', 'race'), pick('ethnicity', 'Ethnicity', 'ethnicity'), text('plan_race_code', 'Race or ethnicity code from the health plan', { readOnly: true, help: 'As the plan’s member file sent it. The code list is the plan’s; it is kept as sent and never translated.' }),
    pick('status', 'Status', 'member_status', { default: 'prospect', required: true }),
    text('cin', 'Medi-Cal ID (CIN)', { format: 'cin', searchable: true, unique: true }), text('mbi', 'Medicare ID (MBI)', { format: 'mbi', sensitive: true }),
    text('ssn', 'Social Security number', { format: 'ssn', sensitive: true }), text('plan_member_id', 'Health plan member ID', { searchable: true }), text('mrn', 'Outside record number'),
    phone('phone', 'Main phone', { searchable: true }), phone('phone_alt', 'Other phone'), email('email', 'Email', { searchable: true }),
    pick('preferred_contact', 'Prefers', 'contact_method'), text('best_time', 'Best time to reach'),
    bool('ok_voicemail', 'OK to leave a voicemail', { default: false }), bool('ok_text', 'OK to text', { default: false }), bool('ok_email', 'OK to email', { default: false }), bool('ok_mail', 'OK to send mail', { default: false }),
    pick('reminder_channel', 'Appointment reminders by', 'reminder_channel', { help: 'Used when the member allows that kind of contact. Leave empty to use the channel each reminder is set to.' }), bool('reminders_exempt', 'No appointment reminders', { default: false, help: 'The member gets no automatic or staff-run appointment reminders. Messages a person writes are not affected.' }),
    time('quiet_start', 'Quiet hours start'), time('quiet_end', 'Quiet hours end'),
    pick('spoken_language', 'Spoken language', 'language', { default: 'english' }), pick('written_language', 'Written language', 'language', { default: 'english' }), bool('interpreter_needed', 'Needs an interpreter'),
    ...address(), pick('county', 'County', 'county_ca'), bool('no_fixed_address', 'No fixed address'), text('location_notes', 'Where to find them'),
    bool('statement_hold', 'Hold billing statements', { help: 'No statement is produced for this member, for example for confidentiality or safety.' }), text('statement_hold_reason', 'Why statements are held', { maxLength: 300 }), bool('no_email_statements', 'Never email a statement'),
    ...address('mailing'), bool('confidential_address', 'Address is confidential', { help: 'Hides the real address from ordinary screens, exports and letters.' }),
    pick('housing_status', 'Housing status', 'housing_status'), num('household_size', 'Household size'),
    multi('safety_flags', 'Safety flags', 'safety_flag'), bool('safety_hold', 'Safety hold', { help: 'Stops helper access, limits contact and blocks self-service recovery until a supervisor lifts it.' }), area('safety_notes', 'Safety notes', { sensitive: true }),
    user('care_manager_id', 'Lead care manager', { roles: ['care_manager', 'clinician', 'trainee', 'supervisor'] }), user('backup_care_manager_id', 'Backup care manager', { roles: ['care_manager', 'clinician', 'trainee', 'supervisor'] }), ref('site_id', 'Home site', 'site'),
    ref('pcp_organization_id', 'Primary care provider', 'organization'), text('pcp_name', 'Primary care clinician'),
    bool('portal_enabled', 'Member app access', { readOnly: true }), date('portal_invited_on', 'Invited to member app', { readOnly: true }),
    bool('is_minor_consent', 'Minor consenting on their own', { help: 'Keeps this record out of a parent or guardian’s view.' }),
    area('about', 'What matters to this person'), tags('tags', 'Tags'),
  ],
  sections: [
    { key: 'identity', label: 'Identity', columns: 3, fields: ['number', 'first_name', 'middle_name', 'last_name', 'suffix', 'preferred_name', 'former_names', 'date_of_birth', 'status', 'sex_at_birth', 'gender_identity', 'pronouns', 'race', 'ethnicity', 'date_of_death'] },
    { key: 'ids', label: 'Identifiers', columns: 3, fields: ['cin', 'plan_member_id', 'mbi', 'ssn', 'mrn'] },
    { key: 'contact', label: 'Contact and permissions', columns: 3, fields: ['phone', 'phone_alt', 'email', 'preferred_contact', 'best_time', 'ok_voicemail', 'ok_text', 'ok_email', 'ok_mail', 'reminder_channel', 'reminders_exempt', 'quiet_start', 'quiet_end', 'spoken_language', 'written_language', 'interpreter_needed'] },
    { key: 'statements', label: 'Billing statements', columns: 3, collapsed: true, fields: ['statement_hold', 'statement_hold_reason', 'no_email_statements'] },
    { key: 'address', label: 'Where they live', columns: 3, fields: [...addressKeys(), 'county', 'no_fixed_address', 'location_notes', 'confidential_address', 'housing_status', 'household_size'] },
    { key: 'mailing', label: 'Mailing address', columns: 3, collapsed: true, fields: addressKeys('mailing') },
    { key: 'safety', label: 'Safety', columns: 2, fields: ['safety_flags', 'safety_hold', 'safety_notes', 'is_minor_consent'] },
    { key: 'team', label: 'Care team', columns: 3, fields: ['care_manager_id', 'backup_care_manager_id', 'site_id', 'pcp_organization_id', 'pcp_name', 'portal_enabled', 'portal_invited_on'] },
    { key: 'about', label: 'About', columns: 1, fields: ['about', 'tags'] },
  ],
  listColumns: ['number', 'last_name', 'first_name', 'date_of_birth', 'cin', 'status', 'phone', 'care_manager_id', 'county', 'spoken_language'],
  related: [
    { object: 'episode', field: 'member_id', label: 'Program episodes' }, { object: 'referral', field: 'member_id' }, { object: 'coverage', field: 'member_id', label: 'Coverage' },
    { object: 'authorization', field: 'member_id' }, { object: 'outreach_attempt', field: 'member_id', label: 'Outreach' }, { object: 'note', field: 'member_id' },
    { object: 'task', field: 'member_id' }, { object: 'member_contact', field: 'member_id', label: 'Family and helpers' }, { object: 'document', field: 'member_id', label: 'Documents' },
  ],
  defaultSort: { field: 'last_name', dir: 'asc' },
  hooks: {
    beforeSave: (_ctx, next) => {
      if (typeof next.date_of_birth === 'string' && next.date_of_birth > now().toISOString().slice(0, 10)) throw badRequest('Date of birth cannot be in the future.');
      if (typeof next.date_of_death === 'string' && typeof next.date_of_birth === 'string' && next.date_of_death < next.date_of_birth) throw badRequest('Date of death cannot be before the date of birth.');
    },
  },
});

defineObject({
  key: 'member_contact', label: 'Family or helper', plural: 'Family and helpers', group: 'care', icon: 'usergroup-add', hidden: true, phi: true,
  description: 'Emergency contacts, guardians and authorized representatives, with the scope of each one’s authority.',
  nameTemplate: '{first_name} {last_name}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), text('first_name', 'First name', { required: true }), text('last_name', 'Last name', { required: true }),
    pick('relationship', 'Relationship', 'relationship'), phone('phone', 'Phone'), email('email', 'Email'), pick('language', 'Language', 'language'),
    bool('is_emergency', 'Emergency contact'), bool('is_guardian', 'Legal guardian or conservator'), bool('lives_with', 'Lives with the member'),
    bool('may_discuss', 'We may discuss care with them', { help: 'Needs a signed permission on file.' }), bool('may_schedule', 'May make appointments'), bool('may_receive_messages', 'May receive messages for the member'), bool('may_sign', 'May sign for the member'),
    text('authority_basis', 'Legal basis', { help: 'For example: parent of a minor, court-appointed conservator, signed authorization.' }), date('authority_verified_on', 'Authority checked on'), user('authority_verified_by', 'Checked by'),
    date('valid_from', 'Valid from'), date('valid_until', 'Valid until'), date('revoked_on', 'Revoked on'), area('notes', 'Notes'),
  ],
  sections: [
    { key: 'main', label: 'Person', columns: 2, fields: ['member_id', 'first_name', 'last_name', 'relationship', 'phone', 'email', 'language', 'is_emergency', 'lives_with'] },
    { key: 'authority', label: 'What they may do', columns: 2, fields: ['is_guardian', 'may_discuss', 'may_schedule', 'may_receive_messages', 'may_sign', 'authority_basis', 'authority_verified_on', 'authority_verified_by', 'valid_from', 'valid_until', 'revoked_on', 'notes'] },
  ],
  listColumns: ['first_name', 'last_name', 'relationship', 'phone', 'is_emergency', 'is_guardian', 'may_discuss', 'valid_until'],
});

defineObject({
  key: 'coverage', label: 'Coverage', plural: 'Coverage', group: 'care', icon: 'insurance', hidden: true, phi: true,
  description: 'A member’s insurance with a payer for a period. Eligibility checks update it.',
  nameTemplate: '{member_number_text} {plan_name}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), ref('payer_id', 'Payer', 'payer', { required: true }),
    text('plan_name', 'Plan or product name'), text('member_number_text', 'Member ID with this payer', { searchable: true }), text('group_number', 'Group number'),
    num('rank', 'Order billed', { default: 1, min: 1, max: 5, help: '1 is primary, 2 is secondary.' }),
    date('effective_date', 'Starts', { help: 'Leave blank if not known: the next eligibility answer fills it in.' }), date('end_date', 'Ends'),
    text('aid_code', 'Medi-Cal aid code'), pick('county', 'County of responsibility', 'county_ca'), money('share_of_cost', 'Share of cost'),
    bool('other_health_coverage', 'Has other health coverage'), bool('medicare_dual', 'Also has Medicare'),
    text('subscriber_name', 'Subscriber (if not the member)', { help: 'First name then last name, as on the insurance card.' }), pick('subscriber_relationship', 'Relationship to subscriber', 'relationship'), date('subscriber_date_of_birth', 'Subscriber date of birth'),
    date('last_verified_on', 'Last verified', { readOnly: true }), text('last_verified_result', 'Last result', { readOnly: true }), ref('last_check_id', 'Last eligibility check', 'eligibility_check', { readOnly: true }),
    pick('status', 'Status', 'active_status', { default: 'active' }), area('notes', 'Notes'),
  ],
  sections: [
    { key: 'main', label: 'Coverage', columns: 2, fields: ['member_id', 'payer_id', 'plan_name', 'member_number_text', 'group_number', 'rank', 'effective_date', 'end_date', 'status'] },
    { key: 'medi_cal', label: 'Medi-Cal details', columns: 2, fields: ['aid_code', 'county', 'share_of_cost', 'other_health_coverage', 'medicare_dual'] },
    { key: 'subscriber', label: 'Subscriber', columns: 2, collapsed: true, fields: ['subscriber_name', 'subscriber_relationship', 'subscriber_date_of_birth'] },
    { key: 'verify', label: 'Verification', columns: 2, fields: ['last_verified_on', 'last_verified_result', 'last_check_id', 'notes'] },
  ],
  related: [{ object: 'eligibility_check', field: 'coverage_id', label: 'Eligibility checks' }, { object: 'service_line', field: 'coverage_id', label: 'Charges' }, { object: 'claim', field: 'coverage_id' }],
  listColumns: ['member_id', 'payer_id', 'member_number_text', 'rank', 'effective_date', 'end_date', 'last_verified_on', 'last_verified_result', 'status'],
  hooks: {
    beforeSave: async (ctx, next, existing) => {
      await fillCoverage(ctx, next, existing);
      const start = (next.effective_date ?? existing?.effective_date) as string | undefined;
      const end = (next.end_date === undefined ? existing?.end_date : next.end_date) as string | null | undefined;
      if (start && end && end < start) throw badRequest('Coverage cannot end before it starts.');
    },
  },
});

defineObject({
  key: 'eligibility_check', label: 'Eligibility check', plural: 'Eligibility checks', group: 'billing', icon: 'file-search', numberPrefix: 'ELG', phi: true, route: '/eligibility',
  description: 'Each time coverage was checked with a payer: what was asked (270), what came back (271) and who ran it.',
  nameField: 'number',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), ref('payer_id', 'Payer', 'payer', { required: true }), ref('coverage_id', 'Coverage', 'coverage'),
    date('service_date', 'Date of service checked', { required: true }), text('service_type', 'Service type code', { default: '30' }),
    text('status', 'Result', { readOnly: true }), text('method', 'How it was checked', { readOnly: true }),
    bool('active', 'Coverage active', { readOnly: true }), text('plan_name', 'Plan', { readOnly: true }), date('coverage_start', 'Coverage start', { readOnly: true }), date('coverage_end', 'Coverage end', { readOnly: true }),
    text('aid_code', 'Aid code', { readOnly: true }), text('county_code', 'County', { readOnly: true }), money('share_of_cost', 'Share of cost', { readOnly: true }),
    text('pcp', 'Primary care provider', { readOnly: true }), text('other_coverage', 'Other coverage', { readOnly: true }),
    text('trace_number', 'Trace number', { readOnly: true }), text('reject_reason', 'Reason not answered', { readOnly: true }),
    area('request_x12', 'Request sent (270)', { readOnly: true }), area('response_x12', 'Response received (271)', { readOnly: true }),
    { key: 'benefits', label: 'Benefit details', type: 'json', readOnly: true },
    user('run_by', 'Run by', { readOnly: true }), datetime('run_at', 'Run at', { readOnly: true }), text('evidence_note', 'Evidence note'),
    text('evidence_reference', 'Evidence file or screenshot', { help: 'Where the saved portal page or screenshot is kept.' }), text('headline', 'Summary', { readOnly: true }), text('managed_care_plan', 'Managed care plan', { readOnly: true }),
    bool('medicare', 'Has Medicare', { readOnly: true }), bool('has_changes', 'Changed since last check', { readOnly: true }), text('change_summary', 'What changed', { readOnly: true }),
    { key: 'changes', label: 'Changes', type: 'json', readOnly: true }, { key: 'parsed', label: 'Full answer', type: 'json', readOnly: true }, { key: 'summary', label: 'Answer summary', type: 'json', readOnly: true },
    ref('previous_check_id', 'Compared with', 'eligibility_check', { readOnly: true }), ref('batch_id', 'Batch', 'eligibility_batch', { readOnly: true }), ref('task_id', 'Follow-up task', 'task', { readOnly: true }),
    text('idempotency_key', 'Request key', { readOnly: true }), num('attempts', 'Tries', { readOnly: true }), num('duration_ms', 'Time taken (ms)', { readOnly: true }), text('subscriber_id_sent', 'Member ID sent', { readOnly: true }),
    text('transport_reference', 'Connection reference', { readOnly: true }), text('reject_code', 'Reason code', { readOnly: true }), text('reject_fix', 'What to do', { readOnly: true }), text('run_reason', 'Why it ran', { readOnly: true }),
  ],
  sections: [
    { key: 'main', label: 'Check', columns: 2, fields: ['number', 'member_id', 'payer_id', 'coverage_id', 'service_date', 'service_type', 'method', 'run_by', 'run_at'] },
    { key: 'result', label: 'Result', columns: 2, fields: ['status', 'headline', 'active', 'plan_name', 'managed_care_plan', 'coverage_start', 'coverage_end', 'aid_code', 'county_code', 'share_of_cost', 'pcp', 'other_coverage', 'medicare', 'has_changes', 'change_summary', 'previous_check_id', 'task_id', 'trace_number', 'reject_reason', 'reject_fix', 'evidence_note', 'evidence_reference'] },
    { key: 'raw', label: 'Messages exchanged', columns: 1, collapsed: true, fields: ['request_x12', 'response_x12'] },
  ],
  listColumns: ['number', 'member_id', 'payer_id', 'service_date', 'status', 'active', 'plan_name', 'run_by', 'run_at'],
});

defineObject({
  key: 'referral', label: 'Incoming referral', plural: 'Incoming referrals', group: 'care', icon: 'inbox', numberPrefix: 'REF', phi: true, stageField: 'status', dateField: 'received_at',
  description: 'Inbound referrals as received, tracked from receipt to loop closure.',
  nameTemplate: '{number} {person_last_name} {person_first_name}',
  fields: [
    pick('direction', 'Direction', 'referral_direction', { default: 'in', required: true }), pick('status', 'Status', 'referral_status', { default: 'new', required: true }),
    pick('urgency', 'Type', 'referral_urgency', { default: 'routine' }), ref('program_id', 'Program', 'program', { required: true }), ref('payer_id', 'Payer', 'payer'),
    datetime('received_at', 'Received', { required: true, default: '$now' }), date('referral_date', 'Date on the referral'),
    pick('origin', 'Came from', 'referral_origin'), ref('source_organization_id', 'Referring organization', 'organization'), ref('source_contact_id', 'Referring person', 'contact'),
    text('referrer_name', 'Referrer name'), phone('referrer_phone', 'Referrer phone'), email('referrer_email', 'Referrer email'), text('referrer_relationship', 'Referrer’s relationship to the member'),
    ref('member_id', 'Member', 'member'), text('person_first_name', 'First name', { searchable: true }), text('person_last_name', 'Last name', { searchable: true }),
    date('person_dob', 'Date of birth'), text('person_cin', 'Medi-Cal ID (CIN)', { format: 'cin', searchable: true }), phone('person_phone', 'Phone'), text('person_address', 'Address'), pick('person_language', 'Language', 'language'),
    multi('populations', 'ECM populations of focus', 'ecm_population'), area('reason', 'Reason for referral'), area('needs', 'Needs identified'), area('other_programs', 'Other programs and care management', { help: 'Other care management, Health Homes, CCS, waiver programs or plan case management the member already has. Some cannot run alongside ECM.' }),
    pick('member_aware', 'Member knows about the referral', 'yes_no_unsure'), pick('guardian_consent', 'Guardian agreed (under 18)', 'yes_no_unsure'),
    user('backup_owner_id', 'Backup owner'), date('acknowledge_by', 'Acknowledge by', { readOnly: true }), datetime('acknowledged_at', 'Acknowledged'), datetime('opened_at', 'First opened', { readOnly: true }), datetime('identity_confirmed_at', 'Identity confirmed', { readOnly: true }), text('identity_confirmed_how', 'How identity was confirmed', { readOnly: true }), datetime('escalated_at', 'Sent to the backup and supervisors', { readOnly: true }),
    date('decision_due', 'Decision due'), datetime('decided_at', 'Decided', { readOnly: true }), text('decline_reason', 'Reason declined', { visibleWhen: { field: 'status', in: ['declined'] } }),
    ref('episode_id', 'Episode opened', 'episode', { readOnly: true }), ref('duplicate_of_id', 'Duplicate of', 'referral', { visibleWhen: { field: 'status', in: ['duplicate'] } }),
    pick('loop_status', 'Closed-loop status', 'engagement_status'), date('loop_status_date', 'Closed-loop status date'), pick('loop_closure_reason', 'Reason the loop closed', 'referral_loop_closure', { help: 'Reported in the plan’s return file when the loop is closed. “Authorization Denied” is the plan’s own reason and is never reported by a provider.' }), text('plan_reference', 'Plan reference number'),
    area('notes', 'Notes'),
  ],
  sections: [
    { key: 'main', label: 'Referral', columns: 3, fields: ['number', 'status', 'urgency', 'direction', 'program_id', 'payer_id', 'received_at', 'referral_date', 'owner_id', 'backup_owner_id'] },
    { key: 'person', label: 'Person referred', columns: 3, fields: ['member_id', 'person_first_name', 'person_last_name', 'person_dob', 'person_cin', 'person_phone', 'person_address', 'person_language', 'member_aware', 'guardian_consent'] },
    { key: 'source', label: 'Who referred', columns: 3, fields: ['origin', 'source_organization_id', 'source_contact_id', 'referrer_name', 'referrer_phone', 'referrer_email', 'referrer_relationship'] },
    { key: 'why', label: 'Why', columns: 1, fields: ['populations', 'reason', 'needs', 'other_programs'] },
    { key: 'clock', label: 'Deadlines and decision', columns: 3, fields: ['acknowledge_by', 'acknowledged_at', 'decision_due', 'decided_at', 'decline_reason', 'duplicate_of_id', 'episode_id'] },
    { key: 'loop', label: 'Closing the loop', columns: 3, fields: ['loop_status', 'loop_status_date', 'loop_closure_reason', 'plan_reference', 'notes'] },
  ],
  listColumns: ['number', 'person_last_name', 'person_first_name', 'program_id', 'status', 'urgency', 'received_at', 'origin', 'source_organization_id', 'owner_id', 'decision_due'],
  hooks: {
    // Every referral has an owner, a backup and its clocks from the moment it arrives (flow step a_inbox), and is
    // accepted only with the intake checks done (phase 2). See modules/intake/inbox.ts for the inbox actions.
    beforeSave: async (ctx, next, existing) => {
      const at = now();
      if (!existing) {
        if (!next.received_at || new Date(String(next.received_at)).getTime() > at.getTime()) next.received_at = at.toISOString();
        if (!next.owner_id || !next.backup_owner_id) {
          const people = await ctx.query<{ user_id: string; open: number }>(
            `select m.user_id, (select count(*)::int from o_referral r where r.agency_id = $1 and r.owner_id = m.user_id and r.deleted_at is null and r.status in ('new','in_review','waiting')) as open
               from membership m join role ro on ro.id = m.role_id where m.agency_id = $1 and m.status = 'active' and ro.key = 'intake_coordinator' order by 2, m.created_at`, [ctx.agencyId]);
          const supervisors = await ctx.query<{ user_id: string }>(`select m.user_id from membership m join role ro on ro.id = m.role_id where m.agency_id = $1 and m.status = 'active' and ro.key = 'supervisor' order by m.created_at`, [ctx.agencyId]);
          // The intake coordinator with the fewest open referrals owns it; the next one (or a supervisor) is the backup.
          if (!next.owner_id && people[0]) next.owner_id = people[0].user_id;
          if (!next.backup_owner_id) next.backup_owner_id = people.find((p) => p.user_id !== next.owner_id)?.user_id ?? supervisors.find((p) => p.user_id !== next.owner_id)?.user_id ?? null;
        }
        if (!next.acknowledge_by && next.payer_id) {
          const [payer] = await ctx.query<{ days: number | null }>(`select ack_window_days as days from o_payer where id = $1`, [next.payer_id]);
          if (payer?.days) next.acknowledge_by = new Date(at.getTime() + payer.days * 86_400_000).toISOString().slice(0, 10);
        }
      }
      const status = next.status ?? existing?.status;
      if (status === 'converted' && existing?.status !== 'converted') {
        const merged = { ...(existing ?? {}), ...next } as RecordRow;
        const missing = missingElements(merged);
        if (missing.length) throw badRequest(`The referral cannot be accepted yet. Record: ${missing.map((m) => m.label.toLowerCase()).join(', ')}.`);
        if (!merged.member_id) throw badRequest('The referral cannot be accepted until it is linked to a member. Use “Accept and open the case” on the referral, which creates or finds the member.');
      }
      if (status === 'declined' && !(next.decline_reason ?? existing?.decline_reason)) throw badRequest('Say why the referral is declined.');
      const received = new Date(String(next.received_at ?? existing?.received_at ?? at.toISOString()));
      if (next.decided_at && new Date(String(next.decided_at)).getTime() < received.getTime()) next.decided_at = received.toISOString();
    },
  },
  related: [{ object: 'task', field: 'referral_id' }, { object: 'outreach_attempt', field: 'referral_id', label: 'Outreach' }],
  defaultSort: { field: 'received_at', dir: 'desc' },
});

defineObject({
  key: 'episode', label: 'Episode', plural: 'Episodes', group: 'care', icon: 'solution', numberPrefix: 'EP', phi: true, stageField: 'stage', dateField: 'enrolled_on',
  description: 'One member in one program, from referral to closure. A later need opens a new linked episode.',
  nameTemplate: '{number}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), ref('program_id', 'Program', 'program', { required: true }), ref('payer_id', 'Payer', 'payer'), ref('site_id', 'Site', 'site'),
    ref('referral_id', 'Referral', 'referral'), ref('prior_episode_id', 'Earlier episode', 'episode'),
    pick('stage', 'Stage', 'episode_stage', { required: true, default: 'referral', ownControl: true }), pick('engagement_status', 'Engagement status', 'engagement_status'), date('engagement_status_date', 'Engagement status date'),
    multi('populations', 'ECM populations of focus', 'ecm_population'), pick('acuity', 'Acuity', 'priority'),
    user('care_manager_id', 'Lead care manager', { roles: ['care_manager', 'clinician', 'trainee', 'supervisor'] }), user('backup_care_manager_id', 'Backup care manager', { roles: ['care_manager', 'clinician', 'trainee', 'supervisor'] }), user('supervisor_id', 'Supervisor'),
    date('assigned_on', 'Assigned on'), date('outreach_started_on', 'Outreach started'), date('eligibility_verified_on', 'Eligibility verified on', { readOnly: true }), bool('hard_to_reach', 'Hard to reach', { help: 'Remote location, literacy barrier or other reason the plan’s higher attempt count applies. Homelessness, serious mental illness or substance use, and needing an interpreter count automatically.' }), num('outreach_in_person', 'In-person attempts', { readOnly: true }), num('outreach_attempts_required', 'Attempts required', { readOnly: true }), bool('outreach_minimum_met', 'Outreach minimum met', { readOnly: true }), date('enrolled_on', 'Enrolled on'), date('benefit_start', 'Benefit start'), date('benefit_end', 'Benefit end'),
    date('assessment_due', 'Assessment due'), date('assessment_done', 'Assessment completed'), date('care_plan_due', 'Care plan due'), date('care_plan_done', 'Care plan completed'), date('next_reassessment_due', 'Next reassessment due'),
    date('last_contact_on', 'Last contact', { readOnly: true }), date('next_contact_due', 'Next contact due'), num('outreach_attempts', 'Outreach attempts', { readOnly: true, default: 0 }),
    date('closing_started_on', 'Closing started'), date('closed_on', 'Closed on'), pick('closure_reason', 'Reason services ended', 'closure_reason'), area('closure_notes', 'Closure notes'), user('closure_approved_by', 'Closure approved by'),
    // Kept in step with the closing page, so the case, the workflow and the clocks can read them.
    date('planned_end_date', 'Services are to end on', { readOnly: true }), text('closure_discussion', 'Discussion with the member about ending', { readOnly: true }), date('closure_discussed_on', 'Discussed on', { readOnly: true }), date('closure_plan_response_on', 'Plan responded on', { readOnly: true }),
    area('summary', 'Summary'),
    // Intake screening and the AB 133 answers, recorded by the workflow's steps (or here).
    date('exclusion_screened_on', 'Program and exclusion screening done'), bool('duplicative_program', 'Gets duplicative care management elsewhere'), text('duplicative_program_name', 'Which program'),
    text('consent_status', 'ASCMI consent', { readOnly: true, help: 'Signed or declined, as recorded on the member’s consents.' }), date('consent_recorded_on', 'ASCMI consent recorded on', { readOnly: true }),
    bool('ab133_managed_care', 'AB 133: enrolled in a Medi-Cal managed care plan'), bool('ab133_bh_services', 'AB 133: receiving Medi-Cal behavioral health services'), bool('ab133_ji_prerelease', 'AB 133: qualifies for pre-release Medi-Cal benefits'),
  ],
  sections: [
    { key: 'main', label: 'Episode', columns: 3, fields: ['number', 'member_id', 'program_id', 'payer_id', 'site_id', 'stage', 'engagement_status', 'engagement_status_date', 'acuity', 'populations'] },
    { key: 'team', label: 'Team', columns: 3, fields: ['care_manager_id', 'backup_care_manager_id', 'supervisor_id', 'assigned_on'] },
    { key: 'dates', label: 'Key dates', columns: 3, fields: ['eligibility_verified_on', 'outreach_attempts_required', 'outreach_in_person', 'outreach_minimum_met', 'hard_to_reach', 'outreach_started_on', 'enrolled_on', 'benefit_start', 'benefit_end', 'assessment_due', 'assessment_done', 'care_plan_due', 'care_plan_done', 'next_reassessment_due', 'last_contact_on', 'next_contact_due', 'outreach_attempts'] },
    { key: 'screening', label: 'Intake screening', columns: 3, fields: ['exclusion_screened_on', 'duplicative_program', 'duplicative_program_name', 'ab133_managed_care', 'ab133_bh_services', 'ab133_ji_prerelease'] },
    { key: 'closure', label: 'Closure', columns: 3, fields: ['closing_started_on', 'planned_end_date', 'closed_on', 'closure_reason', 'closure_discussion', 'closure_discussed_on', 'closure_plan_response_on', 'closure_approved_by', 'closure_notes'] },
    { key: 'links', label: 'Links', columns: 3, fields: ['referral_id', 'prior_episode_id', 'summary'] },
  ],
  listColumns: ['number', 'member_id', 'program_id', 'stage', 'engagement_status', 'care_manager_id', 'enrolled_on', 'next_contact_due', 'assessment_due', 'care_plan_due'],
  related: [
    { object: 'outreach_attempt', field: 'episode_id', label: 'Outreach' }, { object: 'authorization', field: 'episode_id' }, { object: 'note', field: 'episode_id' }, { object: 'task', field: 'episode_id' },
    { object: 'care_plan', field: 'episode_id' }, { object: 'form_response', field: 'episode_id', label: 'Assessments and forms' }, { object: 'plan_form', field: 'episode_id', label: 'Plan forms' }, { object: 'consent', field: 'episode_id' },
    { object: 'referral', field: 'episode_id', label: 'Incoming referrals' }, { object: 'referral_out', field: 'episode_id', label: 'Outgoing referrals' }, { object: 'transition_event', field: 'episode_id', label: 'Transitions of care' }, { object: 'service_line', field: 'episode_id', label: 'Charges' },
  ],
  hooks: {
    beforeSave: async (ctx, next, existing) => {
      if (!existing || next.member_id !== undefined) await fillEpisode(ctx, next, existing);
      const stage = (next.stage ?? existing?.stage) as string;
      const reason = next.closure_reason === undefined ? existing?.closure_reason : next.closure_reason;
      if (stage === 'closed' && !reason) throw badRequest('Choose the reason services ended before closing the episode.');
      if (stage === 'closed' && !(next.closed_on ?? existing?.closed_on)) next.closed_on = now().toISOString().slice(0, 10);
      if (existing?.stage === 'closed' && next.stage && next.stage !== 'closed') throw badRequest('A closed episode stays closed. Open a new episode linked to this one.');
      // The stage follows the work. A person cannot push a case backwards, and a case is closed from its closing
      // screen, where the reasons, the talk with the member and the handoff are recorded (docs/ehr-flow.md phase 14).
      if (existing && !ctx.system && next.stage && next.stage !== existing.stage) {
        const ORDER = ['referral', 'outreach', 'enrolled', 'closing', 'closed'];
        if (next.stage === 'closing' || next.stage === 'closed') throw badRequest('A case is closed from “Close this case” on the case, where the reasons, the talk with the member and the handoff are recorded.');
        if (ORDER.indexOf(String(next.stage)) < ORDER.indexOf(String(existing.stage))) throw badRequest(existing.stage === 'closing' ? 'To keep this case open, stop the closing on its closing screen.' : 'A case does not move back a stage. If it was moved by mistake, ask a supervisor to correct the record that moved it.');
      }
      // Enrolled is earned, not clicked (docs/ehr-flow.md phase 4): agreement, the consent choice, active coverage and
      // the authorization must be on file, whichever screen or process asks for the change.
      // A case brought over already enrolled (an import or migration, saved by the system) is created as it is.
      // A case that was enrolled and whose closing is stopped goes back to Enrolled as it was; it earned that already.
      const backFromClosing = existing?.stage === 'closing' && Boolean(existing?.enrolled_on);
      if (stage === 'enrolled' && existing?.stage !== 'enrolled' && !backFromClosing && !(ctx.system && !existing)) {
        const [agency] = await ctx.query<{ today: string }>(`select to_char((now() at time zone coalesce(timezone, 'America/Los_Angeles'))::date, 'YYYY-MM-DD') as today from agency where id = $1`, [ctx.agencyId]);
        const on = String(next.enrolled_on ?? existing?.enrolled_on ?? agency?.today ?? now().toISOString().slice(0, 10)).slice(0, 10);
        const gaps = await enrollmentGaps(ctx.query, ctx.agencyId, { ...(existing ?? {}), ...next }, on);
        if (gaps.length) throw badRequest(`The episode cannot be Enrolled yet: ${gaps.join('; ')}.`);
      }
    },
  },
});

defineObject({
  key: 'outreach_attempt', label: 'Outreach attempt', plural: 'Outreach attempts', group: 'care', icon: 'phone', phi: true, hidden: true, dateField: 'attempted_at',
  description: 'All outreach attempts, successful or unsuccessful. Corrections are appended, never overwritten.',
  nameTemplate: '{method} {outcome}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), ref('episode_id', 'Episode', 'episode'), ref('referral_id', 'Referral', 'referral'),
    datetime('attempted_at', 'When', { required: true, default: '$now' }), pick('method', 'Method', 'outreach_method', { required: true }), pick('outcome', 'Outcome', 'outreach_outcome', { required: true }),
    pick('place_of_service', 'Place', 'place_of_service'), num('duration_minutes', 'Minutes', { min: 0, max: 600 }), user('staff_id', 'Staff member', { default: '$me' }),
    text('contact_used', 'Number or address used'), bool('billable', 'Counts toward billing', { default: true, help: 'Every individual attempt counts, reached or not (DHCS). A mass mailing, bulk text or group email never counts.' }), pick('not_billable_reason', 'Why it does not count', 'non_billable_reason', { help: 'Set by itself for a mass communication. Needed when an individual attempt is marked as not counting.' }), area('comment', 'What happened'), date('next_attempt_on', 'Try again on'),
    ref('corrects_id', 'Corrects attempt', 'outreach_attempt'), text('source', 'Logged from', { readOnly: true }), text('message_id', 'Message', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'Attempt', columns: 2, fields: ['member_id', 'episode_id', 'referral_id', 'attempted_at', 'method', 'outcome', 'place_of_service', 'duration_minutes', 'staff_id', 'contact_used', 'billable', 'not_billable_reason', 'next_attempt_on', 'comment', 'corrects_id'] }],
  listColumns: ['attempted_at', 'member_id', 'method', 'outcome', 'duration_minutes', 'staff_id', 'next_attempt_on'],
  defaultSort: { field: 'attempted_at', dir: 'desc' },
  hooks: {
    beforeSave: (ctx, next, existing) => {
      // Meeting in person can be at the office, a home, a shelter or the street: a person says where, because the charge needs the place and it is never guessed.
      if (!existing && !ctx.system && next.method === 'in_person' && !next.place_of_service) throw badRequest('Choose the place where you met the member. The charge for an in-person contact needs it.');
      // DHCS: a mass mailing, distribution email or bulk text is not an outreach attempt and never counts (BILL-045).
      if (next.method === 'mass') { next.billable = false; next.not_billable_reason = 'mass_communication_not_outreach'; }
      else if (next.billable === true) next.not_billable_reason = null;
      else if (next.billable === false && !next.not_billable_reason) throw badRequest('Say why this attempt does not count toward billing. Every individual attempt counts unless there is a reason.');
      if (next.method === 'in_person' && ['02', '10'].includes(String(next.place_of_service ?? ''))) throw badRequest('The attempt was in person, but the place of service is telehealth (02 or 10). Change one of them.');
    },
    afterSave: async (ctx, saved, existing) => {
      if (existing) return;
      if (saved.episode_id && saved.method !== 'mass') {
        await ctx.query(`update o_episode set outreach_attempts = coalesce(outreach_attempts, 0) + 1, last_contact_on = case when $2 then $3::date else last_contact_on end, outreach_started_on = coalesce(outreach_started_on, $3::date) where id = $1`, [
          saved.episode_id, ['reached', 'reached_helper', 'booked'].includes(String(saved.outcome)), String(saved.attempted_at instanceof Date ? saved.attempted_at.toISOString() : saved.attempted_at).slice(0, 10),
        ]);
      }
    },
  },
});

defineObject({
  key: 'authorization', label: 'Authorization', plural: 'Authorizations', group: 'care', icon: 'audit', numberPrefix: 'AUTH', phi: true, stageField: 'status', dateField: 'end_date',
  description: 'The payer’s approval to deliver a service for a period, with the units allowed and used.',
  nameTemplate: '{number} {plan_reference}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), ref('episode_id', 'Episode', 'episode'), ref('payer_id', 'Payer', 'payer', { required: true }), ref('program_id', 'Program', 'program'),
    pick('type', 'Type', 'auth_type', { default: 'initial' }), pick('status', 'Status', 'auth_status', { default: 'draft', required: true }),
    text('plan_reference', 'Payer reference number', { searchable: true }), text('service_code', 'Procedure code', { format: 'hcpcs' }), text('modifiers', 'Modifiers'), text('diagnosis_code', 'Diagnosis code', { format: 'icd10' }),
    date('requested_on', 'Requested on'), date('decision_on', 'Decision date'), date('start_date', 'Valid from'), date('end_date', 'Valid until'),
    num('units_requested', 'Units asked for', { min: 0 }), num('units_authorized', 'Units approved', { min: 0 }), num('units_used_prior', 'Units used before go-live', { min: 0, help: 'Units already used under this authorization before it was tracked here, for example in the previous EHR. Added to units used.' }), num('units_used', 'Units used', { readOnly: true, default: 0, help: 'Units used before go-live plus units on counted charges.' }), text('unit_type', 'Unit'),
    date('renewal_due', 'Start renewal by'), text('submitted_via', 'Sent through'), text('denial_reason', 'Reason denied', { visibleWhen: { field: 'status', in: ['denied', 'partial'] } }),
    bool('expedited', 'Urgent request', { help: 'The plan decides an urgent request in 72 hours instead of 5 business days.' }), date('decision_due', 'Decision due', { readOnly: true }), text('request_reference', 'Confirmation from sending'),
    area('info_requested', 'What the plan asked for', { help: 'When the plan asks for more before it decides (CenCal Form F).' }), date('info_requested_on', 'Plan asked on'), date('info_due', 'Reply due'), date('info_replied_on', 'Replied on'), text('info_reply_reference', 'Confirmation of the reply'),
    datetime('decision_overdue_flagged_at', 'Late decision flagged', { readOnly: true }),
    num('expiry_alert_days', 'Last expiry alert sent at (days before the end)', { readOnly: true }),
    text('continue_decision', 'Does the member still need the service', { readOnly: true }), user('continue_decided_by', 'Decided by', { readOnly: true }), date('continue_decided_on', 'Decided on', { readOnly: true }), area('continue_note', 'Why', { readOnly: true }),
    text('packet_review_status', 'Packet review', { readOnly: true }), user('packet_review_requested_by', 'Packet sent for review by', { readOnly: true }), user('packet_reviewed_by', 'Packet reviewed by', { readOnly: true }), datetime('packet_reviewed_at', 'Packet reviewed', { readOnly: true }), area('packet_review_comment', 'Reviewer’s comment', { readOnly: true }),
    area('notes', 'Notes'),
  ],
  sections: [
    { key: 'main', label: 'Authorization', columns: 3, fields: ['number', 'member_id', 'episode_id', 'payer_id', 'program_id', 'type', 'status', 'plan_reference'] },
    { key: 'service', label: 'Service', columns: 3, fields: ['service_code', 'modifiers', 'diagnosis_code', 'units_authorized', 'units_used_prior', 'units_used', 'unit_type'] },
    { key: 'dates', label: 'Dates', columns: 3, fields: ['requested_on', 'expedited', 'decision_due', 'decision_on', 'start_date', 'end_date', 'renewal_due', 'submitted_via', 'request_reference', 'denial_reason', 'notes'] },
    { key: 'info', label: 'More information asked for', columns: 3, collapsed: true, fields: ['info_requested', 'info_requested_on', 'info_due', 'info_replied_on', 'info_reply_reference'] },
  ],
  related: [{ object: 'calendar_event', field: 'authorization_id', label: 'Appointments' }, { object: 'note', field: 'authorization_id' }, { object: 'plan_form', field: 'authorization_id', label: 'Plan forms' }, { object: 'service_line', field: 'authorization_id', label: 'Charges' }],
  listColumns: ['number', 'member_id', 'payer_id', 'type', 'status', 'plan_reference', 'start_date', 'end_date', 'units_authorized', 'units_used', 'renewal_due'],
  hooks: {
    beforeSave: async (ctx, next, existing) => {
      // A decision is dated the day it is recorded unless the plan's date is given: the assessment and care plan clocks run from it.
      if (['approved', 'partial', 'denied'].includes(String(next.status ?? '')) && !(next.decision_on ?? existing?.decision_on)) next.decision_on = now().toISOString().slice(0, 10);
      await fillAuthorization(ctx, next, existing);
      const start = (next.start_date ?? existing?.start_date) as string | undefined;
      const end = (next.end_date ?? existing?.end_date) as string | undefined;
      if (start && end && end < start) throw badRequest('The authorization cannot end before it starts.');
      // Units used is prior use plus counted charges; keep it in step when the prior figure is entered or changed.
      if (next.units_used_prior !== undefined) {
        const prior = Number(next.units_used_prior ?? 0);
        const before = Number(existing?.units_used_prior ?? 0);
        next.units_used = Math.round((Number(existing?.units_used ?? 0) - before + prior) * 100) / 100;
      }
    },
  },
});

/** Sets when a note was entered, whether that makes it a late entry, and when it should be signed (agency settings). */
async function stampNoteTiming(ctx: HookContext, next: Record<string, unknown>, existing: RecordRow | null) {
  const touchesTiming = !existing || ['service_date', 'start_time', 'end_time'].some((k) => next[k] !== undefined);
  if (!touchesTiming) return;
  const serviceDate = toDay(next.service_date ?? existing?.service_date);
  if (!serviceDate) return;
  const rows = await ctx.query<{ timezone: string; settings: Record<string, unknown> }>(`select timezone, settings from agency where id = $1`, [ctx.agencyId]);
  const timezone = rows[0]?.timezone ?? 'America/Los_Angeles';
  const settings = resolveClinicalSettings(rows[0]?.settings);
  const timing = { service_date: serviceDate, start_time: (next.start_time ?? existing?.start_time ?? null) as string | null, end_time: (next.end_time ?? existing?.end_time ?? null) as string | null };
  const enteredAt = existing?.entered_at ? new Date(existing.entered_at as string) : existing ? new Date(existing.created_at) : now();
  if (!existing) {
    next.entered_at = enteredAt.toISOString();
    const who = await ctx.query<{ key: string; classification: string | null }>(`select r.key, m.preferences->>'staff_classification' as classification from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.user_id = $2`, [ctx.agencyId, ctx.userId]);
    if (who[0]) { next.author_role = who[0].key; next.author_classification = who[0].classification; }
  }
  const late = lateEntry(timing, enteredAt, timezone, settings.noteLateEntryHours);
  next.late_entry = late.late;
  next.entered_late_at = late.late ? enteredAt.toISOString() : null;
  next.sign_due_at = signDueAt(timing, timezone, settings.noteSignDueHours).toISOString();
}

defineObject({
  key: 'note', label: 'Note', plural: 'Notes', group: 'clinical', icon: 'file-text', numberPrefix: 'N', phi: true, stageField: 'status', dateField: 'service_date', route: '/notes',
  description: 'The record of a contact or service. Signed notes are locked; changes are added as amendments.',
  nameTemplate: '{number} {type}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), ref('episode_id', 'Episode', 'episode'), ref('program_id', 'Program', 'program'),
    pick('type', 'Note type', 'note_type', { required: true }), pick('status', 'Status', 'note_status', { default: 'draft', readOnly: true }),
    date('service_date', 'Date of service', { required: true, default: '$today' }), time('start_time', 'Start'), time('end_time', 'End'), num('duration_minutes', 'Minutes', { min: 0, max: 1440 }),
    pick('contact_method', 'How', 'outreach_method'), pick('place_of_service', 'Place of service', 'place_of_service'), ref('site_id', 'Site', 'site'),
    bool('member_present', 'The member took part', { default: true, help: 'Turn off for a contact only with other people, such as a discharge planner or family. It then does not count as reaching the member.' }), text('participants', 'Who took part'), multi('core_services', 'ECM core services', 'ecm_core_service'),
    area('narrative', 'What happened'), area('member_response', 'Member’s response'), area('plan', 'Next steps'),
    bool('billable', 'Billable', { default: true }), text('service_code', 'Procedure code', { format: 'hcpcs' }), text('modifiers', 'Modifiers'), num('units', 'Units', { min: 0 }), text('diagnosis_code', 'Diagnosis code', { format: 'icd10' }),
    ref('authorization_id', 'Authorization', 'authorization'), bool('sensitive', 'Restricted note', { help: 'Only people with access to sensitive records can open it.' }),
    user('author_id', 'Author', { default: '$me', readOnly: true }), datetime('signed_at', 'Signed', { readOnly: true }), user('signed_by', 'Signed by', { readOnly: true }), text('signature_credentials', 'Credentials at signing', { readOnly: true }),
    user('cosigner_id', 'Co-signer'), datetime('cosigned_at', 'Co-signed', { readOnly: true }), datetime('entered_late_at', 'Entered late', { readOnly: true }),
    { key: 'amendments', label: 'Amendments', type: 'json', readOnly: true },
    ref('service_line_id', 'Charge', 'service_line', { readOnly: true }),
    text('visit_id', 'Video visit', { readOnly: true }), { key: 'visit_facts', label: 'Video visit details', type: 'json', readOnly: true },
    // Clinical documentation workflow (modules/clinical/notes.ts).
    pick('encounter_status', 'Did the contact happen?', 'encounter_status', { default: 'completed' }),
    ref('template_form_id', 'Template', 'form_definition'), num('template_version', 'Template version', { readOnly: true }), { key: 'content', label: 'Template answers', type: 'json' },
    area('shared_section', 'Group part (same on every group member’s note)'), ref('group_session_id', 'Group session', 'group_session', { readOnly: true }),
    ref('copied_from_note_id', 'Copied forward from', 'note', { readOnly: true }), { key: 'copied_fields', label: 'What was copied forward', type: 'json', readOnly: true },
    { key: 'goal_links', label: 'Care plan goals addressed', type: 'json', help: 'Goals and actions this contact worked on, with progress.' },
    text('signer_name', 'Signer name', { readOnly: true }), text('content_hash', 'Signature checksum', { readOnly: true }),
    bool('cosign_requested', 'Ask for a co-signature'), bool('cosign_required', 'Needs a co-signature', { readOnly: true }), text('cosign_reason', 'Why a co-signature is needed', { readOnly: true }),
    text('cosigner_name', 'Co-signer name', { readOnly: true }), text('cosigner_credentials', 'Co-signer credentials', { readOnly: true }), area('cosign_comment', 'Co-signer comment', { readOnly: true }),
    datetime('returned_at', 'Returned for changes', { readOnly: true }), area('return_comment', 'Changes asked for', { readOnly: true }),
    datetime('entered_at', 'Entered', { readOnly: true }), bool('late_entry', 'Late entry', { readOnly: true }), text('late_entry_reason', 'Why it was entered late'), datetime('sign_due_at', 'Sign by', { readOnly: true }),
    pick('restriction_reason', 'Why the note is restricted', 'note_restriction_reason'),
    text('author_role', 'Author’s role when written', { readOnly: true }), text('author_classification', 'Author’s staff classification when written', { readOnly: true }),
    datetime('autosaved_at', 'Draft saved', { readOnly: true }), num('draft_version', 'Draft version', { readOnly: true }),
  ],
  sections: [
    { key: 'main', label: 'Note', columns: 3, fields: ['number', 'member_id', 'episode_id', 'program_id', 'type', 'status', 'service_date', 'start_time', 'end_time', 'duration_minutes', 'contact_method', 'place_of_service', 'site_id', 'participants', 'core_services'] },
    { key: 'body', label: 'Documentation', columns: 1, fields: ['narrative', 'member_response', 'plan'] },
    { key: 'billing', label: 'Billing', columns: 3, fields: ['billable', 'service_code', 'modifiers', 'units', 'diagnosis_code', 'authorization_id', 'service_line_id'] },
    { key: 'sign', label: 'Signatures', columns: 3, fields: ['author_id', 'signed_by', 'signed_at', 'signature_credentials', 'cosigner_id', 'cosigned_at', 'entered_late_at', 'sensitive'] },
    { key: 'workflow', label: 'Documentation details', columns: 3, fields: ['encounter_status', 'template_form_id', 'group_session_id', 'copied_from_note_id', 'entered_at', 'late_entry', 'late_entry_reason', 'sign_due_at', 'cosign_requested', 'cosign_required', 'cosign_reason', 'cosigner_name', 'cosign_comment', 'returned_at', 'return_comment', 'restriction_reason', 'author_role'] },
  ],
  listColumns: ['number', 'service_date', 'member_id', 'type', 'status', 'duration_minutes', 'author_id', 'billable', 'service_code'],
  defaultSort: { field: 'service_date', dir: 'desc' },
  restrictedField: 'sensitive',
  hooks: {
    beforeDelete: (_ctx, existing) => {
      if (['signed', 'amended', 'pending_cosign'].includes(String(existing.status))) throw badRequest('Signed notes are part of the legal record and cannot be deleted. Add an amendment instead.');
    },
    beforeSave: async (ctx, next, existing) => {
      // Episode, program, authorization and codes come from what the case already holds (drafts only).
      if (!existing || String(existing.status ?? 'draft') === 'draft') await fillNote(ctx, next, existing);
      // Saves made by the note workflow (sign, co-sign, amend) carry a symbol that a request body cannot contain.
      const system = (next as Record<symbol, unknown>)[Symbol.for('supportsync.system_write')] === true;
      if (existing && ['pending_cosign', 'signed', 'amended'].includes(String(existing.status)) && !system) {
        const allowed = new Set(['status', 'amendments', 'cosigned_at', 'service_line_id', 'cosigner_id']);
        const touched = Object.keys(next).filter((k) => !allowed.has(k) && JSON.stringify(next[k] ?? null) !== JSON.stringify(existing[k] ?? null));
        if (touched.length) throw badRequest(existing.status === 'pending_cosign' ? 'This note is waiting for a co-signature and is locked.' : 'This note is signed and locked. Add an amendment instead of changing it.');
      }
      if (!system && (!existing || existing.status === 'draft')) await stampNoteTiming(ctx, next, existing);
      const start = (next.start_time ?? existing?.start_time) as string | undefined;
      const end = (next.end_time ?? existing?.end_time) as string | undefined;
      if (start && end) {
        const minutes = Number(end.slice(0, 2)) * 60 + Number(end.slice(3, 5)) - (Number(start.slice(0, 2)) * 60 + Number(start.slice(3, 5)));
        if (minutes < 0) throw badRequest('The end time is before the start time.');
        if (next.duration_minutes === undefined || next.duration_minutes === null) next.duration_minutes = minutes;
      }
    },
  },
});

defineObject({
  key: 'task_queue', label: 'Task queue', plural: 'Task queues', group: 'setup', icon: 'inbox',
  description: 'A shared list of tasks a team works from: the queue holds a task until one of its members takes it.',
  nameField: 'name',
  fields: [
    text('name', 'Queue name', { required: true, searchable: true }), area('description', 'What goes here'), json('member_ids', 'Members'),
    pick('color', 'Color', 'tag_color'), bool('active', 'Active', { default: true }),
  ],
  sections: [{ key: 'main', label: 'Queue', columns: 2, fields: ['name', 'color', 'active', 'description'] }],
  listColumns: ['name', 'active', 'description'],
  defaultSort: { field: 'name', dir: 'asc' },
});

defineObject({
  key: 'task_template', label: 'Task template', plural: 'Task templates', group: 'setup', icon: 'copy',
  description: 'A saved task to start from: title, category, priority, details, checklist and how many days until it is due.',
  nameField: 'name',
  fields: [
    text('name', 'Template name', { required: true, searchable: true }), text('subject', 'Task title', { required: true }), pick('type', 'Category', 'task_type'), pick('priority', 'Priority', 'priority', { default: 'normal' }),
    num('due_in_days', 'Due after (days)', { min: 0, max: 365 }), area('description', 'Details'), { key: 'checklist', label: 'Checklist', type: 'json' }, ref('queue_id', 'Queue', 'task_queue'), bool('active', 'Active', { default: true }),
  ],
  sections: [{ key: 'main', label: 'Template', columns: 2, fields: ['name', 'subject', 'type', 'priority', 'due_in_days', 'queue_id', 'active', 'description'] }],
  listColumns: ['name', 'subject', 'type', 'priority', 'due_in_days', 'active'],
  defaultSort: { field: 'name', dir: 'asc' },
});

defineObject({
  key: 'task', label: 'Task', plural: 'Tasks', group: 'work', icon: 'check-square', stageField: 'status', dateField: 'due_date', route: '/tasks',
  description: 'Tasks with an owner and due date, including workflow steps.',
  nameField: 'subject',
  fields: [
    text('subject', 'Task', { required: true, searchable: true }), pick('type', 'Type', 'task_type', { default: 'to_do' }), pick('status', 'Status', 'task_status', { default: 'open', required: true }), pick('priority', 'Priority', 'priority', { default: 'normal' }),
    date('due_date', 'Due date'), time('due_time', 'Due time'), date('start_date', 'Start date'), datetime('remind_at', 'Remind me'),
    user('assignee_id', 'Assigned to', { default: '$me' }), user('backup_assignee_id', 'Backup'), ref('team_queue', 'Program', 'program'), ref('queue_id', 'Queue', 'task_queue'), text('cancel_reason', 'Why it was cancelled'), text('status_detail', 'Detailed status', { help: 'One of the agency’s own statuses (To Do setup), within the status above.' }), pick('subject_code', 'Standard subject', 'task_subject'),
    ref('member_id', 'Member', 'member'), ref('episode_id', 'Episode', 'episode'), ref('referral_id', 'Referral', 'referral'), ref('lead_id', 'Lead', 'lead'),
    ref('organization_id', 'Organization', 'organization'), ref('contact_id', 'Contact', 'contact'), ref('opportunity_id', 'Opportunity', 'opportunity'), ref('parent_task_id', 'Part of task', 'task'), ref('blocked_by_id', 'Waiting on task', 'task'),
    area('description', 'Details'), { key: 'checklist', label: 'Checklist', type: 'json' }, tags('labels', 'Labels'),
    text('recurrence', 'Repeats', { help: 'How often this task repeats.' }), num('estimate_minutes', 'Estimated minutes'),
    datetime('completed_at', 'Completed', { readOnly: true }), user('completed_by', 'Completed by', { readOnly: true }), text('source', 'Created by', { readOnly: true }), text('source_key', 'Workflow step', { readOnly: true }),
    num('position', 'Order', { readOnly: true }), datetime('reminded_at', 'Reminder sent', { readOnly: true }), json('watcher_ids', 'Followers'), num('occurrence', 'Occurrence', { readOnly: true }),
  ],
  sections: [
    { key: 'main', label: 'Task', columns: 2, fields: ['subject', 'type', 'status', 'status_detail', 'priority', 'assignee_id', 'backup_assignee_id', 'queue_id', 'due_date', 'due_time', 'start_date', 'remind_at', 'recurrence', 'estimate_minutes'] },
    { key: 'about', label: 'About', columns: 2, fields: ['member_id', 'episode_id', 'referral_id', 'lead_id', 'organization_id', 'contact_id', 'opportunity_id', 'parent_task_id', 'blocked_by_id'] },
    { key: 'detail', label: 'Details', columns: 1, fields: ['description', 'labels'] },
    { key: 'done', label: 'Completion', columns: 2, fields: ['completed_at', 'completed_by', 'source'] },
  ],
  listColumns: ['subject', 'status', 'priority', 'due_date', 'assignee_id', 'member_id', 'type'],
  related: [{ object: 'task', field: 'parent_task_id', label: 'Subtasks' }],
  defaultSort: { field: 'due_date', dir: 'asc' },
  hooks: {
    beforeSave: async (ctx, next, existing) => {
      // To Do setup: an agency status decides the fixed status it belongs to; some categories must be linked to a member.
      const [agency] = await ctx.query<{ settings: Record<string, unknown> }>(`select settings from agency where id = $1`, [ctx.agencyId]);
      const todo = (agency?.settings?.todo ?? {}) as { statuses?: Array<{ key: string; label: string; category: string; active: boolean }>; memberRequired?: string[] };
      if (typeof next.status_detail === 'string' && next.status_detail) {
        const detail = (todo.statuses ?? []).find((s) => s.key === next.status_detail);
        if (!detail) throw badRequest('That status is not in the agency’s list.');
        if (!detail.active && next.status_detail !== existing?.status_detail) throw badRequest(`The status “${detail.label}” is no longer used.`);
        next.status = detail.category;
      } else if (next.status !== undefined && next.status !== existing?.status && existing?.status_detail && next.status_detail === undefined) next.status_detail = null;
      const type = String(next.type !== undefined ? next.type : existing?.type ?? '');
      const memberId = next.member_id !== undefined ? next.member_id : existing?.member_id;
      if ((todo.memberRequired ?? []).includes(type) && !memberId) throw badRequest('Tasks in this category must be linked to a member.');
      // Cancelling needs a reason (TASK-005); reopening clears it.
      if (next.status === 'cancelled' && existing?.status !== 'cancelled' && !String(next.cancel_reason ?? existing?.cancel_reason ?? '').trim()) throw badRequest('Say why the task is cancelled.');
      if (next.status && next.status !== 'cancelled' && existing?.status === 'cancelled' && next.cancel_reason === undefined) next.cancel_reason = null;
      // Every task says where it came from (TASK-004): a person, unless a workflow, rule or file set it.
      if (!existing && !next.source) next.source = 'person';
      // A task put in a team queue waits there for someone to take it: it is not given to whoever created it.
      if (!existing && typeof next.queue_id === 'string' && next.queue_id && next.assignee_id === ctx.userId) next.assignee_id = null;
      const closing = next.status && ['done'].includes(String(next.status)) && existing?.status !== 'done';
      // A task finished by an automatic step has no person as its completer (the automation is not a member of the agency).
      if (closing) { next.completed_at = now().toISOString(); next.completed_by = ctx.userId === 'system-automation' ? null : ctx.userId; }
      if (next.status && next.status !== 'done' && existing?.status === 'done') { next.completed_at = null; next.completed_by = null; }
      // The person a task is assigned to owns it, so record access (own or team) always lets them see it.
      if (typeof next.assignee_id === 'string' && next.assignee_id) next.owner_id = next.assignee_id;
      // A new reminder time is sent again.
      if (next.remind_at !== undefined && next.remind_at !== existing?.remind_at) next.reminded_at = null;
      if (next.recurrence !== undefined && next.recurrence !== null && next.recurrence !== '' && !parseRule(String(next.recurrence))) throw badRequest('Choose how often the task repeats.');
      if (next.watcher_ids !== undefined && next.watcher_ids !== null && (!Array.isArray(next.watcher_ids) || (next.watcher_ids as unknown[]).some((v) => typeof v !== 'string') || (next.watcher_ids as unknown[]).length > 50)) throw badRequest('Followers must be people in the agency.');
    },
  },
});
void money;
