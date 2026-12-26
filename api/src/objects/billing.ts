// Billing: who bills, contracts and rates, charges that come from signed notes, claims, what the
// payer answered, payments and the follow-up work on rejections and denials.
import { isSystemWrite } from './clinical.js';
import { now } from '../lib/clock.js';
import { query } from '../db/client.js';
import { usDay } from '../lib/words.js';
import { badRequest, fieldError } from '../lib/errors.js';
import { defineObject, definePicklist, getObject } from '../platform/registry.js';
import { dayOfValue, stillToCome } from '../lib/agency-date.js';
import { openFor } from '../modules/platform-console/holdings.js';
import { askSourceFor, guardSetup } from './setup-guard.js';
import { rewritten } from '../platform/signed.js';
import { address, addressKeys, area, bool, date, datetime, json, money, multi, num, phone, pick, ref, tags, text, time, user } from './helpers.js';

const o = (value: string, label: string, color?: string, closed?: boolean) => ({ value, label, color, closed });
definePicklist('filing_rule', 'Filing rule', [o('days_from_service', 'A number of days after the date of service'), o('months_after_service_month', 'The end of a number of months after the month of service'), o('months_from_service', 'Months from date of service')], true);
definePicklist('unit_aggregation', 'Units counted', [o('per_contact', 'Each contact separately'), o('day_sum', 'Daily total minutes per member and code')], true);
definePicklist('case_rate_trigger', 'Case rate starts with', [o('first_service', 'The first service of the period'), o('first_in_person', 'The first in-person service'), o('member_reached', 'The first contact in which the member was reached')], true);
definePicklist('overpayment_rule', 'Overpayment return rule', [o('days_from_identified', 'Days after the overpayment was found'), o('days_from_remittance', 'Days after the remittance date'), o('months_from_remittance', 'Months after the remittance date')], true);
definePicklist('payer_category', 'Payer category', [o('medi_cal_plans', 'Medi-Cal plans'), o('medi_cal_state', 'Medi-Cal fee-for-service'), o('medicare', 'Medicare'), o('county', 'County contracts'), o('commercial', 'Commercial plans'), o('grants', 'Grants'), o('self_pay', 'Self-pay')]);
definePicklist('payer_rule_status', 'Rule status', [o('not_configured', 'Not configured', 'default'), o('confirmed', 'Confirmed by plan', 'green'), o('agency_policy', 'Agency policy', 'blue')], true);
definePicklist('payer_rule_staff', 'Staff covered', [o('all', 'Everyone without a full license'), o('associate', 'Associates and trainees'), o('unlicensed', 'Staff without a license')], true);
definePicklist('payer_rule_report', 'Report as', [o('person', 'The person who gave the service'), o('supervisor', 'The supervising practitioner'), o('person_and_supervisor', 'Both, with the supervisor named as supervising'), o('billing_only', 'The billing provider only'), o('hold', 'Nothing: hold the charge'),
  o('both', 'Billing and rendering provider'), o('billing', 'Billing provider only'), o('rendering', 'Rendering provider only'), o('none', 'No taxonomy code'), o('per_15', '15-minute code'), o('per_day_code', 'Per-day code')], true);
definePicklist('same_day_lines', 'Same service twice in a day', [o('separate', 'Separate lines'), o('combined', 'One line with all units')], true);
definePicklist('claim_grouping', 'Claim grouping', [o('member_month', 'One claim per member per month'), o('member_day', 'One claim per member per day'), o('member_authorization', 'One claim per member, authorization and month'), o('per_line', 'One claim per charge')], true);
definePicklist('billing_batch_status', 'Batch status', [o('prepared', 'Prepared', 'default'), o('transmitted', 'Sent', 'blue'), o('acknowledged', 'Acknowledged', 'green', true), o('rejected', 'Rejected', 'red'), o('failed', 'Could not be sent', 'red'), o('test_sent', 'Test file sent', 'gold', true), o('stopped', 'Stopped, not sent', 'orange'), o('simulated', 'Simulated, not sent', 'gold', true), o('cancelled', 'Canceled, not sent', 'default', true)], true);
definePicklist('billing_transport', 'Submission method', [o('partner', 'Payer trading partner connection'), o('download', 'Manual upload'), o('stedi', 'Stedi clearinghouse'), o('sftp', 'Secure file transfer (SFTP)'), o('manual', 'Manual entry or mail')], true);
definePicklist('billing_tx_type', 'Transaction type', [o('payment', 'Payer payment', 'green'), o('adjustment', 'Contractual adjustment'), o('other_adjustment', 'Other adjustment'), o('patient_responsibility', 'Moved to member responsibility'), o('denial', 'Denied amount (still owed)', 'red'), o('write_off', 'Write-off'), o('patient_payment', 'Member payment', 'green'), o('refund', 'Refund'), o('member_credit', 'Member credit not yet applied'), o('interest', 'Interest from payer'), o('provider_adjustment', 'Provider-level adjustment'), o('recoupment', 'Recoupment by payer', 'red'), o('payer_credit', 'Unapplied payer money'), o('payer_refund', 'Refund to payer'), o('opening_balance', 'Opening balance from prior system')], true);
definePicklist('remit_difference', 'Difference on a remittance line', [o('pending', 'Pending', 'gold'), o('underpayment', 'Underpayment', 'orange'), o('posting_error', 'Posting error', 'red')], true);
definePicklist('financial_class', 'Financial class', [o('medicare_cost_sharing', 'Medicare cost sharing'), o('commercial_cost_sharing', 'Commercial plan cost sharing'), o('self_pay', 'Self-pay'), o('sliding_fee', 'Sliding fee')], true);
definePicklist('receipt_method', 'Payment method', [o('cash', 'Cash'), o('check', 'Check'), o('money_order', 'Money order'), o('card', 'Card'), o('bank', 'Bank transfer'), o('other', 'Other')], true);
definePicklist('receipt_status', 'Receipt status', [o('open', 'Not issued', 'gold'), o('issued', 'Issued', 'green'), o('voided', 'Voided', 'default', true)], true);
definePicklist('receipt_for', 'Payment for', [o('copay', 'Copay'), o('balance', 'Balance owed'), o('self_pay', 'Self-pay service'), o('prepayment', 'Payment ahead of a service')], true);
definePicklist('statement_status', 'Statement status', [o('ready', 'Ready to send', 'gold'), o('sent', 'Sent', 'green'), o('cancelled', 'Canceled', 'default', true)], true);
definePicklist('pay_status', 'Payment status', [o('pending', 'Pending member', 'gold'), o('succeeded', 'Paid', 'green'), o('failed', 'Failed', 'red'), o('expired', 'Link expired', 'default', true), o('locked', 'Link closed after wrong answers', 'default', true), o('refunded', 'Refunded', 'default', true), o('partly_refunded', 'Partly refunded', 'orange')], true);
definePicklist('pay_source', 'Source', [o('check_in', 'At check-in'), o('phone', 'By phone'), o('text_link', 'Text-to-pay link'), o('portal', 'Member website'), o('autopay', 'Automatic payment'), o('staff', 'By staff')], true);
definePicklist('refund_status', 'Refund status', [o('requested', 'Pending approval', 'gold'), o('done', 'Refunded', 'green'), o('rejected', 'Not approved', 'default'), o('failed', 'Processor refused', 'red')], true);
definePicklist('till_status', 'Till status', [o('open', 'Open', 'gold'), o('closed', 'Closed', 'green', true)], true);
definePicklist('billing_tx_status', 'Transaction status', [o('posted', 'Posted', 'green'), o('pending_approval', 'Pending approval', 'gold'), o('rejected', 'Not approved', 'default'), o('reversed', 'Reversed', 'default')], true);
definePicklist('write_off_reason', 'Write-off reason', ['Timely filing', 'Small balance', 'Denial upheld', 'Authorization not obtained', 'Not covered', 'Duplicate', 'Payer contract', 'Charity or hardship', 'Bad debt', 'Other']);
// How a follow-up item ended. A denial or underpayment closes only as paid, partly paid, upheld with an approved write-off, or withdrawn with a reason.
definePicklist('work_item_outcome', 'Resolution', [o('paid', 'Paid', 'green'), o('partially_paid', 'Partially paid', 'green'), o('upheld_written_off', 'Denial upheld, write-off approved', 'default'), o('withdrawn', 'Withdrawn', 'default'), o('accepted', 'Corrected and accepted by the payer', 'green'), o('answered', 'The payer answered', 'green'), o('returned', 'Money returned to the payer', 'green')], true);
// Why the money was at risk, chosen by a person when the item closes. Separate from the category the reason code suggested when it opened.
definePicklist('drug_unit', 'Drug unit', [o('F2', 'International unit'), o('GR', 'Gram'), o('ME', 'Milligram'), o('ML', 'Milliliter'), o('UN', 'Unit (each)')], true);
definePicklist('denial_close_cause', 'Root cause', [o('eligibility', 'Eligibility'), o('authorization_missing', 'Authorization missing or exhausted'), o('authorization_number', 'Authorization number wrong'), o('coding_modifier', 'Coding or modifier'), o('units', 'Units'), o('diagnosis', 'Diagnosis'), o('duplicate', 'Duplicate'), o('timely_filing', 'Timely filing'), o('provider_identifiers', 'Provider identifiers or taxonomy'), o('other_coverage', 'Other coverage'), o('documentation', 'Documentation'), o('plan_processing_error', 'Plan processing error'), o('case_rate', 'Covered by case rate'), o('other', 'Other')], true);
definePicklist('overpayment_status', 'Overpayment status', [o('open', 'Open', 'blue'), o('confirmed', 'Amount confirmed', 'gold'), o('notice_sent', 'Notice sent to payer', 'cyan'), o('repaid', 'Returned', 'green', true), o('recouped', 'Recouped', 'green', true), o('closed', 'Closed, nothing owed', 'default', true)], true);
definePicklist('overpayment_cause', 'Overpayment cause', [o('paid_twice', 'Duplicate payment'), 'Paid above contract rate', 'Service corrected or voided', 'Paid by another payer or grant', 'Payer reversal', 'Other']);
definePicklist('edi_file_kind', 'File type', [o('ta1', 'Envelope acknowledgment (TA1)'), o('999', 'File acknowledgment (999)'), o('277ca', 'Claim acknowledgment (277CA)'), o('277', 'Claim status answer (277)'), o('835', 'Electronic remittance (835)')], true);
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
  if (!existing) throw badRequest(`${what} are created from the billing screens, not manually.`);
  const touched = Object.keys(next).filter((k) => !editable.includes(k) && next[k] !== undefined && JSON.stringify(next[k] ?? null) !== JSON.stringify(existing[k] ?? null));
  if (touched.length) throw badRequest(`${what} can’t be edited directly. Use the billing screens so the ledger and history stay correct.`);
};

defineObject({
  key: 'billing_provider', label: 'Billing provider', plural: 'Billing providers', group: 'billing', icon: 'idcard', hidden: true,
  description: 'Legal entity that bills payers',
  nameField: 'legal_name',
  fields: [
    text('legal_name', 'Legal name', { required: true }), text('display_name', 'Display name'), text('npi', 'Billing NPI', { format: 'npi', required: true }),
    text('tax_id', 'Tax ID (EIN)', { format: 'ein', sensitive: true, seenWith: 'billing_provider.edit' }), text('taxonomy', 'Taxonomy code', { maxLength: 10 }), text('medi_cal_provider_id', 'Medi-Cal provider number'), text('ptan', 'Medicare PTAN'), text('clia_number', 'CLIA laboratory number', { maxLength: 10, placeholder: '05D1234567' }),
    ...address(), phone('phone', 'Phone'), ...address('pay_to'), text('contact_name', 'Billing contact'), text('submitter_id', 'Submitter ID (ISA06)'),
    date('effective_from', 'Effective from'), date('effective_to', 'Effective to'), bool('is_default', 'Default'), bool('is_person', 'Individual provider'),
    text('evidence_reference', 'Evidence reference', { readOnly: true }),
    text('change_source', 'Change source', { ...askSourceFor('billing_provider', 'new'), help: 'Required for new billing providers and changes to billing fields. Name the document and page.' }),
  ],
  sections: [
    { key: 'main', label: 'Billing provider', columns: 2, fields: ['legal_name', 'display_name', 'npi', 'tax_id', 'taxonomy', 'medi_cal_provider_id', 'ptan', 'clia_number', 'submitter_id', 'contact_name', 'phone', 'is_default', 'is_person', 'effective_from', 'effective_to', 'evidence_reference', 'change_source'] },
    { key: 'address', label: 'Service address', columns: 2, fields: addressKeys() },
    { key: 'payto', label: 'Pay-to address', columns: 2, collapsed: true, fields: addressKeys('pay_to') },
  ],
  listColumns: ['legal_name', 'npi', 'taxonomy', 'is_default', 'effective_from'],
  hooks: { beforeSave: (ctx, next, existing) => {
    if (typeof next.clia_number === 'string') { next.clia_number = next.clia_number.trim().toUpperCase() || null; if (next.clia_number && !/^\d{2}D\d{7}$/.test(String(next.clia_number))) throw badRequest('A CLIA number has 10 characters: 2 digits, the letter D and 7 digits.'); }
    const v = (k: string) => (next[k] !== undefined ? next[k] : existing?.[k]);
    if (v('effective_from') && v('effective_to') && String(v('effective_to')).slice(0, 10) < String(v('effective_from')).slice(0, 10)) throw badRequest('The end date is before the start date.');
    return guardSetup('billing_provider', { allowCreate: true })(ctx, next, existing);
  } },
});

