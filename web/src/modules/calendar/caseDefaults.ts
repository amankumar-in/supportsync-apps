// What a new appointment should start with for a member: their open episode, its program, its lead care
// manager and the authorization that covers the date. Used by quick create and the full editor.
import { listRecords } from '../../lib/records';

export interface CaseDefaults { episodeId: string | null; programId: string | null; careManagerId: string | null; authorizationId: string | null }

export async function caseDefaults(memberId: string, day: string): Promise<CaseDefaults> {
  const episodes = (await listRecords('episode', { filters: [{ field: 'member_id', op: 'eq', value: memberId }, { field: 'stage', op: 'in', value: ['referral', 'outreach', 'enrolled', 'closing'] }], pageSize: 2 })).records;
  if (episodes.length !== 1) return { episodeId: null, programId: null, careManagerId: null, authorizationId: null };
  const e = episodes[0]!;
  const auths = (await listRecords('authorization', { filters: [{ field: 'episode_id', op: 'eq', value: e.id }, { field: 'status', op: 'in', value: ['approved', 'partial'] }], sort: [{ field: 'start_date', dir: 'desc' }], pageSize: 10 })).records;
  const auth = auths.find((a) => (!a.start_date || String(a.start_date) <= day) && (!a.end_date || String(a.end_date) >= day));
  return { episodeId: String(e.id), programId: (e.program_id as string | null) ?? null, careManagerId: (e.care_manager_id as string | null) ?? null, authorizationId: auth ? String(auth.id) : null };
}
