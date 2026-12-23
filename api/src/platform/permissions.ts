// What roles can be allowed to do. Record types add four permissions each (view, create, edit, delete);
// the list below covers everything that is not a simple record action.
import { allObjects } from './registry.js';

export const recordActions = ['view', 'create', 'edit', 'delete'] as const;
export type RecordAction = (typeof recordActions)[number];

export const specialPermissions = [
  { key: 'phi.sensitive', group: 'Privacy', label: 'See sensitive information (full SSN, restricted notes, substance use and minor-consent records)' },
  { key: 'phi.break_glass', group: 'Privacy', label: 'Emergency access: open a member outside the caseload after giving a reason, or review its use' },
  { key: 'offline.use', group: 'Privacy', label: 'Work offline: keep a visit, and what is written during it, encrypted on their own device' },
  { key: 'portal.content', group: 'Privacy', label: 'Read and answer what members send and are sent on the member website' },
  { key: 'document.purge', group: 'Documents', label: 'Delete documents in Trash permanently' },
  { key: 'plan_form.attest', group: 'Documents', label: 'Tick and attest populations of focus and exclusions (referrals and plan forms)' },
  { key: 'plan_form.finalize', group: 'Documents', label: 'Finalize plan forms and record what was sent to the plan' },
  { key: 'data.export', group: 'Data', label: 'Export lists and reports' },
  { key: 'episode.export_rows', group: 'Data', label: 'Export caseload rows with members' },
  { key: 'lead.export_health', group: 'Data', label: 'Export leads with health information' },
  { key: 'data.import', group: 'Data', label: 'Import records from files' },
  { key: 'data.bulk_edit', group: 'Data', label: 'Change many records at once' },
  { key: 'data.merge_members', group: 'Data', label: 'Merge member records' },
  { key: 'task.extend', group: 'Data', label: 'Extend any overdue task' },
  { key: 'data.restore', group: 'Data', label: 'See and restore deleted records' },
  { key: 'scheduling.override_conflicts', group: 'Scheduling', label: 'Book over a conflict (double booking, time off, outside working hours) after giving a reason' },
  { key: 'scheduling.override_authorization', group: 'Scheduling', label: 'Book past an authorization’s dates or units after giving a reason' },
  { key: 'scheduling.reschedule', group: 'Scheduling', label: 'Move appointments to another time, staff member or room' },
  { key: 'scheduling.cancel', group: 'Scheduling', label: 'Cancel appointments' },
  { key: 'scheduling.manage_others', group: 'Scheduling', label: 'Manage other people’s calendars, working hours and time off' },
  { key: 'forms.build', group: 'Forms', label: 'Build and change forms and packets' },
  { key: 'forms.publish', group: 'Forms', label: 'Publish, approve, and retire forms' },
  { key: 'forms.assign', group: 'Forms', label: 'Assign and send forms to members' },
  { key: 'notes.sign', group: 'Clinical', label: 'Sign notes and assessments' },
  { key: 'notes.approve_funds', group: 'Clinical', label: 'Approve flexible funds in a care plan' },
  { key: 'notes.cosign', group: 'Clinical', label: 'Review and co-sign other people’s notes' },
  { key: 'notes.amend_signed', group: 'Clinical', label: 'Add amendments to signed notes' },
  { key: 'recordings.download', group: 'Clinical', label: 'Download session recordings' },
  { key: 'recordings.share', group: 'Clinical', label: 'Share a session recording with another staff member' },
  { key: 'transcripts.export', group: 'Clinical', label: 'Export session transcripts' },
  { key: 'notes.psychotherapy', group: 'Clinical', label: 'Write and keep their own psychotherapy notes (therapists)' },
  { key: 'billing.submit', group: 'Billing', label: 'Submit claims and invoices to payers' },
  { key: 'billing.correct', group: 'Billing', label: 'Correct, void, and rebill sent claims' },
  { key: 'billing.post', group: 'Billing', label: 'Post payments and adjustments' },
  { key: 'billing.request_write_off', group: 'Billing', label: 'Request write-offs' },
  { key: 'billing.write_off', group: 'Billing', label: 'Approve and reverse write-offs, and approve refunds' },
  { key: 'billing.approve_setup', group: 'Billing', label: 'Approve changes of contracts, rates and other billing setup' },
  { key: 'billing.close_period', group: 'Billing', label: 'Close and reopen billing months' },
  { key: 'billing.write_off_large', group: 'Billing', label: 'Approve write-offs above the agency’s limit' },
  { key: 'eligibility.run', group: 'Billing', label: 'Run eligibility checks' },
  { key: 'reports.view', group: 'Reports', label: 'Open reports and dashboards' },
  { key: 'reports.build', group: 'Reports', label: 'Create and change reports and dashboards' },
  { key: 'audit.view', group: 'Administration', label: 'See the audit trail' },
  { key: 'setup.agency', group: 'Administration', label: 'Manage agency details and branding' },
  { key: 'setup.users', group: 'Administration', label: 'Manage users, teams and invitations' },
  { key: 'setup.roles', group: 'Administration', label: 'Manage roles and permissions' },
  { key: 'setup.customize', group: 'Administration', label: 'Customize record types, fields, dropdown lists, layouts, workflows and automation' },
  { key: 'setup.integrations', group: 'Administration', label: 'Manage payers, connections, API keys and webhooks' },
  { key: 'compliance.manage', group: 'Compliance', label: 'Work incidents, grievances, records requests, agreements, policies and compliance settings' },
  { key: 'compliance.review_withheld', group: 'Compliance', label: 'Decide which records are withheld from a records request (licensed reviewer)' },
  { key: 'compliance.legal_hold', group: 'Compliance', label: 'Place and release legal holds' },
  { key: 'privacy.grant_sensitive', group: 'Privacy', label: 'Approve who may see restricted records' },
  { key: 'privacy.access_review', group: 'Privacy', label: 'Run and sign the regular review of who has access' },
  { key: 'safety.lift_hold', group: 'Privacy', label: 'Lift a safety hold on a member' },
  { key: 'dv.roster', group: 'Privacy', label: 'See and work domestic violence groups and their participants' },
  { key: 'workforce.manage', group: 'Staff', label: 'Manage staff profiles, onboarding, offboarding and time off' },
  { key: 'workforce.hr', group: 'Staff', label: 'See HR-only information (emergency contacts, check-in notes)' },
  { key: 'time.manage', group: 'Staff', label: 'Manage time cards, expenses and payroll files' },
  { key: 'credentialing.manage', group: 'Staff', label: 'Manage licenses, certifications, exclusion screening and payer enrollment' },
  { key: 'training.manage', group: 'Staff', label: 'Manage courses, training requirements and completions' },
  { key: 'foster.manage', group: 'Foster care', label: 'Approve homes, supervise placements and see every home' },
  { key: 'foster.pay', group: 'Foster care', label: 'Manage placement rates, county statements and family payments' },
  { key: 'meds.give', group: 'Medications and orders', label: 'Record doses and stored medications' },
  { key: 'meds.inject', group: 'Medications and orders', label: 'Give injections (licensed staff)' },
  { key: 'meds.manage', group: 'Medications and orders', label: 'Correct doses, resolve counts and manage order lists' },
  { key: 'orders.sign', group: 'Medications and orders', label: 'Sign orders and review results (licensed prescriber)' },
  { key: 'rx.prepare', group: 'Medications and orders', label: 'Prepare prescriptions for a prescriber and keep pharmacies' },
  { key: 'rx.prescribe', group: 'Medications and orders', label: 'Approve and send prescriptions (licensed prescriber)' },
  { key: 'rx.manage', group: 'Medications and orders', label: 'Set up controlled substance prescribers, agency order sets, and see prescribing reports' },
  { key: 'grants.manage', group: 'Funding', label: 'Manage grants, budgets and deliverables' },
  { key: 'grants.flag_review', group: 'Funding', label: 'Resolve possible duplicate funding flags' },
] as const;

export function permissionCatalog() {
  return {
    // Importing is allowed for each record type on its own. It works only together with "Import records from files".
    actions: [...recordActions, 'import'],
    objects: allObjects().map((o) => ({ key: o.key, label: o.plural, group: o.group })),
    special: specialPermissions.map((p) => ({ ...p })),
    recordAccess: [
      { key: 'own', label: 'Own records', description: 'Records they own or are assigned to' },
      { key: 'team', label: 'Team records', description: 'Records owned by anyone on their team' },
      { key: 'all', label: 'All records', description: 'Every record in the agency' },
    ],
  };
}

export const allPermissionKeys = () => [
  ...allObjects().flatMap((o) => [...recordActions, 'import'].map((a) => `${o.key}.${a}`)),
  ...specialPermissions.map((p) => p.key),
];
