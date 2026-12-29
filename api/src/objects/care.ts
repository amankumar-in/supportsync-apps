// Members and the work done for them: referrals, program episodes, outreach, authorizations,
// notes and tasks. Names follow the research scope (Person, Episode, Referral, Outreach Attempt,
// Authorization, Note, Task) so requirements trace to records one to one.
import { coverageFits } from '../modules/eligibility/coverage-fits.js';
import '../modules/casework/case-facts.js';
import '../modules/billing/authorization-units.js';
import { holdersOf } from '../platform/by-role.js';
import { taskOfCase, taskSeenSql } from '../modules/tasks/sensitive.js';
import { HOLD_DAY_SQL } from '../platform/trainee-grants.js';
import { ageOn } from '../modules/portal/access.js';
import { openTags } from '../db/scope.js';
import { readNote } from '../platform/notes.js';
import { inOwnWords, picklistOptions } from '../platform/engine.js';
import { fieldError } from '../platform/actions.js';
import { fieldErrors } from '../lib/errors.js';
import { consentGap, NO_CONSENT } from '../modules/members/contact-use.js';
import { authorizationListFields, caseloadFields, episodeCoverField, memberListFields, memberOverdueField, taskCoverField } from '../modules/casework/caseload-fields.js';
import { mustBeFictional, platformInfo } from '../modules/platform-console/tenant-info.js';
import { addDays, dayIn, dayOfValue, todayAt, zoneOf } from '../lib/agency-date.js';
import { now } from '../lib/clock.js';
import { careManaged, outreachGaps, refuseSecondCareManagement, standInFor } from '../modules/casework/care-rules.js';
import { confirmPopulations, enrollmentGaps } from '../modules/casework/gates.js';
import { missingElements, referralType } from '../modules/intake/elements.js';
import { checkOwners, checkRecordTag, mayWork, quietTask } from '../modules/intake/restricted.js';
import { namedSubject } from '../modules/tasks/subject.js';
import { badRequest, forbidden } from '../lib/errors.js';
import { count, plainWords } from '../lib/words.js';
import { askSourceFor, guardSetup } from './setup-guard.js';
import { defineObject } from '../platform/registry.js';
import { lateEntry, resolveClinicalSettings, signDueAt, toDay } from '../modules/clinical/rules.js';
import { taskDefaults } from '../modules/tasks/defaults.js';
import { parseRule } from '../modules/tasks/recurrence.js';
import { assertCrisisWords } from '../modules/crisis/rule.js';
import { checkTaskLinks } from '../modules/tasks/rules.js';
import { guardDraft } from '../modules/clinical/note-guard.js';
import { fillAuthorization, fillCoverage, fillEpisode, fillNote } from '../modules/casework/defaults.js';
import type { HookContext, RecordRow } from '../platform/types.js';
import { HOUSEHOLD, REVEAL } from '../platform/confidential-address.js';
import { address, addressKeys, apart, area, bool, date, datetime, email, json, money, multi, num, phone, pick, ref, tags, text, time, user } from './helpers.js';

defineObject({
  key: 'program', label: 'Program', plural: 'Programs', group: 'setup', icon: 'apartment',
  description: 'Agency programs',
  nameField: 'name',
  fields: [
    text('name', 'Program name', { required: true, searchable: true }), text('code', 'Short code', { maxLength: 20, unique: true }),
    pick('type', 'Program type', 'program_type', { required: true }), pick('status', 'Status', 'active_status', { default: 'active' }),
    date('start_date', 'Start date'), num('capacity', 'Member capacity', { min: 0, help: 'The agency’s own limit. Enrolling more shows a warning.' }),
    num('contact_days_low', 'Low', { min: 1, max: 365, help: 'Your agency’s own rule. Default: 30 days.' }), num('contact_days_normal', 'Normal', { min: 1, max: 365 }), num('contact_days_high', 'High', { min: 1, max: 365 }), num('contact_days_urgent', 'Urgent', { min: 1, max: 365 }), num('caseload_target', 'Caseload target', { min: 0, help: 'For staff without a limit of their own.' }),
    user('manager_id', 'Program manager'), area('description', 'Description'),
    tags('aliases', 'Also known as', { searchable: true, help: 'Search finds the program by these names too.' }), pick('delivery_type', 'Delivery type', 'delivery_type'), ref('funding_source_id', 'Funding source', 'funding_source'), area('eligibility_notes', 'Eligibility'),
    multi('required_documents', 'Documents each case needs', 'program_document', { help: 'Shown on each case as on file, missing, or expired. Missing documents don’t block care.' }),
    tags('services_offered', 'Services', { help: 'Services the program provides, one name each.' }), json('site_ids', 'Sites', { listOf: 'site' }),
    num('capacity_warn_percent', 'Warn when places are this full (%)', { min: 1, max: 100, help: 'Leave blank to warn only at capacity.' }), num('caseload_warn_percent', 'Warn when a caseload is this full (%)', { min: 1, max: 100, help: 'Leave blank to warn only at the caseload limit.' }),
    area('eligibility_criteria', 'Eligibility criteria', { help: 'One per line, as Category: criterion. Shown on each referral to this program. Enhanced Care Management keeps the state’s own tables.' }),
    json('intake_role_ids', 'Roles that do intake', { listOf: 'role' }), json('reviewer_role_ids', 'Roles that review eligibility', { listOf: 'role' }), json('supervisor_role_ids', 'Roles that supervise', { listOf: 'role' }), json('steward_role_ids', 'Roles that confirm identity', { listOf: 'role', help: 'Who merges two records of one person and decides a doubtful match. Empty: those whose role may merge member records.' }),
    pick('record_tag', 'Tag on its referrals and cases', 'sensitive_tag', { help: 'New referrals and cases, and everything recorded on them, stay hidden until a person approved by the privacy officer opens them with a reason.' }),
    json('staff_ids', 'Program staff', { listOf: 'user' }), num('reserved_slots', 'Reserved places', { min: 0, help: 'Reserved places, for example for a hospital partner. They count as taken.' }), area('closing_steps', 'Closing checklist', { help: 'One step per line. Each is confirmed before a case closes.' }),
    text('word_member', 'Word for member', { maxLength: 40, placeholder: 'Member' }), text('word_episode', 'Word for episode', { maxLength: 40, placeholder: 'Episode' }), text('word_visit', 'Word for visit', { maxLength: 40, placeholder: 'Visit' }),
    pick('research', 'Statewide rules', 'program_research', { default: 'not_researched' }),
    json('case_statuses', 'Case statuses', { readOnly: true }), // set on the program's Case statuses tab (programs/statuses.ts)
    pick('new_lead_notice', 'Tell members about a new care manager', 'new_lead_notice'),
    bool('keeps_waitlist', 'Keeps a waitlist', { help: 'Enhanced Care Management programs have no waitlist unless this is on.' }),
    bool('part2_program', 'Substance use treatment program', { help: 'Program covered by 42 CFR Part 2. A young child enrolled here signs sharing forms along with the parent.' }),
  ],
  sections: [
    { key: 'main', label: 'Program', columns: 2, fields: ['name', 'code', 'type', 'status', 'aliases', 'delivery_type', 'services_offered', 'site_ids', 'funding_source_id', 'start_date', 'manager_id', 'staff_ids', 'record_tag', 'description', 'eligibility_notes', 'keeps_waitlist', 'part2_program'] },
    { key: 'capacity', label: 'Capacity', columns: 2, fields: ['capacity', 'reserved_slots', 'caseload_target', 'capacity_warn_percent', 'caseload_warn_percent'] },
    { key: 'eligibility', label: 'Eligibility and roles', columns: 2, fields: ['eligibility_criteria', 'intake_role_ids', 'reviewer_role_ids', 'supervisor_role_ids', 'steward_role_ids'] },
    { key: 'contact_days', label: 'Days between contacts, by acuity', columns: 4, fields: ['contact_days_low', 'contact_days_normal', 'contact_days_high', 'contact_days_urgent'] },
    { key: 'case', label: 'Cases', columns: 2, fields: ['closing_steps', 'required_documents', 'new_lead_notice', 'research'] }, { key: 'words', label: 'Words on screen', columns: 3, fields: ['word_member', 'word_episode', 'word_visit'] },
  ],
  listColumns: ['name', 'code', 'type', 'status', 'capacity', 'manager_id'],
  related: [{ object: 'episode', field: 'program_id' }, { object: 'referral', field: 'program_id' }],
  defaultSort: { field: 'name', dir: 'asc' },
  hooks: { beforeSave: async (ctx, next, existing) => {
    await checkRecordTag(ctx, next, existing);
    // Search finds a program by the names it had, and Field Medicine by the state's older name for it (PROG-020).
    const now_ = { ...(existing ?? {}), ...next }; const names = [...(Array.isArray(now_.aliases) ? now_.aliases.map(String) : []), ...(existing?.name && next.name && next.name !== existing.name ? [String(existing.name)] : []), ...(now_.type === 'street' && (!existing || existing.type !== 'street') ? ['Street Medicine'] : [])];
    const own = [...new Set(names)].filter((n) => n.toLowerCase() !== String(now_.name ?? '').toLowerCase()); if (names.length && JSON.stringify(own) !== JSON.stringify(now_.aliases ?? [])) next.aliases = own;
  } },
});

defineObject({
  key: 'site', label: 'Site', plural: 'Sites', group: 'setup', icon: 'environment', outOfUse: { field: 'status', values: ['inactive'] },
  description: 'Offices and service locations',
  nameField: 'name',
  fields: [
    text('name', 'Site name', { required: true, searchable: true }), phone('phone', 'Phone'), phone('fax', 'Fax'), ...address(),
    pick('county', 'County', 'county_ca'), pick('place_of_service', 'Default place of service', 'place_of_service'),
    text('npi', 'Site NPI', { format: 'npi' }), text('bill_type', 'Type of bill', { maxLength: 4, help: 'Four digits, for institutional claims.' }), pick('status', 'Status', 'active_status', { default: 'active', help: 'An inactive site stays on earlier records and cannot be chosen for new ones.' }), bool('is_primary', 'Main site', { default: false, help: 'One site is the main one.' }),
    text('hours', 'Hours'), num('rooms', 'Rooms'), num('member_capacity', 'Member capacity', { min: 0, help: 'Active cases at this site, across programs. Going over shows a warning.' }), pick('card_capture', 'Card capture', 'card_capture', { help: 'What Scan card opens first at this site.' }),
  ],
  sections: [{ key: 'main', label: 'Site', columns: 2, fields: ['name', 'status', 'is_primary', 'phone', 'fax', ...addressKeys(), 'county', 'place_of_service', 'npi', 'bill_type', 'hours', 'rooms', 'member_capacity', 'card_capture'] }],
  listColumns: ['name', 'city', 'county', 'phone', 'is_primary', 'status'],
  defaultSort: { field: 'name', dir: 'asc' },
  hooks: { beforeSave: async (ctx, next, existing) => {
    const [main] = await ctx.query<{ id: string }>(`select id from o_site where agency_id = $1 and is_primary and deleted_at is null and id is distinct from $2 limit 1`, [ctx.agencyId, existing?.id ?? null]);
    const active = (next.status ?? existing?.status ?? 'active') !== 'inactive'; if (!existing && !main && active) next.is_primary = true;
    const is = next.is_primary ?? existing?.is_primary ?? false; if (!is) return; if (!active) throw fieldError('status', 'This is the main site. Make another site the main one first.');
    if (main) await ctx.query(`update o_site set is_primary = false where agency_id = $1 and is_primary and id is distinct from $2`, [ctx.agencyId, existing?.id ?? null]);
  } },
});

defineObject({
  key: 'payer', label: 'Payer', plural: 'Payers', group: 'billing', icon: 'safety-certificate',
  description: 'Health plans and payers',
  nameField: 'name',
  fields: [
    text('name', 'Payer name', { required: true, searchable: true }), text('short_name', 'Short name'),
    pick('type', 'Payer type', 'payer_type', { required: true }), pick('category', 'Payer category', 'payer_category'), pick('status', 'Status', 'active_status', { default: 'active' }),
    ref('organization_id', 'Organization', 'organization'),
    text('payer_id', 'Payer ID (claims)', { searchable: true }), text('eligibility_payer_id', 'Payer ID (eligibility)', { searchable: true }),
    text('edi_receiver_id', 'Receiver ID (ISA08)'), text('dhcs_plan_code', 'Plan code'),
    pick('incident_to_reporting', 'Incident-to reporting', 'incident_to_reporting'),
    pick('eligibility_transport', 'Eligibility check method', 'eligibility_transport', { default: 'default' }),
    text('eligibility_endpoint', 'Eligibility endpoint', { help: 'Enter a credential name, not a password. Sign-in details are kept on the server.' }),
    text('eligibility_credential_key', 'Eligibility credential name', { help: 'Enter a credential name, not a password. Sign-in details are kept on the server.' }),
    num('eligibility_recheck_days', 'Eligibility recheck interval (days)', { min: 1, max: 365 }),
    // How this payer wants to be asked (its companion guide), and what happens when the connection does not answer.
    bool('eligibility_test_mode', 'Eligibility: test messages only', { default: false, help: 'A test check doesn’t verify coverage.' }), pick('eligibility_transport_next', 'New eligibility check method', 'eligibility_transport', {}), date('eligibility_transport_from', 'New method from'), pick('eligibility_core_form', 'Direct connection envelope', 'eligibility_core_form', { default: 'soap', help: 'The CAQH CORE envelope named in the payer’s guide.' }), num('eligibility_batch_limit', 'Most members in one batch file', { min: 1, max: 10000, help: 'From the payer’s guide. Leave blank to use 500.' }), pick('eligibility_fallback', 'Method when there is no connection', 'eligibility_transport', { help: 'Used only when the first connection fails or times out, never after a refusal.' }), num('eligibility_alert_after', 'Alert an administrator after this many consecutive failures', { default: 5, min: 1, max: 50 }),
    pick('eligibility_search', 'Details needed to find a member', 'eligibility_search', { default: 'any' }), text('eligibility_provider_npi', 'NPI sent with eligibility checks', { format: 'npi', help: 'Leave blank to use the billing provider’s NPI.' }), text('eligibility_provider_number', 'Provider number issued by the payer', { maxLength: 50 }), text('eligibility_service_types', 'Service types asked about', { maxLength: 60, help: 'Comma-separated codes. Leave blank to use the agency list.' }), bool('eligibility_one_type', 'One service type per inquiry', { default: false, help: 'Each service type is asked separately and the answers are shown together.' }),
    num('eligibility_days_back', 'Earliest date of service to check (days back)', { min: 0, max: 3650 }), num('eligibility_days_ahead', 'Latest date of service to check (days ahead)', { min: 0, max: 730 }), bool('eligibility_no_dependents', 'Each member has a unique ID', { default: false }), text('eligibility_rules_source', 'Source of the eligibility rules', { maxLength: 200 }),
    pick('claim_route', 'Claim submission method', 'claim_route'), pick('coding_edits', 'National coding edits (NCCI)', 'coding_edits', { default: 'not_confirmed', help: 'CMS lets each managed care plan decide whether to use these edits.' }), bool('edi_test_mode', 'Test files only', { default: false, help: 'Test files only. Not counted as submitted claims.' }), pick('correction_method', 'Correction method', 'correction_method', { default: 'not_confirmed' }), num('timely_filing_days', 'Timely filing limit (days)', { }), text('change_source', 'Change source', { ...askSourceFor('payer', 'edit'), help: 'Required when you change a field that decides what is billed or paid. Name the document and page.' }),
    text('provider_portal_url', 'Provider portal'), phone('provider_services_phone', 'Provider services phone'), email('edi_support_email', 'EDI support email'),
    ...address(), text('claims_address', 'Paper claims address (one line)'), multi('counties', 'Counties served', 'county_ca'),
    bool('requires_auth_ecm', 'Authorization required'), num('renewal_lead_days', 'Renewal due (days before the end)', { default: 10, min: 0, max: 120, help: 'CenCal Health’s public guide says at least 10. Not confirmed by contract.' }), num('ack_window_days', 'Acknowledgment window (days)'), text('ack_window_ref', 'Source of the acknowledgment window', { maxLength: 200, help: 'The contract, manual or letter that says so. Without it no due date is set.' }),
    pick('form_set', 'Plan forms', 'plan_form_set', { }), text('form_set_ref', 'Written confirmation (another plan’s forms)', { maxLength: 200, help: 'Needed when these forms belong to another health plan: where this plan says that it takes them.' }), bool('form_cin_check', 'CIN on forms must have 9 letters and digits'), num('form_ack_days', 'Form acknowledgment (days)', { min: 1, max: 90 }), num('form_answer_days', 'Form answer (days)', { min: 1, max: 365 }), text('form_days_ref', 'Source of the form deadlines', { maxLength: 200, help: 'Cite the contract, manual, or letter. Without it, deadlines show as Not confirmed.' }),
    pick('form_copy', 'Accepts forms completed on a computer', 'plan_accepts', { default: 'unknown' }), text('form_copy_ref', 'Written confirmation (completed forms)', { maxLength: 200 }), area('form_copy_note', 'Conditions (completed forms)'), pick('form_esign', 'Accepts electronic signatures on forms', 'plan_accepts', { default: 'unknown' }), text('form_esign_ref', 'Written confirmation (signatures)', { maxLength: 200 }), pick('verbal_consent', 'Accepts a recorded verbal consent', 'plan_accepts', { default: 'unknown' }), text('verbal_consent_ref', 'Written confirmation (verbal consent)', { maxLength: 200 }), pick('status_route', 'Referral status submission method', 'status_route', { }),
area('renewal_items', 'Additional renewal items', { help: 'One item per line.' }), text('renewal_items_confirmed_ref', 'Renewal confirmation reference', { }), json('renewal_rules', 'Renewal packet items', { readOnly: true }),
    pick('assessment_source', 'Comprehensive assessment source', 'assessment_source', { }),
    // The plan's own business days, for what is expected from it (clinical/plan-contact.ts). The agency's holidays apply on their own.
    area('plan_closed_days', 'Extra days the plan is closed', { help: 'One date per line (MM/DD/YYYY). Agency holidays are already included.', maxLength: 2000 }), area('plan_open_days', 'Agency holidays the plan is open', { help: 'One date per line, as MM/DD/YYYY.', maxLength: 2000 }), text('plan_holidays_ref', 'Source of the plan’s holidays', { maxLength: 200, help: 'Source in the plan’s documents. Without it, holidays show as Not confirmed.' }),
    text('closure_notice_how', 'How the plan sends closure notices', { maxLength: 200 }), text('closure_notice_ref', 'Source (closure notices)', { maxLength: 200, help: 'Source in the plan’s documents. Without it, this shows as Not confirmed.' }),
    area('notes', 'Notes'),
  ],
  sections: [
    { key: 'main', label: 'Payer', columns: 2, fields: ['name', 'short_name', 'type', 'category', 'status', 'organization_id', 'counties'] },
    { key: 'edi', label: 'Electronic connection', columns: 2, collapsed: true, fields: ['payer_id', 'eligibility_payer_id', 'edi_receiver_id', 'dhcs_plan_code', 'claim_route', 'coding_edits', 'edi_test_mode', 'correction_method', 'timely_filing_days', 'eligibility_transport', 'eligibility_endpoint', 'eligibility_credential_key', 'eligibility_recheck_days', 'change_source'] },
    { key: 'eligibility', label: 'Eligibility rules', columns: 2, collapsed: true, fields: ['eligibility_test_mode', 'eligibility_transport_next', 'eligibility_transport_from', 'eligibility_fallback', 'eligibility_core_form', 'eligibility_batch_limit', 'eligibility_alert_after', 'eligibility_search', 'eligibility_provider_npi', 'eligibility_provider_number', 'eligibility_service_types', 'eligibility_one_type', 'eligibility_days_back', 'eligibility_days_ahead', 'eligibility_no_dependents', 'eligibility_rules_source'] },
    { key: 'contact', label: 'Contacts', columns: 2, collapsed: true, fields: ['provider_portal_url', 'provider_services_phone', 'edi_support_email', ...addressKeys(), 'claims_address'] },
    { key: 'rules', label: 'Rules', columns: 2, collapsed: true, fields: ['requires_auth_ecm', 'renewal_lead_days', 'ack_window_days', 'ack_window_ref', 'form_set', 'form_set_ref', 'form_copy', 'form_copy_ref', 'form_copy_note', 'form_esign', 'form_esign_ref', 'verbal_consent', 'verbal_consent_ref', 'form_cin_check', 'form_ack_days', 'form_answer_days', 'form_days_ref', 'status_route', 'assessment_source', 'renewal_items', 'renewal_items_confirmed_ref', 'plan_closed_days', 'plan_open_days', 'plan_holidays_ref', 'closure_notice_how', 'closure_notice_ref', 'notes'] },
  ],
  listColumns: ['name', 'type', 'payer_id', 'city', 'state', 'claim_route', 'timely_filing_days', 'status'],
  related: [{ object: 'coverage', field: 'payer_id', label: 'Members covered' }, { object: 'authorization', field: 'payer_id' }],
  defaultSort: { field: 'name', dir: 'asc' },
  hooks: { beforeSave: async (ctx, next, existing) => {
    for (const k of ['plan_closed_days', 'plan_open_days']) { const bad = String(next[k] ?? '').split('\n').find((l) => l.trim() && !/^\s*(0?[1-9]|1[0-2])\/(0?[1-9]|[12]\d|3[01])\/\d{4}\b/.test(l)); if (bad) throw fieldError(k, `Start each line with a date as MM/DD/YYYY: “${bad.trim().slice(0, 40)}”.`); }
    // Two plans that share a website or an owner are still two plans: the forms of one are used for the other only when that one says so (PROG-245).
    if (next.form_set !== undefined || next.form_set_ref !== undefined || next.name !== undefined) { const { foreignForms } = await import('../modules/planforms/maps.js'); const { planNamed } = await import('../modules/platform-console/registry.js'); const all = { ...(existing ?? {}), ...next }; const plan = planNamed(all.name, all.short_name); if (plan && foreignForms(all, plan)) throw fieldError('form_set_ref', 'Written confirmation is required: these forms belong to another health plan.'); }
    // Claims on paper print the address in one line: it follows the parts, unless there are none.
    if (['street', 'unit', 'city', 'state', 'zip'].some((k) => next[k] !== undefined)) { const a = { ...(existing ?? {}), ...next } as Record<string, unknown>; const last = [a.state, a.zip].filter(Boolean).join(' '); const line = [a.street, a.unit, a.city, last].filter(Boolean).join(', '); if (line) next.claims_address = line; }
    return guardSetup('payer', { allowCreate: true })(ctx, next, existing);
  } },
});

