// Medications a program gives, and orders. A medication order puts doses on the medication record; each dose given or not given is
// one line that is never edited, only corrected. Stored medications keep a running count. Lab, imaging, equipment and service
// orders are tracked to a reviewed result.
// Precedents: PointClickCare eMAR (medication pass, chart codes, as-needed follow-up), Epic MAR (one line per order, a column per
// day) and athenaOne (orders tracked to a signed result). Record contents follow California Title 22 § 80075 and the
// foster family agency standards § 88487.
import { isSystemWrite } from './clinical.js';
import { area, bool, date, datetime, json, multi, num, pick, ref, text, user } from './helpers.js';
import { defineObject, definePicklist as list } from '../platform/registry.js';
import { dayIn, zoneOf } from '../lib/agency-date.js';
import { now } from '../lib/clock.js';
import { badRequest, fieldError } from '../lib/errors.js';
import type { ObjectHooks } from '../platform/types.js';

const c = (value: string, label: string, color?: string, closed?: boolean) => ({ value, label, color, closed });

// ----- Lists -----
list('med_order_status', 'Medication order status', [c('unsigned', 'Waiting for signature', 'gold'), c('unchecked', 'Waiting for second check', 'gold'), c('active', 'Active', 'green'), c('held', 'On hold', 'orange'), c('completed', 'Completed', 'default', true), c('stopped', 'Stopped', 'default', true), c('replaced', 'Replaced', 'default', true), c('cancelled', 'Canceled', 'default', true)], true);
list('med_schedule', 'Schedule', [c('scheduled', 'Scheduled'), c('prn', 'As needed'), c('once', 'One time')], true);
list('med_repeat', 'Repeats', [c('daily', 'Every day'), c('weekdays', 'On chosen days of the week'), c('interval', 'Every number of days'), c('monthly', 'On a day of the month')], true);
list('med_method', 'How it is given', [c('assisted', 'Member takes it, staff assist'), c('staff', 'Staff give it'), c('family', 'Caregiver gives it at home')], true);
list('med_origin', 'Order received', [c('staff', 'From a prescriber on staff'), c('written', 'Written order from an outside prescriber'), c('phone', 'By phone from an outside prescriber'), c('label', 'Pharmacy label')], true);
list('med_ability', 'Member can request it', [c('can', 'Can tell when it is needed and ask for it'), c('symptoms', 'Can describe symptoms only'), c('neither', 'Cannot tell or describe symptoms')], true);
list('med_class', 'Medication class', [c('psychotropic', 'Psychotropic', 'purple'), c('insulin', 'Insulin'), c('anticoagulant', 'Blood thinner'), c('antibiotic', 'Antibiotic'), c('injectable_long', 'Long-acting injectable'), c('other', 'Other')]);
list('med_schedule_class', 'Controlled substance schedule', [c('2', 'Schedule II', 'orange'), c('3', 'Schedule III', 'orange'), c('4', 'Schedule IV', 'orange'), c('5', 'Schedule V', 'orange')], true);
list('med_authorization', 'Authorization for a minor', [c('court_order', 'Court order'), c('guardian', 'Parent or guardian, in writing'), c('not_required', 'Court order not required, verified by the placing agency'), c('emergency', 'Emergency, court authorization requested')], true);
list('med_vital', 'Reading before the dose', [c('blood_pressure', 'Blood pressure'), c('pulse', 'Pulse'), c('glucose', 'Glucose'), c('temperature_f', 'Temperature'), c('weight_lb', 'Weight'), c('oxygen_saturation', 'Oxygen saturation'), c('pain', 'Pain')], true);
list('med_unit', 'Dose unit', ['tablet', 'capsule', 'mL', 'mg', 'mcg', 'unit', 'puff', 'drop', 'patch', 'application', 'packet', 'suppository', 'spray']);
list('med_site', 'Body site', ['Left arm', 'Right arm', 'Left thigh', 'Right thigh', 'Left abdomen', 'Right abdomen', 'Left buttock', 'Right buttock', 'Chest', 'Back', 'Other']);
list('dose_outcome', 'Dose', [c('given', 'Given by staff', 'green'), c('assisted', 'Taken by member, staff assisted', 'green'), c('caregiver', 'Given by caregiver', 'green'), c('away_taken', 'Taken while away', 'green'), c('refused', 'Refused', 'orange'), c('held', 'Held', 'gold'), c('away', 'Member away', 'default'), c('unavailable', 'Medication not available', 'red'), c('missed', 'Missed', 'red'), c('other', 'Not given, other reason', 'default')], true);
list('dose_effect', 'Effect', [c('effective', 'Effective', 'green'), c('partly', 'Partly effective', 'gold'), c('not_effective', 'Not effective', 'red')], true);
list('med_supply_status', 'Stored medication status', [c('stored', 'Stored', 'green'), c('empty', 'Used up', 'default', true), c('returned', 'Returned', 'default', true), c('destroyed', 'Destroyed', 'default', true), c('released', 'Left with the member', 'default', true)], true);
list('med_movement_type', 'Entry', [c('received', 'Received'), c('dose', 'Dose'), c('returned_dose', 'Dose entry corrected'), c('wasted', 'Wasted'), c('returned', 'Returned to pharmacy'), c('destroyed', 'Destroyed'), c('released', 'Sent with the member'), c('brought_back', 'Brought back by the member'), c('count', 'Count correction')], true);
list('witness_status', 'Witness', [c('waiting', 'Waiting for witness', 'gold'), c('confirmed', 'Confirmed', 'green'), c('refused', 'Not confirmed', 'red')], true);
list('med_count_status', 'Count status', [c('waiting', 'Waiting for second person', 'gold'), c('matched', 'Matched', 'green', true), c('difference', 'Difference found', 'red'), c('resolved', 'Difference resolved', 'default', true), c('rejected', 'Not confirmed', 'default', true)], true);

