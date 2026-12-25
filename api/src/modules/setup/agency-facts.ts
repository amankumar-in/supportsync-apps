// What an agency has: one definition for each count, wherever it is shown (Admin, Staff overview, single sign-on, the onboarding plan and the console). Active staff are the people who can sign in;
// somebody invited who has not joined yet is counted beside them, never among them.
import { query } from '../../db/client.js';

const live = (table: string, more = '') => (a: string) => `(select count(*)::int from o_${table} x where x.agency_id = ${a} and x.deleted_at is null${more})`;
const people = (status: string, more = '') => (a: string) => `(select count(*)::int from membership x join "user" u on u.id = x.user_id where x.agency_id = ${a} and x.status = '${status}' and u.email not like '%@system.supportsync.invalid'${more})`;
/** Each as SQL for the expression that holds the agency's ID. */
export const AGENCY_COUNTS = {
  staff: people('active'), invited: people('invited'), no_two_factor: people('active', ' and not coalesce(u.two_factor_enabled, false)'), administrators: people('active', ` and 'agency_admin' = any(held_role_keys(x.agency_id, x.user_id))`),
  sites: live('site'), programs: live('program', ` and coalesce(x.status, 'active') = 'active'`), payers: live('payer'), members: live('member'),
};
export type AgencyCount = keyof typeof AGENCY_COUNTS;
export async function agencyCounts<K extends AgencyCount>(agencyId: string, which: readonly K[]): Promise<Record<K, number>> {
  const [r] = await query<Record<K, number>>(`select ${which.map((k) => `${AGENCY_COUNTS[k]('$1::uuid')} as ${k}`).join(', ')}`, [agencyId]); return r!;
}
/** What the profile of an agency still lacks before a claim, a letter or a plan can use it. */
export function profileLacks(a: { legal_name?: unknown; npi?: unknown; tax_id?: unknown; phone?: unknown; address?: unknown }): string[] {
  const address = (a.address ?? {}) as Record<string, unknown>;
  return [!a.legal_name && 'legal name', !a.npi && 'NPI', !a.tax_id && 'tax ID', !a.phone && 'phone', !address.street && 'street address',
    // A letter prints the whole line: a street without its city, state or ZIP code is an address nobody can answer to.
    Boolean(address.street) && !address.city && 'city', Boolean(address.street) && !address.state && 'state', Boolean(address.street) && !address.zip && 'ZIP code'].filter(Boolean) as string[];
}
