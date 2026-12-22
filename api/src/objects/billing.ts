// Billing: who bills, contracts and rates, charges that come from signed notes, claims, what the
// payer answered, payments and the follow-up work on rejections and denials.
import { now } from '../lib/clock.js';
import { badRequest } from '../lib/errors.js';
import { defineObject, definePicklist } from '../platform/registry.js';
import { guardSetup } from './setup-guard.js';
import { address, addressKeys, area, bool, date, datetime, json, money, multi, num, phone, pick, ref, tags, text, time, user } from './helpers.js';

const o = (value: string, label: string, color?: string, closed?: boolean) => ({ value, label, color, closed });
definePicklist('filing_rule', 'How the filing deadline is counted', [o('days_from_service', 'A number of days after the date of service'), o('months_after_service_month', 'The end of a number of months after the month of service'), o('months_from_service', 'Months from date of service')], true);
definePicklist('claim_grouping', 'How charges are grouped into claims', [o('member_month', 'One claim per member per month'), o('member_day', 'One claim per member per day'), o('member_authorization', 'One claim per member, authorization and month'), o('per_line', 'One claim per charge')], true);
definePicklist('billing_batch_status', 'Batch status', [o('prepared', 'Prepared', 'default'), o('transmitted', 'Sent', 'blue'), o('acknowledged', 'Acknowledged', 'green', true), o('rejected', 'Rejected', 'red'), o('failed', 'Could not be sent', 'red'), o('test_sent', 'Test file sent', 'gold', true)], true);
definePicklist('billing_transport', 'How the file travels', [o('partner', 'The payer’s trading partner connection (direct, or the clearinghouse set up for this payer)'), o('download', 'Download and upload by hand'), o('stedi', 'Stedi clearinghouse'), o('sftp', 'Secure file transfer (SFTP)'), o('manual', 'Entered or mailed by a person')], true);
definePicklist('billing_tx_type', 'Transaction type', [o('payment', 'Payer payment', 'green'), o('adjustment', 'Contractual adjustment'), o('other_adjustment', 'Other adjustment'), o('patient_responsibility', 'Moved to member responsibility'), o('denial', 'Denied amount (still owed)', 'red'), o('write_off', 'Write-off'), o('patient_payment', 'Member payment', 'green'), o('refund', 'Refund'), o('member_credit', 'Member credit not yet applied'), o('interest', 'Interest from payer'), o('provider_adjustment', 'Provider-level adjustment'), o('recoupment', 'Recoupment by payer', 'red')], true);
definePicklist('financial_class', 'Financial class', [o('medicare_cost_sharing', 'Medicare cost sharing'), o('commercial_cost_sharing', 'Commercial plan cost sharing'), o('self_pay', 'Self-pay'), o('sliding_fee', 'Sliding fee')], true);
definePicklist('receipt_method', 'Paid by', [o('cash', 'Cash'), o('check', 'Check'), o('money_order', 'Money order'), o('card', 'Card'), o('bank', 'Bank transfer'), o('other', 'Other')], true);
definePicklist('receipt_status', 'Receipt status', [o('open', 'Not yet given to the member', 'gold'), o('issued', 'Given to the member', 'green'), o('voided', 'Voided', 'default', true)], true);
definePicklist('receipt_for', 'Payment for', [o('copay', 'Copay'), o('balance', 'Balance owed'), o('self_pay', 'Self-pay service'), o('prepayment', 'Payment ahead of a service')], true);
definePicklist('statement_status', 'Statement status', [o('ready', 'Ready to send', 'gold'), o('sent', 'Sent', 'green'), o('cancelled', 'Cancelled', 'default', true)], true);
definePicklist('pay_status', 'Payment status', [o('pending', 'Waiting for the member', 'gold'), o('succeeded', 'Paid', 'green'), o('failed', 'Failed', 'red'), o('expired', 'Link expired', 'default', true), o('refunded', 'Refunded', 'default', true), o('partly_refunded', 'Partly refunded', 'orange')], true);
definePicklist('pay_source', 'Taken', [o('check_in', 'At check-in'), o('phone', 'By phone'), o('text_link', 'Text-to-pay link'), o('portal', 'Member portal'), o('autopay', 'Automatic payment'), o('staff', 'By staff')], true);
definePicklist('refund_status', 'Refund', [o('requested', 'Waiting for approval', 'gold'), o('done', 'Refunded', 'green'), o('rejected', 'Not approved', 'default'), o('failed', 'Processor refused', 'red')], true);
definePicklist('till_status', 'Till status', [o('open', 'Open', 'gold'), o('closed', 'Closed', 'green', true)], true);
definePicklist('billing_tx_status', 'Transaction status', [o('posted', 'Posted', 'green'), o('pending_approval', 'Waiting for approval', 'gold'), o('rejected', 'Not approved', 'default'), o('reversed', 'Reversed', 'default')], true);
definePicklist('write_off_reason', 'Write-off reason', ['Timely filing', 'Small balance', 'Denial upheld', 'Authorization not obtained', 'Not covered', 'Duplicate', 'Payer contract', 'Charity or hardship', 'Bad debt', 'Other']);
// How a follow-up item ended. A denial or underpayment closes only as paid, partly paid, upheld with an approved write-off, or withdrawn with a reason.
definePicklist('work_item_outcome', 'How it ended', [o('paid', 'Paid', 'green'), o('partially_paid', 'Partially paid', 'green'), o('upheld_written_off', 'Denial upheld, write-off approved', 'default'), o('withdrawn', 'Withdrawn', 'default'), o('accepted', 'Corrected and accepted by the payer', 'green'), o('answered', 'The payer answered', 'green'), o('returned', 'Money returned to the payer', 'green')], true);
// Why the money was at risk, chosen by a person when the item closes. Separate from the category the reason code suggested when it opened.
definePicklist('denial_close_cause', 'Root cause', [o('eligibility', 'Eligibility'), o('authorization_missing', 'Authorization missing or exhausted'), o('authorization_number', 'Authorization number wrong'), o('coding_modifier', 'Coding or modifier'), o('units', 'Units'), o('diagnosis', 'Diagnosis'), o('duplicate', 'Duplicate'), o('timely_filing', 'Timely filing'), o('provider_identifiers', 'Provider identifiers or taxonomy'), o('other_coverage', 'Other coverage'), o('documentation', 'Documentation'), o('plan_processing_error', 'Plan processing error'), o('case_rate', 'Covered by case rate'), o('other', 'Other')], true);
definePicklist('overpayment_status', 'Overpayment status', [o('open', 'Open', 'blue'), o('confirmed', 'Amount confirmed', 'gold'), o('notice_sent', 'Notice sent to payer', 'cyan'), o('repaid', 'Returned', 'green', true), o('recouped', 'Taken back by payer', 'green', true), o('closed', 'Closed, nothing owed', 'default', true)], true);
definePicklist('overpayment_cause', 'Overpayment cause', ['Paid twice', 'Paid above contract rate', 'Service corrected or voided', 'Paid by another payer or grant', 'Payer reversal', 'Other']);
definePicklist('edi_file_kind', 'File type', [o('999', 'File acknowledgment (999)'), o('277ca', 'Claim acknowledgment (277CA)'), o('835', 'Electronic remittance (835)')], true);
definePicklist('billing_period_status', 'Period status', [o('open', 'Open', 'blue'), o('closed', 'Closed', 'green', true)], true);
definePicklist('check_verdict', 'Check result', [o('accepted', 'Passed', 'green'), o('warn', 'Passed with warnings', 'gold'), o('review', 'Needs a fix', 'orange'), o('refused', 'Cannot be billed as coded', 'red')], true);

// Saves made by the billing engine carry a symbol that a request body cannot contain. Everything
// else is a person editing through the general record screens, who may not change what the engine
// owns (statuses, postings, sent files). Those changes go through the billing routes, which check
// permissions, keep the ledger in step and leave a trail.
const SYSTEM_WRITE = Symbol.for('supportsync.system_write');
const bySystem = (next: Record<string, unknown>) => (next as Record<symbol, unknown>)[SYSTEM_WRITE] === true;
const changed = (next: Record<string, unknown>, existing: Record<string, unknown> | null, keys: string[]) =>
  keys.filter((k) => next[k] !== undefined && JSON.stringify(next[k] ?? null) !== JSON.stringify(existing?.[k] ?? null));
/** Only the billing engine may create these records or change them, apart from the listed fields. */
const engineOwned = (what: string, editable: string[] = []) => (_ctx: unknown, next: Record<string, unknown>, existing: Record<string, unknown> | null) => {
  if (bySystem(next)) return;
  if (!existing) throw badRequest(`${what} are created from the billing screens, not by hand.`);
  const touched = Object.keys(next).filter((k) => !editable.includes(k) && next[k] !== undefined && JSON.stringify(next[k] ?? null) !== JSON.stringify(existing[k] ?? null));
  if (touched.length) throw badRequest(`${what} cannot be changed by hand. Use the billing screens so the ledger and history stay correct.`);
};

