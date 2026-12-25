// The home address on file, offered when a member says they are at home and named in an emergency while the location is not confirmed. It is read from the member as this
// person may see them; a confidential address is never offered, and neither is one that is masked or that says the member has no fixed address.
import type { RecordRow } from '../../platform/types.js';

export interface HomeOnFile { place: string; state: string | null }
const said = (v: unknown): string | null => (typeof v === 'string' && v.trim() && !v.includes('•') ? v.trim() : null);
export function homeOnFile(member: RecordRow | Record<string, unknown> | null | undefined): HomeOnFile | null {
  if (!member || member.confidential_address === true || member.no_fixed_address === true) return null;
  const street = said(member.street); const city = said(member.city); if (!street) return null;
  return { place: [[street, said(member.unit)].filter(Boolean).join(' '), [city, said(member.zip)].filter(Boolean).join(' ')].filter(Boolean).join(', '), state: said(member.state) };
}
