// Two limits of a person's reach beside their role.
// Within: somebody whose role shows a team's or every record can be held to some programs and sites (PLAT-026). What is theirs by name (their caseload, their own work, an
// emergency they opened) stays open. Precedent: territories in the leading CRM and department access in the leading EHR, both set on the person and not on the role.
// Ended: a record that somebody wrote or added while they cared for a member closes for them when that care ends (PLAT-027), unless their role shows more anyway.
import { registerDdl } from './ddl.js';
import type { ObjectDef } from './types.js';

registerDdl(
  `alter table membership add column if not exists within_programs uuid[]`,
  `alter table membership add column if not exists within_sites uuid[]`,
  `create table if not exists care_ended (agency_id uuid not null references agency(id) on delete cascade, member_id uuid not null, user_id text not null, ended_at timestamptz not null, primary key (agency_id, user_id, member_id))`,
  // The database notes it, so that no way of handing over a case can forget to.
  `create or replace function care_ends() returns trigger language plpgsql as $f$ declare was jsonb := to_jsonb(old); is_now jsonb := to_jsonb(new); who text; about uuid := coalesce((is_now ->> 'member_id')::uuid, new.id); begin
     for who in select distinct was ->> k from unnest(array['care_manager_id', 'backup_care_manager_id', 'supervisor_id']) k where was ->> k is not null and not (was ->> k = any(array_remove(array[is_now ->> 'care_manager_id', is_now ->> 'backup_care_manager_id', is_now ->> 'supervisor_id'], null))) loop
       insert into care_ended (agency_id, member_id, user_id, ended_at) values (new.agency_id, about, who, new.updated_at) on conflict (agency_id, user_id, member_id) do update set ended_at = excluded.ended_at;
     end loop; return new; end $f$`,
  ...['o_member', 'o_episode'].flatMap((t) => [`drop trigger if exists care_ends on ${t}`, `create trigger care_ends after update on ${t} for each row execute function care_ends()`]),
);

export interface Within { programs: string[]; sites: string[] }
/** The limit of one person, beside the columns of `membership m`. Null for whoever has none. */
export const WITHIN_SQL = `(select json_build_object('programs', coalesce(w.within_programs, '{}'), 'sites', coalesce(w.within_sites, '{}')) from membership w where w.id = m.id and (cardinality(w.within_programs) > 0 or cardinality(w.within_sites) > 0)) as within`;

type Def = Pick<ObjectDef, 'key' | 'fields'>;
const has = (def: Def, key: string, ref: string) => def.fields.some((f) => f.key === key && f.type === 'lookup' && f.ref === ref && !f.custom);
/** Records about one member that everybody who opens the member needs, whichever case they were written on. */
export const WHOLE_MEMBER = new Set(['allergy', 'medication', 'diagnosis', 'immunization', 'vital_sign', 'lab_result', 'med_order', 'prescription', 'clinical_order', 'transition_event', 'coverage', 'coverage_change', 'eligibility_check', 'consent', 'disclosure', 'care_team_member', 'legal_hold']);

/** The records of these programs and sites. A member belongs to a site by the case there or by the site on their own record; one without either is not shown. */
export function withinClause(def: Def, alias: string, within: Within, agencyId: string, p: (v: unknown) => string): string {
  // Each value is handed to the statement only once a part of it asks: the database refuses one that nothing uses.
  const once = (v: unknown) => { let at = ''; return () => (at ||= p(v)); }; const agency = once(agencyId); const programs = once(within.programs); const sites = once(within.sites); const P = within.programs.length > 0; const S = within.sites.length > 0;
  const cases = (what: string) => `(select ${what} from o_episode we join o_member wm on wm.id = we.member_id and wm.agency_id = we.agency_id where we.agency_id = ${agency()} and we.deleted_at is null${P ? ` and we.program_id = any(${programs()}::uuid[])` : ''}${S ? ` and coalesce(we.site_id, wm.site_id) = any(${sites()}::uuid[])` : ''})`;
  const members = (id: string) => (P ? `${id} in ${cases('we.member_id')}` : `(${id} in ${cases('we.member_id')} or ${id} in (select ws.id from o_member ws where ws.agency_id = ${agency()} and ws.site_id = any(${sites()}::uuid[])))`);
  if (def.key === 'member') return members(`${alias}.id`);
  if (def.key === 'episode') return `${alias}.id in ${cases('we.id')}`;
  const about = has(def, 'member_id', 'member'); const byMember = () => (about ? `(${alias}.member_id is null or ${members(`${alias}.member_id`)})` : 'true');
  // A record that names its own program or site is judged by that; one that names none follows its member.
  const own = (key: string, ref: string, limited: boolean, list: () => string) => (limited && has(def, key, ref) ? `(${alias}.${key} = any(${list()}::uuid[]) or (${alias}.${key} is null and ${byMember()}))` : null);
  if (WHOLE_MEMBER.has(def.key)) return byMember();
  const parts = [own('program_id', 'program', P, programs), own('site_id', 'site', S, sites)].filter(Boolean); const rest = parts.length ? `(${parts.join(' and ')})` : byMember();
  if (has(def, 'episode_id', 'episode')) return `case when ${alias}.episode_id is null then ${rest} else ${alias}.episode_id in ${cases('we.id')} end`;
  if (has(def, 'care_plan_id', 'care_plan')) return `(${alias}.care_plan_id is null or exists (select 1 from o_care_plan wcp where wcp.id = ${alias}.care_plan_id and wcp.agency_id = ${alias}.agency_id and (wcp.episode_id is null or wcp.episode_id in ${cases('we.id')}))) and ${rest}`;
  return rest;
}
/** Whether the limit says anything about this type at all. */
export const withinSays = (def: Def, within: Within): boolean => ['member', 'episode'].includes(def.key) || ['member', 'episode', 'care_plan'].some((ref) => has(def, `${ref}_id`, ref)) || (within.programs.length > 0 && has(def, 'program_id', 'program')) || (within.sites.length > 0 && has(def, 'site_id', 'site'));

/** Work that somebody owns until it is done or handed on, whoever cares for the member. */
const STAYS = new Set(['task', 'calendar_event', 'referral', 'lead', 'crm_request', 'opportunity']);
/** The members whose care this person left, as an answer to "is this one closed to them". Null for a type where that ends nothing. A note they have not signed yet stays theirs to finish. */
export function endedClause(def: Def, alias: string, agencyParam: string, me: string, today: string): string | null {
  const field = def.key === 'member' ? 'id' : has(def, 'member_id', 'member') ? 'member_id' : null; if (!field || STAYS.has(def.key)) return null;
  const left = `${alias}.${field} in (select ce.member_id from care_ended ce where ce.agency_id = ${agencyParam} and ce.user_id = ${me} union select ct.member_id from o_care_team_member ct where ct.agency_id = ${agencyParam} and ct.user_id = ${me} and ct.member_id is not null and (ct.deleted_at is not null or not coalesce(ct.active, true) or ct.end_date < ${today}))`;
  return def.key === 'note' ? `(${left} and ${alias}.signed_at is not null)` : left;
}
