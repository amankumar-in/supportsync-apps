// People without "Rates: view" see no rate, expected amount or paid amount on any screen, message or file (BILL-017). Fields of a record are left out by the engine
// (`seenWith`); this does the same for billing's own answers, which are written by hand. What a member owes and pays stays: the front desk collects it.
import type { Ctx } from '../../lib/context.js';
import { withoutAmounts } from './payer-rules.js';

const ABOUT = /^\/api\/(billing\/|actions\/|o\/(service_line|claim|claim_submission|work_item|billing_change)\b)/;
/** Member balances, receipts, statements, payments, plans, refunds and sliding fees: the member's own money. */
const MEMBERS_OWN = /\/(member-accounts|members|receipts|till|statements|payments|payment-methods|payment-plans|member-billing)\b|\/actions\/\w*(member_refund|sliding_fee|member_credit|payment_batch)\w*/;
/** Papers and files that carry charges. */
export const CARRIES_AMOUNTS = /^\/api\/billing\/(claims\/[^/]+\/(837|ub04|print|cms1500|worksheet|correction-form|invoice)|submissions\/[^/]+\/(copy|file)|batches\/[^/]+\/file|reports\/)/;
const MONEY = new Set(['charge', 'expected', 'allowed', 'paid', 'adjusted', 'written_off', 'balance', 'total_charge', 'total_expected', 'total_paid', 'total_adjusted', 'total_charges', 'charge_amount', 'charges', 'totalCharge', 'old_charge', 'old_expected', 'new_charge', 'new_expected', 'claims_paid', 'deposit_amount', 'billed', 'paidAmount', 'patient_paid', 'open_balance', 'total_balance']);
/** Where a sentence of the system may name an amount. */
const WORDS = new Set(['message', 'hold_detail', 'detail', 'summary', 'description', 'unit_rule_used']);

export const mayHoldRates = (url: string): boolean => { const path = url.split('?')[0]!; return ABOUT.test(path) && !MEMBERS_OWN.test(path); };
const strip = (value: unknown, change: boolean, tax: boolean, key = '', depth = 0): unknown => {
  if (typeof value === 'number') return change && MONEY.has(key) ? null : value;
  if (typeof value === 'string') return change && MONEY.has(key) && /^-?\d+(\.\d+)?$/.test(value) ? null : change && WORDS.has(key) ? withoutAmounts(value) : tax && key === 'tax_id' ? '•••••' : value;
  if (!value || typeof value !== 'object' || value instanceof Date || Buffer.isBuffer(value) || depth > 12) return value;
  if (Array.isArray(value)) return value.map((v) => strip(v, change, tax, key, depth + 1));
  const proto = Object.getPrototypeOf(value) as unknown; if (proto !== Object.prototype && proto !== null) return value;
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, change && k === 'amount' && depth > 0 && ('payment_basis' in value || 'effective_from' in value) ? null : strip(v, change, tax, k, depth + 1)]));
};
export async function hideRates<T>(who: () => Promise<Ctx>, payload: T): Promise<T> {
  const ctx = await who(); const rates = ctx.can('rate.view'); const tax = ctx.can('billing_provider.edit');
  return rates && tax ? payload : (strip(payload, !rates, !tax) as T);
}
