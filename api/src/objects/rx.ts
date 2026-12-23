// Prescribing: the prescription, the pharmacies the agency knows, a member's preferred pharmacies, favorites and order sets,
// requests that pharmacies send back, and who may prescribe controlled substances. Precedents: the compose, review and
// transmit steps of DoseSpot and of Epic's prescription writing. The outside prescribing network is not connected.
import { bool, date, datetime, json, num, phone, pick, ref, text, area, user } from './helpers.js';
import { isSystemWrite } from './clinical.js';
import { defineObject, definePicklist as list } from '../platform/registry.js';
import { badRequest } from '../lib/errors.js';
import type { ObjectHooks } from '../platform/types.js';

const c = (value: string, label: string, color?: string, closed?: boolean) => ({ value, label, color, closed });

list('rx_status', 'Prescription status', [c('draft', 'Draft', 'default'), c('pending', 'Pending approval', 'gold'), c('signed', 'Approved, not sent', 'blue'), c('sent', 'Sent', 'blue'), c('verified', 'Verified', 'green', true), c('error', 'Error', 'red'), c('printed', 'Printed', 'green', true), c('faxed', 'Faxed', 'green', true), c('on_chart', 'Added without sending', 'default', true), c('cancelled', 'Canceled', 'default', true)], true);
list('rx_kind', 'Prescription type', [c('medication', 'Medication'), c('supply', 'Supply'), c('compound', 'Compound')], true);
list('rx_frequency', 'How often', [c('daily', 'once a day'), c('bid', 'twice a day'), c('tid', 'three times a day'), c('qid', 'four times a day'), c('q4h', 'every 4 hours'), c('q6h', 'every 6 hours'), c('q8h', 'every 8 hours'), c('q12h', 'every 12 hours'), c('bedtime', 'at bedtime'), c('every_other_day', 'every other day'), c('weekly', 'once a week'), c('monthly', 'once a month'), c('as_directed', 'as directed')], true);
list('rx_route_chosen', 'Sent by', [c('electronic', 'Electronic'), c('print', 'Printed'), c('fax', 'Fax'), c('chart', 'Not sent')], true);
list('rx_request_kind', 'Request type', [c('renewal', 'Renewal'), c('change', 'Change')], true);
list('rx_request_status', 'Request status', [c('pending', 'Pending', 'gold'), c('approved', 'Approved', 'green', true), c('denied', 'Denied', 'red', true), c('replaced', 'Replaced', 'default', true)], true);
list('rx_received_how', 'Received by', [c('phone', 'Phone'), c('fax', 'Fax'), c('mail', 'Mail'), c('network', 'Prescribing network')], true);
list('rx_setup_status', 'Controlled substance access', [c('pending', 'Pending approval', 'gold'), c('active', 'Active', 'green'), c('revoked', 'Revoked', 'default', true)], true);

const ro = { readOnly: true };
/** Prescriptions and requests change only through their own steps, so that what the record says happened did happen. */
const stepsOnly = (what: string): ObjectHooks => ({
  beforeSave: (_ctx, next) => { if (!isSystemWrite(next)) throw badRequest(`${what} cannot be changed here. Open it and choose a step.`); },
  beforeDelete: () => { throw badRequest(`${what} cannot be deleted. Cancel it, so that the record keeps what happened.`); },
});
const clinical = { group: 'clinical', phi: true, hidden: true, noClone: true } as const;