defineObject({
  key: 'billing_provider', label: 'Billing provider', plural: 'Billing providers', group: 'billing', icon: 'idcard', hidden: true,
  description: 'The legal entity on claims: name, NPI, tax ID and taxonomy exactly as enrolled with each payer.',
  nameField: 'legal_name',
  fields: [
    text('legal_name', 'Legal name', { required: true }), text('display_name', 'Name shown on claims'), text('npi', 'Billing NPI', { format: 'npi', required: true }),
    text('tax_id', 'Tax ID (EIN)', { format: 'ein', sensitive: true }), text('taxonomy', 'Taxonomy code', { maxLength: 10 }), text('medi_cal_provider_id', 'Medi-Cal provider number'), text('ptan', 'Medicare PTAN'),
    ...address(), phone('phone', 'Phone'), ...address('pay_to'), text('contact_name', 'Billing contact'), text('submitter_id', 'Submitter ID (ISA06)'),
    date('effective_from', 'Effective from'), date('effective_to', 'Effective to'), bool('is_default', 'Use by default'),
    text('evidence_reference', 'Where these details come from', { readOnly: true, help: 'The document and page named when this billing provider was added. Later changes keep their own source on the change request.' }),
    text('change_source', 'Source for this change', { help: "Required when you add a billing provider and when you change a field that decides what is billed or paid. Name the document and page: the enrollment letter, the payer's companion guide or the contract amendment. It goes with the change request for a second person to check and is not kept on this record." }),
  ],
  sections: [
    { key: 'main', label: 'Billing provider', columns: 2, fields: ['legal_name', 'display_name', 'npi', 'tax_id', 'taxonomy', 'medi_cal_provider_id', 'ptan', 'submitter_id', 'contact_name', 'phone', 'is_default', 'effective_from', 'effective_to', 'evidence_reference', 'change_source'] },
    { key: 'address', label: 'Service address', columns: 2, fields: addressKeys() },
    { key: 'payto', label: 'Pay-to address', columns: 2, collapsed: true, fields: addressKeys('pay_to') },
  ],
  listColumns: ['legal_name', 'npi', 'taxonomy', 'is_default', 'effective_from'],
  hooks: { beforeSave: guardSetup('billing_provider', { allowCreate: true }) },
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
    num('correction_months', 'Months to send a corrected claim', { min: 1, max: 36, help: 'Counted from the remittance date. Use this when the contract counts in months.' }),
    num('dispute_months', 'Months to dispute', { min: 1, max: 36, help: 'Counted from the remittance date. Use this when the contract counts in months; months are never turned into days.' }), num('appeal_days', 'Days to appeal', { min: 1, max: 730, help: 'Counted from the date of the payer’s decision.' }),
    num('dispute_ack_business_days', 'Business days for the payer to acknowledge a dispute or an appeal', { min: 1, max: 120 }), num('dispute_decision_business_days', 'Business days for the payer to decide a dispute or an appeal', { min: 1, max: 365 }),
    bool('auth_required', 'Authorization required'), text('default_diagnosis', 'Default diagnosis code', { format: 'icd10' }), pick('claim_form', 'Claim form', 'claim_form', { default: '837p' }),
    pick('filing_rule', 'How the filing deadline is counted', 'filing_rule'), num('filing_months', 'Months to file', { min: 1, max: 36, help: 'For example 6: claims are due by the end of the sixth month after the month of service.' }),
    json('reduction_tiers', 'Late filing reductions', { help: 'Each step: through which month (or day) after service, and the percent the payer takes off. After the last step the claim is denied.' }),
    pick('claim_grouping', 'How charges are grouped into claims', 'claim_grouping', { default: 'member_month' }), num('max_lines_per_claim', 'Most lines on one claim', { min: 1, max: 50 }),
    bool('auth_exempt_outreach', 'Outreach can be billed without an authorization'), text('claim_filing_indicator', 'Claim filing indicator', { maxLength: 2, help: 'The 2-character insurance type sent on electronic claims, for example MC for Medicaid. Leave empty to use the payer type.' }),
    user('billing_owner_id', 'Billing owner', { help: 'Gets the alerts about authorizations, deadlines and connection failures for this payer and program.' }), user('billing_backup_id', 'Billing backup'), bool('terms_confirmed', 'Terms confirmed against the signed contract', { help: 'Until this is ticked, rates and rules are treated as unconfirmed and claims show a warning.' }), text('confirmation_reference', 'Where it was confirmed'),
    area('notes', 'Notes'),
  ],
  sections: [
    { key: 'main', label: 'Contract', columns: 2, fields: ['number', 'name', 'payer_id', 'program_id', 'billing_provider_id', 'contract_reference', 'effective_from', 'effective_to', 'status', 'billing_owner_id', 'billing_backup_id'] },
    { key: 'rules', label: 'Billing rules', columns: 2, fields: ['unit_rule', 'claim_form', 'claim_grouping', 'max_lines_per_claim', 'claim_filing_indicator', 'auth_required', 'auth_exempt_outreach', 'default_diagnosis', 'timely_filing_days', 'filing_rule', 'filing_months', 'reduction_tiers', 'correction_days', 'correction_months', 'dispute_days', 'dispute_months', 'appeal_days', 'dispute_ack_business_days', 'dispute_decision_business_days', 'expected_payment_days', 'terms_confirmed', 'confirmation_reference', 'notes'] },
  ],
  listColumns: ['name', 'payer_id', 'program_id', 'effective_from', 'effective_to', 'unit_rule', 'terms_confirmed', 'status'],
  related: [{ object: 'rate', field: 'contract_id', label: 'Rates' }],
  hooks: { beforeSave: async (ctx, next, existing) => {
    // A new Medicare Part B contract starts with Medicare's filing limit: 12 months from the date of service. It can be changed.
    if (!existing && next.payer_id && !next.filing_rule && !next.timely_filing_days) {
      const { query } = await import('../db/client.js');
      const [payer] = await query<{ type: string }>(`select type from o_payer where id = $1`, [next.payer_id]);
      if (payer?.type === 'medicare_b') { next.filing_rule = 'months_from_service'; next.filing_months = 12; }
    }
    return guardSetup('payer_contract', { allowCreate: true })(ctx, next, existing);
  } },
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
  hooks: { beforeSave: guardSetup('rate', { allowCreate: false }) },
});

defineObject({
  key: 'service_line', label: 'Charge', plural: 'Charges', group: 'billing', icon: 'profile', numberPrefix: 'CHG', phi: true, stageField: 'status', dateField: 'service_date', route: '/billing/charges',
  description: 'One billable service. Created from a signed note, checked against coverage, authorization and the contract, then placed on a claim.',
  nameTemplate: '{number} {service_code}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), ref('episode_id', 'Episode', 'episode'), ref('note_id', 'Note', 'note'), ref('outreach_attempt_id', 'Outreach attempt', 'outreach_attempt'), ref('charge_batch_id', 'Charge batch', 'charge_batch', { readOnly: true }), ref('payer_id', 'Payer', 'payer'), ref('coverage_id', 'Coverage', 'coverage'),
    ref('contract_id', 'Contract', 'payer_contract'), ref('rate_id', 'Rate', 'rate'), ref('authorization_id', 'Authorization', 'authorization'), ref('program_id', 'Program', 'program'),
    date('service_date', 'Date of service', { required: true }), num('minutes', 'Minutes'), text('service_code', 'Procedure code', { format: 'hcpcs', help: 'Empty only while billing waits for what is needed to choose the code (for example the staff type).' }),
    text('modifier_1', 'Modifier 1', { maxLength: 2 }), text('modifier_2', 'Modifier 2', { maxLength: 2 }), text('modifier_3', 'Modifier 3', { maxLength: 2 }), text('modifier_4', 'Modifier 4', { maxLength: 2 }),
    num('units', 'Units', { required: true, min: 0 }), text('unit_rule_used', 'Unit rule used', { readOnly: true }), pick('place_of_service', 'Place of service', 'place_of_service'),
    text('diagnosis_1', 'Diagnosis 1', { format: 'icd10' }), text('diagnosis_2', 'Diagnosis 2', { format: 'icd10' }), text('diagnosis_3', 'Diagnosis 3', { format: 'icd10' }), text('diagnosis_4', 'Diagnosis 4', { format: 'icd10' }),
    user('rendering_user_id', 'Rendering staff'), pick('staff_classification', 'Staff classification', 'staff_classification'), text('rendering_npi', 'Rendering NPI', { format: 'npi' }),
    user('supervising_user_id', 'Supervising provider'), text('monthly_key', 'Monthly service', { readOnly: true, maxLength: 40 }),
    bool('self_pay', 'Billed to the member, no claim', { readOnly: true }), pick('financial_class', 'Financial class', 'financial_class', { readOnly: true }), money('copay_due', 'Copay', { readOnly: true }),
    money('charge', 'Charge'), pick('charge_source', 'Charge from', 'charge_source', { readOnly: true }), money('expected', 'Expected payment'), money('paid', 'Paid', { readOnly: true, default: 0 }), money('adjusted', 'Adjusted', { readOnly: true, default: 0 }), money('balance', 'Balance', { readOnly: true }),
    pick('status', 'Status', 'line_status', { default: 'ready', required: true }), pick('hold_reason', 'Hold reason', 'hold_reason', { visibleWhen: { field: 'status', in: ['held'] } }), text('hold_detail', 'Hold detail'),
    json('check_results', 'Checks', { readOnly: true }), ref('claim_id', 'Claim', 'claim', { readOnly: true }), date('filing_deadline', 'File by', { readOnly: true }),
    pick('check_status', 'Check result', 'check_verdict', { readOnly: true }), tags('hold_reasons', 'All hold reasons', { readOnly: true }), json('overrides', 'Checks accepted by a person', { readOnly: true }),
    bool('is_outreach', 'Outreach attempt'), bool('telehealth', 'By phone or telehealth'), text('contact_method', 'Contact method'), time('start_time', 'Start'), time('end_time', 'End'),
    bool('encounter_only', 'Reported only (paid under a case rate)'), bool('auth_counted', 'Counted against the authorization', { readOnly: true }),
    money('allowed', 'Allowed', { readOnly: true }), money('patient_responsibility', 'Member owes', { readOnly: true, default: 0 }), money('written_off', 'Written off', { readOnly: true, default: 0 }),
    text('result', 'Payer result', { readOnly: true }), text('non_billable_reason', 'Why it is not billable'), datetime('voided_at', 'Voided', { readOnly: true }), text('void_reason', 'Why it was voided', { readOnly: true }),
  ],
  sections: [
    { key: 'main', label: 'Charge', columns: 3, fields: ['number', 'member_id', 'episode_id', 'note_id', 'outreach_attempt_id', 'program_id', 'status', 'hold_reason', 'hold_detail', 'service_date', 'minutes', 'place_of_service'] },
    { key: 'coding', label: 'Coding', columns: 4, fields: ['service_code', 'modifier_1', 'modifier_2', 'modifier_3', 'modifier_4', 'units', 'unit_rule_used', 'diagnosis_1', 'diagnosis_2', 'diagnosis_3', 'diagnosis_4'] },
    { key: 'who', label: 'Payer and provider', columns: 3, fields: ['payer_id', 'coverage_id', 'contract_id', 'rate_id', 'authorization_id', 'rendering_user_id', 'staff_classification', 'rendering_npi'] },
    { key: 'money', label: 'Amounts', columns: 3, fields: ['charge', 'expected', 'allowed', 'paid', 'adjusted', 'patient_responsibility', 'written_off', 'balance', 'result', 'claim_id', 'filing_deadline'] },
    { key: 'checks', label: 'Checks', columns: 3, collapsed: true, fields: ['check_status', 'hold_reasons', 'is_outreach', 'telehealth', 'contact_method', 'start_time', 'end_time', 'encounter_only', 'auth_counted', 'non_billable_reason', 'voided_at', 'void_reason'] },
  ],
  listColumns: ['number', 'service_date', 'member_id', 'service_code', 'modifier_1', 'modifier_2', 'units', 'charge', 'payer_id', 'status', 'hold_reason', 'filing_deadline'],
  defaultSort: { field: 'service_date', dir: 'desc' },
  hooks: {
    beforeSave: (_ctx, next, existing) => {
      if (bySystem(next)) return;
      if (!existing) throw badRequest('Charges are created from a signed note or from the billing screen, where they are coded and checked.');
      if (['on_claim', 'paid', 'denied', 'written_off'].includes(String(existing.status)) || existing.claim_id) {
        const coded = ['service_code', 'modifier_1', 'modifier_2', 'modifier_3', 'modifier_4', 'units', 'minutes', 'service_date', 'charge', 'expected', 'member_id', 'payer_id', 'diagnosis_1', 'diagnosis_2', 'diagnosis_3', 'diagnosis_4', 'place_of_service', 'authorization_id', 'rendering_npi'];
        if (changed(next, existing, coded).length) throw badRequest('This charge is on a claim. Correct it with a replacement claim instead of editing it.');
      }
      // Status follows the checks; a hold cannot be cleared by typing a new status.
      if (changed(next, existing, ['status', 'hold_reason', 'claim_id']).length) throw badRequest('A charge’s status follows its checks. Fix what the hold names, or use the billing queue to mark it not billable.');
    },
  },
});