list('order_type', 'Order type', [c('lab', 'Lab'), c('imaging', 'Imaging'), c('equipment', 'Medical equipment or supplies'), c('point_of_care', 'Point-of-care test'), c('service', 'Service or procedure')], true);
list('order_status', 'Order status', [c('unsigned', 'Waiting for signature', 'gold'), c('ordered', 'Ordered', 'blue'), c('collected', 'Collected', 'geekblue'), c('in_process', 'In process', 'geekblue'), c('partial', 'Partial result', 'purple'), c('final', 'Final result', 'green'), c('corrected', 'Corrected result', 'orange'), c('completed', 'Completed', 'default', true), c('cancelled', 'Canceled', 'default', true)], true);
list('order_priority', 'Priority', [c('routine', 'Routine'), c('urgent', 'Urgent', 'orange'), c('stat', 'STAT', 'red')], true);
list('order_repeat', 'Repeats', [c('week', 'Weeks'), c('month', 'Months')], true);
list('result_status', 'Result status', [c('preliminary', 'Preliminary', 'gold'), c('final', 'Final', 'green'), c('corrected', 'Corrected', 'orange')], true);
list('result_review', 'Review', [c('needed', 'Needs review', 'gold'), c('reviewed', 'Reviewed', 'green')], true);
list('monitoring_kind', 'What is due', [c('lab', 'Lab test'), c('vital', 'Vital signs or weight'), c('assessment', 'Assessment or movement check'), c('visit', 'Visit with the prescriber')], true);

/** Orders, doses, counts and movements change only through their own steps, so what the record says happened did happen. */
const stepsOnly = (what: string, free: string[] = []): ObjectHooks => ({
  beforeSave: (_ctx, next, existing) => {
    if (isSystemWrite(next)) return;
    const touched = Object.keys(next).filter((k) => !free.includes(k) && !['updated_at', 'updated_by'].includes(k));
    if (!existing || touched.length) throw badRequest(`${what} cannot be changed here. Open it and choose a step.`);
  },
  beforeDelete: () => { throw badRequest(`${what} can’t be deleted. Correct or cancel it to keep the history.`); },
});
const ro = { readOnly: true };
const clinical = { group: 'clinical', phi: true, hidden: true, noClone: true } as const;

