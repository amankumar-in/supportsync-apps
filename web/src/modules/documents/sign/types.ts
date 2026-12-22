// Shapes the e-signature screens share (they mirror what /api/esign returns).
export type SignerKind = 'member' | 'helper' | 'staff' | 'outside';
export type FieldType = 'signature' | 'initials' | 'date' | 'text' | 'checkbox';

export interface Suggestion { kind: SignerKind; name: string; email?: string | null; phone?: string | null; member_id?: string | null; contact_id?: string | null; user_id?: string | null; relationship?: string | null; language?: string; note?: string; blocked?: string | null }
export interface SignerInput { key?: string; kind: SignerKind; name: string; email?: string | null; phone?: string | null; member_id?: string | null; contact_id?: string | null; user_id?: string | null; relationship?: string | null; position?: number; language?: 'en' | 'es' }

export interface Signer extends SignerInput {
  id: string; position: number; status: 'waiting' | 'sent' | 'viewed' | 'signed' | 'declined'; language: 'en' | 'es'; identity_check: string; identity_verified_at: string | null; explained_at: string | null; wants_paper_at: string | null;
  staff_explain_needed: boolean; check_tries: number; consent_at: string | null; viewed_at: string | null; signed_at: string | null; method: string | null; method_label: string | null; in_person: boolean; ip: string | null;
  decline_reason: string | null; verbal: { by_name: string; witness: string; recording_reference: string | null; note: string | null } | null; last_notified_at: string | null; has_link: boolean; link_expires_at: string | null; active: boolean; locked: boolean;
}
export interface PlacedField { id: string; signer_id: string; type: FieldType; page: number; x: number; y: number; w: number; h: number; required: boolean; label: string | null; value?: string | null; choice?: string | null }
export interface SignRequest {
  id: string; number: string; title: string; status: 'draft' | 'sent' | 'viewed' | 'partly_signed' | 'completed' | 'declined' | 'expired' | 'voided'; progress: string | null; document_id: string; template_id: string | null;
  member_id: string | null; order_mode: 'sequential' | 'parallel'; identity_check: 'none' | 'dob_phone' | 'code'; message: string | null; expires_at: string | null; remind_every_days: number | null;
  require_explanation: boolean | null; verbal_allowed: boolean | null; category: string | null; source_sha256: string | null; signed_sha256: string | null; signed_document_id: string | null;
  sent_at: string | null; completed_at: string | null; voided_at: string | null; void_reason: string | null; last_reminded_at: string | null; owner_id: string | null; created_at: string;
  _labels?: Record<string, string>;
  explanation: { summary?: string; what_it_means?: string; question?: string; options?: string[]; verbal_script?: string; has_question: boolean };
}
export interface RequestDetail {
  request: SignRequest; document: { id: string; name: string; sha256: string; pages: Array<{ width: number; height: number }> } | null; signers: Signer[]; fields: PlacedField[];
  events: Array<{ at: string; kind: string; label: string; who: string; hash: string; detail: string | null }>;
  settings: { verbal_consent_allowed: boolean; signing_expiry_days: number; reminder_days: number };
}
export interface LinkResult { signer_id: string; url: string | null; delivered: boolean; name?: string }
export interface InboxRow {
  id: string; number: string; title: string; status: string; progress: string | null; member_id: string | null; sent_at: string | null; expires_at: string | null; completed_at: string | null; owner_id: string | null;
  signer_id?: string; my_turn?: boolean; waiting_on?: string[]; signers?: Array<{ name: string; status: string; kind: string; position: number; staff_explain_needed: boolean }> | null;
}
export interface Inbox { mine: InboxRow[]; waiting: InboxRow[]; drafts: InboxRow[]; completed: InboxRow[]; closed: InboxRow[] }

export const KIND_LABEL: Record<SignerKind, string> = { member: 'Member', helper: 'Helper', staff: 'Staff', outside: 'Outside party' };
export const SIGNER_STATUS: Record<string, { label: string; color: string }> = {
  waiting: { label: 'Not their turn yet', color: 'default' }, sent: { label: 'Asked to sign', color: 'blue' }, viewed: { label: 'Opened it', color: 'cyan' }, signed: { label: 'Signed', color: 'green' }, declined: { label: 'Declined', color: 'red' },
};
