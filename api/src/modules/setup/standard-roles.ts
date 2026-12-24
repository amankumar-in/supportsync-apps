// A new version brings new permissions. The standard roles of an agency that is already there get them at the next start, so that they are the same roles a new agency gets.
// Before, each module kept its own list of what to hand out; what stood in no list was missing at every agency that existed. Precedent: Salesforce standard profiles, which gain
// the permissions of a release, while what an administrator set stays.
//   - What each role was offered is kept (role_offer). Only what is new since then is added, so a permission an administrator takes away stays away.
//   - The first time nothing was kept yet: then the record of role changes says what was taken away (setup_change, and the audit trail of the versions before it).
import { query } from '../../db/client.js';
import { inAgency } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import { count } from '../../lib/words.js';
import { audit } from '../../platform/audit.js';
import { registerDdl } from '../../platform/ddl.js';
import { permissionsFor, roleTemplates } from '../../platform/default-roles.js';
import { lockOf, withoutCases } from '../../platform/staff-roles.js';

registerDdl(`create table if not exists role_offer (agency_id uuid not null references agency(id) on delete cascade, role_id uuid not null, permissions text[] not null, at timestamptz not null, primary key (agency_id, role_id))`);

interface RoleRow { id: string; key: string; name: string; permissions: string[]; no_cases: boolean; based_on: string | null }

/** What administrators took away and nobody gave back, from both records of role changes, oldest first. */
async function takenAway(agencyId: string, roleId: string): Promise<Set<string>> {
  const rows = await query<{ gone: string[] | null; come: string[] | null }>(`select gone, come from (
      select at, changes->'permissions'->'from' as gone, changes->'permissions'->'to' as come from audit_log where agency_id = $1 and object = 'role' and record_id = $2 and changes ? 'permissions'
      union all select at, coalesce(before->'permissions', '[]') as gone, coalesce(after->'permissions', '[]') as come from setup_change where agency_id = $1 and kind = 'role' and item = $2 and before is not null and after is not null) x order by at`, [agencyId, roleId]);
  const out = new Set<string>(); for (const r of rows) { for (const p of r.gone ?? []) out.add(p); for (const p of r.come ?? []) out.delete(p); } return out;
}

/** What a standard role should gain now. Pure, so that it can be tested without a database. A right about records that the role may no longer see or edit is not added on its own. */
export function newForRole(wanted: string[], has: string[], offered: string[] | null, removed: ReadonlySet<string>): string[] {
  const before = new Set(offered ?? []); const own = new Set(has);
  const closed = (p: string) => { const object = p.slice(0, p.lastIndexOf('.')); return ['view', 'edit'].some((a) => removed.has(`${object}.${a}`) && !own.has(`${object}.${a}`) && `${object}.${a}` !== p); };
  return wanted.filter((p) => !own.has(p) && !before.has(p) && !removed.has(p) && !closed(p));
}

export async function completeStandardRoles(): Promise<void> {
  for (const agency of await query<{ id: string }>(`select id from agency`)) await inAgency(agency.id, async () => {
    const roles = await query<RoleRow>(`select id, key, name, permissions, no_cases, based_on from role where agency_id = $1 and system`, [agency.id]);
    const offers = new Map((await query<{ role_id: string; permissions: string[] }>(`select role_id, permissions from role_offer where agency_id = $1`, [agency.id])).map((r) => [r.role_id, r.permissions]));
    const told: string[] = [];
    for (const role of roles) {
      const template = roleTemplates.find((t) => t.key === role.key); if (!template) continue;
      const wanted = withoutCases(role, permissionsFor(template)).filter((p) => !lockOf(role, p)); const offered = offers.get(role.id) ?? null;
      if (offered && wanted.every((p) => offered.includes(p))) continue;
      const add = newForRole(wanted, role.permissions, offered, await takenAway(agency.id, role.id));
      if (add.length) { await query(`update role set permissions = $2 where id = $1`, [role.id, [...role.permissions, ...add]]); told.push(`${role.name} (${count(add.length, 'permission')})`); }
      await query(`insert into role_offer (agency_id, role_id, permissions, at) values ($1, $2, $3, $4) on conflict (agency_id, role_id) do update set permissions = excluded.permissions, at = excluded.at`, [agency.id, role.id, [...new Set([...(offered ?? []), ...wanted])], now()]);
    }
    if (told.length) await audit({ agencyId: agency.id, userId: null, userName: 'SupportSync', action: 'setup', object: 'role', summary: `New permissions of this version were added to standard roles: ${told.join(', ')}.` });
  });
}
