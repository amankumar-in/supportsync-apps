// Billing: who bills, contracts and rates, charges that come from signed notes, claims, what the
// payer answered, payments and the follow-up work on rejections and denials.
import { now } from '../lib/clock.js';
import { badRequest } from '../lib/errors.js';
import { defineObject } from '../platform/registry.js';
import { address, addressKeys, area, bool, date, datetime, json, money, num, phone, pick, ref, text, user } from './helpers.js';

defineObject({
  key: 'billing_provider', label: 'Billing provider', plural: 'Billing providers', group: 'billing', icon: 'idcard', hidden: true,
  description: 'The legal entity on claims: name, NPI, tax ID and taxonomy exactly as enrolled with each payer.',
  nameField: 'legal_name',
  fields: [
    text('legal_name', 'Legal name', { required: true }), text('display_name', 'Name shown on claims'), text('npi', 'Billing NPI', { format: 'npi', required: true }),
    text('tax_id', 'Tax ID (EIN)', { format: 'ein', sensitive: true }), text('taxonomy', 'Taxonomy code', { maxLength: 10 }), text('medi_cal_provider_id', 'Medi-Cal provider number'), text('ptan', 'Medicare PTAN'),
    ...address(), phone('phone', 'Phone'), ...address('pay_to'), text('contact_name', 'Billing contact'), text('submitter_id', 'Submitter ID (ISA06)'),
    date('effective_from', 'Effective from'), date('effective_to', 'Effective to'), bool('is_default', 'Use by default'),
  ],
  sections: [
    { key: 'main', label: 'Billing provider', columns: 2, fields: ['legal_name', 'display_name', 'npi', 'tax_id', 'taxonomy', 'medi_cal_provider_id', 'ptan', 'submitter_id', 'contact_name', 'phone', 'is_default', 'effective_from', 'effective_to'] },
    { key: 'address', label: 'Service address', columns: 2, fields: addressKeys() },
    { key: 'payto', label: 'Pay-to address', columns: 2, collapsed: true, fields: addressKeys('pay_to') },
  ],
  listColumns: ['legal_name', 'npi', 'taxonomy', 'is_default', 'effective_from'],
});

defineObject({
  key: 'payer_contract', label: 'Payer contract', plural: 'Payer contracts', group: 'billing', icon: 'file-protect', numberPrefix: 'CON',
  description: 'The agreement with a payer for a program: dates, how minutes become units, filing limits and the rates below it.',
  nameField: 'name',
  fields: [
    text('name', 'Contract name', { required: true, searchable: true }), ref('payer_id', 'Payer', 'payer', { required: true }), ref('program_id', 'Program', 'program'), ref('billing_provider_id', 'Billing provider', 'billing_provider'),
    text('contract_reference', 'Contract number'), date('effective_from', 'Effective from', { required: true }), date('effective_to', 'Effective to'), pick('status', 'Status', 'active_status', { default: 'active' }),
    pick('unit_rule', 'How minutes become units', 'unit_rule', { help: 'CenCal’s public guide counts any part of 15 minutes as one unit; the state table counts one unit per encounter. Use what the signed contract says.' }),
    num('timely_filing_days', 'Timely filing limit (days)'), num('correction_days', 'Days to send a corrected claim'), num('dispute_days', 'Days to dispute'), num('expected_payment_days', 'Days payment usually takes'),
    bool('auth_required', 'Authorization required'), text('default_diagnosis', 'Default diagnosis code', { format: 'icd10' }), pick('claim_form', 'Claim form', 'claim_form', { default: '837p' }),
    bool('terms_confirmed', 'Terms confirmed against the signed contract', { help: 'Until this is ticked, rates and rules are treated as unconfirmed and claims show a warning.' }), text('confirmation_reference', 'Where it was confirmed'),
    area('notes', 'Notes'),
  ],
  sections: [
    { key: 'main', label: 'Contract', columns: 2, fields: ['number', 'name', 'payer_id', 'program_id', 'billing_provider_id', 'contract_reference', 'effective_from', 'effective_to', 'status'] },
    { key: 'rules', label: 'Billing rules', columns: 2, fields: ['unit_rule', 'claim_form', 'auth_required', 'default_diagnosis', 'timely_filing_days', 'correction_days', 'dispute_days', 'expected_payment_days', 'terms_confirmed', 'confirmation_reference', 'notes'] },
  ],
  listColumns: ['name', 'payer_id', 'program_id', 'effective_from', 'effective_to', 'unit_rule', 'terms_confirmed', 'status'],
  related: [{ object: 'rate', field: 'contract_id', label: 'Rates' }],
});

