// Workforce record types: staff profiles, credentials and other items that expire, exclusion screening,
// payer enrollment, the training catalog with its requirements, assignments and completions, supervisors
// of record and hour logs, time off, onboarding and offboarding checklists, check-in notes and targets.
// Agencies can rename labels, add fields and change dropdown values for all of them in Setup.
import { now } from '../../lib/clock.js';
import { dayIn } from '../../lib/agency-date.js';
import { badRequest, fieldError, fieldErrors, forbidden } from '../../lib/errors.js';
import './identity.js';
import { defineObject, definePicklist as list, getObject } from '../../platform/registry.js';
import type { Ctx } from '../../lib/context.js';
import type { HookContext } from '../../platform/types.js';
import { area, bool, date, datetime, email, json, multi, num, phone, pick, ref, tags, text, url, user } from '../../objects/helpers.js';
import { count, isRequired } from '../../lib/words.js';
import { query } from '../../db/client.js';
import { missingSource, requirementStatus } from './logic.js';
import { supervisorReads, workforceSettings, type SupervisorSees } from './settings.js';

const c = (value: string, label: string, color?: string, closed?: boolean) => ({ value, label, color, closed });

/** Writes made by the workforce module itself carry this marker so hooks can tell them from a person's edit. */
export const INTERNAL = '__workforce';
/** Health items hold a status and dates, and are read by HR and by the person. */
export const HEALTH_TYPES = ['tb_test', 'immunization'];
const takeInternal = (next: Record<string, unknown>) => { const own = next[INTERNAL] === true; delete next[INTERNAL]; return own; };
const merged = (next: Record<string, unknown>, existing: Record<string, unknown> | null) => (key: string) => (next[key] !== undefined ? next[key] : existing?.[key]);

/** The people this person supervises, where the agency lets supervisors read this part (Staff settings). */
const supervised = (ctx: Ctx, param: (value: unknown) => string, part: SupervisorSees) => (supervisorReads(ctx.agency, part) ? ` or t.user_id in (select p.user_id from o_staff_profile p where p.agency_id = t.agency_id and p.supervisor_id = ${param(ctx.user.id)} and p.deleted_at is null)` : '');
/** HR-only rows: people with the HR permission, plus the person the row is about, plus their supervisor where the agency chose that. */
const hrOrSelf = (part: SupervisorSees) => (ctx: Ctx, param: (value: unknown) => string) => (ctx.can('workforce.hr') ? null : `(t.user_id = ${param(ctx.user.id)}${supervised(ctx, param, part)})`);
/** A record about one colleague: that person, their supervisor on file, and who manages staff or holds one of these permissions. `also` names further columns that let somebody in. */
const aboutStaff = (column: string, also: string[] = [], permissions: string[] = []) => (ctx: Ctx, param: (value: unknown) => string) => {
  if (['workforce.manage', 'workforce.hr', ...permissions].some((p) => ctx.can(p))) return null;
  const me = param(ctx.user.id);
  return `(${[column, ...also].map((c) => `t.${c} = ${me}`).join(' or ')} or t.${column} in (select sp.user_id from o_staff_profile sp where sp.agency_id = t.agency_id and sp.supervisor_id = ${me} and sp.deleted_at is null))`;
};
/** Training records: the person, their supervisor where the agency lets supervisors read training, and the people who manage or audit training. */
const ownTraining = (ctx: Ctx, param: (value: unknown) => string) => (['training.manage', 'workforce.manage', 'workforce.hr', 'compliance.manage', 'credentialing.read'].some((p) => ctx.can(p)) ? null : `(t.user_id = ${param(ctx.user.id)}${supervised(ctx, param, 'training')})`);
/** What HR keeps about a person is changed by HR and by the person: a supervisor who may read it does not write it. */
const hrOrSelfWrites = async (ctx: HookContext, next: Record<string, unknown>, existing: Record<string, unknown> | null, what: string) => {
  if (existing && next.user_id !== undefined && next.user_id !== existing.user_id) throw badRequest(`${what} stay with the person they were entered for.`);
  if (ctx.system || (existing?.user_id ?? next.user_id) === ctx.userId) return;
  const [held] = await ctx.query<{ permissions: string[] }>(`select held_permissions($1, $2) as permissions`, [ctx.agencyId, ctx.userId]);
  if (!held?.permissions.some((p) => p === 'workforce.hr' || p === '*')) throw forbidden('Only HR and the staff member can change this.');
};

// ----- Dropdown lists -----
list('wf_role', 'Role', [
  c('agency_admin', 'Agency Admin'), c('supervisor', 'Supervisor'), c('care_manager', 'Care Manager'), c('intake_coordinator', 'Intake Coordinator'), c('clinician', 'Clinician'),
  c('billing_specialist', 'Billing Specialist'), c('privacy_officer', 'Privacy Officer'), c('trainee', 'Trainee'), c('auditor', 'Auditor (read-only)'), c('outreach_marketing', 'Community Relations'), c('executive_director', 'Executive Director'), c('grants_manager', 'Grants Manager'), c('hr', 'HR'),
]);
list('wf_employment_type', 'Employment type', ['Full time', 'Part time', 'Per diem', 'Contractor', 'Intern or trainee', 'Volunteer']);
list('wf_staff_classification', 'Staff classification', [c('clinical', 'Clinical'), c('non_clinical', 'Non-clinical')], true);
list('wf_staff_status', 'Employment status', [c('onboarding', 'Onboarding', 'blue'), c('active', 'Active', 'green'), c('on_leave', 'On leave', 'gold'), c('offboarding', 'Offboarding', 'orange'), c('former', 'Inactive', 'default', true)]);
list('wf_department', 'Department', ['Care management', 'Clinical', 'Intake', 'Outreach', 'Billing', 'Administration', 'Compliance']);
list('wf_credential_type', 'Credential type', [
  c('professional_license', 'Professional license'), c('certification', 'Certification'), c('board_certification', 'Board certification'), c('dea', 'DEA registration'),
  c('medi_cal_enrollment', 'Medi-Cal provider enrollment'), c('liability_insurance', 'Liability insurance certificate'), c('background_check', 'Background check'),
  c('fingerprint_clearance', 'Fingerprint clearance'), c('tb_test', 'TB test'), c('immunization', 'Immunization'), c('cpr', 'CPR and first aid'),
  c('drivers_license', 'Driver’s license'), c('auto_insurance', 'Auto insurance'), c('motor_vehicle_record', 'Motor vehicle record'), c('confidentiality_agreement', 'Signed confidentiality agreement'), c('device_encryption', 'Encrypted computer confirmation'), c('other', 'Other'),
]);
// The license types a decision can ask for, and the standings. Which of them count is said where the decision is made (license.ts).
list('wf_override_license', 'License type', [c('physician', 'Licensed Physician'), c('np', 'Nurse Practitioner'), c('psych_np', 'Psychiatric Nurse Practitioner'), c('pa', 'Physician Assistant'), c('psych_pa', 'Psychiatric Physician Assistant'), c('rn', 'Registered Nurse'), c('lvn', 'Licensed Vocational Nurse'), c('pharmacist', 'Licensed Pharmacist'), c('lcsw', 'Licensed Clinical Social Worker'), c('lpcc', 'Licensed Professional Clinical Counselor'), c('lmft', 'Licensed Marriage and Family Therapist'), c('psychologist', 'Licensed Psychologist'), c('lep', 'Licensed Educational Psychologist'), c('other', 'Other')], true);
list('wf_license_standing', 'Standing', [c('licensed', 'Licensed'), c('waivered', 'Waivered'), c('registered', 'Registered'), c('clinical_trainee', 'Clinical Trainee')], true);
list('wf_credential_subject', 'Subject', [c('staff', 'Staff member'), c('agency', 'Agency'), c('site', 'Site')], true);
list('wf_verification_status', 'Verification', [c('not_verified', 'Not verified', 'default'), c('pending', 'Pending verification', 'gold'), c('verified', 'Verified', 'green')], true);
list('wf_screening_list', 'List checked', [
  c('oig_leie', 'OIG exclusion list (LEIE)'), c('sam', 'SAM.gov exclusions'), c('medi_cal_suspended', 'Medi-Cal Suspended and Ineligible Provider List'),
  c('license_board', 'State license board'), c('npdb', 'National Practitioner Data Bank'), c('nppes', 'NPI registry (NPPES)'), c('dea', 'DEA registration'), c('board_certification', 'Board certification'), c('other', 'Other'),
]);
list('wf_screening_result', 'Result', [c('clear', 'No match', 'green'), c('possible_match', 'Possible match', 'orange'), c('confirmed_match', 'Confirmed match', 'red'), c('not_a_match', 'Not a match', 'cyan')], true);
list('wf_enrollment_status', 'Enrollment status', [c('not_started', 'Not started', 'default'), c('submitted', 'Submitted', 'blue'), c('in_process', 'In process', 'gold'), c('waitlisted', 'Waitlisted', 'gold'), c('approved', 'Approved', 'green'), c('suspended', 'Suspended', 'red'), c('denied', 'Denied', 'red', true), c('ended', 'Ended', 'default', true)], true);
list('wf_payer_id_type', 'ID type on claims', [c('G2', 'Payer provider ID'), c('0B', 'State license number'), c('1G', 'UPIN'), c('LU', 'Location number')], true);
list('wf_payer_assignment', 'Assignment', [c('A', 'Accepted'), c('B', 'Accepted for laboratory services only'), c('C', 'Not accepted')], true);
list('wf_eligibility_npi', 'NPI on eligibility checks', [c('agency', 'Agency NPI'), c('own', 'Staff member’s NPI')], true);
list('wf_enrollment_kind', 'Enrollment type', [c('individual', 'Individual'), c('group', 'Group'), c('site_addition', 'Site addition')]);
list('wf_training_category', 'Training category', ['Platform basics', 'HIPAA privacy and security', 'Cultural competence', 'Mandated reporting', 'Harassment prevention', 'De-escalation and safety', 'Fraud, waste and abuse', 'Program and plan training', 'Clinical skills', 'Policy acknowledgment', 'Other']);
list('wf_training_format', 'Format', [c('self_paced', 'Self-paced (video or PDF)'), c('instructor_led', 'Instructor-led session'), c('webinar', 'Live webinar'), c('external_link', 'External link'), c('skills_checklist', 'Skills checklist'), c('policy_ack', 'Policy acknowledgment')]);
list('wf_training_owner', 'Owner type', [c('internal', 'Agency'), c('plan', 'A health plan'), c('law', 'Law or regulation'), c('other', 'Other')]);
list('wf_course_status', 'Course status', [c('active', 'Active', 'green'), c('draft', 'Draft', 'default'), c('retired', 'Retired', 'default', true)], true);
list('wf_requirement_label', 'Requirement', [c('required', 'Required', 'red'), c('recommended', 'Recommended', 'blue'), c('ce', 'Continuing education (recorded only)', 'default')], true);
list('wf_requirement_status', 'Source status', [c('confirmed', 'Confirmed', 'green'), c('to_confirm', 'To confirm', 'gold'), c('to_confirm_source_changed', 'To confirm (source changed)', 'orange'), c('not_required', 'Not required', 'default')], true);
list('wf_source_type', 'Source type', [c('law', 'Law or regulation'), c('plan', 'Health plan'), c('agency_policy', 'Agency policy')], true);
list('wf_assignment_status', 'Assignment status', [c('assigned', 'Assigned', 'blue'), c('in_progress', 'In progress', 'gold'), c('completed', 'Completed', 'green', true), c('no_longer_required', 'No longer required', 'default', true)], true);
list('wf_proof_type', 'Proof', [c('attestation', 'Attestation'), c('certificate', 'Certificate'), c('knowledge_check', 'Knowledge check'), c('pass_fail', 'Pass or fail'), c('plan_verified', 'Plan verified'), c('external_ce', 'External CE')], true);
list('wf_completion_status', 'Completion status', [c('verified', 'Verified', 'green'), c('pending_verification', 'Pending verification', 'gold'), c('rejected', 'Rejected', 'red'), c('superseded', 'Superseded', 'default')], true);
list('wf_supervisee_type', 'Supervisee type', ['MFT trainee', 'Registered associate (AMFT, ASW, APCC)', 'Social work intern', 'Other student', 'Peer or CHW in training', 'Not a trainee']);
list('wf_hours_category', 'Hours category', [c('direct_client', 'Direct client contact'), c('non_clinical', 'Non-clinical work'), c('individual_supervision', 'Individual or triadic supervision'), c('group_supervision', 'Group supervision'), c('training', 'Training and workshops'), c('other', 'Other')]);
list('wf_hours_status', 'Hours status', [c('draft', 'Draft', 'default'), c('submitted', 'Submitted', 'blue'), c('approved', 'Approved', 'green', true), c('returned', 'Returned', 'orange'), c('corrected', 'Corrected', 'default', true)], true);
list('wf_supervision_kind', 'Supervision', [c('individual', 'Individual or triadic'), c('group', 'Group only')], true);
list('wf_time_off_status', 'Request status', [c('pending', 'Pending', 'gold'), c('approved', 'Approved', 'green', true), c('declined', 'Denied', 'red', true), c('cancelled', 'Canceled', 'default', true)], true);
list('wf_checklist_kind', 'Checklist kind', [c('onboarding', 'Onboarding'), c('offboarding', 'Offboarding')], true);
list('wf_checklist_status', 'Checklist status', [c('in_progress', 'In progress', 'blue'), c('completed', 'Completed', 'green', true), c('cancelled', 'Canceled', 'default', true)], true);
list('wf_checkin_type', 'Entry type', ['Check-in', 'Performance review', 'Goal setting', 'Recognition', 'Coaching', 'Corrective action']);
list('wf_target_metric', 'Metric', [c('notes_signed', 'Notes signed'), c('outreach_attempts', 'Outreach attempts'), c('appointments_completed', 'Appointments completed'), c('caseload', 'Members on caseload'), c('documented_hours', 'Documented hours')], true);
list('wf_target_period', 'Period', [c('week', 'Week'), c('month', 'Month')], true);