defineObject({
  key: 'claim', label: 'Claim', plural: 'Claims', group: 'billing', icon: 'file-done', numberPrefix: 'CLM', phi: true, stageField: 'status', dateField: 'submitted_at', route: '/billing/claims',
  description: 'A bill to a payer. Each sent version is kept exactly as it left.',
  nameField: 'number',
  fields: [
    date('crossover_forwarded_on', 'Crossover date', { readOnly: true }), text('crossover_note', 'Crossover', { readOnly: true, maxLength: 300 }),
    ref('member_id', 'Member', 'member', { required: true }), ref('payer_id', 'Payer', 'payer', { required: true }), ref('coverage_id', 'Coverage', 'coverage'), ref('billing_provider_id', 'Billing provider', 'billing_provider'), ref('contract_id', 'Contract', 'payer_contract'),
    pick('form', 'Claim form', 'claim_form', { default: '837p' }), pick('frequency', 'Claim type', 'claim_frequency', { default: '1' }), ref('original_claim_id', 'Replaces claim', 'claim'), text('payer_claim_number', 'Payer’s claim number', { searchable: true }), pick('send_by', 'Send this claim by', 'claim_route', { help: 'Leave empty to use the payer’s usual route. Set it when this one claim goes another way, for example a corrected claim on paper.' }),
    pick('status', 'Status', 'claim_status', { default: 'draft', required: true }), date('service_from', 'Service from'), date('service_to', 'Service to'),
    text('diagnosis_codes', 'Diagnoses'), text('authorization_number', 'Authorization number'), pick('place_of_service', 'Place of service', 'place_of_service'),
    money('total_charge', 'Total charge', { readOnly: true, default: 0 }), money('total_expected', 'Expected', { readOnly: true, default: 0 }), money('total_paid', 'Paid', { readOnly: true, default: 0 }), money('total_adjusted', 'Adjusted', { readOnly: true, default: 0 }), money('patient_responsibility', 'Member owes', { readOnly: true, default: 0 }), money('balance', 'Balance', { readOnly: true, default: 0 }),
    num('line_count', 'Lines', { readOnly: true, default: 0 }), json('scrub_results', 'Checks before sending', { readOnly: true }), bool('scrub_passed', 'Passed checks', { readOnly: true }),
    user('approved_by', 'Approved by', { readOnly: true }), datetime('approved_at', 'Approved', { readOnly: true }), datetime('submitted_at', 'Sent', { readOnly: true }), user('submitted_by', 'Sent by', { readOnly: true }),
    date('filing_deadline', 'File by', { readOnly: true }), datetime('adjudicated_at', 'Processed by payer', { readOnly: true }), date('paid_on', 'Paid on', { readOnly: true }), text('batch_id', 'Batch', { readOnly: true }),
    area('notes', 'Notes'),
    user('prepared_by', 'Prepared by', { readOnly: true }), num('payer_rank', 'Order billed', { default: 1, readOnly: true, help: '1 is the primary payer, 2 the secondary.' }), ref('primary_claim_id', 'Claim to the earlier payer', 'claim', { readOnly: true }),
    json('prior_payments', 'What the earlier payer decided', { readOnly: true }), json('snapshot', 'Claim as approved', { readOnly: true }), json('warnings_acknowledged', 'Warnings accepted at approval', { readOnly: true }),
    text('claim_period', 'Service month', { readOnly: true }), multi('tags', 'Tags', 'claim_tag'), bool('worked', 'Worked', { help: 'Marked when someone has worked the claim; filters on every claim list.' }), datetime('worked_at', 'Worked on', { readOnly: true }), user('worked_by', 'Worked by', { readOnly: true }), text('last_status', 'Last status from the payer', { readOnly: true }), datetime('last_status_at', 'Status last checked', { readOnly: true }), text('delay_reason', 'Delay reason code', { maxLength: 2, help: 'The standard code that explains a late claim, when the payer accepts one.' }),
    money('written_off', 'Written off', { readOnly: true, default: 0 }), datetime('voided_at', 'Voided', { readOnly: true }), text('void_reason', 'Why it was voided', { readOnly: true }),
  ],
  sections: [
    { key: 'main', label: 'Claim', columns: 3, fields: ['number', 'status', 'member_id', 'payer_id', 'coverage_id', 'billing_provider_id', 'contract_id', 'form', 'frequency', 'original_claim_id', 'payer_claim_number'] },
    { key: 'service', label: 'Services', columns: 3, fields: ['service_from', 'service_to', 'diagnosis_codes', 'authorization_number', 'place_of_service', 'line_count'] },
    { key: 'money', label: 'Amounts', columns: 3, fields: ['total_charge', 'total_expected', 'total_paid', 'total_adjusted', 'patient_responsibility', 'balance'] },
    { key: 'trail', label: 'History', columns: 3, fields: ['scrub_passed', 'prepared_by', 'approved_by', 'approved_at', 'submitted_by', 'submitted_at', 'filing_deadline', 'adjudicated_at', 'paid_on', 'batch_id', 'payer_rank', 'primary_claim_id', 'claim_period', 'delay_reason', 'written_off', 'voided_at', 'void_reason', 'notes'] },
  ],
  listColumns: ['number', 'member_id', 'payer_id', 'status', 'service_from', 'total_charge', 'total_paid', 'balance', 'submitted_at', 'filing_deadline', 'payer_claim_number'],
  hooks: {
    beforeSave: (_ctx, next, existing) => {
      if (bySystem(next)) return;
      if (!existing) throw badRequest('Claims are built from ready charges on the billing screen.');
      if (changed(next, existing, ['status', 'frequency', 'original_claim_id', 'member_id', 'payer_id', 'coverage_id', 'billing_provider_id', 'contract_id', 'form']).length) throw badRequest('Use the claim’s actions (approve, send, replace, void) to change its status or who it bills.');
      if (existing.status !== 'draft' && changed(next, existing, ['diagnosis_codes', 'authorization_number', 'place_of_service', 'delay_reason', 'service_from', 'service_to']).length) throw badRequest('This claim has been approved or sent. Start a replacement to correct it.');
    },
  },
  related: [{ object: 'service_line', field: 'claim_id', label: 'Lines' }, { object: 'claim_submission', field: 'claim_id', label: 'Submissions' }, { object: 'remittance_line', field: 'claim_id', label: 'Payments and adjustments' }, { object: 'work_item', field: 'claim_id', label: 'Follow-up' }, { object: 'claim', field: 'original_claim_id', label: 'Replacements' }, { object: 'claim', field: 'primary_claim_id', label: 'Claims to later payers' }, { object: 'billing_transaction', field: 'claim_id', label: 'Ledger' }],
});

defineObject({
  key: 'claim_submission', label: 'Submission', plural: 'Submissions', group: 'billing', icon: 'send', numberPrefix: 'SUB', hidden: true, phi: true,
  description: 'Each time a claim left the agency: the exact file, how it went and what the payer acknowledged.',
  nameField: 'number',
  fields: [
    text('x12_version', 'X12 version used', { maxLength: 20, readOnly: true }),
    ref('claim_id', 'Claim', 'claim', { required: true }), ref('payer_id', 'Payer', 'payer'), pick('route', 'Sent by', 'claim_route'), pick('status', 'Status', 'submission_status', { default: 'drafted' }),
    text('batch_id', 'Batch'), text('interchange_control', 'Interchange control number'), text('group_control', 'Group control number'), text('file_name', 'File name'), text('file_sha256', 'File fingerprint'),
    area('file_content', 'File sent', { readOnly: true, maxLength: 5000000 }), datetime('sent_at', 'Sent'), user('sent_by', 'Sent by'),
    datetime('ack_999_at', '999 received'), text('ack_999_result', '999 result'), datetime('clearinghouse_ack_at', 'Clearinghouse 277CA received'), text('clearinghouse_ack_result', 'Clearinghouse result'), datetime('ack_277_at', '277CA received'), text('ack_277_result', '277CA result'), area('errors', 'Payer errors'), text('portal_confirmation', 'Portal confirmation number'),
    text('set_control', 'Transaction control number'), pick('transport', 'How it travelled', 'billing_transport'), text('idempotency_key', 'Send-once key', { readOnly: true }), ref('batch_record_id', 'Batch record', 'billing_batch', { readOnly: true }), json('transport_response', 'Answer from the connection', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'Submission', columns: 3, fields: ['number', 'claim_id', 'payer_id', 'route', 'status', 'batch_id', 'interchange_control', 'group_control', 'file_name', 'file_sha256', 'sent_at', 'sent_by', 'ack_999_at', 'ack_999_result', 'clearinghouse_ack_at', 'clearinghouse_ack_result', 'ack_277_at', 'ack_277_result', 'portal_confirmation', 'set_control', 'transport', 'batch_record_id', 'errors', 'file_content'] }],
  listColumns: ['number', 'claim_id', 'route', 'status', 'sent_at', 'sent_by', 'ack_999_result', 'ack_277_result'],
  hooks: { beforeSave: engineOwned('Submission records', ['portal_confirmation']) },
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
    area('raw_835', '835 file', { readOnly: true, maxLength: 5000000 }), text('file_sha256', 'File fingerprint', { readOnly: true }), area('notes', 'Notes'),
    money('claims_paid', 'Paid on claims', { readOnly: true }), money('provider_adjustment_total', 'Provider-level adjustments', { readOnly: true }), money('interest', 'Interest', { readOnly: true }), json('provider_adjustments', 'Provider-level adjustment detail', { readOnly: true }),
    bool('balanced', 'File adds up', { readOnly: true }), json('issues', 'Problems found in the file', { readOnly: true }), text('payer_name_on_file', 'Payer name on the file', { readOnly: true }), text('payee_npi', 'Paid to (NPI)', { readOnly: true }),
  ],
  sections: [
    { key: 'main', label: 'Remittance', columns: 3, fields: ['number', 'payer_id', 'source', 'status', 'payment_date', 'payment_reference', 'payment_method', 'total_paid', 'claims_paid', 'provider_adjustment_total', 'interest', 'posted', 'unposted', 'balanced', 'payer_name_on_file', 'payee_npi'] },
    { key: 'deposit', label: 'Bank deposit', columns: 3, fields: ['deposit_date', 'deposit_amount', 'deposit_reference', 'notes'] },
    { key: 'raw', label: 'File received', columns: 1, collapsed: true, fields: ['raw_835', 'file_sha256'] },
  ],
  listColumns: ['number', 'payer_id', 'payment_date', 'payment_reference', 'total_paid', 'posted', 'unposted', 'status', 'source'],
  related: [{ object: 'remittance_line', field: 'remittance_id', label: 'Lines' }],
  hooks: { beforeSave: engineOwned('Remittances', ['notes']) },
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
    text('result', 'Result'), money('expected', 'Expected'), money('interest', 'Interest'), text('line_control', 'Line number sent'), text('claim_number_on_file', 'Claim number on the file'), text('patient_name', 'Member name on the file'),
    bool('is_reversal', 'Reversal of an earlier payment'), bool('reversed', 'Posting reversed', { default: false }), text('match_note', 'Matching note'), datetime('posted_at', 'Posted at', { readOnly: true }), user('posted_by', 'Posted by', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'Line', columns: 3, fields: ['remittance_id', 'claim_id', 'service_line_id', 'member_id', 'payer_claim_number', 'claim_status_code', 'service_date', 'service_code', 'modifiers', 'units_paid', 'billed', 'allowed', 'paid', 'patient_responsibility', 'adjustment_summary', 'remark_codes', 'posted', 'is_denial', 'result', 'expected', 'interest', 'line_control', 'claim_number_on_file', 'patient_name', 'is_reversal', 'reversed', 'match_note', 'posted_at', 'posted_by'] }],
  listColumns: ['claim_id', 'member_id', 'service_date', 'service_code', 'billed', 'allowed', 'paid', 'adjustment_summary', 'posted', 'is_denial'],
  hooks: { beforeSave: engineOwned('Remittance lines') },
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
    area('suggestion', 'Suggested next step', { readOnly: true }), ref('submission_id', 'Submission', 'claim_submission'), text('appeal_reference', 'Appeal or dispute reference'), money('recovered', 'Recovered'), text('outcome', 'Outcome'), datetime('resolved_at', 'Resolved', { readOnly: true }),
    pick('outcome_code', 'How it ended', 'work_item_outcome', { readOnly: true }), pick('close_cause', 'Root cause at close', 'denial_close_cause', { readOnly: true }), money('overturned', 'Overturned on appeal or dispute', { readOnly: true, default: 0 }),
    text('deadline_basis', 'What the date is for', { readOnly: true }), num('deadline_alert_stage', 'Deadline alerts sent', { readOnly: true, default: 0 }),
  ],
  sections: [
    { key: 'main', label: 'Follow-up', columns: 3, fields: ['number', 'type', 'status', 'priority', 'claim_id', 'service_line_id', 'member_id', 'payer_id', 'amount', 'assignee_id'] },
    { key: 'reason', label: 'Why', columns: 2, fields: ['payer_reason_codes', 'payer_reason_text', 'root_cause', 'suggestion', 'received_on', 'deadline', 'submission_id'] },
    { key: 'work', label: 'Work', columns: 2, fields: ['action_taken', 'follow_up_on', 'appeal_reference', 'overturned', 'recovered', 'outcome_code', 'close_cause', 'outcome', 'resolved_at'] },
  ],
  listColumns: ['number', 'type', 'status', 'claim_id', 'member_id', 'payer_id', 'payer_reason_codes', 'root_cause', 'amount', 'deadline', 'assignee_id'],
  hooks: {
    beforeSave: (_ctx, next, existing) => {
      const closing = next.status && ['resolved', 'written_off'].includes(String(next.status)) && !['resolved', 'written_off'].includes(String(existing?.status));
      // An item never closes by a plain edit: it needs an outcome, which only the close action (with its checks) or the posting engine sets.
      if (closing && !(next.outcome_code ?? existing?.outcome_code)) throw badRequest('Close this item with “Close with an outcome”, so it is recorded how it ended.');
      if (closing) next.resolved_at = now().toISOString();
      if (next.status && !['resolved', 'written_off'].includes(String(next.status)) && existing && ['resolved', 'written_off'].includes(String(existing.status))) { next.outcome_code = null; next.close_cause = null; next.resolved_at = null; }
    },
  },
});

