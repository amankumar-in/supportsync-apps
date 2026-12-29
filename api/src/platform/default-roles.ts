// The standard roles every new agency starts with (from the product scope: 12 roles, of which the
// member, proxy and SupportSync operator are not staff roles inside an agency). Agencies can change
// these and add their own in Setup > Roles.
import { rightsBeside } from './record-rights.js';
import { allObjects } from './registry.js';
import { specialPermissions } from './permissions.js';

type Level = 'none' | 'view' | 'edit' | 'full';
const actionsFor: Record<Level, string[]> = { none: [], view: ['view'], edit: ['view', 'create', 'edit'], full: ['view', 'create', 'edit', 'delete'] };

interface RoleTemplate {
  key: string; name: string; description: string; recordAccess: 'own' | 'team' | 'all';
  /** Access by navigation group, with exceptions per record type. */
  groups: Record<string, Level>; objects?: Record<string, Level>; special: string[];
}

const clinicalGroups = { crm: 'edit', care: 'edit', work: 'full', clinical: 'edit', scheduling: 'full', documents: 'edit', billing: 'none', compliance: 'edit', workforce: 'view', setup: 'view', exchange: 'none', messaging: 'full', reports: 'view', foster: 'edit' } as const;

/** Work the law keeps for licensed people. No role has it by being senior: an agency gives it to the staff who hold the license. */
const LICENSED: string[] = ['meds.inject', 'orders.sign', 'rx.prescribe'];
/** Taking a session recording or its words out of the app, and keeping member information on a device, is off for every role until an agency decides otherwise. */
const OFF_BY_DEFAULT: string[] = ['recordings.download', 'recordings.share', 'transcripts.export', 'offline.use'];
/** Never held by a trainee, whatever is ticked for the role. */
export const NEVER_TRAINEE = OFF_BY_DEFAULT;