defineObject({
  ...clinical, key: 'med_order', label: 'Medication order', plural: 'Medication orders', icon: 'medicine-box', numberPrefix: 'MO', stageField: 'status', dateField: 'start_at', restrictedField: 'sensitive', route: '/medications?tab=orders',
  nameTemplate: '{number}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), ref('program_id', 'Program', 'program', { required: true }), ref('episode_id', 'Episode', 'episode'), ref('medication_id', 'Medication on the list', 'medication'),
    pick('status', 'Status', 'med_order_status', { ...ro, default: 'unchecked' }), text('name', 'Medication', { required: true, searchable: true, maxLength: 200 }), text('strength', 'Strength', { maxLength: 60 }), pick('route', 'Route', 'med_route', { required: true }),
    num('dose_amount', 'Dose', { required: true, min: 0 }), pick('dose_unit', 'Dose unit', 'med_unit', { required: true }), num('units_per_dose', 'Taken from the container for one dose', { min: 0 }), pick('stock_unit', 'Counted in', 'med_unit'), text('directions', 'Directions', ro), area('instructions', 'Special instructions', { maxLength: 1000 }), text('indication', 'Reason for the medication', { required: true, maxLength: 300 }),
    pick('schedule', 'Schedule', 'med_schedule', { required: true, default: 'scheduled' }), json('times', 'Times'), pick('repeat', 'Repeats', 'med_repeat', { default: 'daily' }), json('weekdays', 'Days of the week'), num('every_days', 'Every number of days', { min: 1 }), num('month_day', 'Day of the month', { min: 1, max: 31 }),
    datetime('start_at', 'Start', { required: true }), datetime('end_at', 'End'), json('holds', 'Holds', ro),
    area('prn_symptoms', 'Indicated symptoms'), num('prn_min_hours', 'Hours between doses', { min: 0 }), num('prn_max_doses', 'Maximum doses in 24 hours', { min: 1 }), pick('prn_ability', 'Member can request it', 'med_ability'), area('prn_stop_when', 'When to stop and call the prescriber'),
    pick('method', 'How it is given', 'med_method', { required: true, default: 'assisted' }), pick('med_class', 'Medication class', 'med_class'), pick('controlled_schedule', 'Controlled substance', 'med_schedule_class'), bool('two_person', 'Second person checks each dose', { default: false }), multi('check_before', 'Readings before the dose', 'med_vital'), text('hold_when', 'Hold the dose when', { maxLength: 300 }),
    pick('origin', 'Order received', 'med_origin', { required: true, default: 'written' }), user('prescriber_id', 'Prescriber on staff'), text('prescriber_name', 'Prescriber', { maxLength: 160 }), text('prescriber_phone', 'Prescriber phone', { maxLength: 40 }), date('ordered_on', 'Order date', { required: true }), bool('read_back', 'Read back to the prescriber', { default: false }), date('signed_copy_due', 'Signed order due'), date('signed_copy_on', 'Signed order received', ro), ref('document_id', 'Order on file', 'document'),
    pick('authorization', 'Authorization for a minor', 'med_authorization'), date('authorization_on', 'Authorization date'), date('authorization_expires', 'Authorization expiration'), ref('authorization_document_id', 'Authorization on file', 'document'),
    json('warnings', 'Warnings', ro), text('override_reason', 'Reason for continuing', { maxLength: 500 }), json('acknowledged', 'Warnings continued past', ro),
    user('entered_by', 'Entered by', ro), user('signed_by', 'Signed by', ro), datetime('signed_at', 'Signed', ro), user('checked_by', 'Checked by', ro), datetime('checked_at', 'Checked', ro), datetime('stopped_at', 'Stopped', ro), text('stop_reason', 'Stop reason', ro), ref('replaces_id', 'Replaces', 'med_order', ro), ref('replaced_by_id', 'Replaced by', 'med_order', ro),
    bool('sensitive', 'Restricted', { default: false }), area('notes', 'Notes'), json('steps', 'Steps', ro),
  ],
  sections: [
    { key: 'main', label: 'Order', columns: 2, fields: ['member_id', 'program_id', 'name', 'strength', 'route', 'dose_amount', 'dose_unit', 'units_per_dose', 'stock_unit', 'directions', 'indication', 'instructions', 'method', 'med_class', 'controlled_schedule', 'two_person', 'check_before', 'hold_when'] },
    { key: 'prn', label: 'As needed', columns: 2, fields: ['prn_symptoms', 'prn_min_hours', 'prn_max_doses', 'prn_ability', 'prn_stop_when'] },
    { key: 'source', label: 'Prescriber', columns: 2, fields: ['origin', 'prescriber_id', 'prescriber_name', 'prescriber_phone', 'ordered_on', 'read_back', 'signed_copy_due', 'signed_copy_on', 'document_id'] },
    { key: 'authorization', label: 'Authorization for a minor', columns: 2, fields: ['authorization', 'authorization_on', 'authorization_expires', 'authorization_document_id'] },
    { key: 'more', label: 'Entry and checks', columns: 2, fields: ['entered_by', 'signed_by', 'signed_at', 'checked_by', 'checked_at', 'override_reason', 'stopped_at', 'stop_reason', 'replaces_id', 'replaced_by_id', 'sensitive', 'notes'] },
  ],
  listColumns: ['name', 'member_id', 'directions', 'status', 'prescriber_name', 'start_at', 'program_id', 'number'],
  defaultSort: { field: 'start_at', dir: 'desc' }, hooks: stepsOnly('A medication order', ['notes']),
});