defineObject({
  key: 'payer_contract', label: 'Payer contract', plural: 'Payer contracts', group: 'billing', icon: 'file-protect', numberPrefix: 'CON',
  description: 'Payer agreement for a program',
  nameField: 'name',
  fields: [
    text('name', 'Contract name', { required: true, searchable: true }), ref('payer_id', 'Payer', 'payer', { required: true }), ref('program_id', 'Program', 'program'), ref('billing_provider_id', 'Billing provider', 'billing_provider'),
    text('contract_reference', 'Contract number'), date('effective_from', 'Effective from', { required: true }), date('effective_to', 'Effective to'), pick('status', 'Status', 'active_status', { default: 'active' }),
    pick('unit_rule', 'Unit rule', 'unit_rule'), text('unit_definition', 'Unit definition', { maxLength: 200 }), pick('unit_aggregation', 'Units counted', 'unit_aggregation', { default: 'per_contact' }), pick('case_rate_trigger', 'Case rate starts with', 'case_rate_trigger'), num('filing_target_days', 'Agency filing target (days)', { min: 1, max: 365 }),
    pick('overpayment_rule', 'Overpayment return rule', 'overpayment_rule'), num('overpayment_days', 'Overpayment return (days)', { min: 1, max: 730 }), num('overpayment_months', 'Overpayment return (months)', { min: 1, max: 36 }),
    num('timely_filing_days', 'Timely filing limit (days)'), num('correction_days', 'Corrected claim limit (days)'), num('dispute_days', 'Dispute limit (days)'), num('expected_payment_days', 'Expected payment (days)'),
    num('correction_months', 'Corrected claim limit (months)', { min: 1, max: 36 }),
    num('dispute_months', 'Dispute limit (months)', { min: 1, max: 36 }), num('appeal_days', 'Provider appeal (days from the decision)', { min: 1, max: 730 }),
    num('dispute_ack_business_days', 'Acknowledgment time (business days)', { min: 1, max: 120 }), num('dispute_decision_business_days', 'Decision time (business days)', { min: 1, max: 365 }),
    pick('eligibility_window', 'An eligibility check covers', 'eligibility_window', { help: 'Empty: the agency’s billing setting.' }), bool('hold_other_coverage', 'Hold when the member has other coverage', { default: false, help: 'Plan rule not confirmed. Off: the charge only warns.' }), bool('auth_required', 'Authorization required'), text('default_diagnosis', 'Default diagnosis code', { format: 'icd10' }), pick('claim_form', 'Claim form', 'claim_form', { default: '837p' }),
    pick('filing_rule', 'Filing rule', 'filing_rule'), num('filing_months', 'Filing limit (months)', { min: 1, max: 36 }),
    json('reduction_tiers', 'Late filing reductions'),
    pick('claim_grouping', 'Claim grouping', 'claim_grouping', { default: 'member_month' }), pick('same_day_lines', 'Same service twice in a day', 'same_day_lines', { default: 'separate' }), num('max_lines_per_claim', 'Maximum lines per claim', { min: 1, max: 999 }), json('invoice_format', 'County invoice format', { readOnly: true }), json('facility_defaults', 'Institutional claim defaults'),
    bool('auth_exempt_outreach', 'Outreach exempt from authorization'), text('claim_filing_indicator', 'Claim filing indicator', { maxLength: 2 }),
    user('billing_owner_id', 'Billing owner'), user('billing_backup_id', 'Billing backup'), bool('terms_confirmed', 'Terms confirmed'), text('confirmation_reference', 'Confirmation source'), text('confirmed_by_name', 'Confirmed by (name at the plan)', { maxLength: 120 }), date('confirmed_on', 'Confirmed on'),
    area('notes', 'Notes'),
  ],
  sections: [
    { key: 'main', label: 'Contract', columns: 2, fields: ['number', 'name', 'payer_id', 'program_id', 'billing_provider_id', 'contract_reference', 'effective_from', 'effective_to', 'status', 'billing_owner_id', 'billing_backup_id'] },
    { key: 'rules', label: 'Billing rules', columns: 2, fields: ['unit_rule', 'unit_definition', 'unit_aggregation', 'case_rate_trigger', 'claim_form', 'claim_grouping', 'same_day_lines', 'max_lines_per_claim', 'facility_defaults', 'claim_filing_indicator', 'auth_required', 'auth_exempt_outreach', 'default_diagnosis', 'timely_filing_days', 'filing_rule', 'filing_months', 'reduction_tiers', 'correction_days', 'correction_months', 'dispute_days', 'dispute_months', 'appeal_days', 'dispute_ack_business_days', 'dispute_decision_business_days', 'overpayment_rule', 'overpayment_days', 'overpayment_months', 'expected_payment_days', 'filing_target_days', 'terms_confirmed', 'confirmed_by_name', 'confirmed_on', 'confirmation_reference', 'notes'] },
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
    if (next.facility_defaults) {
      const { facilityInput } = await import('../modules/billing/facility-input.js');
      const checked = facilityInput.safeParse(next.facility_defaults);
      if (!checked.success) throw badRequest(checked.error.issues[0]?.message ?? 'Check the institutional claim defaults.');
      const { DEFAULT_KEYS } = await import('../modules/billing/facility.js');
      next.facility_defaults = Object.fromEntries(Object.entries(checked.data).filter(([k]) => (DEFAULT_KEYS as readonly string[]).includes(k)));
    }
    return guardSetup('payer_contract', { allowCreate: true })(ctx, next, existing);
  } },
});

defineObject({
  key: 'rate', label: 'Rate', plural: 'Rates', group: 'billing', icon: 'dollar', hidden: true,
  description: 'Contracted payment rate',
  nameTemplate: '{service_code} {modifier_1} {modifier_2} {revenue_code}',
  fields: [
    ref('contract_id', 'Contract', 'payer_contract', { required: true }), text('service_code', 'Procedure code', { format: 'hcpcs', searchable: true }), text('revenue_code', 'Revenue code', { maxLength: 4, searchable: true }),
    text('modifier_1', 'Modifier 1', { maxLength: 2 }), text('modifier_2', 'Modifier 2', { maxLength: 2 }), text('modifier_3', 'Modifier 3', { maxLength: 2 }), text('modifier_4', 'Modifier 4', { maxLength: 2 }),
    text('description', 'Service'), text('service_group', 'Service group', { maxLength: 60 }), pick('staff_classification', 'Staff classification', 'staff_classification'), pick('payment_basis', 'Payment basis', 'payment_basis', { default: 'per_unit', required: true }),
    money('amount', 'Rate', { required: true, min: 0 }), money('charge_amount', 'Charge amount', { min: 0 }), num('max_units_per_day', 'Maximum units per day'), num('max_units_per_month', 'Maximum units per month'),
    date('effective_from', 'Effective from', { required: true }), date('effective_to', 'Effective to'), bool('telehealth', 'Telehealth (GQ)'), bool('outreach', 'Outreach attempt (U8)'), text('contract_clause', 'Contract clause'),
  ],
  sections: [{ key: 'main', label: 'Rate', columns: 3, fields: ['contract_id', 'service_code', 'revenue_code', 'modifier_1', 'modifier_2', 'modifier_3', 'modifier_4', 'description', 'service_group', 'staff_classification', 'payment_basis', 'amount', 'charge_amount', 'max_units_per_day', 'max_units_per_month', 'effective_from', 'effective_to', 'telehealth', 'outreach', 'contract_clause'] }],
  listColumns: ['service_code', 'revenue_code', 'modifier_1', 'modifier_2', 'description', 'staff_classification', 'payment_basis', 'amount', 'effective_from', 'effective_to'],
  hooks: { beforeSave: async (ctx, next, existing) => {
    // A facility service may be priced by its revenue code alone; every other rate has a procedure code.
    const has = (key: string) => (next[key] !== undefined ? next[key] : existing?.[key]);
    if (!has('service_code') && !has('revenue_code')) throw badRequest('A rate needs a procedure code or a revenue code.');
    if (next.revenue_code && !/^\d{4}$/.test(String(next.revenue_code))) throw badRequest('A revenue code has 4 digits.');
    // One service has one rate in a contract on any day, whichever way the rate comes in: a second one for the same days would price the same charge twice.
    const day = (v: unknown) => (v ? (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10) : null);
    const from = day(has('effective_from')); const to = day(has('effective_to')); const same = ['service_code', 'revenue_code', 'modifier_1', 'modifier_2', 'modifier_3', 'modifier_4', 'staff_classification', 'payment_basis', 'service_group'];
    // Ending a rate earlier can make no second rate, and is how two that already stand on the same days are put right.
    const onlyEnds = Boolean(existing) && ![...same, 'contract_id', 'telehealth', 'outreach'].some((k) => next[k] !== undefined && (next[k] ?? null) !== (existing?.[k] ?? null)) && (next.effective_from === undefined || day(next.effective_from) === day(existing?.effective_from))
      && (next.effective_to === undefined || (to !== null && (!day(existing?.effective_to) || to <= day(existing?.effective_to)!)));
    if (from && has('contract_id') && !onlyEnds) {
      const [twin] = await query<{ effective_from: string; effective_to: string | null }>(
        `select to_char(effective_from, 'YYYY-MM-DD') as effective_from, to_char(effective_to, 'YYYY-MM-DD') as effective_to from o_rate where agency_id = $1 and deleted_at is null and contract_id = $2 and id is distinct from $3
            and ${same.map((k, n) => `coalesce(${k}, '') = coalesce($${n + 8}::text, '')`).join(' and ')} and coalesce(telehealth, false) = $4 and coalesce(outreach, false) = $5
            and effective_from <= coalesce($7::date, 'infinity'::date) and coalesce(effective_to, 'infinity'::date) >= $6::date order by effective_from limit 1`,
        [ctx.agencyId, has('contract_id'), existing?.id ?? null, has('telehealth') === true, has('outreach') === true, from, to, ...same.map((k) => (has(k) === undefined || has(k) === null ? null : String(has(k))))]);
      if (twin) throw fieldError('effective_from', `This service already has a rate in this contract from ${usDay(twin.effective_from)}${twin.effective_to ? ` to ${usDay(twin.effective_to)}` : ', with no end'}. End that rate before this one starts, or start this one after it.`);
    }
    return guardSetup('rate', { allowCreate: false })(ctx, next, existing);
  } },
});

defineObject({
  key: 'service_line', label: 'Charge', plural: 'Charges', group: 'billing', icon: 'profile', numberPrefix: 'CHG', phi: true, stageField: 'status', dateField: 'service_date', route: '/billing/charges',
  description: 'Billable service',
  nameTemplate: '{number} {service_code} {revenue_code}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), ref('episode_id', 'Episode', 'episode'), ref('note_id', 'Note', 'note'), ref('outreach_attempt_id', 'Outreach attempt', 'outreach_attempt'), ref('charge_batch_id', 'Charge batch', 'charge_batch', { readOnly: true }), ref('prior_claim_id', 'Corrects prior system claim', 'legacy_claim', { readOnly: true }), text('prior_payer_claim_number', 'Payer number of the prior system claim', { readOnly: true, maxLength: 60 }), ref('payer_id', 'Payer', 'payer'), ref('coverage_id', 'Coverage', 'coverage'),
    ref('contract_id', 'Contract', 'payer_contract'), ref('rate_id', 'Rate', 'rate'), ref('authorization_id', 'Authorization', 'authorization'), ref('program_id', 'Program', 'program'),
    date('service_date', 'Date of service', { required: true }), num('minutes', 'Minutes'), text('service_code', 'Procedure code', { format: 'hcpcs' }), text('revenue_code', 'Revenue code', { maxLength: 4 }), money('non_covered', 'Non-covered charge', { min: 0 }),
    text('modifier_1', 'Modifier 1', { maxLength: 2 }), text('modifier_2', 'Modifier 2', { maxLength: 2 }), text('modifier_3', 'Modifier 3', { maxLength: 2 }), text('modifier_4', 'Modifier 4', { maxLength: 2 }),
    num('units', 'Units', { required: true, min: 0 }), text('unit_rule_used', 'Unit rule used', { readOnly: true }), pick('place_of_service', 'Place of service', 'place_of_service'),
    ...[1, 2, 3, 4].map((i) => text(`diagnosis_${i}`, `Diagnosis ${i}`, { format: 'icd10', restrictedBy: 'restricted_diagnoses' })),
    user('rendering_user_id', 'Rendering staff'), json('funding', 'Funding', { readOnly: true }), pick('cost_code', 'Cost code', 'wf_cost_code'), json('funding_request', 'Funding change', { readOnly: true }), pick('staff_classification', 'Staff classification', 'staff_classification'), text('rendering_npi', 'Rendering NPI', { format: 'npi' }),
    user('supervising_user_id', 'Supervising provider'), ref('referring_provider_id', 'Referring provider', 'contact'), ref('calendar_event_id', 'Appointment', 'calendar_event', { readOnly: true }), text('charge_label', 'Description', { readOnly: true, maxLength: 120 }), text('ndc', 'Drug (NDC)', { readOnly: true, maxLength: 11 }), num('ndc_quantity', 'Drug quantity', { readOnly: true, min: 0 }), pick('ndc_unit', 'Drug unit', 'drug_unit', { readOnly: true }), json('manual_hold', 'Hold', { readOnly: true }), datetime('held_at', 'On hold since', { readOnly: true }), datetime('hold_escalated_at', 'Hold escalated', { readOnly: true }), datetime('approved_at', 'Approved date', { readOnly: true }), user('approved_by', 'Approved by', { readOnly: true }), tags('restricted_diagnoses', 'Restricted diagnosis codes', { readOnly: true }),
    date('service_to', 'Last date of service'), text('line_note', 'Line note', { maxLength: 80 }), pick('claim_form', 'Claim type', 'claim_form'), ref('site_id', 'Site', 'site'), ref('case_rate_line_id', 'Month paid on', 'service_line', { readOnly: true }), text('monthly_key', 'Monthly service', { readOnly: true, maxLength: 40 }),
    bool('self_pay', 'Self-pay', { readOnly: true }), pick('financial_class', 'Financial class', 'financial_class', { readOnly: true }), money('copay_due', 'Copay', { readOnly: true }),
    money('charge', 'Charge', { seenWith: 'rate.view' }), pick('charge_source', 'Charge source', 'charge_source', { readOnly: true }), money('expected', 'Expected payment', { seenWith: 'rate.view' }), money('paid', 'Paid', { seenWith: 'rate.view', readOnly: true, default: 0 }), money('adjusted', 'Adjusted', { seenWith: 'rate.view', readOnly: true, default: 0 }), money('balance', 'Balance', { seenWith: 'rate.view', readOnly: true }),
    pick('status', 'Status', 'line_status', { default: 'ready', required: true }), pick('hold_reason', 'Hold reason', 'hold_reason', { visibleWhen: { field: 'status', in: ['held'] } }), text('hold_detail', 'Hold detail'),
    json('check_results', 'Checks', { readOnly: true }), ref('claim_id', 'Claim', 'claim', { readOnly: true }), date('filing_deadline', 'Filing deadline', { readOnly: true }), num('deadline_alert_stage', 'Filing alert sent', { readOnly: true }),
    pick('check_status', 'Check result', 'check_verdict', { readOnly: true }), tags('hold_reasons', 'All hold reasons', { readOnly: true }), json('overrides', 'Check overrides', { readOnly: true }), text('auth_release', 'Released without authorization', { readOnly: true }),
    bool('is_outreach', 'Outreach attempt'), bool('telehealth', 'Telehealth'), text('service_address', 'Service address', { readOnly: true }), text('contact_method', 'Contact method'), time('start_time', 'Start time'), time('end_time', 'End time'),
    bool('encounter_only', 'Encounter only'), bool('auth_counted', 'Counts against authorization', { readOnly: true }),
    money('allowed', 'Allowed', { seenWith: 'rate.view', readOnly: true }), money('patient_responsibility', 'Member responsibility', { readOnly: true, default: 0 }), money('written_off', 'Written off', { seenWith: 'rate.view', readOnly: true, default: 0 }),
    text('result', 'Payer result', { readOnly: true }), text('non_billable_reason', 'Non-billable reason'), user('non_billable_by', 'Marked not billable by', { readOnly: true }), datetime('non_billable_at', 'Marked not billable on', { readOnly: true }), datetime('voided_at', 'Void date', { readOnly: true }), text('void_reason', 'Void reason', { readOnly: true }),
  ],
  sections: [
    { key: 'main', label: 'Charge', columns: 3, fields: ['number', 'member_id', 'episode_id', 'note_id', 'outreach_attempt_id', 'program_id', 'status', 'hold_reason', 'hold_detail', 'service_date', 'minutes', 'place_of_service'] },
    { key: 'coding', label: 'Coding', columns: 4, fields: ['service_code', 'revenue_code', 'modifier_1', 'modifier_2', 'modifier_3', 'modifier_4', 'units', 'unit_rule_used', 'diagnosis_1', 'diagnosis_2', 'diagnosis_3', 'diagnosis_4', 'ndc', 'ndc_quantity', 'ndc_unit'] },
    { key: 'who', label: 'Payer and provider', columns: 3, fields: ['payer_id', 'coverage_id', 'contract_id', 'rate_id', 'authorization_id', 'rendering_user_id', 'staff_classification', 'rendering_npi', 'referring_provider_id'] },
    { key: 'money', label: 'Amounts', columns: 3, fields: ['charge', 'expected', 'allowed', 'paid', 'adjusted', 'patient_responsibility', 'written_off', 'balance', 'result', 'claim_id', 'filing_deadline'] },
    { key: 'checks', label: 'Checks', columns: 3, collapsed: true, fields: ['check_status', 'hold_reasons', 'auth_release', 'is_outreach', 'telehealth', 'contact_method', 'start_time', 'end_time', 'encounter_only', 'auth_counted', 'non_billable_reason', 'voided_at', 'void_reason'] },
  ],
  listColumns: ['number', 'service_date', 'member_id', 'service_code', 'modifier_1', 'modifier_2', 'units', 'charge', 'payer_id', 'status', 'hold_reason', 'filing_deadline'],
  defaultSort: { field: 'service_date', dir: 'desc' },
  hooks: {
    beforeSave: async (ctx, next, existing) => {
      // Every way to a charge ends here: by hand, from a note, a visit, a month's time or an import. After the last day of billing there is none; a correction keeps its date.
      if ((!existing || changed(next, existing, ['service_date']).length) && next.service_date) { const date = String(next.service_date).slice(0, 10); const [agency] = await ctx.query<{ id: string; status: string; timezone: string; settings: Record<string, unknown> }>(`select id, status, timezone, settings from agency where id = $1`, [ctx.agencyId]); if (!openFor(agency!, 'billing', date)) throw badRequest('Billing ended for your agency before this date of service.'); }
      // A charge is for a service that was given: its day, its last day and its times have passed.
      if (!existing || changed(next, existing, ['service_date', 'service_to', 'start_time', 'end_time']).length) {
        const [zone] = await ctx.query<{ timezone: string }>(`select timezone from agency where id = $1`, [ctx.agencyId]);
        for (const [field, day, time] of [['service_date', next.service_date, next.end_time ?? next.start_time], ['service_to', next.service_to, null]] as const) {
          if (day && stillToCome(zone!.timezone, dayOfValue(zone!.timezone, day)!, time as string | null)) throw fieldError(field, 'This service has not taken place yet. A charge is added after it.');
        }
      }
      if (bySystem(next)) return;
      if (!existing) throw badRequest('Create charges from a signed note or the billing screen.');
      if (['on_claim', 'paid', 'denied', 'written_off'].includes(String(existing.status)) || existing.claim_id) {
        const coded = ['service_code', 'revenue_code', 'non_covered', 'modifier_1', 'modifier_2', 'modifier_3', 'modifier_4', 'units', 'minutes', 'service_date', 'charge', 'expected', 'member_id', 'payer_id', 'diagnosis_1', 'diagnosis_2', 'diagnosis_3', 'diagnosis_4', 'place_of_service', 'authorization_id', 'rendering_npi'];
        if (changed(next, existing, coded).length) throw badRequest('This charge is on a claim. Correct it with a replacement claim instead of editing it.');
      }
      // Status follows the checks; a hold cannot be cleared by typing a new status.
      if (changed(next, existing, ['status', 'hold_reason', 'claim_id']).length) throw badRequest('Scrubbing sets the charge status. Resolve the hold, or mark the charge not billable in the billing queue.');
    },
  },
});