defineObject({
  key: 'member', label: 'Member', plural: 'Members', group: 'care', icon: 'team', numberPrefix: 'M', phi: true,
  description: 'Members',
  nameTemplate: '{last_name}, {first_name}',
  fields: [
    pick('prefix', 'Prefix', 'name_prefix'), text('first_name', 'First name', { required: true, searchable: true }), text('middle_name', 'Middle name'), text('last_name', 'Last name', { required: true, searchable: true }),
    text('suffix', 'Suffix', { maxLength: 10 }), text('preferred_name', 'Preferred name', { searchable: true }), text('former_names', 'Former names', { searchable: true }),
    date('date_of_birth', 'Date of birth', { required: true, dates: 'not_future' }), date('date_of_death', 'Date of death', { requiredWhen: [{ field: 'status', in: ['deceased'] }] }), pick('death_source', 'How the agency learned of the death', 'death_source', { requiredWhen: [{ field: 'date_of_death', set: true }] }),
    pick('sex_at_birth', 'Sex assigned at birth', 'sex_at_birth'), pick('gender_identity', 'Gender identity', 'gender'), pick('pronouns', 'Pronouns', 'pronouns'), pick('sexual_orientation', 'Sexual orientation', 'sexual_orientation'), pick('marital_status', 'Marital status', 'marital_status'),
    multi('race', 'Race', 'race'), pick('ethnicity', 'Ethnicity', 'ethnicity'), text('plan_race_code', 'Plan race and ethnicity code', { readOnly: true }),
    pick('status', 'Status', 'member_status', { default: 'prospect', required: true }), pick('category', 'Member category', 'member_category'),
    pick('inactive_reason', 'Reason inactive', 'member_inactive_reason', { requiredWhen: [{ field: 'status', in: ['inactive'] }], visibleWhen: { field: 'status', in: ['inactive'] } }), date('inactive_on', 'Inactive since', { visibleWhen: { field: 'status', in: ['inactive'] } }),
    text('cin', 'Medi-Cal ID (CIN)', { format: 'cin', searchable: true, unique: true, sealed: true }), text('mbi', 'Medicare ID (MBI)', { format: 'mbi', sensitive: true, sealed: true }),
    text('ssn', 'Social Security number', { format: 'ssn', sensitive: true, sealed: true, offByDefault: true }), text('plan_member_id', 'Health plan member ID', { searchable: true, sealed: true }), text('mrn', 'External record number'),
    phone('phone', 'Main phone', { searchable: true }), pick('phone_type', 'Main phone type', 'phone_type'), bool('phone_no_calls', 'Do not call the main phone'),
    phone('phone_alt', 'Alternate phone', { searchable: true }), pick('phone_alt_type', 'Alternate phone type', 'phone_type'), bool('phone_alt_no_calls', 'Do not call the alternate phone'), bool('phone_alt_ok_voicemail', 'OK to leave voicemail on the alternate phone'), bool('phone_alt_ok_text', 'OK to text the alternate phone'),
    bool('self_pay', 'Self-pay, no health plan', { help: 'The person responsible for the bill is marked “Guarantor” under Family and helpers.' }), bool('confidential_phone', 'Confidential phone numbers'), text('confidential_reason', 'Who asked for it', { help: 'Example: Asked by the member. Do not ask the member why.', requiredWhen: [{ field: 'confidential_address', in: [true] }, { field: 'confidential_phone', in: [true] }], maxLength: 300 }), user('confidential_by', 'Marked confidential by', { readOnly: true }), date('confidential_on', 'Marked confidential on', { readOnly: true }), phone('safe_phone', 'Safe phone number'), bool('unsafe_to_text', 'Unsafe to text'), bool('discreet_notices', 'Discreet notifications'), bool('staff_assisted', 'No app: staff-assisted'), multi('notices_off', 'Notices turned off', 'notice_choice'),
    email('email', 'Email', { searchable: true, visibleWhen: { field: 'email_declined', in: [false, null] } }), bool('email_declined', 'Declined to give an email address'),
    pick('preferred_contact', 'Preferred contact method', 'contact_method'), text('best_time', 'Best time to contact', { wordsFrom: 'best_time' }),
    /* No default: empty means nobody has asked, which is not the same as no. Sending needs a yes either way. */
    bool('ok_voicemail', 'OK to leave voicemail'), bool('ok_text', 'OK to text'), bool('ok_email', 'OK to email'), bool('ok_mail', 'OK to mail'),
    pick('reminder_channel', 'Reminder channel', 'reminder_channel', { }), bool('reminders_exempt', 'Reminders off', { default: false }),
    time('quiet_start', 'Quiet hours start'), time('quiet_end', 'Quiet hours end'),
    pick('spoken_language', 'Spoken language', 'language', { default: 'english' }), pick('written_language', 'Written language', 'language', { default: 'english' }), bool('interpreter_needed', 'Interpreter needed'), bool('transportation_needed', 'Transportation needed'),
    ...apart('confidential_address', address()), pick('county', 'County', 'county_ca'), date('mail_returned_on', 'Mail returned on', { help: 'Set when mail is returned from this address. Cleared when the address changes.' }), bool('no_fixed_address', 'No fixed address'), text('location_notes', 'Location notes', { apart: 'confidential_address' }), text('location_times', 'Usual days and times', { apart: 'confidential_address' }), text('location_ask_for', 'Who to ask for', { apart: 'confidential_address' }),
    // A date to leave the home, and why in a few words.
    date('lives_until', 'Lives there until', { apart: 'confidential_address' }), text('lives_until_note', 'Why they have to leave', { apart: 'confidential_address', maxLength: 200 }),
    bool('statement_hold', 'Statement hold', { }), text('statement_hold_reason', 'Statement hold reason', { maxLength: 300 }), bool('no_email_statements', 'No emailed statements'),
    ...address('mailing'), bool('confidential_address', 'Confidential address', { }),
    bool('vip', 'VIP record', { help: 'Tells the privacy officer when staff open this record. Set by the privacy officer.', readOnly: true }),
    pick('housing_status', 'Housing status', 'housing_status'), num('household_size', 'Household size'),
    multi('safety_flags', 'Safety flags', 'safety_flag'), bool('safety_hold', 'Safety hold', { }), text('safety_hold_reason', 'Reason for the hold change', { requiredWhen: [{ field: 'safety_hold', in: [true] }], sensitive: true }), area('safety_notes', 'Safety notes', { sensitive: true }),
    user('care_manager_id', 'Lead care manager', { roles: ['care_manager', 'clinician', 'trainee', 'supervisor'] }), user('backup_care_manager_id', 'Backup care manager', { roles: ['care_manager', 'clinician', 'trainee', 'supervisor'] }), ref('site_id', 'Home site', 'site'),
    ref('pcp_organization_id', 'Primary care organization', 'organization'), text('pcp_name', 'Primary care provider'),
    text('referring_provider', 'Referring provider', { maxLength: 160, offByDefault: true }), bool('signature_on_file', 'Signature on file for billing'), ref('photo_id', 'Photo', 'document'), pick('contact_checked', 'Verification method for new phone or email', 'identity_check_method', { help: 'Needed when the member uses the member website. It is recorded with the change and then cleared.' }), text('old_contact_untold', 'Why the old phone or email is not told', { maxLength: 500, help: 'The old phone or email gets a short neutral notice. Fill this in only when the notice could put the member in danger. The reason is kept in the audit trail.' }), pick('employment_status', 'Employment status', 'employment_status'), text('income', 'Income', { maxLength: 160 }), text('employer_name', 'Employer', { maxLength: 160, offByDefault: true }), text('occupation', 'Occupation', { maxLength: 120, offByDefault: true }), phone('employer_phone', 'Employer phone'), pick('school_status', 'School status', 'school_status'), text('school_name', 'School', { maxLength: 160 }), text('school_grade', 'Grade or program', { maxLength: 60, offByDefault: true }), bool('portal_enabled', 'Member website access', { readOnly: true }), date('portal_invited_on', 'Member website invitation date', { readOnly: true }),
    bool('is_minor_consent', 'Minor consent', { }),
    pick('minor_consent_law', 'Minor consent law relied on', 'minor_consent_law', { underAge: { field: 'date_of_birth', years: 18 }, help: 'Required when “Minor consent” is selected. Selecting a law doesn’t determine eligibility.' }),
    // Facts about a minor, asked only for one. Emancipation: Family Code 7002. The other is not emancipation and covers medical, vision and dental care only: Family Code 6922.
    pick('emancipated_basis', 'Emancipated by', 'emancipated_basis', { underAge: { field: 'date_of_birth', years: 18 } }), date('emancipated_on', 'Emancipated on', { underAge: { field: 'date_of_birth', years: 18 }, requiredWhen: [{ field: 'emancipated_basis', set: true }] }),
    ref('emancipation_document_id', 'Proof of emancipation', 'document', { underAge: { field: 'date_of_birth', years: 18 } }),
    bool('lives_apart_self_supporting', '15 or older, lives apart and manages own money', { underAge: { field: 'date_of_birth', years: 18 }, help: 'May consent to own medical, vision and dental care (Family Code 6922). This is not emancipation.' }),
    date('lives_apart_confirmed_on', 'Confirmed on', { underAge: { field: 'date_of_birth', years: 18 }, requiredWhen: [{ field: 'lives_apart_self_supporting', in: [true] }] }), pick('registry_sharing', 'Immunization registry sharing', 'registry_sharing', { readOnly: true }), date('registry_asked_on', 'Told about the registry on', { readOnly: true }),
    area('about', 'What matters to the member'), tags('tags', 'Tags'),
    memberOverdueField,
    ...memberListFields,
  ],
  sections: [
    { key: 'identity', label: 'Identity', columns: 3, fields: ['number', 'prefix', 'first_name', 'middle_name', 'last_name', 'suffix', 'preferred_name', 'former_names', 'date_of_birth', 'status', 'inactive_reason', 'inactive_on', 'sex_at_birth', 'gender_identity', 'pronouns', 'sexual_orientation', 'marital_status', 'race', 'ethnicity', 'date_of_death', 'death_source'] },
    { key: 'ids', label: 'Identifiers', columns: 3, fields: ['cin', 'plan_member_id', 'mbi', 'ssn', 'mrn'] },
    { key: 'contact', label: 'Contact and permissions', columns: 3, fields: ['phone', 'phone_type', 'phone_no_calls', 'ok_voicemail', 'ok_text', 'phone_alt', 'phone_alt_type', 'phone_alt_no_calls', 'phone_alt_ok_voicemail', 'phone_alt_ok_text', 'confidential_phone', 'confidential_reason', 'confidential_by', 'confidential_on', 'safe_phone', 'unsafe_to_text', 'discreet_notices', 'staff_assisted', 'notices_off', 'email', 'email_declined', 'preferred_contact', 'best_time', 'ok_email', 'ok_mail', 'reminder_channel', 'reminders_exempt', 'quiet_start', 'quiet_end', 'spoken_language', 'written_language', 'interpreter_needed', 'transportation_needed', 'contact_checked', 'old_contact_untold'] },
    { key: 'statements', label: 'Billing statements', columns: 3, collapsed: true, fields: ['self_pay', 'statement_hold', 'statement_hold_reason', 'no_email_statements'] },
    { key: 'address', label: 'Address', columns: 3, fields: [...addressKeys(), 'county', 'mail_returned_on', 'no_fixed_address', 'location_notes', 'location_times', 'location_ask_for', 'confidential_address', 'housing_status', 'household_size', 'lives_until', 'lives_until_note'] },
    { key: 'mailing', label: 'Mailing address', columns: 3, collapsed: true, fields: addressKeys('mailing') },
    { key: 'safety', label: 'Safety', columns: 2, fields: ['vip', 'safety_flags', 'safety_hold', 'safety_hold_reason', 'safety_notes', 'is_minor_consent', 'minor_consent_law', 'emancipated_basis', 'emancipated_on', 'emancipation_document_id', 'lives_apart_self_supporting', 'lives_apart_confirmed_on'] },
    { key: 'team', label: 'Care team', columns: 3, fields: ['care_manager_id', 'backup_care_manager_id', 'site_id', 'pcp_organization_id', 'pcp_name', 'portal_enabled', 'portal_invited_on'] },
    { key: 'work', label: 'Employment and school', columns: 3, collapsed: true, fields: ['employment_status', 'income', 'employer_name', 'employer_phone', 'occupation', 'school_status', 'school_name', 'school_grade', 'referring_provider', 'signature_on_file'] },
    { key: 'about', label: 'About', columns: 1, fields: ['about', 'tags'] },
  ],
  outOfUse: { field: 'status', values: ['inactive', 'deceased'] },
  listColumns: ['number', 'last_name', 'first_name', 'date_of_birth', 'cin', 'status', 'primary_payer', 'programs', 'case_stages', 'phone', 'care_manager_id', 'county', 'spoken_language'],
  related: [
    { object: 'episode', field: 'member_id', label: 'Program episodes' }, { object: 'referral', field: 'member_id' }, { object: 'coverage', field: 'member_id', label: 'Coverage' },
    { object: 'authorization', field: 'member_id' }, { object: 'outreach_attempt', field: 'member_id', label: 'Outreach' }, { object: 'note', field: 'member_id' },
    { object: 'task', field: 'member_id' }, { object: 'member_contact', field: 'member_id', label: 'Family and helpers' }, { object: 'member_contact', field: 'linked_member_id', label: 'Listed as a helper for' }, { object: 'member_address', field: 'member_id', label: 'Other addresses' },
    { object: 'document', field: 'member_id', label: 'Documents' },
  ],
  defaultSort: { field: 'last_name', dir: 'asc' },
  noClone: true,
  hooks: {
    // The record of care and of money outlives a mistake on this screen. A member with either is made inactive instead.
    beforeDelete: async (ctx, existing) => {
      const [kept] = await ctx.query<Record<string, number>>(
        `select (select count(*)::int from o_note where agency_id = $1 and member_id = $2 and deleted_at is null and status in ('signed','amended','pending_cosign')) as "signed note",
                (select count(*)::int from o_claim where agency_id = $1 and member_id = $2 and deleted_at is null and status not in ('draft','voided')) as claim,
                (select count(*)::int from o_authorization where agency_id = $1 and member_id = $2 and deleted_at is null) as authorization,
                (select count(*)::int from o_consent where agency_id = $1 and member_id = $2 and deleted_at is null) as consent,
                (select count(*)::int from o_episode where agency_id = $1 and member_id = $2 and deleted_at is null and coalesce(stage, 'referral') <> 'closed') as "open case"`, [ctx.agencyId, existing.id]);
      const has = Object.entries(kept ?? {}).filter(([, n]) => n > 0).map(([what, n]) => count(n, what));
      if (has.length) throw badRequest(`This member has ${has.length > 1 ? `${has.slice(0, -1).join(', ')} and ${has.at(-1)}` : has[0]} on record and cannot be deleted. Change the member’s status instead, or merge a duplicate.`);
    },
    beforeSave: async (ctx, next, existing) => {
      // A changed address has had no post back yet (MEMB-191).
      if (existing && next.mail_returned_on === undefined && ['street', 'unit', 'city', 'state', 'zip'].some((k) => next[k] !== undefined && (next[k] ?? null) !== (existing[k] ?? null))) next.mail_returned_on = null;
      // A day to leave was about the home before.
      if (existing && ['street', 'unit', 'city', 'state', 'zip'].some((k) => next[k] !== undefined && (next[k] ?? null) !== (existing[k] ?? null))) { if (next.lives_until === undefined) next.lives_until = null; if (next.lives_until_note === undefined) next.lives_until_note = null; }
      if (next.first_name !== undefined || next.last_name !== undefined || !existing) {
        const [tenant] = await ctx.query<{ settings: Record<string, unknown> }>(`select settings from agency where id = $1`, [ctx.agencyId]);
        const name = `${String(next.first_name ?? existing?.first_name ?? '')} ${String(next.last_name ?? existing?.last_name ?? '')}`;
        // Not in a demo or trial: people show those to customers, type ordinary names, and nothing leaves them (outside.ts).
        if (tenant && mustBeFictional(tenant) && !['demo', 'trial'].includes(platformInfo(tenant).kind) && !/\bZZTEST\b/.test(name)) throw badRequest('Real member records need a signed business associate agreement on file with SupportSync. Until then, only fictional members: start the first name with ZZTEST.');
      }
      // A phone number or email is how a member gets back into the member website, so staff who change one for a member with an
      // account record how they checked who asked (PORT-037). Each change needs its own check.
      const changes = existing && !ctx.system ? (['phone', 'email'] as const).filter((k) => next[k] !== undefined && String(next[k] ?? '').trim().toLowerCase() !== String(existing[k] ?? '').trim().toLowerCase()) : [];
      if (existing && changes.length) {
        const [account] = await ctx.query(`select 1 from portal_account where agency_id = $1 and member_id = $2 and status = 'active'`, [ctx.agencyId, existing.id]);
        if (account) {
          if (!next.contact_checked) throw fieldError('contact_checked', 'This member uses the member website. Record how you verified who asked for this change.');
          await ctx.query(`insert into portal_event (agency_id, member_id, actor_kind, actor_name, action, detail, at) values ($1,$2,'staff',$3,'contact_changed_checked',$4,$5)`, [ctx.agencyId, existing.id, ctx.userName, JSON.stringify({ identity_method: next.contact_checked }), now()]);
        }
        // The old phone or email is told too (PORT-038, COMP-164), unless staff write why that would put the member in danger. A change the member sent in is told where staff verify it.
        const had = changes.filter((k) => existing[k]); const why = String(next.old_contact_untold ?? '').trim();
        if (next.contact_checked !== 'member_sent_it' && had.length) {
          if (why) await (await import('../platform/audit.js')).audit({ agencyId: ctx.agencyId, userId: ctx.userId, userName: ctx.userName, action: 'update', object: 'member', recordId: existing.id, summary: 'The old phone or email was not told of the change', reason: why });
          else await (await import('../modules/portal/changes.js')).warnOldContact(ctx.agencyId, existing.id, had, Boolean(account));
        }
      }
      if (next.contact_checked !== undefined) next.contact_checked = null;
      if (next.old_contact_untold !== undefined) next.old_contact_untold = null;
      // A safety hold turns discreet notifications on. Lifting it leaves them on until the member or staff turn them off.
      if (next.safety_hold === true && existing?.safety_hold !== true) next.discreet_notices = true;
      // A service a minor consented to alone names the law staff relied on (PORT-068). Asked of a person, when the tick or the law is set.
      if (!ctx.system && (next.is_minor_consent === true && existing?.is_minor_consent !== true || next.minor_consent_law && next.minor_consent_law !== existing?.minor_consent_law)) {
        const law = String(next.minor_consent_law ?? existing?.minor_consent_law ?? ''); const born = String(next.date_of_birth ?? existing?.date_of_birth ?? '').slice(0, 10);
        if (!law) throw fieldError('minor_consent_law', 'Choose the law the member consented under.');
        if (!born) throw fieldError('minor_consent_law', 'Enter the date of birth first.');
        const age = ageOn(born, await todayAt(ctx.query, ctx.agencyId))!;
        if (age >= 18) throw fieldError('is_minor_consent', 'This member is 18 or older: minor consent is for a member under 18.');
        if (age < 12 && !['fc6925', 'fc6928'].includes(law)) throw fieldError('minor_consent_law', 'This law applies from age 12.');
      }
      // Emancipation and consent to own care are facts about a minor: they are not put on an adult.
      if (!ctx.system && (next.emancipated_basis && next.emancipated_basis !== existing?.emancipated_basis || next.lives_apart_self_supporting === true && existing?.lives_apart_self_supporting !== true)) {
        const born = String(next.date_of_birth ?? existing?.date_of_birth ?? '').slice(0, 10); const today = await todayAt(ctx.query, ctx.agencyId);
        const field = next.emancipated_basis && next.emancipated_basis !== existing?.emancipated_basis ? 'emancipated_basis' : 'lives_apart_self_supporting';
        if (!born) throw fieldError(field, 'Enter the date of birth first.');
        if (born <= `${Number(today.slice(0, 4)) - 18}${today.slice(4)}`) throw fieldError(field, 'This member is 18 or older: an adult needs no emancipation or consent of this kind.');
        if (field === 'lives_apart_self_supporting' && born > `${Number(today.slice(0, 4)) - 15}${today.slice(4)}`) throw fieldError(field, 'This applies from age 15.');
      }
      // Lifting a safety hold opens the member's address and messages again: it takes its own permission.
      // Placing or lifting a hold has a named user (the audit log) and a reason (MEMB-064).
      if (!ctx.system && Boolean(existing?.safety_hold) !== Boolean(next.safety_hold) && (!String(next.safety_hold_reason ?? '').trim() || next.safety_hold_reason === existing?.safety_hold_reason)) throw fieldError('safety_hold_reason', `Reason is required when a safety hold is ${next.safety_hold ? 'placed' : 'lifted'}.`);
      // Without the mark the address stands on the record for everybody, so taking the mark off needs the permission to see it.
      if (!ctx.system && existing?.confidential_address === true && next.confidential_address !== undefined && next.confidential_address !== true) { const [may] = await ctx.query<{ ok: boolean }>(`select held_permissions(m.agency_id, m.user_id) && array[$3, '*'] as ok from membership m where m.agency_id = $1 and m.user_id = $2 and m.status = 'active'`, [ctx.agencyId, ctx.userId, REVEAL]); if (!may?.ok) throw fieldError('confidential_address', 'Your role cannot take this mark off, because the address would show to everybody. Ask whoever may see confidential addresses.'); }
      if (existing?.safety_hold === true && next.safety_hold === false && !(next as Record<symbol, unknown>)[Symbol.for('supportsync.system_write')]) { const [may] = await ctx.query<{ ok: boolean }>(`select 'safety.lift_hold' = any(held_permissions(m.agency_id, m.user_id)) as ok from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.user_id = $2 and m.status = 'active'`, [ctx.agencyId, ctx.userId]); if (!may?.ok) throw badRequest('Your role does not allow you to lift a safety hold. Ask a supervisor or a safety administrator.'); }
      // Whose record is watched is decided by the privacy officer, who is told about each opening (security/signals.ts).
      // A confidential address or number says why, and keeps who marked it and when.
      const marks = (['confidential_address', 'confidential_phone'] as const).filter((k) => next[k] === true && existing?.[k] !== true);
      if (marks.length) {
        if (!ctx.system && !String(next.confidential_reason ?? existing?.confidential_reason ?? '').trim()) throw fieldError('confidential_reason', 'Say who asked for it to be confidential. Do not ask the member why.');
        next.confidential_by = ctx.system ? null : ctx.userId;
        next.confidential_on = await todayAt(ctx.query, ctx.agencyId);
      } else if ((next.confidential_address ?? existing?.confidential_address) !== true && (next.confidential_phone ?? existing?.confidential_phone) !== true && (existing?.confidential_address === true || existing?.confidential_phone === true)) {
        next.confidential_reason = null; next.confidential_by = null; next.confidential_on = null;
      }
      // A confidential address needs the address that stands for it (COMP-154).
      if (!ctx.system && marks.includes('confidential_address') && !String(next.mailing_street ?? existing?.mailing_street ?? '').trim()) throw fieldError('mailing_street', 'Enter the substitute mailing address used in place of the confidential one.');
      // "Unsafe to text" is the member's word: texts are not turned back on over it (COMP-162).
      if (!ctx.system && next.ok_text === true && existing?.ok_text !== true && (next.unsafe_to_text ?? existing?.unsafe_to_text) === true) throw fieldError('ok_text', 'The member said it isn’t safe to text them. If they now say it is, change “Unsafe to text” first.');
      // Declining an email is an answer: the address is cleared and nothing is sent by email.
      if (next.email_declined === true) { next.email = null; next.ok_email = false; }
      else if (typeof next.email === 'string' && next.email && existing?.email_declined === true && next.email_declined === undefined) next.email_declined = false;
      // A person who makes a member inactive or records a death says why or how it is known.
      if (next.status === 'inactive' && existing?.status !== 'inactive') {
        if (!ctx.system && !next.inactive_reason) throw fieldError('inactive_reason', 'Choose why the member is inactive.');
        next.inactive_on ??= await todayAt(ctx.query, ctx.agencyId);
      } else if (next.status !== undefined && next.status !== 'inactive' && existing?.status === 'inactive') { next.inactive_reason = null; next.inactive_on = null; }
      if (!ctx.system && next.date_of_death && !existing?.date_of_death && !(next.death_source ?? existing?.death_source)) throw fieldError('death_source', 'How the agency learned of the death is required.');
      // The date of death and the status say the same thing. Taking a wrong date away brings the member and their reminders back.
      if (next.date_of_death && !existing?.date_of_death) next.status = 'deceased';
      else if (next.date_of_death === null && existing?.date_of_death) { if ((next.status ?? existing.status) === 'deceased') next.status = 'active'; next.death_source = null; next.reminders_exempt = false; }
      else if (!ctx.system && next.status === 'deceased' && existing?.status !== 'deceased' && !(next.date_of_death ?? existing?.date_of_death)) throw fieldError('date_of_death', 'Give the date of death.');
      if (typeof next.date_of_birth === 'string' && next.date_of_birth > (await todayAt(ctx.query, ctx.agencyId))) throw badRequest('Date of birth cannot be in the future.');
      if (typeof next.date_of_death === 'string' && typeof next.date_of_birth === 'string' && next.date_of_death < next.date_of_birth) throw badRequest('Date of death cannot be before the date of birth.');
    },
    // A hold that is lifted or set again starts over: nobody is set apart from it until somebody says so again.
    afterSave: async (ctx, saved, existing) => {
      if (saved.safety_hold === true && existing?.safety_hold !== true && ctx.userId) await ctx.query(HOLD_DAY_SQL, [ctx.agencyId, ctx.userId, saved.id, await todayAt(ctx.query, ctx.agencyId), now()]);
      if (existing && Boolean(existing.safety_hold) !== Boolean(saved.safety_hold)) await ctx.query(`update o_member_contact set outside_safety_hold = false, outside_safety_hold_reason = null, outside_safety_hold_on = null, outside_safety_hold_by = null where agency_id = $1 and member_id = $2 and outside_safety_hold`, [ctx.agencyId, saved.id]);
    },
  },
});