defineObject({
  key: 'denial_playbook', label: 'Denial playbook entry', plural: 'Denial playbook', group: 'billing', icon: 'read', hidden: true,
  description: 'The agency’s own advice for a payer’s reason code: the category it belongs to and what to do next. It is shown on follow-up items and never changes a claim.',
  nameTemplate: '{reason_code}',
  fields: [
    text('reason_code', 'Reason code', { required: true, maxLength: 5, searchable: true, help: 'The code as the payer prints it, without the group letters. For example 197.' }), ref('payer_id', 'Payer', 'payer', { help: 'Leave empty for advice that applies to every payer. A payer’s own entry is used first.' }),
    pick('category', 'Category', 'denial_root_cause'), area('action', 'What to do next', { required: true }), bool('active', 'In use', { default: true }), text('source', 'Where this advice comes from', { help: 'For example the payer’s provider manual and page, or the date of a call with the payer.' }),
  ],
  sections: [{ key: 'main', label: 'Playbook entry', columns: 2, fields: ['reason_code', 'payer_id', 'category', 'active', 'action', 'source'] }],
  listColumns: ['reason_code', 'payer_id', 'category', 'action', 'active'],
  hooks: {
    beforeSave: (_ctx, next) => { if (typeof next.reason_code === 'string') next.reason_code = next.reason_code.toUpperCase().replace(/^(CO|PR|OA|PI|CR)[- ]?(?=\d)/, '').trim(); },
  },
});

defineObject({
  key: 'service_code', label: 'Service code', plural: 'Service codes', group: 'billing', icon: 'barcode',
  description: 'The procedure codes and modifiers the agency bills, starting from the DHCS table for Enhanced Care Management and Community Supports. Add your own for other programs and payers.',
  nameTemplate: '{code} {modifier_1} {modifier_2}',
  fields: [
    text('code', 'Procedure code', { format: 'hcpcs', required: true, searchable: true }), text('modifier_1', 'Modifier 1', { maxLength: 2 }), text('modifier_2', 'Modifier 2', { maxLength: 2 }),
    text('name', 'Service', { required: true, searchable: true }), text('description', 'Official code description', { maxLength: 400 }), pick('program_type', 'Program type', 'program_type'),
    text('unit_basis', 'Unit as published'), pick('unit_rule', 'How minutes become units', 'unit_rule'), pick('staff_classification', 'Staff classification', 'staff_classification'),
    bool('telehealth', 'By phone or telehealth (GQ)'), bool('outreach', 'Outreach attempt'), bool('amount_required', 'An amount must be entered'), bool('auto_select', 'Propose automatically from the note'),
    text('source', 'Source'), num('source_page', 'Page'), date('effective_from', 'In use from'), date('effective_to', 'In use until'), pick('status', 'Status', 'active_status', { default: 'active' }), bool('standard', 'From the published table', { readOnly: true }),
    ref('variation_payer_id', 'Only for this payer (a plan’s own variation)', 'payer', { help: 'Fill in only when a plan told you in writing to use a code or modifier that differs from the DHCS table. The code is then used for that plan alone.' }),
    text('variation_confirmation', 'Where the plan’s written confirmation is kept', { maxLength: 300 }), date('variation_confirmed_on', 'Date of the plan’s confirmation'), area('notes', 'Notes'),
  ],
  sections: [{ key: 'main', label: 'Service code', columns: 3, fields: ['code', 'modifier_1', 'modifier_2', 'name', 'description', 'program_type', 'unit_basis', 'unit_rule', 'staff_classification', 'telehealth', 'outreach', 'amount_required', 'auto_select', 'source', 'source_page', 'effective_from', 'effective_to', 'status', 'standard', 'notes'] },
    { key: 'variation', label: 'A plan’s own variation', columns: 3, fields: ['variation_payer_id', 'variation_confirmation', 'variation_confirmed_on'] }],
  listColumns: ['code', 'modifier_1', 'modifier_2', 'name', 'program_type', 'unit_basis', 'staff_classification', 'telehealth', 'outreach', 'status'],
  defaultSort: { field: 'code', dir: 'asc' },
});

defineObject({
  key: 'billing_batch', label: 'Claim batch', plural: 'Claim batches', group: 'billing', icon: 'container', numberPrefix: 'BAT', hidden: true, phi: true, stageField: 'status', dateField: 'sent_at',
  description: 'A set of approved claims prepared and sent together, with the exact file and what happened to it.',
  nameField: 'number',
  fields: [
    ref('payer_id', 'Payer', 'payer'), pick('route', 'Sent as', 'claim_route'), pick('transport', 'How it travels', 'billing_transport'), pick('status', 'Status', 'billing_batch_status', { default: 'prepared', required: true }),
    num('claim_count', 'Claims', { readOnly: true }), money('total_charge', 'Total charge', { readOnly: true }), text('usage_indicator', 'Test or production', { readOnly: true }),
    text('file_name', 'File name', { readOnly: true }), text('file_sha256', 'File fingerprint', { readOnly: true }), area('file_content', 'File', { readOnly: true, maxLength: 5000000 }), text('interchange_control', 'Interchange control number', { readOnly: true }), text('group_control', 'Group control number', { readOnly: true }),
    text('idempotency_key', 'Send-once key', { readOnly: true }), datetime('sent_at', 'Sent', { readOnly: true }), user('sent_by', 'Sent by', { readOnly: true }), text('transport_reference', 'Reference from the connection', { readOnly: true }), json('transport_response', 'Answer from the connection', { readOnly: true }),
    text('ack_999_result', '999 result', { readOnly: true }), area('error', 'Problem'), area('notes', 'Notes'),
  ],
  sections: [{ key: 'main', label: 'Batch', columns: 3, fields: ['number', 'payer_id', 'route', 'transport', 'status', 'claim_count', 'total_charge', 'usage_indicator', 'file_name', 'file_sha256', 'interchange_control', 'group_control', 'sent_at', 'sent_by', 'transport_reference', 'ack_999_result', 'error', 'notes', 'file_content'] }],
  listColumns: ['number', 'payer_id', 'route', 'transport', 'status', 'claim_count', 'total_charge', 'sent_at', 'sent_by', 'ack_999_result'],
  related: [{ object: 'claim_submission', field: 'batch_record_id', label: 'Claims in this batch' }],
  hooks: { beforeSave: engineOwned('Claim batches', ['notes']) },
});

defineObject({
  key: 'billing_transaction', label: 'Ledger entry', plural: 'Ledger', group: 'billing', icon: 'account-book', numberPrefix: 'TX', hidden: true, phi: true, dateField: 'posted_on',
  description: 'Every payment, adjustment, write-off and reversal, one entry each. Entries are never changed; a mistake is fixed with a reversing entry.',
  nameTemplate: '{number} {type}',
  fields: [
    pick('type', 'Type', 'billing_tx_type', { required: true }), pick('status', 'Status', 'billing_tx_status', { default: 'posted', required: true }), money('amount', 'Amount', { required: true }), date('posted_on', 'Posting date', { required: true }),
    ref('claim_id', 'Claim', 'claim'), ref('service_line_id', 'Charge', 'service_line'), ref('member_id', 'Member', 'member'), ref('payer_id', 'Payer', 'payer'), ref('remittance_id', 'Remittance', 'remittance'), ref('remittance_line_id', 'Remittance line', 'remittance_line'),
    text('group_code', 'Group code', { maxLength: 2 }), text('reason_code', 'Reason code', { maxLength: 5 }), text('reason_text', 'Reason'), pick('write_off_reason', 'Write-off reason', 'write_off_reason'), text('reference', 'Check, EFT or receipt number'),
    user('requested_by', 'Requested by', { readOnly: true }), user('approved_by', 'Approved by', { readOnly: true }), datetime('approved_at', 'Approved', { readOnly: true }), ref('reverses_id', 'Reverses entry', 'billing_transaction', { readOnly: true }), area('notes', 'Notes'),
  ],
  sections: [{ key: 'main', label: 'Ledger entry', columns: 3, fields: ['number', 'type', 'status', 'amount', 'posted_on', 'claim_id', 'service_line_id', 'member_id', 'payer_id', 'remittance_id', 'remittance_line_id', 'group_code', 'reason_code', 'reason_text', 'write_off_reason', 'reference', 'requested_by', 'approved_by', 'approved_at', 'reverses_id', 'notes'] }],
  listColumns: ['number', 'posted_on', 'type', 'status', 'amount', 'claim_id', 'member_id', 'payer_id', 'group_code', 'reason_code', 'reference'],
  defaultSort: { field: 'posted_on', dir: 'desc' },
  hooks: {
    beforeSave: (_ctx, next, existing) => {
      if (bySystem(next)) return;
      if (!existing) throw badRequest('Ledger entries are made by posting a remittance, a payment or an approved write-off.');
      if (Object.keys(next).some((k) => k !== 'notes' && next[k] !== undefined && JSON.stringify(next[k] ?? null) !== JSON.stringify(existing[k] ?? null))) throw badRequest('Ledger entries cannot be changed. Reverse the entry and post a new one.');
    },
  },
});

