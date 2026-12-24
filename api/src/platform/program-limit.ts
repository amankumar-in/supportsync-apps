// An agency can keep its programs apart for everybody who works in them (MEMB-004, MEMB-139, MEMB-224), like the program
// restriction of county behavioral health records. Off unless the agency turns it on. On: a case and what is recorded on it
// open to the people of its program and of the case; a member whose cases are all closed to somebody is not found by them.
// The administrator, the privacy officer and billing still see every program, and emergency access still opens one member.
import { casesSql, emergencyClause } from './care-access.js';
import type { ObjectDef } from './types.js';
import type { Ctx } from '../lib/context.js';

/** Work that cannot be done program by program. */
const EXEMPT = ['setup.users', 'compliance.manage', 'billing.submit'];

export const programsKeptApart = (ctx: Pick<Ctx, 'agency'>): boolean => (ctx.agency.settings as { programsApart?: boolean } | undefined)?.programsApart === true;

export function programLimitSql(ctx: Ctx, def: Pick<ObjectDef, 'key' | 'fields' | 'ownAccessRule'>, sql: { p: (value: unknown) => string }, alias: string): string | null {
  if (!programsKeptApart(ctx) || def.ownAccessRule || EXEMPT.some((p) => ctx.can(p))) return null;
  const has = (key: string, ref: string) => def.fields.some((f) => f.key === key && f.type === 'lookup' && f.ref === ref && !f.custom);
  const ofEpisode = def.key !== 'episode' && has('episode_id', 'episode'); const ofMember = def.key !== 'member' && has('member_id', 'member');
  if (def.key !== 'member' && def.key !== 'episode' && !ofEpisode && !ofMember) return null;
  const agency = sql.p(ctx.agency.id); const me = sql.p(ctx.user.id); const mine = casesSql(agency, `select ${me}::text`);
  // A program that names nobody is not narrowed, as with referrals.
  const caseOpen = (e: string) => `(${e}.program_id is null or ${e}.care_manager_id = ${me} or ${e}.backup_care_manager_id = ${me} or ${e}.supervisor_id = ${me} or ${e}.id in ${mine}
    or exists (select 1 from o_program pp where pp.agency_id = ${agency} and pp.id = ${e}.program_id and (coalesce(pp.manager_id = ${me}, false) or coalesce(pp.staff_ids, '[]'::jsonb) ? ${me} or jsonb_array_length(coalesce(pp.staff_ids, '[]'::jsonb)) = 0))
    or exists (select 1 from o_staff_profile sp where sp.agency_id = ${agency} and sp.user_id = ${me} and sp.deleted_at is null and coalesce(sp.program_ids, '[]'::jsonb) ? ${e}.program_id::text))`;
  const memberOpen = (id: string) => `exists (select 1 from o_member pm where pm.agency_id = ${agency} and pm.id = ${id} and (pm.care_manager_id = ${me} or pm.backup_care_manager_id = ${me}
    or not exists (select 1 from o_episode x where x.agency_id = ${agency} and x.member_id = pm.id and x.deleted_at is null)
    or exists (select 1 from o_episode x where x.agency_id = ${agency} and x.member_id = pm.id and x.deleted_at is null and ${caseOpen('x')})))`;
  const rules = def.key === 'member' ? [memberOpen(`${alias}.id`)] : def.key === 'episode' ? [caseOpen(alias)] : [
    ofEpisode ? `(${alias}.episode_id is null or exists (select 1 from o_episode pe where pe.id = ${alias}.episode_id and ${caseOpen('pe')}))` : null,
    ofMember ? `(${alias}.member_id is null or ${memberOpen(`${alias}.member_id`)})` : null,
  ].filter(Boolean);
  const emergency = emergencyClause(def, alias, agency, me);
  return emergency ? `((${rules.join(' and ')}) or ${emergency})` : `(${rules.join(' and ')})`;
}