defineObject({
  key: 'rate', label: 'Rate', plural: 'Rates', group: 'billing', icon: 'dollar', hidden: true,
  description: 'What a payer pays for a procedure code and modifier combination under a contract, for a date range.',
  nameTemplate: '{service_code} {modifier_1} {modifier_2}',
  fields: [
    ref('contract_id', 'Contract', 'payer_contract', { required: true }), text('service_code', 'Procedure code', { format: 'hcpcs', required: true, searchable: true }),
    text('modifier_1', 'Modifier 1', { maxLength: 2 }), text('modifier_2', 'Modifier 2', { maxLength: 2 }), text('modifier_3', 'Modifier 3', { maxLength: 2 }), text('modifier_4', 'Modifier 4', { maxLength: 2 }),
    text('description', 'Service'), pick('staff_classification', 'Staff classification', 'staff_classification'), pick('payment_basis', 'Payment basis', 'payment_basis', { default: 'per_unit', required: true }),
    money('amount', 'Rate', { required: true, min: 0 }), money('charge_amount', 'Billed charge', { min: 0, help: 'What goes on the claim. Leave empty to bill the rate.' }), num('max_units_per_day', 'Most units per day'), num('max_units_per_month', 'Most units per month'),
    date('effective_from', 'Effective from', { required: true }), date('effective_to', 'Effective to'), bool('telehealth', 'Telehealth (GQ)'), bool('outreach', 'Outreach attempt (U8)'), text('contract_clause', 'Contract clause'),
  ],
  sections: [{ key: 'main', label: 'Rate', columns: 3, fields: ['contract_id', 'service_code', 'modifier_1', 'modifier_2', 'modifier_3', 'modifier_4', 'description', 'staff_classification', 'payment_basis', 'amount', 'charge_amount', 'max_units_per_day', 'max_units_per_month', 'effective_from', 'effective_to', 'telehealth', 'outreach', 'contract_clause'] }],
  listColumns: ['service_code', 'modifier_1', 'modifier_2', 'description', 'staff_classification', 'payment_basis', 'amount', 'effective_from', 'effective_to'],
});

