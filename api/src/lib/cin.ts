import { count } from './words.js';

/** A Medi-Cal CIN is 9 characters, 8 digits and a letter. Another length is kept as typed and said wherever it matters; it is never changed to fit. */
export function cinWarning(value: unknown): string | null {
  const cin = String(value ?? '').toUpperCase().replace(/[\s-]+/g, '');
  if (!cin || /^\d{8}[A-Z]$/.test(cin)) return null;
  return cin.length === 9 ? 'The Medi-Cal ID (CIN) is not 8 digits and a letter.' : `The Medi-Cal ID (CIN) has ${count(cin.length, 'character')}. A CIN has 9: 8 digits and a letter.`;
}
