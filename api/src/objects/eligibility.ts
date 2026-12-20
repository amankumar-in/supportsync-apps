// Eligibility checking: the dropdown lists payers use to say how they are reached, and the record
// of a batch of checks (many members at once). The single check record lives in care.ts.
import { definePicklist, defineObject } from '../platform/registry.js';
import { date, datetime, json, num, pick, ref, text, user } from './helpers.js';

const c = (value: string, label: string, color?: string, closed?: boolean) => ({ value, label, color, closed });

// Locked: the software picks the connection by these values.
definePicklist('eligibility_transport', 'How eligibility is checked', [
  c('default', 'Use the system default'), c('simulator', 'Simulator (fictional answers for testing)'), c('stedi', 'Stedi clearinghouse'),
  c('caqh_core', 'Direct to the payer (CAQH CORE real-time)'), c('manual', 'By hand on the payer’s portal'),
], true);
definePicklist('eligibility_batch_kind', 'Kind of batch', [
  c('members', 'Chosen members'), c('appointments', 'Members with upcoming appointments'), c('unverified', 'Members not checked recently'), c('monthly', 'Monthly re-check of all active members'),
], true);
definePicklist('eligibility_batch_status', 'Batch status', [
  c('queued', 'Waiting to start', 'default'), c('running', 'Running', 'blue'), c('completed', 'Finished', 'green', true), c('completed_with_problems', 'Finished with problems', 'orange', true), c('cancelled', 'Cancelled', 'default', true),
], true);

defineObject({
  key: 'eligibility_batch', label: 'Eligibility batch', plural: 'Eligibility batches', group: 'billing', icon: 'file-sync', numberPrefix: 'ELB', hidden: true, route: '/eligibility',
  description: 'Many members checked in one run, with the result for each.',
  nameField: 'number', stageField: 'status',
  fields: [
    text('title', 'Name'), pick('kind', 'Kind', 'eligibility_batch_kind', { required: true }), pick('status', 'Status', 'eligibility_batch_status', { default: 'queued', required: true }),
    date('service_date', 'Date of service checked', { required: true }), text('service_type', 'Service type code', { default: '30' }), ref('payer_id', 'Only this payer', 'payer'),
    json('criteria', 'How members were chosen', { readOnly: true }),
    num('total', 'Members', { readOnly: true }), num('done', 'Checked', { readOnly: true }), num('active_count', 'Active', { readOnly: true }), num('inactive_count', 'Not active', { readOnly: true }),
    num('not_found_count', 'Not found', { readOnly: true }), num('failed_count', 'Could not check', { readOnly: true }), num('skipped_count', 'Skipped', { readOnly: true }), num('changed_count', 'With changes', { readOnly: true }),
    json('items', 'Result for each member', { readOnly: true }),
    user('requested_by', 'Started by', { readOnly: true }), datetime('started_at', 'Started', { readOnly: true }), datetime('finished_at', 'Finished', { readOnly: true }),
  ],
  sections: [
    { key: 'main', label: 'Batch', columns: 2, fields: ['number', 'title', 'kind', 'status', 'service_date', 'service_type', 'payer_id', 'requested_by', 'started_at', 'finished_at'] },
    { key: 'totals', label: 'Results', columns: 4, fields: ['total', 'done', 'active_count', 'inactive_count', 'not_found_count', 'failed_count', 'skipped_count', 'changed_count'] },
  ],
  listColumns: ['number', 'title', 'kind', 'status', 'service_date', 'total', 'done', 'active_count', 'inactive_count', 'failed_count', 'changed_count', 'requested_by', 'started_at'],
});
