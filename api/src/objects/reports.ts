// Reporting keeps most of its data in its own tables (see modules/reports/store.ts). The one record
// type here is the approval a report needs before it leaves the agency. Making it a record type
// gives it permissions an agency can hand to any role ("Report release approvals: edit" is the
// approver), an audit history and a place in Setup like everything else.
import { defineObject, definePicklist } from '../platform/registry.js';
import { forbidden } from '../lib/errors.js';
import { area, bool, date, datetime, multi, num, pick, ref, text, user } from './helpers.js';

definePicklist('report_release_status', 'Report release status', [
  { value: 'requested', label: 'Pending approval', color: 'gold' },
  { value: 'approved', label: 'Approved', color: 'green' },
  { value: 'declined', label: 'Declined', color: 'red', closed: true },
  { value: 'withdrawn', label: 'Withdrawn', color: 'default', closed: true },
  { value: 'expired', label: 'Out of date', color: 'default', closed: true },
], true);

// The basis and the kinds of information are those of the disclosure log, so that both say the same.
definePicklist('report_recipient_type', 'Recipient type', [
  { value: 'plan', label: 'Health plan' }, { value: 'funder', label: 'Funder' }, { value: 'county', label: 'County' }, { value: 'state', label: 'State agency' }, { value: 'provider', label: 'Provider or partner' }, { value: 'board', label: 'Board' }, { value: 'public', label: 'Public' },
], true);

defineObject({
  key: 'report_release',
  label: 'Report release approval',
  plural: 'Report release approvals',
  description: 'Report export request',
  group: 'reports',
  icon: 'safety-certificate',
  nameTemplate: '{number} {report_name}',
  numberPrefix: 'RPA',
  hidden: true,
  route: '/approvals',
  // A request is made, decided and withdrawn in modules/reports/release.ts, which knows who may not approve. Saved from anywhere else it could be approved by the person who asked.
  hooks: {
    beforeSave: (ctx) => { if (!ctx.system) throw forbidden('Decide a report release on its own page.'); },
    beforeDelete: (ctx) => { if (!ctx.system) throw forbidden('A report release is part of the agency’s records, so it can’t be deleted.'); },
  },
  fields: [
    text('report_id', 'Report', { readOnly: true }),
    text('report_name', 'Report name', { readOnly: true, searchable: true }),
    num('report_version', 'Report version', { readOnly: true }),
    pick('status', 'Status', 'report_release_status', { required: true, default: 'requested' }),
    text('recipient', 'Recipient', { required: true, maxLength: 300 }),
    pick('recipient_type', 'Recipient type', 'report_recipient_type'),
    pick('recipient_state', 'Recipient state', 'us_state'), ref('recipient_organization_id', 'Recipient organization', 'organization'),
    area('purpose', 'Purpose', { required: true, maxLength: 2000 }),
    bool('names_members', 'Names members', { readOnly: true }),
    pick('disclosure_purpose', 'Disclosure purpose', 'disclosure_purpose', { readOnly: true }),
    pick('legal_basis', 'Legal basis', 'disclosure_basis', { readOnly: true }),
    area('basis_detail', 'Basis detail', { readOnly: true }),
    multi('categories', 'Information categories', 'disclosure_category', { readOnly: true }),
    num('member_count', 'Members', { readOnly: true }),
    datetime('disclosed_at', 'Disclosed on', { readOnly: true }),
    num('threshold', 'Suppression threshold', { readOnly: true }),
    user('requested_by', 'Requested by', { readOnly: true }),
    datetime('requested_at', 'Request date', { readOnly: true }),
    user('decided_by', 'Decided by', { readOnly: true }),
    datetime('decided_at', 'Decision date', { readOnly: true }),
    area('decision_note', 'Approver note', { maxLength: 2000 }),
    date('expires_on', 'Approval expiration'),
    num('export_count', 'Export count', { readOnly: true }),
    datetime('last_exported_at', 'Last export date', { readOnly: true }),
  ],
  sections: [
    { key: 'main', label: 'Request', columns: 2, fields: ['number', 'report_name', 'report_version', 'status', 'recipient', 'recipient_type', 'recipient_state', 'purpose', 'names_members', 'disclosure_purpose', 'legal_basis', 'basis_detail', 'categories', 'member_count', 'threshold', 'requested_by', 'requested_at'] },
    { key: 'decision', label: 'Decision', columns: 2, fields: ['decided_by', 'decided_at', 'decision_note', 'expires_on', 'disclosed_at', 'export_count', 'last_exported_at'] },
  ],
  listColumns: ['number', 'report_name', 'status', 'recipient', 'recipient_type', 'requested_by', 'requested_at', 'decided_by', 'expires_on'],
  defaultSort: { field: 'requested_at', dir: 'desc' },
});