defineObject({
  ...clinical, key: 'prescription', label: 'Prescription', plural: 'Prescriptions', icon: 'medicine-box', numberPrefix: 'RX', stageField: 'status', dateField: 'written_on', restrictedField: 'sensitive', route: '/prescriptions', nameTemplate: '{number}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), ref('episode_id', 'Episode', 'episode'), ref('medication_id', 'Medication on the list', 'medication', ro), ref('med_order_id', 'Medication order', 'med_order', ro),
    pick('status', 'Status', 'rx_status', { ...ro, default: 'draft' }), pick('kind', 'Type', 'rx_kind', { required: true, default: 'medication' }), text('name', 'Medication', { required: true, searchable: true, maxLength: 200 }), text('strength', 'Strength', { maxLength: 80 }), area('ingredients', 'Ingredients', { maxLength: 2000 }),
    text('sig_text', 'Directions as typed', { maxLength: 1000 }), num('dose_amount', 'Dose', { min: 0 }), pick('dose_unit', 'Dose unit', 'med_unit'), pick('route', 'Route', 'med_route'), pick('frequency', 'How often', 'rx_frequency'), num('duration_days', 'Duration in days', { min: 1 }), bool('as_needed', 'As needed'), text('prn_reason', 'As needed for', { maxLength: 200 }), json('steps_schedule', 'Taper or titration steps'),
    num('dose_per_kg', 'Dose per kilogram', { min: 0 }), num('weight_lb', 'Weight used (lb)', ro), date('weight_on', 'Weight taken on', ro), text('directions', 'Directions', ro),
    num('quantity', 'Quantity', { required: true, min: 0 }), pick('quantity_unit', 'Quantity unit', 'med_unit', { required: true }), num('days_supply', 'Days’ supply', { required: true, min: 1, max: 365 }), num('refills', 'Refills', { required: true, min: 0, max: 12 }), bool('daw', 'Dispense as written'), date('earliest_fill_on', 'Earliest fill date'), area('pharmacy_note', 'Note to the pharmacist', { maxLength: 500 }), text('indication', 'Reason for the medication', { maxLength: 300 }),
    pick('controlled_schedule', 'Controlled substance', 'med_schedule_class'), ref('pharmacy_id', 'Pharmacy', 'rx_pharmacy'), ref('site_id', 'Prescribing location', 'site'),
    user('prescriber_id', 'Prescriber', { required: true }), user('prepared_by', 'Prepared by', ro), date('written_on', 'Date written', ro), text('series_id', 'Series', ro), num('series_no', 'Number in the series', ro),
    user('approved_by', 'Approved by', ro), datetime('approved_at', 'Approved', ro), text('prescriber_name', 'Signed by', ro), datetime('second_factor_at', 'Second factor checked', ro), text('dea_number', 'DEA number used', ro), text('license_number', 'License number used', ro),
    pick('route_chosen', 'Sent by', 'rx_route_chosen', ro), datetime('sent_at', 'Sent on', ro), text('sent_to', 'Sent to', ro), text('transmission_error', 'Transmission error', ro), text('network_ref', 'Network reference', ro),
    json('warnings', 'Warnings', ro), text('override_reason', 'Reason for continuing', ro), text('return_reason', 'Returned because', ro), text('cancel_reason', 'Cancellation reason', ro), datetime('cancelled_at', 'Canceled', ro),
    user('pdmp_checked_by', 'Monitoring database checked by', ro), datetime('pdmp_checked_at', 'Monitoring database checked', ro), text('pdmp_note', 'Monitoring database note', ro),
    ref('replaces_id', 'Replaces', 'prescription', ro), ref('request_id', 'Pharmacy request', 'rx_request', ro), bool('sensitive', 'Restricted'),
  ],
  sections: [
    { key: 'main', label: 'Prescription', columns: 2, fields: ['member_id', 'kind', 'name', 'strength', 'ingredients', 'directions', 'indication', 'quantity', 'quantity_unit', 'days_supply', 'refills', 'daw', 'earliest_fill_on', 'pharmacy_note', 'controlled_schedule', 'pharmacy_id'] },
    { key: 'who', label: 'Prescriber', columns: 2, fields: ['prescriber_id', 'prepared_by', 'site_id', 'written_on', 'approved_by', 'approved_at', 'dea_number', 'license_number'] },
    { key: 'sent', label: 'Sending', columns: 2, fields: ['route_chosen', 'sent_at', 'sent_to', 'transmission_error', 'override_reason', 'cancel_reason', 'cancelled_at', 'sensitive'] },
  ],
  listColumns: ['number', 'member_id', 'name', 'status', 'prescriber_id', 'written_on'], defaultSort: { field: 'written_on', dir: 'desc' }, hooks: stepsOnly('A prescription'),
});

defineObject({
  key: 'rx_pharmacy', label: 'Pharmacy', plural: 'Pharmacies', group: 'clinical', icon: 'shop', hidden: true, writePermission: 'rx.prepare', nameField: 'name', description: 'Pharmacies prescriptions go to', route: '/prescriptions/pharmacies',
  fields: [
    text('name', 'Name', { required: true, searchable: true, maxLength: 160 }), phone('phone', 'Phone', { searchable: true }), phone('fax', 'Fax'), text('street', 'Street', { maxLength: 160 }), text('city', 'City', { searchable: true, maxLength: 80 }), pick('state', 'State', 'us_state'), text('zip', 'ZIP code', { searchable: true, format: 'zip' }),
    bool('open_24_hours', 'Open 24 hours'), bool('mail_order', 'Mail order'), bool('specialty', 'Specialty'), text('npi', 'NPI', { format: 'npi' }), text('ncpdp_id', 'NCPDP ID', { searchable: true, maxLength: 20 }), bool('active', 'Active', { default: true }),
  ],
  sections: [{ key: 'main', label: 'Pharmacy', columns: 2, fields: ['name', 'phone', 'fax', 'street', 'city', 'state', 'zip', 'open_24_hours', 'mail_order', 'specialty', 'npi', 'ncpdp_id', 'active'] }],
  listColumns: ['name', 'city', 'zip', 'phone', 'open_24_hours', 'mail_order', 'specialty'], defaultSort: { field: 'name', dir: 'asc' },
});