defineObject({
  key: 'member_contact', label: 'Family or helper', plural: 'Family and helpers', group: 'care', icon: 'usergroup-add', hidden: true, phi: true,
  description: 'Emergency contacts, guardians and representatives',
  nameTemplate: '{first_name} {last_name}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), text('first_name', 'First name', { required: true }), text('last_name', 'Last name', { required: true }),
    pick('relationship', 'Relationship', 'relationship'), phone('phone', 'Phone'), email('email', 'Email'), pick('language', 'Language', 'language'),
    bool('is_emergency', 'Emergency contact'), pick('emergency_order', 'Called in an emergency', 'emergency_order'), bool('is_guardian', 'Legal guardian'), bool('lives_with', 'Lives with member'), bool('is_guarantor', 'Guarantor', { help: 'Financially responsible person. Statements are addressed to them. Medi-Cal members aren’t billed.' }), bool('is_primary_guarantor', 'Primary guarantor', { visibleWhen: { field: 'is_guarantor', in: ['true'] } }), bool('is_next_of_kin', 'Next of kin'), bool('is_primary_contact', 'Primary family contact'), ref('linked_member_id', 'Their own member record', 'member'), ...apart(HOUSEHOLD, address()),
    bool('may_discuss', 'OK to discuss care with them', { help: 'Needs a signed permission on file.' }), bool('may_schedule', 'May make appointments'), bool('may_receive_messages', 'May receive messages'), bool('may_sign', 'May sign'),
    text('authority_basis', 'Authority basis', { }), pick('authority_covers', 'What the document covers', 'authority_covers', { help: 'For a power of attorney, check the document.' }), date('authority_verified_on', 'Authority checked on', { readOnly: true }), user('authority_verified_by', 'Checked by', { readOnly: true }),
    ref('authority_document_id', 'Authority document', 'document'), date('authority_document_on', 'Document date'),
    // While a safety hold is on, a helper is covered by it unless a named person set them apart with a reason (set_outside_safety_hold). Emptied when the hold is lifted or set again.
    bool('outside_safety_hold', 'Not covered by the safety hold', { readOnly: true }), text('outside_safety_hold_reason', 'Reason not covered', { readOnly: true, sensitive: true }),
    date('outside_safety_hold_on', 'Set apart on', { readOnly: true }), user('outside_safety_hold_by', 'Set apart by', { readOnly: true }),
    date('valid_from', 'Valid from'), date('valid_until', 'Valid until'), date('revoked_on', 'Revoked date'), area('notes', 'Notes'),
  ],
  sections: [
    // What is needed to add somebody stands first; the rest is folded.
    { key: 'main', label: 'Person', columns: 2, fields: ['member_id', 'first_name', 'last_name', 'relationship', 'phone', 'may_discuss'] },
    { key: 'more', label: 'More about them', columns: 2, collapsed: true, fields: ['email', 'language', 'is_emergency', 'emergency_order', 'is_primary_contact', 'is_next_of_kin', 'lives_with', 'is_guarantor', 'is_primary_guarantor', 'linked_member_id'] },
    { key: 'address', label: 'Address', columns: 3, collapsed: true, fields: addressKeys() },
    { key: 'authority', label: 'Authority', columns: 2, collapsed: true, fields: ['is_guardian', 'may_schedule', 'may_receive_messages', 'may_sign', 'authority_basis', 'authority_covers', 'authority_verified_on', 'authority_verified_by', 'authority_document_id', 'authority_document_on', 'valid_from', 'valid_until', 'revoked_on', 'notes'] },
  ],
  hooks: {
    // A check of authority is about one paper with its dates: when any of them changes, nobody has checked it (check_authority sets it again).
    beforeSave: async (ctx, next, existing) => {
      // Who is called first and who second: an order belongs to an emergency contact, and only one person holds each. Whoever held it takes this person's earlier place.
      if (next.is_emergency === false) next.emergency_order = null;
      else if (next.emergency_order) {
        next.is_emergency = true;
        await ctx.query(`update o_member_contact set emergency_order = $4 where agency_id = $1 and member_id = $2 and emergency_order = $5 and id is distinct from $3`, [ctx.agencyId, next.member_id ?? existing?.member_id, existing?.id ?? null, existing?.emergency_order ?? null, next.emergency_order]);
      }
      // One primary guarantor for each member (MEMB-047): naming another takes the flag off the earlier one.
      if (next.is_primary_guarantor) await ctx.query(`update o_member_contact set is_primary_guarantor = false where agency_id = $1 and member_id = $2 and is_primary_guarantor and id is distinct from $3`, [ctx.agencyId, next.member_id ?? existing?.member_id, existing?.id ?? null]);
      if (!existing || next.authority_verified_on !== existing.authority_verified_on && next.authority_verified_on) return;
      const day = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v ?? '')).slice(0, 10);
      const changed = ['authority_basis', 'authority_covers', 'authority_document_id', 'authority_document_on', 'valid_from', 'valid_until', 'may_sign', 'is_guardian'].some((k) => k in next && day(next[k]) !== day(existing[k]));
      if (changed) { next.authority_verified_on = null; next.authority_verified_by = null; }
    },
  },
  listColumns: ['first_name', 'last_name', 'relationship', 'phone', 'is_emergency', 'is_guardian', 'may_discuss', 'valid_until'],
});

// Another place to reach the member: a relative's, a shelter, a friend's. Each says whose it is and whether calls and texts are allowed.
defineObject({
  key: 'member_address', label: 'Other address', plural: 'Other addresses', group: 'care', icon: 'environment', hidden: true, phi: true,
  description: 'Other places the member can be reached',
  nameTemplate: '{contact_name}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), ref('contact_id', 'Family or helper', 'member_contact'), text('contact_name', 'Contact person or place name', { maxLength: 160 }), pick('relationship', 'Relationship', 'relationship'),
    ...apart('confidential', address()), phone('phone', 'Phone'), bool('ok_call', 'OK to call'), bool('ok_voicemail', 'OK to leave voicemail'), bool('ok_text', 'OK to text'), bool('confidential', 'Confidential'), date('used_from', 'Used from'), date('used_until', 'Used until'), area('notes', 'Notes'),
  ],
  sections: [{ key: 'main', label: 'Other address', columns: 2, fields: ['member_id', 'contact_id', 'contact_name', 'relationship', 'phone', 'ok_call', 'ok_voicemail', 'ok_text', 'confidential', 'used_from', 'used_until', 'notes'] }, { key: 'address', label: 'Address', columns: 3, fields: addressKeys() }],
  listColumns: ['contact_name', 'confidential', 'phone', 'ok_call', 'used_until', 'relationship', 'city'],
  // A person the member stays with is already in Family and helpers: the name, relationship and phone come from there.
  hooks: {
    beforeSave: async (ctx, next, existing) => {
      const contact = (next.contact_id === undefined ? existing?.contact_id : next.contact_id) as string | null | undefined;
      const from_ = (next.used_from === undefined ? existing?.used_from : next.used_from) as string | null | undefined; const until = (next.used_until === undefined ? existing?.used_until : next.used_until) as string | null | undefined;
      if (from_ && until && String(until) < String(from_)) throw fieldError('used_until', 'Used until cannot be before Used from.');
      if (!contact) { if (!String(next.contact_name ?? existing?.contact_name ?? '').trim()) throw badRequest('Name the person or place, or choose a family member or helper.'); return; }
      const [from] = await ctx.query<{ first_name: string; last_name: string; relationship: string | null; phone: string | null }>(`select first_name, last_name, relationship, phone from o_member_contact where agency_id = $1 and id = $2 and deleted_at is null`, [ctx.agencyId, contact]);
      if (from) Object.assign(next, { contact_name: `${from.first_name} ${from.last_name}`, relationship: from.relationship, phone: from.phone });
    },
  },
});

defineObject({
  key: 'member_group', label: 'Group', plural: 'Groups', group: 'care', icon: 'usergroup-add', hidden: true, everyoneViews: true, nameField: 'name', description: 'Named lists of members, contacts, leads or organizations', route: '/member-groups',
  fields: [text('name', 'Name', { required: true, searchable: true, maxLength: 120 }), area('description', 'Description'), pick('of_object', 'Group of', 'member_group_of', { required: true, default: 'member' }), pick('kind', 'Records are added', 'member_group_kind', { required: true, default: 'picked' }), bool('shared', 'Shared with all staff', { default: false }), json('filters', 'Rules'), text('match', 'Match', { maxLength: 3 })],
  sections: [{ key: 'main', label: 'Group', columns: 2, fields: ['name', 'of_object', 'kind', 'shared', 'description'] }], listColumns: ['name', 'of_object', 'kind', 'shared'], defaultSort: { field: 'name', dir: 'asc' },
  // A group is there only for whoever may see what it is of.
  ownAccessRule: true, rowFilter: (ctx, p) => `(t.shared or t.created_by = ${p(ctx.user.id)}) and coalesce(t.of_object, 'member') = any(${p(['member', 'contact', 'lead', 'organization'].filter((o) => ctx.can(`${o}.view`)))}::text[])`,
});

