// Every place where a phone number or email of a member can stand, for the safety check of a domestic violence referral: while it is out of date, nothing may reach the person,
// whichever record the number came from and whichever part of the product queued the message. New phone and email fields of any record about a member are covered by themselves.
import { query } from '../../db/client.js';
import { openTags } from '../../db/scope.js';
import { allObjects } from '../../platform/registry.js';

/** Fields on a member's records that hold the number of a professional: a plan, a county worker, a doctor, a partner agency. Anything not named here counts as the person's own. */
export const PROFESSIONAL: Record<string, string[]> = {
  referral: ['referrer_phone', 'referrer_email'], county_authorization: ['worker_phone', 'worker_email'], pregnancy: ['provider_phone'], referral_out: ['contact_phone'],
  foster_request: ['placing_phone', 'placing_email'], foster_placement: ['placing_phone', 'placing_email'],
};
/** Records of organizations and staff, read for the whole agency. */
const OUTSIDE: Array<[string, string[]]> = [['o_organization', ['phone', 'email']], ['o_contact', ['phone', 'mobile', 'email']], ['o_payer', ['provider_services_phone', 'edi_support_email']], ['o_site', ['phone']], ['o_staff_profile', ['work_phone', 'work_email']]];
/** The columns that tie a record to a member; most have `member_id`. */
const TIES: Record<string, string> = { member: 'id', lead: 'converted_member_id' };

const tieOf = (o: ReturnType<typeof allObjects>[number]) => TIES[o.key] ?? (o.fields.some((f) => f.key === 'member_id' && f.type === 'lookup' && f.ref === 'member') ? 'member_id' : null);
const phoneOrEmail = (t: string) => t === 'phone' || t === 'email';
/** Table, column and tie of each place, from the record types themselves. */
export function ownPlaces(): Array<{ object: string; table: string; column: string; tie: string; professional: boolean; label: string }> {
  return allObjects().flatMap((o) => { const tie = tieOf(o); return tie ? o.fields.filter((f) => phoneOrEmail(f.type)).map((f) => ({ object: o.key, table: `o_${o.key}`, column: f.key, tie, professional: PROFESSIONAL[o.key]?.includes(f.key) ?? false, label: o.key === 'member' ? f.label : `${o.label}, ${f.label.toLowerCase()}` })) : []; });
}
/** Street addresses of the member's records. The address of a doctor, a home of the agency or a workplace is not the person's: only these record types hold one of theirs. */
export function addressPlaces(): Array<{ object: string; table: string; prefix: string; tie: string; label: string }> {
  return allObjects().filter((o) => ['member', 'member_address', 'member_contact', 'lead'].includes(o.key)).flatMap((o) => o.fields.filter((f) => f.key === 'street' || f.key.endsWith('_street')).map((f) => {
    const prefix = f.key.slice(0, -'street'.length); return { object: o.key, table: `o_${o.key}`, prefix, tie: tieOf(o)!, label: prefix === 'mailing_' ? 'Mailing address' : o.key === 'member' ? 'Address' : `${o.label}, address` };
  }));
}
/** Places outside the record types: signing, the member website and what messaging learned. `$2` is the member. */
const OTHER_LABELS = ['Signature request', 'Member website invitation', 'Messages', 'Messages', 'Member website'];
const OTHER = [
  `select unnest(array[phone, email]) from sig_signer where agency_id = $1 and (member_id = $2 or contact_id in (select id from o_member_contact where agency_id = $1 and member_id = $2))`,
  `select email from portal_invite where agency_id = $1 and member_id = $2`,
  `select address from msg_address where agency_id = $1 and (person_id = $2 or person_id in (select id from o_member_contact where agency_id = $1 and member_id = $2))`,
  `select unnest(array[phone, email]) from msg_participant where agency_id = $1 and (ref_id = $2 or about_member_id = $2 and kind in ('member', 'helper', 'unknown'))`,
  `select u.email from portal_account a join "user" u on u.id = a.user_id where a.agency_id = $1 and (a.member_id = $2 or a.id in (select account_id from portal_grant where agency_id = $1 and member_id = $2))`,
];
/** The same number or email however it was typed. */
export const plain = (x: string) => (x.includes('@') ? x.trim().toLowerCase() : x.replace(/\D/g, '').slice(-10));
const SAME = (address: string) => (address.includes('@') ? `lower(trim(a)) = $3` : `position('@' in a) = 0 and right(regexp_replace(a, '\\D', '', 'g'), 10) = $3`);
/** Every number and email of the member's own records, restricted ones too: a safety check that skips one is wrong. Compared here and not in the database, where the words of a restricted record are sealed. */
const onRecords = async (parts: string[], agencyId: string, memberId: string, address: string) =>
  (await openTags('case privacy', () => query<{ a: string | null }>(`select a from (${parts.join(' union all ')}) x(a) where a is not null and $2::uuid is not null`, [agencyId, memberId]))).some((r) => plain(r.a!) === plain(address) && r.a!.includes('@') === address.includes('@'));