defineObject({
  key: 'overpayment_case', label: 'Overpayment', plural: 'Overpayments', group: 'billing', icon: 'rollback', numberPrefix: 'OVP', phi: true, stageField: 'status', dateField: 'return_by',
  description: 'Money a payer paid that may have to go back: when it was found, the date it must be returned by, and proof of what was done.',
  nameTemplate: '{number}',
  fields: [
    pick('status', 'Status', 'overpayment_status', { default: 'open', required: true }), pick('cause', 'Cause', 'overpayment_cause'), money('amount', 'Amount', { required: true }),
    ref('claim_id', 'Claim', 'claim'), ref('service_line_id', 'Charge', 'service_line'), ref('member_id', 'Member', 'member'), ref('payer_id', 'Payer', 'payer'), ref('remittance_id', 'Remittance', 'remittance'),
    date('identified_on', 'Found on', { required: true, default: '$today' }), date('return_by', 'Return by', { help: 'Filled in from the agency’s return window when left empty.' }), user('assignee_id', 'Assigned to'),
    area('reason_sent', 'Reason given to the payer'), text('return_method', 'How it was returned'), date('returned_on', 'Returned on'), text('proof', 'Proof'),
    json('notice_checklist', 'What the notice to the payer contains'), user('notice_approved_by', 'Notice approved by', { readOnly: true }), datetime('notice_approved_at', 'Notice approved', { readOnly: true }), date('last_alert_on', 'Last alert', { readOnly: true }), money('recouped', 'Taken back by payer', { readOnly: true, default: 0 }),
    user('approved_by', 'Approved by', { readOnly: true }), area('notes', 'Notes'),
  ],
  sections: [{ key: 'main', label: 'Overpayment', columns: 3, fields: ['number', 'status', 'cause', 'amount', 'claim_id', 'service_line_id', 'member_id', 'payer_id', 'remittance_id', 'identified_on', 'return_by', 'assignee_id', 'reason_sent', 'return_method', 'returned_on', 'proof', 'recouped', 'approved_by', 'notes'] }],
  listColumns: ['number', 'status', 'cause', 'amount', 'claim_id', 'payer_id', 'identified_on', 'return_by', 'assignee_id'],
  hooks: {
    beforeSave: async (ctx, next, existing) => {
      // Money goes back to a payer only after a second person approved it (BILL-275); a recoupment by the payer needs no approval.
      if (next.status === 'repaid' && existing?.status !== 'repaid') {
        const approver = (next.approved_by ?? existing?.approved_by) as string | null | undefined;
        if (!approver) throw badRequest('Ask a second person to approve returning this overpayment before marking it returned.');
        const rows = await ctx.query<{ status: string | null }>(`select settings->'billing'->'singlePersonException'->>'status' as status from agency where id = $1`, [ctx.agencyId]);
        if (approver === ctx.userId && rows[0]?.status !== 'on') throw badRequest('You approved this return, so someone else must record that it was sent.');
        // A return closes only with the written reason, the method, the date and proof (BILL-227).
        const has = (key: string) => String(next[key] ?? existing?.[key] ?? '').trim().length > 0;
        const missing = [['reason_sent', 'the reason given to the payer'], ['return_method', 'how it was returned'], ['returned_on', 'the date it was returned'], ['proof', 'proof of the return']].filter(([key]) => !has(key!)).map(([, label]) => label);
        if (missing.length) throw badRequest(`Before this is marked returned, record ${missing.join(', ')}.`);
      }
      const found = (next.identified_on ?? existing?.identified_on) as string | undefined;
      if (found && !(next.return_by ?? existing?.return_by)) {
        const rows = await ctx.query<{ days: string | null }>(`select settings->'billing'->>'overpaymentReturnDays' as days from agency where id = $1`, [ctx.agencyId]);
        const days = Number(rows[0]?.days) > 0 ? Number(rows[0]!.days) : 60;
        const d = new Date(`${String(found).slice(0, 10)}T00:00:00Z`);
        d.setUTCDate(d.getUTCDate() + days);
        next.return_by = d.toISOString().slice(0, 10);
      }
    },
  },
});

defineObject({
  key: 'edi_file', label: 'Payer file', plural: 'Payer files', group: 'billing', icon: 'file-sync', numberPrefix: 'EDI', hidden: true, phi: true, dateField: 'received_at',
  description: 'Each acknowledgment or remittance file received, kept exactly as it arrived, with what was done with it.',
  nameTemplate: '{number} {kind}',
  fields: [
    pick('kind', 'File type', 'edi_file_kind', { required: true }), text('file_name', 'File name'), text('file_sha256', 'File fingerprint', { readOnly: true }), area('content', 'File', { readOnly: true, maxLength: 5000000 }),
    datetime('received_at', 'Received', { readOnly: true }), user('imported_by', 'Imported by', { readOnly: true }), text('result', 'Result'), json('summary', 'What was found', { readOnly: true }), num('exception_count', 'Items needing attention', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'File', columns: 3, fields: ['number', 'kind', 'file_name', 'file_sha256', 'received_at', 'imported_by', 'result', 'exception_count', 'content'] }],
  listColumns: ['number', 'kind', 'file_name', 'received_at', 'imported_by', 'result', 'exception_count'],
  hooks: { beforeSave: engineOwned('Payer files') },
});

definePicklist('claim_tag', 'Claim tags', [o('needs_review', 'Needs review', 'gold'), o('waiting_on_plan', 'Waiting on the plan', 'blue'), o('appeal_candidate', 'Appeal candidate', 'purple'), o('high_dollar', 'High dollar', 'red'), o('call_payer', 'Call the payer', 'cyan')]);
definePicklist('billing_change_status', 'Change request status', [o('pending', 'Waiting for approval', 'gold'), o('applied', 'Approved and applied', 'green', true), o('rejected', 'Rejected', 'red', true), o('withdrawn', 'Withdrawn', 'default', true)], true);
defineObject({
  key: 'billing_change', label: 'Billing setup change', plural: 'Billing setup changes', group: 'billing', icon: 'audit', numberPrefix: 'BC', hidden: true, stageField: 'status', dateField: 'effective_date',
  description: 'A change to rates, contract terms, the billing provider or a payer’s route: what changes, from when, the source document, who asked and who approved. Applied only after a second person approves.',
  nameTemplate: '{number} {summary}',
  fields: [
    text('object_key', 'Record type', { readOnly: true }), text('record_id', 'Record', { readOnly: true }), text('action', 'Change', { readOnly: true }), text('summary', 'Summary', { readOnly: true }),
    json('before', 'Before', { readOnly: true }), json('after', 'After', { readOnly: true }), date('effective_date', 'Takes effect for services from', { readOnly: true }),
    ref('source_document_id', 'Source document', 'document', { readOnly: true }), text('source_reference', 'Source (document and page)', { readOnly: true }), json('impact', 'Unbilled charges affected', { readOnly: true }),
    pick('status', 'Status', 'billing_change_status', { default: 'pending', required: true }), user('requested_by', 'Asked by', { readOnly: true }), user('decided_by', 'Decided by', { readOnly: true }),
    datetime('decided_at', 'Decided', { readOnly: true }), text('decision_note', 'Decision note', { readOnly: true }), text('applied_record_id', 'Record after the change', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'Change', columns: 3, fields: ['number', 'object_key', 'action', 'summary', 'status', 'effective_date', 'source_reference', 'source_document_id', 'requested_by', 'decided_by', 'decided_at', 'decision_note', 'before', 'after', 'impact'] }],
  listColumns: ['number', 'summary', 'status', 'effective_date', 'requested_by', 'decided_by'],
  defaultSort: { field: 'created_at', dir: 'desc' },
  hooks: { beforeSave: engineOwned('Billing setup changes') },
});

defineObject({
  key: 'fee_schedule_item', label: 'Fee schedule charge', plural: 'Fee schedule', group: 'billing', icon: 'dollar', hidden: true, dateField: 'effective_from',
  description: 'The agency’s own standard charge for a code and modifiers, by date of service. Billed on claims when the agency’s charge policy is its fee schedule; what a payer is expected to pay stays on the payer contract.',
  nameTemplate: '{service_code} {modifier_1} {amount}',
  fields: [
    text('service_code', 'Code', { required: true, maxLength: 5 }), text('modifier_1', 'Modifier 1', { maxLength: 2 }), text('modifier_2', 'Modifier 2', { maxLength: 2 }), text('modifier_3', 'Modifier 3', { maxLength: 2 }), text('modifier_4', 'Modifier 4', { maxLength: 2 }),
    text('description', 'Description'), money('amount', 'Standard charge', { required: true }), date('effective_from', 'From', { required: true }), date('effective_to', 'To'),
  ],
  sections: [{ key: 'main', label: 'Fee schedule charge', columns: 3, fields: ['service_code', 'modifier_1', 'modifier_2', 'modifier_3', 'modifier_4', 'description', 'amount', 'effective_from', 'effective_to'] }],
  listColumns: ['service_code', 'modifier_1', 'modifier_2', 'amount', 'effective_from', 'effective_to'],
  defaultSort: { field: 'service_code', dir: 'asc' },
  hooks: { beforeSave: guardSetup('fee_schedule_item', { allowCreate: false }) },
});

definePicklist('charge_source', 'Where the billed charge came from', [o('contract', 'Payer contract'), o('fee_schedule', 'Agency fee schedule'), o('fee_schedule_missing', 'Payer contract (no fee schedule row)', 'orange')], true);
definePicklist('charge_batch_status', 'Charge batch status', [o('open', 'Open', 'blue'), o('closed', 'Closed', 'green', true)], true);
defineObject({
  key: 'charge_batch', label: 'Charge batch', plural: 'Charge batches', group: 'billing', icon: 'inbox', numberPrefix: 'CB', hidden: true, stageField: 'status', dateField: 'batch_date',
  description: 'Charges one person entered by hand on one day, with the count and total they reconcile to the day’s work before closing it.',
  nameTemplate: '{number} {batch_date}',
  fields: [
    user('user_id', 'Entered by', { readOnly: true }), date('batch_date', 'Day', { readOnly: true }), pick('status', 'Status', 'charge_batch_status', { default: 'open', required: true }),
    num('charge_count', 'Charges', { readOnly: true, default: 0 }), money('charge_total', 'Total', { readOnly: true, default: 0 }),
    num('control_count', 'Count from the day’s work', { readOnly: true }), money('control_total', 'Total from the day’s work', { readOnly: true }),
    user('closed_by', 'Closed by', { readOnly: true }), datetime('closed_at', 'Closed', { readOnly: true }), area('note', 'Note'),
  ],
  sections: [{ key: 'main', label: 'Charge batch', columns: 3, fields: ['number', 'user_id', 'batch_date', 'status', 'charge_count', 'charge_total', 'control_count', 'control_total', 'closed_by', 'closed_at', 'note'] }],
  listColumns: ['number', 'batch_date', 'user_id', 'status', 'charge_count', 'charge_total', 'control_count', 'control_total'],
  defaultSort: { field: 'batch_date', dir: 'desc' },
  related: [{ object: 'service_line', field: 'charge_batch_id', label: 'Charges in this batch' }],
  hooks: { beforeSave: engineOwned('Charge batches', ['note']) },
});

