// Who works on plan files: the person the agency chose, and the one who stands in. Without a choice, somebody whose role prepares files.
import { query } from '../../db/client.js';
import { getSettings } from './settings.js';

export interface Person { id: string; name: string }
const pick = (agencyId: string, chosen: string | null, not: string | null) => query<Person>(`select m.user_id as id, u.name from membership m join role r on r.id = m.role_id join "user" u on u.id = m.user_id
  where m.agency_id = $1 and m.status = 'active' and m.user_id is distinct from $3 and (m.user_id = $2 or held_permissions(m.agency_id, m.user_id) @> array['exchange_file.create']::text[]) order by (m.user_id = $2) desc nulls last, ('plan_files.send' = any(held_permissions(m.agency_id, m.user_id))) desc, (coalesce(r.based_on, r.key) = 'agency_admin') asc, m.created_at limit 1`, [agencyId, chosen, not]);

export async function reportingOwner(agencyId: string): Promise<Person | null> { return (await pick(agencyId, (await getSettings(agencyId)).taskAssigneeId, null))[0] ?? null; }
/** The owner and a different person as backup; the backup is empty when nobody else may work on plan files. */
export async function planFilePeople(agencyId: string): Promise<{ owner: Person | null; backup: Person | null }> {
  const s = await getSettings(agencyId); const [owner] = await pick(agencyId, s.taskAssigneeId, null); const [backup] = owner ? await pick(agencyId, s.backupId, owner.id) : [];
  return { owner: owner ?? null, backup: backup ?? null };
}
