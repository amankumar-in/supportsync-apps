// Shapes returned by the plan data files API (docs/api/exchange.md).
import type { Reply } from './PlanAnswer';
export type FileKind = 'MIF' | 'ECM_RTF' | 'OUTREACH' | 'CS_AUTH' | 'CS_RTF';
export type ProfileStatus = 'reference' | 'not_confirmed' | 'confirmed';

export interface FileSummary { id: FileKind; name: string; plain: string; title: string; direction: 'inbound' | 'outbound'; source: string; edition: string; cadenceAsPrinted: string; columns: number; required: number; conditional: number; ifApplicable: number; optional: number }
export interface PayerOption { id: string; name: string; short_name: string | null; type: string; ack_window_days: number | null }
export interface ProfileOption { id: string; name: string; payer_id: string | null; status: ProfileStatus; is_reference: boolean | null; confirmation_ref: string | null; confirmed_on: string | null; enabled: FileKind[] }
export interface ConnectionOption { id: string; name: string; payer_id: string; status: string | null; last_test_ok: boolean | null; last_tested_at: string | null; secretIsSet: boolean }
export interface Options {
  today: string; schemaVersion: string; statewideNote: string; notConfirmedWarning: string; files: FileSummary[]; payers: PayerOption[]; programs: Array<{ id: string; name: string; type: string }>; people: Array<{ id: string; name: string }>;
  profiles: ProfileOption[]; connections: ConnectionOption[]; routes: Array<{ value: string; label: string }>; extraSources: Array<{ value: string; label: string }>; questionsForPlan: string[];
  can: { receive: boolean; work: boolean; setup: boolean; createSetup: boolean; connections: boolean; seeConnections: boolean; maps: boolean; editMaps: boolean; importData: boolean; exportData: boolean };
}

export interface FileRow {
  id: string; number: string; kind: FileKind | 'CUSTOM'; direction: 'inbound' | 'outbound'; status: string; payer_id: string | null; payer_name: string | null; profile_id: string | null; profile_name: string | null; profile_status: ProfileStatus | null;
  practice: boolean | null; entered_by_hand?: boolean | null; period_start: string | null; period_end: string | null; file_name: string | null; sha256: string | null; size_bytes: number | null; source: string | null; row_count: number | null; error_count: number | null; warning_count: number | null;
  counts: Record<string, number> | null; header_problems: Array<{ level: 'error' | 'warning'; message: string }> | null; changes: { comparedWith: { id: string; number: string }; new: number; changed: number; same: number; dropped: Array<{ key: string; name: string }> } | null;
  version: number | null; previous_file_id: string | null; created_at: string; deleted_at: string | null; submitted_at: string | null; approved_at: string | null; generated_at: string | null; applied_at: string | null; delivered_at: string | null; delivery_route: string | null; delivery_reference: string | null;
  ack_reference: string | null; plan_replies?: Reply[] | null; ack_on: string | null; received_by_name: string | null; prepared_by_name: string | null; approved_by_name: string | null; delivered_by_name: string | null; applied_by_name: string | null; ack_recorded_by_name: string | null; prepared_by: string | null;
}
export interface EventRow { id: string; at: string; user_name: string | null; action: string; summary: string | null }
export interface FileView {
  file: FileRow; events: EventRow[]; versions: Array<{ id: string; number: string; version: number; status: string; delivered_at: string | null }>; kindName: string; summary: Record<string, number>; warning: string | null; outOfDate: string | null;
  rules: { requireSecondApprover: boolean; youPrepared: boolean }; connection: boolean; duplicate?: boolean; appliedNow?: number; nothingToDo?: boolean;
}

export interface Fix { object?: string; id?: string; path?: string; label: string }
export interface Problem { row: number; column: string | null; label: string | null; level: 'error' | 'warning'; code: string; message: string; fix?: Fix | null }
export interface Candidate { id: string; name: string; reasons: string[]; score: number }
export interface RowResult { action: string; memberId?: string; memberCreated?: boolean; referralId?: string; referralCreated?: boolean; authorizationsCreated?: number; authorizationsUpdated?: number; taskIds?: string[]; differences?: Array<{ field: string; label: string; ours: string; plan: string }>; notes?: string[]; error?: string }
export interface DataRow {
  id: string; row_index: number; raw: Record<string, string>; values: Record<string, string>; extras: Record<string, string>; problems: Problem[]; member_id: string | null; member_label: string | null; match_status: string | null; match_reason: string | null;
  candidates: Candidate[]; change: string | null; change_cells: Array<{ column: string; label: string; from: string; to: string }>; overrides: Record<string, { value: string; reason: string; byName: string; at: string }>; links: Fix[]; excluded: boolean; excluded_reason: string | null; result: RowResult | null; applied_at: string | null;
}
export interface ColumnInfo { id: string; label: string; table: string; requirement: string; format: string; codes: string | null }
export interface RowsPage { rows: DataRow[]; total: number; page: number; pageSize: number; columns: ColumnInfo[] }

