// Shapes and reads for the consent ledger, the sharing check and the disclosure log (docs/api/clinical.md).
import dayjs from 'dayjs';
import { cPost, useClinical } from '../api';

export interface ConsentRow {
  id: string; number: string | null; member_id: string; episode_id: string | null; type: string; form_number: string | null; form_edition: string | null; title: string | null;
  status: string; declined: boolean | null; declined_on: string | null; criteria: Record<string, boolean> | null; choices: Record<string, string> | null;
  contact_choice: string | null; contact_phone: string | null; categories: string[] | null; recipient_name: string | null; recipient_organization_id: string | null; purpose: string | null;
  signers: string[] | null; signer_name: string | null; signer_relationship: string | null; legal_rep_authority: boolean | null; determined_by: string | null; method: string | null;
  signed_on: string | null; received_on: string | null; expires_on: string | null; expiry_event: string | null; guardianship_changed_on: string | null;
  revocation_signed_on: string | null; revocation_received_on: string | null; revocation_effective_on: string | null; revocation_method: string | null; revocation_form: string | null;
  superseded_on: string | null; superseded_by_id: string | null; ended_on: string | null; ended_reason: string | null; document_ref: string | null; recording_ref: string | null; witness: string | null;
  document_id?: string | null; signature_request_id?: string | null; child_treatment?: boolean | null; consent_basis?: string | null; collected_by: string | null; reminder_on: string | null; notes: string | null; created_at: string; created_by: string | null;
}
export interface AscmiPanel {
  id?: string; type?: string; formNumber?: string | null; status: string; signedOn?: string | null; expiresOn?: string | null; choices?: Record<string, string>; contactChoice?: string | null;
  signers?: string[]; revocationEffectiveOn?: string | null; message?: string;
}
/** `kinds` is empty for everything. */
export interface SharingLimit { id: string; number: string; state: 'agreed' | 'waiting'; who: 'organization' | 'contact' | 'person' | 'health_plan' | null; name: string | null; since: string; kinds: string[]; care_from: string | null; care_to: string | null; aside_until: string | null; /** Whether this person may open the request, and then the start of the member's words when nobody was named yet. */ open: boolean; asked: string | null }
export interface ConsentPanel {
  /** Whether a recorded verbal consent can be used for this member, and if not, why. */ verbal?: { ok: boolean; why: string | null };
  member: { id: string; name: string; date_of_birth: string | null; minor: boolean | null; turns18On: string | null; under_own_age: boolean; adult_age: number; own_age: number };
  ascmi: AscmiPanel;
  checklist: Array<{ type: string; status: string; consentId: string | null; signedOn: string | null; expiresOn: string | null }>;
  /** Consent forms signed as a plain paper: no choices were asked, so no consent is on record. */ plain?: Array<{ type: string; name: string; number: string; signed_on: string | null }>;
  consents: ConsentRow[]; /** Consents about the whole member whose words closed them with a restricted case: only that there is one, and its dates. */ restricted?: Array<{ status: string; signed_on: string | null; declined_on: string | null; expires_on: string | null; ended_on: string | null }>;
  medications?: Array<{ id: string; medication: string; authorization: string; on: string | null; expires: string | null; order_status: string; state: 'active' | 'expired' | 'stopped'; document_id: string | null }>;
  /** Every two programs with an open case, and the basis on which they share. */ programs?: Array<{ a: { id: string; name: string }; b: { id: string; name: string }; basis: string | null; detail: string | null; by: string | null; at: string | null }>;
  /** Whom the member asked us not to share with: agreed, or waiting for an answer. */ limits: { list: SharingLimit[] };
  /** Where a signed permission for substance use information is not in force, and why. */ sud_notes: Record<string, string>;
}
export const useConsentPanel = (memberId: string | undefined) => useClinical<ConsentPanel>(['consents', memberId], memberId ? `/members/${memberId}/consents` : null);