defineObject({
  key: 'claim_status_inquiry', label: 'Claim status check', plural: 'Claim status checks', group: 'billing', icon: 'file-search', numberPrefix: 'CSI', hidden: true, phi: true, dateField: 'sent_at',
  description: 'Each time the payer was asked where a claim stands (X12 276) and what it answered (277), kept as sent and received.',
  nameTemplate: '{number} {summary}',
  fields: [
    ref('claim_id', 'Claim', 'claim', { required: true }), text('source', 'Asked through'), datetime('sent_at', 'Asked', { readOnly: true }),
    text('category', 'Status category'), text('status_code', 'Status code'), text('tone', 'Kind of answer'), area('summary', 'What the payer said'),
    text('payer_claim_number', 'Payer’s claim number'), money('paid', 'Paid'), date('adjudicated_on', 'Decided on'), date('check_date', 'Check or EFT date'), text('check_number', 'Check or EFT number'),
    area('request_x12', '276 sent', { readOnly: true, maxLength: 1000000 }), area('response_x12', '277 received', { readOnly: true, maxLength: 1000000 }),
  ],
  sections: [{ key: 'main', label: 'Status check', columns: 3, fields: ['number', 'claim_id', 'source', 'sent_at', 'category', 'status_code', 'summary', 'payer_claim_number', 'paid', 'adjudicated_on', 'check_date', 'check_number', 'request_x12', 'response_x12'] }],
  listColumns: ['number', 'claim_id', 'sent_at', 'category', 'summary'],
  defaultSort: { field: 'sent_at', dir: 'desc' },
  hooks: { beforeSave: engineOwned('Claim status checks') },
});

defineObject({
  key: 'authorization_request', label: 'Authorization request', plural: 'Authorization requests', group: 'billing', icon: 'audit', numberPrefix: 'AR', hidden: true, phi: true, dateField: 'sent_at',
  description: 'Each electronic request to a plan to approve services (X12 278) and the plan’s answer, kept as sent and received.',
  nameTemplate: '{number} {decision}',
  fields: [
    ref('authorization_id', 'Authorization', 'authorization', { required: true }), ref('member_id', 'Member', 'member'), ref('payer_id', 'Payer', 'payer'), text('source', 'Sent through'), datetime('sent_at', 'Sent', { readOnly: true }),
    text('request_type', 'Request'), text('decision', 'Decision'), text('action_code', 'Certification action code'), text('plan_reference', 'Plan’s authorization number'), num('units_requested', 'Units asked for'), num('units_approved', 'Units approved'),
    date('start_date', 'From'), date('end_date', 'Until'), area('summary', 'What the plan said'), area('request_x12', '278 sent', { readOnly: true, maxLength: 1000000 }), area('response_x12', '278 answer received', { readOnly: true, maxLength: 1000000 }),
  ],
  sections: [{ key: 'main', label: 'Request', columns: 3, fields: ['number', 'authorization_id', 'member_id', 'payer_id', 'source', 'sent_at', 'request_type', 'decision', 'action_code', 'plan_reference', 'units_requested', 'units_approved', 'start_date', 'end_date', 'summary', 'request_x12', 'response_x12'] }],
  listColumns: ['number', 'authorization_id', 'sent_at', 'decision', 'plan_reference', 'units_approved'],
  defaultSort: { field: 'sent_at', dir: 'desc' },
  hooks: { beforeSave: engineOwned('Authorization requests') },
});

definePicklist('bank_deposit_status', 'Deposit match', [o('unmatched', 'Not matched', 'orange'), o('matched', 'Matched to a remittance', 'green', true), o('not_payer', 'Not a payer payment', 'default', true)], true);
defineObject({
  key: 'bank_deposit', label: 'Bank deposit', plural: 'Bank deposits', group: 'billing', icon: 'bank', numberPrefix: 'DEP', hidden: true, dateField: 'deposit_date', stageField: 'status',
  description: 'A credit on the agency’s bank statement, matched to the remittance it pays. Imported from the bank’s file or entered by hand.',
  nameTemplate: '{number} {description}',
  fields: [
    date('deposit_date', 'Date', { required: true }), money('amount', 'Amount', { required: true }), text('description', 'Bank description'), text('reference', 'Trace or reference number', { searchable: true }), text('account', 'Account (last 4)', { maxLength: 4 }),
    text('source', 'Came from'), pick('status', 'Match', 'bank_deposit_status', { default: 'unmatched', required: true }), ref('remittance_id', 'Remittance', 'remittance'), text('match_note', 'How it was matched'), user('matched_by', 'Matched by', { readOnly: true }),
    text('import_key', 'Import key', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'Deposit', columns: 3, fields: ['number', 'deposit_date', 'amount', 'description', 'reference', 'account', 'source', 'status', 'remittance_id', 'match_note', 'matched_by'] }],
  listColumns: ['number', 'deposit_date', 'amount', 'description', 'reference', 'status', 'remittance_id'],
  defaultSort: { field: 'deposit_date', dir: 'desc' },
  hooks: { beforeSave: engineOwned('Bank deposits', ['description']) },
});

// The route register: how each kind of transaction travels to and from each payer, who owns it, and (for an
// electronic route) the onboarding evidence behind it. No field holds a password, and none ever will.
definePicklist('route_transaction', 'Transaction', [o('claims_out', 'Claims out (837)'), o('ack_in', 'Acknowledgments in (999, 277CA)'), o('remit_in', 'Remittance in (835)'), o('claim_status', 'Claim status (276 and 277)'), o('eligibility', 'Eligibility (270 and 271)'), o('authorization', 'Authorization request (278)')], true);
definePicklist('route_type', 'How it travels', [o('portal', 'A person uses the payer’s website'), o('paper', 'Paper'), o('invoice', 'Invoice'), o('direct_edi', 'Direct electronic connection to the payer'), o('clearinghouse', 'Through a clearinghouse')], true);
definePicklist('route_status', 'Route status', [o('draft', 'Not approved', 'default'), o('approved', 'Approved', 'green', true), o('suspended', 'Suspended', 'orange'), o('retired', 'Retired', 'default', true)], true);
defineObject({
  key: 'billing_route', label: 'Route', plural: 'Route register', group: 'billing', icon: 'swap', hidden: true, numberPrefix: 'RT', stageField: 'status',
  description: 'One entry per payer and kind of transaction: how it travels, who owns it, and the evidence that the route is set up.',
  nameField: 'number',
  fields: [
    text('x12_version', 'X12 version', { maxLength: 12, default: '005010' }), text('x12_guide', 'Implementation guide', { maxLength: 20 }),
    ref('payer_id', 'Payer', 'payer', { required: true }), pick('transaction', 'Transaction', 'route_transaction', { required: true }), pick('route_type', 'How it travels', 'route_type', { required: true }),
    pick('status', 'Status', 'route_status', { default: 'draft', required: true, readOnly: true }), user('owner_user_id', 'Owner'), user('backup_user_id', 'Backup'),
    text('clearinghouse_name', 'Clearinghouse', { maxLength: 120 }), json('portal_users', 'People who use the payer’s website', { help: 'Names only. No sign-in name and no password is stored here or anywhere in SupportSync.' }),
    text('enrollment_evidence', 'Enrollment evidence', { maxLength: 500, help: 'For example the payer’s enrollment confirmation and its date.' }), text('agreement_reference', 'Trading partner agreement', { maxLength: 500 }),
    text('test_evidence', 'Test evidence', { maxLength: 500, help: 'For example the payer’s certification letter, or the accepted test file and its date.' }), text('payer_identifiers', 'Identifiers the payer issued', { maxLength: 500 }),
    json('onboarding', 'Onboarding checklist', { readOnly: true }), user('prepared_by', 'Last prepared by', { readOnly: true }), user('approved_by', 'Approved by', { readOnly: true }), datetime('approved_at', 'Approved', { readOnly: true }),
    datetime('last_used_at', 'Last used', { readOnly: true }), text('status_reason', 'Why it was suspended or retired', { maxLength: 300, readOnly: true }), area('notes', 'Notes'),
  ],
  sections: [{ key: 'main', label: 'Route', columns: 2, fields: ['payer_id', 'transaction', 'route_type', 'status', 'owner_user_id', 'backup_user_id', 'clearinghouse_name', 'enrollment_evidence', 'agreement_reference', 'test_evidence', 'payer_identifiers', 'notes'] }],
  listColumns: ['payer_id', 'transaction', 'route_type', 'owner_user_id', 'status', 'last_used_at'],
  defaultSort: { field: 'created_at', dir: 'asc' },
});

defineObject({
  key: 'billing_period', label: 'Billing period', plural: 'Billing periods', group: 'billing', icon: 'calendar', hidden: true, stageField: 'status',
  description: 'A month of billing. Closing it stops payments and adjustments from being posted into it.',
  nameField: 'period',
  fields: [
    text('period', 'Month', { required: true, unique: true, placeholder: '2026-12' }), pick('status', 'Status', 'billing_period_status', { default: 'open', required: true }),
    json('checklist', 'Checklist at close', { readOnly: true }), area('accepted_exceptions', 'Open items accepted at close'), user('closed_by', 'Closed by', { readOnly: true }), datetime('closed_at', 'Closed', { readOnly: true }),
    user('reopened_by', 'Reopened by', { readOnly: true }), datetime('reopened_at', 'Reopened', { readOnly: true }), text('reopen_reason', 'Why it was reopened'),
  ],
  sections: [{ key: 'main', label: 'Period', columns: 3, fields: ['period', 'status', 'closed_by', 'closed_at', 'accepted_exceptions', 'reopened_by', 'reopened_at', 'reopen_reason'] }],
  listColumns: ['period', 'status', 'closed_by', 'closed_at'],
  defaultSort: { field: 'period', dir: 'desc' },
  hooks: { beforeSave: engineOwned('Billing periods', ['accepted_exceptions']) },
});

// ----- Member billing (off unless the agency switches it on; never for a Medi-Cal covered service) -----

