/** What a person must know before using a number of a member or of another address: said wherever the number is shown. Only an explicit "no" counts: an empty answer means nobody has asked. */
export function phoneNotes(record: Record<string, unknown>, key: string): string[] {
  const main = key === 'phone'; if (!main && key !== 'phone_alt') return [];
  const no = (k: string) => record[k] === false; const yes = (k: string) => record[k] === true;
  return [
    yes(main ? 'phone_no_calls' : 'phone_alt_no_calls') && 'Do not call',
    main && no('ok_call') && 'Do not call',
    no(main ? 'ok_voicemail' : 'phone_alt_ok_voicemail') && 'No voicemail',
    no(main ? 'ok_text' : 'phone_alt_ok_text') && 'No texts',
    (yes('confidential_phone') || yes('confidential')) && 'Confidential',
  ].filter((x): x is string => Boolean(x));
}

/** The number of a member that a person dials. Where a safe number is recorded, the screens offer that one to press, as the call tasks of the
 *  server do (api messaging/call-instead.ts), and the other number is read. This is about what a screen offers, not about what may be sent. */
export function dialOf(record: Record<string, unknown> | null | undefined): { dial: string | null; safe: boolean; other: string | null } {
  const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v : null); const safe = text(record?.safe_phone); const phone = text(record?.phone);
  return safe ? { dial: safe, safe: true, other: phone && phone.replace(/\D/g, '') !== safe.replace(/\D/g, '') ? phone : null } : { dial: phone, safe: false, other: null };
}

/** What is true of the safe number itself: only what the member said of every call. A mark of the other number ("Do not call") is not carried over. */
export const safeNotes = (record: Record<string, unknown>): string[] => (record.ok_voicemail === false ? ['No voicemail'] : []);
/** What is said of the other number, beside it. */
export const otherNotes = (record: Record<string, unknown>): string[] => phoneNotes(record, 'phone').filter((n) => n !== 'No voicemail');

/** What stops a call is an alarm; how a text or voicemail is taken is only said. */
export const noteLook = (notes: string[]): string => (notes.every((n) => n === 'No texts' || n === 'No voicemail') ? 'ss-phone-note is-mild' : 'ss-phone-note');
