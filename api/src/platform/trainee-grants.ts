// What a trainee may open of a member with restricted records or a safety hold: nothing, unless their supervisor granted it for this trainee, this member, named
// tags, a reason and an end date (WORK-132, WORK-156). Approvals of the privacy officer are by tag and role; a trainee's access is never that wide.
// The grant itself is given in modules/workforce/trainee-grants.ts. Opening still asks for a reason and every opening is logged (security/sensitive-records.ts).
import { query } from '../db/client.js';
import { registerDdl } from './ddl.js';
import type { ObjectDef } from './types.js';

registerDdl(
  `create table if not exists trainee_grant (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, trainee_id text not null, member_id uuid not null, tags text[] not null, reason text not null,
     starts_on date not null, ends_on date, granted_by text, granted_by_name text not null, granted_at timestamptz not null, ended_at timestamptz, ended_by_name text)`,
  `create index if not exists trainee_grant_member_idx on trainee_grant (agency_id, member_id, trainee_id) where ended_at is null`,
  // Without a last day, access lasts until somebody ends it.
  `alter table trainee_grant alter column ends_on drop not null`,
);

/** Stands among the tags of a grant and opens a member with a safety hold. */
export const HOLD = 'safety_hold';
export const TRAINEE_SQL = `coalesce(r.based_on, r.key) = 'trainee'`;

/** The tags that this trainee may open of one member on a day. */
export async function grantedTags(agencyId: string, traineeId: string, memberId: string, today: string): Promise<string[]> {
  const rows = await query<{ tags: string[] }>(`select tags from trainee_grant where agency_id = $1 and trainee_id = $2 and member_id = $3 and ended_at is null and starts_on <= $4::date and coalesce(ends_on, 'infinity') >= $4::date`, [agencyId, traineeId, memberId, today]);
  return [...new Set(rows.flatMap((r) => r.tags))];
}

/** Keeps members with a safety hold, and everything recorded about them, from a trainee without a grant. Null for a record type that is about no member. */
/** The condition, or null for a type that is about no member. A lead that became a member counts as about them. */
export function heldFromTraineeSql(def: Pick<ObjectDef, 'key' | 'fields'> & Partial<Pick<ObjectDef, 'memberFrom'>>, alias: string, agencyParam: string, me: string, todayParam: string): string | null {
  const field = def.key === 'member' ? 'id' : def.fields.some((f) => f.key === 'member_id' && f.type === 'lookup' && f.ref === 'member' && !f.custom) ? 'member_id' : def.memberFrom ?? null;
  return field && `not exists (select 1 from o_member hm where hm.agency_id = ${agencyParam} and hm.id = ${alias}.${field} and hm.safety_hold
    and not exists (select 1 from trainee_grant tg where tg.agency_id = ${agencyParam} and tg.trainee_id = ${me} and tg.member_id = hm.id and '${HOLD}' = any(tg.tags) and tg.ended_at is null and tg.starts_on <= ${todayParam}::date and coalesce(tg.ends_on, 'infinity') >= ${todayParam}::date))`;
}

/** Who sets a safety hold keeps the member through that day, so that a trainee can finish the visit in which they learned of the danger. Their supervisor decides about the days after. */
export const HOLD_DAY_SQL = `insert into trainee_grant (agency_id, trainee_id, member_id, tags, reason, starts_on, ends_on, granted_by_name, granted_at)
  select m.agency_id, m.user_id, $3::uuid, array['${HOLD}'], 'Set the safety hold', $4::date, $4::date, 'Automatic', $5 from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.user_id = $2 and ${TRAINEE_SQL}`;