defineObject({
  key: 'coverage', label: 'Coverage', plural: 'Coverage', items: 'Coverages', group: 'care', icon: 'insurance', hidden: true, phi: true,
  description: 'Member insurance coverage',
  nameTemplate: '{member_number_text} {plan_name}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), ref('payer_id', 'Payer', 'payer', { required: true }),
    text('plan_name', 'Plan name'), text('member_number_text', 'Member ID', { searchable: true, sealed: true }), text('group_number', 'Group number'),
    num('rank', 'Payer order', { default: 1, min: 1, max: 5 }),
    date('effective_date', 'Effective date', { }), date('end_date', 'End date'), text('end_reason', 'End reason', { maxLength: 200 }),
    text('aid_code', 'Medi-Cal aid code'), pick('county', 'County of responsibility', 'county_ca'), money('share_of_cost', 'Share of cost'),
    bool('other_health_coverage', 'Other health coverage'), text('ohc_code', 'Other health coverage code', { maxLength: 4 }), bool('medicare_dual', 'Medicare dual eligible'),
    text('subscriber_name', 'Subscriber', { help: 'First name, then last name, as on the insurance card. Leave empty when the member is the subscriber.' }), pick('subscriber_relationship', 'Relationship to subscriber', 'relationship'), date('subscriber_date_of_birth', 'Subscriber date of birth'), pick('subscriber_sex', 'Subscriber sex', 'sex_at_birth'), phone('subscriber_phone', 'Subscriber phone'), text('subscriber_address', 'Subscriber address'),
    // What the member owes and what a payer confirmed, each with its source and date in `payer_facts` (eligibility/service.ts).
    bool('no_copay', 'No copay'), money('copay', 'Copay', { min: 0 }), money('deductible', 'Deductible', { min: 0 }), num('coinsurance_pct', 'Coinsurance (%)', { min: 0, max: 100 }), date('card_issue_date', 'Medi-Cal card issue date'), text('managed_care_plan', 'Managed care plan'),
    date('state_verified_on', 'State eligibility verified', { readOnly: true }), date('plan_verified_on', 'Plan enrollment verified', { readOnly: true }), json('payer_facts', 'Values from the payer', { readOnly: true }), bool('imported_unverified', 'Imported, not verified', { readOnly: true }),
    date('part_a_start', 'Part A start'), date('part_a_end', 'Part A end'), date('part_b_start', 'Part B start'), date('part_b_end', 'Part B end'), text('advantage_plan', 'Medicare Advantage plan'), text('advantage_contract', 'Advantage contract number'), date('advantage_start', 'Advantage plan start'), date('advantage_end', 'Advantage plan end'), text('part_d_plan', 'Part D plan'), date('qmb_from', 'QMB from'), date('qmb_to', 'QMB to'), bool('medicare_secondary', 'Another payer is primary to Medicare'), json('msp_answers', 'Medicare Secondary Payer answers', { readOnly: true }), date('msp_answered_on', 'Medicare Secondary Payer questions answered', { readOnly: true }),
    date('last_verified_on', 'Last verified date', { readOnly: true }), text('last_verified_result', 'Last verification result', { readOnly: true }),
    // A verification from before the first check here (a prior system). It still proves its month when a later check has taken its place.
    date('verified_before_on', 'Earlier verified date', { readOnly: true }), text('verified_before_result', 'Earlier verification result', { readOnly: true }), ref('last_check_id', 'Last eligibility check', 'eligibility_check', { readOnly: true }),
    text('rx_bin', 'Rx BIN', { maxLength: 6 }), text('rx_pcn', 'Rx PCN', { maxLength: 20 }), text('rx_group', 'Rx group', { maxLength: 20 }),
    ref('card_front_id', 'Card front', 'document', { readOnly: true }), ref('card_back_id', 'Card back', 'document', { readOnly: true }), date('card_taken_on', 'Card photo date', { readOnly: true }),
    pick('status', 'Status', 'active_status', { default: 'active' }), area('notes', 'Notes'),
  ],
  sections: [
    { key: 'main', label: 'Coverage', columns: 2, fields: ['member_id', 'payer_id', 'plan_name', 'member_number_text', 'group_number', 'rank', 'effective_date', 'end_date', 'end_reason', 'status'] },
    { key: 'medi_cal', label: 'Medi-Cal details', columns: 2, fields: ['aid_code', 'county', 'managed_care_plan', 'card_issue_date', 'share_of_cost', 'other_health_coverage', 'ohc_code', 'medicare_dual', 'state_verified_on', 'plan_verified_on'] },
    { key: 'medicare', label: 'Medicare details', columns: 2, collapsed: true, fields: ['part_a_start', 'part_a_end', 'part_b_start', 'part_b_end', 'advantage_plan', 'advantage_contract', 'advantage_start', 'advantage_end', 'part_d_plan', 'medicare_secondary', 'qmb_from', 'qmb_to'] },
    { key: 'cost', label: 'Member cost', columns: 2, collapsed: true, fields: ['no_copay', 'copay', 'deductible', 'coinsurance_pct'] },
    { key: 'subscriber', label: 'Subscriber', columns: 2, collapsed: true, fields: ['subscriber_name', 'subscriber_relationship', 'subscriber_date_of_birth', 'subscriber_sex', 'subscriber_phone', 'subscriber_address'] },
    { key: 'pharmacy', label: 'Pharmacy', columns: 3, collapsed: true, fields: ['rx_bin', 'rx_pcn', 'rx_group'] },
    { key: 'card', label: 'Insurance card', columns: 3, collapsed: true, fields: ['card_front_id', 'card_back_id', 'card_taken_on'] },
    { key: 'verify', label: 'Verification', columns: 2, fields: ['last_verified_on', 'last_verified_result', 'last_check_id', 'verified_before_on', 'verified_before_result', 'imported_unverified', 'notes'] },
  ],
  related: [{ object: 'eligibility_check', field: 'coverage_id', label: 'Eligibility checks' }, { object: 'service_line', field: 'coverage_id', label: 'Charges' }, { object: 'claim', field: 'coverage_id' }],
  listColumns: ['member_id', 'payer_id', 'member_number_text', 'rank', 'effective_date', 'end_date', 'last_verified_on', 'last_verified_result', 'status'],
  hooks: {
    beforeSave: async (ctx, next, existing) => {
      await fillCoverage(ctx, next, existing);
      await coverageFits(ctx, next, existing);
      const start = (next.effective_date ?? existing?.effective_date) as string | undefined;
      const end = (next.end_date === undefined ? existing?.end_date : next.end_date) as string | null | undefined;
      if (start && end && end < start) throw badRequest('Coverage cannot end before it starts.');
      // Ending a coverage by hand says why (MEMB-040).
      if (!ctx.system && existing && end && !existing.end_date && !String(next.end_reason ?? '').trim()) throw fieldError('end_reason', 'Enter why the coverage ended.');
      // A value a person typed says so, beside the ones a payer confirmed.
      if (!ctx.system) { const typed = ['copay', 'deductible', 'coinsurance_pct', 'aid_code', 'county', 'share_of_cost', 'managed_care_plan', 'ohc_code', 'card_issue_date'].filter((k) => next[k] !== undefined && next[k] !== null && next[k] !== '' && String(next[k]) !== String(existing?.[k] ?? '')); if (typed.length) { const [d] = await ctx.query<{ on: string }>(`select to_char(agency_day($1::uuid, $2::timestamptz), 'YYYY-MM-DD') as "on"`, [ctx.agencyId, now().toISOString()]); next.payer_facts = { ...((existing?.payer_facts as Record<string, unknown> | null) ?? {}), ...Object.fromEntries(typed.map((k) => [k, { value: String(next[k]), source: `Entered by ${ctx.userName}`, on: d!.on, check_id: null }])) }; } }
    },
    beforeDelete: async (ctx, existing) => {
      const [used] = await ctx.query<{ what: string }>(`select 'an eligibility check' as what from o_eligibility_check where coverage_id = $1 and deleted_at is null union all select 'a claim' from o_claim where coverage_id = $1 and deleted_at is null union all select 'an authorization' from o_authorization where coverage_id = $1 and deleted_at is null union all select 'a charge' from o_service_line where coverage_id = $1 and deleted_at is null limit 1`, [existing.id]);
      if (used) throw badRequest(`This coverage is used by ${used.what} and can’t be deleted. End the coverage instead.`);
    },
  },
});

defineObject({
  // A check made for a restricted lead is as closed as the lead. Once the person is a member it is an ordinary check, which says nothing about a program, and loses the link to the lead.
  key: 'eligibility_check', taggable: true, noTagsFrom: ['evidence_document_id', 'corrects_id', 'previous_check_id'], aboutMemberOnly: (r) => Boolean(r.member_id), unsealed: ['idempotency_key', 'service_type', 'aid_code', 'county_code', 'reject_code', 'trace_number', 'transport_reference'], label: 'Eligibility check', plural: 'Eligibility checks', addOnly: true, noClone: true, group: 'billing', icon: 'file-search', numberPrefix: 'ELG', phi: true, route: '/eligibility',
  description: 'Eligibility checks (270/271)',
  nameField: 'number',
  fields: [
    ref('member_id', 'Member', 'member'), ref('lead_id', 'Lead', 'lead', { readOnly: true }), ref('payer_id', 'Payer', 'payer', { required: true }), ref('coverage_id', 'Coverage', 'coverage'),
    date('service_date', 'Date of service', { required: true }), date('service_date_to', 'Last date of service checked', { readOnly: true }), text('service_type', 'Service type code', { default: '30' }),
    pick('status', 'Result', 'eligibility_result', { readOnly: true }), pick('method', 'Check method', 'eligibility_method', { readOnly: true }),
    bool('active', 'Coverage active', { readOnly: true }), text('plan_name', 'Plan', { readOnly: true }), date('coverage_start', 'Coverage start', { readOnly: true }), date('coverage_end', 'Coverage end', { readOnly: true }),
    text('aid_code', 'Aid code', { readOnly: true }), text('county_code', 'County code', { readOnly: true }), money('share_of_cost', 'Share of cost', { readOnly: true }),
    text('pcp', 'Primary care provider', { readOnly: true }), text('other_coverage', 'Other coverage', { readOnly: true }),
    text('trace_number', 'Trace number', { readOnly: true }), text('reject_reason', 'Rejection reason', { readOnly: true, sealed: 'whole' }),
    area('request_x12', '270 request', { readOnly: true, sealed: 'file', seenWith: 'eligibility.messages' }), area('response_x12', '271 response', { readOnly: true, sealed: 'file', seenWith: 'eligibility.messages' }),
    { key: 'benefits', label: 'Benefit details', type: 'json', readOnly: true },
    user('run_by', 'Run by', { readOnly: true }), text('scheduled_by', 'Scheduled check, approved by', { readOnly: true }), user('route_approved_by', 'Route approved by', { readOnly: true }), datetime('run_at', 'Run date', { readOnly: true }), text('evidence_note', 'Evidence note', { readOnly: true }),
    text('evidence_reference', 'Evidence reference', { readOnly: true }), ref('evidence_document_id', 'Evidence file', 'document', { readOnly: true }), ref('corrects_id', 'Corrects', 'eligibility_check', { readOnly: true }), text('correction_reason', 'Reason for the correction', { readOnly: true }), ref('replaced_by_id', 'Corrected by', 'eligibility_check', { readOnly: true }), text('headline', 'Summary', { readOnly: true }), text('managed_care_plan', 'Managed care plan', { readOnly: true }),
    bool('medicare', 'Medicare', { readOnly: true }), bool('test_check', 'Test check', { readOnly: true }), bool('has_changes', 'Changed', { readOnly: true }), text('change_summary', 'Changes', { readOnly: true }),
    { key: 'changes', label: 'Changes', type: 'json', readOnly: true, sealed: 'whole' }, { key: 'parsed', label: 'Response details', type: 'json', readOnly: true, sealed: 'whole' }, { key: 'summary', label: 'Response summary', type: 'json', readOnly: true, sealed: 'whole' },
    ref('previous_check_id', 'Previous check', 'eligibility_check', { readOnly: true }), ref('batch_id', 'Batch', 'eligibility_batch', { readOnly: true }), ref('task_id', 'Follow-up task', 'task', { readOnly: true }),
    text('idempotency_key', 'Idempotency key', { readOnly: true }), num('attempts', 'Attempts', { readOnly: true }), num('duration_ms', 'Duration (ms)', { readOnly: true }), text('subscriber_id_sent', 'Subscriber ID sent', { readOnly: true, sealed: 'whole' }),
    text('transport_reference', 'Transport reference', { readOnly: true }), text('reject_code', 'Rejection code', { readOnly: true }), text('reject_fix', 'Recommended action', { readOnly: true }), text('run_reason', 'Run reason', { readOnly: true }),
  ],
  sections: [
    { key: 'main', label: 'Check', columns: 2, fields: ['number', 'member_id', 'payer_id', 'coverage_id', 'service_date', 'service_type', 'method', 'run_by', 'scheduled_by', 'route_approved_by', 'run_at'] },
    { key: 'result', label: 'Result', columns: 2, fields: ['status', 'headline', 'active', 'plan_name', 'managed_care_plan', 'coverage_start', 'coverage_end', 'aid_code', 'county_code', 'share_of_cost', 'pcp', 'other_coverage', 'medicare', 'has_changes', 'change_summary', 'previous_check_id', 'task_id', 'trace_number', 'reject_reason', 'reject_fix', 'evidence_note', 'evidence_reference'] },
    { key: 'raw', label: 'Messages', columns: 1, collapsed: true, fields: ['request_x12', 'response_x12'] },
  ],
  listColumns: ['member_id', 'payer_id', 'status', 'service_date', 'run_at', 'run_by'], defaultSort: { field: 'run_at', dir: 'desc' },
  hooks: {
    // A check is evidence: it is added, never changed or removed. A wrong one recorded by hand gets a correction beside it.
    // It is about a member, or about a lead who may become one: then it goes along when the lead is converted.
    beforeSave: (ctx, next, existing) => {
      if (existing && !ctx.system && Object.keys(next).length) throw badRequest('A check cannot be changed. Record a correction, or run it again.');
      if (!(next.member_id ?? existing?.member_id) && !(next.lead_id ?? existing?.lead_id)) throw badRequest('Member is required.');
    },
    beforeDelete: () => { throw badRequest('A check is kept as evidence and cannot be deleted.'); },
  },
});