defineObject({
  ...clinical, key: 'med_dose', label: 'Dose', plural: 'Doses', icon: 'check-circle', dateField: 'at', restrictedField: 'sensitive',
  nameTemplate: '{medication}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), ref('order_id', 'Medication order', 'med_order', { required: true }), ref('program_id', 'Program', 'program'), text('medication', 'Medication', ro), text('dose', 'Dose', ro), datetime('due_at', 'Due', ro), datetime('at', 'Time', { required: true, dates: 'not_future' }), pick('outcome', 'Outcome', 'dose_outcome', { required: true }),
    user('given_by', 'Recorded by', ro), text('given_by_name', 'Given by', ro), num('amount', 'Amount'), pick('unit', 'Unit', 'med_unit'), pick('site', 'Body site', 'med_site'), area('reason', 'Reason'), text('notified', 'Person notified', { maxLength: 200 }), area('observed', 'Observations'),
    text('symptoms', 'Symptoms', { maxLength: 500 }), datetime('prescriber_called_at', 'Prescriber contacted', { dates: 'not_future' }), area('prescriber_directions', 'Prescriber directions'), datetime('follow_up_at', 'Check the effect at', ro), pick('effect', 'Effect', 'dose_effect'), area('effect_note', 'Response'), datetime('effect_at', 'Effect recorded', ro), user('effect_by', 'Effect recorded by', ro),
    ref('vital_sign_id', 'Readings', 'vital_sign', ro), ref('supply_id', 'Container', 'med_supply', ro), num('units', 'Units taken', ro), bool('late_entry', 'Late entry', ro), bool('paper', 'From a paper log', ro), json('warnings', 'Warnings at this dose', ro), text('override_reason', 'Reason for continuing despite a warning', { ...ro, maxLength: 500 }),
    user('witness_id', 'Second person', ro), pick('witness_status', 'Witness', 'witness_status', ro), datetime('witnessed_at', 'Confirmed', ro), bool('corrected', 'Entered in error', ro), text('correct_reason', 'Correction reason', ro), user('corrected_by', 'Corrected by', ro), datetime('corrected_at', 'Corrected', ro), bool('sensitive', 'Restricted', ro),
  ],
  sections: [{ key: 'main', label: 'Dose', columns: 2, fields: ['member_id', 'order_id', 'medication', 'dose', 'due_at', 'at', 'outcome', 'given_by_name', 'given_by', 'amount', 'unit', 'site', 'reason', 'notified', 'observed', 'symptoms', 'prescriber_called_at', 'prescriber_directions', 'effect', 'effect_note', 'effect_at', 'effect_by', 'vital_sign_id', 'supply_id', 'units', 'late_entry', 'paper', 'override_reason', 'witness_id', 'witness_status', 'witnessed_at', 'corrected', 'correct_reason', 'corrected_by', 'corrected_at'] }],
  listColumns: ['medication', 'dose', 'due_at', 'at', 'outcome', 'given_by_name'], defaultSort: { field: 'at', dir: 'desc' }, hooks: stepsOnly('A dose'),
});

