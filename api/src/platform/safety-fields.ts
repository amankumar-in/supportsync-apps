// Fields that staff must always be able to see, because somebody's safety or the law depends on them: no setting, role or page layout takes them away.
// The reason is said to the administrator who tries. The member's head and the documents ask for the same facts in their own way.
const SAFETY = 'It keeps the member safe.'; const CONTACT = 'It says how the member may be reached safely.'; const ALLERGY = 'An allergy warning must be complete.'; const CONSENT = 'It shows what the member agreed to.';
const of = (why: string, keys: string[]) => Object.fromEntries(keys.map((k) => [k, why]));
export const SAFETY_FIELDS: Record<string, Record<string, string>> = {
  member: {
    ...of(SAFETY, ['safety_flags', 'safety_hold', 'safety_notes']),
    ...of(CONTACT, ['confidential_address', 'confidential_phone', 'confidential_reason', 'safe_phone', 'unsafe_to_text', 'discreet_notices', 'phone_no_calls', 'phone_alt_no_calls', 'ok_voicemail', 'ok_text', 'ok_email', 'ok_mail', 'phone_alt_ok_voicemail', 'phone_alt_ok_text']),
    ...of(CONSENT, ['is_minor_consent', 'minor_consent_law']),
  },
  allergy: of(ALLERGY, ['allergen', 'type', 'reaction', 'severity', 'status']),
  consent: of(CONSENT, ['type', 'status', 'declined', 'signed_on', 'expires_on', 'revocation_effective_on', 'categories', 'recipient_name']),
  episode: of(CONSENT, ['consent_basis', 'consent_status', 'consent_recorded_on']),
};
/** Why a field must stay on the page and open to every role, or null when an agency decides that. */
export const mustBeSeen = (object: string, key: string): string | null => SAFETY_FIELDS[object]?.[key] ?? null;
