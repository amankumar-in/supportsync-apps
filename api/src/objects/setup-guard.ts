// Billing setup that decides what is billed and paid (rates, contract terms, the billing provider's identity, a payer's
// route) changes only through a change request that names its source document and is approved by a second person
// (BILL-002, BILL-018, BILL-275, BILL-278). The record engine refuses direct edits to these fields; the billing change
// request applies them as a system write once approved.
import { badRequest } from '../lib/errors.js';

const SYSTEM_WRITE = Symbol.for('supportsync.system_write');

/** The fields under change control, per record type. 'all' means every field, including creating and deleting. */
export const PROTECTED: Record<string, string[] | 'all'> = {
  rate: 'all',
  fee_schedule_item: 'all',
  payer_contract: ['unit_rule', 'filing_rule', 'filing_months', 'timely_filing_days', 'reduction_tiers', 'terms_confirmed', 'auth_required', 'auth_exempt_outreach', 'claim_grouping', 'same_day_lines', 'max_lines_per_claim', 'claim_form', 'facility_defaults', 'default_diagnosis', 'effective_from', 'effective_to', 'billing_provider_id', 'claim_filing_indicator', 'correction_days', 'correction_months', 'dispute_days', 'dispute_months', 'appeal_days', 'overpayment_rule', 'overpayment_days', 'overpayment_months', 'unit_definition', 'unit_aggregation', 'case_rate_trigger', 'confirmed_by_name', 'confirmed_on', 'confirmation_reference'],
  billing_provider: ['legal_name', 'display_name', 'npi', 'tax_id', 'taxonomy', 'medi_cal_provider_id', 'ptan', 'clia_number', 'effective_from', 'effective_to', 'street', 'unit', 'city', 'state', 'zip', 'pay_to_street', 'pay_to_unit', 'pay_to_city', 'pay_to_state', 'pay_to_zip', 'submitter_id'],
  payer: ['claim_route', 'edi_test_mode', 'correction_method', 'payer_id', 'edi_receiver_id', 'timely_filing_days'],
};

/** The source of a change is asked for once a protected value differs from the one on file. `new` asks on a new record as well. */
export const askSourceFor = (object: string, when: 'edit' | 'new') => ({ requiredWhen: (PROTECTED[object] as string[]).map((field) => ({ field, changed: when })) });

export const protectedChanges = (object: string, next: Record<string, unknown>, existing: Record<string, unknown> | null): string[] => {
  const list = PROTECTED[object];
  if (!list) return [];
  const keys = list === 'all' ? Object.keys(next).filter((k) => !k.startsWith('_') && !['id', 'agency_id', 'created_at', 'updated_at', 'number', 'owner_id'].includes(k)) : list;
  return keys.filter((k) => k in next && JSON.stringify(next[k] ?? null) !== JSON.stringify(existing?.[k] ?? null));
};

/** beforeSave hook: a direct edit of a protected field is refused; a first-time setup record may still be created. */
export const guardSetup = (object: string, options: { allowCreate: boolean }) => (_ctx: unknown, next: Record<string, unknown>, existing: Record<string, unknown> | null) => {
  if ((next as Record<symbol, unknown>)[SYSTEM_WRITE] === true) return;
  // A new contract starts with its terms not confirmed: confirming them is a change with a source document and a second person.
  if (!existing && options.allowCreate) { if (object === 'payer_contract' && next.terms_confirmed) next.terms_confirmed = false; return; }
  const changed = protectedChanges(object, next, existing);
  if (!changed.length && existing) return;
  throw badRequest('This billing setup change needs a source document and a second person’s approval. Use “Request a change” in Billing setup.');
};