defineObject({
  key: 'claim', label: 'Claim', plural: 'Claims', group: 'billing', icon: 'file-done', numberPrefix: 'CLM', phi: true, stageField: 'status', dateField: 'submitted_at', route: '/billing/claims',
  description: 'Payer bill',
  nameField: 'number',
  fields: [
    date('crossover_forwarded_on', 'Crossover date', { readOnly: true }), text('crossover_note', 'Crossover note', { readOnly: true, maxLength: 300 }),
    ref('member_id', 'Member', 'member', { required: true }), ref('payer_id', 'Payer', 'payer', { required: true }), ref('coverage_id', 'Coverage', 'coverage'), ref('billing_provider_id', 'Billing provider', 'billing_provider'), ref('contract_id', 'Contract', 'payer_contract'),
    pick('form', 'Claim form', 'claim_form', { default: '837p' }), pick('frequency', 'Claim type', 'claim_frequency', { default: '1' }), ref('original_claim_id', 'Original claim', 'claim'), text('prior_payer_claim_number', 'Payer number of the prior system claim', { readOnly: true, maxLength: 60 }), text('payer_claim_number', 'Payer claim number', { searchable: true }), pick('send_by', 'Submission method', 'claim_route'), pick('approved_way', 'Approved submission method', 'claim_route', { readOnly: true }), text('approved_checker', 'Claim checks edition', { readOnly: true, maxLength: 20 }), tags('staff_ids', 'Rendering staff', { readOnly: true }), tags('site_ids', 'Sites', { readOnly: true }), tags('hold_reasons', 'Hold reasons', { readOnly: true }), bool('rebilled', 'Rebilled', { readOnly: true }),
    pick('status', 'Status', 'claim_status', { default: 'draft', required: true }), pick('payer_decision', 'Payer’s decision', 'claim_decision', { readOnly: true }), date('service_from', 'Service from'), date('service_to', 'Service to'),
    text('diagnosis_codes', 'Diagnoses'), text('authorization_number', 'Authorization number'), pick('place_of_service', 'Place of service', 'place_of_service'),
    money('total_charge', 'Total charge', { seenWith: 'rate.view', readOnly: true, default: 0 }), money('total_expected', 'Expected', { seenWith: 'rate.view', readOnly: true, default: 0 }), money('total_paid', 'Paid', { seenWith: 'rate.view', readOnly: true, default: 0 }), money('total_adjusted', 'Adjusted', { seenWith: 'rate.view', readOnly: true, default: 0 }), money('patient_responsibility', 'Member responsibility', { readOnly: true, default: 0 }), money('balance', 'Balance', { seenWith: 'rate.view', readOnly: true, default: 0 }),
    num('line_count', 'Lines', { readOnly: true, default: 0 }), json('scrub_results', 'Scrub results', { readOnly: true }), bool('scrub_passed', 'Scrub passed', { readOnly: true }),
    user('approved_by', 'Approved by', { readOnly: true }), datetime('approved_at', 'Approval date', { readOnly: true }), datetime('submitted_at', 'Date submitted', { readOnly: true }), user('submitted_by', 'Submitted by', { readOnly: true }),
    date('filing_deadline', 'Filing deadline', { readOnly: true }), datetime('adjudicated_at', 'Adjudication date', { readOnly: true }), date('paid_on', 'Payment date', { readOnly: true }), text('batch_id', 'Batch', { readOnly: true }),
    area('notes', 'Notes'),
    user('prepared_by', 'Prepared by', { readOnly: true }), num('payer_rank', 'Payer order', { default: 1, readOnly: true }), ref('primary_claim_id', 'Primary claim', 'claim', { readOnly: true }),
    json('prior_payments', 'Prior payer payments', { readOnly: true }), json('snapshot', 'Approved snapshot', { sealed: 'whole', readOnly: true }), json('snapshot_sources', 'Approved sources', { sealed: 'whole', readOnly: true }), text('rejected_content', 'Rejected content', { readOnly: true }), json('facility', 'Institutional details', { readOnly: true }), json('warnings_acknowledged', 'Acknowledged warnings', { readOnly: true }),
    pick('accident_type', 'Related to', 'claim_accident'), date('accident_date', 'Accident date'), text('accident_state', 'Accident state', { maxLength: 2 }), date('onset_date', 'Illness or injury date'), date('initial_treatment_date', 'First treatment date'), date('unable_from', 'Unable to work from'), date('unable_to', 'Unable to work to'),
    date('admitted_on', 'Hospital admission'), time('admitted_at', 'Admission time'), date('discharged_on', 'Hospital discharge'), time('discharged_at', 'Discharge time'), bool('outside_lab', 'Outside laboratory'), money('outside_lab_amount', 'Outside laboratory charge', { min: 0 }), text('outside_lab_npi', 'Outside laboratory NPI', { maxLength: 10 }), text('referral_number', 'Referral number', { maxLength: 50 }), bool('epsdt', 'EPSDT service', { default: false }), pick('epsdt_referral', 'EPSDT referral', 'claim_epsdt_referral'), pick('special_program', 'Special program', 'claim_special_program'), text('claim_note', 'Note to the payer', { maxLength: 80 }),
    text('claim_period', 'Claim period', { readOnly: true }), multi('tags', 'Tags', 'claim_tag'), bool('worked', 'Worked'), datetime('worked_at', 'Date worked', { readOnly: true }), user('worked_by', 'Worked by', { readOnly: true }), text('last_status', 'Last payer status', { readOnly: true }), text('last_status_source', 'Status source', { readOnly: true }), text('mac_name', 'MAC', { readOnly: true }), datetime('last_status_at', 'Last status check', { readOnly: true }), text('delay_reason', 'Delay reason code', { maxLength: 2 }),
    money('written_off', 'Written off', { seenWith: 'rate.view', readOnly: true, default: 0 }), datetime('voided_at', 'Void date', { readOnly: true }), text('void_reason', 'Void reason', { readOnly: true }),
  ],
  sections: [
    { key: 'main', label: 'Claim', columns: 3, fields: ['number', 'status', 'payer_decision', 'member_id', 'payer_id', 'coverage_id', 'billing_provider_id', 'contract_id', 'form', 'frequency', 'original_claim_id', 'payer_claim_number'] },
    { key: 'service', label: 'Services', columns: 3, fields: ['service_from', 'service_to', 'diagnosis_codes', 'authorization_number', 'place_of_service', 'line_count'] },
    { key: 'money', label: 'Amounts', columns: 3, fields: ['total_charge', 'total_expected', 'total_paid', 'total_adjusted', 'patient_responsibility', 'balance'] },
    { key: 'extra', label: 'Additional information', columns: 3, collapsed: true, fields: ['accident_type', 'accident_date', 'accident_state', 'onset_date', 'initial_treatment_date', 'unable_from', 'unable_to', 'admitted_on', 'admitted_at', 'discharged_on', 'discharged_at', 'outside_lab', 'outside_lab_amount', 'outside_lab_npi', 'referral_number', 'epsdt', 'epsdt_referral', 'special_program', 'claim_note'] },
    { key: 'trail', label: 'History', columns: 3, fields: ['scrub_passed', 'prepared_by', 'approved_by', 'approved_at', 'submitted_by', 'submitted_at', 'filing_deadline', 'adjudicated_at', 'paid_on', 'batch_id', 'payer_rank', 'primary_claim_id', 'claim_period', 'delay_reason', 'written_off', 'voided_at', 'void_reason', 'notes'] },
  ],
  listColumns: ['number', 'member_id', 'payer_id', 'status', 'service_from', 'total_charge', 'total_paid', 'balance', 'submitted_at', 'filing_deadline', 'payer_claim_number'],
  hooks: {
    beforeSave: (_ctx, next, existing) => {
      if (bySystem(next)) return;
      if (!existing) throw badRequest('Claims are built from ready charges on the billing screen.');
      if (changed(next, existing, ['status', 'frequency', 'original_claim_id', 'member_id', 'payer_id', 'coverage_id', 'billing_provider_id', 'contract_id', 'form']).length) throw badRequest('Use the claim’s actions (approve, send, replace, void) to change its status or who it bills.');
      if (existing.status !== 'draft' && changed(next, existing, ['diagnosis_codes', 'authorization_number', 'place_of_service', 'delay_reason', 'service_from', 'service_to', 'accident_type', 'accident_date', 'accident_state', 'onset_date', 'initial_treatment_date', 'unable_from', 'unable_to', 'admitted_on', 'admitted_at', 'discharged_on', 'discharged_at', 'outside_lab', 'outside_lab_amount', 'outside_lab_npi', 'referral_number', 'epsdt', 'epsdt_referral', 'special_program', 'claim_note']).length) throw badRequest('This claim has been approved or sent. Start a replacement to correct it.');
    },
  },
  related: [{ object: 'service_line', field: 'claim_id', label: 'Lines' }, { object: 'claim_submission', field: 'claim_id', label: 'Submissions' }, { object: 'remittance_line', field: 'claim_id', label: 'Payments and adjustments' }, { object: 'work_item', field: 'claim_id', label: 'Follow-up' }, { object: 'claim', field: 'original_claim_id', label: 'Replacements' }, { object: 'claim', field: 'primary_claim_id', label: 'Claims to later payers' }, { object: 'billing_transaction', field: 'claim_id', label: 'Ledger' }],
});

