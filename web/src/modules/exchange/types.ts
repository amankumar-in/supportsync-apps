// Shapes returned by the plan files API (api/src/routes/exchange.ts and the actions of api/src/modules/exchange).
export type FileKind = 'MIF' | 'ECM_RTF' | 'OUTREACH' | 'CS_AUTH' | 'CS_RTF';
export type ProfileStatus = 'reference' | 'fictional' | 'not_confirmed' | 'confirmed';
export type SendRoute = 'sftp' | 'portal' | 'secure_email';

export interface FileSummary { id: FileKind; name: string; plain: string; title: string; direction: 'inbound' | 'outbound'; source: string; edition: string; cadenceAsPrinted: string; columns: number; required: number; conditional: number; ifApplicable: number; optional: number }
export interface PayerOption { id: string; name: string; short_name: string | null; type: string; ack_window_days: number | null }
export interface ProfileOption { id: string; name: string; payer_id: string | null; status: ProfileStatus; is_reference: boolean | null; confirmation_ref: string | null; confirmed_on: string | null; enabled: FileKind[] }
export interface ConnectionOption { id: string; name: string; payer_id: string; status: string | null; route: string | null; last_test_ok: boolean | null; last_tested_at: string | null; send_plan_files: 'off' | 'ask' | 'made' | null; offered_fingerprint: string | null; file_encryption: string | null; secretIsSet: boolean }
export interface Options {
  today: string; schemaVersion: string; statewideNote: string; notConfirmedWarning: string; files: FileSummary[]; payers: PayerOption[]; programs: Array<{ id: string; name: string; type: string }>; people: Array<{ id: string; name: string }>;
  profiles: ProfileOption[]; connections: ConnectionOption[]; routes: Array<{ value: string; label: string }>; extraSources: Array<{ value: string; label: string }>; nameParts: Array<{ value: string; label: string }>; sampleOffered: boolean; questionsForPlan: string[];
  can: { receive: boolean; work: boolean; send: boolean; manage: boolean; rows: boolean; setup: boolean; createSetup: boolean; connections: boolean; seeConnections: boolean; maps: boolean; editMaps: boolean; importData: boolean; exportData: boolean };
}

export interface Reply { answer: 'accepted' | 'rejected' | 'correction'; on: string; reference: string | null; note: string | null; document_id: string | null; by: string }
export interface AcceptedWarning { key: string; message: string; rows: number; reason: string; byName: string; at: string }
export interface FileRow {
  id: string; number: string; kind: FileKind | 'CUSTOM'; direction: 'inbound' | 'outbound'; status: string; payer_id: string | null; payer_name: string | null; profile_id: string | null; profile_name: string | null; profile_status: ProfileStatus | null; profile_version: number | null; schema_version: string | null;
  practice: boolean | null; entered_by_hand?: boolean | null; period_start: string | null; period_end: string | null; file_name: string | null; sha256: string | null; size_bytes: number | null; source: string | null; remote_path: string | null; row_count: number | null; error_count: number | null; warning_count: number | null; rows_to_fix?: number; scope?: 'full' | 'additions' | null; notes: string | null;
  counts: (Record<string, number> & { scopeReason?: string }) | null; header_problems: Array<{ level: 'error' | 'warning'; message: string }> | null; changes: { comparedWith: { id: string; number: string }; new: number; changed: number; same: number; dropped: Array<{ key: string; name: string }> } | null;
  version: number | null; previous_file_id: string | null; created_at: string; deleted_at: string | null; submitted_at: string | null; approved_at: string | null; generated_at: string | null; applied_at: string | null; delivered_at: string | null; delivery_route: string | null; delivery_reference: string | null; warning_reasons?: AcceptedWarning[] | null;
  ack_reference: string | null; plan_replies?: Reply[] | null; ack_on: string | null; received_by_name: string | null; prepared_by_name: string | null; approved_by_name: string | null; delivered_by_name: string | null; applied_by_name: string | null; ack_recorded_by_name: string | null; prepared_by: string | null;
}
export interface EventRow { id: string; at: string; user_name: string | null; action: string; summary: string | null }
export interface Proof { document_id: string; what: string; on: string; by: string; name: string }
export interface FileView {
  file: FileRow; events: EventRow[]; versions: Array<{ id: string; number: string; version: number; status: string; delivered_at: string | null }>; kindName: string; summary: Record<string, number>; warning: string | null; outOfDate: string | null;
  rules: { requireSecondApprover: boolean; youPrepared: boolean }; connection: boolean; warnings: Array<{ key: string; message: string; rows: number }>; route: SendRoute | 'not_set' | null; proof: Proof[]; duplicate?: boolean; appliedNow?: number; nothingToDo?: boolean;
}

