// Types and calls for member billing: accounts, receipts, the till and its settings.
import { billingPatch, billingPost } from './data';

export const BUCKETS = ['current', 'd31', 'd61', 'd91', 'd121'] as const;
export type Bucket = (typeof BUCKETS)[number];
export const BUCKET_LABEL: Record<Bucket, string> = { current: '0–30 days', d31: '31–60 days', d61: '61–90 days', d91: '91–120 days', d121: 'Over 120 days' };
export const CLASS_LABEL: Record<string, string> = { medicare_cost_sharing: 'Medicare cost sharing', commercial_cost_sharing: 'Commercial plan cost sharing (copay, coinsurance, deductible)', self_pay: 'Self-pay', sliding_fee: 'Sliding fee' };

export interface MemberBillingSettings { processor: 'none' | 'test'; on: boolean; classes: string[]; statementCycleDays: number; minimumBalance: number; messages: Record<Bucket, string>; defaultMessage: string; paymentOptions: string }
export interface SettingsView { settings: MemberBillingSettings; classes: string[]; buckets: Bucket[]; can_edit: boolean }
export interface AccountRow { member_id: string; number: string; name: string; owes: number; unapplied_credit: number; balance: number; prior_total: number; oldest_days: number; bucket: Bucket; charges: number; statement_hold: boolean }
export interface Accounts { on: boolean; can_take: boolean; can_set_up: boolean; accounts: AccountRow[]; totals: { owes: number; unapplied: number } }
export interface OwedLine { id: string; number: string; service_date: string; code: string | null; charge: number; share: number; paid_by_member: number; owes: number; self_pay: boolean; financial_class: string | null; age_days: number; bucket: Bucket; blocked: string | null }
export interface Account {
  member: { id: string; number: string; name: string; statement_hold: boolean; statement_hold_reason: string | null }; settings: { on: boolean }; prior_balances: Array<{ id: string; number: string; amount: number; service_date: string | null; reference: string | null; source_system: string | null }>; prior_total: number; owes: number; unapplied_credit: number; balance: number; aging: Record<Bucket, number>;
  lines: OwedLine[]; not_billable: Array<{ id: string; number: string; service_date: string; amount: number; why: string }>; can_take: boolean;
}
export interface Receipt {
  id: string; number: string; member_id: string; member_name: string; member_number: string; received_on: string; amount: number; method: string; reference: string | null; payment_for: string | null; status: 'open' | 'issued' | 'voided';
  applied: Array<{ line_id: string; number: string; amount: number }> | null; unapplied: number; comment: string | null; received_by: string | null; provider_id: string | null; site_id: string | null; issued_at: string | null; voided_at: string | null; void_reason: string | null;
  deliveries: Array<{ how: string; at: string; by_name?: string }> | null;
}
export interface Receipts { receipts: Receipt[]; total: number; count: number }
export interface Till { reopened: Array<{ number: string; explanation: string | null }>; can_reopen: boolean; user_id: string; day: string; expected: { cash: number; check: number; money_order: number }; expected_total: number; receipts: Array<{ id: string; number: string; method: string; amount: number; reference: string | null }>; count: null | { id: string; number: string; status: string; counted_cash: number; counted_check: number; counted_money_order: number; difference: number; explanation: string | null; closed_at: string } }

export interface ReceiptBody { event_id?: string | null; member_id?: string; amount?: number; method?: string; received_on?: string | null; reference?: string | null; payment_for?: string | null; provider_id?: string | null; site_id?: string | null; comment?: string | null; apply?: Array<{ line_id: string; amount: number }> | null }
export const takePayment = (body: ReceiptBody) => billingPost<Receipt>('/receipts', body);
export const changeReceipt = (id: string, body: ReceiptBody) => billingPatch<Receipt>(`/receipts/${id}`, body);
export const giveReceipt = (id: string, how: 'print' | 'email' | 'text') => billingPost<Receipt>(`/receipts/${id}/issue`, { how });
export const voidReceipt = (id: string, comment: string) => billingPost<Receipt>(`/receipts/${id}/void`, { comment });

