// Every place where a phone number or email of a member can stand, for the safety check of a domestic violence referral: while it is out of date, nothing may reach the person,
// whichever record the number came from and whichever part of the product queued the message. New phone and email fields of any record about a member are covered by themselves.
import { query } from '../../db/client.js';
import { dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import { allObjects } from '../../platform/registry.js';
import { safeContactProblem } from './groups.js';
import { DV } from './services-list.js';

/** Fields on a member's records that hold the number of a professional: a plan, a county worker, a doctor, a partner agency. Anything not named here counts as the person's own. */
export const PROFESSIONAL: Record<string, string[]> = {
  referral: ['referrer_phone', 'referrer_email'], county_authorization: ['worker_phone', 'worker_email'], pregnancy: ['provider_phone'], referral_out: ['contact_phone'],
  foster_request: ['placing_phone', 'placing_email'], foster_placement: ['placing_phone', 'placing_email'],
};
/** Records of organizations and staff, read for the whole agency. */
const OUTSIDE: Array<[string, string[]]> = [['o_organization', ['phone', 'email']], ['o_contact', ['phone', 'mobile', 'email']], ['o_payer', ['provider_services_phone', 'edi_support_email']], ['o_site', ['phone']], ['o_staff_profile', ['work_phone', 'work_email']]];
/** The columns that tie a record to a member; most have `member_id`. */
const TIES: Record<string, string> = { member: 'id', lead: 'converted_member_id' };

const phoneOrEmail = (t: string) => t === 'phone' || t === 'email';
/** Table, column and tie of each place, from the record types themselves. */
export function ownPlaces(): Array<{ table: string; column: string; tie: string; professional: boolean }> {
  return allObjects().flatMap((o) => {
    const tie = TIES[o.key] ?? (o.fields.some((f) => f.key === 'member_id' && f.type === 'lookup' && f.ref === 'member') ? 'member_id' : null);
    return tie ? o.fields.filter((f) => phoneOrEmail(f.type)).map((f) => ({ table: `o_${o.key}`, column: f.key, tie, professional: PROFESSIONAL[o.key]?.includes(f.key) ?? false })) : [];
  });
}
/** Places outside the record types: signing, the member website and what messaging learned. `$2` is the member. */
const OTHER = [
  `select unnest(array[phone, email]) from sig_signer where agency_id = $1 and (member_id = $2 or contact_id in (select id from o_member_contact where agency_id = $1 and member_id = $2))`,
  `select email from portal_invite where agency_id = $1 and member_id = $2`,
  `select address from msg_address where agency_id = $1 and (person_id = $2 or person_id in (select id from o_member_contact where agency_id = $1 and member_id = $2))`,
  `select unnest(array[phone, email]) from msg_participant where agency_id = $1 and (ref_id = $2 or about_member_id = $2 and kind in ('member', 'helper', 'unknown'))`,
  `select u.email from portal_account a join "user" u on u.id = a.user_id where a.agency_id = $1 and (a.member_id = $2 or a.id in (select account_id from portal_grant where agency_id = $1 and member_id = $2))`,
];
const plain = (x: string) => (x.includes('@') ? x.trim().toLowerCase() : x.replace(/\D/g, '').slice(-10));
const SAME = (address: string) => (address.includes('@') ? `lower(trim(a)) = $3` : `position('@' in a) = 0 and right(regexp_replace(a, '\\D', '', 'g'), 10) = $3`);
const found = async (parts: string[], agencyId: string, memberId: string, address: string) =>
  (await query(`select 1 from (${parts.join(' union all ')}) x(a) where a is not null and $2::uuid is not null and ${SAME(address)} limit 1`, [agencyId, memberId, plain(address)])).length > 0;

/** Does this number or email stand anywhere on the member's records as their own, a helper's or a household's? Deleted records count too: the number is still theirs. */
export const isOwn = (agencyId: string, memberId: string, address: string) =>
  found([...ownPlaces().filter((p) => !p.professional).map((p) => (p.table === 'o_care_team_member' ? `select ${p.column} from o_care_team_member where agency_id = $1 and member_id = $2 and organization_id is null and user_id is null and npi is null` : `select ${p.column} from ${p.table} where agency_id = $1 and ${p.tie} = $2`)), ...OTHER], agencyId, memberId, address);
const isProfessional = (agencyId: string, memberId: string, address: string) =>
  found([...ownPlaces().filter((p) => p.professional).map((p) => `select ${p.column} from ${p.table} where agency_id = $1 and ${p.tie} = $2 and deleted_at is null`), `select unnest(array[phone, email]) from o_care_team_member where agency_id = $1 and member_id = $2 and deleted_at is null and (organization_id is not null or user_id is not null or npi is not null)`,
    ...OUTSIDE.map(([t, c]) => `select unnest(array[${c.join(', ')}]) from ${t} where agency_id = $1 and deleted_at is null`), `select u.email from membership s join "user" u on u.id = s.user_id where s.agency_id = $1`], agencyId, memberId, address);

/**
 * Asked at the moment a message leaves. A message tied to the member goes only to a professional on file: an address nobody can place is treated as the person's.
 * A message tied to nobody (an online booking, a contact outside) is stopped when its address belongs to a member whose check ran out.
 */
export async function unsafeAddress(agencyId: string, memberId: string | null, address: string): Promise<string | null> {
  const waiting = await query<{ member_id: string }>(`select distinct member_id from o_county_authorization where agency_id = $1 and service = any($2::text[]) and status = 'active' and deleted_at is null and ($3::uuid is null or member_id = $3) and member_id is not null`, [agencyId, DV, memberId]); if (!waiting.length) return null;
  const [agency] = await query<{ timezone: string }>(`select timezone from agency where id = $1`, [agencyId]); if (!agency) return null; const today = dayIn(agency.timezone, now());
  for (const { member_id: id } of waiting) {
    const problem = await safeContactProblem(agencyId, id, today); if (!problem) continue;
    if (await isOwn(agencyId, id, address) || (memberId && !(await isProfessional(agencyId, id, address)))) return problem;
  }
  return null;
}
