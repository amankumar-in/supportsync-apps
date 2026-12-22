import type { FieldDef, RecordRow } from '../../lib/types';

export type Register = 'grievance' | 'incident_report' | 'privacy_incident' | 'records_request' | 'corrective_action';
export interface Ask extends FieldDef { initial?: unknown; rows?: number; /** Choices that are not a picklist of the agency. */ options?: Array<{ value: string; label: string }>; /** The values of the agency's list that fit this step. */ choices?: string[] }
export interface OpenStep { key: string; label: string; primary: boolean; danger: boolean; warning: string | null; asks: Ask[] }
export interface StepLine { at: string; by_name: string; step: string; label: string; note?: string | null }
export interface Affected { id: string; member_id: string; number: string; name: string; found_by: string; method: string | null; sent_on: string | null; sent_by_name: string | null; document_id: string | null; safety_hold: boolean; is_minor_consent: boolean }
export interface OutsideNotice { to: string; name: string | null; due: string | null; basis: string; required: boolean; sent_on?: string | null; reference?: string | null; by_name?: string | null }
export interface RequestItem {
  id: string; object: string; record_id: string; section: string; label: string; item_date: string | null; sensitive: boolean; state: 'included' | 'withheld' | 'hidden' | 'left_out'; state_reason: string | null;
  asked_by: string | null; asked_by_name: string | null; asked_reason: string | null; reviewer_id: string | null; reviewer_name: string | null; reviewer_license: string | null; ground: string | null; blocking_exception: string | null; decided_at: string | null;
  second_reviewer_name: string | null; second_decision: string | null; second_reason: string | null; released: boolean;
}
export interface CaseDetail {
  record: RecordRow; steps: OpenStep[]; unconfirmed: string[]; manages: boolean; can_review: boolean;
  linked: { actions: Array<{ id: string; number: string; action: string; status: string; due_on: string | null; assignee: string | null }>; appeals: Array<{ id: string; number: string; status: string; received_on: string }> };
  affected?: Affected[]; outside?: OutsideNotice[]; threshold?: number; items?: RequestItem[]; problem?: string | null; released_by_name?: string;
}
export const PATHS: Record<string, string> = { grievance: '/compliance/grievances', incident_report: '/compliance/incidents', privacy_incident: '/compliance/privacy', records_request: '/compliance/records' };
