// The fields of a member that say how to reach them and how it is safe to: they stand in the first card of "Details and family" (modules/members/Reach.tsx) and are left out of the
// list of all other details under it (platform/RecordDetails.tsx), so that each stands once.
export const REACH_GROUPS = {
  phones: ['phone', 'phone_type', 'ok_text', 'ok_voicemail', 'phone_no_calls', 'phone_alt', 'phone_alt_type', 'phone_alt_ok_text', 'phone_alt_ok_voicemail', 'phone_alt_no_calls', 'email', 'ok_email', 'email_declined', 'preferred_contact', 'best_time', 'ok_mail', 'reminder_channel', 'reminders_exempt', 'notices_off', 'staff_assisted', 'contact_checked', 'old_contact_untold'],
  language: ['spoken_language', 'written_language', 'interpreter_needed'],
  home: ['street', 'unit', 'city', 'state', 'zip', 'county', 'housing_status', 'no_fixed_address', 'location_notes', 'location_times', 'location_ask_for', 'mail_returned_on', 'household_size', 'transportation_needed'],
  safe: ['safe_phone', 'unsafe_to_text', 'quiet_start', 'quiet_end', 'discreet_notices', 'confidential_address', 'confidential_phone', 'confidential_reason', 'confidential_by', 'confidential_on', 'safety_flags', 'safety_hold', 'safety_hold_reason', 'safety_notes'],
};
export const REACH: string[] = Object.values(REACH_GROUPS).flat();
/** What is asked for first when it is empty. */
export const REACH_FIRST = ['phone', 'ok_text', 'ok_voicemail', 'email', 'best_time', 'preferred_contact', 'spoken_language', 'interpreter_needed', 'street', 'city', 'zip', 'county', 'housing_status', 'safe_phone', 'safety_flags', 'safety_notes'];