export interface CalendarItem {
  key: string; kind: FileKind; kindName: string; direction: 'inbound' | 'outbound'; payerId: string; payerName: string; profileId: string; profileStatus: ProfileStatus; label: string; due: string; windowStart: string | null;
  periodStart: string | null; periodEnd: string | null; state: 'done' | 'overdue' | 'in_progress' | 'due_today' | 'upcoming'; timingConfirmed: boolean; basis: string | null; file: { id: string; number: string; status: string } | null; message: string | null;
}
export interface Overview { today: string; counts: Record<string, number>; calendar: CalendarItem[]; recent: FileRow[]; unconfirmed: Array<{ id: string; name: string; payer_name: string }>; statewideNote: string }

export interface SchemaColumn { id: string; table: string; label: string; requirement: string; requirementLabel: string; condition: string | null; conditionText: string | null; format: string; formatText: string | null; codes: string | null; page: number | null; source: string; nullMeaning: string | null }
export interface SchemaFile { id: FileKind; name: string; plain: string; title: string; direction: 'inbound' | 'outbound'; sourceTitle: string; edition: string; cadenceAsPrinted: string; columns: SchemaColumn[] }
export interface Schemas { version: string; note: string; files: SchemaFile[]; codeLists: Record<string, Array<{ code: string; meaning: string }>>; sourceIssues: Array<{ source: string; page: string; issue: string }> }

export interface Cadence { every: 'month' | 'week' | 'two_weeks' | 'as_agreed'; due: { kind: 'day_of_month'; day: number } | { kind: 'business_day'; n: number } | { kind: 'last_business_week' } | { kind: 'weekday'; weekday: number }; reports?: 'same_month' | 'previous_month'; label?: string; basis?: string; confirmed?: boolean }
export interface ExtraColumn { header: string; mutuallyAgreed: boolean; agreementRef?: string; position?: 'start' | 'end'; source?: string }
export interface FilePackaging { enabled?: boolean; format?: 'csv' | 'xlsx'; sheet?: string; delimiter?: string; header?: 'label' | 'id'; order?: string[]; rename?: Record<string, string>; extraColumns?: ExtraColumn[]; dateFormat?: string; valueMaps?: Record<string, Record<string, string>>; fileName?: string; cadences?: Cadence[]; route?: string; notes?: string }
export interface ProfileDetail {
  profile: { id: string; delivery_route?: string | null; name: string; payer_id: string | null; status: ProfileStatus; is_reference: boolean | null; confirmation_ref: string | null; confirmed_on: string | null; notes: string | null; schema_version: string | null; files: Partial<Record<FileKind, FilePackaging>> };
  payerName: string | null; problems: string[]; warning: string | null; headers: Record<FileKind, Array<{ header: string; columnId: string | null; extra: boolean }>>; cadenceText: Record<FileKind, string[]>; exampleNames: Record<FileKind, string>;
}

export interface ReviewRow { id: string; file_id: string; row_index: number; member_label: string | null; match_reason: string | null; candidates: Candidate[]; file_number: string; kind: FileKind; file_name: string; file_status: string; received_at: string; payer_name: string | null; fromPlan: Record<string, string> }
export interface ReviewQueue { rows: ReviewRow[]; members: Record<string, Record<string, string | null>>; canDecide: boolean }

export interface StaffEntry { type?: '1' | '2'; phone?: string }
export interface Settings { requireSecondApprover: boolean; reviewScore: number; taskAssigneeId: string | null; staff: Record<string, StaffEntry>; csServiceByProgram: Record<string, string>; repeatReferralStatus: Record<string, boolean>; ackDays: Record<string, number>; crosswalks: Record<string, unknown> }

export type Transform = { type: 'trim' | 'upper' | 'lower' | 'digits' } | { type: 'date'; format: string } | { type: 'map'; table: Record<string, string>; otherwise?: 'keep' | 'blank' | 'error' } | { type: 'default' | 'constant'; value: string } | { type: 'concat'; headers: string[]; separator?: string } | { type: 'split'; separator: string; index: number };
export interface MapColumn { header: string; field: string; transforms?: Transform[] }
export interface DryRun { headers: string[]; unmappedHeaders: string[]; missingHeaders: string[]; rows: Array<{ index: number; record: Record<string, unknown>; issues: Array<{ row: number; header: string | null; field: string | null; message: string }> }>; total: number; ready: number; withProblems: number }
