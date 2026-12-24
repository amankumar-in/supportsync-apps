/** Shown beside a CIN that does not have the usual form. The same rule as api/src/lib/cin.ts, which the eligibility and charge checks use. */
export function cinNote(value: unknown): string | null {
  const cin = String(value ?? '').toUpperCase().replace(/[\s-]+/g, '');
  if (!cin || /^\d{8}[A-Z]$/.test(cin)) return null;
  return cin.length === 9 ? 'Enter 8 digits and a letter' : `${cin.length} characters entered. A CIN has 9.`;
}