defineObject({
  key: 'claim_submission', label: 'Submission', plural: 'Submissions', group: 'billing', icon: 'send', numberPrefix: 'SUB', hidden: true, phi: true,
  description: 'Claim submission record',
  nameField: 'number',
  fields: [
    text('x12_version', 'X12 version used', { maxLength: 20, readOnly: true }),
    ref('claim_id', 'Claim', 'claim', { required: true }), ref('payer_id', 'Payer', 'payer'), pick('route', 'Submission method', 'claim_route'), pick('status', 'Status', 'submission_status', { default: 'drafted' }),
    text('batch_id', 'Batch'), text('interchange_control', 'Interchange control number'), text('group_control', 'Group control number'), text('file_name', 'File name'), text('file_sha256', 'File hash'),
    area('file_content', 'File content', { sealed: 'file', readOnly: true, wholeFile: true, maxLength: 5000000 }), datetime('sent_at', 'Date sent'), user('sent_by', 'Sent by'),
    datetime('ack_999_at', '999 received date'), text('ack_999_result', '999 result'), datetime('clearinghouse_ack_at', 'Clearinghouse 277CA received date'), text('clearinghouse_ack_result', 'Clearinghouse result'), datetime('ack_277_at', '277CA received date'), text('ack_277_result', '277CA result'), area('errors', 'Payer errors'), json('rejection', 'Reasons for the rejection', { readOnly: true }), text('portal_confirmation', 'Portal confirmation number'), ref('proof_document_id', 'Proof of submission', 'document', { readOnly: true }),
    text('set_control', 'Transaction control number'), pick('transport', 'Submission method', 'billing_transport'), text('idempotency_key', 'Idempotency key', { readOnly: true }), ref('batch_record_id', 'Batch record', 'billing_batch', { readOnly: true }), json('transport_response', 'Transport response', { readOnly: true }),
    date('answered_on', 'Payer answered', { readOnly: true }), user('answered_by', 'Answer recorded by', { readOnly: true }), ref('answer_document_id', 'Payer’s answer', 'document', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'Submission', columns: 3, fields: ['number', 'claim_id', 'payer_id', 'route', 'status', 'batch_id', 'interchange_control', 'group_control', 'file_name', 'file_sha256', 'sent_at', 'sent_by', 'ack_999_at', 'ack_999_result', 'clearinghouse_ack_at', 'clearinghouse_ack_result', 'ack_277_at', 'ack_277_result', 'portal_confirmation', 'set_control', 'transport', 'batch_record_id', 'errors', 'file_content'] }],
  listColumns: ['number', 'claim_id', 'route', 'status', 'sent_at', 'sent_by', 'ack_999_result', 'ack_277_result'],
  hooks: { beforeSave: engineOwned('Submission records', ['portal_confirmation']) },
});

defineObject({
  key: 'remittance', label: 'Remittance', plural: 'Remittances', group: 'billing', icon: 'transaction', numberPrefix: 'RA', stageField: 'status', dateField: 'payment_date', route: '/billing/remittances',
  description: 'Payer payment advice',
  nameTemplate: '{number} {payment_reference}',
  fields: [
    ref('payer_id', 'Payer', 'payer', { required: true }), pick('source', 'Source', 'remit_source', { default: 'manual' }), pick('status', 'Status', 'remit_status', { default: 'new' }),
    date('payment_date', 'Payment date', { required: true }), date('issued_on', 'Remittance date', { readOnly: true }), date('received_on', 'Date received', { readOnly: true }), text('payment_reference', 'Check or EFT number', { searchable: true }), pick('payment_method', 'Payment method', 'payment_method'),
    money('total_paid', 'Total paid', { seenWith: 'rate.view', required: true }), money('posted', 'Posted', { seenWith: 'rate.view', readOnly: true, default: 0 }), money('unposted', 'Unposted', { seenWith: 'rate.view', readOnly: true }),
    date('deposit_date', 'Deposit date'), money('deposit_amount', 'Deposit amount', { seenWith: 'rate.view' }), text('deposit_reference', 'Bank reference'),
    area('raw_835', '835 file', { sealed: 'file', readOnly: true, wholeFile: true, maxLength: 5000000 }), text('file_sha256', 'File hash', { readOnly: true }), area('notes', 'Notes'),
    money('claims_paid', 'Claims paid', { seenWith: 'rate.view', readOnly: true }), money('provider_adjustment_total', 'Provider-level adjustments', { seenWith: 'rate.view', readOnly: true }), money('interest', 'Interest', { seenWith: 'rate.view', readOnly: true }), json('provider_adjustments', 'Provider-level adjustment detail', { readOnly: true }),
    bool('balanced', 'Balanced', { readOnly: true }), json('issues', 'File issues', { readOnly: true }), text('payer_name_on_file', 'Payer name on file', { readOnly: true }), text('payee_npi', 'Payee NPI', { readOnly: true }),
    num('claims_done', 'Claims posted', { readOnly: true }), num('claims_waiting', 'Claims to post', { readOnly: true }), bool('to_post', 'Has unposted payments', { readOnly: true }), tags('roster_months', 'Months on the roster', { readOnly: true }),
  ],
  sections: [
    { key: 'main', label: 'Remittance', columns: 3, fields: ['number', 'payer_id', 'source', 'status', 'payment_date', 'issued_on', 'received_on', 'payment_reference', 'payment_method', 'total_paid', 'claims_paid', 'provider_adjustment_total', 'interest', 'posted', 'unposted', 'claims_done', 'claims_waiting', 'balanced', 'payer_name_on_file', 'payee_npi', 'roster_months'] },
    { key: 'deposit', label: 'Bank deposit', columns: 3, fields: ['deposit_date', 'deposit_amount', 'deposit_reference', 'notes'] },
    { key: 'raw', label: 'File received', columns: 1, collapsed: true, fields: ['raw_835', 'file_sha256'] },
  ],
  listColumns: ['number', 'payer_id', 'payment_date', 'payment_reference', 'total_paid', 'posted', 'unposted', 'claims_done', 'claims_waiting', 'status', 'source'],
  related: [{ object: 'remittance_line', field: 'remittance_id', label: 'Lines' }],
  hooks: { beforeSave: engineOwned('Remittances', ['notes']) },
});

defineObject({
  key: 'remittance_line', label: 'Remittance line', plural: 'Remittance lines', group: 'billing', icon: 'bars', hidden: true, phi: true,
  description: 'Payer decision for one claim line',
  nameTemplate: '{service_code} {paid}',
  fields: [
    ref('remittance_id', 'Remittance', 'remittance', { required: true }), ref('claim_id', 'Claim', 'claim'), ref('service_line_id', 'Charge', 'service_line'), ref('member_id', 'Member', 'member'),
    text('payer_claim_number', 'Payer claim number'), text('claim_status_code', 'Claim status code'), date('service_date', 'Date of service'), text('service_code', 'Procedure code'), text('modifiers', 'Modifiers'),
    num('units_paid', 'Units paid'), money('billed', 'Billed', { seenWith: 'rate.view' }), money('allowed', 'Allowed', { seenWith: 'rate.view' }), money('paid', 'Paid', { seenWith: 'rate.view' }), money('patient_responsibility', 'Member responsibility', { seenWith: 'rate.view' }),
    json('adjustments', 'Adjustments'), text('adjustment_summary', 'Adjustment reasons'), text('remark_codes', 'Remark codes'), bool('posted', 'Posted', { default: false }), bool('is_denial', 'Denied'),
    text('result', 'Result'), money('expected', 'Expected', { seenWith: 'rate.view' }), money('interest', 'Interest', { seenWith: 'rate.view' }), text('line_control', 'Line control number'), text('claim_number_on_file', 'Claim number on file'), text('patient_name', 'Member name on file'),
    bool('is_reversal', 'Reversal'), bool('reversed', 'Reversed', { default: false }), text('match_note', 'Match note'), datetime('posted_at', 'Posted at', { readOnly: true }), user('posted_by', 'Posted by', { readOnly: true }),
    money('difference', 'Difference', { seenWith: 'rate.view', readOnly: true }), pick('difference_kind', 'Difference reason', 'remit_difference', { readOnly: true }), text('comment', 'Comment', { maxLength: 500 }),
  ],
  sections: [{ key: 'main', label: 'Line', columns: 3, fields: ['remittance_id', 'claim_id', 'service_line_id', 'member_id', 'payer_claim_number', 'claim_status_code', 'service_date', 'service_code', 'modifiers', 'units_paid', 'billed', 'allowed', 'paid', 'patient_responsibility', 'adjustment_summary', 'remark_codes', 'posted', 'is_denial', 'result', 'expected', 'interest', 'line_control', 'claim_number_on_file', 'patient_name', 'is_reversal', 'reversed', 'match_note', 'difference', 'difference_kind', 'comment', 'posted_at', 'posted_by'] }],
  listColumns: ['claim_id', 'member_id', 'service_date', 'service_code', 'billed', 'allowed', 'paid', 'adjustment_summary', 'posted', 'is_denial'],
  hooks: { beforeSave: engineOwned('Remittance lines') },
});

defineObject({
  key: 'work_item', label: 'Follow-up item', plural: 'Denials and follow-up', group: 'billing', icon: 'exception', numberPrefix: 'WI', stageField: 'status', dateField: 'deadline', route: '/billing/follow-up',
  description: 'Rejections, denials, underpayments and appeals',
  nameTemplate: '{number} {type}',
  fields: [
    pick('type', 'Type', 'work_item_type', { required: true }), pick('status', 'Status', 'work_item_status', { default: 'open', required: true }), pick('priority', 'Priority', 'priority', { default: 'normal' }),
    ref('claim_id', 'Claim', 'claim', { required: true }), ref('service_line_id', 'Charge', 'service_line'), ref('member_id', 'Member', 'member'), ref('payer_id', 'Payer', 'payer'), ref('remittance_line_id', 'Remittance line', 'remittance_line'),
    text('payer_reason_codes', 'Payer reason codes'), text('payer_reason_text', 'Payer reason'), pick('root_cause', 'Root cause', 'denial_root_cause'), money('amount', 'Amount'),
    date('received_on', 'Date received'), date('notice_on', 'Remittance date', { readOnly: true }), date('deadline', 'Due date'), user('assignee_id', 'Assigned to'), area('action_taken', 'Action taken'), date('follow_up_on', 'Follow-up date'), pick('follow_up_reason', 'Follow-up reason', 'follow_up_reason'),
    area('suggestion', 'Suggested action', { readOnly: true }), ref('submission_id', 'Submission', 'claim_submission'), text('appeal_reference', 'Appeal reference'), money('recovered', 'Recovered'), text('outcome', 'Outcome'), datetime('resolved_at', 'Resolved date', { readOnly: true }),
    pick('outcome_code', 'Resolution', 'work_item_outcome', { readOnly: true }), pick('close_cause', 'Final root cause', 'denial_close_cause', { readOnly: true }), money('overturned', 'Overturned', { readOnly: true, default: 0 }),
    text('deadline_basis', 'Deadline type', { readOnly: true }), num('deadline_alert_stage', 'Deadline alert stage', { readOnly: true, default: 0 }),
    tags('staff_ids', 'Rendering staff', { readOnly: true }), tags('program_ids', 'Programs', { readOnly: true }), text('letter_kind', 'Letter type', { maxLength: 20 }), area('letter_text', 'Letter', { maxLength: 20000 }),
  ],
  sections: [
    { key: 'main', label: 'Follow-up', columns: 3, fields: ['number', 'type', 'status', 'priority', 'claim_id', 'service_line_id', 'member_id', 'payer_id', 'amount', 'assignee_id'] },
    { key: 'reason', label: 'Reason', columns: 2, fields: ['payer_reason_codes', 'payer_reason_text', 'root_cause', 'suggestion', 'received_on', 'notice_on', 'deadline', 'submission_id'] },
    { key: 'work', label: 'Work', columns: 2, fields: ['action_taken', 'follow_up_on', 'follow_up_reason', 'appeal_reference', 'overturned', 'recovered', 'outcome_code', 'close_cause', 'outcome', 'resolved_at'] },
  ],
  listColumns: ['number', 'type', 'status', 'claim_id', 'member_id', 'payer_id', 'payer_reason_codes', 'root_cause', 'amount', 'deadline', 'assignee_id'],
  hooks: {
    beforeSave: (_ctx, next, existing) => {
      const closing = next.status && ['resolved', 'written_off'].includes(String(next.status)) && !['resolved', 'written_off'].includes(String(existing?.status));
      // An item never closes by a plain edit: it needs an outcome, which only the close action (with its checks) or the posting engine sets.
      if (closing && !(next.outcome_code ?? existing?.outcome_code)) throw badRequest('Use “Close with an outcome” to close this item.');
      if (closing) next.resolved_at = now().toISOString();
      if (next.status && !['resolved', 'written_off'].includes(String(next.status)) && existing && ['resolved', 'written_off'].includes(String(existing.status))) { next.outcome_code = null; next.close_cause = null; next.resolved_at = null; }
    },
  },
});

defineObject({
  key: 'denial_playbook', label: 'Denial playbook entry', plural: 'Denial playbook', items: 'Denial playbook entries', group: 'billing', icon: 'read', hidden: true, route: '/billing/playbook',
  description: 'Denial reason guidance',
  nameTemplate: '{reason_code}',
  fields: [
    text('reason_code', 'Reason code', { required: true, maxLength: 5, searchable: true }), ref('payer_id', 'Payer', 'payer'),
    pick('category', 'Category', 'denial_root_cause'), area('action', 'Recommended action', { required: true }), bool('active', 'Active', { default: true }), text('source', 'Source'), text('letter_kind', 'Letter type', { maxLength: 20 }), area('letter', 'Letter', { maxLength: 20000 }),
  ],
  sections: [{ key: 'main', label: 'Playbook entry', columns: 2, fields: ['reason_code', 'payer_id', 'category', 'active', 'action', 'source'] }],
  listColumns: ['reason_code', 'payer_id', 'category', 'action', 'active'],
  hooks: {
    beforeSave: (_ctx, next) => { if (typeof next.reason_code === 'string') next.reason_code = next.reason_code.toUpperCase().replace(/^(CO|PR|OA|PI|CR)[- ]?(?=\d)/, '').trim(); },
  },
});

defineObject({
  key: 'service_code', label: 'Service code', plural: 'Service codes', group: 'billing', icon: 'barcode',
  description: 'Procedure codes and modifiers',
  nameTemplate: '{code} {modifier_1} {modifier_2}',
  fields: [
    text('code', 'Procedure code', { format: 'hcpcs', required: true, searchable: true }), text('revenue_code', 'Revenue code', { maxLength: 4 }), text('modifier_1', 'Modifier 1', { maxLength: 2 }), text('modifier_2', 'Modifier 2', { maxLength: 2 }),
    text('name', 'Service', { required: true, searchable: true }), text('description', 'Official code description', { maxLength: 400 }), text('member_name', 'Name for members', { maxLength: 80 }), text('member_name_es', 'Name for members, Spanish', { maxLength: 80 }), pick('program_type', 'Program type', 'program_type'), pick('service_key', 'Only for the service', 'plan_service'), pick('family_work', 'Only for notes of type', 'family_work'),
    text('unit_basis', 'Published unit'), pick('unit_rule', 'Unit rule', 'unit_rule'), pick('staff_classification', 'Staff classification', 'staff_classification'),
    bool('telehealth', 'Telehealth (GQ)'), bool('outreach', 'Outreach attempt'), bool('amount_required', 'Amount required'), bool('auto_select', 'Auto-select from note'),
    text('source', 'Source'), num('source_page', 'Page'), date('effective_from', 'Effective from'), date('effective_to', 'Effective to'), pick('status', 'Status', 'active_status', { default: 'active' }), bool('standard', 'Published standard', { readOnly: true }),
    ref('variation_payer_id', 'Variation payer', 'payer'),
    text('variation_confirmation', 'Confirmation reference', { maxLength: 300 }), date('variation_confirmed_on', 'Confirmation date'), area('notes', 'Notes'),
  ],
  sections: [{ key: 'main', label: 'Service code', columns: 3, fields: ['code', 'modifier_1', 'modifier_2', 'revenue_code', 'name', 'description', 'member_name', 'member_name_es', 'program_type', 'service_key', 'family_work', 'unit_basis', 'unit_rule', 'staff_classification', 'telehealth', 'outreach', 'amount_required', 'auto_select', 'source', 'source_page', 'effective_from', 'effective_to', 'status', 'standard', 'notes'] },
    { key: 'variation', label: 'Plan-specific variation', columns: 3, fields: ['variation_payer_id', 'variation_confirmation', 'variation_confirmed_on'] }],
  listColumns: ['code', 'modifier_1', 'modifier_2', 'name', 'program_type', 'unit_basis', 'staff_classification', 'telehealth', 'outreach', 'status'],
  defaultSort: { field: 'code', dir: 'asc' },
});