export const roleTemplates: RoleTemplate[] = [
  { key: 'agency_admin', name: 'Agency Admin', description: 'Manages users, roles, settings, payers and customization. Sees everything.', recordAccess: 'all',
    groups: { crm: 'full', care: 'full', work: 'full', clinical: 'full', scheduling: 'full', documents: 'full', billing: 'full', compliance: 'full', workforce: 'full', setup: 'full', exchange: 'full', messaging: 'full', reports: 'full', foster: 'full' },
    special: specialPermissions.map((p) => p.key).filter((p) => !LICENSED.includes(p) && !OFF_BY_DEFAULT.includes(p) && p !== 'safety.lift_hold') },
  { key: 'supervisor', name: 'Supervisor', description: 'Assigns work, reviews and approves assessments, care plans and closures, co-signs notes.', recordAccess: 'all',
    groups: { ...clinicalGroups, care: 'full', clinical: 'full', workforce: 'edit', billing: 'view', exchange: 'edit', foster: 'full' }, objects: { exchange_profile: 'view', exchange_connection: 'view', exchange_mapping: 'view' },
    special: ['eligibility.evidence', 'eligibility.messages', 'authorization.link', 'billing.release_held', 'coverage.confirm_change', 'plan_files.send', 'plan_files.manage', 'reports.approve', 'portal.content', 'plan_form.attest', 'plan_form.finalize', 'plan_form.send', 'plan_form.reroute', 'forms.build', 'forms.publish', 'forms.assign', 'scheduling.reschedule', 'scheduling.cancel', 'scheduling.override_conflicts', 'scheduling.override_authorization', 'scheduling.manage_others', 'phi.sensitive', 'phi.break_glass', 'data.export', 'data.bulk_edit', 'data.merge_members', 'data.restore', 'notes.sign', 'notes.cosign', 'notes.approve_funds', 'notes.amend_signed', 'eligibility.run', 'reports.view', 'reports.build', 'safety.lift_hold', 'foster.manage', 'meds.give', 'meds.manage', 'rx.manage', 'resources.manage', 'partners.manage'] },
  { key: 'care_manager', name: 'Care Manager', description: 'Manages cases: outreach, assessment, care plan, notes, tasks, outgoing referrals, and closure requests.', recordAccess: 'team',
    groups: clinicalGroups, objects: { payer: 'view', coverage: 'edit', eligibility_check: 'edit' }, special: ['eligibility.evidence', 'eligibility.messages', 'authorization.link', 'portal.content', 'plan_form.attest', 'plan_form.finalize', 'plan_form.send', 'forms.assign', 'phi.break_glass', 'scheduling.reschedule', 'scheduling.cancel', 'notes.sign', 'notes.amend_signed', 'eligibility.run', 'reports.view'] },
  { key: 'intake_coordinator', name: 'Intake Coordinator', description: 'Receives referrals, checks for duplicates and eligibility, opens cases and collects first consents.', recordAccess: 'all',
    groups: { ...clinicalGroups, clinical: 'view', exchange: 'edit' }, objects: { payer: 'view', coverage: 'edit', eligibility_check: 'edit', authorization: 'edit', outside_record: 'edit', exchange_profile: 'view', exchange_connection: 'view', exchange_mapping: 'view' }, special: ['eligibility.evidence', 'eligibility.medicare_number', 'eligibility.messages', 'authorization.link', 'intake.mailbox', 'portal.content', 'plan_form.attest', 'plan_form.finalize', 'plan_form.send', 'forms.assign', 'scheduling.reschedule', 'scheduling.cancel', 'eligibility.run', 'notes.sign', 'reports.view', 'data.import', 'scheduling.override_conflicts', 'scheduling.override_authorization', 'scheduling.manage_others', 'resources.manage'] },
  { key: 'clinician', name: 'Clinician', description: 'Clinical parts of assessments, screening tools, care plan review. Can open restricted records once approved.', recordAccess: 'team',
    groups: { ...clinicalGroups, clinical: 'full' }, objects: { payer: 'view', coverage: 'view' }, special: ['authorization.link', 'portal.content', 'plan_form.attest', 'plan_form.finalize', 'plan_form.send', 'plan_form.reroute', 'forms.assign', 'phi.break_glass', 'scheduling.reschedule', 'scheduling.cancel', 'phi.sensitive', 'notes.sign', 'notes.cosign', 'notes.approve_funds', 'notes.amend_signed', 'notes.psychotherapy', 'reports.view', 'reports.approve', 'compliance.review_withheld', 'rx.prepare'] },
  { key: 'nurse', name: 'Nurse', description: 'Administers and documents medications, checks orders, counts medications, collects specimens and enters results.', recordAccess: 'all',
    groups: { ...clinicalGroups, clinical: 'full' }, objects: { payer: 'view', coverage: 'view' }, special: ['authorization.link', 'portal.content', 'plan_form.attest', 'plan_form.finalize', 'plan_form.send', 'forms.assign', 'scheduling.reschedule', 'scheduling.cancel', 'phi.sensitive', 'notes.sign', 'notes.amend_signed', 'reports.view', 'meds.give', 'meds.inject', 'meds.manage', 'rx.prepare'] },
  { key: 'prescriber', name: 'Prescriber', description: 'Signs medication, lab and service orders and reviews results.', recordAccess: 'all',
    groups: { ...clinicalGroups, clinical: 'full' }, objects: { payer: 'view', coverage: 'view' }, special: ['authorization.link', 'portal.content', 'scheduling.reschedule', 'scheduling.cancel', 'phi.sensitive', 'notes.sign', 'notes.cosign', 'notes.approve_funds', 'notes.amend_signed', 'reports.view', 'reports.approve', 'meds.give', 'meds.inject', 'orders.sign', 'rx.prepare', 'rx.prescribe'] },
  { key: 'billing_specialist', name: 'Billing Specialist', description: 'Prepares, checks and sends claims, posts payments, works denials. Sees billing details, not clinical notes.', recordAccess: 'all',
    groups: { crm: 'view', care: 'view', work: 'full', clinical: 'none', scheduling: 'view', documents: 'view', billing: 'full', compliance: 'none', workforce: 'view', setup: 'view', exchange: 'edit', messaging: 'edit', reports: 'view', foster: 'none' },
    objects: { foster_rate: 'full', foster_statement: 'edit', foster_placement: 'view', foster_absence: 'view', foster_home: 'view', note: 'none', coverage: 'edit', eligibility_check: 'edit', authorization: 'edit', member_contact: 'none' }, special: ['eligibility.evidence', 'eligibility.medicare_number', 'eligibility.messages', 'authorization.link', 'billing.release_held', 'foster.pay', 'plan_files.send', 'billing.submit', 'billing.correct', 'billing.post', 'billing.request_write_off', 'eligibility.run', 'data.export', 'reports.view', 'reports.build'] },
  { key: 'privacy_officer', name: 'Privacy Officer', description: 'Approves access to restricted records and helper access, handles records requests, disclosures and incidents, reviews the audit trail.', recordAccess: 'all',
    groups: { crm: 'view', care: 'view', work: 'full', clinical: 'view', scheduling: 'view', documents: 'view', billing: 'none', compliance: 'full', workforce: 'view', setup: 'view', exchange: 'none', messaging: 'edit', reports: 'view', foster: 'view' },
    objects: { member_contact: 'full', disclosure: 'edit', report_release: 'edit' }, special: ['portal.content', 'phi.sensitive', 'phi.break_glass', 'audit.view', 'data.export', 'data.export_health', 'data.approve_export', 'data.approve_disposal', 'data.restore', 'reports.view', 'compliance.manage', 'compliance.legal_hold', 'privacy.grant_sensitive', 'privacy.access_review', 'address.reveal'] },
  { key: 'safety_administrator', name: 'Safety Administrator', description: 'Keeps safety holds and confidential addresses: places, reviews and lifts holds, and gives an address to whoever needs it for a visit.', recordAccess: 'all',
    groups: { crm: 'view', care: 'edit', work: 'full', clinical: 'view', scheduling: 'edit', documents: 'view', billing: 'none', compliance: 'none', workforce: 'view', setup: 'none', exchange: 'none', messaging: 'edit', reports: 'none', foster: 'none' }, objects: { grievance: 'edit', incident_report: 'edit', member_contact: 'full', member_address: 'full' },
    special: ['portal.content', 'phi.sensitive', 'audit.view', 'safety.lift_hold', 'address.reveal'] },
  { key: 'trainee', name: 'Trainee', description: 'Supervised. Works only assigned members; every note waits for a supervisor’s co-signature. No export or billing.', recordAccess: 'own',
    groups: { crm: 'view', care: 'edit', work: 'edit', clinical: 'edit', scheduling: 'edit', documents: 'view', billing: 'none', compliance: 'none', workforce: 'view', setup: 'none', exchange: 'none', messaging: 'edit', reports: 'none' }, objects: { grievance: 'edit', incident_report: 'edit' }, special: ['authorization.link', 'portal.content', 'scheduling.reschedule', 'scheduling.cancel'] },
  { key: 'auditor', name: 'Auditor (read-only)', description: 'Outside reviewers. Reads the programs and dates that the privacy officer approved, and nothing before that.', recordAccess: 'all',
    groups: { crm: 'view', care: 'view', work: 'view', clinical: 'view', scheduling: 'view', documents: 'view', billing: 'view', compliance: 'view', workforce: 'view', setup: 'view', exchange: 'view', messaging: 'none', reports: 'view', foster: 'view' }, special: ['credentialing.read'] },
  { key: 'executive_director', name: 'Executive Director', description: 'Follows the agency’s results, money, grants and contracts. Approves required reports and stands in for HR. Opens no member records.', recordAccess: 'all',
    groups: { crm: 'view', care: 'none', work: 'edit', clinical: 'none', scheduling: 'edit', documents: 'view', billing: 'none', compliance: 'none', workforce: 'view', setup: 'none', exchange: 'none', messaging: 'edit', reports: 'edit' },
    // Stands in for HR: the staff files, the hiring checks and the exclusion list matches are decided here when nobody in HR can.
    objects: { program: 'view', site: 'view', payer: 'view', agency_contract: 'edit', contract_duty: 'edit', staff_document: 'edit', staff_credential: 'edit' }, special: ['workforce.hr', 'credentialing.manage', 'reports.view', 'reports.build', 'reports.approve', 'data.export', 'contracts.manage', 'scheduling.reschedule', 'scheduling.cancel'] },
  { key: 'hr', name: 'HR', description: 'Keeps the staff files: accepts documents, decides hiring checks and exclusion list matches, names clinical supervisors, manages onboarding and time off. Opens no member records.', recordAccess: 'all',
    groups: { crm: 'none', care: 'none', work: 'edit', clinical: 'none', scheduling: 'edit', documents: 'edit', billing: 'none', compliance: 'none', workforce: 'full', setup: 'none', exchange: 'none', messaging: 'edit', reports: 'none' },
    objects: { program: 'view', site: 'view' }, special: ['workforce.manage', 'workforce.hr', 'credentialing.manage', 'training.manage', 'data.export', 'scheduling.reschedule', 'scheduling.cancel'] },
  { key: 'grants_manager', name: 'Grants Manager', description: 'Keeps grants, budgets, deliverables, funding sources and contracts, and reviews possible duplicate funding. Opens no member records.', recordAccess: 'all',
    groups: { crm: 'edit', care: 'none', work: 'edit', clinical: 'none', scheduling: 'edit', documents: 'edit', billing: 'none', compliance: 'none', workforce: 'edit', setup: 'none', exchange: 'none', messaging: 'edit', reports: 'edit' },
    objects: { program: 'view', site: 'view', payer: 'view' }, special: ['reports.view', 'reports.build', 'data.export', 'grants.manage', 'grants.budget', 'grants.flag_review', 'funding.manage', 'contracts.manage', 'scheduling.reschedule', 'scheduling.cancel'] },
  { key: 'outreach_marketing', name: 'Community Relations', description: 'Builds referral partnerships: organizations, contacts, leads, opportunities and campaigns. No member records.', recordAccess: 'all',
    groups: { crm: 'full', care: 'none', work: 'full', clinical: 'none', scheduling: 'edit', documents: 'view', billing: 'none', compliance: 'none', workforce: 'none', setup: 'none', exchange: 'none', messaging: 'edit', reports: 'view' },
    objects: { program: 'view' }, special: ['scheduling.reschedule', 'scheduling.cancel', 'data.import', 'data.export', 'reports.view', 'reports.build', 'resources.manage', 'partners.manage'] },
];
// Every standard role that writes messages reads what is said about members, except billing: it has the billing facts it needs.
for (const role of roleTemplates) if (!['billing_specialist', 'executive_director', 'grants_manager', 'hr'].includes(role.key) && role.groups.messaging !== 'none' && !role.special.includes('messaging.members')) role.special.push('messaging.members');
// A role that works with the calendar sees what colleagues have on it; an agency takes the right away to show only busy times (SCHD-248).
for (const role of roleTemplates) if (role.groups.scheduling !== 'none') role.special.push('scheduling.view_others');