defineObject({
  ...clinical, key: 'med_supply', label: 'Stored medication', plural: 'Stored medications', icon: 'inbox', numberPrefix: 'MS', stageField: 'status', dateField: 'received_on', restrictedField: 'sensitive', route: '/medications?tab=stored',
  nameTemplate: '{number}',
  fields: [
    ref('member_id', 'Member', 'member'), ref('order_id', 'Medication order', 'med_order'), ref('program_id', 'Program', 'program', { required: true }), ref('site_id', 'Site', 'site'), pick('status', 'Status', 'med_supply_status', { ...ro, default: 'stored' }), text('name', 'Medication', { required: true, searchable: true, maxLength: 200 }), text('strength', 'Strength', { maxLength: 60 }), pick('unit', 'Unit', 'med_unit', { required: true }), pick('controlled_schedule', 'Controlled substance', 'med_schedule_class'),
    text('rx_number', 'Prescription number', { searchable: true, maxLength: 60 }), text('pharmacy', 'Pharmacy', { maxLength: 160 }), text('prescriber_name', 'Prescriber', { maxLength: 160 }), date('filled_on', 'Date filled'), date('expires_on', 'Expiration date'), num('refills', 'Refills', { min: 0 }), text('lot_number', 'Lot number', { maxLength: 60 }), text('storage', 'Storage place', { maxLength: 120 }), text('custody', 'Control and custody instructions', { maxLength: 300 }),
    num('received_quantity', 'Quantity received', ro), date('received_on', 'Received', ro), user('received_by', 'Received by', ro), num('on_hand', 'On hand', ro), date('last_counted_on', 'Last counted', ro), bool('sensitive', 'Restricted', { default: false }),
  ],
  sections: [{ key: 'main', label: 'Stored medication', columns: 2, fields: ['member_id', 'order_id', 'program_id', 'site_id', 'name', 'strength', 'unit', 'controlled_schedule', 'rx_number', 'pharmacy', 'prescriber_name', 'filled_on', 'expires_on', 'refills', 'lot_number', 'storage', 'custody', 'received_quantity', 'received_on', 'received_by', 'on_hand', 'last_counted_on', 'sensitive'] }],
  listColumns: ['number', 'name', 'member_id', 'on_hand', 'expires_on', 'status'], defaultSort: { field: 'expires_on', dir: 'asc' }, hooks: stepsOnly('A stored medication'),
});

defineObject({
  ...clinical, key: 'med_movement', label: 'Stored medication entry', plural: 'Stored medication entries', icon: 'swap', dateField: 'at', restrictedField: 'sensitive', nameTemplate: '{type}',
  fields: [
    ref('supply_id', 'Stored medication', 'med_supply', { required: true }), ref('member_id', 'Member', 'member'), pick('type', 'Entry', 'med_movement_type', { required: true }), num('quantity', 'Quantity'), num('balance', 'Balance', ro), datetime('at', 'Time', ro), user('by_id', 'Recorded by', ro), user('witness_id', 'Second person', ro), pick('witness_status', 'Witness', 'witness_status', ro), datetime('witnessed_at', 'Confirmed', ro),
    ref('dose_id', 'Dose', 'med_dose', ro), ref('count_id', 'Count', 'med_count', ro), text('reason', 'Reason', { maxLength: 500 }), text('given_to', 'Given to', { maxLength: 160 }), bool('sensitive', 'Restricted', ro),
  ],
  sections: [{ key: 'main', label: 'Entry', columns: 2, fields: ['supply_id', 'type', 'quantity', 'balance', 'at', 'by_id', 'witness_id', 'witness_status', 'witnessed_at', 'reason', 'given_to'] }],
  listColumns: ['at', 'type', 'quantity', 'balance', 'by_id', 'witness_id'], defaultSort: { field: 'at', dir: 'desc' }, hooks: stepsOnly('An entry'),
});

defineObject({
  ...clinical, key: 'med_count', label: 'Medication count', plural: 'Medication counts', icon: 'calculator', numberPrefix: 'MC', stageField: 'status', dateField: 'at', nameTemplate: '{number}', route: '/medications?tab=counts',
  fields: [
    ref('program_id', 'Program', 'program', { required: true }), ref('site_id', 'Site', 'site'), datetime('at', 'Counted', ro), user('counted_by', 'Counted by', ro), user('second_id', 'Second person', ro), datetime('confirmed_at', 'Confirmed', ro), pick('status', 'Status', 'med_count_status', { ...ro, default: 'waiting' }), json('lines', 'Count', ro), num('differences', 'Differences', ro), area('resolution', 'Resolution', ro), user('resolved_by', 'Resolved by', ro), datetime('resolved_at', 'Resolved', ro),
  ],
  sections: [{ key: 'main', label: 'Count', columns: 2, fields: ['program_id', 'site_id', 'at', 'counted_by', 'second_id', 'confirmed_at', 'differences', 'resolution', 'resolved_by', 'resolved_at'] }],
  listColumns: ['number', 'at', 'program_id', 'counted_by', 'second_id', 'status', 'differences'], defaultSort: { field: 'at', dir: 'desc' }, hooks: stepsOnly('A count'),
});

