// Shapes returned by the eligibility API (docs/api/eligibility.md).
import type { RecordRow } from '../../lib/types';

export type CheckStatus = 'pending' | 'active' | 'inactive' | 'not_found' | 'rejected' | 'payer_unavailable' | 'error' | 'unknown' | 'unmatched';

export interface Rejection { level: string; code: string; meaning: string; fix: string; retry: boolean; followUpCode: string; followUp: string; requestValid: boolean }
export interface OtherPayer { name: string; id: string; rank: string; insuranceType: string; policyNumber: string; groupNumber: string; from: string | null; to: string | null; notes: string[] }
export interface CostShare {
  kind: 'copay' | 'coinsurance' | 'deductible' | 'out_of_pocket' | 'share_of_cost' | 'limitation';
  label: string; serviceTypes: string[]; serviceTypeCodes: string[]; amount: number | null; percent: number | null;
  period: string; coverageLevel: string; inNetwork: string; authorizationRequired: string; notes: string[]; limits?: string[];
}
export interface Summary {
  status: CheckStatus; headline: string; active: boolean | null;
  planName: string; insuranceType: string; groupNumber: string; coverageStart: string | null; coverageEnd: string | null;
  memberId: string; memberName: string; dateOfBirth: string | null;
  aidCode: string; countyCode: string; shareOfCost: number | null; shareOfCostRemaining: number | null;
  managedCarePlan: string; primaryCareProvider: string; primaryCareProviderPhone: string;
  otherPayers: OtherPayer[];
  medicare: { partA: boolean; partB: boolean; partAStart: string | null; partBStart: string | null; advantagePlan: string; advantageContract?: string; partDPlan?: string; partAEnd?: string | null; partBEnd?: string | null; deductibleRemaining?: number | null; primaryToMedicare?: boolean; advantageStart?: string | null; advantageEnd?: string | null } | null;
  qmb?: { from: string | null; to: string | null } | null;
  costShares: CostShare[];
  periods?: Array<{ plan: string; insuranceType: string; status: 'active' | 'inactive'; from: string | null; to: string | null }>; identifiers?: Array<{ label: string; value: string }>; contacts?: Array<{ role: string; name: string; id: string; phone: string }>;
  serviceTypes: Array<{ code: string; label: string; status: 'active' | 'inactive' | 'not_covered' | 'unknown' }>;
  messages: string[]; rejections: Rejection[];
  payerName: string; payerId: string; traceNumber: string; payerTraceNumber: string; retryable: boolean;
  unanswered?: Array<{ code: string; label: string; why: string }>;
}
export interface Change { type: string; importance: 'important' | 'worth_knowing'; message: string; from?: string | null; to?: string | null }

/** One stored check. List rows carry the same columns without the raw messages. */
export interface Check extends RecordRow {
  number: string; member_id: string; payer_id: string | null; coverage_id: string | null; service_date: string | null; service_type: string | null;
  status: CheckStatus; method: string | null; headline: string | null; plan_name: string | null; managed_care_plan: string | null;
  coverage_start: string | null; coverage_end: string | null; aid_code: string | null; county_code: string | null; share_of_cost: number | string | null;
  pcp: string | null; other_coverage: string | null; medicare: boolean | null; trace_number: string | null;
  reject_code: string | null; reject_reason: string | null; reject_fix: string | null; request_x12?: string | null; response_x12?: string | null;
  changes: Change[] | null; has_changes: boolean | null; change_summary: string | null; previous_check_id: string | null; task_id: string | null; batch_id: string | null;
  run_by: string | null; scheduled_by?: string | null; route_approved_by?: string | null; run_at: string | null; run_reason: string | null; attempts: number | null; duration_ms: number | null;
  evidence_note: string | null; evidence_reference: string | null; evidence_document_id?: string | null; corrects_id?: string | null; correction_reason?: string | null; replaced_by_id?: string | null;
  status_label?: string; payer_name?: string | null; run_by_name?: string | null;
}

export interface CheckResult { check: Check; statusLabel: string; summary: Summary | null; changes: Change[]; duplicate?: boolean; taskId?: string | null; previous?: Check | null }

