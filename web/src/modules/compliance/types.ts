import type { FieldDef, RecordRow } from '../../lib/types';

export type Register = 'grievance' | 'incident_report' | 'privacy_incident' | 'records_request' | 'corrective_action' | 'corrective_plan' | 'chart_audit' | 'legal_hold' | 'retention_rule';
export interface Ask extends FieldDef {
  initial?: unknown; rows?: number; /** Choices that are not a picklist of the agency. */ options?: Array<{ value: string; label: string }>; /** The values of the agency's list that fit this step. */ choices?: string[];
  /** The text to start from, by the answer given to another question. */ drafts?: { by: string; text: Record<string, string> };
  /** Several choices shown as a list of ticks. */ ticks?: boolean;
  /** The answer is a file, uploaded to the item. */ file?: boolean; /** One of the two answers is required: the other one's key. */ either?: string;
}
export interface OpenStep { key: string; label: string; primary: boolean; danger: boolean; warning: string | null; /** What to read before answering, such as the agency’s guidance. */ intro?: string | null; asks: Ask[] }
export interface StepLine { at: string; by_name: string; step: string; label: string; note?: string | null }
export interface Affected {
  id: string; member_id: string; number: string; name: string; found_by: string; found_on: string | null; found_why: string | null; method: string | null; sent_on: string | null; sent_by_name: string | null; document_id: string | null; safe_note: string | null; substitute: boolean; safety_hold: boolean;
  /** Where a letter may go, or why no address may be used. */ mail_to: string | null; mail_why: string | null; /** Why the notice needs a safe way of delivery. */ safe: string | null;
}
export interface OutsideNotice {
  key: string; to: string; name: string | null; due: string | null; /** The exact time, for a plan that counts hours. */ at?: string | null; basis: string; required: boolean; source?: string; confirmed?: boolean; contact?: Array<{ label: string; value: string; href?: string }>;
  sent_on?: string | null; sent_at?: string | null; method?: string | null; reference?: string | null; document_id?: string | null; by_name?: string | null;
}
/** A report about an incident to somebody outside the agency. */
export interface OutsideReport { key: string; to: string | null; contact: string | null; due: string | null; basis: string | null; confirmed: boolean; needed: boolean; made_at?: string | null; method?: string | null; person?: string | null; reference?: string | null; proof_id?: string | null; by_name?: string | null }
export interface Clock { key: string; label: string; due: string | null; at?: string | null; basis: string; confirmed: boolean; paused_until?: string | null }
export interface Evidence { id: string; taken_at: string; taken_by_name: string; why: string; from_at: string | null; to_at: string | null; events: number; versions: number; cut: boolean; sha256: string }
export interface RequestItem {
  id: string; object: string; record_id: string; section: string; label: string; item_date: string | null; sensitive: boolean; state: 'included' | 'withheld' | 'hidden' | 'left_out'; state_reason: string | null;
  asked_by: string | null; asked_by_name: string | null; asked_reason: string | null; reviewer_id: string | null; reviewer_name: string | null; reviewer_license: string | null; ground: string | null; ground_code: string | null; blocking_exception: string | null; decided_at: string | null;
  second_reviewer_name: string | null; second_decision: string | null; second_reason: string | null; released: boolean;
}
export interface Level { level: string; filed_on: string; reference: string | null; decided_on?: string | null; outcome?: string | null }
export interface CaseDetail {
  record: RecordRow; steps: OpenStep[]; unconfirmed: string[]; manages: boolean; can_review: boolean; /** For a reviewer of withheld records: the license number on file, and what stops the decision. */ license?: { number: string | null; problem: string | null }; info_blocking?: boolean;
  reports?: OutsideReport[];
  linked: { plans: Array<{ id: string; number: string; name: string; status: string; due_on: string | null; assignee: string | null }>; actions: Array<{ id: string; number: string; action: string; status: string; due_on: string | null; assignee: string | null }>; appeals: Array<{ id: string; number: string; status: string; received_on: string }> };
  /** A grievance: what the member's health plan asks for, and the records requested for the appeal. */ terms?: { name: string; source: string | null; confirmed: boolean; decides: string; phone: string | null; web: string | null; address: string | null } | null; request?: { id: string; number: string; status: string } | null;
  affected?: Affected[]; outside?: OutsideNotice[]; clocks?: Clock[]; evidence?: Evidence[]; /** Names of the health plans involved. */ plans?: string[]; runbook?: { id: string; name: string } | null; contacts?: Array<{ role: string; name: string; phone: string; email?: string | null }>; threshold?: number; items?: RequestItem[]; /** A legal hold: how many records of each type it covers. */ counts?: Array<{ object: string; label: string; records: number }>; /** A line of the retention schedule: what the health plans ask for. */ retention_plans?: Array<{ id: string; name: string; period: string; source: string | null; confirmed: boolean }>; problem?: string | null; released_by_name?: string;
}
export const PATHS: Record<string, string> = { grievance: '/compliance/grievances', incident_report: '/compliance/incidents', privacy_incident: '/compliance/privacy', records_request: '/compliance/records', corrective_plan: '/compliance/plans', chart_audit: '/compliance/audits', legal_hold: '/compliance/holds', retention_rule: '/compliance/retention' };
export interface Term { id: string; name: string; keep_for: number; keep_unit: string; source: string; document_id: string | null; added_by: string; added_on: string }