// ----- Staff -----
/** What the agency requires for this person's classification and the profile does not have. */
export function missingOnProfile(agency: Parameters<typeof workforceSettings>[0], value: (key: string) => unknown): string[] {
  const needs = workforceSettings(agency).requiredByType[String(value('staff_classification') ?? '')] ?? [];
  return needs.filter((key) => { const v = value(key); return v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length); });
}
defineObject({
  key: 'staff_profile', label: 'Staff profile', plural: 'Staff profiles', group: 'workforce', icon: 'idcard', hidden: true, route: '/workforce/staff',
  description: 'Staff profile',
  nameField: 'display_name',
  fields: [
    user('user_id', 'Staff member', { required: true, unique: true }), text('display_name', 'Name', { searchable: true, readOnly: true }),
    text('legal_name', 'Legal name', { searchable: true }), text('preferred_name', 'Preferred name', { searchable: true }), text('pronouns', 'Pronouns', { maxLength: 40 }),
    text('job_title', 'Job title', { searchable: true }), pick('department', 'Department', 'wf_department'), ref('site_id', 'Site', 'site'),
    pick('employment_type', 'Employment type', 'wf_employment_type'), pick('status', 'Employment status', 'wf_staff_status', { default: 'active', required: true }),
    date('start_date', 'Start date'), date('end_date', 'End date'),
    user('supervisor_id', 'Direct supervisor'), bool('can_supervise', 'Clinical supervisor', { readOnly: true, help: 'HR gives this on the staff file, one person at a time.' }),
    text('supervising_license', 'Supervising license', { readOnly: true }), text('can_supervise_set_by', 'Clinical supervisor set by', { readOnly: true }), datetime('can_supervise_set_at', 'Clinical supervisor set on', { readOnly: true }),
    text('credential_suffix', 'Credential suffix', { }), text('npi', 'NPI', { format: 'npi' }), text('taxonomy_code', 'Taxonomy code', { maxLength: 20 }),
    pick('staff_classification', 'Staff classification', 'wf_staff_classification'), bool('is_external', 'External'), bool('own_computer', 'Uses their own computer'), text('external_organization', 'Organization', { visibleWhen: { field: 'is_external', in: [true] } }),
    multi('languages', 'Languages', 'language'), tags('specialties', 'Specialties'), tags('populations', 'Populations served'), text('availability_note', 'Availability'),
    json('program_ids', 'Programs', { readOnly: true }),
    json('limit_program_ids', 'Leads and referrals limited to programs', { readOnly: true, listOf: 'program' }), json('limit_counties', 'Leads and referrals limited to counties', { readOnly: true }), json('limit_site_ids', 'Leads and referrals limited to sites', { readOnly: true, listOf: 'site' }), json('payer_ids', 'Health plans', { listOf: 'payer', help: 'Decides which plan training is assigned, beside the plans of the person’s open cases.' }),
    phone('work_phone', 'Work phone'), text('work_phone_extension', 'Extension', { maxLength: 10 }), email('work_email', 'Work email'), url('photo_url', 'Photo URL'), area('about', 'About'),
    num('caseload_capacity', 'Caseload capacity', { min: 0, max: 1000 }), num('fte', 'FTE', { min: 0, max: 1 }),
    text('caqh_id', 'CAQH ID', { maxLength: 20 }), date('caqh_last_attested', 'CAQH last attested'), date('caqh_next_due', 'CAQH attestation due date', { }),
    date('recredential_due', 'Recredentialing due date'),
  ],
  sections: [
    { key: 'main', label: 'Job', columns: 3, fields: ['user_id', 'legal_name', 'preferred_name', 'pronouns', 'job_title', 'department', 'site_id', 'employment_type', 'status', 'start_date', 'end_date', 'fte', 'is_external', 'external_organization', 'own_computer'] },
    { key: 'team', label: 'Supervisor and team', columns: 3, fields: ['supervisor_id', 'can_supervise', 'supervising_license', 'caseload_capacity', 'payer_ids'] },
    { key: 'skills', label: 'Credentials and languages', columns: 3, fields: ['credential_suffix', 'staff_classification', 'npi', 'taxonomy_code', 'languages', 'specialties', 'populations', 'availability_note'] },
    { key: 'contact', label: 'Work contact', columns: 3, fields: ['work_phone', 'work_phone_extension', 'work_email', 'photo_url', 'about'] },
    { key: 'caqh', label: 'CAQH profile', columns: 3, fields: ['caqh_id', 'caqh_last_attested', 'caqh_next_due', 'recredential_due'] },
  ],
  listColumns: ['display_name', 'job_title', 'department', 'status', 'supervisor_id', 'employment_type', 'start_date'],
  related: [{ object: 'staff_credential', field: 'profile_id', label: 'Credentials' }],
  defaultSort: { field: 'display_name', dir: 'asc' },
  hooks: {
    beforeSave: async (ctx, next, existing) => {
      const own = takeInternal(next);
      const value = merged(next, existing);
      if (!own && !ctx.system) {
        const [agency] = await ctx.query<{ settings: Record<string, unknown> }>('select settings from agency where id = $1', [ctx.agencyId]);
        const asked = missingOnProfile(agency!, value).filter((key) => !existing || next[key] !== undefined || next.staff_classification !== undefined);
        if (asked.length) { const fields = asked.map((key) => ({ path: key, message: isRequired(getObject('staff_profile')!.fields.find((f) => f.key === key)!.label) })); throw fieldErrors(fields.map((f) => f.message).join(' '), fields); }
      }
      if (value('supervisor_id') && value('supervisor_id') === value('user_id')) throw badRequest('A person cannot be their own supervisor.');
      if (value('end_date') && value('start_date') && String(value('end_date')) < String(value('start_date'))) throw badRequest('The last day cannot be before the start date.');
      if (next.user_id !== undefined || !existing) {
        const rows = await ctx.query<{ name: string }>(`select u.name from membership m join "user" u on u.id = m.user_id where m.agency_id = $1 and m.user_id = $2`, [ctx.agencyId, value('user_id')]);
        if (!rows[0]) throw badRequest('Choose a person who has an account in this agency.');
        next.display_name = rows[0].name;
      }
      if (next.can_supervise !== undefined && Boolean(next.can_supervise) !== Boolean(existing?.can_supervise)) { next.can_supervise_set_by = ctx.userName; next.can_supervise_set_at = now().toISOString(); }
    },
    beforeDelete: () => { throw badRequest('A staff profile cannot be deleted. Deactivate the person on the Access tab.'); },
  },
});

defineObject({
  key: 'staff_emergency_contact', label: 'Emergency contact', plural: 'Emergency contacts', group: 'workforce', icon: 'phone', hidden: true,
  description: 'Staff emergency contact',
  nameField: 'name', rowFilter: hrOrSelf('emergency_contacts'),
  fields: [
    user('user_id', 'Staff member', { required: true }), text('name', 'Contact name', { required: true }), text('relationship', 'Relationship'),
    phone('phone', 'Phone', { required: true }), phone('phone_alt', 'Alternate phone'), email('email', 'Email'), bool('is_primary', 'Primary contact', { default: true }), area('notes', 'Notes'),
  ],
  sections: [{ key: 'main', label: 'Emergency contact', columns: 2, fields: ['user_id', 'name', 'relationship', 'phone', 'phone_alt', 'email', 'is_primary', 'notes'] }],
  listColumns: ['user_id', 'name', 'relationship', 'phone', 'is_primary'],
  hooks: {
    beforeSave: (ctx, next, existing) => hrOrSelfWrites(ctx, next, existing, 'Emergency contacts'),
  },
});

