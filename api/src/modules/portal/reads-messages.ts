// Can this member, or this helper, read a secure message in the member app today? Asked before one is sent, so that a message never waits where nobody can open it.
import { query } from '../../db/client.js';
import { dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import { effectiveScopes, type ContactFacts, type GrantFacts, type MemberFacts, type Scope } from './access.js';
import './tables.js';

type Reader = { object: 'member' | 'member_contact'; id: string };
export const readsMessages = (agencyId: string, person: Reader): Promise<boolean> => opensOnWebsite(agencyId, person, 'messages');
/** The same question for another part of the member website, for example a guarantor and the bills. */
export async function opensOnWebsite(agencyId: string, person: Reader, scope: Scope): Promise<boolean> {
  const [agency] = await query<{ timezone: string; hidden: boolean }>(`select timezone, coalesce(settings->'portal'->'hidden' ? $2, false) as hidden from agency where id = $1`, [agencyId, scope]);
  if (!agency || agency.hidden) return false;
  if (person.object === 'member') return (await query(`select 1 from portal_account where agency_id = $1 and member_id = $2 and kind = 'member' and status = 'active' limit 1`, [agencyId, person.id])).length > 0;
  const [contact] = await query<ContactFacts>(
    `select id, member_id, coalesce(is_guardian, false) as is_guardian, coalesce(may_discuss, false) as may_discuss, coalesce(may_schedule, false) as may_schedule, coalesce(may_receive_messages, false) as may_receive_messages,
            coalesce(may_sign, false) as may_sign, valid_from::text as valid_from, valid_until::text as valid_until, revoked_on::text as revoked_on, (deleted_at is not null) as deleted from o_member_contact where agency_id = $1 and id = $2`, [agencyId, person.id]);
  if (!contact) return false;
  const [member] = await query<MemberFacts>(`select id, date_of_birth::text as date_of_birth, coalesce(safety_hold, false) as safety_hold, coalesce(is_minor_consent, false) as is_minor_consent, emancipated_basis, emancipated_on::text as emancipated_on from o_member where agency_id = $1 and id = $2 and deleted_at is null`, [agencyId, contact.member_id]);
  if (!member) return false;
  const grants = await query<GrantFacts>(
    `select g.id, g.member_id, g.contact_id, g.account_id, g.scopes, g.basis, g.starts_on::text as starts_on, g.expires_on::text as expires_on, g.revoked_at, g.approved_at from portal_grant g join portal_account a on a.id = g.account_id and a.status = 'active'
      where g.agency_id = $1 and g.contact_id = $2 and g.revoked_at is null`, [agencyId, person.id]);
  const today = dayIn(agency.timezone, now());
  return grants.some((g) => effectiveScopes(g, contact, member, today).includes(scope));
}