defineObject({
  key: 'billing_batch', label: 'Claim batch', plural: 'Claim batches', group: 'billing', icon: 'container', numberPrefix: 'BAT', hidden: true, phi: true, stageField: 'status', dateField: 'sent_at',
  description: 'Claims sent together',
  nameField: 'number',
  fields: [
    ref('payer_id', 'Payer', 'payer'), pick('route', 'Submission method', 'claim_route'), pick('transport', 'Submission method', 'billing_transport'), pick('status', 'Status', 'billing_batch_status', { default: 'prepared', required: true }),
    num('claim_count', 'Claims', { readOnly: true }), money('total_charge', 'Total charge', { readOnly: true }), text('usage_indicator', 'Usage indicator', { readOnly: true }),
    text('file_name', 'File name', { readOnly: true }), text('file_sha256', 'File hash', { readOnly: true }), area('file_content', 'File', { sealed: 'file', readOnly: true, wholeFile: true, maxLength: 5000000 }), text('interchange_control', 'Interchange control number', { readOnly: true }), text('group_control', 'Group control number', { readOnly: true }),
    text('idempotency_key', 'Idempotency key', { readOnly: true }), datetime('sent_at', 'Date sent', { readOnly: true }), user('sent_by', 'Sent by', { readOnly: true }), text('transport_reference', 'Transport reference', { readOnly: true }), json('transport_response', 'Transport response', { readOnly: true }),
    text('ack_ta1_result', 'Envelope result (TA1)', { readOnly: true }), text('ack_999_result', '999 result', { readOnly: true }), num('accepted_count', 'Claims accepted', { readOnly: true }), num('rejected_count', 'Claims rejected', { readOnly: true }), datetime('sending_since', 'Being sent since', { readOnly: true }), area('error', 'Problem'), area('notes', 'Notes'),
  ],
  sections: [{ key: 'main', label: 'Batch', columns: 3, fields: ['number', 'payer_id', 'route', 'transport', 'status', 'claim_count', 'total_charge', 'usage_indicator', 'file_name', 'file_sha256', 'interchange_control', 'group_control', 'sent_at', 'sent_by', 'transport_reference', 'ack_999_result', 'error', 'notes', 'file_content'] }],
  listColumns: ['number', 'payer_id', 'route', 'transport', 'status', 'claim_count', 'total_charge', 'sent_at', 'sent_by', 'ack_999_result'],
  related: [{ object: 'claim_submission', field: 'batch_record_id', label: 'Claims in this batch' }],
  hooks: { beforeSave: engineOwned('Claim batches', ['notes']) },
});