defineObject({
  key: 'member_receipt', label: 'Payment receipt', plural: 'Payment receipts', group: 'billing', icon: 'file-text', numberPrefix: 'RCT', hidden: true, phi: true, stageField: 'status', dateField: 'received_on',
  description: 'Money a member paid: who took it, how, and which charges it went to. A receipt can be changed until it is given to the member; after that it is voided, never edited.',
  nameTemplate: '{number}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), date('received_on', 'Date received', { required: true }), money('amount', 'Amount', { required: true }), pick('method', 'Paid by', 'receipt_method', { required: true }),
    text('reference', 'Check or money order number', { maxLength: 60 }), pick('payment_for', 'Payment for', 'receipt_for'), ref('site_id', 'Site', 'site'), user('provider_id', 'Provider'), ref('event_id', 'Appointment', 'calendar_event'),
    user('received_by', 'Taken by', { readOnly: true }), pick('status', 'Status', 'receipt_status', { default: 'open', required: true }), json('applied', 'Applied to', { readOnly: true }), money('unapplied', 'Not applied to a charge', { readOnly: true }),
    datetime('issued_at', 'Given to the member', { readOnly: true }), json('deliveries', 'How it was given', { readOnly: true }), datetime('voided_at', 'Voided', { readOnly: true }), user('voided_by', 'Voided by', { readOnly: true }), text('void_reason', 'Why it was voided', { maxLength: 300 }),
    text('processor_reference', 'Card processor reference', { maxLength: 80, readOnly: true }), area('comment', 'Comment'),
  ],
  sections: [{ key: 'main', label: 'Receipt', columns: 3, fields: ['number', 'member_id', 'received_on', 'amount', 'method', 'reference', 'payment_for', 'site_id', 'provider_id', 'event_id', 'received_by', 'status', 'unapplied', 'issued_at', 'voided_at', 'voided_by', 'void_reason', 'comment'] }],
  listColumns: ['number', 'received_on', 'member_id', 'amount', 'method', 'reference', 'status', 'received_by'],
  defaultSort: { field: 'received_on', dir: 'desc' },
  hooks: { beforeSave: engineOwned('Receipts are made, changed and voided from Member accounts in Billing') },
});

defineObject({
  key: 'till_count', label: 'Till count', plural: 'Till counts', group: 'billing', icon: 'calculator', numberPrefix: 'TILL', hidden: true, stageField: 'status', dateField: 'day',
  description: 'The end-of-day count of cash, checks and money orders one person took, against what their receipts say.',
  nameTemplate: '{number}',
  fields: [
    user('user_id', 'Person', { required: true }), date('day', 'Day', { required: true }), ref('site_id', 'Site', 'site'), pick('status', 'Status', 'till_status', { default: 'closed', required: true }),
    money('expected_cash', 'Cash expected'), money('expected_check', 'Checks expected'), money('expected_money_order', 'Money orders expected'),
    money('counted_cash', 'Cash counted'), money('counted_check', 'Checks counted'), money('counted_money_order', 'Money orders counted'),
    money('difference', 'Difference'), area('explanation', 'Explanation of the difference'), num('receipt_count', 'Receipts'), user('closed_by', 'Closed by', { readOnly: true }), datetime('closed_at', 'Closed', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'Till count', columns: 3, fields: ['number', 'user_id', 'day', 'site_id', 'status', 'expected_cash', 'counted_cash', 'expected_check', 'counted_check', 'expected_money_order', 'counted_money_order', 'difference', 'explanation', 'receipt_count', 'closed_by', 'closed_at'] }],
  listColumns: ['number', 'day', 'user_id', 'expected_cash', 'counted_cash', 'difference', 'status'],
  defaultSort: { field: 'day', dir: 'desc' },
  hooks: { beforeSave: engineOwned('Till counts are made from Member accounts in Billing') },
});

defineObject({
  key: 'member_statement', label: 'Member statement', plural: 'Member statements', group: 'billing', icon: 'file-text', numberPrefix: 'STM', hidden: true, phi: true, stageField: 'status', dateField: 'statement_date',
  description: 'What a member owed on a day, itemized, as it was sent to them. A statement is never changed after it is made; a new one replaces it.',
  nameTemplate: '{number}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), date('statement_date', 'Statement date', { required: true }), date('period_from', 'Activity from'), pick('status', 'Status', 'statement_status', { default: 'ready', required: true }),
    money('balance', 'Balance due'), money('previous_balance', 'Balance on the last statement'), json('content', 'Statement', { readOnly: true }), text('message', 'Message', { maxLength: 600 }), text('run_id', 'Run', { maxLength: 40 }),
    json('deliveries', 'How it was sent', { readOnly: true }), datetime('sent_at', 'First sent', { readOnly: true }), user('made_by', 'Made by', { readOnly: true }), text('cancel_reason', 'Why it was cancelled', { maxLength: 300 }),
  ],
  sections: [{ key: 'main', label: 'Statement', columns: 3, fields: ['number', 'member_id', 'statement_date', 'period_from', 'status', 'balance', 'previous_balance', 'message', 'sent_at', 'made_by', 'cancel_reason'] }],
  listColumns: ['number', 'statement_date', 'member_id', 'balance', 'status', 'sent_at'],
  defaultSort: { field: 'statement_date', dir: 'desc' },
  hooks: { beforeSave: engineOwned('Statements are made and sent from Member accounts in Billing') },
});

defineObject({
  key: 'processor_transaction', label: 'Card or bank payment', plural: 'Card and bank payments', group: 'billing', icon: 'credit-card', numberPrefix: 'PAY', hidden: true, phi: true, stageField: 'status', dateField: 'started_at',
  description: 'One payment through the card processor, from the link or charge to the result. SupportSync keeps the processor\'s reference and a label such as "Visa ending 4242"; it never holds a card or bank account number.',
  nameTemplate: '{number}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), datetime('started_at', 'Started', { required: true }), pick('status', 'Status', 'pay_status', { default: 'pending', required: true }), pick('source', 'Taken', 'pay_source', { required: true }),
    money('amount_due', 'Owed when started'), money('amount', 'Amount', { required: true }), money('posted_amount', 'Posted to the account'), text('processor', 'Processor', { maxLength: 40 }), text('processor_reference', 'Processor reference', { maxLength: 120 }),
    text('method_label', 'Paid with', { maxLength: 80 }), text('link_token', 'Link', { maxLength: 80 }), datetime('link_expires_at', 'Link good until'), ref('receipt_id', 'Receipt', 'member_receipt'), ref('plan_id', 'Payment plan', 'payment_plan'),
    text('failure_reason', 'Why it failed', { maxLength: 300 }), datetime('completed_at', 'Finished'), user('started_by', 'Started by'), text('post_problem', 'Why it is not posted', { maxLength: 300 }),
    pick('refund_status', 'Refund', 'refund_status'), money('refund_amount', 'Refund amount'), money('refunded_amount', 'Refunded so far'), text('refund_reason', 'Why it is refunded', { maxLength: 300 }), user('refund_requested_by', 'Refund asked by'), user('refund_decided_by', 'Refund decided by'), datetime('refund_decided_at', 'Refund decided'), text('refund_reference', 'Processor refund reference', { maxLength: 120 }),
  ],
  sections: [{ key: 'main', label: 'Payment', columns: 3, fields: ['number', 'member_id', 'started_at', 'status', 'source', 'amount_due', 'amount', 'posted_amount', 'processor', 'processor_reference', 'method_label', 'receipt_id', 'failure_reason', 'completed_at', 'started_by', 'post_problem', 'refund_status', 'refund_amount', 'refunded_amount', 'refund_reason', 'refund_requested_by', 'refund_decided_by', 'refund_decided_at', 'refund_reference'] }],
  listColumns: ['number', 'started_at', 'member_id', 'amount', 'status', 'source', 'processor_reference'],
  defaultSort: { field: 'started_at', dir: 'desc' },
  hooks: { beforeSave: engineOwned('Card and bank payments are made from Member accounts in Billing') },
});

defineObject({
  key: 'payment_method', label: 'Card on file', plural: 'Cards on file', group: 'billing', icon: 'credit-card', hidden: true, phi: true,
  description: 'A card or bank account the member agreed to keep on file. Only the processor\'s token and a label are kept, with the consent that was given.',
  nameField: 'label',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), text('label', 'Card', { required: true, maxLength: 80 }), text('processor', 'Processor', { maxLength: 40 }), text('token', 'Processor token', { maxLength: 160 }),
    pick('status', 'Status', 'active_status', { default: 'active' }), datetime('consent_at', 'Consent given', { required: true }), text('consent_how', 'How consent was given', { maxLength: 200 }), area('consent_text', 'What the member agreed to'), user('recorded_by', 'Recorded by'),
    datetime('removed_at', 'Removed'), text('removed_reason', 'Why it was removed', { maxLength: 300 }),
  ],
  sections: [{ key: 'main', label: 'Card on file', columns: 3, fields: ['member_id', 'label', 'processor', 'status', 'consent_at', 'consent_how', 'consent_text', 'recorded_by', 'removed_at', 'removed_reason'] }],
  listColumns: ['member_id', 'label', 'status', 'consent_at'],
  hooks: { beforeSave: engineOwned('Cards on file are added and removed from Member accounts in Billing') },
});

definePicklist('plan_frequency', 'How often', [o('weekly', 'Every week'), o('biweekly', 'Every two weeks'), o('monthly', 'Every month')], true);
definePicklist('plan_status', 'Plan status', [o('active', 'Active', 'green'), o('paused', 'Paused after a failed payment', 'orange'), o('completed', 'Completed', 'default', true), o('cancelled', 'Cancelled', 'default', true)], true);
defineObject({
  key: 'payment_plan', label: 'Payment plan', plural: 'Payment plans', group: 'billing', icon: 'schedule', numberPrefix: 'PLAN', hidden: true, phi: true, stageField: 'status', dateField: 'next_due',
  description: 'A schedule of automatic payments the member agreed to, taken from their card on file until the agreed total is paid.',
  nameTemplate: '{number}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), ref('method_id', 'Card on file', 'payment_method', { required: true }), money('total', 'Total to pay', { required: true }), money('installment', 'Each payment', { required: true }),
    pick('frequency', 'How often', 'plan_frequency', { required: true }), date('start_date', 'First payment', { required: true }), date('next_due', 'Next payment'), money('paid', 'Paid so far', { default: 0 }), num('failed_tries', 'Failed tries in a row', { default: 0 }),
    date('retry_on', 'Next retry'), pick('status', 'Status', 'plan_status', { default: 'active', required: true }), datetime('consent_at', 'Consent given', { required: true }), area('consent_text', 'What the member agreed to'), user('recorded_by', 'Recorded by'), text('end_reason', 'Why it ended', { maxLength: 300 }),
  ],
  sections: [{ key: 'main', label: 'Payment plan', columns: 3, fields: ['number', 'member_id', 'method_id', 'total', 'installment', 'frequency', 'start_date', 'next_due', 'paid', 'failed_tries', 'retry_on', 'status', 'consent_at', 'consent_text', 'recorded_by', 'end_reason'] }],
  listColumns: ['number', 'member_id', 'total', 'paid', 'installment', 'frequency', 'next_due', 'status'],
  hooks: { beforeSave: engineOwned('Payment plans are made and changed from Member accounts in Billing') },
});

