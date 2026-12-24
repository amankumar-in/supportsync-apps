// A demo or trial agency holds fictional records only (CONS-038): a person's name starts with ZZTEST, and no file is imported. An agency
// marked as neither (made before the console, or our own sales workspace) is not one. Precedent: Salesforce trial and sandbox organizations.
import { fieldError, HttpError } from '../../lib/errors.js';
import { platformInfo } from './tenant-info.js';

interface AgencyLike { settings?: Record<string, unknown> | null }
const REAL_DATA = 'This is a demo agency: real data needs a signed BAA.';
export const isDemoOrTrial = (agency: AgencyLike): boolean => {
  const info = platformInfo(agency); const marked = (agency.settings?.platform as { kind?: string } | undefined)?.kind;
  return Boolean(marked) && !info.company && (info.kind === 'demo' || info.kind === 'trial');
};
/** The record types that name the person who is served, with their first and last name. */
const PERSON: Record<string, [string, string]> = { member: ['first_name', 'last_name'], lead: ['first_name', 'last_name'], referral: ['person_first_name', 'person_last_name'] };
/** Refuses a new or changed name of a served person that is not marked as a test person. A name already on file stays as it is. */
export function assertFictionalName(agency: AgencyLike, object: string, next: Record<string, unknown>, existing: Record<string, unknown> | null): void {
  const fields = PERSON[object]; if (!fields || !isDemoOrTrial(agency)) return;
  const name = (i: number) => String((next[fields[i]!] !== undefined ? next[fields[i]!] : existing?.[fields[i]!]) ?? '').trim();
  if (existing && name(0) === String(existing[fields[0]] ?? '').trim() && name(1) === String(existing[fields[1]] ?? '').trim()) return;
  if ((name(0) || name(1)) && ![name(0), name(1)].some((n) => /^zztest/i.test(n))) throw fieldError(fields[0], `${REAL_DATA} Start a test person’s name with ZZTEST.`);
}
export function assertNoFileImport(agency: AgencyLike): void { if (isDemoOrTrial(agency)) throw new HttpError(409, 'demo_no_import', `${REAL_DATA} Files are not imported here.`); }
