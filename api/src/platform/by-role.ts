// Who does the work of a role. Work, notices and decisions name a standard role ("privacy_officer"); an agency may give that work to its own copy of the role,
// or to somebody as an additional role. Every place that looks for a person by role asks here, so that nothing goes to nobody.
import { query } from '../db/client.js';
import { SEAT_OUT } from '../modules/platform-console/usage.js';


export interface Holder { user_id: string; name: string; role: string }
/**
 * The active people of these roles, in the order in which the roles are named, longest on staff first. A role that is nobody's main role goes to whoever holds it as an additional one.
 * Pass `{ ids }` for roles that the agency chose itself, such as the intake roles of a program: then only those count.
 * `role` is the one of `roles` that the person was found by. Somebody without a seat cannot sign in and gets no work.
 */
export async function holdersOf(agencyId: string, roles: string | string[] | { ids: string[] }): Promise<Holder[]> {
  const byId = typeof roles === 'object' && 'ids' in roles; const keys = byId ? roles.ids : typeof roles === 'string' ? [roles] : roles; if (!keys.length) return [];
  const rows = await query<Holder & { main: boolean }>(
    `select * from (
       select distinct on (m.user_id, k.key) m.user_id, u.name, k.key as role, k.n, h.main, m.created_at
         from membership m join "user" u on u.id = m.user_id
         join lateral (select m.role_id, true as main union all select s.role_id, false from staff_role s where s.agency_id = m.agency_id and s.user_id = m.user_id
           and (s.starts_on is null or s.starts_on <= agency_day($1, now())) and (s.ends_on is null or s.ends_on >= agency_day($1, now()))) h on true
         join role r on r.id = h.role_id join unnest($2::text[]) with ordinality k(key, n) on ${byId ? 'k.key = r.id::text' : 'k.key in (r.key, r.based_on)'}
        where m.agency_id = $1 and m.status = 'active' and not (${SEAT_OUT}) order by m.user_id, k.key, h.main desc) x order by n, created_at, user_id`, [agencyId, keys]);
  const main = new Set(rows.filter((r) => r.main).map((r) => r.role)); const seen = new Set<string>();
  return rows.filter((r) => (r.main || !main.has(r.role)) && !seen.has(r.user_id) && seen.add(r.user_id)).map(({ user_id, name, role }) => ({ user_id, name, role }));
}
/** Whether somebody does the work of one of these roles: with their main role, an additional one, or the agency's own copy. */
export const hasRole = (ctx: { role: { key: string; based_on?: string | null; held?: Array<{ key: string; based_on?: string | null }> } }, ...keys: string[]): boolean =>
  (ctx.role.held ?? [ctx.role]).some((r) => keys.includes(r.key) || Boolean(r.based_on && keys.includes(r.based_on)));
