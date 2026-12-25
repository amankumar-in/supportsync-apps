// Shapes the e-signature screens share (they mirror what /api/esign returns).
export type SignerKind = 'member' | 'helper' | 'staff' | 'outside';
export type FieldType = 'signature' | 'initials' | 'date' | 'name' | 'email' | 'company' | 'title' | 'text' | 'number' | 'checkbox' | 'radio' | 'dropdown' | 'attachment' | 'formula' | 'approval' | 'note' | 'drawing' | 'payment';
export type Role = 'signer' | 'in_person' | 'approver' | 'copy' | 'viewer' | 'witness' | 'editor';
export type IdentityCheck = 'none' | 'dob_phone' | 'code' | 'access_code' | 'phone_code' | 'sso' | 'id_check';
export const ROLE_LABEL: Record<Role, string> = { signer: 'Signer', in_person: 'Signs in person', approver: 'Approver', copy: 'Receives a copy', viewer: 'Must view', witness: 'Witness', editor: 'Editor' };
/** Who can have fields on the page. */
export const fills = (role: Role) => role !== 'copy' && role !== 'viewer' && role !== 'editor';
export const signs = (role: Role) => role === 'signer' || role === 'in_person' || role === 'witness';
export interface FieldProps { readOnly?: boolean; value?: string; prefill?: string; writeback?: boolean; validation?: string | null; pattern?: string; maxLength?: number; tooltip?: string; showWhen?: { field: string; value: string } | null; options?: string[]; formula?: string; amount?: number }

export interface Suggestion { kind: SignerKind; name: string; email?: string | null; phone?: string | null; member_id?: string | null; contact_id?: string | null; user_id?: string | null; relationship?: string | null; language?: string; note?: string; blocked?: string | null }
export interface SignerInput { key?: string; kind: SignerKind; name: string; email?: string | null; phone?: string | null; member_id?: string | null; contact_id?: string | null; user_id?: string | null; relationship?: string | null; position?: number; language?: 'en' | 'es'; role?: Role; identity?: IdentityCheck | null; /** Typed by the sender; never sent back by the server. */ access_code?: string | null; has_access_code?: boolean; only_when?: { field: string; value: string } | null; wait_days?: number | null; message?: string | null; sees?: number[] | null; wants?: Array<{ key?: string; label: string; required?: boolean }> | null }

