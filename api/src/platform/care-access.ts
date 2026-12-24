// Record access follows the care team. A person who is a member's lead or backup care manager, the care
// manager, backup or supervisor on one of the member's episodes, or an active staff member of the member's
// care team can open that member and everything recorded about them (any record with a member_id),
// whoever created the records. Without this, records that arrive from a health plan file or are entered by
// intake staff belong to whoever entered them, and the care manager assigned later sees "not found".
//
// The cases of different programs stay apart (PROG-038): who works on one case opens that case and what is recorded on it, the member's other cases of the same
// program, and what belongs to the member as a whole (allergies, medications, coverage and records of no case). A case of another program opens to them only when
// somebody who has it adds them to its care team, or adds them to the member's care team without naming a case.
import { now } from '../lib/clock.js';
import { registerDdl } from './ddl.js';
import type { ObjectDef } from './types.js';

registerDdl(
  `create table if not exists emergency_access (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, member_id uuid not null, user_id text not null, reason text not null, details text, started_at timestamptz not null, expires_at timestamptz not null, ended_at timestamptz, review_due date, reviewed_by text, reviewed_at timestamptz, outcome text, review_note text)`,
  `create index if not exists emergency_access_user_idx on emergency_access (agency_id, user_id, expires_at desc)`,
);

/** Records about a member this person opened in an emergency (modules/security/emergency-access.ts). Theirs alone, never their team's. */
export function emergencyClause(def: Pick<ObjectDef, 'key' | 'fields'>, alias: string, agencyParam: string, me: string): string | null {
  const field = def.key === 'member' ? 'id' : def.fields.some((f) => f.key === 'member_id' && f.type === 'lookup' && f.ref === 'member' && !f.custom) ? 'member_id' : null;
  return field && `${alias}.${field} in (select ea.member_id from emergency_access ea where ea.agency_id = ${agencyParam} and ea.user_id = ${me} and ea.ended_at is null and ea.expires_at > '${now().toISOString()}'::timestamptz)`;
}

/** Member ids whose care team includes the user (or, with a team, anyone on that team). */
export function careTeamMembersSql(agencyParam: string, usersSql: string): string {
  return `(select m.id from o_member m where m.agency_id = ${agencyParam} and m.deleted_at is null and (m.care_manager_id in (${usersSql}) or m.backup_care_manager_id in (${usersSql}))
    union select e.member_id from o_episode e where e.agency_id = ${agencyParam} and e.deleted_at is null and (e.care_manager_id in (${usersSql}) or e.backup_care_manager_id in (${usersSql}) or e.supervisor_id in (${usersSql}))
    union select c.member_id from o_care_team_member c where c.agency_id = ${agencyParam} and c.deleted_at is null and c.user_id in (${usersSql}) and coalesce(c.active, true) and (c.end_date is null or c.end_date >= agency_day(c.agency_id, '${now().toISOString()}'::timestamptz))
    union select x.member_id from restricted_care x where x.agency_id = ${agencyParam} and x.user_id in (${usersSql}) and (x.end_date is null or x.end_date >= agency_day(x.agency_id, '${now().toISOString()}'::timestamptz)))`;
}

/** Record types with a case on them that everybody on the member's care team still needs: safety, coverage, permissions and the team itself. */
const WHOLE_MEMBER = new Set(['allergy', 'medication', 'diagnosis', 'immunization', 'vital_sign', 'lab_result', 'med_order', 'prescription', 'clinical_order', 'transition_event', 'coverage', 'coverage_change', 'eligibility_check', 'consent', 'disclosure', 'care_team_member', 'legal_hold']);

/** The ids of the cases these people work on. A case nobody leads is open to the member's own lead and backup. */
export function casesSql(agencyParam: string, usersSql: string): string {
  const today = `agency_day(c.agency_id, '${now().toISOString()}'::timestamptz)`;
  return `(select same.id from o_episode mine join o_episode same on same.agency_id = mine.agency_id and same.member_id = mine.member_id and (same.id = mine.id or same.program_id = mine.program_id)
      where mine.agency_id = ${agencyParam} and mine.deleted_at is null and (mine.care_manager_id in (${usersSql}) or mine.backup_care_manager_id in (${usersSql}) or mine.supervisor_id in (${usersSql}))
    union select e.id from o_care_team_member c join o_episode e on e.agency_id = c.agency_id and e.member_id = c.member_id and (c.episode_id is null or c.episode_id = e.id)
      where c.agency_id = ${agencyParam} and c.deleted_at is null and c.user_id in (${usersSql}) and coalesce(c.active, true) and (c.end_date is null or c.end_date >= ${today})
    union select e.id from o_member m join o_episode e on e.agency_id = m.agency_id and e.member_id = m.id and e.care_manager_id is null
      where m.agency_id = ${agencyParam} and m.deleted_at is null and (m.care_manager_id in (${usersSql}) or m.backup_care_manager_id in (${usersSql})))`;
}
/** Keeps a record of a case to the people of that case. Null when the record type has no case. */
function caseOnly(def: Pick<ObjectDef, 'key' | 'fields'>, alias: string, agencyParam: string, usersSql: string): string | null {
  if (WHOLE_MEMBER.has(def.key)) return null; const has = (key: string, ref: string) => def.fields.some((f) => f.key === key && f.type === 'lookup' && f.ref === ref && !f.custom);
  if (has('episode_id', 'episode')) return `(${alias}.episode_id is null or ${alias}.episode_id in ${casesSql(agencyParam, usersSql)})`;
  // A goal or an intervention belongs to the case of its care plan.
  if (has('care_plan_id', 'care_plan')) return `(${alias}.care_plan_id is null or exists (select 1 from o_care_plan cp where cp.id = ${alias}.care_plan_id and cp.agency_id = ${agencyParam} and (cp.episode_id is null or cp.episode_id in ${casesSql(agencyParam, usersSql)})))`;
  return null;
}

