// Shapes of what the billing API returns (docs/api/billing.md). Records also carry the general record fields.
import type { Share } from './ChargeFunding';
import type { RecordRow } from '../../lib/types';
import type { FacilityValues } from './facilityShared';

export interface Finding { code: string; level: 'refuse' | 'hold' | 'warning' | 'info'; reason?: string | null; message: string; owner?: string | null; overridable?: boolean; overridden?: boolean }
export interface FilingState { state?: string; deadline?: string | null; final_deadline?: string | null; reduce_percent?: number; /** Each step of the payer's rule: in full, then less, then nothing. */ steps?: Array<{ until: string; reduce_percent: number }> }
export interface CheckResults { /** Fields a rule of the agency filled in. */ set_by?: Array<{ name: string; version: number; field: string; value: unknown }>; verdict?: string; findings?: Finding[]; checked_at?: string; filing?: FilingState }

export interface Charge extends RecordRow {
  cost_code?: string | null;
  approved_at?: string | null; held_at?: string | null; service_to?: string | null; line_note?: string | null; claim_form?: string | null; start_time?: string | null; end_time?: string | null; non_billable_at?: string | null; charge_label?: string | null; site_id?: string | null; referring_provider_id?: string | null; outreach_attempt_id?: string | null;
  ndc?: string | null; ndc_quantity?: number | null; ndc_unit?: string | null; manual_hold?: { reason: string; label: string; note: string | null; by_name: string } | null;
  self_pay?: boolean | null; financial_class?: string | null; copay_due?: number | null; supervising_user_id?: string | null;
  number: string; member_id: string; note_id: string | null; payer_id: string | null; coverage_id: string | null; contract_id: string | null; rate_id: string | null; authorization_id: string | null; program_id: string | null;
  service_date: string; minutes: number | null; service_code: string | null; revenue_code?: string | null; non_covered?: number | null; modifier_1: string | null; modifier_2: string | null; modifier_3: string | null; modifier_4: string | null; units: number; unit_rule_used: string | null;
  place_of_service: string | null; diagnosis_1: string | null; diagnosis_2: string | null; diagnosis_3: string | null; diagnosis_4: string | null; rendering_user_id: string | null; staff_classification: string | null;
  charge: number | null; charge_source?: string | null; expected: number | null; paid: number | null; adjusted: number | null; balance: number | null; allowed: number | null; patient_responsibility: number | null; written_off: number | null;
  status: string; hold_reason: string | null; hold_reasons: string[] | null; hold_detail: string | null; check_status: string | null; check_results: CheckResults | null; claim_id: string | null; funding?: Share[] | null; funding_request?: { shares: Share[]; reason: string; by: string; by_name: string } | null; filing_deadline: string | null;
  is_outreach: boolean | null; telehealth: boolean | null; encounter_only: boolean | null; result: string | null; non_billable_reason: string | null; voided_at: string | null; void_reason?: string | null; episode_id?: string | null; overrides?: Array<{ code: string; by?: string; by_name?: string; at?: string; reason?: string }> | null;
}