defineObject({
  key: 'billing_transaction', label: 'Ledger entry', plural: 'Ledger entries', group: 'billing', icon: 'account-book', numberPrefix: 'TX', hidden: true, phi: true, dateField: 'posted_on',
  description: 'Payments, adjustments, write-offs and reversals',
  nameTemplate: '{number} {type}',
  fields: [
    pick('type', 'Type', 'billing_tx_type', { required: true }), pick('status', 'Status', 'billing_tx_status', { default: 'posted', required: true }), money('amount', 'Amount', { seenWith: 'rate.view', required: true }), date('posted_on', 'Posting date', { required: true }),
    ref('claim_id', 'Claim', 'claim'), ref('service_line_id', 'Charge', 'service_line'), ref('member_id', 'Member', 'member'), ref('payer_id', 'Payer', 'payer'), ref('remittance_id', 'Remittance', 'remittance'), ref('remittance_line_id', 'Remittance line', 'remittance_line'),
    text('group_code', 'Group code', { maxLength: 2 }), text('reason_code', 'Reason code', { maxLength: 5 }), text('reason_text', 'Reason'), pick('write_off_reason', 'Write-off reason', 'write_off_reason'), text('reference', 'Payment reference'), text('request_group', 'Request group', { readOnly: true, maxLength: 60 }),
    user('requested_by', 'Requested by', { readOnly: true }), user('approved_by', 'Approved by', { readOnly: true }), datetime('approved_at', 'Approval date', { readOnly: true }), ref('reverses_id', 'Reverses entry', 'billing_transaction', { readOnly: true }), area('notes', 'Notes'),
    ref('opening_id', 'Opening balance', 'billing_transaction', { readOnly: true }), date('origin_on', 'Date in prior system', { readOnly: true }), bool('opening', 'Brought from the prior system', { readOnly: true }), ref('opening_item_id', 'Prior system open item', 'legacy_open_item', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'Ledger entry', columns: 3, fields: ['number', 'type', 'status', 'amount', 'posted_on', 'claim_id', 'service_line_id', 'member_id', 'payer_id', 'remittance_id', 'remittance_line_id', 'group_code', 'reason_code', 'reason_text', 'write_off_reason', 'reference', 'requested_by', 'approved_by', 'approved_at', 'reverses_id', 'opening_id', 'origin_on', 'opening', 'opening_item_id', 'notes'] }],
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
  key: 'overpayment_case', label: 'Overpayment', plural: 'Overpayments', group: 'billing', icon: 'rollback', numberPrefix: 'OVP', phi: true, stageField: 'status', dateField: 'return_by', route: '/billing/overpayments',
  description: 'Payer overpayments to return',
  nameTemplate: '{number}',
  fields: [
    pick('status', 'Status', 'overpayment_status', { default: 'open', required: true }), pick('cause', 'Cause', 'overpayment_cause'), money('amount', 'Amount', { required: true }),
    ref('claim_id', 'Claim', 'claim'), ref('service_line_id', 'Charge', 'service_line'), ref('member_id', 'Member', 'member'), ref('payer_id', 'Payer', 'payer'), ref('remittance_id', 'Remittance', 'remittance'),
    date('identified_on', 'Date identified', { required: true, default: '$today' }), date('return_by', 'Return due date'), user('assignee_id', 'Assigned to'),
    area('reason_sent', 'Return reason'), text('return_method', 'Return method'), date('returned_on', 'Date returned'), text('proof', 'Proof'),
    json('notice_checklist', 'Notice checklist'), user('notice_approved_by', 'Notice approved by', { readOnly: true }), datetime('notice_approved_at', 'Notice approval date', { readOnly: true }), date('last_alert_on', 'Last alert', { readOnly: true }), money('recouped', 'Recouped', { readOnly: true, default: 0 }),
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
        const { overpaymentDue } = await import('../modules/billing/payer-rules.js');
        const own = await overpaymentDue(ctx, { claimId: next.claim_id ?? existing?.claim_id, lineId: next.service_line_id ?? existing?.service_line_id, remittanceId: next.remittance_id ?? existing?.remittance_id, found: String(found).slice(0, 10) });
        if (own) { next.return_by = own; return; }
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
  description: 'Acknowledgment and remittance files',
  nameTemplate: '{number} {kind}',
  fields: [
    pick('kind', 'File type', 'edi_file_kind', { required: true }), text('file_name', 'File name'), text('file_sha256', 'File hash', { readOnly: true }), area('content', 'File', { sealed: 'file', readOnly: true, wholeFile: true, maxLength: 5000000 }),
    datetime('received_at', 'Received', { readOnly: true }), user('imported_by', 'Imported by', { readOnly: true }), text('result', 'Result'), json('summary', 'Findings', { readOnly: true }), num('exception_count', 'Exceptions', { readOnly: true }), json('batch_ids', 'Batches answered', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'File', columns: 3, fields: ['number', 'kind', 'file_name', 'file_sha256', 'received_at', 'imported_by', 'result', 'exception_count', 'content'] }],
  listColumns: ['number', 'kind', 'file_name', 'received_at', 'imported_by', 'result', 'exception_count'],
  hooks: { beforeSave: engineOwned('Payer files') },
});

definePicklist('claim_tag', 'Claim tags', [o('needs_review', 'Needs review', 'gold'), o('waiting_on_plan', 'Pending plan response', 'blue'), o('appeal_candidate', 'Appeal candidate', 'purple'), o('high_dollar', 'High dollar', 'red'), o('call_payer', 'Call the payer', 'cyan')]);
definePicklist('billing_change_status', 'Change request status', [o('pending', 'Pending approval', 'gold'), o('applied', 'Approved and applied', 'green', true), o('rejected', 'Rejected', 'red', true), o('withdrawn', 'Withdrawn', 'default', true)], true);
defineObject({
  key: 'billing_change', label: 'Billing setup change', plural: 'Billing setup changes', group: 'billing', icon: 'audit', numberPrefix: 'BC', hidden: true, stageField: 'status', dateField: 'effective_date',
  description: 'Change to rates, contract terms, billing provider or route',
  nameTemplate: '{number} {summary}',
  fields: [
    text('object_key', 'Record type', { readOnly: true }), text('record_id', 'Record', { readOnly: true }), text('action', 'Change', { readOnly: true }), text('summary', 'Summary', { readOnly: true }),
    json('before', 'Before', { readOnly: true }), json('after', 'After', { readOnly: true }), date('effective_date', 'Effective date', { readOnly: true }),
    ref('source_document_id', 'Source document', 'document', { readOnly: true }), text('source_reference', 'Source reference', { readOnly: true }), json('impact', 'Affected charges', { readOnly: true }),
    pick('status', 'Status', 'billing_change_status', { default: 'pending', required: true }), user('requested_by', 'Requested by', { readOnly: true }), user('decided_by', 'Decided by', { readOnly: true }),
    datetime('decided_at', 'Decision date', { readOnly: true }), text('decision_note', 'Decision note', { readOnly: true }), text('applied_record_id', 'Applied record', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'Change', columns: 3, fields: ['number', 'object_key', 'action', 'summary', 'status', 'effective_date', 'source_reference', 'source_document_id', 'requested_by', 'decided_by', 'decided_at', 'decision_note', 'before', 'after', 'impact'] }],
  listColumns: ['number', 'summary', 'status', 'effective_date', 'requested_by', 'decided_by'],
  defaultSort: { field: 'created_at', dir: 'desc' },
  hooks: { beforeSave: engineOwned('Billing setup changes') },
});

defineObject({
  key: 'fee_schedule_item', label: 'Fee schedule charge', plural: 'Fee schedule', items: 'Fee schedule charges', group: 'billing', icon: 'dollar', hidden: true, dateField: 'effective_from',
  description: 'Agency standard charges',
  nameTemplate: '{service_code} {modifier_1} {amount}',
  fields: [
    text('service_code', 'Code', { required: true, maxLength: 5 }), text('modifier_1', 'Modifier 1', { maxLength: 2 }), text('modifier_2', 'Modifier 2', { maxLength: 2 }), text('modifier_3', 'Modifier 3', { maxLength: 2 }), text('modifier_4', 'Modifier 4', { maxLength: 2 }),
    text('description', 'Description'), money('amount', 'Charge amount', { required: true }), date('effective_from', 'Effective from', { required: true }), date('effective_to', 'Effective to'),
  ],
  sections: [{ key: 'main', label: 'Fee schedule charge', columns: 3, fields: ['service_code', 'modifier_1', 'modifier_2', 'modifier_3', 'modifier_4', 'description', 'amount', 'effective_from', 'effective_to'] }],
  listColumns: ['service_code', 'modifier_1', 'modifier_2', 'amount', 'effective_from', 'effective_to'],
  defaultSort: { field: 'service_code', dir: 'asc' },
  hooks: { beforeSave: guardSetup('fee_schedule_item', { allowCreate: false }) },
});

definePicklist('charge_source', 'Charge source', [o('contract', 'Payer contract'), o('fee_schedule', 'Agency fee schedule'), o('fee_schedule_missing', 'Payer contract (no fee schedule row)', 'orange')], true);
definePicklist('charge_batch_status', 'Charge batch status', [o('open', 'Open', 'blue'), o('closed', 'Closed', 'green', true)], true);
defineObject({
  key: 'charge_batch', label: 'Charge batch', plural: 'Charge batches', group: 'billing', icon: 'inbox', numberPrefix: 'CB', hidden: true, stageField: 'status', dateField: 'batch_date',
  description: 'Daily manual charge entry',
  nameTemplate: '{number} {batch_date}',
  fields: [
    user('user_id', 'Entered by', { readOnly: true }), date('batch_date', 'Batch date', { readOnly: true }), pick('status', 'Status', 'charge_batch_status', { default: 'open', required: true }),
    num('charge_count', 'Charges', { readOnly: true, default: 0 }), money('charge_total', 'Total', { readOnly: true, default: 0 }),
    num('control_count', 'Control count', { readOnly: true }), money('control_total', 'Control total', { readOnly: true }),
    user('closed_by', 'Closed by', { readOnly: true }), datetime('closed_at', 'Closed date', { readOnly: true }), area('note', 'Note'),
  ],
  sections: [{ key: 'main', label: 'Charge batch', columns: 3, fields: ['number', 'user_id', 'batch_date', 'status', 'charge_count', 'charge_total', 'control_count', 'control_total', 'closed_by', 'closed_at', 'note'] }],
  listColumns: ['number', 'batch_date', 'user_id', 'status', 'charge_count', 'charge_total', 'control_count', 'control_total'],
  defaultSort: { field: 'batch_date', dir: 'desc' },
  related: [{ object: 'service_line', field: 'charge_batch_id', label: 'Charges in this batch' }],
  hooks: { beforeSave: engineOwned('Charge batches', ['note']) },
});

defineObject({
  key: 'claim_status_inquiry', label: 'Claim status check', plural: 'Claim status checks', group: 'billing', icon: 'file-search', numberPrefix: 'CSI', hidden: true, phi: true, dateField: 'sent_at',
  description: 'Claim status requests (276/277)',
  nameTemplate: '{number} {summary}',
  fields: [
    ref('claim_id', 'Claim', 'claim', { required: true }), text('source', 'Submission method'), datetime('sent_at', 'Date sent', { readOnly: true }), datetime('answered_at', 'Date answered', { readOnly: true }),
    text('category', 'Status category'), text('status_code', 'Status code'), text('tone', 'Response type'), area('summary', 'Payer response'),
    text('payer_claim_number', 'Payer claim number'), money('paid', 'Paid'), date('adjudicated_on', 'Adjudication date'), date('check_date', 'Check or EFT date'), text('check_number', 'Check or EFT number'),
    area('request_x12', '276 sent', { sealed: 'file', readOnly: true, maxLength: 1000000 }), area('response_x12', '277 received', { sealed: 'file', readOnly: true, maxLength: 1000000 }),
  ],
  sections: [{ key: 'main', label: 'Status check', columns: 3, fields: ['number', 'claim_id', 'source', 'sent_at', 'category', 'status_code', 'summary', 'payer_claim_number', 'paid', 'adjudicated_on', 'check_date', 'check_number', 'request_x12', 'response_x12'] }],
  listColumns: ['number', 'claim_id', 'sent_at', 'category', 'summary'],
  defaultSort: { field: 'sent_at', dir: 'desc' },
  hooks: { beforeSave: engineOwned('Claim status checks') },
});

defineObject({
  key: 'authorization_request', label: 'Authorization request', plural: 'Authorization requests', group: 'billing', icon: 'audit', numberPrefix: 'AR', hidden: true, phi: true, dateField: 'sent_at',
  description: 'Authorization requests (278)',
  nameTemplate: '{number} {decision}',
  fields: [
    ref('authorization_id', 'Authorization', 'authorization', { required: true }), ref('member_id', 'Member', 'member'), ref('payer_id', 'Payer', 'payer'), text('source', 'Submission method'), datetime('sent_at', 'Date sent', { readOnly: true }),
    text('request_type', 'Request type'), text('decision', 'Decision'), text('action_code', 'Certification action code'), text('plan_reference', 'Plan reference'), num('units_requested', 'Units requested'), num('units_approved', 'Units approved'),
    date('start_date', 'Start date'), date('end_date', 'End date'), area('summary', 'Plan response'), area('request_x12', '278 sent', { sealed: 'file', readOnly: true, maxLength: 1000000 }), area('response_x12', '278 received', { sealed: 'file', readOnly: true, maxLength: 1000000 }),
  ],
  sections: [{ key: 'main', label: 'Request', columns: 3, fields: ['number', 'authorization_id', 'member_id', 'payer_id', 'source', 'sent_at', 'request_type', 'decision', 'action_code', 'plan_reference', 'units_requested', 'units_approved', 'start_date', 'end_date', 'summary', 'request_x12', 'response_x12'] }],
  listColumns: ['number', 'authorization_id', 'sent_at', 'decision', 'plan_reference', 'units_approved'],
  defaultSort: { field: 'sent_at', dir: 'desc' },
  hooks: { beforeSave: engineOwned('Authorization requests') },
});

definePicklist('bank_deposit_status', 'Deposit match', [o('unmatched', 'Not matched', 'orange'), o('matched', 'Matched to a remittance', 'green', true), o('not_payer', 'Not a payer payment', 'default', true)], true);
defineObject({
  key: 'bank_deposit', label: 'Bank deposit', plural: 'Bank deposits', group: 'billing', icon: 'bank', numberPrefix: 'DEP', hidden: true, dateField: 'deposit_date', stageField: 'status',
  description: 'Bank deposit',
  nameTemplate: '{number} {description}',
  fields: [
    date('deposit_date', 'Date', { required: true }), money('amount', 'Amount', { required: true }), text('description', 'Bank description'), text('reference', 'Reference number', { searchable: true }), text('account', 'Account (last 4)', { maxLength: 4 }),
    text('source', 'Source'), pick('status', 'Match', 'bank_deposit_status', { default: 'unmatched', required: true }), ref('remittance_id', 'Remittance', 'remittance'), text('match_note', 'Match note'), user('matched_by', 'Matched by', { readOnly: true }),
    text('import_key', 'Import key', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'Deposit', columns: 3, fields: ['number', 'deposit_date', 'amount', 'description', 'reference', 'account', 'source', 'status', 'remittance_id', 'match_note', 'matched_by'] }],
  listColumns: ['number', 'deposit_date', 'amount', 'description', 'reference', 'status', 'remittance_id'],
  defaultSort: { field: 'deposit_date', dir: 'desc' },
  hooks: { beforeSave: engineOwned('Bank deposits', ['description']) },
});

// The route register: how each kind of transaction travels to and from each payer, who owns it, and (for an
// electronic route) the onboarding evidence behind it. No field holds a password, and none ever will.
definePicklist('route_transaction', 'Transaction', [o('claims_out', 'Claims out (837)'), o('ack_in', 'Acknowledgments in (999, 277CA)'), o('remit_in', 'Remittance in (835)'), o('claim_status', 'Claim status (276 and 277)'), o('eligibility', 'Eligibility (270 and 271)'), o('authorization', 'Authorization request (278)'), o('plan_forms', 'Plan forms')], true);
definePicklist('route_type', 'Submission method', [o('portal', 'Payer website (manual)'), o('paper', 'Paper'), o('fax', 'Fax'), o('secure_email', 'Secure email'), o('phone', 'Phone'), o('invoice', 'Invoice'), o('direct_edi', 'Direct electronic connection to the payer'), o('clearinghouse', 'Through a clearinghouse'), o('payer_api', 'Payer’s prior authorization API')], true);
definePicklist('printed_form', 'Printed claim form', [o('not_confirmed', 'Not confirmed', 'orange'), o('accepted', 'Accepted'), o('original_only', 'Original red form only')], true);
// The way of a route to its first real use (PROG-256). It is worked out from what is recorded and kept with its dates; only an activated route sends.
definePicklist('route_stage', 'Step', [o('research', 'Research', 'default'), o('evidence', 'Evidence review', 'blue'), o('mapping', 'Mapping', 'blue'), o('test', 'Test with made-up data', 'blue'), o('acceptance', 'Payer acceptance', 'gold'), o('active', 'Activated', 'green')], true);
definePicklist('route_status', 'Route status', [o('draft', 'Not approved', 'default'), o('approved', 'Approved', 'green', true), o('suspended', 'Suspended', 'orange'), o('retired', 'Retired', 'default', true)], true);
defineObject({
  key: 'billing_route', label: 'Route', plural: 'Route register', items: 'Routes', group: 'billing', icon: 'swap', hidden: true, numberPrefix: 'RT', stageField: 'status',
  description: 'Payer connection by transaction type',
  nameField: 'number',
  fields: [
    text('x12_version', 'X12 version', { maxLength: 12, default: '005010' }), text('x12_guide', 'Implementation guide', { maxLength: 20 }),
    ref('payer_id', 'Payer', 'payer', { required: true }), pick('transaction', 'Transaction', 'route_transaction', { required: true }), pick('route_type', 'Submission method', 'route_type', { required: true }),
    pick('status', 'Status', 'route_status', { default: 'draft', required: true, readOnly: true }), user('owner_user_id', 'Owner'), user('backup_user_id', 'Backup'),
    text('clearinghouse_name', 'Clearinghouse', { maxLength: 120 }), json('portal_users', 'Portal users', { help: 'Names only. No sign-in or password is stored.' }),
    text('enrollment_evidence', 'Enrollment evidence', { maxLength: 500 }), text('agreement_reference', 'Trading partner agreement', { maxLength: 500 }),
    text('acceptance_evidence', 'Plan’s written confirmation', { maxLength: 500, help: 'Location of the plan’s written approval to invoice' }), json('invoice_template', 'Plan invoice template', { readOnly: true }),
    pick('printed_form', 'Printed claim form', 'printed_form', { default: 'not_confirmed' }), text('signature_wording', 'Wording in the signature boxes', { maxLength: 60 }),
    text('test_evidence', 'Test evidence', { maxLength: 500 }), text('destination', 'Address or number', { maxLength: 300 }), text('confirmation_reference', 'Payer’s confirmation', { maxLength: 300 }), date('confirmed_on', 'Confirmed on'), date('starts_on', 'In effect from'), date('ends_on', 'In effect until'), text('payer_identifiers', 'Payer identifiers', { maxLength: 500 }),
    pick('stage', 'Step', 'route_stage', { default: 'research', readOnly: true }), json('stage_log', 'Steps so far', { readOnly: true }),
    pick('enrollment_state', 'Medicare enrollment', 'enrollment_state'), text('registered_npis', 'NPIs registered for Medicare', { maxLength: 500, help: 'Ten digits each, separated by commas. A Medicare check for any other NPI is not sent.' }),
    date('agreement_renews_on', 'Agreement renews on'), bool('data_use_accepted', 'Medicare data-use rule accepted'),
    json('onboarding', 'Onboarding checklist', { readOnly: true }), json('approved_ways', 'Kinds of eligibility check approved', { readOnly: true }), user('prepared_by', 'Last prepared by', { readOnly: true }), user('approved_by', 'Approved by', { readOnly: true }), datetime('approved_at', 'Approval date', { readOnly: true }),
    datetime('last_used_at', 'Last used', { readOnly: true }), text('status_reason', 'Status reason', { maxLength: 300, readOnly: true }), area('notes', 'Notes'),
  ],
  sections: [{ key: 'main', label: 'Route', columns: 2, fields: ['payer_id', 'transaction', 'route_type', 'status', 'owner_user_id', 'backup_user_id', 'clearinghouse_name', 'enrollment_evidence', 'agreement_reference', 'test_evidence', 'payer_identifiers', 'notes'] }],
  listColumns: ['payer_id', 'transaction', 'route_type', 'owner_user_id', 'status', 'last_used_at'],
  defaultSort: { field: 'created_at', dir: 'asc' },
});

defineObject({
  key: 'billing_period', label: 'Billing period', plural: 'Billing periods', group: 'billing', icon: 'calendar', hidden: true, stageField: 'status',
  description: 'Billing month',
  nameField: 'period',
  fields: [
    text('period', 'Month', { required: true, unique: true, placeholder: '2026-12' }), pick('status', 'Status', 'billing_period_status', { default: 'open', required: true }),
    json('checklist', 'Checklist at close', { readOnly: true }), area('accepted_exceptions', 'Accepted exceptions'), user('closed_by', 'Closed by', { readOnly: true }), datetime('closed_at', 'Closed date', { readOnly: true }),
    user('reopened_by', 'Reopened by', { readOnly: true }), datetime('reopened_at', 'Reopened', { readOnly: true }), text('reopen_reason', 'Reopen reason'),
  ],
  sections: [{ key: 'main', label: 'Period', columns: 3, fields: ['period', 'status', 'closed_by', 'closed_at', 'accepted_exceptions', 'reopened_by', 'reopened_at', 'reopen_reason'] }],
  listColumns: ['period', 'status', 'closed_by', 'closed_at'],
  defaultSort: { field: 'period', dir: 'desc' },
  hooks: { beforeSave: engineOwned('Billing periods', ['accepted_exceptions']) },
});

// ----- Member billing (off unless the agency switches it on; never for a Medi-Cal covered service) -----

defineObject({
  key: 'member_receipt', label: 'Payment receipt', plural: 'Payment receipts', group: 'billing', icon: 'file-text', numberPrefix: 'RCT', hidden: true, phi: true, stageField: 'status', dateField: 'received_on',
  description: 'Member payment receipt',
  nameTemplate: '{number}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), date('received_on', 'Date received', { required: true }), money('amount', 'Amount', { required: true }), pick('method', 'Payment method', 'receipt_method', { required: true }),
    text('reference', 'Check or money order number', { maxLength: 60 }), pick('payment_for', 'Payment for', 'receipt_for'), ref('site_id', 'Site', 'site'), user('provider_id', 'Provider'), ref('event_id', 'Appointment', 'calendar_event'),
    user('received_by', 'Received by', { readOnly: true }), pick('status', 'Status', 'receipt_status', { default: 'open', required: true }), json('applied', 'Applied amount', { readOnly: true }), money('unapplied', 'Unapplied credit', { readOnly: true }),
    datetime('issued_at', 'Issued', { readOnly: true }), json('deliveries', 'Delivery', { readOnly: true }), datetime('voided_at', 'Void date', { readOnly: true }), user('voided_by', 'Voided by', { readOnly: true }), text('void_reason', 'Void reason', { maxLength: 300 }),
    text('processor_reference', 'Card processor reference', { maxLength: 80, readOnly: true }), area('comment', 'Comment'),
  ],
  sections: [{ key: 'main', label: 'Receipt', columns: 3, fields: ['number', 'member_id', 'received_on', 'amount', 'method', 'reference', 'payment_for', 'site_id', 'provider_id', 'event_id', 'received_by', 'status', 'unapplied', 'issued_at', 'voided_at', 'voided_by', 'void_reason', 'comment'] }],
  listColumns: ['number', 'received_on', 'member_id', 'amount', 'method', 'reference', 'status', 'received_by'],
  defaultSort: { field: 'received_on', dir: 'desc' },
  hooks: { beforeSave: engineOwned('Receipts are made, changed and voided from Member accounts in Billing') },
});

defineObject({
  key: 'till_count', label: 'Till count', plural: 'Till counts', group: 'billing', icon: 'calculator', numberPrefix: 'TILL', hidden: true, stageField: 'status', dateField: 'day',
  description: 'End-of-day cash count',
  nameTemplate: '{number}',
  fields: [
    user('user_id', 'Cashier', { required: true }), date('day', 'Day', { required: true }), ref('site_id', 'Site', 'site'), pick('status', 'Status', 'till_status', { default: 'closed', required: true }),
    money('expected_cash', 'Cash expected'), money('expected_check', 'Checks expected'), money('expected_money_order', 'Money orders expected'),
    money('counted_cash', 'Cash counted'), money('counted_check', 'Checks counted'), money('counted_money_order', 'Money orders counted'),
    money('difference', 'Variance'), area('explanation', 'Variance explanation'), num('receipt_count', 'Receipts'), user('closed_by', 'Closed by', { readOnly: true }), datetime('closed_at', 'Closed date', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'Till count', columns: 3, fields: ['number', 'user_id', 'day', 'site_id', 'status', 'expected_cash', 'counted_cash', 'expected_check', 'counted_check', 'expected_money_order', 'counted_money_order', 'difference', 'explanation', 'receipt_count', 'closed_by', 'closed_at'] }],
  listColumns: ['number', 'day', 'user_id', 'expected_cash', 'counted_cash', 'difference', 'status'],
  defaultSort: { field: 'day', dir: 'desc' },
  hooks: { beforeSave: engineOwned('Till counts are made from Member accounts in Billing') },
});