/** What every staff member does for themselves, whatever their role: log their own hours, ask for time off, keep
 *  their emergency contact, and add their own license or certificate (verifying it is someone else's job). Each of
 *  these record types shows a person only their own rows unless they manage staff. */
export const STAFF_SELF_SERVICE = ['supervision_hours', 'time_off_request', 'staff_emergency_contact', 'staff_personal_contact', 'staff_credential'].flatMap((o) => [`${o}.view`, `${o}.create`, `${o}.edit`]);
/** Everyone's own time: read only here, since the clock and the time card write it. Supervisors also see their team's, by the same records. */
const OWN_TIME = ['time_entry.view', 'time_card.view', 'staff_time.view', 'staff_expense.view'];
const STAFF_ROLES = ['agency_admin', 'supervisor', 'care_manager', 'intake_coordinator', 'clinician', 'nurse', 'prescriber', 'billing_specialist', 'privacy_officer', 'trainee', 'outreach_marketing', 'executive_director', 'grants_manager'];

/** Who exports lists and opens both leads and members exports leads about a person too, unless an admin takes it away. */
export const exportsHealth = (p: string[]): boolean => ['data.export', 'lead.view', 'member.view'].every((k) => p.includes(k));

export const TASK_ACTIONS = ['task.assign', 'task.complete', 'task.cancel'];

