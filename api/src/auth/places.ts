// One sign-in for everybody: after the password (and the second step) the server says which parts of SupportSync this account can open.
// It says nothing before that, and it opens nothing: every route still checks its own access (requireMember, requireView, requireOperator).
import { queryAs } from '../db/client.js';
import { dayIn, DEFAULT_ZONE } from '../lib/agency-date.js';

export type Place = 'staff' | 'member' | 'console';

export async function placesOf(userId: string): Promise<Place[]> {
  const [row] = await queryAs<{ staff: boolean; member: boolean; console: boolean; had_member: boolean }>('sign-in', `select
      exists (select 1 from membership m join agency g on g.id = m.agency_id where m.user_id = $1 and m.status = 'active' and g.settings->'platform'->>'company' is distinct from 'true') as staff,
      exists (select 1 from portal_account where user_id = $1 and status = 'active') as member,
      exists (select 1 from portal_account where user_id = $1) as had_member,
      exists (select 1 from platform_admin a left join pc_operator o on o.user_id = a.user_id where a.user_id = $1 and (o.ends_on is null or o.ends_on >= $2::date)) as console`, [userId, dayIn(DEFAULT_ZONE)]);
  const places = (['staff', 'member', 'console'] as const).filter((p) => row?.[p]);
  // An account with nothing open any more still goes somewhere that says so in words: the member website for a member or helper, else the staff app.
  return places.length ? places : [row?.had_member ? 'member' : 'staff'];
}
