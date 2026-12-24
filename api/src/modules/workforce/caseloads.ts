// The one count of open cases per person. An open case is a case that is not closed, at any stage before that. Cases a person leads and cases they back up are
// never added together: a backup steps in, and does not carry the case. Every screen that shows a caseload uses this.
import { query } from '../../db/client.js';
import { registerListFilter } from '../../platform/engine.js';

export interface CaseCount { led: number; backup: number }
export const NO_CASES: CaseCount = { led: 0, backup: 0 };
/** An open case, for a list that has to match the count. `e` is o_episode. */
export const OPEN_CASE = `e.deleted_at is null and coalesce(e.stage, 'referral') <> 'closed'`;

/** "My members" and "My episodes": the people somebody cares for, as lead or backup on the member or on an open case, beside the records they own. */
registerListFilter('cared_by', { objects: ['member', 'episode'], people: true, sql: (ids, agency, object) => (object === 'episode'
  ? `(t.care_manager_id = any(${ids}) or t.backup_care_manager_id = any(${ids}) or t.owner_id = any(${ids}))`
  : `(t.care_manager_id = any(${ids}) or t.backup_care_manager_id = any(${ids}) or t.owner_id = any(${ids}) or exists (select 1 from o_episode e where e.agency_id = ${agency} and e.member_id = t.id and ${OPEN_CASE} and (e.care_manager_id = any(${ids}) or e.backup_care_manager_id = any(${ids}))))`) });

/** Open cases by person. Someone without a case is not in the map: use `?? NO_CASES`. */
export async function caseCounts(agencyId: string, userIds?: string[]): Promise<Map<string, CaseCount>> {
  const rows = await query<{ id: string; led: number; backup: number }>(
    `select x.id, count(*) filter (where x.as_lead)::int as led, count(*) filter (where not x.as_lead)::int as backup from (
       select e.care_manager_id as id, true as as_lead from o_episode e where e.agency_id = $1 and ${OPEN_CASE} and e.care_manager_id is not null
       union all select e.backup_care_manager_id, false from o_episode e where e.agency_id = $1 and ${OPEN_CASE} and e.backup_care_manager_id is not null and e.backup_care_manager_id is distinct from e.care_manager_id
     ) x where $2::text[] is null or x.id = any($2::text[]) group by 1`, [agencyId, userIds ?? null]);
  return new Map(rows.map((r) => [r.id, { led: r.led, backup: r.backup }]));
}