defineObject({
  key: 'service_line', label: 'Charge', plural: 'Charges', group: 'billing', icon: 'profile', numberPrefix: 'CHG', phi: true, stageField: 'status', dateField: 'service_date', route: '/billing/charges',
  description: 'One billable service. Created from a signed note, checked against coverage, authorization and the contract, then placed on a claim.',
  nameTemplate: '{number} {service_code}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), ref('episode_id', 'Episode', 'episode'), ref('note_id', 'Note', 'note'), ref('payer_id', 'Payer', 'payer'), ref('coverage_id', 'Coverage', 'coverage'),
    ref('contract_id', 'Contract', 'payer_contract'), ref('rate_id', 'Rate', 'rate'), ref('authorization_id', 'Authorization', 'authorization'), ref('program_id', 'Program', 'program'),
    date('service_date', 'Date of service', { required: true }), num('minutes', 'Minutes'), text('service_code', 'Procedure code', { format: 'hcpcs', required: true }),
    text('modifier_1', 'Modifier 1', { maxLength: 2 }), text('modifier_2', 'Modifier 2', { maxLength: 2 }), text('modifier_3', 'Modifier 3', { maxLength: 2 }), text('modifier_4', 'Modifier 4', { maxLength: 2 }),
    num('units', 'Units', { required: true, min: 0 }), text('unit_rule_used', 'Unit rule used', { readOnly: true }), pick('place_of_service', 'Place of service', 'place_of_service'),
    text('diagnosis_1', 'Diagnosis 1', { format: 'icd10' }), text('diagnosis_2', 'Diagnosis 2', { format: 'icd10' }), text('diagnosis_3', 'Diagnosis 3', { format: 'icd10' }), text('diagnosis_4', 'Diagnosis 4', { format: 'icd10' }),
    user('rendering_user_id', 'Rendering staff'), pick('staff_classification', 'Staff classification', 'staff_classification'), text('rendering_npi', 'Rendering NPI', { format: 'npi' }),
    money('charge', 'Charge'), money('expected', 'Expected payment'), money('paid', 'Paid', { readOnly: true, default: 0 }), money('adjusted', 'Adjusted', { readOnly: true, default: 0 }), money('balance', 'Balance', { readOnly: true }),
    pick('status', 'Status', 'line_status', { default: 'ready', required: true }), pick('hold_reason', 'Hold reason', 'hold_reason', { visibleWhen: { field: 'status', in: ['held'] } }), text('hold_detail', 'Hold detail'),
    json('check_results', 'Checks', { readOnly: true }), ref('claim_id', 'Claim', 'claim', { readOnly: true }), date('filing_deadline', 'File by', { readOnly: true }),
  ],
  sections: [
    { key: 'main', label: 'Charge', columns: 3, fields: ['number', 'member_id', 'episode_id', 'note_id', 'program_id', 'status', 'hold_reason', 'hold_detail', 'service_date', 'minutes', 'place_of_service'] },
    { key: 'coding', label: 'Coding', columns: 4, fields: ['service_code', 'modifier_1', 'modifier_2', 'modifier_3', 'modifier_4', 'units', 'unit_rule_used', 'diagnosis_1', 'diagnosis_2', 'diagnosis_3', 'diagnosis_4'] },
    { key: 'who', label: 'Payer and provider', columns: 3, fields: ['payer_id', 'coverage_id', 'contract_id', 'rate_id', 'authorization_id', 'rendering_user_id', 'staff_classification', 'rendering_npi'] },
    { key: 'money', label: 'Amounts', columns: 3, fields: ['charge', 'expected', 'paid', 'adjusted', 'balance', 'claim_id', 'filing_deadline'] },
  ],
  listColumns: ['number', 'service_date', 'member_id', 'service_code', 'modifier_1', 'modifier_2', 'units', 'charge', 'payer_id', 'status', 'hold_reason', 'filing_deadline'],
  defaultSort: { field: 'service_date', dir: 'desc' },
  hooks: {
    beforeSave: (_ctx, next, existing) => {
      if (existing && ['on_claim', 'paid'].includes(String(existing.status)) && !('__system' in next)) {
        const coded = ['service_code', 'modifier_1', 'modifier_2', 'modifier_3', 'modifier_4', 'units', 'service_date', 'charge', 'member_id', 'payer_id'];
        if (coded.some((k) => next[k] !== undefined && JSON.stringify(next[k]) !== JSON.stringify(existing[k]))) throw badRequest('This charge is on a claim. Correct it with a replacement claim instead of editing it.');
      }
    },
  },
});

