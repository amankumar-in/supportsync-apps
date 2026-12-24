/** Shown beside a CIN that does not have the usual form. The same rule as api/src/lib/cin.ts, which the eligibility and charge checks use. */
export function cinNote(value: unknown): string | null {
  const cin = String(value ?? '').toUpperCase().replace(/[\s-]+/g, '');
  if (!cin || /^\d{8}[A-Z]$/.test(cin)) return null;
  return cin.length === 9 ? 'Enter 8 digits and a letter' : `${cin.length} characters entered. A CIN has 9.`;
}

/** The same for a Medicare Beneficiary Identifier: Medicare's own pattern, position by position. */
export function mbiNote(value: unknown): string | null {
  const mbi = String(value ?? '').toUpperCase().replace(/[\s-]+/g, '');
  if (!mbi || /^[1-9][AC-HJKMNP-RT-Y][AC-HJKMNP-RT-Y0-9]\d[AC-HJKMNP-RT-Y][AC-HJKMNP-RT-Y0-9]\d[AC-HJKMNP-RT-Y]{2}\d{2}$/.test(mbi)) return null;
  return mbi.length === 11 ? 'Not the pattern of a Medicare number. Check it against the card.' : `${mbi.length} characters, a Medicare number has 11`;
}