export interface Fix { object?: string; id?: string; path?: string; label: string }
export interface Problem { row: number; column: string | null; label: string | null; level: 'error' | 'warning'; code: string; message: string; fix?: Fix | null }
export interface Candidate { id: string; name: string; reasons: string[]; score: number }
export interface RowResult { action: string; memberId?: string; memberCreated?: boolean; referralId?: string; referralCreated?: boolean; authorizationsCreated?: number; authorizationsUpdated?: number; taskIds?: string[]; differences?: Array<{ field: string; label: string; ours: string; plan: string }>; error?: string }
export interface DataRow {
  id: string; row_index: number; raw: Record<string, string>; values: Record<string, string>; extras: Record<string, string>; problems: Problem[]; member_id: string | null; member_label: string | null; match_status: string | null; match_reason: string | null;
  candidates: Candidate[]; change: string | null; change_cells: Array<{ column: string; label: string; from: string; to: string }>; overrides: Record<string, { value: string; reason: string; byName: string; at: string }>; links: Fix[]; excluded: boolean; excluded_reason: string | null; result: RowResult | null; applied_at: string | null; owner: { id: string; name: string } | null;
}
export interface ColumnInfo { id: string; label: string; table: string; requirement: string; format: string; codes: string | null }
export interface RowsPage { rows: DataRow[]; total: number; page: number; pageSize: number; columns: ColumnInfo[]; labels: Record<string, Record<string, string>> }

export interface CalendarItem {
  key: string; kind: FileKind; kindName: string; direction: 'inbound' | 'outbound'; payerId: string; payerName: string; profileId: string; profileStatus: ProfileStatus; label: string; due: string; windowStart: string | null; stage: string; rowsToFix: number;
  periodStart: string | null; periodEnd: string | null; state: 'done' | 'overdue' | 'in_progress' | 'due_today' | 'upcoming'; timingConfirmed: boolean; basis: string | null; source: PublicSource | null; file: { id: string; number: string; status: string } | null; message: string | null;
}
export interface Overview { today: string; counts: Record<string, number>; calendar: CalendarItem[]; recent: FileRow[]; unconfirmed: Array<{ id: string; name: string; payer_name: string }>; statewideNote: string }

export interface SchemaColumn { id: string; table: string; label: string; requirement: string; requirementLabel: string; condition: string | null; conditionText: string | null; format: string; formatText: string | null; codes: string | null; values: Array<{ code: string; meaning: string }>; listed: string | null; page: number | null; source: string; nullMeaning: string | null }
export interface SchemaFile { id: FileKind; name: string; plain: string; title: string; direction: 'inbound' | 'outbound'; sourceTitle: string; edition: string; effectiveOn: string; version: string; cadenceAsPrinted: string; columns: SchemaColumn[] }
export interface Schemas { version: string; note: string; files: SchemaFile[]; codeLists: Record<string, Array<{ code: string; meaning: string }>>; sourceIssues: Array<{ source: string; page: string; issue: string }> }