defineObject({
  key: 'claim', label: 'Claim', plural: 'Claims', group: 'billing', icon: 'file-done', numberPrefix: 'CLM', phi: true, stageField: 'status', dateField: 'submitted_at', route: '/billing/claims',
  description: 'A bill to a payer. Each sent version is kept exactly as it left.',
  nameField: 'number',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), ref('payer_id', 'Payer', 'payer', { required: true }), ref('coverage_id', 'Coverage', 'coverage'), ref('billing_provider_id', 'Billing provider', 'billing_provider'), ref('contract_id', 'Contract', 'payer_contract'),
    pick('form', 'Claim form', 'claim_form', { default: '837p' }), pick('frequency', 'Claim type', 'claim_frequency', { default: '1' }), ref('original_claim_id', 'Replaces claim', 'claim'), text('payer_claim_number', 'Payer’s claim number', { searchable: true }),
    pick('status', 'Status', 'claim_status', { default: 'draft', required: true }), date('service_from', 'Service from'), date('service_to', 'Service to'),
    text('diagnosis_codes', 'Diagnoses'), text('authorization_number', 'Authorization number'), pick('place_of_service', 'Place of service', 'place_of_service'),
    money('total_charge', 'Total charge', { readOnly: true, default: 0 }), money('total_expected', 'Expected', { readOnly: true, default: 0 }), money('total_paid', 'Paid', { readOnly: true, default: 0 }), money('total_adjusted', 'Adjusted', { readOnly: true, default: 0 }), money('patient_responsibility', 'Member owes', { readOnly: true, default: 0 }), money('balance', 'Balance', { readOnly: true, default: 0 }),
    num('line_count', 'Lines', { readOnly: true, default: 0 }), json('scrub_results', 'Checks before sending', { readOnly: true }), bool('scrub_passed', 'Passed checks', { readOnly: true }),
    user('approved_by', 'Approved by', { readOnly: true }), datetime('approved_at', 'Approved', { readOnly: true }), datetime('submitted_at', 'Sent', { readOnly: true }), user('submitted_by', 'Sent by', { readOnly: true }),
    date('filing_deadline', 'File by', { readOnly: true }), datetime('adjudicated_at', 'Processed by payer', { readOnly: true }), date('paid_on', 'Paid on', { readOnly: true }), text('batch_id', 'Batch', { readOnly: true }),
    area('notes', 'Notes'),
  ],
  sections: [
    { key: 'main', label: 'Claim', columns: 3, fields: ['number', 'status', 'member_id', 'payer_id', 'coverage_id', 'billing_provider_id', 'contract_id', 'form', 'frequency', 'original_claim_id', 'payer_claim_number'] },
    { key: 'service', label: 'Services', columns: 3, fields: ['service_from', 'service_to', 'diagnosis_codes', 'authorization_number', 'place_of_service', 'line_count'] },
    { key: 'money', label: 'Amounts', columns: 3, fields: ['total_charge', 'total_expected', 'total_paid', 'total_adjusted', 'patient_responsibility', 'balance'] },
    { key: 'trail', label: 'History', columns: 3, fields: ['scrub_passed', 'approved_by', 'approved_at', 'submitted_by', 'submitted_at', 'filing_deadline', 'adjudicated_at', 'paid_on', 'batch_id', 'notes'] },
  ],
  listColumns: ['number', 'member_id', 'payer_id', 'status', 'service_from', 'total_charge', 'total_paid', 'balance', 'submitted_at', 'filing_deadline', 'payer_claim_number'],
  related: [{ object: 'service_line', field: 'claim_id', label: 'Lines' }, { object: 'claim_submission', field: 'claim_id', label: 'Submissions' }, { object: 'remittance_line', field: 'claim_id', label: 'Payments and adjustments' }, { object: 'work_item', field: 'claim_id', label: 'Follow-up' }, { object: 'claim', field: 'original_claim_id', label: 'Replacements' }],
});