// ----- Medicare Part B -----
definePicklist('medicare_scope', 'Enrollment type', [o('agency', 'Group (billing provider)'), o('practitioner', 'Individual practitioner')], true);
definePicklist('medicare_practitioner_type', 'Practitioner type', [o('physician', 'Physician'), o('nurse_practitioner', 'Nurse practitioner'), o('physician_assistant', 'Physician assistant'), o('clinical_nurse_specialist', 'Clinical nurse specialist'), o('nurse_midwife', 'Certified nurse-midwife'),
  o('clinical_psychologist', 'Clinical psychologist'), o('clinical_social_worker', 'Clinical social worker'), o('marriage_family_therapist', 'Marriage and family therapist'), o('mental_health_counselor', 'Mental health counselor'), o('other', 'Other')]);
definePicklist('payer_rule_kind', 'Rule type', [o('telehealth_video', 'Telehealth, video'), o('telehealth_audio', 'Telehealth, audio only'), o('incident_to', 'Incident-to service'), o('abn', 'ABN on file')], true);
definePicklist('abn_option', 'Option selected', [o('1', 'Option 1: receive the service, bill Medicare'), o('2', 'Option 2: receive the service, do not bill Medicare'), o('3', 'Option 3: decline the service')], true);

defineObject({
  key: 'medicare_enrollment', label: 'Medicare enrollment', plural: 'Medicare enrollments', group: 'billing', icon: 'idcard', hidden: true, dateField: 'effective_from',
  description: 'The agency’s and each practitioner’s enrollment with Medicare: the NPI, the provider transaction access number (PTAN), the dates, and the contractor that processes Part B claims (the MAC).',
  nameTemplate: '{ptan} {mac_name}',
  fields: [
    pick('scope', 'Enrollment type', 'medicare_scope', { required: true }), user('user_id', 'Practitioner', { visibleWhen: { field: 'scope', in: ['practitioner'] } }), ref('billing_provider_id', 'Billing provider', 'billing_provider', { visibleWhen: { field: 'scope', in: ['agency'] } }),
    pick('practitioner_type', 'Practitioner type', 'medicare_practitioner_type', { visibleWhen: { field: 'scope', in: ['practitioner'] } }), text('npi', 'Medicare-enrolled NPI', { format: 'npi', required: true }), text('ptan', 'PTAN', { required: true, maxLength: 20 }),
    text('mac_name', 'MAC', { required: true, maxLength: 120 }), text('mac_jurisdiction', 'MAC jurisdiction', { maxLength: 40 }),
    date('effective_from', 'Effective date', { required: true }), date('effective_to', 'End date'), text('evidence', 'Approval letter reference', { maxLength: 300 }), pick('status', 'Status', 'active_status', { default: 'active' }), area('notes', 'Notes'),
  ],
  sections: [{ key: 'main', label: 'Medicare enrollment', columns: 3, fields: ['scope', 'user_id', 'billing_provider_id', 'practitioner_type', 'npi', 'ptan', 'mac_name', 'mac_jurisdiction', 'effective_from', 'effective_to', 'evidence', 'status', 'notes'] }],
  listColumns: ['scope', 'user_id', 'billing_provider_id', 'practitioner_type', 'npi', 'ptan', 'mac_name', 'effective_from', 'effective_to', 'status'],
  hooks: { beforeSave: (_ctx, next, existing) => {
    const v = (k: string) => (next[k] !== undefined ? next[k] : existing?.[k]);
    if (v('scope') === 'practitioner' && !v('user_id')) throw badRequest('Choose the practitioner.');
    if (v('scope') === 'practitioner' && !v('practitioner_type')) throw badRequest('Choose the practitioner’s type; it decides whether they may bill Medicare directly.');
    if (v('effective_to') && String(v('effective_to')) < String(v('effective_from'))) throw badRequest('The last day of enrollment is before the first.');
  } },
});

defineObject({
  key: 'medicare_billing_type', label: 'Medicare billing practitioner type', plural: 'Medicare billing practitioner types', group: 'billing', icon: 'solution', hidden: true, dateField: 'may_bill_from',
  description: 'Practitioner types that may bill Medicare Part B under their own name, with the dates. Kept as dated reference data so a change in the law is entered here, not in the product.',
  nameField: 'practitioner_type',
  fields: [
    pick('practitioner_type', 'Practitioner type', 'medicare_practitioner_type', { required: true }), date('may_bill_from', 'Effective date'), date('may_bill_until', 'End date'),
    text('source', 'Source', { maxLength: 300 }), bool('confirmed', 'Verified'), bool('standard', 'Standard', { readOnly: true }), area('notes', 'Notes'),
  ],
  sections: [{ key: 'main', label: 'Practitioner type', columns: 3, fields: ['practitioner_type', 'may_bill_from', 'may_bill_until', 'source', 'confirmed', 'standard', 'notes'] }],
  listColumns: ['practitioner_type', 'may_bill_from', 'may_bill_until', 'source', 'confirmed'],
});

defineObject({
  key: 'payer_coding_rule', label: 'Payer coding rule', plural: 'Payer coding rules', group: 'billing', icon: 'profile', hidden: true, dateField: 'effective_from',
  description: 'What one payer wants on a claim for telehealth, for a service by supervised auxiliary staff, or when an Advance Beneficiary Notice was signed: the place of service and the modifiers, with their dates and source. Nothing is assumed: a payer with no rule here holds the charge.',
  nameTemplate: '{kind}',
  fields: [
    ref('payer_id', 'Payer', 'payer', { required: true }), pick('kind', 'Rule type', 'payer_rule_kind', { required: true }), pick('place_of_service', 'Place of service', 'place_of_service'), text('modifiers', 'Modifiers', { maxLength: 20 }),
    date('effective_from', 'Effective date', { required: true }), date('effective_to', 'End date'), text('source', 'Source', { required: true, maxLength: 300 }), area('notes', 'Notes'),
  ],
  sections: [{ key: 'main', label: 'Payer coding rule', columns: 3, fields: ['payer_id', 'kind', 'place_of_service', 'modifiers', 'effective_from', 'effective_to', 'source', 'notes'] }],
  listColumns: ['payer_id', 'kind', 'place_of_service', 'modifiers', 'effective_from', 'effective_to', 'source'],
  hooks: { beforeSave: (_ctx, next, existing) => {
    const v = (k: string) => (next[k] !== undefined ? next[k] : existing?.[k]);
    if (v('modifiers') && !/^([A-Z0-9]{2})( [A-Z0-9]{2}){0,3}$/.test(String(v('modifiers')).trim().toUpperCase())) throw badRequest('Modifiers are two characters each, separated by spaces (at most four).');
    if (typeof next.modifiers === 'string') next.modifiers = next.modifiers.trim().toUpperCase();
    if (String(v('kind')).startsWith('telehealth') && !v('place_of_service') && !v('modifiers')) throw badRequest('A telehealth rule needs a place of service, modifiers, or both.');
    if (v('effective_to') && String(v('effective_to')) < String(v('effective_from'))) throw badRequest('The last day is before the first.');
  } },
});

defineObject({
  key: 'abn_notice', label: 'Advance Beneficiary Notice', plural: 'Advance Beneficiary Notices', group: 'billing', icon: 'file-protect', numberPrefix: 'ABN', hidden: true, phi: true, dateField: 'signed_on',
  description: 'The Medicare form (ABN) a member signs before a service Medicare may not pay for. Without it on file the member cannot be billed for that service.',
  nameTemplate: '{number}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), text('service_code', 'Procedure code', { format: 'hcpcs' }), text('service_description', 'Service description', { required: true, maxLength: 300 }),
    text('reason', 'Reason Medicare may not pay', { required: true, maxLength: 300 }), money('estimated_cost', 'Estimated cost'), pick('option_chosen', 'Option selected', 'abn_option', { required: true }),
    date('given_on', 'Date issued', { required: true }), date('signed_on', 'Date signed'), text('signed_by', 'Signed by', { maxLength: 120 }), date('valid_until', 'Valid through'),
    ref('document_id', 'Signed form', 'document'), user('recorded_by', 'Recorded by', { readOnly: true }), area('notes', 'Notes'),
  ],
  sections: [{ key: 'main', label: 'Advance Beneficiary Notice', columns: 3, fields: ['number', 'member_id', 'service_code', 'service_description', 'reason', 'estimated_cost', 'option_chosen', 'given_on', 'signed_on', 'signed_by', 'valid_until', 'document_id', 'recorded_by', 'notes'] }],
  listColumns: ['number', 'member_id', 'service_code', 'service_description', 'option_chosen', 'given_on', 'signed_on', 'valid_until'],
  hooks: { beforeSave: (ctx, next, existing) => {
    const v = (k: string) => (next[k] !== undefined ? next[k] : existing?.[k]);
    if (v('signed_on') && String(v('signed_on')) < String(v('given_on'))) throw badRequest('The notice cannot be signed before it was given.');
    if (v('signed_on') && !v('signed_by')) throw badRequest('Say who signed: the member, or their representative’s name.');
    if (v('valid_until') && v('given_on')) { const limit = new Date(`${v('given_on')}T00:00:00Z`); limit.setUTCFullYear(limit.getUTCFullYear() + 1); if (String(v('valid_until')) > limit.toISOString().slice(0, 10)) throw badRequest('A notice covers at most one year from the day it was given.'); }
    if (!existing && !next.recorded_by) next.recorded_by = ctx.userId;
  } },
});

definePicklist('monthly_family', 'Service', [o('chi', 'Community health integration (CHI)'), o('pin', 'Principal illness navigation (PIN)'), o('pin_ps', 'Principal illness navigation, peer support (PIN-PS)')], true);
definePicklist('consent_form', 'Consent type', [o('verbal', 'Verbal'), o('written', 'Written')], true);
defineObject({
  key: 'monthly_service_setup', label: 'CHI/PIN initiation', plural: 'CHI/PIN initiations', group: 'billing', icon: 'solution', numberPrefix: 'INIT', hidden: true, phi: true, dateField: 'initiating_visit_on',
  description: 'The initiating visit and consent that Medicare community health integration and principal illness navigation services need before the monthly code is billed.',
  nameTemplate: '{number}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), pick('family', 'Service', 'monthly_family', { required: true }), user('practitioner_id', 'Billing practitioner', { required: true }),
    date('initiating_visit_on', 'Initiating visit date', { required: true }), ref('initiating_note_id', 'Initiating visit note', 'note'), date('consent_on', 'Consent date'), pick('consent_form', 'Consent type', 'consent_form'), user('consent_by', 'Consent obtained by'),
    date('end_date', 'End date'), area('notes', 'Notes'),
  ],
  sections: [{ key: 'main', label: 'CHI/PIN initiation', columns: 3, fields: ['number', 'member_id', 'family', 'practitioner_id', 'initiating_visit_on', 'initiating_note_id', 'consent_on', 'consent_form', 'consent_by', 'end_date', 'notes'] }],
  listColumns: ['number', 'member_id', 'family', 'practitioner_id', 'initiating_visit_on', 'consent_on', 'consent_form', 'end_date'],
  hooks: { beforeSave: (_ctx, next, existing) => {
    const v = (k: string) => (next[k] !== undefined ? next[k] : existing?.[k]);
    if (v('consent_on') && !v('consent_form')) throw badRequest('Consent type is required.');
    if (v('end_date') && String(v('end_date')) < String(v('initiating_visit_on'))) throw badRequest('End date is before the initiating visit date.');
  } },
});