export interface ScrubIssue { code: string; message: string; field?: string | null; line?: number | string | null; staff_user_id?: string | null }
export interface ScrubResult { passed: boolean; errors: ScrubIssue[]; warnings: ScrubIssue[]; checked_at?: string }
export interface Claim extends RecordRow {
  number: string; member_id: string; payer_id: string; coverage_id: string | null; billing_provider_id: string | null; contract_id: string | null; form: string | null; frequency: string | null;
  original_claim_id: string | null; primary_claim_id: string | null; payer_claim_number: string | null; status: string; service_from: string | null; service_to: string | null; diagnosis_codes: string | null;
  authorization_number: string | null; place_of_service?: string | null; total_charge: number | null; total_expected: number | null; total_paid: number | null; total_adjusted: number | null; patient_responsibility: number | null; balance: number | null; written_off: number | null;
  line_count: number | null; scrub_results: ScrubResult | null; scrub_passed: boolean | null; prepared_by: string | null; approved_by: string | null; approved_at: string | null; submitted_at: string | null; submitted_by: string | null;
  filing_deadline: string | null; adjudicated_at: string | null; paid_on: string | null; batch_id: string | null; notes: string | null; payer_rank: number | null; delay_reason: string | null; send_by?: string | null; approved_checker?: string | null; hold_reasons?: string[] | null; voided_at: string | null; void_reason: string | null;
  warnings_acknowledged: { at: string; by: string; by_name?: string; warnings: ScrubIssue[] } | null;
  tags?: string[] | null; worked?: boolean | null; worked_at?: string | null; last_status?: string | null; last_status_at?: string | null;
}
export interface DocParty { name?: string | null; npi?: string | null; taxId?: string | null; taxonomy?: string | null; street?: string | null; unit?: string | null; city?: string | null; state?: string | null; zip?: string | null; phone?: string | null }
export interface ClaimDocLine { lineNumber: number; controlNumber: string; serviceLineId: string; serviceDate: string; code: string; revenueCode?: string | null; modifiers: string[]; charge: number; units: number; minutes: number | null; placeOfService: string | null; pointers: number[]; authorizationNumber: string | null; rendering: { lastName?: string; firstName?: string; npi?: string } | null }
export interface ClaimDoc {
  claimNumber: string; frequency: string; originalPayerClaimNumber: string | null; billingProvider: DocParty & { contactName?: string | null };
  subscriber: { memberId: string | null; lastName: string | null; firstName: string | null; dob: string | null; sex: string | null; street: string | null; city: string | null; state: string | null; zip: string | null };
  payer: { name: string; payerId: string | null; filingIndicator: string | null; responsibility: string | null }; placeOfService: string | null; diagnoses: string[]; authorizationNumber: string | null; totalCharge: number;
  serviceFrom: string | null; serviceTo: string | null; lines: ClaimDocLine[]; otherPayers: unknown[];
}
export interface Submission extends RecordRow {
  number: string; claim_id: string; route: string | null; transport: string | null; status: string | null; batch_id: string | null; batch_record_id: string | null; interchange_control: string | null; group_control: string | null; set_control: string | null;
  file_name: string | null; file_sha256: string | null; sent_at: string | null; sent_by: string | null; proof_document_id?: string | null; ack_999_at: string | null; ack_999_result: string | null; clearinghouse_ack_at?: string | null; clearinghouse_ack_result?: string | null; ack_277_at: string | null; ack_277_result: string | null; errors: string | null; portal_confirmation: string | null; answered_on?: string | null; answered_by?: string | null; answer_document_id?: string | null;
}
export interface LedgerEntry extends RecordRow {
  number: string; type: string; status: string; amount: number; posted_on: string; claim_id: string | null; service_line_id: string | null; remittance_id: string | null; remittance_line_id: string | null;
  group_code: string | null; reason_code: string | null; reason_text: string | null; write_off_reason: string | null; reference: string | null; requested_by: string | null; approved_by: string | null; reverses_id: string | null; notes: string | null;
}
export interface WorkItem extends RecordRow {
  number: string; type: string; status: string; priority: string | null; claim_id: string; service_line_id: string | null; member_id: string | null; payer_id: string | null; remittance_line_id: string | null; submission_id: string | null;
  payer_reason_codes: string | null; payer_reason_text: string | null; root_cause: string | null; amount: number | null; received_on: string | null; deadline: string | null; assignee_id: string | null; action_taken: string | null;
  follow_up_on: string | null; suggestion: string | null; appeal_reference: string | null; recovered: number | null; outcome: string | null; resolved_at: string | null; outcome_code?: string | null; close_cause?: string | null; overturned?: number | null; deadline_basis?: string | null; letter_kind?: string | null; letter_text?: string | null; notice_on?: string | null;
}
export interface Adjustment { group: string; reason: string; amount: number; meaning?: string | null; groupMeaning?: string | null }
export interface RemitLine extends RecordRow {
  remittance_id: string; claim_id: string | null; service_line_id: string | null; member_id: string | null; payer_claim_number: string | null; claim_status_code: string | null; claimStatusMeaning?: string | null;
  service_date: string | null; service_code: string | null; modifiers: string | null; units_paid: number | null; billed: number | null; allowed: number | null; paid: number | null; patient_responsibility: number | null; expected: number | null;
  adjustments: Adjustment[] | null; adjustment_summary: string | null; remark_codes: string | null; remarks?: Array<{ code: string; meaning?: string | null }>; posted: boolean | null; is_denial: boolean | null; is_reversal: boolean | null; reversed: boolean | null;
  result: string | null; line_control: string | null; claim_number_on_file: string | null; patient_name: string | null; match_note: string | null; posted_at: string | null; posted_by: string | null;
  /** What the payer's figures leave open, and what a person said it is. */ difference: number | null; difference_kind: DifferenceKind | null; comment: string | null;
}
export type DifferenceKind = 'pending' | 'underpayment' | 'posting_error';
/** What posting a line would write to the ledger, or what holds it. */
export interface Proposal { result: string; entries: Array<{ type: string; amount: number; code: string | null }>; opens: string | null; amount: number | null; held: 'unclassified' | 'posting_error' | null }
export interface ProviderAdjustment { amount: number; reason: string; meaning?: string | null; reference?: string | null; providerId?: string | null; fiscalPeriod?: string | null }
export interface Remittance extends RecordRow {
  number: string; payer_id: string; source: string | null; status: string | null; payment_date: string; payment_reference: string | null; payment_method: string | null; total_paid: number; posted: number | null; unposted: number | null;
  deposit_date: string | null; deposit_amount: number | null; deposit_reference: string | null; claims_paid: number | null; provider_adjustment_total: number | null; interest: number | null; provider_adjustments: ProviderAdjustment[] | null;
  balanced: boolean | null; issues: string[] | null; payer_name_on_file: string | null; notes: string | null; claims_done: number | null; claims_waiting: number | null; roster_months: string[] | null;
}
export interface RemittanceDetail { remittance: Remittance; hasFile: boolean; fileMissing?: boolean; hidden: number; lines: RemitLine[]; unmatched: RemitLine[]; ledger: LedgerEntry[]; proposals: Record<string, Proposal>; /** This payer's lines post by themselves. */ auto_post: boolean }
export interface ClaimDifference { line: number | null; field: string; label: string; before: string | null; after: string | null }
/** The institutional details of a claim: the values in use and which level each came from (claim, contract, site, agency, charges, episode, member). */
export interface FacilityForm { values: FacilityValues; sources: Partial<Record<keyof FacilityValues, string>>; /** Types of bill, by their first three digits, that need an admission date or an admitting diagnosis. */ needed_for?: { admission: string[]; diagnosis: string[] } }
export type ClaimFinding = ScrubIssue & { fix: { object: string; id: string; field: string | null; line?: number; at?: string } | null };
/** Why the payer turned the claim back: in words, with the field it is about, and what its file says. */
export interface RejectionReason { text: string; detail: string; fix: ClaimFinding['fix'] }
export interface ClaimFindings { passed: boolean; version: string | null; checked_at: string | null; errors: ClaimFinding[]; warnings: ClaimFinding[] }
export interface ClaimSource { object: string; id: string; name: string; version: string | null; lines?: number[]; changed: boolean }
export interface ClaimAttachment { id: string; document_id: string; name: string | null; control: string; kind: string; way: string; sent_on: string | null; sent_by_name: string | null; reference: string | null; proof_document_id: string | null; by_name: string | null }
export interface ClaimDetail { rejection: RejectionReason[]; plan_payment: { received_on: string; mostly_by: string; nearly_all_by: string } | null; /** The payer's name when no approved entry of the route register lets this claim go. */ route_missing?: string | null; /** How the claim goes to the payer, and why it goes another way than the payer's others. */ way: { way: 'edi_837p' | 'portal' | 'paper' | 'invoice'; because: string | null }; findings: ClaimFindings | null; sources: ClaimSource[]; attachments: ClaimAttachment[]; claim: Claim; document: ClaimDoc; facility: FacilityForm | null; lines: Charge[]; difference: { against: { id: string; number: string }; changes: ClaimDifference[] } | null; submissions: Submission[]; ledger: LedgerEntry[]; workItems: WorkItem[]; remittanceLines: RemitLine[]; related: Array<{ id: string; number: string; status: string; frequency: string | null; relation: string }> }
export interface Batch extends RecordRow {
  number: string; payer_id: string | null; route: string | null; transport: string | null; status: string; claim_count: number | null; total_charge: number | null; usage_indicator: string | null; file_name: string | null; file_sha256: string | null;
  interchange_control: string | null; group_control: string | null; sent_at: string | null; sent_by: string | null; transport_reference: string | null; ack_ta1_result?: string | null; ack_999_result: string | null; error: string | null; accepted_count?: number | null; rejected_count?: number | null;
}