defineObject({
  key: 'claim_submission', label: 'Submission', plural: 'Submissions', group: 'billing', icon: 'send', numberPrefix: 'SUB', hidden: true, phi: true,
  description: 'Each time a claim left the agency: the exact file, how it went and what the payer acknowledged.',
  nameField: 'number',
  fields: [
    ref('claim_id', 'Claim', 'claim', { required: true }), ref('payer_id', 'Payer', 'payer'), pick('route', 'Sent by', 'claim_route'), pick('status', 'Status', 'submission_status', { default: 'drafted' }),
    text('batch_id', 'Batch'), text('interchange_control', 'Interchange control number'), text('group_control', 'Group control number'), text('file_name', 'File name'), text('file_sha256', 'File fingerprint'),
    area('file_content', 'File sent', { readOnly: true }), datetime('sent_at', 'Sent'), user('sent_by', 'Sent by'),
    datetime('ack_999_at', '999 received'), text('ack_999_result', '999 result'), datetime('ack_277_at', '277CA received'), text('ack_277_result', '277CA result'), area('errors', 'Payer errors'), text('portal_confirmation', 'Portal confirmation number'),
  ],
  sections: [{ key: 'main', label: 'Submission', columns: 3, fields: ['number', 'claim_id', 'payer_id', 'route', 'status', 'batch_id', 'interchange_control', 'group_control', 'file_name', 'file_sha256', 'sent_at', 'sent_by', 'ack_999_at', 'ack_999_result', 'ack_277_at', 'ack_277_result', 'portal_confirmation', 'errors', 'file_content'] }],
  listColumns: ['number', 'claim_id', 'route', 'status', 'sent_at', 'sent_by', 'ack_999_result', 'ack_277_result'],
});

defineObject({
  key: 'remittance', label: 'Remittance', plural: 'Remittances', group: 'billing', icon: 'transaction', numberPrefix: 'RA', stageField: 'status', dateField: 'payment_date', route: '/billing/remittances',
  description: 'A payment advice from a payer (an 835 file or a paper explanation of payment) and the deposit it belongs to.',
  nameTemplate: '{number} {payment_reference}',
  fields: [
    ref('payer_id', 'Payer', 'payer', { required: true }), pick('source', 'Source', 'remit_source', { default: 'manual' }), pick('status', 'Status', 'remit_status', { default: 'new' }),
    date('payment_date', 'Payment date', { required: true }), text('payment_reference', 'Check or EFT number', { searchable: true }), pick('payment_method', 'Method', 'payment_method'),
    money('total_paid', 'Total paid', { required: true }), money('posted', 'Posted', { readOnly: true, default: 0 }), money('unposted', 'Not yet posted', { readOnly: true }),
    date('deposit_date', 'Deposit date'), money('deposit_amount', 'Deposit amount'), text('deposit_reference', 'Bank reference'),
    area('raw_835', '835 file', { readOnly: true }), text('file_sha256', 'File fingerprint', { readOnly: true }), area('notes', 'Notes'),
  ],
  sections: [
    { key: 'main', label: 'Remittance', columns: 3, fields: ['number', 'payer_id', 'source', 'status', 'payment_date', 'payment_reference', 'payment_method', 'total_paid', 'posted', 'unposted'] },
    { key: 'deposit', label: 'Bank deposit', columns: 3, fields: ['deposit_date', 'deposit_amount', 'deposit_reference', 'notes'] },
    { key: 'raw', label: 'File received', columns: 1, collapsed: true, fields: ['raw_835', 'file_sha256'] },
  ],
  listColumns: ['number', 'payer_id', 'payment_date', 'payment_reference', 'total_paid', 'posted', 'unposted', 'status', 'source'],
  related: [{ object: 'remittance_line', field: 'remittance_id', label: 'Lines' }],
});