defineObject({
  ...clinical, key: 'rx_member_pharmacy', label: 'Preferred pharmacy', plural: 'Preferred pharmacies', icon: 'shop', nameTemplate: '{pharmacy_id}',
  fields: [ref('member_id', 'Member', 'member', { required: true }), ref('pharmacy_id', 'Pharmacy', 'rx_pharmacy', { required: true }), bool('is_primary', 'First choice')],
  sections: [{ key: 'main', label: 'Preferred pharmacy', columns: 2, fields: ['member_id', 'pharmacy_id', 'is_primary'] }],
  listColumns: ['pharmacy_id', 'is_primary'], defaultSort: { field: 'is_primary', dir: 'desc' }, hooks: { beforeSave: (_ctx, next) => { if (!isSystemWrite(next)) throw badRequest('Set preferred pharmacies on the member’s Medications tab.'); } },
});

defineObject({
  key: 'rx_favorite', label: 'Prescription favorite', plural: 'Prescription favorites', group: 'clinical', icon: 'star', hidden: true, nameField: 'name', description: 'A saved prescription: your own, or one of an agency order set',
  ownAccessRule: true, rowFilter: (ctx, p) => `(t.shared is true or t.owner_id = ${p(ctx.user.id)})`,
  fields: [
    text('name', 'Name', { required: true, searchable: true, maxLength: 160 }), bool('shared', 'Shared with the agency'), text('set_name', 'Order set', { searchable: true, maxLength: 120 }), text('drug', 'Medication', { required: true, searchable: true, maxLength: 200 }), text('strength', 'Strength', { searchable: true, maxLength: 80 }), json('body', 'Prescription'),
  ],
  sections: [{ key: 'main', label: 'Favorite', columns: 2, fields: ['name', 'shared', 'set_name', 'drug', 'strength'] }],
  listColumns: ['name', 'drug', 'strength', 'set_name', 'shared'], defaultSort: { field: 'name', dir: 'asc' }, hooks: { beforeSave: (_ctx, next) => { if (!isSystemWrite(next)) throw badRequest('Save a favorite from a prescription.'); } },
});

defineObject({
  ...clinical, key: 'rx_request', label: 'Pharmacy request', plural: 'Pharmacy requests', icon: 'swap', numberPrefix: 'RXQ', stageField: 'status', dateField: 'received_on', restrictedField: 'sensitive', nameTemplate: '{number}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), pick('kind', 'Request type', 'rx_request_kind', { required: true }), pick('status', 'Status', 'rx_request_status', { ...ro, default: 'pending' }), ref('medication_id', 'Medication on the list', 'medication'), ref('prescription_id', 'Prescription', 'prescription'), ref('pharmacy_id', 'Pharmacy', 'rx_pharmacy'),
    user('prescriber_id', 'Prescriber', { required: true }), date('received_on', 'Received', { required: true }), pick('received_how', 'Received by', 'rx_received_how', { required: true }), area('message', 'What the pharmacy asks', { required: true, maxLength: 1000 }),
    user('decided_by', 'Answered by', ro), datetime('decided_at', 'Answered', ro), text('deny_reason', 'Denial reason', ro), ref('result_id', 'Resulting prescription', 'prescription', ro), bool('replacing', 'Replacing it', ro), bool('sensitive', 'Restricted'),
  ],
  sections: [{ key: 'main', label: 'Request', columns: 2, fields: ['member_id', 'kind', 'status', 'medication_id', 'prescription_id', 'pharmacy_id', 'prescriber_id', 'received_on', 'received_how', 'message', 'decided_by', 'decided_at', 'deny_reason', 'result_id'] }],
  listColumns: ['number', 'member_id', 'kind', 'status', 'received_on'], defaultSort: { field: 'received_on', dir: 'asc' }, hooks: stepsOnly('A pharmacy request'),
});

defineObject({
  key: 'rx_prescriber', label: 'Controlled substance prescriber', plural: 'Controlled substance prescribers', group: 'clinical', icon: 'safety', hidden: true, noClone: true, writePermission: 'rx.manage', dateField: 'proofed_on', nameTemplate: '{user_id}',
  description: 'Identity proofing and the permission to prescribe controlled substances',
  fields: [
    user('user_id', 'Prescriber', { required: true }), pick('status', 'Status', 'rx_setup_status', { ...ro, default: 'pending' }), date('proofed_on', 'Identity proofed on', { required: true }), text('proofed_by', 'Identity proofed by', { required: true, maxLength: 200 }), text('proofing_reference', 'Proofing reference', { maxLength: 200 }),
    user('requested_by', 'Set up by', ro), datetime('requested_at', 'Set up', ro), user('granted_by', 'Granted by', ro), datetime('granted_at', 'Granted', ro), user('revoked_by', 'Revoked by', ro), datetime('revoked_at', 'Revoked', ro), text('revoke_reason', 'Revocation reason', ro),
  ],
  sections: [{ key: 'main', label: 'Prescriber', columns: 2, fields: ['user_id', 'status', 'proofed_on', 'proofed_by', 'proofing_reference', 'requested_by', 'granted_by', 'granted_at', 'revoked_by', 'revoked_at', 'revoke_reason'] }],
  listColumns: ['user_id', 'status', 'proofed_on', 'proofed_by', 'granted_by'], defaultSort: { field: 'proofed_on', dir: 'desc' }, hooks: stepsOnly('Controlled substance access'),
});