export interface Transport { key: string; label: string; ok: boolean; message: string }
export interface SinglePersonException { status: 'off' | 'requested' | 'on'; reason: string | null; requestedBy: string | null; requestedByName: string | null; requestedAt: string | null; approvedBy: string | null; approvedByName: string | null; approvedAt: string | null }
export interface BillingSettings {
  separationOfDuty: boolean; documenterCannotApprove: boolean; singlePersonException: SinglePersonException; denialCategoryMap: Record<string, string>; chargePolicy: 'contract' | 'fee_schedule'; telehealthMethods: string[]; outreachNoteTypes: string[]; eligibilityWindow: 'service_date' | 'same_month' | 'same_day'; billUnreachedAttempts: boolean;
  filingWarnDays: number; holdEscalationDays: number; claimTargetDays: number; chargeApproval: boolean; confirmNoteUnits: boolean; maxLinesPerClaim: number; underpaymentTolerance: number; contractualCarcs: string[]; caseRateCarcs: string[]; autoPost: boolean; autoPostPayers: Record<string, boolean>; autoSecondary: boolean; statusCheckAfterDays: number | null; overpaymentReturnDays: number; noResponseDays: number; claimsPerBatch: number; facility: FacilityValues; unbilledEligibility: "off" | "daily" | "weekly"; unbilledEligibilityLastRun: string | null; posByContactMethod: Record<string, string>;
  edi: { senderId: string | null; senderQualifier: string; submitterName: string | null; submitterId: string | null; contactName: string | null; contactPhone: string | null; contactEmail: string | null; usageIndicator: 'T' | 'P'; transport: string };
}
export interface SettingsResponse { settings: BillingSettings; transports: Transport[]; unitRules: string[] }