// ----- Personal contact details (WORK-001): one entry per person, read by HR and the person. -----
defineObject({
  key: 'staff_personal_contact', label: 'Personal contact', plural: 'Personal contact', items: 'Personal contacts', group: 'workforce', icon: 'home', hidden: true,
  description: 'Home address, personal phone and personal email of a staff member',
  nameTemplate: '{city}', rowFilter: hrOrSelf('personal_contact'),
  fields: [
    user('user_id', 'Staff member', { required: true, unique: true }), phone('mobile_phone', 'Mobile phone'), phone('home_phone', 'Home phone'), email('email', 'Personal email'),
    text('street', 'Street address'), text('unit', 'Apartment or unit', { maxLength: 40 }), text('city', 'City'), pick('state', 'State', 'us_state'), text('zip', 'ZIP code', { format: 'zip' }),
  ],
  sections: [{ key: 'main', label: 'Personal contact', columns: 2, fields: ['user_id', 'mobile_phone', 'home_phone', 'email', 'street', 'unit', 'city', 'state', 'zip'] }],
  listColumns: ['mobile_phone', 'home_phone', 'email', 'street', 'city', 'zip'],
  hooks: { beforeSave: (ctx, next, existing) => hrOrSelfWrites(ctx, next, existing, 'Personal contact details') },
});

// ----- Staff documents (WORK-011): filed under a category with an optional expiry. HR-only ones are read by HR and the person alone. -----
list('wf_document_category', 'Staff document category', [c('hiring', 'Hiring'), c('agreement', 'Agreement'), c('identification', 'Identification'), c('health', 'Health'), c('performance', 'Performance'), c('policy', 'Policy'), c('other', 'Other')]);
// What a worker adds waits until HR accepts it (staff-file-actions.ts). What HR files itself counts at once, and has no status.
list('wf_document_status', 'Staff document status', [c('waiting', 'Waiting for HR', 'gold'), c('accepted', 'Accepted', 'green'), c('returned', 'Sent back', 'orange')], true);
defineObject({
  key: 'staff_document', label: 'Staff document', plural: 'Staff documents', group: 'workforce', icon: 'file', hidden: true, everyoneViews: true, writePermission: 'workforce.hr',
  description: 'Document kept about a staff member',
  nameField: 'title',
  fields: [
    user('user_id', 'Staff member', { required: true }), text('title', 'Title', { required: true, searchable: true }), pick('category', 'Category', 'wf_document_category', { required: true }),
    ref('document_id', 'File', 'document'), date('expires_on', 'Expires on'), bool('hr_only', 'Only HR and the person', { default: true }), area('notes', 'Notes'),
    pick('status', 'Status', 'wf_document_status', { readOnly: true }), text('return_reason', 'Sent back because', { readOnly: true }), user('decided_by', 'Decided by', { readOnly: true }), datetime('decided_at', 'Decided on', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'Document', columns: 2, fields: ['user_id', 'title', 'category', 'document_id', 'expires_on', 'hr_only', 'notes', 'status', 'return_reason', 'decided_by', 'decided_at'] }],
  listColumns: ['title', 'category', 'document_id', 'expires_on', 'hr_only'],
  defaultSort: { field: 'created_at', dir: 'desc' },
  rowFilter: (ctx, param) => (ctx.can('workforce.hr') ? null : `(t.user_id = ${param(ctx.user.id)} or (t.hr_only is not true and t.user_id in (select p.user_id from o_staff_profile p where p.agency_id = t.agency_id and p.supervisor_id = ${param(ctx.user.id)} and p.deleted_at is null)))`),
});

// ----- What a staff member holds that belongs to the agency (WORK-012). It is on the list of what to return when they leave. -----
list('wf_equipment_type', 'Equipment type', ['Laptop', 'Phone', 'Tablet', 'Keys', 'Badge', 'Vehicle', 'Other']);
defineObject({
  key: 'staff_equipment', label: 'Equipment', plural: 'Equipment', items: 'Equipment items', group: 'workforce', icon: 'laptop', hidden: true, everyoneViews: true, writePermission: 'workforce.manage', dateField: 'issued_on',
  description: 'Equipment issued to a staff member',
  nameField: 'name',
  fields: [
    user('user_id', 'Staff member', { required: true }), pick('type', 'Type', 'wf_equipment_type', { required: true }), text('name', 'Item', { required: true, searchable: true }), text('asset_number', 'Asset or serial number', { searchable: true }),
    date('issued_on', 'Issued on', { required: true, default: '$today' }), date('returned_on', 'Returned on', { dates: 'not_future' }), text('condition_note', 'Condition'),
  ],
  sections: [{ key: 'main', label: 'Equipment', columns: 2, fields: ['user_id', 'type', 'name', 'asset_number', 'issued_on', 'returned_on', 'condition_note'] }],
  listColumns: ['name', 'type', 'asset_number', 'issued_on', 'returned_on'],
  defaultSort: { field: 'issued_on', dir: 'desc' },
  rowFilter: (ctx, param) => (ctx.can('workforce.manage') || ctx.can('workforce.hr') ? null : `(t.user_id = ${param(ctx.user.id)} or t.user_id in (select p.user_id from o_staff_profile p where p.agency_id = t.agency_id and p.supervisor_id = ${param(ctx.user.id)} and p.deleted_at is null))`),
  hooks: { beforeSave: (_ctx, next, existing) => { const value = merged(next, existing); if (value('returned_on') && String(dayText(value('returned_on'))) < String(dayText(value('issued_on')))) throw fieldError('returned_on', 'Returned on cannot be earlier than the day it was issued.'); } },
});

// ----- The agency's own contracts and the duties they set (WORK-329, WORK-331). Each duty is a task with a due date. -----
const contractsOnly = (ctx: Ctx) => (ctx.can('workforce.manage') || ctx.can('compliance.manage') ? null : 'false');
list('wf_contract_duty_type', 'Contract duty type', [c('deliverable', 'Deliverable'), c('report', 'Report')]);
defineObject({
  key: 'agency_contract', label: 'Contract', plural: 'Contracts', group: 'workforce', icon: 'file-protect', numberPrefix: 'AC', everyoneViews: true, writePermission: 'contracts.manage', dateField: 'end_date',
  description: 'A contract of the agency, its end and notice dates and its duties',
  nameField: 'name', rowFilter: contractsOnly,
  fields: [
    text('name', 'Contract', { required: true, searchable: true }), text('counterparty', 'Counterparty', { required: true, searchable: true }), json('program_ids_covered', 'Programs covered', { listOf: 'program' }),
    date('effective_date', 'Effective date', { required: true }), date('end_date', 'End or renewal date'), num('notice_days', 'Notice period (days)', { min: 0, max: 730 }),
    user('owner_id', 'Owner', { required: true, default: '$me' }), area('contacts', 'Contacts'), ref('document_id', 'Contract document', 'document'), area('notes', 'Notes'),
  ],
  sections: [{ key: 'main', label: 'Contract', columns: 2, fields: ['name', 'counterparty', 'program_ids_covered', 'effective_date', 'end_date', 'notice_days', 'owner_id', 'contacts', 'document_id', 'notes'] }],
  listColumns: ['name', 'counterparty', 'effective_date', 'end_date', 'notice_days', 'owner_id'],
  related: [{ object: 'contract_duty', field: 'contract_id', label: 'Duties' }],
  defaultSort: { field: 'end_date', dir: 'asc' },
});
defineObject({
  key: 'contract_duty', label: 'Contract duty', plural: 'Contract duties', group: 'workforce', icon: 'check-square', hidden: true, everyoneViews: true, writePermission: 'contracts.manage', dateField: 'due_date', route: '/o/agency_contract',
  description: 'A deliverable or report a contract asks for',
  nameField: 'title', rowFilter: contractsOnly,
  fields: [
    ref('contract_id', 'Contract', 'agency_contract', { required: true }), pick('type', 'Type', 'wf_contract_duty_type', { required: true, default: 'deliverable' }), text('title', 'Duty', { required: true, searchable: true }),
    date('due_date', 'Due date', { required: true }), num('repeats_months', 'Repeats every (months)', { min: 0, max: 60 }), user('owner_id', 'Owner', { required: true, default: '$me' }),
    text('source_clause', 'Contract clause'), date('done_on', 'Done on', { dates: 'not_future' }),
  ],
  sections: [{ key: 'main', label: 'Duty', columns: 2, fields: ['contract_id', 'type', 'title', 'due_date', 'repeats_months', 'owner_id', 'source_clause', 'done_on'] }],
  listColumns: ['title', 'type', 'due_date', 'owner_id', 'done_on'],
  defaultSort: { field: 'due_date', dir: 'asc' },
});

// The agency's own cost codes; SupportSync ships none. A retired code is not offered again and stays on old entries (WORK-190).
list('wf_cost_code', 'Cost code', []);

