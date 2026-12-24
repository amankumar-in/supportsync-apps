// Who supervises a person: one answer for notes, coverage changes, workflows and every other place that asks.
// First the supervisor on the staff profile (the working relationship on record), then the supervisor of the case, then the lead of the team.
// Never the person themself, and never somebody who no longer works here: a task would wait on nobody's list.
import { dayIn } from '../../lib/agency-date.js';
import { query } from '../../db/client.js';

export async function supervisorFor(agencyId: string, userId: string | null | undefined, episodeId?: string | null): Promise<string | null> {
  const [r] = await query<{ profile: string | null; episode: string | null; lead: string | null }>(
    `select s.supervisor_user_id as profile, t.lead_user_id as lead, (select supervisor_id from o_episode where agency_id = $1 and id = $3 and deleted_at is null) as episode
       from (select 1) one left join staff_account s on s.agency_id = $1 and s.user_id = $2 left join team t on t.id = s.team_id and t.agency_id = $1`, [agencyId, userId ?? null, episodeId ?? null]);
  // A trainee's work goes to the supervisor of record, or to the substitute of today.
  const [t] = userId ? await query<{ timezone: string }>(`select a.timezone from membership m join role r on r.id = m.role_id join agency a on a.id = m.agency_id where m.agency_id = $1 and m.user_id = $2 and 'trainee' = any(held_role_keys(m.agency_id, m.user_id))`, [agencyId, userId]) : [];
  if (t) { const { holderOn } = await import('./supervision.js'); const holder = await holderOn(agencyId, userId!, dayIn(t.timezone)); if (holder && holder !== userId) return holder; }
  const ids = [r?.profile, r?.episode, r?.lead].filter((x): x is string => Boolean(x) && x !== userId); if (!ids.length) return null;
  const active = new Set((await query<{ user_id: string }>(`select user_id from membership where agency_id = $1 and status = 'active' and user_id = any($2::text[])`, [agencyId, ids])).map((x) => x.user_id));
  return ids.find((x) => active.has(x)) ?? null;
}