defineObject({
  key: 'referral', taggable: true, label: 'Incoming referral', plural: 'Incoming referrals', group: 'care', icon: 'inbox', numberPrefix: 'REF', phi: true, stageField: 'status', dateField: 'received_at',
  description: 'Inbound referrals',
  nameTemplate: '{number} {person_last_name} {person_first_name}',
  fields: [
    pick('direction', 'Direction', 'referral_direction', { default: 'in', required: true }), pick('status', 'Status', 'referral_status', { default: 'new', required: true }),
    date('status_date', 'Status since', { readOnly: true }), datetime('status_reminded_at', 'Status reminder sent', { readOnly: true }),
    pick('urgency', 'Urgency', 'referral_urgency', { quickAdd: true, default: 'routine', help: 'The plan decides a routine request within 5 working days and an expedited one within 72 hours.' }), ref('program_id', 'Program', 'program', { quickAdd: true, required: true }), ref('payer_id', 'Payer', 'payer'),
    datetime('received_at', 'Date received', { quickAdd: true, required: true, default: '$now', dates: 'not_future' }), date('referral_date', 'Referral date', { dates: 'not_future' }),
    pick('origin', 'Origin', 'referral_origin', { quickAdd: true }), ref('source_organization_id', 'Referring organization', 'organization', { quickAdd: true }), ref('source_contact_id', 'Referring contact', 'contact'),
    text('referrer_name', 'Referrer name'), text('referrer_title', 'Referrer title'), text('referrer_npi', 'Organization NPI', { format: 'npi' }), phone('referrer_phone', 'Referrer phone'), email('referrer_email', 'Referrer email'), text('referrer_relationship', 'Referrer relationship'),
    /** The conversation it was made from. Not on a form: a sensitive tag of the conversation comes along (engine, inheritedTags). */ ref('conversation_id', 'From conversation', 'conversation'), ref('member_id', 'Member', 'member'), /** On a form somebody fills in, the person needs a name or is a member on file. What arrives from outside may lack it. */ text('person_first_name', 'First name', { quickAdd: true, searchable: true, requiredWhen: [{ field: 'member_id', set: false }] }), text('person_last_name', 'Last name', { quickAdd: true, searchable: true, requiredWhen: [{ field: 'member_id', set: false }] }),
    date('person_dob', 'Date of birth', { quickAdd: true }), text('person_cin', 'Medi-Cal ID (CIN)', { quickAdd: true, format: 'cin', searchable: true, sealed: true }), phone('person_phone', 'Phone', { quickAdd: true }), bool('person_phone_unknown', 'Phone unknown', { help: 'Answer Yes when the person has no number on file. The state form then prints 0000000000 in its place.' }), text('person_address', 'Address'), pick('person_county', 'County', 'county_ca'), pick('person_language', 'Language', 'language'),
    multi('populations', 'ECM populations of focus', 'ecm_population'), area('reason', 'Referral reason'), multi('reasons', 'Reason categories', 'referral_reason'), area('needs', 'Needs'), area('other_programs', 'Other programs', { }),
    // The checklist and the answers about other programs are written only by their own actions (modules/intake/criteria.ts).
    json('not_same_ids', 'Members marked as different people', { readOnly: true }), json('criteria_ticks', 'Eligibility checkboxes', { readOnly: true }), json('criteria_decisions', 'Eligibility decisions', { readOnly: true }), json('criteria_locked', 'Checklist locked', { readOnly: true }),
    json('criteria_history', 'Earlier reviews', { readOnly: true }), json('program_criteria', 'Program eligibility marks', { readOnly: true }), json('program_eligibility_override', 'Program eligibility override', { readOnly: true }), json('other_program_answers', 'Other program answers', { readOnly: true }),
    multi('populations_met', 'Populations met on the checklist', 'ecm_population', { readOnly: true }),
    text('preferred_provider', 'ECM provider the member prefers'), pick('service_key', 'Service', 'plan_service', { help: 'One referral is for one service, because the plan decides and follows each service on its own.' }), ref('same_request_id', 'Same request as', 'referral', { readOnly: true }), pick('referrer_contracted', 'Referrer has a contract with the plan', 'yes_no_unsure', { help: 'Some plans have one referral form for their contracted providers and another for everybody else.' }),
    pick('referrer_recommends_self', 'Referrer recommends itself as ECM provider', 'yes_no_unsure'),
    pick('member_aware', 'Member aware', 'yes_no_unsure'), pick('member_agrees', 'Member agrees to the referral', 'yes_no_unsure', { help: 'The member’s own answer. A Community Supports referral form can’t be made final without a yes.' }), date('member_agreed_on', 'Date of the member’s answer'), pick('guardian_consent', 'Guardian consent', 'yes_no_unsure'),
    user('backup_owner_id', 'Backup owner'), date('acknowledge_by', 'Acknowledgment due', { readOnly: true }), datetime('acknowledged_at', 'Acknowledgment date'), datetime('opened_at', 'First opened', { readOnly: true }), datetime('identity_confirmed_at', 'Identity confirmation date', { readOnly: true }), text('identity_confirmed_how', 'Identity confirmation method', { readOnly: true }), datetime('escalated_at', 'Escalation date', { readOnly: true }),
    date('decision_due', 'Decision due'), datetime('decided_at', 'Decision date', { readOnly: true }), text('decline_reason', 'Decline reason', { visibleWhen: { field: 'status', in: ['declined'] } }), pick('decision_outcome', 'Decision', 'decision_outcome', { readOnly: true }), num('waitlist_priority', 'Waitlist priority', { min: 1, max: 100, readOnly: true }), date('waitlisted_on', 'Put on the waitlist', { readOnly: true }),
    ref('episode_id', 'Episode', 'episode', { readOnly: true }), ref('duplicate_of_id', 'Duplicate of', 'referral', { visibleWhen: { field: 'status', in: ['duplicate'] } }),
    pick('loop_status', 'Referral status', 'referral_loop_status', { readOnly: true }), date('loop_status_date', 'Referral status date', { readOnly: true }), pick('loop_closure_reason', 'Closure reason', 'referral_loop_closure', { readOnly: true }), datetime('stale_since', 'Needs follow-up since', { readOnly: true }), text('plan_reference', 'Plan reference'),
    pick('referral_type', 'Referral type', 'referral_type'), pick('arrived_by', 'How it arrived', 'referral_arrival'), pick('referrer_kind', 'Referring individual relationship', 'referrer_kind'), bool('referrer_ecm_provider', 'Referrer is an ECM provider'), bool('needs_authorization', 'Plan must authorize', { default: true }), ref('re_referral_of_id', 'New referral after', 'referral'),
    area('notes', 'Notes'),
  ],
  sections: [
    { key: 'person', label: 'Referred person', columns: 3, fields: ['member_id', 'person_first_name', 'person_last_name', 'person_dob', 'person_cin', 'person_phone', 'person_phone_unknown', 'person_address', 'person_county', 'person_language', 'member_aware', 'member_agrees', 'member_agreed_on', 'guardian_consent', 'preferred_provider', 'referrer_recommends_self'] },
    { key: 'main', label: 'Referral', columns: 3, fields: ['number', 'status', 'status_date', 'urgency', 'direction', 'program_id', 'service_key', 'same_request_id', 'payer_id', 'received_at', 'referral_date', 'owner_id', 'backup_owner_id'] },
    { key: 'source', label: 'Referral source', columns: 3, fields: ['origin', 'source_organization_id', 'source_contact_id', 'referrer_name', 'referrer_title', 'referrer_npi', 'referrer_phone', 'referrer_email', 'referrer_relationship', 'referrer_contracted'] },
    { key: 'why', label: 'Reason', columns: 1, fields: ['populations', 'reasons', 'reason', 'needs', 'other_programs'] },
    { key: 'clock', label: 'Deadlines', columns: 3, fields: ['acknowledge_by', 'acknowledged_at', 'decision_due', 'decided_at', 'decline_reason', 'duplicate_of_id', 'episode_id'] },
    { key: 'loop', label: 'Referral status', columns: 3, fields: ['referral_type', 'referrer_kind', 'referrer_ecm_provider', 'needs_authorization', 're_referral_of_id', 'loop_status', 'loop_status_date', 'loop_closure_reason', 'plan_reference', 'notes'] },
  ],
  listColumns: ['number', 'person_last_name', 'person_first_name', 'program_id', 'status', 'urgency', 'received_at', 'origin', 'source_organization_id', 'owner_id', 'decision_due'],
  hooks: {
    // Every referral has an owner, a backup and its clocks from the moment it arrives (flow step a_inbox), and is
    // accepted only with the intake checks done (phase 2). See modules/intake/inbox.ts for the inbox actions.
    beforeSave: async (ctx, next, existing) => {
      const at = now();
      // A referral with a sensitive tag is given only to people approved for it.
      const may = !existing || next.owner_id !== undefined || next.backup_owner_id !== undefined ? await mayWork(ctx, next, existing) : null; checkOwners(ctx, next, existing, may); const fit = <T extends { user_id: string }>(all: T[]) => (may ? all.filter((p) => may.has(p.user_id)) : all);
      if (!existing) {
        if (!next.received_at || new Date(String(next.received_at)).getTime() > at.getTime()) next.received_at = at.toISOString();
        if (!next.owner_id || !next.backup_owner_id) {
          const [program] = next.program_id ? await ctx.query<{ intake: string[] | null; supervise: string[] | null }>(`select intake_role_ids as intake, supervisor_role_ids as supervise from o_program where agency_id = $1 and id = $2`, [ctx.agencyId, next.program_id]) : [];
          const people = fit(await ctx.query<{ user_id: string; open: number }>(
            `select w.user_id, (select count(*)::int from o_referral r where r.agency_id = $1 and r.owner_id = w.user_id and r.deleted_at is null and r.status in ('new','in_review','waiting')) as open
               from unnest($2::text[]) with ordinality w(user_id, n) order by 2, w.n`, [ctx.agencyId, (await holdersOf(ctx.agencyId, program?.intake?.length ? { ids: program.intake } : 'intake_coordinator')).map((h) => h.user_id)]));
          const supervisors = fit(await holdersOf(ctx.agencyId, program?.supervise?.length ? { ids: program.supervise } : 'supervisor'));
          // The intake coordinator with the fewest open referrals owns it; the next one (or a supervisor) is the backup.
          if (!next.owner_id && people[0]) next.owner_id = people[0].user_id;
          if (!next.backup_owner_id) next.backup_owner_id = people.find((p) => p.user_id !== next.owner_id)?.user_id ?? supervisors.find((p) => p.user_id !== next.owner_id)?.user_id ?? null;
        }
        // Without intake staff or supervisors the administrators hold it, so that a referral always has an owner and, where a second person works here, a backup.
        if (!next.owner_id || !next.backup_owner_id) { const admins = await holdersOf(ctx.agencyId, 'agency_admin'); next.owner_id ??= (fit(admins)[0] ?? admins[0])?.user_id ?? null; next.backup_owner_id ??= fit(admins).find((a) => a.user_id !== next.owner_id)?.user_id ?? null; }
        // Where nobody else can stand behind it, it is saved without a backup and an administrator is asked for one (PROG-043, modules/programs/case.ts).
        if (!next.acknowledge_by && next.payer_id) {
          const [payer] = await ctx.query<{ days: number | null }>(`select ack_window_days as days from o_payer where id = $1`, [next.payer_id]);
          if (payer?.days) next.acknowledge_by = addDays(dayIn(await zoneOf(ctx.query, ctx.agencyId), at), payer.days);
        }
      }
      // A service of another program never lands on the referral; a program with one service needs no choice.
      if (!existing || next.program_id !== undefined || next.service_key !== undefined) {
        const [p] = await ctx.query<{ type: string }>(`select type from o_program where id = $1 and agency_id = $2`, [next.program_id ?? existing?.program_id, ctx.agencyId]); const { planService, servicesOf } = await import('../modules/programs/services-list.js'); const list = servicesOf(p?.type); const has = next.service_key ?? (next.service_key === undefined ? existing?.service_key : null);
        if (!has && list.length === 1) next.service_key = list[0]!.key; else if (has && planService(has)?.program !== p?.type) { if (next.service_key) throw fieldError('service_key', 'This service belongs to another program.'); next.service_key = null; }
      }
      const status = next.status ?? existing?.status;
      if (status === 'converted' && existing?.status !== 'converted') {
        const merged = { ...(existing ?? {}), ...next } as RecordRow;
        const missing = missingElements(merged, await referralType(ctx.query, ctx.agencyId, merged));
        if (missing.length) throw badRequest(`The referral cannot be accepted yet. Record: ${missing.map((m) => m.label.toLowerCase()).join(', ')}.`);
        if (!merged.member_id) throw badRequest('The referral cannot be accepted until it is linked to a member. Use “Accept and open the case” on the referral, which creates or finds the member.');
      }
      if (status === 'declined' && !(next.decline_reason ?? existing?.decline_reason)) throw badRequest('Enter a reason for declining the referral.');
      // Every referral says since when it has had its status (SCRM-068); a stale one is measured from here (SCRM-069).
      if (!existing || status !== existing.status) { next.status_date = dayIn(await zoneOf(ctx.query, ctx.agencyId), at); next.status_reminded_at = null; }
      // A member the plan assigned, keyed by hand or from its file, is "Identified by the plan" (EXCH-082).
      if ((next.origin ?? existing?.origin) === 'plan_assignment_file' && !(next.referral_type ?? existing?.referral_type)) next.referral_type = 'plan';
      // An unknown phone is stored as the state standard asks (MEMB-085).
      if (next.person_phone_unknown === true && !(next.person_phone ?? existing?.person_phone)) next.person_phone = '0000000000';
      if (next.person_phone_unknown === false && existing?.person_phone === '0000000000' && next.person_phone === undefined) next.person_phone = null;
      // Somebody who comes back: the new referral names the earlier one, whichever way it arrived (PROG-123).
      const person = next.member_id ?? existing?.member_id;
      if (person && (!existing || next.member_id !== undefined) && !(next.re_referral_of_id ?? existing?.re_referral_of_id) && (next.direction ?? existing?.direction ?? 'in') === 'in') {
        const [earlier] = await ctx.query<{ id: string }>(`select r.id from o_referral r left join o_episode e on e.id = r.episode_id where r.agency_id = $1 and r.member_id = $2 and r.program_id = $3 and r.deleted_at is null and ($4::uuid is null or r.id <> $4) and (e.stage = 'closed' or r.status in ('declined', 'closed', 'withdrawn')) order by r.received_at desc limit 1`, [ctx.agencyId, person, next.program_id ?? existing?.program_id ?? null, existing?.id ?? null]); if (earlier) next.re_referral_of_id = earlier.id;
      }
      // The date of the decision has this one writer.
      if (['converted', 'declined', 'duplicate'].includes(String(status)) && status !== existing?.status && !next.decided_at && !existing?.decided_at) next.decided_at = at.toISOString();
      const received = new Date(String(next.received_at ?? existing?.received_at ?? at.toISOString()));
      if (next.decided_at && new Date(String(next.decided_at)).getTime() < received.getTime()) next.decided_at = received.toISOString();
    },
  },
  related: [{ object: 'task', field: 'referral_id' }, { object: 'outreach_attempt', field: 'referral_id', label: 'Outreach' }],
  defaultSort: { field: 'received_at', dir: 'desc' },
});