// ----- Credentials -----
list('wf_clearance_item', 'Clearance item', [c('background', 'Background check'), c('fingerprint', 'Fingerprint clearance'), c('tb', 'TB test'), c('license', 'Professional license'), c('oig', 'OIG exclusion check'), c('sam', 'SAM exclusion check'), c('medi_cal', 'Medi-Cal suspended list check'), c('hipaa', 'HIPAA training'), c('confidentiality', 'Confidentiality agreement'), c('encryption', 'Encrypted computer')], true);
// How a person qualifies to give one of the preventive benefits (worker-rules.ts). Certificates, CPR and training stay where they are kept and are read from there.
list('wf_worker_benefit', 'Service', [c('chw', 'Community health worker'), c('doula', 'Doula'), c('asthma', 'Asthma preventive services')], true);
list('wf_chw_pathway', 'Qualified by', [c('certificate', 'CHW certificate'), c('experience', 'Work experience')], true);
list('wf_doula_pathway', 'Qualified by', [c('training', 'Training'), c('experience', 'Experience')], true);
list('wf_asthma_pathway', 'Qualified by', [c('license', 'Professional license'), c('certificate', 'Asthma certificate')], true);
const forService = (...of: string[]) => ({ visibleWhen: { field: 'benefit', in: of } }); const neededFor = (of: string) => ({ ...forService(of), requiredWhen: [{ field: 'benefit', in: [of] }] }); const whenChw = { visibleWhen: { field: 'chw_pathway', in: ['experience'] } }; const doulaTrained = { visibleWhen: { field: 'doula_pathway', in: ['training'] } };
const doulaExperienced = { visibleWhen: { field: 'doula_pathway', in: ['experience'] } }; const asthmaTrained = { visibleWhen: { field: 'asthma_pathway', in: ['certificate'] } };
const WORKER_ONLY: Record<string, string[]> = { chw: ['chw_pathway', 'hours_worked', 'hours_from', 'hours_to', 'first_visit_on', 'skills_training', 'lived_experience'], doula: ['doula_pathway', 'training_hours', 'births_supported', 'years_experience', 'letters'], asthma: ['asthma_pathway', 'contact_hours'] };
defineObject({
  key: 'program_qualification', label: 'Program qualification', plural: 'Program qualifications', group: 'workforce', icon: 'safety-certificate', hidden: true, numberPrefix: 'PQ', writePermission: 'credentialing.manage', route: '/workforce/credentials',
  description: 'How a staff member qualifies for community health worker, doula or asthma services', nameTemplate: '{number}',
  fields: [
    user('user_id', 'Staff member', { required: true }), pick('benefit', 'Service', 'wf_worker_benefit', { required: true }),
    pick('chw_pathway', 'Qualified by', 'wf_chw_pathway', neededFor('chw')), pick('doula_pathway', 'Qualified by', 'wf_doula_pathway', neededFor('doula')), pick('asthma_pathway', 'Qualified by', 'wf_asthma_pathway', neededFor('asthma')),
    ref('credential_id', 'Certificate', 'staff_credential', { ...forService('chw', 'asthma'), offers: { key: 'user_id', from: 'user_id' } }),
    num('hours_worked', 'Hours worked', { min: 0, max: 100000, ...whenChw }), date('hours_from', 'Hours from', whenChw), date('hours_to', 'Hours to', whenChw), date('first_visit_on', 'First visit to a Medi-Cal member', whenChw), bool('skills_training', 'Skills training completed', whenChw),
    bool('lived_experience', 'Lived experience confirmed', forService('chw')),
    num('training_hours', 'Doula training hours', { min: 0, max: 5000, ...doulaTrained }), num('births_supported', 'Births supported', { min: 0, max: 10000, ...doulaTrained }), num('years_experience', 'Years of doula experience in the last seven years', { min: 0, max: 7, ...doulaExperienced }), num('letters', 'Letters of recommendation', { min: 0, max: 50, ...doulaExperienced }),
    num('contact_hours', 'Face-to-face client contact on asthma (hours)', { min: 0, max: 10000, ...asthmaTrained }),
    user('supervisor_id', 'Supervising provider', forService('chw', 'asthma')), text('supervisor_name', 'Supervising provider outside the agency', { maxLength: 200, ...forService('chw', 'asthma') }),
    ref('document_id', 'Proof', 'document'), date('ended_on', 'Last day in this service'), area('notes', 'Notes'),
  ],
  sections: [
    { key: 'main', label: 'Qualification', columns: 2, fields: ['user_id', 'benefit', 'chw_pathway', 'doula_pathway', 'asthma_pathway', 'credential_id', 'hours_from', 'hours_to', 'hours_worked', 'first_visit_on', 'skills_training', 'lived_experience', 'training_hours', 'births_supported', 'years_experience', 'letters', 'contact_hours'] },
    { key: 'more', label: 'Supervision and proof', columns: 2, fields: ['supervisor_id', 'supervisor_name', 'document_id', 'ended_on', 'notes'] },
  ],
  listColumns: ['number', 'user_id', 'benefit', 'supervisor_id', 'ended_on'],
  rowFilter: (ctx, param) => (['credentialing.manage', 'credentialing.read', 'workforce.manage', 'workforce.hr'].some((p) => ctx.can(p)) ? null : `(t.user_id = ${param(ctx.user.id)}${supervised(ctx, param, 'credentials')})`),
  hooks: {
    beforeSave: async (ctx, next, existing) => {
      const value = merged(next, existing); const b = String(value('benefit') ?? '');
      if (existing) for (const k of ['user_id', 'benefit']) if (next[k] !== undefined && next[k] !== existing[k]) throw fieldError(k, 'This stays as it was entered. Add another qualification instead.');
      if (!value(`${b}_pathway`)) throw fieldError(`${b}_pathway`, 'Qualified by is required.');
      if (value('hours_from') && value('hours_to') && String(value('hours_to')) < String(value('hours_from'))) throw fieldError('hours_to', 'The end can’t be before the start.');
      if (value('supervisor_id') && value('supervisor_id') === value('user_id')) throw fieldError('supervisor_id', 'Choose somebody else as the supervising provider.');
      if (value('credential_id')) {
        const [c1] = await ctx.query<{ user_id: string | null }>(`select user_id from o_staff_credential where agency_id = $1 and id = $2 and deleted_at is null`, [ctx.agencyId, value('credential_id')]);
        if (!c1 || c1.user_id !== value('user_id')) throw fieldError('credential_id', 'This certificate belongs to somebody else.');
      }
      if (!existing) { const [same] = await ctx.query(`select 1 from o_program_qualification where agency_id = $1 and user_id = $2 and benefit = $3 and deleted_at is null and ended_on is null`, [ctx.agencyId, value('user_id'), b]); if (same) throw fieldError('benefit', 'This person already has a qualification for this service. Edit that one.'); }
      // What belongs to another service does not stay behind it.
      for (const [of, keys] of Object.entries(WORKER_ONLY)) if (of !== b) for (const k of keys) if (value(k) !== null && value(k) !== undefined) next[k] = null;
    },
  },
});

// Letting somebody work before an item is in (clearance.ts): a named approver, a reason and an end date. Kept, never edited.
defineObject({
  key: 'clearance_override', label: 'Clearance override', plural: 'Clearance overrides', group: 'workforce', icon: 'safety-certificate', hidden: true, numberPrefix: 'CO', addOnly: true, kept: true, writePermission: 'credentialing.manage', route: '/workforce/credentials',
  description: 'An approval to work with members before a requirement is met',
  nameTemplate: '{number}',
  fields: [
    user('user_id', 'Staff member', { required: true }), pick('item', 'Requirement', 'wf_clearance_item', { required: true }), area('reason', 'Reason', { required: true }), date('ends_on', 'Ends on', { required: true }),
    user('approved_by', 'Approved by', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'Override', columns: 3, fields: ['number', 'user_id', 'item', 'ends_on', 'approved_by', 'reason'] }],
  listColumns: ['number', 'user_id', 'item', 'ends_on', 'approved_by'],
  defaultSort: { field: 'ends_on', dir: 'desc' },
  rowFilter: (ctx, param) => (ctx.can('credentialing.manage') || ctx.can('workforce.manage') || ctx.can('workforce.hr') || ctx.can('credentialing.read') ? null : `t.user_id = ${param(ctx.user.id)}`),
  hooks: {
    beforeSave: async (ctx, next) => {
      if (next.user_id === ctx.userId) throw badRequest('Another staff member approves an override for you.');
      const [agency] = await ctx.query<{ timezone: string }>('select timezone from agency where id = $1', [ctx.agencyId]);
      if (String(next.ends_on) < dayIn(agency?.timezone ?? 'America/Los_Angeles', now())) throw badRequest('Choose an end date that is not in the past.');
      next.approved_by = ctx.userId;
    },
  },
});

defineObject({
  key: 'staff_credential', label: 'Credential', plural: 'Credentials', group: 'workforce', icon: 'safety-certificate', hidden: true, numberPrefix: 'CR', dateField: 'expiry_date', route: '/workforce/credentials',
  description: 'Licenses, certifications and other expiring items',
  nameTemplate: '{name}',
  fields: [
    pick('subject', 'Subject', 'wf_credential_subject', { default: 'staff', required: true }), user('user_id', 'Staff member', { visibleWhen: { field: 'subject', in: ['staff'] }, requiredWhen: [{ field: 'subject', in: ['staff'] }] }), ref('profile_id', 'Staff profile', 'staff_profile', { readOnly: true }), ref('site_id', 'Site', 'site', { visibleWhen: { field: 'subject', in: ['site'] }, requiredWhen: [{ field: 'subject', in: ['site'] }] }),
    pick('type', 'Type', 'wf_credential_type', { required: true }), text('name', 'Name', { required: true, searchable: true }),
    pick('license_type', 'License type', 'wf_override_license', { visibleWhen: { field: 'type', in: ['professional_license'] } }), pick('license_standing', 'Standing', 'wf_license_standing', { visibleWhen: { field: 'type', in: ['professional_license'] } }),
    text('identifier', 'Credential number', { searchable: true }), text('issuing_body', 'Issuing body'), pick('state', 'State', 'us_state'),
    date('issue_date', 'Issue date'), date('expiry_date', 'Expiration date'),
    bool('essential', 'Essential', { }),
    pick('verification_status', 'Verification status', 'wf_verification_status', { default: 'not_verified', readOnly: true }), date('verified_on', 'Verified date', { readOnly: true }), user('verified_by', 'Verified by', { readOnly: true }),
    text('verification_source', 'Verification source', { }), url('lookup_url', 'Lookup URL'),
    ref('document_id', 'Document', 'document', { }), text('evidence_note', 'Evidence reference', { }),
    text('vendor_name', 'Vendor', { }), date('completed_on', 'Completion date'), bool('cleared_to_start', 'Cleared to start'),
    user('item_owner_id', 'Reminder recipient'), area('notes', 'Notes'), text('return_reason', 'Sent back because', { readOnly: true }), json('reminders_sent', 'Reminders sent', { readOnly: true }),
  ],
  sections: [
    { key: 'main', label: 'Credential', columns: 3, fields: ['number', 'subject', 'user_id', 'site_id', 'type', 'name', 'license_type', 'license_standing', 'identifier', 'issuing_body', 'state', 'issue_date', 'expiry_date', 'essential'] },
    { key: 'proof', label: 'Verification', columns: 3, fields: ['document_id', 'evidence_note', 'lookup_url', 'verification_source', 'verification_status', 'verified_on', 'verified_by'] },
    { key: 'check', label: 'Background and health checks', columns: 3, collapsed: true, fields: ['vendor_name', 'completed_on', 'cleared_to_start'] },
    { key: 'more', label: 'More', columns: 2, fields: ['item_owner_id', 'notes'] },
  ],
  listColumns: ['name', 'type', 'user_id', 'identifier', 'state', 'expiry_date', 'verification_status', 'essential'],
  defaultSort: { field: 'expiry_date', dir: 'asc' },
  // A person sees their own items and those of the people they supervise. Background and health checks are among
  // them, so the whole list is for the people who manage credentialing or staff records.
  rowFilter: (ctx, param) => {
    if (ctx.can('workforce.hr')) return null;
    const all = ctx.can('credentialing.manage') || ctx.can('workforce.manage') || ctx.can('credentialing.read'); const own = `t.user_id = ${param(ctx.user.id)}`;
    return `(${own} or (coalesce(t.type, '') <> all(array['${HEALTH_TYPES.join("', '")}'])${all ? '' : ` and (false${supervised(ctx, param, 'credentials')})`}))`;
  },
  hooks: {
    beforeSave: async (ctx, next, existing) => {
      const own = takeInternal(next);
      const value = merged(next, existing);
      // Anyone may add or renew their own item. Someone else's, or a site's, is for the people who manage credentialing.
      if (!own && !ctx.system && (value('subject') !== 'staff' || value('user_id') !== ctx.userId || (existing && existing.user_id !== ctx.userId))) {
        const [role] = await ctx.query<{ permissions: string[] }>(`select held_permissions(m.agency_id, m.user_id) as permissions from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.user_id = $2`, [ctx.agencyId, ctx.userId]);
        if (!role?.permissions.some((p) => p === 'credentialing.manage' || p === 'workforce.manage')) throw forbidden('You can add and renew your own credentials. Someone else’s needs the credentialing permission.');
      }
      if (value('subject') === 'staff' && !value('user_id')) throw badRequest('Choose the staff member this credential belongs to.');
      if (value('subject') === 'site' && !value('site_id')) throw badRequest('Choose the site this item belongs to.');
      if (value('issue_date') && value('expiry_date') && String(value('expiry_date')) < String(value('issue_date'))) throw badRequest('The expiry date cannot be before the issue date.');
      if (HEALTH_TYPES.includes(String(value('type'))) && next.document_id) throw fieldError('document_id', 'Health records are not stored here. Record only the dates.');
      if (value('type') === 'background_check') {
        if (value('document_id')) throw badRequest('Background check reports are not stored here. Record only that the check was completed, the date, the vendor and whether the person is cleared to start.');
        if (value('identifier')) throw badRequest('Do not enter a report number for a background check. Record only the date, the vendor and whether the person is cleared to start.');
      }
      if (next.user_id !== undefined || !existing) {
        const rows = value('user_id') ? await ctx.query<{ id: string }>(`select id from o_staff_profile where agency_id = $1 and user_id = $2 and deleted_at is null`, [ctx.agencyId, value('user_id')]) : [];
        next.profile_id = rows[0]?.id ?? null;
      }
      // A renewed or changed item has to be looked at again before it counts as verified.
      if (existing && !own && existing.verification_status === 'verified' && ['identifier', 'expiry_date', 'issue_date', 'document_id', 'type', 'state', 'license_type', 'license_standing'].some((k) => next[k] !== undefined && String(next[k] ?? '') !== String(dayText(existing[k]) ?? ''))) {
        next.verification_status = 'pending'; next.verified_on = null; next.verified_by = null;
      }
      if (existing && next.expiry_date !== undefined && String(next.expiry_date ?? '') !== String(dayText(existing.expiry_date) ?? '')) next.reminders_sent = [];
    },
    // A hold for discipline ends with a decision, not with the record.
    beforeDelete: async (ctx, existing) => { const { HELD_SQL } = await import('./lookups/held.js'); const [c] = await ctx.query<{ held: string | null }>(`select ${HELD_SQL} as held from o_staff_credential c where agency_id = $1 and id = $2`, [ctx.agencyId, existing.id]); if (c?.held) throw badRequest('This credential is on hold for HR and can’t be deleted.'); },
  },
});
function dayText(value: unknown): unknown { return value instanceof Date ? value.toISOString().slice(0, 10) : value; }