defineObject({
  key: 'member_statement', label: 'Member statement', plural: 'Member statements', group: 'billing', icon: 'file-text', numberPrefix: 'STM', hidden: true, phi: true, stageField: 'status', dateField: 'statement_date',
  description: 'Member statement',
  nameTemplate: '{number}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), date('statement_date', 'Statement date', { required: true }), date('period_from', 'Period start'), pick('status', 'Status', 'statement_status', { default: 'ready', required: true }),
    money('balance', 'Balance due'), money('previous_balance', 'Previous balance'), json('content', 'Statement', { readOnly: true }), text('message', 'Message', { maxLength: 600 }), text('run_id', 'Run', { maxLength: 40 }),
    json('deliveries', 'Delivery', { readOnly: true }), datetime('sent_at', 'Date first sent', { readOnly: true }), user('made_by', 'Created by', { readOnly: true }), text('cancel_reason', 'Cancellation reason', { maxLength: 300 }),
  ],
  sections: [{ key: 'main', label: 'Statement', columns: 3, fields: ['number', 'member_id', 'statement_date', 'period_from', 'status', 'balance', 'previous_balance', 'message', 'sent_at', 'made_by', 'cancel_reason'] }],
  listColumns: ['number', 'statement_date', 'member_id', 'balance', 'status', 'sent_at'],
  defaultSort: { field: 'statement_date', dir: 'desc' },
  hooks: { beforeSave: engineOwned('Statements are made and sent from Member accounts in Billing') },
});

defineObject({
  key: 'processor_transaction', label: 'Card or bank payment', plural: 'Card and bank payments', group: 'billing', icon: 'credit-card', numberPrefix: 'PAY', hidden: true, phi: true, stageField: 'status', dateField: 'started_at',
  description: 'Card or bank payment',
  nameTemplate: '{number}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), datetime('started_at', 'Start date', { required: true }), pick('status', 'Status', 'pay_status', { default: 'pending', required: true }), pick('source', 'Source', 'pay_source', { required: true }),
    money('amount_due', 'Amount due'), money('amount', 'Amount', { required: true }), money('posted_amount', 'Posted amount'), text('processor', 'Processor', { maxLength: 40 }), text('processor_reference', 'Processor reference', { maxLength: 120 }),
    text('method_label', 'Payment method', { maxLength: 80 }), text('link_token', 'Link', { maxLength: 80, sensitive: true }), datetime('link_expires_at', 'Link expiration'), num('check_tries', 'Wrong answers on the link', { readOnly: true }), text('check_key', 'Link check', { maxLength: 80, sensitive: true, readOnly: true }), ref('retry_id', 'Tried again as', 'processor_transaction', { readOnly: true }), ref('receipt_id', 'Receipt', 'member_receipt'), ref('plan_id', 'Payment plan', 'payment_plan'),
    text('failure_reason', 'Failure reason', { maxLength: 300 }), datetime('completed_at', 'Completed date'), user('started_by', 'Started by'), text('post_problem', 'Posting issue', { maxLength: 300 }),
    pick('refund_status', 'Refund status', 'refund_status'), money('refund_amount', 'Refund amount'), money('refunded_amount', 'Amount refunded'), text('refund_reason', 'Refund reason', { maxLength: 300 }), user('refund_requested_by', 'Refund requested by'), user('refund_decided_by', 'Refund decided by'), datetime('refund_decided_at', 'Refund decision date'), text('refund_reference', 'Refund reference', { maxLength: 120 }),
  ],
  sections: [{ key: 'main', label: 'Payment', columns: 3, fields: ['number', 'member_id', 'started_at', 'status', 'source', 'amount_due', 'amount', 'posted_amount', 'processor', 'processor_reference', 'method_label', 'receipt_id', 'failure_reason', 'completed_at', 'started_by', 'post_problem', 'refund_status', 'refund_amount', 'refunded_amount', 'refund_reason', 'refund_requested_by', 'refund_decided_by', 'refund_decided_at', 'refund_reference'] }],
  listColumns: ['number', 'started_at', 'member_id', 'amount', 'status', 'source', 'processor_reference'],
  defaultSort: { field: 'started_at', dir: 'desc' },
  hooks: { beforeSave: engineOwned('Card and bank payments are made from Member accounts in Billing') },
});

defineObject({
  key: 'payment_method', label: 'Card on file', plural: 'Cards on file', group: 'billing', icon: 'credit-card', hidden: true, phi: true,
  description: 'Stored payment method',
  nameField: 'label',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), text('label', 'Card', { required: true, maxLength: 80 }), text('processor', 'Processor', { maxLength: 40 }), text('token', 'Processor token', { maxLength: 160 }),
    pick('status', 'Status', 'active_status', { default: 'active' }), datetime('consent_at', 'Consent date', { required: true }), text('consent_how', 'Consent method', { maxLength: 200 }), area('consent_text', 'Consent text'), user('recorded_by', 'Recorded by'),
    datetime('removed_at', 'Removal date'), text('removed_reason', 'Removal reason', { maxLength: 300 }),
  ],
  sections: [{ key: 'main', label: 'Card on file', columns: 3, fields: ['member_id', 'label', 'processor', 'status', 'consent_at', 'consent_how', 'consent_text', 'recorded_by', 'removed_at', 'removed_reason'] }],
  listColumns: ['member_id', 'label', 'status', 'consent_at'],
  hooks: { beforeSave: engineOwned('Cards on file are added and removed from Member accounts in Billing') },
});

definePicklist('plan_frequency', 'Frequency', [o('weekly', 'Every week'), o('biweekly', 'Every two weeks'), o('monthly', 'Every month')], true);
definePicklist('plan_status', 'Plan status', [o('active', 'Active', 'green'), o('paused', 'Paused after a failed payment', 'orange'), o('completed', 'Completed', 'default', true), o('cancelled', 'Canceled', 'default', true)], true);
defineObject({
  key: 'payment_plan', label: 'Payment plan', plural: 'Payment plans', group: 'billing', icon: 'schedule', numberPrefix: 'PLAN', hidden: true, phi: true, stageField: 'status', dateField: 'next_due',
  description: 'Automatic payment schedule',
  nameTemplate: '{number}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), ref('method_id', 'Card on file', 'payment_method', { required: true }), money('total', 'Total', { required: true }), money('installment', 'Installment amount', { required: true }),
    pick('frequency', 'Frequency', 'plan_frequency', { required: true }), date('start_date', 'First payment date', { required: true }), date('next_due', 'Next payment date'), money('paid', 'Amount paid', { default: 0 }), num('failed_tries', 'Consecutive failures', { default: 0 }),
    date('retry_on', 'Retry date'), pick('status', 'Status', 'plan_status', { default: 'active', required: true }), datetime('consent_at', 'Consent date', { required: true }), text('consent_how', 'Consent method', { maxLength: 200 }), area('consent_text', 'Consent text'), user('recorded_by', 'Recorded by'), text('end_reason', 'End reason', { maxLength: 300 }),
  ],
  sections: [{ key: 'main', label: 'Payment plan', columns: 3, fields: ['number', 'member_id', 'method_id', 'total', 'installment', 'frequency', 'start_date', 'next_due', 'paid', 'failed_tries', 'retry_on', 'status', 'consent_at', 'consent_text', 'recorded_by', 'end_reason'] }],
  listColumns: ['number', 'member_id', 'total', 'paid', 'installment', 'frequency', 'next_due', 'status'],
  hooks: { beforeSave: engineOwned('Payment plans are made and changed from Member accounts in Billing') },
});

// Money given back to a member in cash, by check or by bank transfer. A card payment is refunded on its own record.
definePicklist('member_refund_method', 'Refund method', [o('check', 'Check'), o('cash', 'Cash'), o('bank', 'Bank transfer')], true);
definePicklist('member_refund_status', 'Refund status', [o('requested', 'To approve', 'gold'), o('approved', 'To pay', 'gold'), o('sent', 'Refunded', 'green', true), o('returned', 'Not approved', 'default', true), o('withdrawn', 'Withdrawn', 'default', true)], true);
defineObject({
  key: 'member_refund', label: 'Member refund', plural: 'Member refunds', group: 'billing', icon: 'dollar', numberPrefix: 'MRF', hidden: true, phi: true, stageField: 'status',
  description: 'Money given back to a member',
  nameTemplate: '{number}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), money('amount', 'Amount', { required: true }), pick('method', 'Refund method', 'member_refund_method', { required: true }), text('reason', 'Reason', { required: true, maxLength: 300 }), pick('status', 'Status', 'member_refund_status', { default: 'requested', required: true }),
    user('requested_by', 'Requested by', { readOnly: true }), user('decided_by', 'Decided by', { readOnly: true }), datetime('decided_at', 'Decision date', { readOnly: true }), text('decision_note', 'Decision note', { maxLength: 300 }), date('sent_on', 'Date paid'), user('sent_by', 'Paid by', { readOnly: true }), text('proof', 'Proof', { maxLength: 300 }),
  ],
  sections: [{ key: 'main', label: 'Refund', columns: 3, fields: ['number', 'member_id', 'amount', 'method', 'reason', 'status', 'requested_by', 'decided_by', 'decided_at', 'decision_note', 'sent_on', 'sent_by', 'proof'] }],
  listColumns: ['number', 'member_id', 'amount', 'method', 'status', 'sent_on'],
  defaultSort: { field: 'number', dir: 'desc' },
  hooks: { beforeSave: engineOwned('Refunds are asked for and paid from Member accounts in Billing') },
});

// Sliding fees: the agency's scales, and what each member was found to pay.
definePicklist('sliding_pays', 'Member pays', [o('percent', 'Percent of the charge'), o('flat', 'Flat fee')], true);
definePicklist('income_period', 'Income period', [o('year', 'A year'), o('month', 'A month'), o('two_weeks', 'Two weeks'), o('week', 'A week')], true);
defineObject({
  key: 'sliding_fee_scale', label: 'Sliding fee scale', plural: 'Sliding fee scales', group: 'billing', icon: 'percentage', hidden: true, dateField: 'effective_from',
  description: 'Sliding fee scale by income and household size',
  nameField: 'name',
  fields: [
    text('name', 'Name', { required: true, maxLength: 80 }), date('effective_from', 'First day', { required: true }), date('effective_to', 'Last day'), money('income_one', 'Guideline for one person', { required: true }), money('income_more', 'Each further person', { required: true }),
    text('source', 'Source of the guideline', { required: true, maxLength: 200 }), num('valid_months', 'Fee valid for (months)', { required: true }), json('bands', 'Income bands', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'Scale', columns: 3, fields: ['name', 'effective_from', 'effective_to', 'income_one', 'income_more', 'source', 'valid_months'] }],
  listColumns: ['name', 'effective_from', 'effective_to', 'source'],
  defaultSort: { field: 'effective_from', dir: 'desc' },
  hooks: { beforeSave: engineOwned('Sliding fee scales are changed in Billing setup') },
});
defineObject({
  key: 'sliding_fee_grant', label: 'Sliding fee', plural: 'Sliding fees', group: 'billing', icon: 'percentage', numberPrefix: 'SF', hidden: true, phi: true, dateField: 'starts_on',
  description: 'What a member pays on the sliding fee scale',
  nameTemplate: '{number}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), ref('scale_id', 'Scale', 'sliding_fee_scale', { required: true }), num('household_size', 'Household size', { required: true }), money('income', 'Household income', { required: true, sensitive: true }), pick('income_period', 'Income period', 'income_period', { required: true }),
    money('annual_income', 'Yearly income', { sensitive: true, readOnly: true }), num('guideline_percent', 'Percent of the poverty guideline', { readOnly: true }), pick('pays', 'Member pays', 'sliding_pays', { readOnly: true }), num('pays_value', 'Percent or fee', { readOnly: true }),
    ref('proof_id', 'Proof of income', 'document'), text('no_proof_reason', 'Reason for no proof of income', { maxLength: 300 }), date('starts_on', 'First day', { required: true }), date('expires_on', 'Last day', { required: true }), text('end_reason', 'End reason', { maxLength: 300 }), user('recorded_by', 'Recorded by', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'Sliding fee', columns: 3, fields: ['number', 'member_id', 'scale_id', 'household_size', 'income', 'income_period', 'annual_income', 'guideline_percent', 'pays', 'pays_value', 'proof_id', 'no_proof_reason', 'starts_on', 'expires_on', 'end_reason', 'recorded_by'] }],
  listColumns: ['number', 'member_id', 'scale_id', 'pays', 'pays_value', 'starts_on', 'expires_on'],
  defaultSort: { field: 'starts_on', dir: 'desc' },
  hooks: { beforeSave: engineOwned('Sliding fees are set from Member accounts in Billing') },
});

// ----- Medicare Part B -----
definePicklist('medicare_scope', 'Enrollment type', [o('agency', 'Group (billing provider)'), o('practitioner', 'Individual practitioner')], true);
definePicklist('medicare_practitioner_type', 'Practitioner type', [o('physician', 'Physician'), o('nurse_practitioner', 'Nurse practitioner'), o('physician_assistant', 'Physician assistant'), o('clinical_nurse_specialist', 'Clinical nurse specialist'), o('nurse_midwife', 'Certified nurse-midwife'),
  o('clinical_psychologist', 'Clinical psychologist'), o('clinical_social_worker', 'Clinical social worker'), o('marriage_family_therapist', 'Marriage and family therapist'), o('mental_health_counselor', 'Mental health counselor'), o('other', 'Other')]);
definePicklist('payer_rule_kind', 'Rule type', [o('telehealth_video', 'Telehealth, video'), o('telehealth_audio', 'Telehealth, audio only'), o('incident_to', 'Service under supervision'), o('abn', 'ABN on file'),
  o('required_modifier', 'Required modifier'), o('rendering_provider', 'Provider reported on the line'), o('no_npi', 'Staff without an NPI'), o('taxonomy', 'Taxonomy code'), o('place_of_service', 'Place of service'), o('code_choice', 'Community Supports code'),
  o('referring_provider', 'Referring provider required'), o('filing_alert', 'Warning before the filing deadline'), o('no_response', 'No answer to a claim')], true);
definePicklist('abn_option', 'Option selected', [o('1', 'Option 1: receive the service, bill Medicare'), o('2', 'Option 2: receive the service, do not bill Medicare'), o('3', 'Option 3: decline the service')], true);

defineObject({
  key: 'medicare_enrollment', label: 'Medicare enrollment', plural: 'Medicare enrollments', group: 'billing', icon: 'idcard', hidden: true, dateField: 'effective_from',
  description: 'Medicare enrollment',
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
    if (v('scope') === 'practitioner' && !v('practitioner_type')) throw badRequest('Practitioner type determines whether they can bill Medicare directly.');
    if (v('effective_to') && String(v('effective_to')) < String(v('effective_from'))) throw badRequest('The last day of enrollment is before the first.');
  } },
});

