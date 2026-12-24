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
/** The keys of every role somebody holds now: for lists of roles that the agency chose itself (who sees a report, who works in an inbox). A copy is a role of its own there. */
export const heldKeys = (ctx: { role: { key: string; held?: Array<{ key: string }> } }): string[] => (ctx.role.held ?? [ctx.role]).map((r) => r.key);
/** SQL: whether the person of `alias` (a membership or staff account) does the work of a role. */
export const holdsSql = (alias: string, role: string): string => `'${role.replace(/[^a-z_]/g, '')}' = any(held_role_keys(${alias}.agency_id, ${alias}.user_id))`;
/** The active people who may do something, whichever role gives it to them: the one named in `prefer`, then the roles of `first` in their order, then everybody else, those of `last` at the end. */
export async function ableTo(agencyId: string, permission: string | string[], order: { prefer?: string | null; first?: string[]; last?: string[]; not?: string | null } = {}): Promise<string[]> {
  const rows = await query<{ user_id: string }>(
    `select x.user_id from (select m.user_id, m.created_at, held_permissions(m.agency_id, m.user_id) as may, held_role_keys(m.agency_id, m.user_id) as roles from membership m where m.agency_id = $1 and m.status = 'active' and not (${SEAT_OUT})) x
      where x.may @> $2::text[] and x.user_id is distinct from $4::text
      order by (x.user_id = $3::text) desc nulls last, (select min(f.n) from unnest($5::text[]) with ordinality f(key, n) where f.key = any(x.roles)) nulls last, x.roles && $6::text[], x.created_at, x.user_id`,
    [agencyId, [permission].flat(), order.prefer ?? null, order.not ?? null, order.first ?? [], order.last ?? []]);
  return rows.map((r) => r.user_id);
}