defineObject({
  key: 'exclusion_screening', label: 'Exclusion check', plural: 'Exclusion screening log', items: 'Exclusion checks', group: 'workforce', icon: 'file-search', hidden: true, numberPrefix: 'EX', dateField: 'checked_on', route: '/workforce/credentials',
  description: 'Exclusion list screening',
  nameTemplate: '{number}',
  rowFilter: aboutStaff('user_id', ['checked_by', 'reviewed_by'], ['credentialing.manage', 'credentialing.read', 'compliance.manage']),
  fields: [
    user('user_id', 'Staff member', { required: true }), pick('list', 'List checked', 'wf_screening_list', { required: true }), date('checked_on', 'Date checked', { required: true, default: '$today' }),
    pick('result', 'Result', 'wf_screening_result', { required: true, default: 'clear' }), user('checked_by', 'Checked by', { default: '$me' }),
    text('evidence', 'Evidence', { }), ref('document_id', 'Document', 'document'),
    text('list_date', 'List date', { }), text('match_detail', 'Match details', { readOnly: true }), text('source', 'Source', { readOnly: true }),
    area('review_note', 'Review note'), user('reviewed_by', 'Reviewed by', { readOnly: true }), datetime('reviewed_at', 'Review date', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'Exclusion check', columns: 3, fields: ['number', 'user_id', 'list', 'checked_on', 'result', 'checked_by', 'list_date', 'evidence', 'document_id', 'match_detail', 'review_note', 'reviewed_by', 'reviewed_at'] }],
  listColumns: ['number', 'checked_on', 'user_id', 'list', 'result', 'checked_by', 'evidence'],
  defaultSort: { field: 'checked_on', dir: 'desc' },
  hooks: {
    beforeSave: async (ctx, next, existing) => {
      const own = takeInternal(next);
      // With the hiring checks a result comes from a check with proof or from a decision, never from the form of the record.
      if (existing && !own && next.result !== undefined && next.result !== existing.result && ((await ctx.query(`select 1 from exclusion_check where agency_id = $1 and screening_id = $2`, [ctx.agencyId, existing.id])).length || await (await import('./exclusions/flag.js')).hiringChecksOn(ctx.agencyId))) throw badRequest('Open the person under Exclusion checks to decide this.');
      if (!existing && !own && !['possible_match', 'confirmed_match'].includes(String(next.result ?? 'clear')) && await (await import('./exclusions/flag.js')).hiringChecksOn(ctx.agencyId)) throw badRequest('Your agency saves proof with each exclusion check. Open the person under Exclusion checks instead.');
      if (existing && !own) {
        const locked = ['user_id', 'list', 'checked_on', 'checked_by'].filter((k) => next[k] !== undefined && String(next[k] ?? '') !== String(dayText(existing[k]) ?? ''));
        if (locked.length) throw badRequest('A screening entry keeps who was checked, the list and the date as first recorded. Add a new entry instead.');
      }
      if (!existing && !own && next.source === undefined) next.source = 'Entered by hand';
    },
    beforeDelete: () => { throw badRequest('Screening entries are kept as proof and cannot be deleted.'); },
  },
});

defineObject({
  key: 'payer_enrollment', label: 'Payer enrollment', plural: 'Payer enrollment', items: 'Payer enrollments', group: 'workforce', icon: 'audit', hidden: true, numberPrefix: 'PE', stageField: 'status', dateField: 'follow_up_date', route: '/workforce/credentials',
  description: 'Payer enrollment',
  nameTemplate: '{number}',
  fields: [
    pick('kind', 'Enrollment type', 'wf_enrollment_kind', { default: 'individual', required: true }), user('user_id', 'Provider'), ref('payer_id', 'Payer', 'payer', { required: true }), ref('site_id', 'Site', 'site'),
    pick('status', 'Status', 'wf_enrollment_status', { default: 'not_started', required: true }),
    date('application_date', 'Application date'), date('submitted_date', 'Submission date'), date('follow_up_date', 'Next follow-up date'), date('decision_date', 'Decision date'),
    date('effective_date', 'Effective date'), date('end_date', 'End date'), text('provider_number', 'Payer provider ID'), bool('on_claims', 'Send ID on claims'),
    pick('id_type', 'ID type on claims', 'wf_payer_id_type', { default: 'G2', visibleWhen: { field: 'kind', in: ['individual'] } }), text('claim_taxonomy', 'Taxonomy code on claims', { maxLength: 10, placeholder: 'From staff profile', visibleWhen: { field: 'kind', in: ['individual'] } }), pick('accept_assignment', 'Accept assignment', 'wf_payer_assignment', { default: 'A', visibleWhen: { field: 'kind', in: ['individual'] } }),
    ref('billing_provider_id', 'Billing provider', 'billing_provider', { help: 'When this is empty, the billing provider of the contract is used.', visibleWhen: { field: 'kind', in: ['individual'] } }), pick('eligibility_npi', 'NPI on eligibility checks', 'wf_eligibility_npi', { default: 'agency', visibleWhen: { field: 'kind', in: ['individual'] } }),
    date('recredentialing_due', 'Recredentialing due date'), date('revalidation_due', 'Revalidation due date'),
    text('payer_contact', 'Payer contact'), json('contact_log', 'Contact log', { }), ref('document_id', 'Document', 'document'),
    multi('counties', 'Counties', 'county_ca'),
    ref('follow_up_task_id', 'Follow-up task', 'task', { readOnly: true }), area('notes', 'Notes'),
  ],
  sections: [
    { key: 'main', label: 'Enrollment', columns: 3, fields: ['number', 'kind', 'user_id', 'payer_id', 'counties', 'site_id', 'status'] },
    { key: 'claims', label: 'Claims and eligibility checks', columns: 3, fields: ['provider_number', 'on_claims', 'id_type', 'claim_taxonomy', 'accept_assignment', 'billing_provider_id', 'eligibility_npi'] },
    { key: 'dates', label: 'Dates', columns: 3, fields: ['application_date', 'submitted_date', 'follow_up_date', 'decision_date', 'effective_date', 'end_date', 'recredentialing_due', 'revalidation_due'] },
    { key: 'more', label: 'Contact and notes', columns: 2, fields: ['payer_contact', 'document_id', 'follow_up_task_id', 'notes'] },
  ],
  listColumns: ['number', 'user_id', 'payer_id', 'site_id', 'status', 'submitted_date', 'effective_date', 'recredentialing_due', 'follow_up_date'],
  defaultSort: { field: 'follow_up_date', dir: 'asc' },
  hooks: {
    beforeSave: async (ctx, next, existing) => {
      takeInternal(next);
      const value = merged(next, existing);
      if (value('kind') === 'individual' && !value('user_id')) throw badRequest('Choose the provider being enrolled.');
      if (value('status') === 'approved' && !value('effective_date')) throw badRequest('Enter the date the enrollment takes effect.');
      if (value('effective_date') && value('end_date') && String(value('end_date')) < String(value('effective_date'))) throw badRequest('The end date cannot be before the effective date.');
      if (typeof next.claim_taxonomy === 'string') { next.claim_taxonomy = next.claim_taxonomy.trim().toUpperCase() || null; if (next.claim_taxonomy && !/^[0-9A-Z]{9}X$/.test(String(next.claim_taxonomy))) throw fieldError('claim_taxonomy', 'A taxonomy code has 10 characters and ends with X.'); }
      if (value('kind') !== 'individual') return;
      if (next.on_claims && !String(value('provider_number') ?? '').trim()) throw fieldError('provider_number', 'Payer provider ID is required to send it on claims.');
      if (next.eligibility_npi === 'own' && !(await ctx.query(`select 1 from staff_account where agency_id = $1 and user_id = $2 and coalesce(npi, '') <> ''`, [ctx.agencyId, value('user_id')])).length) throw fieldError('eligibility_npi', 'This person has no NPI on their staff profile.');
      if (next.accept_assignment && next.accept_assignment !== 'A' && (await ctx.query(`select 1 from o_payer where agency_id = $1 and id = $2 and type like 'medi_cal%'`, [ctx.agencyId, value('payer_id')])).length) throw fieldError('accept_assignment', 'Medi-Cal is paid only to providers who accept assignment.');
    },
  },
});

