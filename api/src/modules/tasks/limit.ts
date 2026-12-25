// The last day that a plan or the state sets for a piece of work. A task never stands past it, so that no list hides a missed deadline: a later day is refused with the sentence that names the limit.
// The day for the assessment and the care plan is the one on the case. Any other step of a workflow has the confirmed deadline of its own rule, which counts for what a person sets.
import { openTags } from '../../db/scope.js';
import type { RecordRow } from '../../platform/types.js';
import { fieldError } from '../../lib/errors.js';
import { usDays } from '../../lib/words.js';
import { planById, planNamed } from '../platform-console/registry.js';
import { workOfKey } from './same-work.js';

type Query = <T>(sql: string, params: unknown[]) => Promise<T[]>;
export const OF_THE_CASE = 'Due date of the case';
/** Why the history of a task shows a day that nobody typed. */
export const movedCloser = (date: string) => `The last day of the case is now ${usDays(date)}`;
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

/** The sentence beside the day, on the screen and in a refusal. A plan is named only to somebody who may open the case. */
export async function limitWords(q: Query, agencyId: string, limit: TaskLimit, episodeId: unknown): Promise<string> {
  const [plan] = limit.ofCase ? await q<{ name: string; short_name: string | null }>(`select p.name, p.short_name from o_episode e join o_payer p on p.id = e.payer_id where e.agency_id = $1 and e.id = $2`, [agencyId, episodeId]) : [];
  return `${plan ? `${plan.short_name || planById(planNamed(plan.name) ?? '')?.shortName || plan.name}’s limit` : 'The limit'} is ${usDays(limit.date)}`;
}
/** A day that a person, the assistant or a rule of the agency chose is refused when it is after the limit, and never moved without a word. */
export async function refuseAfterLimit(q: Query, agencyId: string, task: { source_key?: unknown; episode_id?: unknown } | RecordRow, due: unknown): Promise<void> {
  if (!due) return; const limit = await limitOf(q, agencyId, task); if (limit && String(due).slice(0, 10) > limit.date) throw fieldError('due_date', `${await limitWords(q, agencyId, limit, task.episode_id)}.`);
}
/** On every save of a task with a new day. The software works its own days out, an agency target for example: of those the earlier one counts. */
export async function keepToLimit(ctx: { agencyId: string; system?: boolean; query: Query }, next: Record<string, unknown>, existing: RecordRow | null): Promise<void> {
  const day = (v: unknown) => (v ? String(v instanceof Date ? v.toISOString() : v).slice(0, 10) : null); if (!next.due_date || day(next.due_date) === day(existing?.due_date)) return;
  const value = (key: string) => (next[key] !== undefined ? next[key] : existing?.[key]) ?? null; if (['done', 'cancelled'].includes(String(value('status')))) return; const task = { source_key: value('source_key'), episode_id: value('episode_id') };
  if (!ctx.system) return refuseAfterLimit(ctx.query, ctx.agencyId, task, day(next.due_date));
  const limit = await limitOf(ctx.query, ctx.agencyId, task); if (limit?.ofCase && day(next.due_date)! > limit.date) { next.due_date = limit.date; next.due_date_basis = OF_THE_CASE; }
}
