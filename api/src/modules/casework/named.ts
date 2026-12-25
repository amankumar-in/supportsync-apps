// Names written inside a sentence about work. "Names as initials" has to shorten them too (R-375), and the sentence alone does not say which words are names:
// these are the words of the linked people that stand in it. Only words already in the sentence are given back, so nothing is told that was not shown.
import { query } from '../../db/client.js';

export const wordsFound = (text: string, ...names: unknown[]): string => names.filter(Boolean).join(' ').split(/[\s,]+/)
  .filter((w) => w.length > 1 && new RegExp(`(?<![\\p{L}\\p{N}])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'iu').test(text)).join(' ');

/** The people named in the referrals of one member: the person referred and whoever sent them. */
export async function referralNames(agencyId: string, memberId: string): Promise<string[]> {
  const rows = await query<{ names: string }>(`select concat_ws(' ', person_first_name, person_last_name, referrer_name) as names from o_referral where agency_id = $1 and member_id = $2 and deleted_at is null`, [agencyId, memberId]);
  return rows.map((r) => r.names);
}