export interface PublicSource { title: string; date?: string | null; url?: string | null }
export type Due = { kind: 'day_of_month'; day: number } | { kind: 'business_day'; n: number } | { kind: 'last_business_week' } | { kind: 'weekday'; weekday: number };
export interface Cadence { every: 'month' | 'quarter' | 'week' | 'two_weeks' | 'as_agreed'; quarterMonth?: 1 | 2 | 3; due: Due; fileName?: string; scope?: 'full' | 'additions'; source?: PublicSource | null; reports?: 'same_month' | 'previous_month'; label?: string; basis?: string; confirmed?: boolean }
export interface ExtraColumn { proposed?: boolean; header: string; mutuallyAgreed: boolean; agreementRef?: string; position?: 'start' | 'end'; source?: string }
export interface FilePackaging {
  enabled?: boolean; format?: 'csv' | 'xlsx'; sheet?: string; delimiter?: string; quoting?: string; encoding?: string; lineEnding?: string; headerTabs?: FileKind[]; authorizationNumber?: { means: 'by_letter' | 'outreach' | 'services'; confirmed?: boolean }; source?: PublicSource | null;
  header?: 'label' | 'id'; order?: string[]; rename?: Record<string, string>; extraColumns?: ExtraColumn[]; dateFormat?: string; valueMaps?: Record<string, Record<string, string>>; refusedCodes?: Record<string, string[]>; extraCodes?: Record<string, Array<{ code: string; meaning: string }>>; fileName?: string; cadences?: Cadence[]; route?: string; notes?: string;
}
export type Files = Partial<Record<FileKind, FilePackaging>>;
export interface ProfileVersion { id: string; version: number | null; effective_on: string; reason: string; status: string; changed_by_name: string; changed_at: string; applied_at: string | null; snapshot: { name?: string; files: Files; holidays?: string[]; confirmationRef?: string | null } }
export interface ProfileDetail {
  profile: { id: string; delivery_route?: string | null; name: string; payer_id: string | null; status: ProfileStatus; is_reference: boolean | null; confirmation_ref: string | null; confirmed_on: string | null; notes: string | null; schema_version: string | null; files: Files; holidays: string[] | null; confirmation_document_id?: string | null };
  payerName: string | null; problems: string[]; warning: string | null; askFor: Array<{ kind: FileKind; why: string }>; versions: ProfileVersion[]; proposed: Array<{ kind: FileKind; header: string }>;
  headers: Record<FileKind, Array<{ header: string; columnId: string | null; extra: boolean }>>; cadenceText: Record<FileKind, string[]>; exampleNames: Record<FileKind, string>; cadenceNames: Record<FileKind, Array<string | null>>;
}

export interface ReviewRow { id: string; file_id: string; row_index: number; member_label: string | null; match_status: string; match_reason: string | null; fits: 'matched' | 'new' | null; candidates: Candidate[]; problems: Problem[]; owner_id: string | null; owner_name: string | null; asked_on: string | null; asked_note: string | null; file_number: string; kind: FileKind; file_name: string; file_status: string; received_at: string; payer_name: string | null; fromPlan: Record<string, string> }
export interface ReviewQueue { rows: ReviewRow[]; members: Record<string, Record<string, string | null>>; canDecide: boolean }

export interface Send { id: string; file_id: string; number: string; kind: string; payer: string | null; route: SendRoute; destination: string | null; key: string; by_hand: boolean; state: 'sending' | 'waiting' | 'unsure' | 'failed' | 'sent' | 'simulated' | 'lost' | 'cancelled'; state_label: string; tries: number; next_try_at: string | null; sent_at: string | null; by: string | null; owner_id: string | null; owner: string | null; reference: string | null; name: string | null; encrypted: boolean; fingerprint: string | null; problem: string | null }
export interface SendApproval { route: SendRoute; reason: string; by_name: string; at: string }

export interface StaffEntry { type?: '1' | '2'; phone?: string }
export interface Settings {
  requireSecondApprover: boolean; reviewScore: number; taskAssigneeId: string | null; backupId: string | null; inboundGraceDays: number; reminderDays: number; maxFileMb: number; staff: Record<string, StaffEntry>; csServiceByProgram: Record<string, string>; repeatReferralStatus: Record<string, boolean>; ackDays: Record<string, number>;
  crosswalks: Record<string, unknown> & { outreachMethod?: Record<string, string | null>; interactionMethod?: Record<string, string | null> };
}