// The layout of a payer's provider roster, taken from the payer's own document (enrollment.ts builds the file).
list('wf_roster_file', 'File type', [c('xlsx', 'Excel (.xlsx)'), c('csv', 'CSV')], true);
list('wf_roster_dates', 'Dates in the file', [c('us', '12/31/2026'), c('iso', '2026-12-31'), c('compact', '20261231')], true);
defineObject({
  key: 'roster_template', label: 'Roster template', plural: 'Roster templates', group: 'workforce', icon: 'table', hidden: true, addOnly: true, kept: true,
  description: 'Columns a payer asks for in a provider roster', nameField: 'name', rowFilter: (ctx) => (['credentialing.manage', 'credentialing.read', 'workforce.manage'].some((p) => ctx.can(p)) ? null : 'false'),
  fields: [
    text('name', 'Name', { required: true, searchable: true }), ref('payer_id', 'Payer', 'payer', { required: true }), text('source_title', 'Payer document', { required: true }), url('source_url', 'Link'), date('source_checked_on', 'Document read on'),
    pick('file_type', 'File type', 'wf_roster_file', { default: 'xlsx' }), pick('date_style', 'Dates in the file', 'wf_roster_dates', { default: 'us' }), json('columns', 'Columns'), datetime('last_made_at', 'Last made', { readOnly: true }), text('last_made_by', 'Last made by', { readOnly: true }), bool('retired', 'Out of use'),
  ],
  sections: [{ key: 'main', label: 'Template', columns: 2, fields: ['name', 'payer_id', 'source_title', 'source_url', 'source_checked_on', 'file_type', 'date_style'] }],
  listColumns: ['name', 'payer_id', 'source_title', 'source_checked_on', 'last_made_at'], hooks: { beforeSave: (_ctx, next) => { takeInternal(next); } },
});

// ----- Training -----
defineObject({
  key: 'training_course', label: 'Course', plural: 'Course catalog', items: 'Courses', group: 'workforce', icon: 'read', hidden: true, numberPrefix: 'TC', route: '/workforce/training',
  description: 'Training catalog',
  nameField: 'title',
  fields: [
    text('title', 'Title', { required: true, searchable: true }), text('issuer', 'Issuer', { searchable: true }),
    pick('owner_type', 'Owner type', 'wf_training_owner', { default: 'internal' }), pick('category', 'Category', 'wf_training_category'), multi('counts_for', 'Counts as training for', 'wf_worker_benefit'), pick('format', 'Format', 'wf_training_format', { default: 'self_paced' }),
    url('link', 'Link', { }), pick('language', 'Language', 'language', { default: 'english' }),
    num('hours', 'Duration (hours)', { min: 0, max: 200 }), num('credit_hours', 'Credit hours', { min: 0, max: 200, help: 'As printed by the issuer.' }), num('recurrence_months', 'Recurrence (months)', { min: 0, max: 120 }),
    text('version', 'Version', { default: '1' }), bool('material_change', 'Material change', { help: 'Yes when everyone must take the new version again.' }),
    pick('status', 'Status', 'wf_course_status', { default: 'active', required: true }), area('description', 'Description'),
    ref('quiz_form_id', 'Quiz', 'form_definition', { }), num('pass_mark', 'Passing score (%)', { min: 0, max: 100 }), num('attempt_limit', 'Attempt limit', { min: 1, max: 20 }),
    text('pack', 'Training pack', { }), text('note', 'Learner note'), json('versions', 'Version history', { readOnly: true }),
    area('attestation_text', 'Attestation text', { }),
    ref('document_id', 'Course file', 'document'), text('permission_reference', 'Written permission of the plan', { maxLength: 200, visibleWhen: { field: 'owner_type', in: ['plan'] }, help: 'Letter, email or contract section that allows a copy.' }), date('permission_on', 'Permission date', { visibleWhen: { field: 'owner_type', in: ['plan'] } }),
  ],
  sections: [
    { key: 'main', label: 'Course', columns: 3, fields: ['number', 'title', 'issuer', 'owner_type', 'category', 'counts_for', 'format', 'link', 'language', 'hours', 'credit_hours', 'recurrence_months', 'status', 'pack', 'document_id', 'permission_reference', 'permission_on'] },
    { key: 'version', label: 'Version', columns: 3, fields: ['version', 'material_change'] },
    { key: 'text', label: 'Description', columns: 1, fields: ['description', 'note', 'attestation_text'] },
  ],
  listColumns: ['title', 'issuer', 'owner_type', 'category', 'format', 'hours', 'credit_hours', 'recurrence_months', 'version', 'status'],
  related: [{ object: 'training_requirement', field: 'course_id', label: 'Required for' }, { object: 'training_completion', field: 'course_id', label: 'Completions' }],
  defaultSort: { field: 'title', dir: 'asc' },
  hooks: {
    beforeSave: (ctx, next, existing) => {
      takeInternal(next); const value = merged(next, existing);
      // A plan's own material is linked, not copied, unless the plan allowed the copy in writing (WORK-071).
      if (value('owner_type') === 'plan' && value('document_id') && !(String(value('permission_reference') ?? '').trim() && value('permission_on'))) throw fieldError(String(value('permission_reference') ?? '').trim() ? 'permission_on' : 'permission_reference', 'A copy of a health plan’s material needs the plan’s written permission and its date. Without it, use the link.');
      if (existing && next.version !== undefined && String(next.version) !== String(existing.version ?? '')) {
        const history = Array.isArray(existing.versions) ? [...(existing.versions as unknown[])] : [];
        history.push({ version: existing.version ?? null, until: now().toISOString(), changed_by: ctx.userName, material: Boolean(next.material_change ?? existing.material_change) });
        // The tick is about this one version: left on, the next small correction would ask everybody again.
        next.versions = history; next.material_change = false;
      } else if (existing && next.material_change === true && existing.material_change !== true) throw fieldError('version', 'Enter the new version of the course. Everyone takes it again from that version on.');
    },
    beforeDelete: async (ctx, existing) => {
      const used = await ctx.query(`select 1 from o_training_completion where agency_id = $1 and course_id = $2 and deleted_at is null limit 1`, [ctx.agencyId, existing.id]);
      if (used.length) throw badRequest('People have completed this course, so it stays on their transcripts. Set its status to Retired instead.');
    },
  },
});

defineObject({
  key: 'training_requirement', label: 'Training requirement', plural: 'Training requirements', group: 'workforce', icon: 'ordered-list', hidden: true, numberPrefix: 'TQ', route: '/workforce/training',
  description: 'Training requirements',
  nameTemplate: '{number}',
  fields: [
    ref('course_id', 'Course', 'training_course', { required: true }), pick('label', 'Requirement', 'wf_requirement_label', { required: true, default: 'recommended' }),
    bool('candidate_required', 'Proposed requirement', { }),
    multi('roles', 'Roles', 'wf_role', { }), ref('program_id', 'Program', 'program'), ref('payer_id', 'Health plan', 'payer'),
    num('due_days', 'Due after start (days)', { min: 0, max: 730 }), num('recurrence_months', 'Repeats every (months)', { min: 1, max: 120, help: 'Leave empty to follow the course.' }), multi('proof_types', 'Accepted proof', 'wf_proof_type', { help: 'Leave empty to accept any.' }), bool('due_before_first_contact', 'Due before first member contact'),
    bool('gate_blocking', 'Needed before a case is assigned', { help: 'Warns whoever assigns a case if this is missing. Requires a confirmed source.' }),
    user('gate_approved_by', 'Blocking approved by', { readOnly: true }), datetime('gate_approved_at', 'Blocking approval date', { readOnly: true }),
    pick('source_type', 'Source type', 'wf_source_type'), text('source_title', 'Source title'), text('source_section', 'Source section'), text('source_url', 'Source reference'),
    date('source_checked_on', 'Source check date'), user('source_checked_by', 'Source checked by'), user('source_verified_by', 'Source verified by', { readOnly: true }), date('source_verified_on', 'Source verification date', { readOnly: true }),
    bool('source_changed', 'Source changed'),
    pick('status', 'Source status', 'wf_requirement_status', { readOnly: true }), bool('active', 'Active', { default: true }), text('note', 'Note'),
  ],
  sections: [
    { key: 'main', label: 'Requirement', columns: 3, fields: ['number', 'course_id', 'label', 'candidate_required', 'roles', 'program_id', 'payer_id', 'due_days', 'recurrence_months', 'proof_types', 'due_before_first_contact', 'active', 'note'] },
    { key: 'source', label: 'Source', columns: 3, fields: ['source_type', 'source_title', 'source_section', 'source_url', 'source_checked_on', 'source_checked_by', 'source_verified_by', 'source_verified_on', 'source_changed', 'status'] },
    { key: 'gate', label: 'Before work with members', columns: 3, fields: ['gate_blocking'] },
  ],
  listColumns: ['number', 'course_id', 'label', 'status', 'roles', 'program_id', 'payer_id', 'due_days', 'gate_blocking', 'active'],
  hooks: {
    beforeSave: (_ctx, next, existing) => {
      const own = takeInternal(next);
      const value = merged(next, existing);
      const row = Object.fromEntries(['label', 'source_type', 'source_title', 'source_section', 'source_url', 'source_checked_on', 'source_checked_by', 'source_verified_by', 'source_changed'].map((k) => [k, value(k)])) as Record<string, unknown>;
      if (row.label === 'required') {
        const missing = missingSource(row as never);
        if (missing.length) throw badRequest(`A row can be labeled Required only with its source. Still needed: ${missing.join('; ')}. Until then, label it Recommended and tick "Proposed as required, to be confirmed".`);
        next.candidate_required = false;
      }
      // Changing the source after it was verified sends it back for a second look.
      if (existing && !own && existing.source_verified_by && ['source_type', 'source_title', 'source_section', 'source_url'].some((k) => next[k] !== undefined && String(next[k] ?? '') !== String(existing[k] ?? ''))) {
        next.source_verified_by = null; next.source_verified_on = null; row.source_verified_by = null;
      }
      if (existing && !own && next.gate_blocking === true && existing.gate_blocking !== true) { next.gate_approved_by = null; next.gate_approved_at = null; }
      if (next.gate_blocking === false) { next.gate_approved_by = null; next.gate_approved_at = null; }
      const status = requirementStatus(row as never);
      next.status = status === 'not_required' && value('candidate_required') === true ? 'to_confirm' : status;
    },
  },
});