defineObject({
  key: 'med_monitoring', label: 'Medication monitoring rule', plural: 'Medication monitoring rules', group: 'clinical', icon: 'schedule', hidden: true, writePermission: 'meds.manage', nameField: 'name',
  description: 'Checks that come due while a member takes a medication',
  fields: [
    text('name', 'Rule name', { required: true, searchable: true, maxLength: 160 }), text('medications', 'Medication names', { required: true, maxLength: 1000, help: 'Separate names with commas.' }), pick('kind', 'What is due', 'monitoring_kind', { required: true }), text('what', 'Test or check', { required: true, maxLength: 200 }),
    num('first_days', 'First due after start (days)', { min: 0, required: true }), num('repeat_days', 'Repeats every (days)', { min: 1 }), text('source', 'Source', { required: true, maxLength: 300, help: 'The guideline or the prescriber who set this.' }), bool('active', 'Active', { default: true }),
  ],
  sections: [{ key: 'main', label: 'Rule', columns: 2, fields: ['name', 'medications', 'kind', 'what', 'first_days', 'repeat_days', 'source', 'active'] }],
  listColumns: ['name', 'medications', 'what', 'first_days', 'repeat_days', 'active'], defaultSort: { field: 'name', dir: 'asc' },
});

defineObject({
  ...clinical, key: 'clinical_order', label: 'Order', plural: 'Orders', icon: 'file-search', numberPrefix: 'ORD', stageField: 'status', dateField: 'ordered_on', restrictedField: 'sensitive', route: '/orders', nameTemplate: '{number}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), ref('episode_id', 'Episode', 'episode'), pick('type', 'Order type', 'order_type', { required: true, default: 'lab' }), pick('status', 'Status', 'order_status', { ...ro, default: 'ordered' }), pick('priority', 'Priority', 'order_priority', { default: 'routine' }), json('items', 'Tests or items'), text('summary', 'Ordered', { ...ro, searchable: true }),
    json('diagnoses', 'Diagnoses'), text('reason', 'Reason for the order', { maxLength: 500 }), bool('fasting', 'Fasting', { default: false }), area('instructions', 'Instructions', { maxLength: 1000 }), json('answers', 'Order questions'), ref('organization_id', 'Lab or supplier', 'organization'), text('performer_name', 'Lab or supplier name', { maxLength: 160 }),
    user('ordered_by', 'Ordering provider on staff'), text('ordering_name', 'Ordering provider', { maxLength: 160 }), date('ordered_on', 'Order date'), user('responsible_id', 'Responsible staff', { required: true }), date('due_on', 'Result due'), datetime('signed_at', 'Signed', ro), user('signed_by', 'Signed by', ro),
    bool('collect_here', 'Collected at the agency', { default: false }), datetime('collected_at', 'Collected', ro), user('collected_by', 'Collected by', ro), text('specimen', 'Specimen', { maxLength: 160 }), date('sent_on', 'Sent', ro), text('sent_how', 'How it was sent', { maxLength: 160 }), text('tracking', 'Lab or tracking number', { maxLength: 120 }),
    num('repeat_every', 'Repeat every', { min: 1 }), pick('repeat_unit', 'Repeat unit', 'order_repeat'), date('repeat_until', 'Repeat until'), date('next_on', 'Next order date', ro), ref('standing_id', 'Standing order', 'clinical_order', ro), ref('monitoring_id', 'Monitoring rule', 'med_monitoring', ro),
    date('completed_on', 'Completed', ro), text('cancel_reason', 'Cancellation reason', ro), ref('document_id', 'Order on file', 'document'), bool('sensitive', 'Restricted', { default: false }), area('notes', 'Notes'), json('steps', 'Steps', ro),
  ],
  sections: [
    { key: 'main', label: 'Order', columns: 2, fields: ['member_id', 'episode_id', 'type', 'priority', 'summary', 'reason', 'fasting', 'instructions', 'organization_id', 'performer_name', 'ordered_by', 'ordering_name', 'ordered_on', 'responsible_id', 'due_on', 'document_id', 'sensitive', 'notes'] },
    { key: 'collection', label: 'Collection', columns: 2, fields: ['collect_here', 'collected_at', 'collected_by', 'specimen', 'sent_on', 'sent_how', 'tracking'] },
    { key: 'repeat', label: 'Standing order', columns: 2, fields: ['repeat_every', 'repeat_unit', 'repeat_until', 'next_on', 'standing_id'] },
    { key: 'end', label: 'Completion', columns: 2, fields: ['signed_by', 'signed_at', 'completed_on', 'cancel_reason'] },
  ],
  listColumns: ['number', 'member_id', 'summary', 'type', 'status', 'priority', 'ordered_on', 'due_on', 'responsible_id'], defaultSort: { field: 'ordered_on', dir: 'desc' }, hooks: stepsOnly('An order', ['notes', 'responsible_id', 'due_on', 'tracking']),
});

