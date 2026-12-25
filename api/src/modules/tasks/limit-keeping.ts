// Holds the tasks on file to the last day of their case when that day moves, and tells the window of a task why its day cannot be later (tasks/limit.ts).
import { z } from 'zod';
import { query } from '../../db/client.js';
import { inAgency, openTags } from '../../db/scope.js';
import type { Ctx } from '../../lib/context.js';
import { usDays } from '../../lib/words.js';
import { defineAction } from '../../platform/actions.js';
import { getRecord, onRecordEvent, updateRecord } from '../../platform/engine.js';
import { planById, planNamed } from '../platform-console/registry.js';
import { limitOf, OF_THE_CASE } from './limit.js';

/** Open tasks on file that stand after the day of their case: they come forward to it. Finds nothing the second time. */
async function bringForward(ctx: Ctx, episodeId: string | null): Promise<void> {
  const late = await openTags('follow-up', () => query<{ id: string; source_key: string; episode_id: string; due: string }>(`select t.id, t.source_key, t.episode_id, to_char(t.due_date, 'YYYY-MM-DD') as due from o_task t join o_episode e on e.id = t.episode_id and e.agency_id = t.agency_id
    where t.agency_id = $1 and ($2::uuid is null or t.episode_id = $2) and t.source_key is not null and t.deleted_at is null and t.status not in ('done', 'cancelled') and t.due_date > least(e.assessment_due, e.care_plan_due)`, [ctx.agency.id, episodeId]));
  for (const t of late) { const limit = await limitOf(query, ctx.agency.id, t); if (limit?.ofCase && t.due > limit.date) await updateRecord(ctx, 'task', t.id, { due_date: limit.date, due_date_basis: OF_THE_CASE }, { system: true, quiet: true, reason: 'The day of the case is earlier' }); }
}
export async function limitsOnFile(): Promise<void> {
  const { systemCtx } = await import('../workflow/store.js');
  for (const a of await query<{ id: string }>(`select id from agency where coalesce(status, 'active') = 'active' order by created_at`)) await inAgency(a.id, async () => bringForward(await systemCtx(a.id), null));
}
onRecordEvent(async ({ ctx, object, record, changes }) => { if (object === 'episode' && (changes.assessment_due || changes.care_plan_due)) await bringForward(ctx, String(record.id)); });

defineAction({
  name: 'show_task_limit', title: 'See the last day a plan or rule allows for a task', effect: 'read', permission: ['task.view'],
  description: 'The day that a health plan or a rule sets as the last one for this task, or nothing. The task cannot be due later.',
  input: z.object({ task_id: z.uuid().describe('The task.') }),
  run: async (ctx, input) => {
    const task = await getRecord(ctx, 'task', input.task_id); const limit = await limitOf(query, ctx.agency.id, task); if (!limit) return { date: null, words: null };
    // A plan is named only to somebody who may open the case.
    const [plan] = limit.ofCase ? await query<{ name: string; short_name: string | null }>(`select p.name, p.short_name from o_episode e join o_payer p on p.id = e.payer_id where e.agency_id = $1 and e.id = $2`, [ctx.agency.id, task.episode_id]) : [];
    return { date: limit.date, words: `${plan ? `${plan.short_name || planById(planNamed(plan.name) ?? '')?.shortName || plan.name}’s limit` : 'The limit'} is ${usDays(limit.date)}` };
  },
});
