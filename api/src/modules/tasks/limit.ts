// The last day that a plan or the state sets for a piece of work. A task never stands past it: whoever sets a later day gets this one, so that no list hides a missed deadline. The window where the day is set says why.
// The day for the assessment and the care plan is the one on the case. Any other step of a workflow has the confirmed deadline of its own rule, which counts for what a person sets.
import { openTags } from '../../db/scope.js';
import type { RecordRow } from '../../platform/types.js';
import { workOfKey } from './same-work.js';

type Query = <T>(sql: string, params: unknown[]) => Promise<T[]>;
export const OF_THE_CASE = 'Due date of the case';
export interface TaskLimit { date: string; /** From the case, so the task follows it. */ ofCase: boolean; payer_id: string | null }
interface Facts { step_key: string | null; work: string | null; step_day: string | null; assessment: string | null; plan: string | null; payer_id: string | null }

/** The limit of a task, by the workflow step or the rule that made it. Only days are read, so it is the same for somebody who may not open the case. */
export async function limitOf(q: Query, agencyId: string, task: { source_key?: unknown; episode_id?: unknown } | RecordRow): Promise<TaskLimit | null> {
  const key = typeof task.source_key === 'string' ? task.source_key : ''; const episode = typeof task.episode_id === 'string' ? task.episode_id : null; if (!key || !episode) return null;
  const step = /^wf:([0-9a-f-]{36}):([^:]+)$/.exec(key); const rule = step ? null : workOfKey(key, episode)?.key ?? null; if (!step && rule !== 'assessment' && rule !== 'care_plan') return null;
  const [f] = await openTags('follow-up', () => q<Facts>(`select s.step_key, s.work, case when s.deadline->>'confirmed' = 'true' and coalesce(s.deadline->>'party', 'agency') = 'agency' then left(s.deadline->>'date', 10) end as step_day,
      case when e.assessment_done is null then to_char(e.assessment_due, 'YYYY-MM-DD') end as assessment, case when e.care_plan_done is null then to_char(e.care_plan_due, 'YYYY-MM-DD') end as plan, e.payer_id
    from o_episode e left join wf_step s on s.agency_id = e.agency_id and s.instance_id = $3::uuid and s.step_key = $4 where e.agency_id = $1 and e.id = $2 and e.deleted_at is null`, [agencyId, episode, step?.[1] ?? null, step?.[2] ?? null]));
  // A question whether something was sent is asked after its deadline has passed.
  if (!f || f.work === 'was_sent') return null; const work = f.work ?? rule;
  const ofCase = work === 'assessment' || f.step_key === 'f_rev' ? f.assessment : work === 'care_plan' || f.step_key === 'g_rev' ? f.plan : null;
  return ofCase ? { date: ofCase, ofCase: true, payer_id: f.payer_id } : f.step_day ? { date: f.step_day, ofCase: false, payer_id: f.payer_id } : null;
}

/** On every save of a task: a day after the limit becomes the limit. What the software sets by itself is held to the case's day only, because it moves a step's own deadline together with its task. */
export async function keepToLimit(ctx: { agencyId: string; system?: boolean; query: Query }, next: Record<string, unknown>, existing: RecordRow | null): Promise<void> {
  if (!('due_date' in next) || !next.due_date) return; const value = (key: string) => (next[key] !== undefined ? next[key] : existing?.[key]) ?? null; if (['done', 'cancelled'].includes(String(value('status')))) return;
  const limit = await limitOf(ctx.query, ctx.agencyId, { source_key: value('source_key'), episode_id: value('episode_id') }); if (!limit || (ctx.system && !limit.ofCase) || String(next.due_date).slice(0, 10) <= limit.date) return;
  next.due_date = limit.date; if (limit.ofCase) next.due_date_basis = OF_THE_CASE;
}