// An electronic connection to a lab needs the agency's signed interface agreement with it first (CLIN-242). The agreement is kept
// here; SupportSync has no connection to any lab yet, so orders go by requisition and results are typed in or uploaded either way.
defineObject({
  key: 'lab_agreement', label: 'Lab interface agreement', plural: 'Lab interface agreements', group: 'clinical', icon: 'api', hidden: true, noClone: true, writePermission: 'meds.manage', numberPrefix: 'LA', dateField: 'signed_on', nameTemplate: '{number}',
  fields: [
    ref('organization_id', 'Lab', 'organization', { required: true }), date('signed_on', 'Date signed', { required: true }), text('signed_by', 'Signed by', { required: true, maxLength: 160 }), ref('document_id', 'Agreement file', 'document', { required: true }), date('ends_on', 'End date'), area('notes', 'Notes', { maxLength: 1000 }),
  ],
  sections: [{ key: 'main', label: 'Agreement', columns: 2, fields: ['organization_id', 'signed_on', 'signed_by', 'document_id', 'ends_on', 'notes'] }],
  listColumns: ['organization_id', 'signed_on', 'signed_by', 'ends_on'], defaultSort: { field: 'signed_on', dir: 'desc' },
  hooks: {
    beforeSave: async (ctx, next, existing) => {
      const value = (k: string) => String((k in next ? next[k] : existing?.[k]) ?? '').slice(0, 10);
      if (value('signed_on') > dayIn(await zoneOf(ctx.query, ctx.agencyId), now())) throw fieldError('signed_on', 'Date signed cannot be in the future.');
      if (value('ends_on') && value('ends_on') < value('signed_on')) throw fieldError('ends_on', 'End date cannot be before the date signed.');
    },
  },
});

defineObject({
  key: 'order_item', label: 'Orderable test or item', plural: 'Order list', items: 'Tests and items', group: 'clinical', icon: 'unordered-list', hidden: true, writePermission: 'meds.manage', nameField: 'name', description: 'Tests and items staff can order',
  fields: [
    text('name', 'Name', { required: true, searchable: true, maxLength: 200 }), pick('type', 'Order type', 'order_type', { required: true, default: 'lab' }), text('code', 'Code', { searchable: true, maxLength: 40, help: 'The code the lab or supplier uses.' }), text('loinc_code', 'LOINC code', { maxLength: 20 }), text('unit', 'Result unit', { maxLength: 40 }), text('reference_range', 'Reference range', { maxLength: 80 }), text('specimen', 'Specimen', { maxLength: 160 }), bool('fasting', 'Fasting', { default: false }),
    area('questions', 'Questions to ask when ordering', { help: 'One question on each line.', maxLength: 2000 }), num('due_days', 'Result expected within (days)', { min: 0 }), bool('active', 'Active', { default: true }),
  ],
  sections: [{ key: 'main', label: 'Item', columns: 2, fields: ['name', 'type', 'code', 'loinc_code', 'unit', 'reference_range', 'specimen', 'fasting', 'questions', 'due_days', 'active'] }],
  listColumns: ['name', 'type', 'code', 'loinc_code', 'due_days', 'active'], defaultSort: { field: 'name', dir: 'asc' },
});

defineObject({
  key: 'order_set', label: 'Order set', plural: 'Order sets', group: 'clinical', icon: 'appstore', hidden: true, writePermission: 'meds.manage', nameField: 'name', description: 'Orders commonly placed together',
  fields: [text('name', 'Name', { required: true, searchable: true, maxLength: 160 }), pick('type', 'Order type', 'order_type', { required: true, default: 'lab' }), json('item_ids', 'Tests or items'), text('reason', 'Reason for the order', { maxLength: 300 }), bool('active', 'Active', { default: true })],
  sections: [{ key: 'main', label: 'Order set', columns: 2, fields: ['name', 'type', 'reason', 'active'] }],
  listColumns: ['name', 'type', 'reason', 'active'], defaultSort: { field: 'name', dir: 'asc' },
});
