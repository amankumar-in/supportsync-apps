// Records from other organizations: a health summary, results or a hospital notice, as received. A person confirms whose it
// is and decides, item by item, what goes into the chart. The entries are kept in `outside_item` (health-exchange/tables.ts).
// Precedent: Epic Care Everywhere and its Outside Records queue: match the person, compare with the chart, add or leave out.
import { isSystemWrite } from './clinical.js';
import { area, date, datetime, json, num, pick, ref, text, user } from './helpers.js';
import { defineObject, definePicklist as list } from '../platform/registry.js';
import { badRequest } from '../lib/errors.js';

const c = (value: string, label: string, color?: string, closed?: boolean) => ({ value, label, color, closed });
list('outside_record_status', 'Outside record status', [c('unmatched', 'Confirm member', 'gold'), c('review', 'To review', 'blue'), c('done', 'Reviewed', 'green', true), c('discarded', 'Discarded', 'default', true)], true);
list('outside_record_format', 'Format', [c('ccda', 'C-CDA document'), c('ccr', 'CCR document'), c('fhir', 'FHIR record'), c('hl7', 'HL7 message')], true);
list('outside_record_via', 'Received by', [c('upload', 'Uploaded by staff'), c('connection', 'Connected system')], true);
const ro = { readOnly: true };

defineObject({
  key: 'outside_record', label: 'Outside record', plural: 'Outside records', group: 'clinical', icon: 'import', phi: true, hidden: true, noClone: true, numberPrefix: 'OR', stageField: 'status', dateField: 'received_at', route: '/clinical/outside-records',
  description: 'Records received from other organizations', nameTemplate: '{number}',
  fields: [
    ref('member_id', 'Member', 'member', ro), pick('status', 'Status', 'outside_record_status', { ...ro, default: 'unmatched' }), text('title', 'Record', { ...ro, searchable: true, maxLength: 250 }), text('sender', 'From', { ...ro, searchable: true, maxLength: 250 }), text('author', 'Author', { ...ro, maxLength: 200 }),
    pick('format', 'Format', 'outside_record_format', ro), date('document_date', 'Record date', ro), datetime('received_at', 'Received', ro), pick('via', 'Received by', 'outside_record_via', ro), user('received_by', 'Uploaded by', ro), text('connection', 'Connection', { ...ro, maxLength: 160 }),
    text('person_name', 'Name on the record', { ...ro, searchable: true, maxLength: 200 }), date('person_dob', 'Date of birth on the record', ro), json('person', 'Person on the record', { ...ro, sealed: 'whole' }), text('outside_id', 'Sender’s record ID', { ...ro, maxLength: 300 }),
    text('sha256', 'SHA-256 hash', { ...ro, maxLength: 64 }), text('file_name', 'File name', { ...ro, maxLength: 200 }), text('mime', 'File type', { ...ro, maxLength: 80 }), json('warnings', 'Reading notes', ro), ref('document_id', 'File', 'document', ro),
    num('items', 'Entries', ro), num('to_review', 'Entries to review', ro), user('owner_user_id', 'Reviewer', ro), user('matched_by', 'Member confirmed by', ro), datetime('matched_at', 'Member confirmed', ro), text('matched_how', 'Match', { ...ro, maxLength: 300 }),
    user('reviewed_by', 'Reviewed by', ro), datetime('reviewed_at', 'Reviewed', ro), area('discard_reason', 'Reason discarded', ro),
  ],
  sections: [{ key: 'main', label: 'Record', columns: 2, fields: ['number', 'member_id', 'title', 'sender', 'document_date', 'format', 'received_at', 'status', 'owner_user_id'] }],
  listColumns: ['title', 'sender', 'person_name', 'document_date', 'received_at', 'to_review', 'owner_user_id', 'status'], defaultSort: { field: 'received_at', dir: 'desc' },
  hooks: {
    beforeSave: (_ctx, next) => { if (!isSystemWrite(next)) throw badRequest('An outside record is kept as it was received. Open it and choose what goes into the chart.'); },
    beforeDelete: () => { throw badRequest('An outside record cannot be deleted. Discard it instead.'); },
  },
});