export function permissionsFor(template: RoleTemplate): string[] {
  const out = new Set<string>(template.special);
  for (const object of allObjects()) {
    let level = template.objects?.[object.key] ?? template.groups[object.group] ?? 'none';
    if (object.everyoneViews && level === 'none') level = 'view';
    // Records only some people write are read-only for a role without that permission.
    if (object.writePermission && !template.special.includes(object.writePermission) && level !== 'none') level = 'view';
    for (const action of actionsFor[level]) out.add(`${object.key}.${action}`);
    if (template.special.includes('data.import') && actionsFor[level].includes('create')) out.add(`${object.key}.import`);
  }
  if (exportsHealth([...out])) out.add('lead.export_health');
  // Who works on tasks assigns, completes and cancels them, until an agency takes one of these away (TASK-241).
  if (out.has('task.edit')) for (const permission of TASK_ACTIONS) out.add(permission);
  // Billing works its own tasks and its team's; what others have to do is theirs to change.
  if (out.has('task.edit') && template.key !== 'billing_specialist') out.add('task.edit_others');
  // Somebody in training and an auditor only look and work: they take nothing out and decide nothing.
  if (!['trainee', 'auditor'].includes(template.key)) for (const right of rightsBeside([...out], allObjects())) out.add(right);
  if (template.key !== 'auditor') for (const permission of [...STAFF_SELF_SERVICE, ...OWN_TIME]) out.add(permission);
  return [...out];
}

