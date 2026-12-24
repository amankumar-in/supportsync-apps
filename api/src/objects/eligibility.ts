// Eligibility checking: the dropdown lists payers use to say how they are reached, and the record
// of a batch of checks (many members at once). The single check record lives in care.ts.
import { definePicklist, defineObject } from '../platform/registry.js';
import { date, datetime, json, num, pick, ref, text, user } from './helpers.js';

const c = (value: string, label: string, color?: string, closed?: boolean) => ({ value, label, color, closed });

// Locked: the software picks the connection by these values.
definePicklist('eligibility_transport', 'Eligibility check method', [
  c('default', 'System default'), c('simulator', 'Simulator (test)'), c('stedi', 'Stedi clearinghouse'),
  c('caqh_core', 'Direct to the payer (CAQH CORE real-time)'), c('manual', 'Payer portal (manual)'),
], true);
definePicklist('eligibility_result', 'Eligibility result', [
  c('active', 'Active', 'green'), c('inactive', 'Inactive', 'red'), c('not_found', 'Member not found', 'orange'), c('rejected', 'Not accepted', 'orange'), c('payer_unavailable', 'No answer', 'orange'), c('error', 'Not finished', 'orange'), c('unmatched', 'Not matched', 'orange'), c('unknown', 'Not confirmed', 'orange'), c('pending', 'Waiting', 'blue'), c('queued', 'Waiting for the payer', 'blue'),
], true);
definePicklist('eligibility_core_form', 'CAQH CORE envelope', [
  c('soap', 'SOAP'), c('mime', 'HTTP MIME multipart'),
], true);
definePicklist('eligibility_method', 'Eligibility check method', [
  c('simulator', 'Simulator'), c('stedi', 'Stedi clearinghouse'), c('caqh_core', 'Direct to payer'), c('batch_file', 'Batch file'), c('manual', 'By hand'), c('manual_portal', 'Payer portal (manual)'), c('manual_phone', 'Manual (phone)'), c('manual_state_line', 'Manual: state phone line'), c('manual_letter', 'Manual (letter)'), c('manual_plan_file', 'Manual: plan file'), c('manual_other', 'By hand'),
], true);
definePicklist('eligibility_search', 'Details a payer needs to find a member', [
  c('any', 'Any available details'), c('id_dob', 'Member ID and date of birth'), c('id_name', 'Member ID and name'), c('id_name_dob', 'Member ID, name and date of birth'),
], true);
definePicklist('eligibility_batch_kind', 'Batch type', [
  c('members', 'Selected members'), c('appointments', 'Members with upcoming appointments'), c('unverified', 'Members not checked recently'), c('monthly', 'Monthly re-check of all active members'),
], true);
definePicklist('eligibility_batch_status', 'Batch status', [
  c('queued', 'Queued', 'default'), c('running', 'Running', 'blue'), c('built', 'Built, not sent', 'default'), c('sent', 'Sent', 'blue'), c('envelope_acknowledged', 'Envelope accepted', 'blue'), c('format_accepted', 'Format accepted', 'blue'),
  c('partly_answered', 'Partly answered', 'blue'), c('answer_overdue', 'Answer overdue', 'red'), c('rejected_envelope', 'Rejected at envelope', 'red', true), c('rejected', 'Rejected', 'red', true), c('failed', 'Failed', 'red', true), c('completed', 'Finished', 'green', true), c('completed_with_problems', 'Finished with problems', 'orange', true), c('cancelled', 'Canceled', 'default', true),
], true);

defineObject({
  key: 'eligibility_batch', label: 'Eligibility batch', plural: 'Eligibility batches', group: 'billing', icon: 'file-sync', numberPrefix: 'ELB', hidden: true, route: '/eligibility',
  description: 'Bulk eligibility checks',
  nameField: 'number', stageField: 'status',
  fields: [
    text('title', 'Name'), pick('kind', 'Kind', 'eligibility_batch_kind', { required: true }), pick('status', 'Status', 'eligibility_batch_status', { default: 'queued', required: true }),
    date('service_date', 'Date of service', { required: true }), text('service_type', 'Service type code', { default: '30' }), ref('payer_id', 'Payer', 'payer'),
    json('criteria', 'Selection criteria', { readOnly: true }),
    num('total', 'Members', { readOnly: true }), num('done', 'Checked', { readOnly: true }), num('active_count', 'Active', { readOnly: true }), num('inactive_count', 'Inactive', { readOnly: true }),
    num('not_found_count', 'Not found', { readOnly: true }), num('failed_count', 'Failed', { readOnly: true }), num('skipped_count', 'Skipped', { readOnly: true }), num('changed_count', 'Changed', { readOnly: true }),
    json('items', 'Results', { readOnly: true }), json('history', 'Steps', { readOnly: true }),
    user('requested_by', 'Started by', { readOnly: true }), datetime('started_at', 'Start date', { readOnly: true }), datetime('finished_at', 'Finish date', { readOnly: true }),
  ],
  sections: [
    { key: 'main', label: 'Batch', columns: 2, fields: ['number', 'title', 'kind', 'status', 'service_date', 'service_type', 'payer_id', 'requested_by', 'started_at', 'finished_at'] },
    { key: 'totals', label: 'Results', columns: 4, fields: ['total', 'done', 'active_count', 'inactive_count', 'not_found_count', 'failed_count', 'skipped_count', 'changed_count'] },
  ],
  listColumns: ['number', 'title', 'kind', 'status', 'service_date', 'total', 'done', 'active_count', 'inactive_count', 'failed_count', 'changed_count', 'requested_by', 'started_at'],
});