export interface HoldRow { reason: string; charges: number; amount: number; oldest_service: string | null; held_since: string | null; oldestDays: number | null }
export interface Queue { asOf: string; charges: { ready: number; /** Waiting for a person's approval, where the agency asks for one. */ to_approve: number; encounter_only: number; held: number; deadline_risk: number; on_claim: number; billed: number; total: number; ready_amount: number; held_amount: number }; claims: Array<{ status: string; count: number; amount: number }>; holds: HoldRow[] }
export type AgingKey = '0_30' | '31_60' | '61_90' | '91_120' | 'over_120';
export type Aging = Record<AgingKey | 'total', number>;
export interface Dashboard {
  from: string; to: string; asOf: string;
  charges: Array<{ status: string; count: number; charge: number; expected: number; balance: number; no_rate: number }>;
  claims: Array<{ status: string; count: number; charge: number; balance: number }>;
  followUp: Array<{ type: string; count: number; amount: number; due_soon: number; overdue: number }>;
  remittancesToFinish: Array<{ status: string; count: number; unposted: number }>;
  writeOffsWaiting: { count: number; amount: number }; filingRisk: { charges: number; amount: number; withinDays: number }; noResponse: { claims: number; amount: number; afterDays: number };
  aging: Aging; daysInAr: number | null; daysToPayment: { median: number | null; p90: number | null; claims: number }; cleanClaimRate: number | null; firstPassRate: number | null; denialRate: number | null;
  topDenialReasons: Array<{ code: string; meaning: string; lines: number; amount: number }>; ediMode: 'test' | 'production' | string;
}
export interface ActivityRow { period?: string; services: number; charges: number; expected: number; payments: number; memberPayments: number; adjustments: number; writeOffs: number; interest: number; providerAdjustments: number }
export interface FilingInfo { terms: { rule: string | null; days?: number | null; months?: number | null; tiers: Array<{ through: number; reduce_percent: number }>; source?: string; confirmed?: boolean }; status: { deadline: string | null; finalDeadline: string | null; daysLeft: number | null; reducePercent: number; state: string; message: string }; submittedAt: string | null }
export interface EdiImportResult { file: RecordRow & { number: string; kind: string; result: string | null; exception_count: number | null }; kind: 'ta1' | '999' | '277ca' | '835' | string; summary: EdiSummary }
export interface EdiSummary {
  results?: Array<{ claimId: string | null; claimNumber?: string; setControl?: string; accepted: boolean; payerClaimNumber?: string | null; codes?: string; message: string }>;
  exceptions?: Array<string | { message?: string; [key: string]: unknown }>; accepted?: number; rejected?: number;
  remittances?: Array<{ remittanceId: string; number: string; payment: { amount: number; date: string; trace: string; method: string }; claims: number; unmatched: number; balanced: boolean; issues: string[]; posted: number; denials: number; underpayments: number; message: string }>;
}