defineObject({
  key: 'medicare_mac', label: 'Medicare contractor', plural: 'Medicare contractors', group: 'billing', icon: 'bank', hidden: true, dateField: 'effective_from',
  description: 'Which MAC takes the claims of a service location, and the IDs its files need',
  nameField: 'name',
  fields: [
    text('name', 'MAC', { required: true, maxLength: 60, searchable: true }), text('jurisdiction', 'Jurisdiction', { maxLength: 40 }), ref('payer_id', 'Payer', 'payer', { required: true }), text('state', 'State', { required: true, maxLength: 2 }), multi('counties', 'Counties', 'county_ca', { help: 'Empty: the whole state.' }),
    text('payer_identifier', 'Payer ID', { required: true, maxLength: 80 }), text('receiver_id', 'Receiver ID', { required: true, maxLength: 15 }), text('source', 'Companion guide', { required: true, maxLength: 300 }), date('source_date', 'Companion guide date', { required: true }),
    date('effective_from', 'Effective date', { required: true }), date('effective_to', 'End date'), pick('status', 'Status', 'active_status', { default: 'active' }),
  ],
  sections: [{ key: 'main', label: 'Medicare contractor', columns: 2, fields: ['name', 'jurisdiction', 'payer_id', 'status', 'state', 'counties', 'payer_identifier', 'receiver_id', 'source', 'source_date', 'effective_from', 'effective_to'] }],
  listColumns: ['name', 'state', 'counties', 'payer_identifier', 'receiver_id', 'effective_from', 'effective_to', 'status'],
  hooks: { beforeSave: async (ctx, next, existing) => {
    const v = (k: string) => (next[k] !== undefined ? next[k] : existing?.[k]); if (typeof next.state === 'string') next.state = next.state.trim().toUpperCase();
    if (v('effective_to') && String(v('effective_to')) < String(v('effective_from'))) throw fieldError('effective_to', 'End date is before the effective date.');
    await (await import('../modules/billing/medicare-mac.js')).checkMac(ctx.agencyId, { id: existing?.id ?? null, payer_id: v('payer_id'), state: String(v('state') ?? ''), counties: (v('counties') ?? []) as string[], effective_from: v('effective_from'), effective_to: v('effective_to') ?? null, status: v('status') ?? 'active' });
  } },
});

defineObject({
  key: 'medicare_billing_type', label: 'Medicare billing practitioner type', plural: 'Medicare billing practitioner types', group: 'billing', icon: 'solution', hidden: true, dateField: 'may_bill_from',
  description: 'Medicare billing practitioner types',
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
  description: 'How a payer wants services reported, with who confirmed it',
  nameTemplate: '{kind}',
  fields: [
    ref('payer_id', 'Payer', 'payer', { required: true }), pick('kind', 'Rule type', 'payer_rule_kind', { required: true }), pick('place_of_service', 'Place of service', 'place_of_service'), text('modifiers', 'Modifiers', { maxLength: 20 }),
    ref('contract_id', 'Contract', 'payer_contract'), pick('report_as', 'Report as', 'payer_rule_report'), text('service_code', 'Procedure code', { format: 'hcpcs' }), pick('contact_method', 'Contact method', 'outreach_method'), pick('applies_to', 'Applies to', 'payer_rule_staff'), num('days', 'Days', { min: 1, max: 365 }),
    pick('status', 'Status', 'payer_rule_status'), text('confirmed_by_name', 'Confirmed by (name at the plan)', { maxLength: 120 }), date('confirmed_on', 'Confirmed on'),
    date('effective_from', 'Effective date', { required: true }), date('effective_to', 'End date'), text('source', 'Source', { maxLength: 300 }), area('notes', 'Notes'),
  ],
  sections: [{ key: 'main', label: 'Payer coding rule', columns: 3, fields: ['payer_id', 'contract_id', 'kind', 'report_as', 'service_code', 'contact_method', 'applies_to', 'days', 'place_of_service', 'modifiers', 'status', 'confirmed_by_name', 'confirmed_on', 'effective_from', 'effective_to', 'source', 'notes'] }],
  listColumns: ['payer_id', 'kind', 'report_as', 'place_of_service', 'modifiers', 'status', 'effective_from', 'effective_to', 'source'],
  hooks: { beforeSave: (_ctx, next, existing) => {
    const v = (k: string) => (next[k] !== undefined ? next[k] : existing?.[k]);
    if (v('modifiers') && !/^([A-Z0-9]{2})( [A-Z0-9]{2}){0,3}$/.test(String(v('modifiers')).trim().toUpperCase())) throw badRequest('Modifiers are two characters each, separated by spaces (at most four).');
    if (typeof next.modifiers === 'string') next.modifiers = next.modifiers.trim().toUpperCase();
    // A rule with a source and no status is the agency's own; one without a source is only a note that the question is open.
    if (!v('status')) next.status = String(v('source') ?? '').trim() ? 'agency_policy' : 'not_configured';
    const status = String(v('status')); const kind = String(v('kind'));
    if (status !== 'not_configured') {
      if (!String(v('source') ?? '').trim()) throw badRequest('Source is required.');
      // “Confirmed by plan” names who said it, when, and the document (BILL-020).
      if (status === 'confirmed' && (!String(v('confirmed_by_name') ?? '').trim() || !v('confirmed_on'))) throw badRequest('A rule confirmed by the plan needs the name of the person at the plan and the date.');
      if (kind.startsWith('telehealth') && !v('place_of_service') && !v('modifiers')) throw badRequest('A telehealth rule needs a place of service, modifiers, or both.');
      if (kind === 'required_modifier' && !v('modifiers')) throw badRequest('Modifiers is required.');
      if (['filing_alert', 'no_response'].includes(kind) && !(Number(v('days')) > 0)) throw badRequest('Days is required.');
      if (kind === 'place_of_service' && (!v('place_of_service') || !v('contact_method'))) throw badRequest('A place of service rule needs the contact method and the place of service.');
      const allowed: Record<string, string[]> = { rendering_provider: ['person', 'billing_only'], no_npi: ['billing_only', 'supervisor', 'hold'], taxonomy: ['both', 'billing', 'rendering', 'none'], code_choice: ['per_15', 'per_day_code'], incident_to: ['person', 'supervisor', 'person_and_supervisor'] };
      if (allowed[kind] && (v('report_as') || kind !== 'incident_to') && !allowed[kind].includes(String(v('report_as') ?? ''))) throw badRequest('Choose what is reported for this rule.');
    }
    if (v('effective_to') && String(v('effective_to')) < String(v('effective_from'))) throw badRequest('The last day is before the first.');
  } },
});

defineObject({
  key: 'abn_notice', label: 'Advance Beneficiary Notice', plural: 'Advance Beneficiary Notices', group: 'billing', icon: 'file-protect', numberPrefix: 'ABN', hidden: true, phi: true, dateField: 'signed_on',
  description: 'Advance Beneficiary Notice',
  nameTemplate: '{number}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), text('service_code', 'Procedure code', { format: 'hcpcs' }), text('service_description', 'Service description', { required: true, maxLength: 300 }),
    text('reason', 'Expected denial reason', { required: true, maxLength: 300 }), money('estimated_cost', 'Estimated cost'), pick('option_chosen', 'Option selected', 'abn_option', { required: true }),
    date('given_on', 'Date issued', { required: true }), date('signed_on', 'Date signed'), text('signed_by', 'Signed by', { maxLength: 120 }), date('valid_until', 'Valid through'),
    ref('document_id', 'Signed form', 'document'), user('recorded_by', 'Recorded by', { readOnly: true }), area('notes', 'Notes'),
  ],
  sections: [{ key: 'main', label: 'Advance Beneficiary Notice', columns: 3, fields: ['number', 'member_id', 'service_code', 'service_description', 'reason', 'estimated_cost', 'option_chosen', 'given_on', 'signed_on', 'signed_by', 'valid_until', 'document_id', 'recorded_by', 'notes'] }],
  listColumns: ['number', 'member_id', 'service_code', 'service_description', 'option_chosen', 'given_on', 'signed_on', 'valid_until'],
  hooks: { beforeDelete: (_ctx, raw) => { if (raw.signed_on) throw badRequest('Signed notices can’t be deleted. Record a new notice.'); }, beforeSave: (ctx, next, existing) => {
    if (existing?.signed_on && !isSystemWrite(next) && rewritten(next, existing, (k) => ['notes', 'owner_id', 'sensitive_tags', 'recorded_by'].includes(k), ['document_id', 'valid_until']).length) throw badRequest('This notice is signed and cannot be changed. Record a new notice.');
    const v = (k: string) => (next[k] !== undefined ? next[k] : existing?.[k]);
    if (v('signed_on') && String(v('signed_on')) < String(v('given_on'))) throw badRequest('The notice cannot be signed before it was given.');
    if (v('signed_on') && !v('signed_by')) throw badRequest('Enter who signed: the member, or their representative’s name.');
    if (v('valid_until') && v('given_on')) { const limit = new Date(`${v('given_on')}T00:00:00Z`); limit.setUTCFullYear(limit.getUTCFullYear() + 1); if (String(v('valid_until')) > limit.toISOString().slice(0, 10)) throw badRequest('A notice covers at most one year from the day it was given.'); }
    if (!existing && !next.recorded_by) next.recorded_by = ctx.userId;
  } },
});

definePicklist('monthly_family', 'Service', [o('chi', 'Community health integration (CHI)'), o('pin', 'Principal illness navigation (PIN)'), o('pin_ps', 'Principal illness navigation, peer support (PIN-PS)')], true);
definePicklist('consent_form', 'Consent type', [o('verbal', 'Verbal'), o('written', 'Written')], true);
defineObject({
  key: 'monthly_service_setup', label: 'CHI/PIN initiation', plural: 'CHI/PIN initiations', group: 'billing', icon: 'solution', numberPrefix: 'INIT', hidden: true, phi: true, dateField: 'initiating_visit_on',
  description: 'Initiating visit and consent for monthly services',
  nameTemplate: '{number}',
  fields: [
    ref('member_id', 'Member', 'member', { required: true }), pick('family', 'Service family', 'monthly_family', { required: true }), user('practitioner_id', 'Billing practitioner', { required: true }),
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

defineObject({
  key: 'payment_batch', label: 'Payment batch', plural: 'Payment batches', group: 'billing', icon: 'wallet', numberPrefix: 'PB', hidden: true, stageField: 'status', dateField: 'deposit_date', route: '/billing/payment-batches',
  description: 'Checks entered and posted together',
  nameField: 'name',
  fields: [
    text('name', 'Name', { required: true, searchable: true, maxLength: 120 }), pick('status', 'Status', 'payment_batch_status', { default: 'open', required: true }), date('deposit_date', 'Deposit date', { required: true }), money('control_total', 'Control total', { required: true }), num('control_count', 'Number of payments', { min: 1 }),
    area('note', 'Comments'), money('posted_total', 'Posted total', { readOnly: true }), user('posted_by', 'Posted by', { readOnly: true }), datetime('posted_at', 'Posted date', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'Batch', columns: 3, fields: ['number', 'name', 'status', 'deposit_date', 'control_total', 'control_count', 'posted_total', 'posted_by', 'posted_at', 'note'] }],
  listColumns: ['number', 'name', 'deposit_date', 'control_total', 'status'],
  defaultSort: { field: 'deposit_date', dir: 'desc' },
  related: [{ object: 'payment_batch_item', field: 'batch_id', label: 'Payments' }],
  hooks: { beforeSave: engineOwned('Payment batches', []) },
});
defineObject({
  key: 'payment_batch_item', label: 'Payment', plural: 'Payments', group: 'billing', icon: 'wallet', hidden: true, phi: true, dateField: 'payment_date',
  description: 'One check in a payment batch',
  nameField: 'reference',
  fields: [
    ref('batch_id', 'Batch', 'payment_batch', { required: true }), pick('kind', 'From', 'payment_batch_from', { required: true }), ref('payer_id', 'Payer', 'payer'), ref('member_id', 'Member', 'member'), money('amount', 'Amount', { required: true }), pick('method', 'Payment method', 'payment_method', { required: true }),
    text('reference', 'Check or transfer number', { maxLength: 80, searchable: true }), date('payment_date', 'Payment date', { required: true }), text('note', 'Comments', { maxLength: 500 }), ref('document_id', 'Scan', 'document'), ref('remittance_id', 'Remittance', 'remittance', { readOnly: true }), ref('receipt_id', 'Receipt', 'member_receipt', { readOnly: true }), datetime('posted_at', 'Posted date', { readOnly: true }),
  ],
  sections: [{ key: 'main', label: 'Payment', columns: 3, fields: ['batch_id', 'kind', 'payer_id', 'member_id', 'amount', 'method', 'reference', 'payment_date', 'note', 'document_id', 'remittance_id', 'receipt_id', 'posted_at'] }],
  listColumns: ['batch_id', 'kind', 'payer_id', 'member_id', 'amount', 'method', 'reference'],
  hooks: { beforeSave: engineOwned('Batch payments', []) },
});

// Billing evidence is kept (BILL-283): it is corrected by a step that leaves a trail, never deleted. How long it is kept stands in the retention schedule (compliance/keeping.ts).
const INSTEAD: Record<string, string> = {
  service_line: 'Charges can’t be deleted. Void the charge or mark it not billable.', claim: 'Claims can’t be deleted. Void or replace the claim.', claim_submission: 'Submissions can’t be deleted. They’re proof of what was sent.', billing_batch: 'Batches can’t be deleted. Cancel the batch instead.',
  remittance: 'Remittances can’t be deleted. Reverse the payments instead.', remittance_line: 'Remittance lines can’t be deleted. Reverse the payment instead.', billing_transaction: 'Ledger entries can’t be deleted. Reverse the entry instead.', work_item: 'Follow-up items can’t be deleted. Close the item with an outcome.',
  overpayment_case: 'Overpayments can’t be deleted. Close it with a reason.', edi_file: 'Payer files can’t be changed or deleted.', billing_change: 'Billing setup changes can’t be deleted. Withdraw the change.', charge_batch: 'Charge batches can’t be deleted. Void the charges instead.',
  claim_status_inquiry: 'Claim status checks can’t be deleted.', authorization_request: 'Authorization requests can’t be deleted.', bank_deposit: 'Deposits can’t be deleted. Unmatch the deposit instead.', billing_route: 'Routes can’t be deleted. Retire the route instead.', billing_period: 'Billing months can’t be deleted. Reopen the month instead.',
  member_receipt: 'Receipts can’t be deleted. Void the receipt instead.', till_count: 'Till counts can’t be deleted.', member_statement: 'Statements can’t be deleted. Void the statement instead.', processor_transaction: 'Card and bank payments can’t be deleted. Refund the payment instead.', payment_plan: 'Payment plans can’t be deleted. Stop the plan instead.',
  member_refund: 'Refunds can’t be deleted. Decline or cancel the refund.', sliding_fee_grant: 'Sliding fees can’t be deleted. End the fee instead.', abn_notice: 'Signed notices can’t be deleted. Record a new notice.', payment_batch: 'Payment batches can’t be deleted.', payment_batch_item: 'Take the payment out of its open batch instead.',
  payer_contract: 'Contracts can’t be deleted because charges depend on them. Add an end date instead.',
};
for (const [key, sentence] of Object.entries(INSTEAD)) getObject(key)!.neverDeleted = sentence;
export const KEPT_BILLING = Object.keys(INSTEAD);
