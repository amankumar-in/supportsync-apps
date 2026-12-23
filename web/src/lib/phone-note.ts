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