const found = async (parts: string[], agencyId: string, memberId: string, address: string) =>
  (await query(`select 1 from (${parts.join(' union all ')}) x(a) where a is not null and $2::uuid is not null and ${SAME(address)} limit 1`, [agencyId, memberId, plain(address)])).length > 0;

const own = (p: { table: string; column: string; tie: string }) => `select ${p.column} from ${p.table} where agency_id = $1 and ${p.tie} = $2${p.table === 'o_care_team_member' ? ' and organization_id is null and user_id is null and npi is null' : ''}`;

/** Does this number or email stand anywhere on the member's records as their own, a helper's or a household's? Deleted records count too: the number is still theirs. */
export const isOwn = (agencyId: string, memberId: string, address: string) =>
  onRecords([...ownPlaces().filter((p) => !p.professional).map(own), ...OTHER], agencyId, memberId, address);
/** A plan, a county worker, a doctor, a partner agency or staff. */
export const isProfessional = async (agencyId: string, memberId: string, address: string) =>
  await onRecords([...ownPlaces().filter((p) => p.professional).map((p) => `select ${p.column} from ${p.table} where agency_id = $1 and ${p.tie} = $2 and deleted_at is null`), `select unnest(array[phone, email]) from o_care_team_member where agency_id = $1 and member_id = $2 and deleted_at is null and (organization_id is not null or user_id is not null or npi is not null)`], agencyId, memberId, address)
  || await found([...OUTSIDE.map(([t, c]) => `select unnest(array[${c.join(', ')}]) from ${t} where agency_id = $1 and deleted_at is null`), `select u.email from membership s join "user" u on u.id = s.user_id where s.agency_id = $1`], agencyId, memberId, address);

/** One way to reach the person, with every place where it stands. `key` is the same however the value was typed. */
export interface Detail { key: string; kind: 'phone' | 'email' | 'address'; value: string; places: Array<{ object: string | null; label: string }> }
export const keyOf = (value: string) => (value.includes('@') ? `email:${plain(value)}` : `phone:${plain(value)}`);
/** Everything on file now that reaches the person or somebody close to them. */
export async function detailsOf(agencyId: string, memberId: string): Promise<Detail[]> {
  const places = ownPlaces().filter((p) => !p.professional); const streets = addressPlaces(); const labels = [...places.map((p) => ({ object: p.object as string | null, label: p.label })), ...OTHER_LABELS.map((label) => ({ object: null, label })), ...streets.map((p) => ({ object: p.object as string | null, label: p.label }))];
  const parts = [...places.map((p) => `${own(p)} and deleted_at is null`), ...OTHER, ...streets.map((p) => `select nullif(concat_ws(', ', nullif(trim(concat_ws(' ', ${p.prefix}street, ${p.prefix}unit)), ''), ${p.prefix}city, nullif(trim(concat_ws(' ', ${p.prefix}state, ${p.prefix}zip)), '')), '') from ${p.table} where agency_id = $1 and ${p.tie} = $2 and deleted_at is null and coalesce(${p.prefix}street, '') <> ''`)];
  const rows = await openTags('case privacy', () => query<{ n: number; v: string }>(`select n, a as v from (${parts.map((sql, n) => `select ${n} as n, x.a from (${sql}) x(a)`).join(' union all ')}) y where a is not null and trim(a) <> '' and $2::uuid is not null order by n`, [agencyId, memberId]));
  const out = new Map<string, Detail>();
  for (const r of rows) {
    const street = r.n >= places.length + OTHER.length; const key = street ? `address:${r.v.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()}` : keyOf(r.v); if (key === 'phone:') continue;
    const d = out.get(key) ?? { key, kind: street ? 'address' as const : r.v.includes('@') ? 'email' as const : 'phone' as const, value: r.v, places: [] }; const at = labels[r.n]!; if (!d.places.some((x) => x.label === at.label)) d.places.push(at); out.set(key, d);
  }
  return [...out.values()];
}
