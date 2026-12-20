// Reporting keeps most of its data in its own tables (see modules/reports/store.ts). The one record
// type here is the approval a report needs before it leaves the agency. Making it a record type
// gives it permissions an agency can hand to any role ("Outside-sharing approvals: edit" is the
// approver), an audit history and a place in Setup like everything else.
import { defineObject, definePicklist } from '../platform/registry.js';
import { area, date, datetime, num, pick, text, user } from './helpers.js';

definePicklist('report_release_status', 'Outside-sharing approval status', [
  { value: 'requested', label: 'Waiting for approval', color: 'gold' },
  { value: 'approved', label: 'Approved', color: 'green' },
  { value: 'declined', label: 'Declined', color: 'red', closed: true },
  { value: 'withdrawn', label: 'Withdrawn', color: 'default', closed: true },
  { value: 'expired', label: 'Out of date', color: 'default', closed: true },
], true);

defineObject({
  key: 'report_release',
  label: 'Outside-sharing approval',
  plural: 'Outside-sharing approvals',
  description: 'A request to export a report that will be shared outside the agency, and the approver’s decision.',
  group: 'reports',
  icon: 'safety-certificate',
  nameTemplate: '{number} {report_name}',
  numberPrefix: 'RPA',
  hidden: true,
  route: '/reports/approvals',
  fields: [
    text('report_id', 'Report', { readOnly: true }),
    text('report_name', 'Report name', { readOnly: true, searchable: true }),
    num('report_version', 'Report version', { readOnly: true }),
    pick('status', 'Status', 'report_release_status', { required: true, default: 'requested' }),
    text('recipient', 'Who will receive it', { required: true, maxLength: 300 }),
    area('purpose', 'Why it is being shared', { required: true, maxLength: 2000 }),
    num('threshold', 'Small numbers hidden below', { readOnly: true }),
    user('requested_by', 'Requested by', { readOnly: true }),
    datetime('requested_at', 'Requested', { readOnly: true }),
    user('decided_by', 'Decided by', { readOnly: true }),
    datetime('decided_at', 'Decided', { readOnly: true }),
    area('decision_note', 'Approver’s note', { maxLength: 2000 }),
    date('expires_on', 'Approval ends on'),
    num('export_count', 'Times exported', { readOnly: true }),
    datetime('last_exported_at', 'Last exported', { readOnly: true }),
  ],
  sections: [
    { key: 'main', label: 'Request', columns: 2, fields: ['number', 'report_name', 'report_version', 'status', 'recipient', 'purpose', 'threshold', 'requested_by', 'requested_at'] },
    { key: 'decision', label: 'Decision', columns: 2, fields: ['decided_by', 'decided_at', 'decision_note', 'expires_on', 'export_count', 'last_exported_at'] },
  ],
  listColumns: ['number', 'report_name', 'status', 'recipient', 'requested_by', 'requested_at', 'decided_by', 'expires_on'],
  defaultSort: { field: 'requested_at', dir: 'desc' },
});