defineObject({
  key: 'training_assignment', label: 'Training assignment', plural: 'Training assignments', group: 'workforce', icon: 'schedule', hidden: true, dateField: 'due_date', stageField: 'status', route: '/workforce/training',
  description: 'Assigned courses',
  nameTemplate: '{course_title}',
  fields: [
    user('user_id', 'Staff member', { required: true }), ref('course_id', 'Course', 'training_course', { required: true }), text('course_title', 'Course title', { readOnly: true, searchable: true }),
    ref('requirement_id', 'Requirement', 'training_requirement'), pick('label', 'Requirement', 'wf_requirement_label', { default: 'recommended' }),
    date('assigned_on', 'Assignment date', { default: '$today' }), date('due_date', 'Due date'), text('due_rule', 'Due rule', { readOnly: true }),
    pick('status', 'Status', 'wf_assignment_status', { default: 'assigned', required: true }), ref('completion_id', 'Completion', 'training_completion', { readOnly: true }),
    text('closed_reason', 'Closure reason', { readOnly: true }), user('assigned_by', 'Assigned by', { default: '$me' }), text('accommodation', 'Accommodation'), json('reminders_sent', 'Reminders sent', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'Assignment', columns: 3, fields: ['user_id', 'course_id', 'requirement_id', 'label', 'assigned_on', 'due_date', 'due_rule', 'status', 'completion_id', 'closed_reason', 'assigned_by', 'accommodation'] }],
  listColumns: ['user_id', 'course_id', 'label', 'due_date', 'status', 'assigned_on'],
  defaultSort: { field: 'due_date', dir: 'asc' }, rowFilter: ownTraining,
  hooks: {
    beforeSave: async (ctx, next, existing) => {
      takeInternal(next);
      if (!existing || next.course_id !== undefined) {
        const rows = await ctx.query<{ title: string }>(`select title from o_training_course where agency_id = $1 and id = $2`, [ctx.agencyId, next.course_id ?? existing?.course_id]);
        if (rows[0]) next.course_title = rows[0].title;
      }
    },
  },
});

defineObject({
  key: 'training_completion', label: 'Training completion', plural: 'Training completions', group: 'workforce', icon: 'trophy', hidden: true, numberPrefix: 'TR', dateField: 'completed_on', route: '/workforce/training',
  description: 'Completed courses',
  nameTemplate: '{number} {course_title}',
  fields: [
    user('user_id', 'Staff member', { required: true }), ref('course_id', 'Course', 'training_course'), text('course_title', 'Course title', { searchable: true }), text('course_version', 'Course version'),
    date('completed_on', 'Completion date', { required: true, default: '$today' }), pick('proof_type', 'Proof type', 'wf_proof_type', { required: true, default: 'attestation' }),
    num('score', 'Score (%)', { min: 0, max: 100 }), bool('passed', 'Passed', { default: true }), num('hours', 'Hours', { min: 0, max: 500 }),
    ref('document_id', 'Certificate', 'document'), text('certificate_ref', 'Certificate reference'), area('attestation_text', 'Attestation text', { readOnly: true }),
    text('provider_name', 'Provider'), text('accreditation', 'Accreditation'), text('license_board', 'License board'),
    pick('status', 'Status', 'wf_completion_status', { default: 'verified', readOnly: true }), user('verified_by', 'Verified by', { readOnly: true }), date('verified_on', 'Verified date', { readOnly: true }), text('verify_note', 'Verification note', { readOnly: true }),
    date('expires_on', 'Expiration date', { readOnly: true }), ref('corrects_id', 'Corrects', 'training_completion', { readOnly: true }), text('correction_reason', 'Correction reason', { readOnly: true }),
    user('recorded_by', 'Recorded by', { default: '$me', readOnly: true }),
  ],
  sections: [
    { key: 'main', label: 'Completion', columns: 3, fields: ['number', 'user_id', 'course_id', 'course_title', 'course_version', 'completed_on', 'proof_type', 'score', 'passed', 'hours', 'expires_on'] },
    { key: 'proof', label: 'Proof', columns: 3, fields: ['document_id', 'certificate_ref', 'attestation_text', 'provider_name', 'accreditation', 'license_board'] },
    { key: 'verify', label: 'Verification', columns: 3, fields: ['status', 'verified_by', 'verified_on', 'verify_note', 'corrects_id', 'correction_reason', 'recorded_by'] },
  ],
  listColumns: ['number', 'user_id', 'course_title', 'course_version', 'completed_on', 'proof_type', 'status', 'expires_on'],
  defaultSort: { field: 'completed_on', dir: 'desc' }, rowFilter: ownTraining,
  hooks: {
    beforeSave: (_ctx, next, existing) => {
      const own = takeInternal(next);
      if (existing && !own) throw badRequest('Completion records can’t be edited. To fix a mistake, use “Correct this entry” and enter a reason.');
      if (!existing && !own) throw badRequest('Record completions from the Training page so the proof and next due date are saved too.');
    },
    beforeDelete: () => { throw badRequest('Training records are kept for at least six years and cannot be deleted. Use "Correct this entry" instead.'); },
  },
});

// ----- Supervision -----
defineObject({
  key: 'supervision_assignment', label: 'Supervisor of record', plural: 'Supervisors of record', group: 'workforce', icon: 'solution', hidden: true, dateField: 'start_date', route: '/supervision',
  description: 'Supervisor of record assignment',
  nameTemplate: '{supervisee_name}',
  rowFilter: aboutStaff('supervisee_id', ['supervisor_id'], ['compliance.manage']),
  fields: [
    user('supervisee_id', 'Supervisee', { required: true }), text('supervisee_name', 'Supervisee name', { readOnly: true, searchable: true }), user('supervisor_id', 'Supervisor', { required: true }),
    pick('supervisee_type', 'Supervisee type', 'wf_supervisee_type'), pick('supervision_kind', 'Supervision', 'wf_supervision_kind', { default: 'individual' }), bool('is_primary', 'Primary supervisor', { default: true }), bool('is_substitute', 'Substitute'),
    date('start_date', 'Start date', { required: true, default: '$today' }), date('end_date', 'End date', { }),
    num('required_supervision_hours', 'Weekly supervision hours', { min: 0, max: 40, help: 'Confirm the requirement with the licensing board or school.' }),
    num('required_total_hours', 'Total hours target', { min: 0, max: 10000 }),
    text('supervisor_license_type', 'Supervisor license type'), text('supervisor_license_number', 'Supervisor license number'), date('board_form_filed_on', 'Board self-assessment filed date'),
    text('school_name', 'School'), text('school_program', 'School program'), ref('agreement_document_id', 'School agreement', 'document'), date('agreement_start', 'Agreement start'), date('agreement_end', 'Agreement end'),
    text('registration_type', 'Registration type'), text('registration_number', 'Registration number'), area('notes', 'Notes'), text('change_reason', 'Change reason'),
  ],
  sections: [
    { key: 'main', label: 'Supervision', columns: 3, fields: ['supervisee_id', 'supervisor_id', 'supervisee_type', 'supervision_kind', 'is_primary', 'is_substitute', 'start_date', 'end_date', 'required_supervision_hours', 'required_total_hours'] },
    { key: 'sup', label: 'Supervisor qualification', columns: 3, fields: ['supervisor_license_type', 'supervisor_license_number', 'board_form_filed_on'] },
    { key: 'school', label: 'Placement', columns: 3, collapsed: true, fields: ['school_name', 'school_program', 'agreement_document_id', 'agreement_start', 'agreement_end', 'registration_type', 'registration_number'] },
    { key: 'notes', label: 'Notes', columns: 1, fields: ['notes', 'change_reason'] },
  ],
  listColumns: ['supervisee_id', 'supervisor_id', 'supervisee_type', 'start_date', 'end_date', 'is_primary'],
  defaultSort: { field: 'start_date', dir: 'desc' },
  hooks: {
    beforeSave: async (ctx, next, existing) => {
      takeInternal(next);
      const value = merged(next, existing);
      if (value('supervisee_id') === value('supervisor_id')) throw badRequest('A person cannot supervise themselves.');
      if (value('end_date') && String(value('end_date')) < String(dayText(value('start_date')))) throw badRequest('The end date cannot be before the start date.');
      if (!existing || next.supervisor_id !== undefined) {
        const rows = await ctx.query<{ can_supervise: boolean | null }>(`select can_supervise from o_staff_profile where agency_id = $1 and user_id = $2 and deleted_at is null`, [ctx.agencyId, value('supervisor_id')]);
        if (rows[0]?.can_supervise !== true) throw badRequest('This person is not a clinical supervisor. HR makes them one on their staff file first.');
      }
      if (!existing || next.supervisee_id !== undefined) {
        const rows = await ctx.query<{ name: string }>(`select name from "user" where id = $1`, [value('supervisee_id')]);
        next.supervisee_name = rows[0]?.name ?? null;
      }
      if (value('is_substitute') && !value('end_date')) throw badRequest('A substitute needs an end date.');
      if (existing && next.supervisee_type !== undefined && next.supervisee_type !== existing.supervisee_type && !value('change_reason')) throw badRequest('Give a reason for changing the supervisee type.');
      // Extending a placement or ending it early is kept with its reason (WORK-148).
      if (existing?.end_date && next.end_date !== undefined && String(next.end_date ?? '') !== String(dayText(existing.end_date)) && !next.change_reason) throw fieldError('change_reason', 'Give a reason for changing the end date.');
    },
  },
});