/**
 * A referral is seen by people who work in its program (MEMB-069): the program's staff or manager, or its owner. A referral
 * without a program, or for a program that names nobody, is not narrowed. Roles that see the whole agency are not asked.
 */
export function programOfReferralSql(alias: string, me: string): string {
  return `(${alias}.program_id is null or ${alias}.owner_id = ${me} or ${alias}.backup_owner_id = ${me} or ${alias}.created_by = ${me}
    or exists (select 1 from o_program pp where pp.agency_id = ${alias}.agency_id and pp.id = ${alias}.program_id
      and (coalesce(pp.manager_id = ${me}, false) or coalesce(pp.staff_ids, '[]'::jsonb) ? ${me} or jsonb_array_length(coalesce(pp.staff_ids, '[]'::jsonb)) = 0))
    or exists (select 1 from o_staff_profile sp where sp.agency_id = ${alias}.agency_id and sp.user_id = ${me} and sp.deleted_at is null and coalesce(sp.program_ids, '[]'::jsonb) ? ${alias}.program_id::text))`;
}

/** A trainee does not reach a member with a safety hold, whoever put them on the care team, unless a named person let this trainee in (clinical/trainees.ts) or their supervisor granted it until a day (workforce/trainee-grants.ts). */
export function traineeHoldClause(def: Pick<ObjectDef, 'key' | 'fields'>, alias: string, agencyParam: string, me: string, todayParam: string): string | null {
  const field = def.key === 'member' ? 'id' : def.fields.some((f) => f.key === 'member_id' && f.type === 'lookup' && f.ref === 'member' && !f.custom) ? 'member_id' : null;
  return field && `(${alias}.${field} is null or not exists (select 1 from o_member hm where hm.agency_id = ${agencyParam} and hm.id = ${alias}.${field} and hm.safety_hold and not exists (select 1 from trainee_hold_access th where th.agency_id = hm.agency_id and th.member_id = hm.id and th.user_id = ${me} and th.ended_at is null)
    and not exists (select 1 from trainee_grant tg where tg.agency_id = hm.agency_id and tg.trainee_id = ${me} and tg.member_id = hm.id and 'safety_hold' = any(tg.tags) and tg.ended_at is null and tg.starts_on <= ${todayParam}::date and tg.ends_on >= ${todayParam}::date)))`;
}

/** An extra "or" clause for the access filter: the record is about a member on the user's care team. Null when the object is not about a member. */
export function careTeamClause(def: Pick<ObjectDef, 'key' | 'fields'>, alias: string, agencyParam: string, usersSql: string): string | null {
  const members = careTeamMembersSql(agencyParam, usersSql);
  if (def.key === 'member') return `${alias}.id in ${members}`;
  const memberField = def.fields.find((f) => f.key === 'member_id' && f.type === 'lookup' && f.ref === 'member' && !f.custom);
  if (def.key === 'episode') return `(${alias}.care_manager_id in (${usersSql}) or ${alias}.backup_care_manager_id in (${usersSql}) or ${alias}.supervisor_id in (${usersSql}) or ${alias}.id in ${casesSql(agencyParam, usersSql)})`;
  // A task in a team queue is visible to the queue's members (Salesforce queues), whoever created it.
  const queue = def.key === 'task' || def.key === 'lead' ? `${alias}.queue_id in (select q.id from o_task_queue q where q.agency_id = ${agencyParam} and q.deleted_at is null and exists (select 1 from jsonb_array_elements_text(coalesce(q.member_ids, '[]'::jsonb)) m(u) where m.u in (${usersSql})))` : null;
  // A task's backup opens it (refused as backup without access to what it is about). A follower opens a task that links to nothing closed to some staff; one about a member, an episode, a referral or a sales record follows that record.
  const mine = def.key === 'task' ? `${alias}.backup_assignee_id in (${usersSql}) or (${['member_id', 'episode_id', 'referral_id', 'lead_id', 'contact_id', 'opportunity_id'].map((k) => `${alias}.${k} is null`).join(' and ')} and exists (select 1 from jsonb_array_elements_text(coalesce(${alias}.watcher_ids, '[]'::jsonb)) w(u) where w.u in (${usersSql})))` : null;
  const only = memberField ? caseOnly(def, alias, agencyParam, usersSql) : null;
  const parts = [memberField ? (only ? `(${alias}.member_id in ${members} and ${only})` : `${alias}.member_id in ${members}`) : null, queue, mine].filter(Boolean);
  return parts.length ? `(${parts.join(' or ')})` : null;
}
