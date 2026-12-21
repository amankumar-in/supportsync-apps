// Types and small helpers shared by the billing setup screens.
import { agencyToday } from '../../lib/format';
import { api } from '../../lib/api';
import type { RecordRow } from '../../lib/types';

export interface Contract extends RecordRow {
  number: string; name: string; payer_id: string; program_id: string | null; billing_provider_id: string | null; contract_reference: string | null; effective_from: string; effective_to: string | null; status: string | null;
  unit_rule: string | null; timely_filing_days: number | null; correction_days: number | null; dispute_days: number | null; expected_payment_days: number | null; auth_required: boolean | null; default_diagnosis: string | null;
  claim_form: string | null; filing_rule: string | null; filing_months: number | null; reduction_tiers: Tier[] | null; claim_grouping: string | null; max_lines_per_claim: number | null; auth_exempt_outreach: boolean | null;
  claim_filing_indicator: string | null; terms_confirmed: boolean | null; confirmation_reference: string | null; notes: string | null;
}
export interface Tier { through: number; reduce_percent: number }
export interface Rate extends RecordRow {
  contract_id: string; service_code: string; modifier_1: string | null; modifier_2: string | null; modifier_3: string | null; modifier_4: string | null; description: string | null; staff_classification: string | null;
  payment_basis: string; amount: number | null; charge_amount: number | null; max_units_per_day: number | null; max_units_per_month: number | null; effective_from: string; effective_to: string | null;
  telehealth: boolean | null; outreach: boolean | null; contract_clause: string | null;
}
export interface ServiceCode extends RecordRow {
  code: string; modifier_1: string | null; modifier_2: string | null; name: string; description: string | null; program_type: string | null; unit_basis: string | null; unit_rule: string | null; staff_classification: string | null;
  telehealth: boolean | null; outreach: boolean | null; amount_required: boolean | null; source: string | null; source_page: number | null; effective_from: string | null; effective_to: string | null; status: string | null; standard: boolean | null;
}
export interface UnitPreview { rule: string; units: number; explanation: string; needsMinutes: boolean; notReportable: boolean; price: { charge: number | null; expected: number | null; rateSet: boolean; encounterOnly: boolean } | null }

export const createRecord = <T extends RecordRow = RecordRow>(object: string, values: Record<string, unknown>) => api<T>(`/api/o/${object}`, { json: values });
/** The note sent back when a billing setup change waits for a second person's approval, or null when it was saved. */
export const pendingOf = (saved: unknown): string | null => { const p = (saved as { _pending?: unknown } | null)?._pending; return typeof p === 'string' ? p : null; };
export const patchRecord = <T extends RecordRow = RecordRow>(object: string, id: string, values: Record<string, unknown>) => api<T>(`/api/o/${object}/${id}`, { method: 'PATCH', json: values });

export type Period = 'current' | 'future' | 'ended';
/** Where a dated row stands today: in force, not started yet, or ended. */
export function periodOf(row: { effective_from?: string | null; effective_to?: string | null }, on = agencyToday()): Period {
  const from = row.effective_from ? String(row.effective_from).slice(0, 10) : null;
  const to = row.effective_to ? String(row.effective_to).slice(0, 10) : null;
  if (to && to < on) return 'ended';
  if (from && from > on) return 'future';
  return 'current';
}
export const PERIOD_LABEL: Record<Period, string> = { current: 'In force', future: 'Starts later', ended: 'Ended' };
export const hasAmount = (value: unknown) => value !== null && value !== undefined && value !== '' && Number(value) > 0;
/** The tax ID as lists show it: only the last four digits. */
export const maskTaxId = (value: unknown) => { const digits = String(value ?? '').replace(/\D/g, ''); return digits ? `•••••${digits.slice(-4)}` : ''; };

/** The filing terms in one plain sentence. Months stay months. */
export function filingSentence(c: { filing_rule?: string | null; filing_months?: number | null; timely_filing_days?: number | null; reduction_tiers?: Tier[] | null }): string {
  const months = c.filing_rule === 'months_after_service_month' && Number(c.filing_months) > 0;
  const tiers = (Array.isArray(c.reduction_tiers) ? c.reduction_tiers : []).filter((t) => Number(t?.through) > 0 && Number(t?.reduce_percent) > 0).sort((a, b) => a.through - b.through);
  let text: string;
  if (months) text = `Claims are due by the last day of month ${c.filing_months} after the month of service.`;
  else if (Number(c.timely_filing_days) > 0) text = `Claims are due ${c.timely_filing_days} days after the date of service.`;
  else return 'No filing deadline is entered. Charges show “Deadline not entered” until one is.';
  const unit = months ? 'month' : 'day';
  for (const tier of tiers) text += ` Received through ${unit} ${tier.through}: paid ${tier.reduce_percent}% less.`;
  text += tiers.length ? ` After ${unit} ${tiers[tiers.length - 1]!.through} the payer is expected to deny the claim as late.` : ' After that the payer is expected to deny the claim as late.';
  return text;
}
