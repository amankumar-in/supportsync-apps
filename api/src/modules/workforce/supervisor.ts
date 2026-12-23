// Who supervises a person: one answer for notes, coverage changes, workflows and every other place that asks.
// First the supervisor on the staff profile (the working relationship on record), then the supervisor of the case, then the lead of the team.
// Never the person themself, and never somebody who no longer works here: a task would wait on nobody's list.
import { query } from '../../db/client.js';

export async function supervisorFor(agencyId: string, userId: string | null | undefined, episodeId?: string | null): Promise<string | null> {
  const [r] = await query<{ profile: string | null; episode: string | null; lead: string | null }>(
    `select s.supervisor_user_id as profile, t.lead_user_id as lead, (select supervisor_id from o_episode where agency_id = $1 and id = $3 and deleted_at is null) as episode
       from (select 1) one left join staff_account s on s.agency_id = $1 and s.user_id = $2 left join team t on t.id = s.team_id and t.agency_id = $1`, [agencyId, userId ?? null, episodeId ?? null]);
  const ids = [r?.profile, r?.episode, r?.lead].filter((x): x is string => Boolean(x) && x !== userId); if (!ids.length) return null;
  const active = new Set((await query<{ user_id: string }>(`select user_id from membership where agency_id = $1 and status = 'active' and user_id = any($2::text[])`, [agencyId, ids])).map((x) => x.user_id));
  return ids.find((x) => active.has(x)) ?? null;
}
