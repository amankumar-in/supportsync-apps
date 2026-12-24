// Which health plans, and which plan and program together, a person works with. A training requirement of one plan is never asked of somebody who only works with
// another (WORK-062, 063). It is read from the plans on the staff profile and from the open cases the person leads or backs up.
import { query } from '../../db/client.js';
import { OPEN_CASE } from './caseloads.js';
import { cellKey } from './logic.js';

export interface PlanScope { payerIds: string[]; cells: string[] }
const NONE: PlanScope = { payerIds: [], cells: [] };

export async function planScopes(agencyId: string, today: string, userId?: string): Promise<{ of: (userId: string, programIds: string[]) => PlanScope }> {
  const args = [agencyId, today, ...(userId ? [userId] : [])]; const mine = userId ? 'and $3 in (e.care_manager_id, e.backup_care_manager_id)' : '';
  const [cases, profiles] = await Promise.all([
    query<{ care_manager_id: string | null; backup_care_manager_id: string | null; program_id: string | null; payer_id: string }>(
      `select distinct e.care_manager_id, e.backup_care_manager_id, e.program_id, c.payer_id from o_episode e join o_coverage c on c.agency_id = e.agency_id and c.member_id = e.member_id and c.deleted_at is null
        where e.agency_id = $1 and ${OPEN_CASE} and coalesce(c.effective_date, '-infinity'::date) <= $2::date and coalesce(c.end_date, 'infinity'::date) >= $2::date ${mine}`, args),
    query<{ user_id: string; payer_ids: unknown }>(`select user_id, payer_ids from o_staff_profile where agency_id = $1 and deleted_at is null and payer_ids is not null ${userId ? 'and user_id = $2' : ''}`, userId ? [agencyId, userId] : [agencyId]),
  ]);
  const chosen = new Map(profiles.map((p) => [p.user_id, Array.isArray(p.payer_ids) ? (p.payer_ids as string[]) : []]));
  const worked = new Map<string, { payers: Set<string>; cells: Set<string> }>();
  for (const c of cases) for (const who of [c.care_manager_id, c.backup_care_manager_id]) {
    if (!who) continue; const w = worked.get(who) ?? { payers: new Set<string>(), cells: new Set<string>() }; w.payers.add(c.payer_id); if (c.program_id) w.cells.add(cellKey(c.payer_id, c.program_id)); worked.set(who, w);
  }
  return {
    of: (id, programIds) => {
      const named = chosen.get(id) ?? []; const w = worked.get(id); if (!named.length && !w) return NONE;
      return { payerIds: [...new Set([...named, ...(w?.payers ?? [])])], cells: [...new Set([...named.flatMap((payer) => programIds.map((program) => cellKey(payer, program))), ...(w?.cells ?? [])])] };
    },
  };
}
