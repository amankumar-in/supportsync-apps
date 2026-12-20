// What roles can be allowed to do. Record types add four permissions each (view, create, edit, delete);
// the list below covers everything that is not a simple record action.
import { allObjects } from './registry.js';

export const recordActions = ['view', 'create', 'edit', 'delete'] as const;
export type RecordAction = (typeof recordActions)[number];

export const specialPermissions = [
  { key: 'phi.sensitive', group: 'Privacy', label: 'See sensitive information (full SSN, restricted notes, substance use and minor-consent records)' },
  { key: 'phi.break_glass', group: 'Privacy', label: 'Open a restricted record in an emergency after giving a reason' },
  { key: 'data.export', group: 'Data', label: 'Export lists and reports' },
  { key: 'data.import', group: 'Data', label: 'Import records from files' },
  { key: 'data.bulk_edit', group: 'Data', label: 'Change many records at once' },
  { key: 'data.restore', group: 'Data', label: 'See and restore deleted records' },
  { key: 'scheduling.override_conflicts', group: 'Scheduling', label: 'Book over a conflict (double booking, time off, outside working hours) after giving a reason' },
  { key: 'scheduling.manage_others', group: 'Scheduling', label: 'Manage other people’s calendars, working hours and time off' },
  { key: 'notes.sign', group: 'Clinical', label: 'Sign notes and assessments' },
  { key: 'notes.cosign', group: 'Clinical', label: 'Review and co-sign other people’s notes' },
  { key: 'notes.amend_signed', group: 'Clinical', label: 'Add amendments to signed notes' },
  { key: 'billing.submit', group: 'Billing', label: 'Submit claims and invoices to payers' },
  { key: 'billing.post', group: 'Billing', label: 'Post payments and adjustments' },
  { key: 'billing.write_off', group: 'Billing', label: 'Write off balances' },
  { key: 'eligibility.run', group: 'Billing', label: 'Run eligibility checks' },
  { key: 'reports.view', group: 'Reports', label: 'Open reports and dashboards' },
  { key: 'reports.build', group: 'Reports', label: 'Create and change reports and dashboards' },
  { key: 'audit.view', group: 'Administration', label: 'See the audit trail' },
  { key: 'setup.agency', group: 'Administration', label: 'Manage agency details and branding' },
  { key: 'setup.users', group: 'Administration', label: 'Manage users, teams and invitations' },
  { key: 'setup.roles', group: 'Administration', label: 'Manage roles and permissions' },
  { key: 'setup.customize', group: 'Administration', label: 'Customise record types, fields, dropdown lists, layouts, workflows and automation' },
  { key: 'setup.integrations', group: 'Administration', label: 'Manage payers, connections, API keys and webhooks' },
] as const;

export function permissionCatalog() {
  return {
    actions: [...recordActions],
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
  ...allObjects().flatMap((o) => recordActions.map((a) => `${o.key}.${a}`)),
  ...specialPermissions.map((p) => p.key),
];