export interface AscmiForm {
  type: 'ascmi_ab133' | 'ascmi_non_ab133'; formNumber: string; edition: string; permissions: Array<{ key: string; text: string; answers: string[] }>;
  contactChoices: string[]; revocationForm: { number: string; edition: string }; notes: string[];
}
export const loadAscmiForm = (criteria: { managed_care: boolean; bh_services: boolean; ji_prerelease: boolean }) => cPost<AscmiForm>('/consents/ascmi-form', criteria);

export interface ShareDecision { category: string; allowed: boolean; reason: string; basis: string; consent_id: string | null; next: 'offer_consent' | 'privacy_review' | 'limited' | null; limit_id?: string; on?: string }
export interface ShareCheck { allowed: boolean; decisions: ShareDecision[] }
export interface ShareQuestion { memberId: string; categories: string[]; recipientName?: string | null; recipientOrganizationId?: string | null; purpose?: string; on?: string; outOfState?: boolean }
export const checkSharing = (question: ShareQuestion) => cPost<ShareCheck>('/disclosures/check', question);

export interface DisclosureRow {
  id: string; number: string | null; disclosed_at: string; recipient_name: string; purpose: string; purpose_detail: string | null; categories: string[] | null; description: string;
  route: string | null; delivery?: 'waiting' | 'received' | 'failed' | null; delivery_on?: string | null; legal_basis: string; basis_detail: string | null; disclosed_by_name: string | null; correction: string | null; consent_id: string | null; voided: boolean | null; corrects: string | null; corrected_by: string | null; suspended_until: string | null;
}
export function useDisclosures(memberId: string | undefined, from?: string | null, to?: string | null) {
  const query = [from ? `from=${from}` : '', to ? `to=${to}` : ''].filter(Boolean).join('&');
  return useClinical<{ disclosures: DisclosureRow[] }>(['disclosures', memberId, from ?? null, to ?? null], memberId ? `/members/${memberId}/disclosures${query ? `?${query}` : ''}` : null, { keep: true });
}

export const isAscmiType = (type: string | null | undefined) => type === 'ascmi_ab133' || type === 'ascmi_non_ab133';
/** The short name staff use for each permission on the ASCMI forms. The full sentence comes from the server. */
export const PERMISSION_LABEL: Record<string, string> = {
  SUD_PART2: 'Substance use treatment records (Part 2)', HOUSING: 'Housing information', MENTAL_HEALTH: 'Mental health information',
  IDD: 'Intellectual and developmental disability information', HIV: 'HIV test results', GENETIC: 'Genetic test results',
};
export const AB133_QUESTIONS: Array<{ key: 'managed_care' | 'bh_services' | 'ji_prerelease'; label: string }> = [
  { key: 'managed_care', label: 'Is the member enrolled in a Medi-Cal managed care plan?' },
  { key: 'bh_services', label: 'Is the member receiving behavioral health services under Medi-Cal?' },
  { key: 'ji_prerelease', label: 'Is the member involved in the criminal legal system and qualifying for pre-release Medi-Cal benefits?' },
];
export const BASIS_LABEL: Record<string, string> = {
  ascmi_permission: 'Permission on the ASCMI form', ab133: 'AB 133 (no extra consent needed)', treatment_payment_operations: 'Treatment, payment, operations and care coordination',
  release_of_information: 'Signed release of information', required_by_law: 'Required by law', none: 'No basis',
};
export const NEXT_LABEL: Record<string, string> = { offer_consent: 'Offer the member a consent form, or leave this information out.', privacy_review: 'Ask the privacy officer before sharing.', limited: 'Leave it out. Only the member can end this limit.' };

/** Whole days from today until a date (negative when past). */
export const daysUntil = (day: string | null | undefined, today: string) => (day ? dayjs(String(day).slice(0, 10)).diff(dayjs(today), 'day') : null);
export const day = (value: unknown) => (value ? String(value).slice(0, 10) : null);