defineObject({
  key: 'supervision_hours', label: 'Hours entry', plural: 'Hours and supervision log', items: 'Hours entries', group: 'workforce', icon: 'field-time', hidden: true, dateField: 'date', route: '/supervision',
  description: 'Trainee hours',
  nameTemplate: '{date} {category}',
  fields: [
    user('user_id', 'Staff member', { required: true, default: '$me' }), date('date', 'Date', { required: true, default: '$today' }), pick('category', 'Category', 'wf_hours_category', { required: true }),
    num('hours', 'Hours', { required: true, min: 0.25, max: 24 }), user('supervisor_id', 'Supervisor'), pick('format', 'Format', 'supervision_format'),
    ref('supervision_session_id', 'Supervision session', 'supervision_session', { readOnly: true }), bool('from_session', 'From a signed session', { readOnly: true }), text('notes', 'Notes', { help: 'No member names.' }),
    ref('corrects_id', 'Corrects', 'supervision_hours', { readOnly: true }), num('version', 'Version', { readOnly: true }), text('correction_reason', 'Correction reason', { readOnly: true }),
    pick('status', 'Status', 'wf_hours_status', { default: 'draft', readOnly: true }), user('approved_by', 'Approved by', { readOnly: true }), datetime('approved_at', 'Approval date', { readOnly: true }), text('return_note', 'Return reason', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'Hours', columns: 3, fields: ['user_id', 'date', 'category', 'hours', 'supervisor_id', 'format', 'supervision_session_id', 'notes', 'status', 'approved_by', 'approved_at', 'return_note', 'version', 'correction_reason'] }],
  listColumns: ['date', 'user_id', 'category', 'hours', 'supervisor_id', 'status'],
  defaultSort: { field: 'date', dir: 'desc' },
  rowFilter: (ctx, param) => (ctx.can('workforce.manage') || ctx.can('workforce.hr') ? null : `(t.user_id = ${param(ctx.user.id)} or t.supervisor_id = ${param(ctx.user.id)} or t.user_id in (select supervisee_id from o_supervision_assignment where agency_id = ${param(ctx.agency.id)} and supervisor_id = ${param(ctx.user.id)} and deleted_at is null))`),
  hooks: {
    beforeSave: async (ctx, next, existing) => {
      const own = takeInternal(next); if (own) return;
      if (String(next.user_id ?? existing?.user_id) !== ctx.userId) throw badRequest('You can log only your own hours.');
      if (existing?.status === 'approved' || existing?.status === 'corrected') throw badRequest('Approved hours are locked. Use “Correct”.');
      if (existing?.status === 'submitted') throw badRequest('This week is waiting for approval. Ask the supervisor to return it if something is wrong.');
      // A day has 24 hours, whatever the number of entries.
      const day = String(dayText(next.date ?? existing?.date) ?? '').slice(0, 10); const hours = Number(next.hours ?? existing?.hours ?? 0);
      const [sum] = await query<{ h: number }>(`select coalesce(sum(hours), 0)::float as h from o_supervision_hours where agency_id = $1 and user_id = $2 and date = $3::date and deleted_at is null and status <> 'corrected' and id is distinct from $4::uuid`, [ctx.agencyId, ctx.userId, day, existing?.id ?? null]);
      if (day && (sum?.h ?? 0) + hours > 24) throw badRequest(`${count(sum!.h, 'hour')} are already logged for this day. A day cannot hold more than 24.`);
    },
    beforeDelete: (_ctx, existing) => { if (['approved', 'corrected'].includes(String(existing.status))) throw badRequest('Approved hours can’t be deleted.'); },
  },
});

// ----- Light HR -----
defineObject({
  key: 'time_off_request', label: 'Time off request', plural: 'Time off requests', group: 'workforce', icon: 'coffee', hidden: true, numberPrefix: 'TO', dateField: 'start_date', stageField: 'status', route: '/workforce/time?tab=time-off',
  description: 'Time off request',
  nameTemplate: '{number}',
  fields: [
    user('user_id', 'Staff member', { required: true, default: '$me' }), pick('type', 'Type', 'time_off_type', { required: true }), date('start_date', 'Start date', { required: true }), date('end_date', 'End date', { required: true }),
    num('hours', 'Hours', { min: 0.25, max: 24 }), text('reason', 'Reason'),
    pick('status', 'Status', 'wf_time_off_status', { default: 'pending', readOnly: true }), user('decided_by', 'Decided by', { readOnly: true }), datetime('decided_at', 'Decision date', { readOnly: true }), text('decision_note', 'Approver note', { readOnly: true }),
    ref('calendar_event_id', 'Calendar entry', 'calendar_event', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'Time off', columns: 3, fields: ['number', 'user_id', 'type', 'start_date', 'end_date', 'hours', 'reason', 'status', 'decided_by', 'decided_at', 'decision_note', 'calendar_event_id'] }],
  listColumns: ['number', 'user_id', 'type', 'start_date', 'end_date', 'status', 'decided_by'],
  defaultSort: { field: 'start_date', dir: 'desc' },
  rowFilter: (ctx, param) => (ctx.can('workforce.manage') || ctx.can('workforce.hr') || ctx.can('time.manage') ? null : `(t.user_id = ${param(ctx.user.id)} or (t.user_id in (select user_id from staff_account where agency_id = ${param(ctx.agency.id)} and supervisor_user_id = ${param(ctx.user.id)})${supervisorReads(ctx.agency, 'time_off') ? '' : ` and t.status = 'pending'`}))`),
  hooks: {
    beforeSave: (_ctx, next, existing) => {
      const own = takeInternal(next);
      const value = merged(next, existing);
      if (String(dayText(value('end_date'))) < String(dayText(value('start_date')))) throw badRequest('The last day cannot be before the first day.');
      if (existing && !own && existing.status !== 'pending') throw badRequest('This request has been decided. Cancel it and make a new one to change the dates.');
      // The days stand on the calendar, where the same days cannot be asked twice and visits are found: a request is made and moved there, never as a plain record.
      if (!own && !existing) throw badRequest('Ask for time off on the Time off page, so that it stands on the calendar.');
      if (!own && existing && (['user_id', 'type', 'start_date', 'end_date'].some((k) => k in next && String(dayText(next[k]) ?? '').slice(0, 10 + (k.endsWith('date') ? 0 : 90)) !== String(dayText(existing[k]) ?? '').slice(0, 10 + (k.endsWith('date') ? 0 : 90))) || ('hours' in next && (next.hours == null ? null : Number(next.hours)) !== (existing.hours == null ? null : Number(existing.hours))))) throw badRequest('Change the days of time off on the calendar, or cancel the request and ask again.');
    },
  },
});

defineObject({
  key: 'staff_checklist_template', label: 'Checklist template', plural: 'Onboarding and offboarding templates', group: 'workforce', icon: 'profile', hidden: true, route: '/workforce/onboarding?tab=templates',
  description: 'Onboarding and offboarding checklist',
  nameField: 'name',
  fields: [
    text('name', 'Template name', { required: true, searchable: true }), pick('kind', 'Type', 'wf_checklist_kind', { required: true, default: 'onboarding' }), multi('roles', 'Roles', 'wf_role', { }),
    json('items', 'Items', { }),
    bool('active', 'Active', { default: true }), area('description', 'Description'),
  ],
  sections: [{ key: 'main', label: 'Template', columns: 2, fields: ['name', 'kind', 'roles', 'active', 'description'] }],
  listColumns: ['name', 'kind', 'roles', 'active'],
  defaultSort: { field: 'name', dir: 'asc' },
});

defineObject({
  key: 'staff_checklist_run', label: 'Checklist', plural: 'Onboarding and offboarding checklists', group: 'workforce', icon: 'check-square', hidden: true, numberPrefix: 'CL', dateField: 'anchor_date', route: '/workforce/onboarding',
  description: 'Checklist run',
  nameTemplate: '{number} {subject_name}',
  rowFilter: aboutStaff('user_id', ['takeover_id', 'started_by']),
  fields: [
    user('user_id', 'Staff member', { required: true }), text('subject_name', 'Name', { readOnly: true, searchable: true }), ref('template_id', 'Template', 'staff_checklist_template'), pick('kind', 'Type', 'wf_checklist_kind', { required: true }),
    date('anchor_date', 'Start date', { required: true }), pick('status', 'Status', 'wf_checklist_status', { default: 'in_progress' }), json('task_ids', 'Tasks', { readOnly: true }),
    user('takeover_id', 'Takes over the work'), user('started_by', 'Started by', { default: '$me', readOnly: true }), date('completed_on', 'Completion date', { readOnly: true }), text('notes', 'Notes'),
  ],
  sections: [{ key: 'main', label: 'Checklist', columns: 3, fields: ['number', 'user_id', 'template_id', 'kind', 'anchor_date', 'takeover_id', 'status', 'started_by', 'completed_on', 'notes'] }],
  listColumns: ['number', 'user_id', 'kind', 'anchor_date', 'status', 'started_by'],
  defaultSort: { field: 'anchor_date', dir: 'desc' },
  hooks: { beforeSave: (_ctx, next) => { takeInternal(next); } },
});

defineObject({
  key: 'staff_checkin', label: 'Check-in note', plural: 'Check-in notes', group: 'workforce', icon: 'message', hidden: true, numberPrefix: 'CK', dateField: 'date', route: '/workforce/staff',
  description: 'Staff check-in',
  nameTemplate: '{number}',
  fields: [
    user('user_id', 'Staff member', { required: true }), user('author_id', 'Author', { default: '$me', readOnly: true }), date('date', 'Date', { required: true, default: '$today' }),
    pick('type', 'Type', 'wf_checkin_type', { default: 'check_in' }), text('summary', 'Summary', { required: true }), area('notes', 'Notes'), json('goals', 'Goals'), date('next_on', 'Next check-in date'),
    bool('shared_with_staff', 'Shared with staff'), datetime('acknowledged_at', 'Staff acknowledgment date', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'Check-in', columns: 2, fields: ['number', 'user_id', 'author_id', 'date', 'type', 'summary', 'notes', 'next_on', 'shared_with_staff', 'acknowledged_at'] }],
  listColumns: ['number', 'date', 'user_id', 'type', 'summary', 'author_id', 'shared_with_staff'],
  defaultSort: { field: 'date', dir: 'desc' },
  rowFilter: (ctx, param) => (ctx.can('workforce.hr') ? null : `(t.author_id = ${param(ctx.user.id)} or t.created_by = ${param(ctx.user.id)} or (t.user_id = ${param(ctx.user.id)} and t.shared_with_staff is true))`),
  hooks: {
    beforeSave: (ctx, next, existing) => {
      const own = takeInternal(next);
      if (!existing) next.author_id = ctx.userId;
      if (existing && !own && existing.author_id !== ctx.userId && existing.created_by !== ctx.userId) throw badRequest('Only the person who wrote this note can change it.');
      const subject = next.user_id ?? existing?.user_id;
      if (!existing && subject === ctx.userId) throw badRequest('Check-in notes are written by a supervisor or HR, not by the person they are about.');
    },
  },
});

defineObject({
  key: 'productivity_target', label: 'Productivity target', plural: 'Productivity targets', group: 'workforce', icon: 'rise', hidden: true, route: '/workforce/staff?view=productivity',
  description: 'Productivity targets',
  nameTemplate: '{metric}',
  rowFilter: (ctx, param) => { const one = aboutStaff('user_id')(ctx, param); return one && `(t.user_id is null or ${one})`; },
  fields: [
    pick('metric', 'Metric', 'wf_target_metric', { required: true }), pick('period', 'Period', 'wf_target_period', { required: true, default: 'month' }), num('target', 'Target', { required: true, min: 0 }),
    pick('role', 'Role', 'wf_role'), user('user_id', 'Staff member'), date('effective_from', 'Effective from'), date('effective_to', 'Effective to'), text('note', 'Note'),
  ],
  sections: [{ key: 'main', label: 'Target', columns: 3, fields: ['metric', 'period', 'target', 'role', 'user_id', 'effective_from', 'effective_to', 'note'] }],
  listColumns: ['metric', 'period', 'target', 'role', 'user_id', 'effective_from', 'effective_to'],
  hooks: {
    beforeSave: (_ctx, next, existing) => {
      const value = merged(next, existing);
      if (!value('role') && !value('user_id')) throw badRequest('Choose a role or a person for this target.');
    },
  },
});