defineObject({
  key: 'episode', taggable: true, label: 'Episode', plural: 'Episodes', group: 'care', icon: 'solution', numberPrefix: 'EP', phi: true, stageField: 'stage', dateField: 'enrolled_on',
  description: 'Member enrollment in a program',
  nameTemplate: '{number}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), ref('program_id', 'Program', 'program', { required: true }), ref('payer_id', 'Payer', 'payer'), ref('site_id', 'Site', 'site'),
    ref('referral_id', 'Referral', 'referral'), ref('prior_episode_id', 'Earlier episode', 'episode'), /** The conversation it was made from. Not on a form: a sensitive tag of the conversation comes along (engine, inheritedTags). */ ref('conversation_id', 'From conversation', 'conversation'),
    pick('stage', 'Stage', 'episode_stage', { required: true, default: 'referral', ownControl: true }), pick('engagement_status', 'Engagement status', 'engagement_status'), date('engagement_status_date', 'Engagement status date'), pick('consent_basis', 'Consent to take part given by', 'participation_basis'), text('consent_basis_law', 'Legal basis', { maxLength: 200, requiredWhen: [{ field: 'consent_basis', in: ['minor_self', 'court_order'] }] }), datetime('assign_reminded_at', 'Reminded to assign', { readOnly: true }), text('engagement_reason', 'Reason for the engagement status', { maxLength: 300 }),
    multi('populations', 'ECM populations of focus', 'ecm_population'), pick('acuity', 'Acuity', 'priority'), date('acuity_set_on', 'Acuity set on', { readOnly: true }), text('acuity_reason', 'Reason for acuity level', { maxLength: 300 }), /** Written with the clinician's signature on our own assessment (tierToCase); an acuity set by hand takes it away. */ num('contact_days', 'Days between contacts', { min: 1, max: 365, readOnly: true, help: 'From how often to contact them, in the signed assessment.' }),
    // What a qualified reviewer has ascertained, apart from what the plan's file or the referral says (research CM-R05: blank means not ascertained).
    multi('populations_confirmed', 'Confirmed populations of focus', 'ecm_population'), area('populations_evidence', 'Population of focus evidence'), json('population_flags', 'State reporting flags', { readOnly: true }),
    user('populations_confirmed_by', 'Populations confirmed by', { readOnly: true }), date('populations_confirmed_on', 'Populations confirmed on', { readOnly: true }),
    user('care_manager_id', 'Lead care manager', { roles: ['care_manager', 'clinician', 'trainee', 'supervisor'] }), user('backup_care_manager_id', 'Backup care manager', { roles: ['care_manager', 'clinician', 'trainee', 'supervisor'] }), user('supervisor_id', 'Supervisor'),
    date('benefit_start_suggested', 'Suggested benefit start', { readOnly: true }), num('waitlist_priority', 'Waitlist priority', { min: 1, max: 100, readOnly: true }), date('waitlisted_on', 'Put on the waitlist', { readOnly: true }), date('assigned_on', 'Assignment date'), date('outreach_started_on', 'Outreach start date'), date('eligibility_verified_on', 'Eligibility verified date', { readOnly: true }), bool('hard_to_reach', 'Hard to reach', { }), num('outreach_in_person', 'In-person attempts', { readOnly: true }), num('outreach_attempts_required', 'Attempts required', { readOnly: true }), bool('outreach_minimum_met', 'Outreach minimum met', { readOnly: true }), date('enrolled_on', 'Enrollment date'), date('benefit_start', 'Benefit start date'), date('benefit_end', 'Benefit end date'),
    date('assessment_due', 'Assessment due date'), date('assessment_done', 'Assessment completion date'), date('care_plan_due', 'Care plan due date'), date('care_plan_done', 'Care plan completion date'),
    date('last_contact_on', 'Last contact date', { readOnly: true }), /** Days that a person or an import put, beside what follows from the records (modules/casework/case-facts.ts). */ date('prior_contact_on', 'Last contact in prior system'), date('next_contact_set', 'Next contact chosen by staff', { readOnly: true }), date('assessment_set', 'Assessment completion entered by staff', { readOnly: true }), date('care_plan_set', 'Care plan completion entered by staff', { readOnly: true }), date('outreach_started_set', 'Outreach start entered by staff', { readOnly: true }), date('next_contact_due', 'Next contact due date'), num('outreach_attempts', 'Outreach attempts', { readOnly: true, default: 0 }),
    date('closing_started_on', 'Closing start date'), date('closed_on', 'Closure date'), pick('closure_reason', 'Closure reason', 'closure_reason'), pick('disposition', 'Disposition', 'episode_disposition'), area('closure_notes', 'Closure notes'), user('closure_approved_by', 'Closure approved by'),
    // What the plan's return files ask for and nothing else on the case says (modules/exchange/outbound.ts).
    pick('not_enrolled_reason', 'Not enrolled because', 'not_enrolled_reason'), pick('cs_discontinue_code', 'Community Supports discontinuation reason', 'cs_discontinue'), pick('tr_household_code', 'Transitional Rent household', 'tr_household'), pick('tr_pof_code', 'Transitional Rent population of focus', 'tr_pof'),
    // Kept in step with the closing page, so the case, the workflow and the clocks can read them.
    date('planned_end_date', 'Planned end date', { readOnly: true }), text('closure_discussion', 'Closure discussion', { readOnly: true }), date('closure_discussed_on', 'Closure discussion date', { readOnly: true }), date('closure_plan_response_on', 'Plan response date', { readOnly: true }),
    // The one contracted service a case is for (a Community Supports service is a case of its own), what its return file calls the case's standing, and why the member qualifies.
    pick('service_key', 'Service', 'plan_service'), pick('cs_status', 'Community Supports status', 'cs_engagement', { readOnly: true }), area('qualification', 'Qualification evidence'),
    pick('prerelease_services', 'Received pre-release services', 'yes_no_unknown', { default: 'unknown' }), pick('sub_status', 'Sub-status', 'episode_sub_status'), text('sub_status_reason', 'Sub-status reason', { maxLength: 200 }), date('discontinuation_recommended_on', 'Discontinuation recommended on', { readOnly: true }), date('plan_notice_learned_on', 'Date plan notice received'),
    area('summary', 'Summary'),
    bool('sensitive', 'Sensitive episode', { help: 'Family members and helpers see it only if the member names them and signs a permission. Restricted notes and diagnoses make it sensitive automatically.' }),
    // Intake screening and the AB 133 answers, recorded by the workflow's steps (or here).
    date('exclusion_screened_on', 'Exclusion screening date'), date('initiating_visit_on', 'Initiating visit', { help: 'For Medicare care management: the visit at which the practitioner discussed the service.' }), user('enrollment_decided_by', 'Enrollment decided by', { readOnly: true }), date('enrollment_decided_on', 'Enrollment decided on', { readOnly: true }), bool('duplicative_program', 'Duplicative care management'), text('duplicative_program_name', 'Duplicative program'), text('dual_confirmation', 'Confirmed that ECM applies', { maxLength: 200, help: 'For a member with both Medicare and Medi-Cal: who at the plan confirmed it, and when.' }),
    text('consent_status', 'ASCMI consent', { readOnly: true }), date('consent_recorded_on', 'ASCMI consent recorded on', { readOnly: true }),
    bool('ab133_managed_care', 'AB 133 managed care enrollment'), bool('ab133_bh_services', 'AB 133 behavioral health services'), bool('ab133_ji_prerelease', 'AB 133 pre-release benefits'),
    // A change of care manager that starts on a later day: the day, and what was chosen for it (casework/assignment.ts).
    date('handover_on', 'Hand over on', { readOnly: true }), json('handover_plan', 'Planned handover', { readOnly: true }),
    ...caseloadFields, episodeCoverField,
  ],
  sections: [
    { key: 'main', label: 'Episode', columns: 3, fields: ['number', 'member_id', 'program_id', 'payer_id', 'site_id', 'stage', 'engagement_status', 'engagement_status_date', 'engagement_reason', 'consent_basis', 'consent_basis_law', 'acuity', 'acuity_reason', 'acuity_set_on', 'populations', 'service_key', 'cs_status', 'sub_status', 'sub_status_reason'] },
    { key: 'team', label: 'Team', columns: 3, fields: ['care_manager_id', 'backup_care_manager_id', 'supervisor_id', 'assigned_on'] },
    { key: 'dates', label: 'Key dates', columns: 3, fields: ['waitlisted_on', 'waitlist_priority', 'eligibility_verified_on', 'outreach_attempts_required', 'outreach_in_person', 'outreach_minimum_met', 'hard_to_reach', 'outreach_started_on', 'benefit_start_suggested', 'enrolled_on', 'benefit_start', 'benefit_end', 'assessment_due', 'assessment_done', 'care_plan_due', 'care_plan_done', 'last_contact_on', 'next_contact_due', 'outreach_attempts'] },
    { key: 'screening', label: 'Intake screening', columns: 3, fields: ['exclusion_screened_on', 'initiating_visit_on', 'duplicative_program', 'duplicative_program_name', 'dual_confirmation', 'enrollment_decided_by', 'enrollment_decided_on', 'qualification', 'prerelease_services', 'populations_confirmed', 'populations_evidence', 'populations_confirmed_by', 'populations_confirmed_on', 'ab133_managed_care', 'ab133_bh_services', 'ab133_ji_prerelease'] },
    { key: 'closure', label: 'Closure', columns: 3, fields: ['closing_started_on', 'planned_end_date', 'closed_on', 'closure_reason', 'disposition', 'closure_discussion', 'closure_discussed_on', 'closure_plan_response_on', 'closure_approved_by', 'discontinuation_recommended_on', 'plan_notice_learned_on', 'not_enrolled_reason', 'closure_notes'] },
    { key: 'plan_file', label: 'Community Supports return file', columns: 3, fields: ['cs_discontinue_code', 'tr_household_code', 'tr_pof_code'] },
    { key: 'links', label: 'Links', columns: 3, fields: ['referral_id', 'prior_episode_id', 'summary', 'sensitive'] },
  ],
  exportNeeds: { permission: 'episode.export_rows', when: 'true', message: 'Your role exports counts of the caseload, not its members. Use Export counts.' },
  listColumns: ['member_id', 'stage', 'engagement_status', 'attempts_by_method', 'last_contact', 'next_task', 'authorization_ends', 'authorization_days_left', 'member_language', 'member_flags', 'contact_overdue_days', 'care_manager_id', 'number', 'program_id'],
  related: [
    { object: 'outreach_attempt', field: 'episode_id', label: 'Outreach' }, { object: 'authorization', field: 'episode_id' }, { object: 'note', field: 'episode_id' }, { object: 'task', field: 'episode_id' },
    { object: 'care_plan', field: 'episode_id' }, { object: 'form_response', field: 'episode_id', label: 'Assessments and forms' }, { object: 'plan_form', field: 'episode_id', label: 'Plan forms' }, { object: 'consent', field: 'episode_id' },
    { object: 'referral', field: 'episode_id', label: 'Incoming referrals' }, { object: 'referral_out', field: 'episode_id', label: 'Outgoing referrals' }, { object: 'transition_event', field: 'episode_id', label: 'Transitions of care' }, { object: 'service_line', field: 'episode_id', label: 'Charges' },
  ],
  hooks: {
    beforeSave: async (ctx, next, existing) => {
      // A closed case is kept as it was. What comes later is an amendment with its reason (casework/amendments.ts).
      if (existing?.stage === 'closed' && !ctx.system && Object.keys(next).some((k) => k !== 'plan_notice_learned_on' && JSON.stringify(next[k] ?? null) !== JSON.stringify(existing[k] ?? null))) throw badRequest('This episode is closed. Use Add amendment.');
      if (!existing || next.member_id !== undefined) await fillEpisode(ctx, next, existing);
      // A member who returns: the new case knows the earlier one.
      if (!existing && !next.prior_episode_id && next.member_id && next.program_id) { const [prior] = await ctx.query<{ id: string }>(`select id from o_episode where agency_id = $1 and member_id = $2 and program_id = $3 and deleted_at is null and stage = 'closed' order by closed_on desc nulls last limit 1`, [ctx.agencyId, next.member_id, next.program_id]); if (prior) next.prior_episode_id = prior.id; }
      // A program with one service needs no choice. The Community Supports standing follows the stage, in the words of its return file.
      if (!existing || next.program_id !== undefined || next.stage !== undefined) {
        const [p] = await ctx.query<{ type: string }>(`select type from o_program where id = $1 and agency_id = $2`, [next.program_id ?? existing?.program_id, ctx.agencyId]); const { servicesOf } = await import('../modules/programs/services-list.js'); const list = servicesOf(p?.type);
        if (!(next.service_key ?? existing?.service_key) && list.length === 1) next.service_key = list[0]!.key;
        if (p?.type === 'cs') next.cs_status = ({ referral: 'pending', outreach: 'outreach', enrolled: 'delivering', closing: 'delivering', closed: 'discontinued' } as Record<string, string>)[String(next.stage ?? existing?.stage ?? 'referral')] ?? 'pending';
      }
      if (next.service_key) { const [p] = await ctx.query<{ type: string }>(`select type from o_program where id = $1 and agency_id = $2`, [next.program_id ?? existing?.program_id, ctx.agencyId]); const { planService } = await import('../modules/programs/services-list.js'); if (!ctx.system && next.service_key !== existing?.service_key && String(next.service_key).startsWith('dv_')) throw badRequest('This service can only be recorded on the county referral.'); if (p && planService(next.service_key)?.program !== p.type) throw badRequest('This service belongs to another program.'); }
      // Workforce: a person whose essential credential has expired under a blocking rule, or who has not finished a
      // training the agency made a condition of member work, is not given a case. A person assigns; an import does not ask.
      if (!ctx.system && next.care_manager_id && next.care_manager_id !== existing?.care_manager_id) {
        const { assertAssignable } = await import('../modules/workforce/checks.js');
        await assertAssignable(ctx.agencyId, String(next.care_manager_id));
      }
      // The lead's own supervisor (staff profile) supervises the case unless someone names another.
      const lead = next.care_manager_id ?? existing?.care_manager_id;
      if (lead && (next.care_manager_id !== undefined || !existing) && next.supervisor_id === undefined && !existing?.supervisor_id) {
        const [staff] = await ctx.query<{ id: string | null }>(`select supervisor_user_id as id from staff_account where agency_id = $1 and user_id = $2 and status = 'active'`, [ctx.agencyId, lead]);
        if (staff?.id && staff.id !== lead) next.supervisor_id = staff.id;
      }
      // One lead and one backup: the lead's supervisor stands in until somebody else is named (PROG-052).
      if (lead && (next.care_manager_id !== undefined || next.stage !== undefined) && next.backup_care_manager_id === undefined && !existing?.backup_care_manager_id && careManaged(await (await import('../modules/casework/program-rules.js')).rulesFor(ctx.query, ctx.agencyId, next.program_id ?? existing?.program_id))) { const standIn = await standInFor(ctx.query, ctx.agencyId, String(lead)); if (standIn) next.backup_care_manager_id = standIn; }
      // A community health worker case starts only under a contract for this plan, county, site and day (PROG-151).
      if (!existing && !ctx.system && next.program_id) { const [p] = await ctx.query<{ type: string }>(`select type from o_program where id = $1 and agency_id = $2`, [next.program_id, ctx.agencyId]); if (p?.type === 'chw') { const a = await (await import('../modules/programs/services.js')).serviceOfCase(ctx.query, ctx.agencyId, next, await todayAt(ctx.query, ctx.agencyId)); if (!a.ok) throw badRequest(`This case can’t start: ${a.why}.`); } }
      // Complex Care Management is decided by a person, never by a referral or an import (PROG-200).
      if (next.stage === 'enrolled' && existing?.stage !== 'enrolled' && !ctx.system && next.program_id !== null) { const [p] = await ctx.query<{ type: string }>(`select type from o_program where id = $1 and agency_id = $2`, [next.program_id ?? existing?.program_id, ctx.agencyId]); if (p?.type === 'ccm') Object.assign(next, { enrollment_decided_by: ctx.userId, enrollment_decided_on: await todayAt(ctx.query, ctx.agencyId) }); }
      if (next.populations_confirmed !== undefined) await confirmPopulations(ctx, next, existing);
      if (!existing || next.program_id !== undefined || (next.stage === 'enrolled' && existing.stage !== 'enrolled') || (existing.stage === 'closed' && next.stage && next.stage !== 'closed')) await refuseSecondCareManagement(ctx.query, ctx.agencyId, { ...(existing ?? {}), ...next }, (existing?.id as string | undefined) ?? null);
      const stage = (next.stage ?? existing?.stage) as string;
      // An enrolled member always has a lead care manager: it is changed to somebody, not emptied (MEMB-156).
      if (!ctx.system && next.care_manager_id === null && existing?.care_manager_id && (stage === 'enrolled' || stage === 'closing')) throw fieldError('care_manager_id', 'This member is enrolled. Choose the new lead care manager instead of leaving it empty.');
      // A person sets the acuity, with the day and the reason (MEMB-172).
      if (next.acuity !== undefined && next.acuity !== (existing?.acuity ?? null)) {
        if (!ctx.system && existing && next.acuity && !String(next.acuity_reason ?? '').trim()) throw fieldError('acuity_reason', 'Acuity reason is required.');
        next.acuity_set_on = next.acuity ? await todayAt(ctx.query, ctx.agencyId) : null; if (next.contact_days === undefined && existing?.contact_days) next.contact_days = null;
      }
      // Who may agree depends on age (MEMB-148): an adult for themselves; a minor only under a cited law, or somebody for them.
      if (!ctx.system && next.consent_basis && next.consent_basis !== existing?.consent_basis) {
        const [m] = await ctx.query<{ born: string | null }>('select date_of_birth::text as born from o_member where id = $1 and agency_id = $2', [next.member_id ?? existing?.member_id, ctx.agencyId]);
        const today = await todayAt(ctx.query, ctx.agencyId);
        const adult = m?.born ? m.born <= `${Number(today.slice(0, 4)) - 18}${today.slice(4)}` : null;
        if (adult === true && next.consent_basis === 'minor_self') throw fieldError('consent_basis', 'This member is 18 or older.');
        if (adult === false && next.consent_basis === 'adult_self') throw fieldError('consent_basis', 'This member is under 18. Choose the law that lets them consent, or who consents for them.');
      }
      // Excluding somebody says why; staff then choose the closure reason that goes with it (MEMB-203).
      if (!ctx.system && next.engagement_status === 'excluded' && existing?.engagement_status !== 'excluded' && !String(next.engagement_reason ?? '').trim()) throw fieldError('engagement_reason', 'Enter why the member is excluded.');
      // A status inside one stage ends with that stage.
      if (existing?.sub_status && stage !== existing.stage && next.sub_status === undefined && (await picklistOptions(ctx.agencyId, 'episode_sub_status')).some((o) => o.value === existing.sub_status && o.in_stage && o.in_stage !== stage)) next.sub_status = null;
      // The agency's case statuses in this program: which may follow which, and what each counts as for the state (MEMB-145).
      const status = next.sub_status === undefined ? existing?.sub_status : next.sub_status;
      if (status && status !== existing?.sub_status) {
        const [program] = await ctx.query<{ case_statuses: Array<{ status: string; engagement: string | null; next: string[] }> | null }>('select case_statuses from o_program where agency_id = $1 and id = $2', [ctx.agencyId, next.program_id ?? existing?.program_id]);
        // A status inside one stage of the case belongs to that stage (the agency's own steps within the fixed ones).
        if (!ctx.system) { const own = (await picklistOptions(ctx.agencyId, 'episode_sub_status')).find((o) => o.value === status); if (own?.in_stage && own.in_stage !== stage) throw fieldError('sub_status', `“${own.label}” is for cases in another stage. Choose a status of this one.`); }
        const from = program?.case_statuses?.find((r) => r.status === existing?.sub_status); const to = program?.case_statuses?.find((r) => r.status === status);
        if (!ctx.system && from?.next.length && !from.next.includes(String(status))) throw fieldError('sub_status', 'This program doesn’t allow that status change. See the allowed changes on the Case statuses tab.');
        if (to?.engagement && to.engagement !== (next.engagement_status ?? existing?.engagement_status)) { next.engagement_status = to.engagement; next.engagement_status_date = await todayAt(ctx.query, ctx.agencyId); }
      }
      // Stage and engagement tell one story: an enrolled member is not "pending" or "in outreach" (the five state values).
      if (stage === 'enrolled' && ['pending', 'outreach_initiated'].includes(String(next.engagement_status ?? '')) && !ctx.system) throw fieldError('engagement_status', 'The member is enrolled, so engagement can’t go back to outreach.');
      if (stage === 'enrolled' && existing?.stage !== 'enrolled' && (next.engagement_status ?? existing?.engagement_status) !== 'accepted') { next.engagement_status = 'accepted'; next.engagement_status_date ??= await todayAt(ctx.query, ctx.agencyId); }
      const reason = next.closure_reason === undefined ? existing?.closure_reason : next.closure_reason;
      if (stage === 'closed' && !reason) throw badRequest('Choose the reason services ended before closing the episode.');
      if (stage === 'closed' && !(next.closed_on ?? existing?.closed_on)) next.closed_on = await todayAt(ctx.query, ctx.agencyId);
      if (existing?.stage === 'closed' && next.stage && next.stage !== 'closed') throw badRequest('A closed episode can’t be reopened. Open a new episode linked to it.');
      // The stage follows the work. A person cannot push a case backwards, and a case is closed from its closing
      // screen, where the reasons, the talk with the member and the handoff are recorded (docs/ehr-flow.md phase 14).
      if (existing && !ctx.system && next.stage && next.stage !== existing.stage) {
        const ORDER = ['referral', 'outreach', 'enrolled', 'closing', 'closed'];
        if (next.stage === 'closing' || next.stage === 'closed') throw badRequest('Close the case with “Close this case” to record the reasons, member discussion, and handoff.');
        if (existing.stage === 'referral' && next.stage === 'outreach') { const left = await outreachGaps(ctx.query, ctx.agencyId, { ...existing, ...next }); if (left.length) throw badRequest(`Before moving to Outreach: ${left.join('; ')}. You can still record calls and visits.`); }
        if (ORDER.indexOf(String(next.stage)) < ORDER.indexOf(String(existing.stage))) throw badRequest(existing.stage === 'closing' ? 'To keep this case open, stop the closing on its closing screen.' : 'A case does not move back a stage. If it was moved by mistake, ask a supervisor to correct the record that moved it.');
      }
      // Enrolled is earned, not clicked (docs/ehr-flow.md phase 4): agreement, the consent choice, active coverage and
      // the authorization must be on file, whichever screen or process asks for the change.
      // A case brought over already enrolled (an import or migration, saved by the system) is created as it is.
      // A case that was enrolled and whose closing is stopped goes back to Enrolled as it was; it earned that already.
      const backFromClosing = existing?.stage === 'closing' && Boolean(existing?.enrolled_on);
      if (stage === 'enrolled' && existing?.stage !== 'enrolled' && !backFromClosing && !(ctx.system && !existing)) {
        const { firstEcmService } = await import('../modules/casework/gates.js');
        const rules = await (await import('../modules/casework/program-rules.js')).rulesFor(ctx.query, ctx.agencyId, next.program_id ?? existing?.program_id);
        const first = existing && rules.firstService ? await firstEcmService(ctx.query, ctx.agencyId, String(existing.id)) : null;
        if (!(next.benefit_start ?? existing?.benefit_start) && first) next.benefit_start = first.service_date;
        if (!(next.enrolled_on ?? existing?.enrolled_on)) next.enrolled_on = next.benefit_start ?? existing?.benefit_start ?? (rules.firstService ? null : await todayAt(ctx.query, ctx.agencyId));
        const on = String(next.enrolled_on ?? existing?.enrolled_on ?? (await todayAt(ctx.query, ctx.agencyId))).slice(0, 10);
        const gaps = await enrollmentGaps(ctx.query, ctx.agencyId, { ...(existing ?? {}), ...next }, on);
        if (gaps.length) throw badRequest(`The episode cannot be Enrolled yet: ${gaps.join('; ')}.`);
      }
    },
  },
});

defineObject({
  key: 'outreach_attempt', taggable: true, unsealed: ['source', 'message_id'], label: 'Outreach attempt', plural: 'Outreach attempts', group: 'care', icon: 'phone', phi: true, hidden: true, dateField: 'attempted_at',
  description: 'Outreach attempts',
  nameTemplate: '{method} {outcome}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), ref('episode_id', 'Episode', 'episode'), ref('referral_id', 'Referral', 'referral'),
    datetime('attempted_at', 'Date and time', { required: true, default: '$now', dates: 'not_future' }), pick('method', 'Contact method', 'outreach_method', { required: true }), pick('outcome', 'Outcome', 'outreach_outcome', { required: true }),
    // The agency's own name for what happened, where it added one; `outcome` then holds what it counts as, which every rule reads (COMM-224).
    pick('outcome_own', 'Agency outcome', 'outreach_outcome', { readOnly: true }),
    pick('took_place', 'Contact method', 'contact_took_place', { visibleWhen: { field: 'method', in: ['collateral'] } }),
    pick('place_of_service', 'Place of service', 'place_of_service', { requiredWhen: [{ field: 'method', in: ['in_person'] }] }), bool('mobile_team', 'Mobile team visit', { help: 'A mobile team went to the member.' }), num('duration_minutes', 'Duration (minutes)', { min: 0, max: 600 }), user('staff_id', 'Staff', { default: '$me' }),
    text('contact_used', 'Contact used'), bool('billable', 'Billable', { default: true }), pick('not_billable_reason', 'Non-billable reason', 'non_billable_reason', { }), area('comment', 'Comments', { requiredWhen: [{ field: 'outcome', in: ['declined'] }] }), date('next_attempt_on', 'Next attempt'),
    ref('corrects_id', 'Corrects', 'outreach_attempt'), text('source', 'Source', { readOnly: true }), text('message_id', 'Message', { readOnly: true }),
    area('consent_exception', 'Why it was made without consent'),
    pick('staff_classification', 'Staff type on that day', 'staff_classification', { readOnly: true }),
    pick('declined_by', 'Decision made by', 'declined_by', { visibleWhen: { field: 'outcome', in: ['declined'] } }), ref('declined_contact_id', 'Representative', 'member_contact', { visibleWhen: { field: 'declined_by', in: ['representative'] }, requiredWhen: [{ field: 'declined_by', in: ['representative'] }] }),
    bool('wants_other_programs', 'Wants to hear about other programs', { visibleWhen: { field: 'outcome', in: ['declined'] } }),
  ],
  sections: [{ key: 'main', label: 'Attempt', columns: 2, fields: ['member_id', 'episode_id', 'referral_id', 'attempted_at', 'method', 'took_place', 'outcome', 'place_of_service', 'mobile_team', 'duration_minutes', 'staff_id', 'contact_used', 'billable', 'not_billable_reason', 'next_attempt_on', 'consent_exception', 'staff_classification', 'declined_by', 'declined_contact_id', 'wants_other_programs', 'comment', 'corrects_id'] }],
  listColumns: ['attempted_at', 'member_id', 'method', 'outcome', 'duration_minutes', 'staff_id', 'next_attempt_on'],
  defaultSort: { field: 'attempted_at', dir: 'desc' },
  hooks: {
    beforeSave: async (ctx, next, existing) => {
      // What was tried stays as it was logged. A mistake is corrected with a new entry that names it, and both stay in view (MEMB-186).
      if (existing && !ctx.system && ['member_id', 'attempted_at', 'method', 'took_place', 'outcome', 'staff_id', 'duration_minutes', 'comment', 'contact_used', 'place_of_service', 'corrects_id'].some((k) => k in next && String(next[k] ?? '') !== String(existing[k] ?? '') && !(k === 'attempted_at' && new Date(next[k] as string).getTime() === new Date(existing[k] as string).getTime()))) {
        throw badRequest('You can’t edit a logged attempt. Use Correct in Log contact; both entries are kept.');
      }
      if (!existing) {
        const own = (await picklistOptions(ctx.agencyId, 'outreach_outcome')).find((o) => o.value === next.outcome);
        if (own?.counts_as) { next.outcome_own = own.value; next.outcome = own.counts_as; }
        // The staff type of that day is kept: a later change of role does not alter past attempts (MEMB-181).
        const [s] = next.staff_id ? await ctx.query<{ staff_classification: string | null }>('select staff_classification from staff_account where agency_id = $1 and user_id = $2', [ctx.agencyId, next.staff_id]) : [];
        next.staff_classification = s?.staff_classification ?? null;
        if (next.outcome !== 'declined') { next.declined_by = null; next.declined_contact_id = null; next.wants_other_programs = null; }
        else if (next.declined_by === 'representative') {
          const [r] = next.declined_contact_id ? await ctx.query('select 1 from o_member_contact where agency_id = $1 and id = $2 and member_id = $3 and deleted_at is null and authority_verified_on is not null and coalesce(revoked_on > $4::date, true) and coalesce(valid_until >= $4::date, true) and (is_guardian or may_sign)', [ctx.agencyId, next.declined_contact_id, next.member_id, await todayAt(ctx.query, ctx.agencyId)]) : [];
          if (!r) throw fieldError('declined_contact_id', 'Choose someone whose legal authority for the member has been checked and is in force.');
        }
      }
      // Every door keeps the same rule about a way the member has not agreed to; the system's own logs have passed the sending rules (MEMB-187).
      if (!existing && next.method !== 'mass') {
        const [m] = await ctx.query<Record<string, unknown>>('select id, ok_text, ok_email, ok_voicemail, unsafe_to_text, email, phone, phone_alt, phone_no_calls, phone_alt_no_calls from o_member where id = $1 and agency_id = $2', [next.member_id, ctx.agencyId]);
        const gap = m ? await consentGap(ctx.agencyId, m, next.method, next.outcome) : null;
        const why = String(next.consent_exception ?? '').trim();
        if (gap && !why && !ctx.system) throw fieldError('consent_exception', `${gap.why} If this contact did happen, explain why.`);
        if (!gap) next.consent_exception = null;
        else if (why && !gap.counts) { next.billable = false; next.not_billable_reason = NO_CONSENT; }
      }
      // Meeting in person can be at the office, a home, a shelter or the street: a person says where, because the charge needs the place and it is never guessed.
      if (!existing && !ctx.system && next.method === 'in_person' && !next.place_of_service) throw badRequest('Choose the place where you met the member. The charge for an in-person contact needs it.');
      if (!existing && next.outcome === 'declined' && !String(next.comment ?? '').trim()) throw badRequest('Enter the member’s reason for declining in Comments.');
      // DHCS: a mass mailing, distribution email or bulk text is not an outreach attempt and never counts (BILL-045).
      if (next.method === 'mass') { next.billable = false; next.not_billable_reason = 'mass_communication_not_outreach'; }
      else if (next.billable === true) next.not_billable_reason = null;
      else if (next.billable === false && !next.not_billable_reason) throw badRequest('Enter why this attempt doesn’t count toward billing. Every individual attempt counts unless there’s a reason.');
      if (next.method === 'in_person' && ['02', '10'].includes(String(next.place_of_service ?? ''))) throw badRequest('The attempt was in person, but the place of service is telehealth (02 or 10). Change one of them.');
    },
    // What was tried stays on record, also when it failed. A mistake is corrected with a new entry that names it.
    beforeDelete: () => { throw badRequest('An outreach attempt is never deleted. Record a correction instead.'); },
  },
});