// ----- Statements and superbills -----
export interface StatementContent {
  agency: { name: string; phone: string | null; address: string | null }; member: { id: string; number: string; name: string }; mail_to: { lines: string[] } | null; mail_note: string | null;
  statement_date: string; activity_from: string | null; previous_balance: number | null;
  charges: Array<{ number: string; service_date: string; description: string; charge: number; plan_paid: number; adjusted: number; your_share: number; you_paid: number; you_owe: number; reasons: string[] }>;
  payments: Array<{ date: string; description: string; amount: number }>; aging: Record<Bucket, number>; owes: number; credit: number; balance: number; message: string; payment_options: string;
}
export interface Delivery { how: string; at: string; by_name?: string; reference?: string | null; note?: string | null }
export interface StatementRow { id: string; number: string; member_id: string; member_name: string; member_number: string; statement_date: string; balance: number; status: 'ready' | 'sent' | 'cancelled'; sent_at: string | null; deliveries: Delivery[]; message: string; run_id: string | null; cancel_reason: string | null; statement_hold: boolean; total_sent: number; last_sent: string | null }
export interface Statements { can_send: boolean; statements: StatementRow[] }
export interface StatementView { id: string; number: string; status: string; statement_date: string; deliveries: Delivery[]; content: StatementContent; can_send: boolean }
export interface RunResult { run_id: string | null; made: boolean; due: Array<{ member_id: string; name: string; balance: number; oldest_days: number; last_sent: string | null; mailable: boolean; statement_id?: string; number?: string }>; skipped: Array<{ member_id: string; name: string; reason: string }>; cycle_days: number; minimum_balance: number; total: number }
export interface Superbill {
  agency: { name: string; npi: string | null; tax_id: string | null; phone: string | null; address: string | null }; member: { name: string; date_of_birth: string | null; number: string }; from: string; to: string; made_on: string;
  services: Array<{ number: string; service_date: string; code: string; modifiers: string[]; units: number; place_of_service: string | null; diagnoses: string[]; provider: string | null; provider_npi: string | null; charge: number; paid: number }>;
  total_charges: number; total_paid: number; left_out: number; note: string | null;
}
export const HOW_LABEL: Record<string, string> = { print: 'Printed', mail_vendor: 'Mail service', fax: 'Faxed', email: 'Emailed', portal: 'Member portal' };

// ----- Card and bank payments -----
export interface ProcessorStatus { connected: boolean; test: boolean; label: string; detail: string }
export interface PayRow {
  id: string; number: string; started_at: string; member_id: string; member_name: string; source: string; status: string; amount_due: number; amount: number; received: number; posted: number; to_apply: number; processor: string | null; processor_reference: string | null;
  method_label: string | null; failure_reason: string | null; post_problem: string | null; receipt_id: string | null; refund_status: string | null; refund_amount: number; refunded_amount: number; refund_reason: string | null; refund_reference: string | null; refund_requested_by: string | null;
}
export interface PayLog { processor: ProcessorStatus; can_take: boolean; can_approve: boolean; me: string; transactions: PayRow[]; totals: Record<'all' | 'succeeded' | 'failed', { count: number; amount: number }> }
export interface PaySetup {
  processor: ProcessorStatus; can_take: boolean; consent: { card: string }; retry_days: number[];
  methods: Array<{ id: string; label: string; status: string; consent_at: string; consent_how: string | null; consent_text: string | null; removed_at: string | null; removed_reason: string | null }>;
  plans: Array<{ id: string; number: string; method_id: string; total: number; installment: number; frequency: string; start_date: string; next_due: string | null; retry_on: string | null; paid: number; failed_tries: number; status: string; consent_text: string | null; end_reason: string | null }>;
}