defineObject({
  key: 'remittance_line', label: 'Remittance line', plural: 'Remittance lines', group: 'billing', icon: 'bars', hidden: true, phi: true,
  description: 'What the payer decided for one claim line: paid, adjusted and why.',
  nameTemplate: '{service_code} {paid}',
  fields: [
    ref('remittance_id', 'Remittance', 'remittance', { required: true }), ref('claim_id', 'Claim', 'claim'), ref('service_line_id', 'Charge', 'service_line'), ref('member_id', 'Member', 'member'),
    text('payer_claim_number', 'Payer’s claim number'), text('claim_status_code', 'Claim status code'), date('service_date', 'Date of service'), text('service_code', 'Procedure code'), text('modifiers', 'Modifiers'),
    num('units_paid', 'Units paid'), money('billed', 'Billed'), money('allowed', 'Allowed'), money('paid', 'Paid'), money('patient_responsibility', 'Member owes'),
    json('adjustments', 'Adjustments'), text('adjustment_summary', 'Adjustment reasons'), text('remark_codes', 'Remark codes'), bool('posted', 'Posted', { default: false }), bool('is_denial', 'Denied'),
  ],
  sections: [{ key: 'main', label: 'Line', columns: 3, fields: ['remittance_id', 'claim_id', 'service_line_id', 'member_id', 'payer_claim_number', 'claim_status_code', 'service_date', 'service_code', 'modifiers', 'units_paid', 'billed', 'allowed', 'paid', 'patient_responsibility', 'adjustment_summary', 'remark_codes', 'posted', 'is_denial'] }],
  listColumns: ['claim_id', 'member_id', 'service_date', 'service_code', 'billed', 'allowed', 'paid', 'adjustment_summary', 'posted', 'is_denial'],
});

defineObject({
  key: 'work_item', label: 'Follow-up item', plural: 'Denials and follow-up', group: 'billing', icon: 'exception', numberPrefix: 'WI', stageField: 'status', dateField: 'deadline', route: '/billing/follow-up',
  description: 'Rejections, denials, underpayments and appeals, each with a deadline, an owner and what was done.',
  nameTemplate: '{number} {type}',
  fields: [
    pick('type', 'Type', 'work_item_type', { required: true }), pick('status', 'Status', 'work_item_status', { default: 'open', required: true }), pick('priority', 'Priority', 'priority', { default: 'normal' }),
    ref('claim_id', 'Claim', 'claim', { required: true }), ref('service_line_id', 'Charge', 'service_line'), ref('member_id', 'Member', 'member'), ref('payer_id', 'Payer', 'payer'), ref('remittance_line_id', 'Remittance line', 'remittance_line'),
    text('payer_reason_codes', 'Payer reason codes'), text('payer_reason_text', 'Payer’s reason'), pick('root_cause', 'Root cause', 'denial_root_cause'), money('amount', 'Amount at stake'),
    date('received_on', 'Received on'), date('deadline', 'Act by'), user('assignee_id', 'Assigned to'), area('action_taken', 'What was done'), date('follow_up_on', 'Check again on'),
    text('appeal_reference', 'Appeal or dispute reference'), money('recovered', 'Recovered'), text('outcome', 'Outcome'), datetime('resolved_at', 'Resolved', { readOnly: true }),
  ],
  sections: [
    { key: 'main', label: 'Follow-up', columns: 3, fields: ['number', 'type', 'status', 'priority', 'claim_id', 'service_line_id', 'member_id', 'payer_id', 'amount', 'assignee_id'] },
    { key: 'reason', label: 'Why', columns: 2, fields: ['payer_reason_codes', 'payer_reason_text', 'root_cause', 'received_on', 'deadline'] },
    { key: 'work', label: 'Work', columns: 2, fields: ['action_taken', 'follow_up_on', 'appeal_reference', 'recovered', 'outcome', 'resolved_at'] },
  ],
  listColumns: ['number', 'type', 'status', 'claim_id', 'member_id', 'payer_id', 'payer_reason_codes', 'root_cause', 'amount', 'deadline', 'assignee_id'],
  hooks: {
    beforeSave: (_ctx, next, existing) => {
      if (next.status && ['resolved', 'written_off'].includes(String(next.status)) && !['resolved', 'written_off'].includes(String(existing?.status))) next.resolved_at = now().toISOString();
    },
  },
});