export interface Signer extends SignerInput {
  role: Role; not_sent: string | null; attached: Array<{ key: string; name: string; document_id: string }> | null; meaning: string | null;
  id: string; position: number; status: 'waiting' | 'sent' | 'viewed' | 'signed' | 'declined' | 'skipped'; not_before: string | null; proof: string | null; language: 'en' | 'es'; identity_check: string; identity_verified_at: string | null; explained_at: string | null; wants_paper_at: string | null;
  staff_explain_needed: boolean; check_tries: number; consent_at: string | null; viewed_at: string | null; signed_at: string | null; method: string | null; method_label: string | null; in_person: boolean; /** Signed on their own phone during a video visit. */ visit?: boolean; ip: string | null;
  decline_reason: string | null; verbal: { by_name: string; witness: string; recording_reference: string | null; note: string | null } | null; typed_other?: string | null; last_notified_at: string | null; has_link: boolean; link_expires_at: string | null; active: boolean; locked: boolean;
}
export interface PlacedField { id: string; signer_id: string; type: FieldType; page: number; x: number; y: number; w: number; h: number; required: boolean; label: string | null; value?: string | null; choice?: string | null; name?: string | null; props?: FieldProps | null }
export interface SignRequest {
  id: string; number: string; title: string; status: 'draft' | 'sent' | 'viewed' | 'partly_signed' | 'completed' | 'declined' | 'expired' | 'voided'; progress: string | null; document_id: string; template_id: string | null;
  member_id: string | null; related_object: string | null; related_id: string | null; order_mode: 'sequential' | 'parallel'; identity_check: IdentityCheck; message: string | null; expires_at: string | null; remind_every_days: number | null;
  require_explanation: boolean | null; verbal_allowed: boolean | null; category: string | null; source_sha256: string | null; signed_sha256: string | null; signed_document_id: string | null;
  parts: Array<{ document_id: string; name: string; from: number; to: number }> | null; first_reminder_days: number | null; expiry_warning_days: number | null; may_pass_on: boolean | null;
  sent_at: string | null; completed_at: string | null; voided_at: string | null; void_reason: string | null; last_reminded_at: string | null; owner_id: string | null; created_at: string;
  _labels?: Record<string, string>;
  explanation: { summary?: string; what_it_means?: string; question?: string; options?: string[]; verbal_script?: string; has_question: boolean };
}
export interface RequestDetail {
  request: SignRequest; document: { id: string; name: string; sha256: string; pages: Array<{ width: number; height: number }> } | null; signers: Signer[]; fields: PlacedField[];
  questions: Array<{ id: string; signer_id: string; question: string; asked_at: string; answer: string | null; answered_name: string | null; answered_at: string | null }>; basis: Array<{ signer_id: string; name: string; words: string; signed: boolean }>; offers: Array<{ field_id: string; target: string; label: string; value: string; current: string }>;
  paper_only: string[]; /** Whether a recorded verbal consent can be used for this member, and if not, why. */ verbal?: { ok: boolean; why: string | null }; /** Who can no longer open their link, and why. */ stopped?: Array<{ signer_id: string; why: string }>;
  events: Array<{ at: string; kind: string; label: string; who: string; hash: string; detail: string | null }>;
  settings: { signing_expiry_days: number; reminder_days: number }; /** This request waits for me, its editor. */ my_edit: boolean; ways: { phone_code: boolean; sso: string | null; id_check: string | null };
}
export interface LinkResult { signer_id: string; url: string | null; delivered: boolean; refused?: string; off?: boolean; name?: string }
export interface InboxRow { nothing_went?: boolean;
  id: string; number: string; title: string; status: string; progress: string | null; member_id: string | null; sent_at: string | null; expires_at: string | null; completed_at: string | null; owner_id: string | null;
  consent_basis?: string | null;
  /** The member it is about, or null. */ member_name?: string | null; signer_id?: string; my_role?: Role; my_turn?: boolean; waiting_on?: string[]; signers?: Array<{ name: string; status: string; kind: string; position: number; staff_explain_needed: boolean }> | null;
}
export interface Inbox { mine: InboxRow[]; waiting: InboxRow[]; drafts: InboxRow[]; completed: InboxRow[]; closed: InboxRow[] }
export interface SigningSettings { signing_expiry_days: number; reminder_days: number; first_reminder_days: number; expiry_warning_days: number; require_meaning: boolean; disclosure_approval: string; law_confirmed: string; wording: SignWording; standard_wording: Record<'en' | 'es', Record<WordingKey, string>> }
export type WordingKey = 'ask_subject' | 'ask' | 'copy_subject' | 'copy' | 'welcome' | 'thanks';
/** The agency's own words. Its Spanish is used once somebody who read it is named. */
export interface SignWording { en: Partial<Record<WordingKey, string>>; es: Partial<Record<WordingKey, string>>; es_reviewed_by: string }

export const KIND_LABEL: Record<SignerKind, string> = { member: 'Member', helper: 'Helper', staff: 'Staff', outside: 'Outside party' };
export const SIGNER_STATUS: Record<string, { label: string; color: string }> = {
  waiting: { label: 'Not their turn yet', color: 'default' }, sent: { label: 'Asked to sign', color: 'blue' }, viewed: { label: 'Opened', color: 'cyan' }, signed: { label: 'Signed', color: 'green' }, declined: { label: 'Declined', color: 'red' }, skipped: { label: 'Not needed', color: 'default' },
};

/** The identity checks a sender can choose, with why one cannot be used here. */
export const identityOptions = (ways: RequestDetail['ways'], who: 'request' | SignerKind) => [
  { value: 'none', label: 'Private link only' },
  ...(who === 'member' || who === 'request' ? [{ value: 'dob_phone', label: 'Date of birth and last 4 phone digits' }] : []),
  { value: 'code', label: 'Code by text or email' },
  { value: 'phone_code', label: `Code by phone call${ways.phone_code ? '' : ' (not connected)'}`, disabled: !ways.phone_code },
  ...(who === 'request' ? [] : [{ value: 'access_code', label: 'Access code from you' }]),
  ...(who === 'member' ? [] : [{ value: 'sso', label: ways.sso ? `Sign-in with ${ways.sso}` : 'Sign-in with an outside account (not connected)', disabled: !ways.sso }]),
  { value: 'id_check', label: ways.id_check ? `Government ID, checked by ${ways.id_check}` : 'Government ID check (not connected)', disabled: !ways.id_check },
];