const NEW_CRM = ['crm_request', 'crm_gift'];
/** Closed list: what a new version adds to a standard role now reaches every agency by itself (modules/setup/standard-roles.ts). Nothing here may ask for permissionsFor: this list
 *  is made while the files load, before the record types are known, and once came out empty that way.
 *  Access added to standard roles after agencies were created. Each grant is applied once to every agency's
 *  standard role of that key (custom roles and anything an agency removed later are left alone). */
export const roleGrants: Array<{ version: number; role: string; permissions: string[]; why: string }> = [
  { version: 1, role: 'intake_coordinator', permissions: ['exchange_file.view', 'exchange_file.create', 'exchange_file.edit', 'exchange_profile.view', 'exchange_connection.view', 'exchange_mapping.view'], why: 'Intake staff receive and apply the plan’s member files.' },
  { version: 1, role: 'supervisor', permissions: ['exchange_file.create', 'exchange_file.edit'], why: 'Supervisors give the second approval on the monthly return file.' },
  { version: 2, role: 'agency_admin', permissions: ['billing.write_off_large'], why: 'The agency admin approves write-offs above the agency’s limit.' },
  ...STAFF_ROLES.map((role) => ({ version: 3, role, permissions: STAFF_SELF_SERVICE, why: 'Every staff member logs their own hours, asks for time off, and keeps their own emergency contact and credentials.' })),
  { version: 3, role: 'agency_admin', permissions: ['workforce.manage', 'workforce.hr', 'credentialing.manage', 'training.manage'], why: 'The agency admin manages staff records, credentialing and training.' },
  { version: 3, role: 'supervisor', permissions: ['training.manage'], why: 'Supervisors verify the training of the people they supervise.' },
  ...STAFF_ROLES.map((role) => ({ version: 4, role, permissions: OWN_TIME, why: 'Every staff member sees their own time cards, staff time and expenses.' })),
  ...roleTemplates.map((t) => ({ version: 5, role: t.key, permissions: NEW_CRM.flatMap((o) => actionsFor[t.groups.crm ?? 'none'].map((a) => `${o}.${a}`)), why: 'Requests, gifts, products, quotes, lists and sequences came to the CRM. Each role has them as it has the rest of the CRM.' })).filter((g) => g.permissions.length),
  { version: 6, role: 'privacy_officer', permissions: ['disclosure.create', 'disclosure.edit'], why: 'The privacy officer releases records and keeps the disclosure log.' },
  ...['clinician', 'agency_admin'].map((role) => ({ version: 7, role, permissions: ['notes.psychotherapy'], why: 'Therapists keep their own psychotherapy notes, apart from the chart.' })),
  { version: 8, role: 'privacy_officer', permissions: ['report_release.view', 'report_release.create', 'report_release.edit'], why: 'The privacy officer approves aggregate data before it leaves the agency.' },
  { version: 9, role: 'auditor', permissions: ['credentialing.read'], why: 'An auditor reads the credentialing register and changes nothing.' },
  ...STAFF_ROLES.map((role) => ({ version: 10, role, permissions: ['view', 'create', 'edit'].map((a) => `staff_personal_contact.${a}`), why: 'Every staff member keeps their own home address, phone and email.' })),
];