defineObject({
  key: 'authorization', label: 'Authorization', plural: 'Authorizations', group: 'care', icon: 'audit', numberPrefix: 'AUTH', phi: true, stageField: 'status', dateField: 'end_date',
  description: 'Service authorizations',
  nameTemplate: '{number} {plan_reference}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), ref('episode_id', 'Episode', 'episode'), ref('renews_id', 'Renews', 'authorization', { readOnly: true }), ref('payer_id', 'Payer', 'payer', { required: true }), ref('program_id', 'Program', 'program'),
    pick('type', 'Type', 'auth_type', { default: 'initial' }), pick('status', 'Status', 'auth_status', { default: 'draft', required: true }),
    text('plan_reference', 'Plan reference', { searchable: true }), text('service_code', 'Procedure code', { format: 'hcpcs', withProgram: true, help: 'One code. Modifiers go in Modifiers.' }), text('modifiers', 'Modifiers', { withProgram: true }), text('diagnosis_code', 'Diagnosis code', { format: 'icd10', withProgram: true }),
    date('requested_on', 'Request date'), date('decision_on', 'Decision date'), date('start_date', 'Start date'), date('end_date', 'End date'),
    num('units_requested', 'Units requested', { min: 0 }), num('units_authorized', 'Units approved', { min: 0 }), num('units_used_prior', 'Prior units used', { min: 0 }), num('units_used', 'Units used', { readOnly: true, default: 0 }), num('units_booked', 'Units booked', { readOnly: true, default: 0 }), ...authorizationListFields, text('unit_type', 'Unit'), money('amount_authorized', 'Amount approved', { min: 0 }), num('max_per_day', 'Maximum units per day', { min: 0 }), num('max_per_week', 'Maximum units per week', { min: 0 }), num('max_per_month', 'Maximum units per month', { min: 0 }), text('approved_provider', 'Approved provider', { withProgram: true }), ref('coverage_id', 'Coverage', 'coverage'),
    pick('evidence_source', 'Evidence source', 'auth_evidence'), ref('evidence_document_id', 'Plan’s notice', 'document'), text('evidence_reference', 'Evidence reference', { maxLength: 200 }), num('alert_percent', 'Warn at units used (%)', { min: 1, max: 100, help: 'Leave blank to use the agency setting.' }), num('alert_units_left', 'Warn at units left', { min: 0 }), date('withdrawn_on', 'Withdrawn on', { readOnly: true }), text('withdrawn_reason', 'Reason withdrawn', { readOnly: true, withProgram: true }), text('appeal_kind', 'Appeal', { readOnly: true }), date('appeal_due', 'Appeal due', { readOnly: true }), date('appeal_recorded_on', 'Appeal recorded', { readOnly: true }), date('expiry_resent_on', 'Reminder sent again', { readOnly: true }), date('units_alerted_on', 'Units warning sent', { readOnly: true }), json('proposal', 'From plan file', { readOnly: true, withProgram: true }), json('proposal_dismissed', 'Dismissed from plan file', { readOnly: true }), bool('imported_unverified', 'Imported, not verified', { readOnly: true }),
    date('renewal_due', 'Renewal due date'), text('submitted_via', 'Submission method'), text('requested_time', 'Time submitted', { maxLength: 8, help: 'For example 2:30 PM or 14:30.' }), text('submitted_by_name', 'Submitted by', { readOnly: true }), text('denial_reason', 'Denial reason', { withProgram: true, visibleWhen: { field: 'status', in: ['denied', 'partial'] } }),
    bool('expedited', 'Expedited', { }), date('decision_due', 'Decision due', { readOnly: true }), text('request_reference', 'Confirmation number'), ref('request_proof_id', 'Proof of submission', 'document', { readOnly: true }), ref('info_reply_proof_id', 'Proof of reply', 'document', { readOnly: true }),
    area('info_requested', 'Information requested', { withProgram: true }), date('info_requested_on', 'Information request date'), date('info_due', 'Reply due date'), date('info_replied_on', 'Reply date'), text('info_reply_reference', 'Reply confirmation number'),
    datetime('decision_overdue_flagged_at', 'Overdue decision flag date', { readOnly: true }), date('coverage_ended_on', 'Coverage ended: review', { readOnly: true }),
    num('expiry_alert_days', 'Expiry alert (days before end)', { readOnly: true }),
    text('continue_decision', 'Continued need', { readOnly: true }), user('continue_decided_by', 'Decided by', { readOnly: true }), date('continue_decided_on', 'Decision date', { readOnly: true }), area('continue_note', 'Reason', { readOnly: true, withProgram: true }),
    json('packet_ticks', 'Packet items marked ready', { readOnly: true }), text('packet_review_status', 'Packet review', { readOnly: true }), user('packet_review_requested_by', 'Packet submitted by', { readOnly: true }), user('packet_reviewed_by', 'Packet reviewed by', { readOnly: true }), datetime('packet_reviewed_at', 'Packet review date', { readOnly: true }), area('packet_review_comment', 'Reviewer comments', { readOnly: true, withProgram: true }),
    area('notes', 'Notes', { withProgram: true }),
  ],
  sections: [
    { key: 'main', label: 'Authorization', columns: 3, fields: ['number', 'member_id', 'episode_id', 'payer_id', 'program_id', 'type', 'status', 'plan_reference'] },
    { key: 'service', label: 'Service', columns: 3, fields: ['service_code', 'modifiers', 'diagnosis_code', 'units_authorized', 'units_used_prior', 'units_used', 'units_booked', 'unit_type', 'amount_authorized', 'max_per_day', 'max_per_week', 'max_per_month', 'approved_provider', 'coverage_id', 'alert_percent', 'alert_units_left'] },
    { key: 'dates', label: 'Dates', columns: 3, fields: ['requested_on', 'requested_time', 'expedited', 'decision_due', 'decision_on', 'start_date', 'end_date', 'renewal_due', 'submitted_via', 'submitted_by_name', 'request_reference', 'denial_reason', 'evidence_source', 'evidence_document_id', 'evidence_reference', 'coverage_ended_on', 'notes'] },
    { key: 'info', label: 'Information request', columns: 3, collapsed: true, fields: ['info_requested', 'info_requested_on', 'info_due', 'info_replied_on', 'info_reply_reference'] },
  ],
  related: [{ object: 'task', field: 'authorization_id', label: 'Tasks' }, { object: 'calendar_event', field: 'authorization_id', label: 'Appointments' }, { object: 'note', field: 'authorization_id' }, { object: 'plan_form', field: 'authorization_id', label: 'Plan forms' }, { object: 'service_line', field: 'authorization_id', label: 'Charges' }],
  listColumns: ['number', 'member_id', 'payer_id', 'type', 'status', 'plan_reference', 'start_date', 'end_date', 'days_left', 'units_authorized', 'units_used', 'units_booked', 'units_left', 'renewal_due'],
  hooks: {
    beforeSave: async (ctx, next, existing) => {
      // The assessment and care plan deadlines run from the plan's decision date, so it is asked for and never assumed.
      const decided = (r: Record<string, unknown> | null | undefined) => ['approved', 'partial', 'denied'].includes(String(r?.status ?? ''));
      const now_ = (k: string) => (next[k] === undefined ? existing?.[k] : next[k]);
      // Everything an answer from the plan needs is asked for at once, not one refusal at a time.
      const missing: Array<{ path: string; message: string }> = []; const said: string[] = [];
      if (!ctx.system && decided(next) && !decided(existing) && !(next.decision_on ?? existing?.decision_on)) { said.push('Enter the date of the plan’s decision.'); missing.push({ path: 'decision_on', message: 'Enter the date of the plan’s decision.' }); }
      // An approval says where it was seen, and has the plan's number or its notice behind it (ELIG-164).
      if (!ctx.system && ['approved', 'partial'].includes(String(next.status ?? '')) && !['approved', 'partial'].includes(String(existing?.status ?? ''))) {
        const unsaid: typeof missing = [];
        if (!now_('evidence_source')) unsaid.push({ path: 'evidence_source', message: 'Choose where the approval was seen.' });
        if (!(now_('plan_reference') || now_('evidence_document_id'))) unsaid.push({ path: 'plan_reference', message: 'Enter the plan’s reference, or add the plan’s notice.' });
        if (unsaid.length) { said.push('Enter the evidence source and the plan reference or notice.'); missing.push(...unsaid); }
      }
      if (missing.length) throw fieldErrors(said.join(' '), missing);
      // A time may be typed either way; it is kept as hours and minutes.
      if (typeof next.requested_time === 'string' && next.requested_time.trim()) {
        const t = /^(\d{1,2}):([0-5]\d)\s*(?:([ap])\.?m?\.?)?$/i.exec(next.requested_time.trim()); const h = t ? Number(t[1]) : -1;
        if (!t || h > (t[3] ? 12 : 23) || (t[3] && h < 1)) throw fieldError('requested_time', 'Enter the time like 2:30 PM or 14:30.');
        next.requested_time = `${String(t[3] ? (h % 12) + (t[3].toLowerCase() === 'p' ? 12 : 0) : h).padStart(2, '0')}:${t[2]}`;
      }
      await fillAuthorization(ctx, next, existing);
      // A new last day or a new number of units is told about again: the notice of the old one says nothing about it.
      const day_ = (v: unknown) => (v ? (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10) : null);
      if (existing && next.end_date !== undefined && day_(next.end_date) !== day_(existing.end_date)) next.expiry_alert_days = null;
      if (existing && next.units_authorized !== undefined && Number(next.units_authorized ?? 0) !== Number(existing.units_authorized ?? 0)) next.units_alerted_on = null;
      const start = (next.start_date ?? existing?.start_date) as string | undefined;
      const end = (next.end_date ?? existing?.end_date) as string | undefined;
      if (start && end && end < start) throw fieldError('end_date', 'The authorization cannot end before it starts.');
      // Community Supports and the other contracted services: nobody asks for, or records, an authorization for a service the agency has no contract to give (PROG-130), and an approval carries its units (PROG-139).
      const program = (next.program_id ?? existing?.program_id) as string | undefined; const kind = String(next.type ?? existing?.type ?? 'initial');
      if (!ctx.system && program && kind !== 'outreach') {
        const [p] = await ctx.query<{ type: string }>(`select type from o_program where id = $1 and agency_id = $2`, [program, ctx.agencyId]);
        if (!existing && (next.episode_id ?? null)) { const [e] = await ctx.query<Record<string, unknown>>(`select * from o_episode where id = $1 and agency_id = $2`, [next.episode_id, ctx.agencyId]); if (e) { const { serviceOfCase } = await import('../modules/programs/services.js'); const contract = await serviceOfCase(ctx.query, ctx.agencyId, e, String(start ?? (await todayAt(ctx.query, ctx.agencyId))).slice(0, 10)); if (!contract.ok) throw badRequest(`This authorization can’t be requested yet: ${contract.why}.`); } }
        if (p?.type === 'cs' && ['approved', 'partial'].includes(String(next.status ?? '')) && !['approved', 'partial'].includes(String(existing?.status ?? '')) && !(Number(next.units_authorized ?? existing?.units_authorized) > 0)) throw fieldError('units_authorized', 'Units approved is required for a Community Supports authorization.');
      }
    },
    beforeDelete: async (ctx, existing) => {
      const [used] = await ctx.query(`select 1 from o_service_line where authorization_id = $1 and deleted_at is null union all select 1 from o_note where authorization_id = $1 and deleted_at is null union all select 1 from o_plan_form where authorization_id = $1 and deleted_at is null limit 1`, [existing.id]);
      if (used || String(existing.status) !== 'draft') throw badRequest('This authorization cannot be deleted. Withdraw it with a reason instead.');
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
    const who = await ctx.query<{ key: string; classification: string | null }>(`select r.key, m.staff_classification as classification from staff_account m join role r on r.id = m.role_id where m.agency_id = $1 and m.user_id = $2`, [ctx.agencyId, ctx.userId]);
    if (who[0]) { next.author_role = who[0].key; next.author_classification = who[0].classification; }
  }
  const late = lateEntry(timing, enteredAt, timezone, settings.noteLateEntryHours);
  next.late_entry = late.late;
  next.entered_late_at = late.late ? enteredAt.toISOString() : null;
  next.sign_due_at = signDueAt(timing, timezone, settings.noteSignDueHours).toISOString();
}

defineObject({
  key: 'note', label: 'Note', plural: 'Notes', group: 'clinical', icon: 'file-text', numberPrefix: 'N', phi: true, stageField: 'status', dateField: 'service_date', route: '/notes',
  description: 'Clinical notes',
  nameTemplate: '{number} {type}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), ref('episode_id', 'Episode', 'episode'), ref('program_id', 'Program', 'program'),
    pick('type', 'Note type', 'note_type', { required: true }), pick('status', 'Status', 'note_status', { default: 'draft', readOnly: true }),
    date('service_date', 'Date of service', { required: true, default: '$today' }), time('start_time', 'Start time'), time('end_time', 'End time'), num('duration_minutes', 'Duration (minutes)', { min: 0, max: 1440 }),
    pick('contact_method', 'Contact method', 'outreach_method'), pick('place_of_service', 'Place of service', 'place_of_service'), bool('mobile_team', 'Mobile team visit', { help: 'A mobile team went to the member.' }), ref('site_id', 'Site', 'site'),
    bool('member_present', 'Member present', { default: true }), text('participants', 'Participants'), multi('core_services', 'ECM core services', 'ecm_core_service'),
    area('narrative', 'Narrative'), area('member_response', 'Member response'), area('plan', 'Plan'),
    bool('billable', 'Billable', { default: true }), text('service_code', 'Procedure code', { format: 'hcpcs' }), text('modifiers', 'Modifiers'), num('units', 'Units', { min: 0 }), text('diagnosis_code', 'Diagnosis code', { format: 'icd10' }),
    ref('authorization_id', 'Authorization', 'authorization'), bool('sensitive', 'Restricted', { help: 'Only users with sensitive-record access can open it.' }),
    user('author_id', 'Author', { default: '$me', readOnly: true }), datetime('signed_at', 'Signed date', { readOnly: true }), user('signed_by', 'Signed by', { readOnly: true }), text('signature_credentials', 'Credentials at signing', { readOnly: true }),
    user('cosigner_id', 'Co-signer'), datetime('cosigned_at', 'Co-signed date', { readOnly: true }), datetime('entered_late_at', 'Late entry date', { readOnly: true }),
    { key: 'amendments', label: 'Amendments', type: 'json', readOnly: true },
    ref('service_line_id', 'Charge', 'service_line', { readOnly: true }),
    /* An ID in words: a shared appointment names its first member, and this note may be about another one of them. */ text('appointment_id', 'Appointment ID', { readOnly: true }), text('visit_id', 'Video visit', { readOnly: true }), { key: 'visit_facts', label: 'Video visit details', type: 'json', readOnly: true },
    // Clinical documentation workflow (modules/clinical/notes.ts).
    pick('encounter_status', 'Encounter status', 'encounter_status', { default: 'completed' }),
    ref('template_form_id', 'Template', 'form_definition'), num('template_version', 'Template version', { readOnly: true }), { key: 'content', label: 'Template answers', type: 'json' },
    area('shared_section', 'Shared group section'), ref('group_session_id', 'Group session', 'group_session', { readOnly: true }),
    // The logged contact that this note is about, when it was written from it: the two are then shown as one.
    ref('contact_id', 'Contact', 'outreach_attempt'),
    ref('from_task_id', 'From task', 'task'), ref('copied_from_note_id', 'Copied from note', 'note', { readOnly: true }), { key: 'copied_fields', label: 'Copied fields', type: 'json', readOnly: true },
    { key: 'ai_origin', label: 'Drafted with AI', type: 'json', readOnly: true },
    { key: 'goal_links', label: 'Care plan goals', type: 'json' }, { key: 'next_steps', label: 'Next steps', type: 'json' }, { key: 'attached', label: 'Attached to the note', type: 'json' }, text('words_hash', 'Signature hash of the formatting', { readOnly: true }),
    text('signer_name', 'Signer name', { readOnly: true }), pick('signed_as', 'Signed as', 'signature_meaning', { readOnly: true }), text('content_hash', 'Signature hash', { readOnly: true }),
    bool('cosign_requested', 'Co-signature requested'), bool('cosign_required', 'Co-signature required', { readOnly: true }), text('cosign_reason', 'Co-signature reason', { readOnly: true }),
    text('cosigner_name', 'Co-signer name', { readOnly: true }), pick('cosigned_as', 'Co-signed as', 'signature_meaning', { readOnly: true }), text('cosigner_credentials', 'Co-signer credentials', { readOnly: true }), area('cosign_comment', 'Co-signer comment', { readOnly: true }),
    datetime('returned_at', 'Returned date', { readOnly: true }), area('return_comment', 'Return comments', { readOnly: true }),
    datetime('entered_at', 'Entered date', { readOnly: true }), bool('late_entry', 'Late entry', { readOnly: true }), text('late_entry_reason', 'Late entry reason'), datetime('sign_due_at', 'Signature due', { readOnly: true }),
    pick('restriction_reason', 'Restriction reason', 'note_restriction_reason'),
    text('author_role', 'Author role', { readOnly: true }), text('author_classification', 'Author classification', { readOnly: true }),
    ref('corrects_id', 'Corrects note', 'note', { readOnly: true }), text('correction_reason', 'Reason for correction', { readOnly: true, maxLength: 500 }), ref('superseded_by_id', 'Corrected by', 'note', { readOnly: true }),
    text('error_reason', 'Entered in error', { readOnly: true, maxLength: 500 }), datetime('error_at', 'Marked in error on', { readOnly: true }), user('error_by', 'Marked in error by', { readOnly: true }),
    datetime('autosaved_at', 'Autosaved date', { readOnly: true }), num('draft_version', 'Draft version', { readOnly: true }),
    // Rules of note types and after signing (modules/clinical/note-rules.ts).
    multi('interventions', 'Interventions used', 'clinical_intervention'), multi('responses', 'Response', 'member_response_type'), ref('funding_source_id', 'Funding source', 'funding_source'),
    { key: 'billing_diagnosis_codes', label: 'Billing diagnosis codes', type: 'tags', readOnly: true }, { key: 'social_need_codes', label: 'Social need codes', type: 'tags', readOnly: true },
    datetime('coded_at', 'Coded on', { readOnly: true }), user('coded_by', 'Coded by', { readOnly: true }), datetime('units_confirmed_at', 'Units confirmed on', { readOnly: true }), user('units_confirmed_by', 'Units confirmed by', { readOnly: true }),
    datetime('unsigned_told_at', 'Author reminded to sign', { readOnly: true }), datetime('unsigned_escalated_at', 'Supervisor told it is unsigned', { readOnly: true }), datetime('freeze_warned_at', 'Told it will be frozen', { readOnly: true }), datetime('frozen_at', 'Frozen on', { readOnly: true }), datetime('reopened_at', 'Reopened on', { readOnly: true }),
  ],
  sections: [
    { key: 'main', label: 'Note', columns: 3, fields: ['number', 'member_id', 'episode_id', 'program_id', 'type', 'status', 'service_date', 'start_time', 'end_time', 'duration_minutes', 'contact_method', 'place_of_service', 'mobile_team', 'site_id', 'participants', 'core_services'] },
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
      if (['signed', 'amended', 'pending_cosign', 'superseded', 'entered_in_error', 'closed_unsigned'].includes(String(existing.status))) throw badRequest('Signed notes are part of the legal record and can’t be deleted. Amend the note or mark it entered in error.');
      // A draft is deleted by its author or a supervisor, with a reason (delete_draft_note, CLIN-081).
      throw badRequest('Delete a draft from the note page and give the reason.');
    },
    beforeSave: async (ctx, next, existing) => {
      // Episode, program, authorization and codes come from what the case already holds (drafts only).
      if (!existing || String(existing.status ?? 'draft') === 'draft') await fillNote(ctx, next, existing);
      // Saves made by the note workflow (sign, co-sign, amend) carry a symbol that a request body cannot contain.
      const system = (next as Record<symbol, unknown>)[Symbol.for('supportsync.system_write')] === true;
      if (existing && ['pending_cosign', 'signed', 'amended', 'superseded', 'entered_in_error', 'closed_unsigned'].includes(String(existing.status)) && !system) {
        const allowed = new Set(['status', 'amendments', 'cosigned_at', 'service_line_id', 'cosigner_id']);
        const touched = Object.keys(next).filter((k) => !allowed.has(k) && JSON.stringify(next[k] ?? null) !== JSON.stringify(existing[k] ?? null));
        if (touched.length) throw badRequest(existing.status === 'pending_cosign' ? 'This note is waiting for a co-signature and is locked.' : 'This note is signed and locked. Add an amendment instead of changing it.');
      }
      if (!system && (!existing || existing.status === 'draft')) await stampNoteTiming(ctx, next, existing);
      if (!system) await guardDraft(ctx, next, existing);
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
  description: 'Shared task list',
  nameField: 'name',
  fields: [
    text('name', 'Queue name', { required: true, searchable: true }), area('description', 'Description'), json('member_ids', 'Members'),
    user('backup_user_id', 'Backup owner'), num('accept_hours', 'Accept within (hours)', { min: 0, max: 720 }),
    pick('color', 'Color', 'tag_color'), bool('active', 'Active', { default: true }),
  ],
  sections: [{ key: 'main', label: 'Queue', columns: 2, fields: ['name', 'owner_id', 'backup_user_id', 'accept_hours', 'color', 'active', 'description'] }],
  listColumns: ['name', 'owner_id', 'active', 'description'],
  defaultSort: { field: 'name', dir: 'asc' },
});

/** A task of a colleague of the same team or role, or of a queue the person is in. Anything else is somebody else's to change. */
async function assertTeamTask(ctx: { agencyId: string; userId: string; query: <T>(sql: string, params?: unknown[]) => Promise<T[]> }, task: Record<string, unknown>): Promise<void> {
  const [near] = await ctx.query(`select 1 where exists (select 1 from membership a join membership b on b.agency_id = a.agency_id and b.user_id = $3 where a.agency_id = $1 and a.user_id = $2 and (a.role_id = b.role_id or a.team_id = b.team_id))
    or exists (select 1 from o_task_queue q where q.agency_id = $1 and q.id = $4 and q.member_ids ? $2)`, [ctx.agencyId, ctx.userId, task.assignee_id ?? null, task.queue_id ?? null]);
  if (!near) throw forbidden('This task belongs to somebody outside your team. Ask them, or add a task of your own.');
}

/** Administrators always may; others only where the agency says so. */
async function mayDeleteOthers(ctx: { agencyId: string; userId: string; query: <T>(sql: string, params?: unknown[]) => Promise<T[]> }): Promise<boolean> {
  const [row] = await ctx.query<{ settings: { todo?: { deleteOthers?: boolean } }; admin: boolean }>(`select a.settings, 'agency_admin' = any(held_role_keys(a.id, $2)) as admin from agency a left join membership m on m.agency_id = a.id and m.user_id = $2 left join role r on r.id = m.role_id where a.id = $1`, [ctx.agencyId, ctx.userId]);
  return row?.settings?.todo?.deleteOthers === true || row?.admin === true;
}

defineObject({
  key: 'task_template', label: 'Task template', plural: 'Task templates', group: 'setup', icon: 'copy',
  description: 'Task template',
  nameField: 'name',
  fields: [
    text('name', 'Template name', { required: true, searchable: true }), text('subject', 'Subject', { required: true }), pick('type', 'Category', 'task_type'), pick('priority', 'Priority', 'priority', { default: 'normal' }),
    num('due_in_days', 'Due after (days)', { min: 0, max: 365 }), area('description', 'Details'), area('subtask_list', 'Subtasks, one per line', { help: 'End a line with a number of days, such as "Call the plan, 3 days", to set when that subtask is due.' }), { key: 'checklist', label: 'Checklist', type: 'json' }, json('program_ids', 'Programs', { listOf: 'program', help: 'Empty offers it for every program.' }), ref('queue_id', 'Queue', 'task_queue'), bool('active', 'Active', { default: true }),
  ],
  sections: [{ key: 'main', label: 'Template', columns: 2, fields: ['name', 'subject', 'type', 'priority', 'due_in_days', 'queue_id', 'program_ids', 'active', 'description', 'subtask_list'] }],
  listColumns: ['name', 'subject', 'type', 'priority', 'due_in_days', 'active'],
  defaultSort: { field: 'name', dir: 'asc' },
});

defineObject({
  // Work on a tagged case is seen only by who is approved for its tag (modules/tasks/sensitive.ts). A task about a tagged referral says only which one.
  rowFilter: (ctx, p) => taskSeenSql(ctx, 't', p),
  key: 'task', label: 'Task', plural: 'Tasks', group: 'work', icon: 'check-square', numberPrefix: 'T', stageField: 'status', dateField: 'due_date', route: '/tasks',
  description: 'Tasks',
  nameField: 'subject',
  fields: [
    text('subject', 'Subject', { required: true, searchable: true, inAlarm: 'subject' }), pick('type', 'Type', 'task_type', { default: 'to_do' }), pick('status', 'Status', 'task_status', { default: 'open', required: true }), pick('priority', 'Priority', 'priority'),
    date('due_date', 'Due date', { quickAdd: true }), text('due_date_basis', 'Due date basis', { readOnly: true }),
    text('deadline_label', 'Deadline rests on', { readOnly: true }), text('deadline_source', 'Deadline source', { readOnly: true }),
    // Set by snoozing, extending and escalation (modules/tasks/overdue.ts). None of them moves the due date.
    date('snoozed_until', 'Snoozed until', { readOnly: true }), date('working_date', 'Working date', { readOnly: true }), text('extension_reason', 'Reason for the extension', { readOnly: true, maxLength: 500 }),
    datetime('escalated_backup_at', 'Backup told', { readOnly: true }), datetime('escalated_supervisor_at', 'Supervisor told', { readOnly: true }), time('due_time', 'Due time'), date('start_date', 'Start date'), datetime('remind_at', 'Reminder date'),
    user('assignee_id', 'Assigned to', { default: '$me', defaultForPeople: true, quickAdd: true }), user('backup_assignee_id', 'Backup assignee'), ref('team_queue', 'Program', 'program'), ref('queue_id', 'Queue', 'task_queue'), text('cancel_reason', 'Cancellation reason', { inAlarm: true }), area('outcome', 'What was done', { withCase: true, inAlarm: true }), text('status_detail', 'Detailed status', { withCase: true }), pick('subject_code', 'Standard subject', 'task_subject'),
    ref('member_id', 'Member', 'member', { quickAdd: true }), ref('episode_id', 'Episode', 'episode'), ref('referral_id', 'Referral', 'referral'), ref('lead_id', 'Lead', 'lead'),
    ref('authorization_id', 'Authorization', 'authorization'), ref('claim_id', 'Claim', 'claim'),
    ref('organization_id', 'Organization', 'organization'), ref('contact_id', 'Contact', 'contact'), ref('opportunity_id', 'Opportunity', 'opportunity'), ref('parent_task_id', 'Parent task', 'task'), ref('blocked_by_id', 'Blocked by', 'task'),
    /** The goal of the member's care plan the work serves. */ ref('goal_id', 'Goal in the care plan', 'care_plan_goal'),
    area('description', 'Details', { withCase: true, inAlarm: true }), json('description_rich', 'Formatted details', { withCase: true, inAlarm: true }), { key: 'checklist', label: 'Checklist', type: 'json', withCase: true, inAlarm: true }, tags('labels', 'Labels'),
    text('recurrence', 'Recurrence', { }), num('estimate_minutes', 'Estimate (minutes)', { min: 0, max: 2400 }),
    datetime('completed_at', 'Completion date', { readOnly: true }), user('completed_by', 'Completed by', { readOnly: true }), text('source', 'Source', { readOnly: true }), text('source_key', 'Workflow step', { readOnly: true }), text('rule_version', 'Made under', { readOnly: true }),
    num('position', 'Order', { readOnly: true }), datetime('reminded_at', 'Reminder sent', { readOnly: true }), json('watcher_ids', 'Watchers'), num('occurrence', 'Occurrence', { readOnly: true }), text('repeat_of', 'Repeats from', { readOnly: true }),
    taskCoverField,
    /** For finding work that carries a file (TASK-114): worked out, never typed. */
    { key: 'has_files', label: 'Has files', type: 'boolean', readOnly: true, sql: (a: string) => `exists (select 1 from doc_link l join o_document d on d.id = l.document_id and d.deleted_at is null where l.agency_id = ${a}.agency_id and l.object = 'task' and l.record_id = ${a}.id)` },
  ],
  sections: [
    { key: 'main', label: 'Task', columns: 2, fields: ['subject', 'type', 'status', 'status_detail', 'priority', 'assignee_id', 'backup_assignee_id', 'queue_id', 'due_date', 'due_time', 'start_date', 'remind_at', 'recurrence', 'estimate_minutes'] },
    { key: 'about', label: 'About', columns: 2, fields: ['member_id', 'episode_id', 'referral_id', 'authorization_id', 'claim_id', 'lead_id', 'organization_id', 'contact_id', 'opportunity_id', 'parent_task_id', 'blocked_by_id', 'goal_id'] },
    { key: 'detail', label: 'Details', columns: 1, fields: ['description', 'labels'] },
    { key: 'done', label: 'Completion', columns: 2, fields: ['outcome', 'completed_at', 'completed_by', 'source', 'due_date_basis'] },
  ],
  listColumns: ['subject', 'status', 'priority', 'due_date', 'assignee_id', 'member_id', 'type'],
  related: [{ object: 'task', field: 'parent_task_id', label: 'Subtasks' }],
  defaultSort: { field: 'due_date', dir: 'asc' },
  hooks: {
    // A task the system asked for is finished or cancelled with a reason, so the work it stands for is never lost.
    beforeDelete: async (ctx, raw) => {
      if (raw.source_key) throw badRequest('This task was created by the system. Complete it, or cancel it with a reason.');
      // Somebody else's task is deleted only where the agency allows it (TASK-101).
      if (ctx.userId && !ctx.userId.startsWith('system') && raw.created_by !== ctx.userId && !(await mayDeleteOthers(ctx))) throw forbidden('Only the person who made this task can delete it.');
    },
    beforeSave: async (ctx, next, existing) => {
      // Task settings: an agency status decides the fixed status it belongs to; some categories must be linked to a member.
      const [agency] = await ctx.query<{ settings: Record<string, unknown> }>(`select settings from agency where id = $1`, [ctx.agencyId]);
      const todo = (agency?.settings?.todo ?? {}) as { statuses?: Array<{ key: string; label: string; category: string; active: boolean }>; memberRequired?: string[]; evidenceTypes?: string[]; priorities?: Record<string, string> };
      // Without a priority of its own a new task takes the usual one of its type (Admin, Task settings).
      if (!existing && !next.priority) next.priority = todo.priorities?.[String(next.type ?? '')] ?? 'normal';
      if (typeof next.status_detail === 'string' && next.status_detail) {
        const detail = (todo.statuses ?? []).find((s) => s.key === next.status_detail);
        if (!detail) throw badRequest('That status is not in the agency’s list.');
        if (!detail.active && next.status_detail !== existing?.status_detail) throw badRequest(`The status “${detail.label}” is no longer used.`);
        next.status = detail.category;
      } else if (next.status !== undefined && next.status !== existing?.status && existing?.status_detail && next.status_detail === undefined) next.status_detail = null;
      const type = String(next.type !== undefined ? next.type : existing?.type ?? '');
      const memberId = next.member_id !== undefined ? next.member_id : existing?.member_id;
      if ((todo.memberRequired ?? []).includes(type) && !memberId) throw badRequest('Tasks in this category must be linked to a member.');
      // Someone who asked not to be contacted is not called either.
      const [callsLead, callsContact] = ['lead_id', 'contact_id'].map((k) => next[k] ?? existing?.[k] ?? null);
      if (type === 'call' && (callsLead || callsContact) && (!existing || next.type !== undefined || next.lead_id !== undefined || next.contact_id !== undefined)) {
        const [no] = await ctx.query(`select 1 from o_lead where agency_id = $1 and id = $2 and do_not_contact union all select 1 from o_contact where agency_id = $1 and id = $3 and do_not_contact`, [ctx.agencyId, callsLead, callsContact]);
        if (no) throw badRequest('This person asked not to be contacted. You can’t schedule a call.');
      }
      await assertCrisisWords(ctx, next, existing);
      if (existing && !ctx.system && ctx.userId && ctx.userId !== 'system-automation' && !ctx.can('task.edit_others') && existing.assignee_id !== ctx.userId && existing.created_by !== ctx.userId) await assertTeamTask(ctx, existing);
      // Cancelling needs a reason (TASK-005); reopening clears it.
      if (next.status === 'cancelled' && existing?.status !== 'cancelled' && !String(next.cancel_reason ?? existing?.cancel_reason ?? '').trim()) throw badRequest('Cancellation reason is required.');
      if (next.status && next.status !== 'cancelled' && existing?.status === 'cancelled' && next.cancel_reason === undefined) next.cancel_reason = null;
      if (!existing && next.source_key) { plainWords('A task', next.subject as string, next.description as string); for (const k of ['subject', 'description'] as const) if (typeof next[k] === 'string') next[k] = await inOwnWords(ctx.agencyId, next[k]); }
      // Which roles assign, complete and cancel is the agency's choice (TASK-241). What the product does by itself is not asked, and taking a task for yourself is not assigning it.
      if (!ctx.system && ctx.userId !== 'system-automation') {
        const given = typeof next.assignee_id === 'string' && next.assignee_id && next.assignee_id !== ctx.userId && next.assignee_id !== existing?.assignee_id && !next.source_key;
        if (given && !ctx.can('task.assign')) throw forbidden('Your role does not assign tasks to other people.');
        if (next.status === 'done' && existing?.status !== 'done' && !ctx.can('task.complete')) throw forbidden('Your role does not complete tasks.');
        if (next.status === 'cancelled' && existing?.status !== 'cancelled' && !ctx.can('task.cancel')) throw forbidden('Your role does not cancel tasks.');
      }
      // Every task says where it came from (TASK-004): a person, unless a workflow, rule or file set it.
      if (!existing && !next.source) next.source = 'person';
      // A task on an authorization or a claim is about that record's member, with the same privacy.
      for (const [field, table] of [['authorization_id', 'o_authorization'], ['claim_id', 'o_claim']] as const) {
        if (typeof next[field] !== 'string' || !next[field] || next[field] === existing?.[field] || (next.member_id ?? existing?.member_id)) continue;
        const [of] = await ctx.query<{ member_id: string | null }>(`select member_id from ${table} where agency_id = $1 and id = $2`, [ctx.agencyId, next[field]]);
        if (of?.member_id) next.member_id = of.member_id;
      }
      await taskDefaults(ctx, next, existing);
      // A task put in a team queue waits there for someone to take it: it is not given to whoever created it.
      if (!existing && typeof next.queue_id === 'string' && next.queue_id && next.assignee_id === ctx.userId) next.assignee_id = null;
      const closing = next.status && ['done'].includes(String(next.status)) && existing?.status !== 'done';
      // A task finished by an automatic step has no person as its completer (the automation is not a member of the agency).
      // A type of task that asks for proof is completed only with a file or a note on it (TASK-014).
      if (closing && existing && ctx.userId !== 'system-automation' && (next.source ?? existing.source) !== 'workflow' && (todo.evidenceTypes ?? []).includes(type)) {
        // A note with a sensitive tag is proof too; nothing is said about it.
        const [proof] = await openTags('follow-up', () => ctx.query(`select 1 from doc_link where agency_id = $1 and object = 'task' and record_id = $2 union all select 1 from o_note where agency_id = $1 and from_task_id = $2 and deleted_at is null limit 1`, [ctx.agencyId, String(existing.id)]));
        if (!proof) throw badRequest('This task needs evidence. Attach a file or write a note from it first.');
      }
      // Formatting of the description is kept beside its plain words; words written any other way drop it.
      if (typeof next.description_rich === 'string') { const read = readNote(next.description_rich); next.description = read.text || null; next.description_rich = read.html; }
      else if (next.description !== undefined && next.description !== existing?.description && next.description_rich === undefined) next.description_rich = null;
      if (closing) { next.completed_at = now().toISOString(); next.completed_by = ctx.userId === 'system-automation' ? null : ctx.userId; }
      if (next.status && next.status !== 'done' && existing?.status === 'done') { next.completed_at = null; next.completed_by = null; }
      // The person a task is assigned to owns it, so record access (own or team) always lets them see it.
      if (typeof next.assignee_id === 'string' && next.assignee_id) next.owner_id = next.assignee_id;
      // A new reminder time is sent again.
      if (next.remind_at !== undefined && next.remind_at !== existing?.remind_at) next.reminded_at = null;
      if (next.recurrence !== undefined && next.recurrence !== null && next.recurrence !== '' && !parseRule(String(next.recurrence))) throw badRequest('Choose how often the task repeats.');
      if (next.watcher_ids !== undefined && next.watcher_ids !== null && (!Array.isArray(next.watcher_ids) || (next.watcher_ids as unknown[]).some((v) => typeof v !== 'string') || (next.watcher_ids as unknown[]).length > 50)) throw badRequest('Followers must be people in the agency.');
      await quietTask(ctx, next, existing);
      if (!existing && ctx.system && next.member_id && next.subject && next.source && next.source !== 'person') next.subject = await namedSubject(ctx, next);
      await taskOfCase(ctx, next, existing);
      await checkTaskLinks(ctx, next, existing);
    },
  },
});
void money;