export interface PayerOption { id: string; name: string; shortName: string | null; type: string; transport: string; manual: boolean; simulated: boolean; portalUrl: string | null; takesFiles?: boolean; steps?: { lines: string[]; source: string } | null }
export interface RecheckRule { id: string; payerId: string; programId: string | null; every: 'none' | 'daily' | 'weekly' | 'monthly' | 'before_visit'; day: number | null; daysBefore: number | null; hour: number; intervalDays: number | null; on: boolean }
export interface Options {
  canRun: boolean; today: string; findsMedicareNumber?: boolean;
  settings: { medicareNumberLookup?: boolean; notEligibleReport: string | null; recheckDays: number; monthlyRecheck: boolean; appointmentDays: number | null; fallbackAssigneeId: string | null; defaultServiceTypes: string[]; transport: string; quietKinds: string[]; agingDays: number; duplicateMinutes: number; timeoutSeconds: number; monthlyDay: number; runHour: number; freshDays: number; perMinute: number; askFrom: number | null; askTo: number | null; notifyIds: string[]; answerHours: number };
  statuses: Array<{ value: string; label: string }>; serviceTypes: Array<{ value: string; label: string }>; benefitCodes: Array<{ value: string; label: string }>;
  rejectReasons: Array<{ code: string; meaning: string; fix: string }>;
  payers: PayerOption[];
  programs: Array<{ id: string; name: string }>; rules: RecheckRule[];
  simulator: { notice: string; guide: Array<{ scenario: string; label: string; memberIdEnding: string; lastNameContains: string }> } | null;
}
export interface Overview { recheckDays: number; coverages: number; verified: number; not_verified: number; never_checked: number; problems: number; changes_30_days: number; unanswered_7_days: number; open_changes: number }

export interface CoverageRow {
  id: string; payer_id: string | null; payer_name: string | null; plan_name: string | null; member_number_text: string | null; group_number: string | null; rank: number | null;
  effective_date: string | null; end_date: string | null; status: string | null; last_verified_on: string | null; last_verified_result: string | null; last_check_id: string | null;
  payer_type?: string | null; aid_code?: string | null; managed_care_plan?: string | null; share_of_cost?: number | null; no_copay?: boolean | null; copay?: number | null; deductible?: number | null; coinsurance_pct?: number | null; state_verified_on?: string | null; plan_verified_on?: string | null; imported_unverified?: boolean | null;
  part_a_start?: string | null; part_a_end?: string | null; part_b_start?: string | null; part_b_end?: string | null; advantage_plan?: string | null; advantage_contract?: string | null; advantage_start?: string | null; advantage_end?: string | null; part_d_plan?: string | null; medicare_secondary?: boolean | null; qmb_from?: string | null; qmb_to?: string | null; payer_facts?: Record<string, { value: string; source: string; on: string; check_id?: string | null }> | null; county?: string | null; ohc_code?: string | null; card_issue_date?: string | null; subscriber_name?: string | null; msp_answered_on?: string | null; msp_answers?: { answers: Record<string, string>; answered_by: string; details: string | null } | null;
}
export type ChangeRow = RecordRow & { urgent: boolean };
export interface MemberHistory { memberId: string; coverage: CoverageRow[]; /** Coverage in force whose last answer no longer counts, or that has none. */ unverified: string[]; warnings: Array<{ key: string; message: string }>; changes: ChangeRow[]; checks: Check[] }

export interface BatchItem { member_id: string; member_name: string; state: 'queued' | 'waiting' | 'done' | 'skipped' | 'failed'; check_id: string | null; result: string | null; result_label: string | null; message: string | null; changed: boolean }
export interface Batch extends RecordRow {
  number: string; title: string | null; kind: string; status: string;
  service_date: string | null; payer_id: string | null; total: number; done: number; active_count: number; inactive_count: number; not_found_count: number;
  failed_count: number; skipped_count: number; changed_count: number; requested_by: string | null; started_at: string | null; finished_at: string | null; items?: BatchItem[];
}
export interface BatchFile { id: string; payer_id: string; payer_name: string; route: string; file_name: string; inquiries: number; state: string; test_file: boolean; simulated: boolean; problem: string | null; built_at: string; sent_at: string | null; envelope_at: string | null; format_at: string | null; answered_at: string | null; overdue_at: string | null }
export interface BatchMessage { id: string; file_id: string | null; direction: 'out' | 'in'; kind: string; file_name: string; route: string; at: string; unmatched: string | null }
export interface UnmatchedAnswer { id: string; at: string; file_name: string; kind: string; unmatched: string; payer_name: string | null; reviewed_at: string | null; review_note: string | null }
export interface BatchDetail { batch: Batch; progress: { total: number; done: number; percent: number; finished: boolean }; files: BatchFile[]; messages: BatchMessage[] }

export interface Envelope { senderId: string; receiverId: string; date: string | null; controlNumber: string; usage: string }
export interface ParseResult {
  kind: '271' | '999' | 'TA1';
  summary: Summary | null;
  parsed: {
    envelope?: Envelope; structureIssues?: string[];
    accepted?: boolean; problems?: string[]; group?: { statusLabel: string; included: number | null; received: number | null; accepted: number | null };
    transactions?: Array<{ controlNumber: string; statusLabel: string; errors: string[] }>;
    controlNumber?: string; statusLabel?: string; note?: string; noteCode?: string; date?: string | null;
  };
}
