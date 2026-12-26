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

/** The number of a member that may be dialed. Where a safe number is recorded, it is that one, and the other number is only read (COMP-160):
 *  every place that offers a member's number to press or to fill in asks here. */
export function dialOf(record: Record<string, unknown> | null | undefined): { dial: string | null; safe: boolean; other: string | null } {
  const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v : null); const safe = text(record?.safe_phone); const phone = text(record?.phone);
  return safe ? { dial: safe, safe: true, other: phone && phone.replace(/\D/g, '') !== safe.replace(/\D/g, '') ? phone : null } : { dial: phone, safe: false, other: null };
}
