// Questions about eligibility that the stored checks answer: was a member covered on a day, how many messages went to payers, and who follows up on a run.
import { z } from 'zod';
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, ifMissing } from '../../lib/errors.js';
import { defineAction } from '../../platform/actions.js';
import { getRecord } from '../../platform/engine.js';
import { careManagerOf, createTask, todayOf } from '../clinical/common.js';
import { answerCovers } from './order.js';
import type { BatchItem } from './service.js';

export interface CoveredAnswer { payer: string; check_id: string; number: string; status: string; covered: boolean; checked_on: string; from: string | null; to: string | null }
/** For each payer, the newest check whose answer holds for the day. Without one there is no evidence, which is not a "no". */
export async function coveredOn(ctx: Ctx, memberId: string, on: string): Promise<{ on: string; answers: CoveredAnswer[] }> {
  await getRecord(ctx, 'member', memberId, { audit: false });
  const rows = await query<{ id: string; number: string; status: string; active: boolean; payer_id: string; payer: string; service_date: string | null; coverage_start: string | null; coverage_end: string | null; checked_on: string }>(
    `select c.id, c.number, c.status, c.active, c.payer_id, coalesce(p.short_name, p.name) as payer, c.service_date::text, c.coverage_start::text, c.coverage_end::text, to_char(agency_day(c.agency_id, c.run_at), 'YYYY-MM-DD') as checked_on from o_eligibility_check c join o_payer p on p.id = c.payer_id
      where c.agency_id = $1 and c.member_id = $2 and c.deleted_at is null and c.active is not null and c.test_check is not true order by c.run_at desc nulls last`, [ctx.agency.id, memberId]);
  const answers = new Map<string, CoveredAnswer>();
  for (const c of rows) if (!answers.has(c.payer_id) && answerCovers(c, on)) answers.set(c.payer_id, { payer: c.payer, check_id: c.id, number: c.number, status: c.status, covered: c.active && (!c.coverage_start || c.coverage_start <= on) && (!c.coverage_end || c.coverage_end >= on), checked_on: c.checked_on, from: c.coverage_start, to: c.coverage_end });
  return { on, answers: [...answers.values()] };
}
defineAction({ name: 'was_member_covered_on', title: 'See whether a member was covered on a day', effect: 'read', permission: ['eligibility_check.view'], description: 'Answers from the stored eligibility checks, for each payer, with the check that proves it. No answer means no evidence for that day, not that the member was uncovered.', input: z.object({ member_id: z.uuid('Member is required.').describe('The member.'), on: z.iso.date('Date is required.').describe('The day.') }), run: (ctx, i) => coveredOn(ctx, i.member_id, i.on) });

defineAction({
  name: 'count_eligibility_messages', title: 'Count eligibility messages sent', effect: 'read', permission: ['setup.agency'], description: 'Messages sent to payers by month, payer and connection, with repeated attempts, to compare with a clearinghouse bill. Simulated checks and checks by hand are left out.',
  input: z.object({ months: z.number().int().min(1).max(24).default(12).describe('How many months back.') }),
  run: async (ctx, i) => {
    const [y, m] = todayOf(ctx).split('-').map(Number) as [number, number]; const first = new Date(Date.UTC(y, m - i.months, 1)).toISOString().slice(0, 10);
    return { rows: await query<{ month: string; payer: string; method: string; checks: number; messages: number }>(
      `select to_char(agency_day(c.agency_id, c.run_at), 'YYYY-MM') as month, coalesce(p.short_name, p.name) as payer, c.method, count(*)::int as checks, sum(greatest(coalesce(c.attempts, 0), 1))::int as messages from o_eligibility_check c join o_payer p on p.id = c.payer_id
        where c.agency_id = $1 and c.method in ('stedi', 'caqh_core') and c.request_x12 is not null and agency_day(c.agency_id, c.run_at) >= $2::date group by 1, 2, 3 order by 1 desc, 2, 3`, [ctx.agency.id, first]) };
  },
});

const WHY: Record<string, string> = { inactive: 'Ask about coverage that is not active', not_found: 'Correct the coverage details the payer did not find', payer_unavailable: 'Check eligibility again', rejected: 'Correct the coverage details the payer did not accept', error: 'Check eligibility again' };
defineAction({
  name: 'assign_eligibility_follow_up', title: 'Add follow-up tasks from an eligibility run', effect: 'change', permission: ['task.create', 'eligibility_batch.view'], description: 'One task for each chosen member of a run, for the person named or the member’s care manager. A member who already has an open task from this run gets no second one.',
  input: z.object({ batch_id: z.uuid('Run is required.').describe('The run.'), member_ids: z.array(z.uuid()).min(1, 'Choose at least one member.').max(500).describe('The members.'), assignee_id: z.string().max(80).nullish().describe('Who gets the tasks. The member’s care manager when left out.') }),
  run: async (ctx, i) => {
    const batch = await getRecord(ctx, 'eligibility_batch', i.batch_id, { audit: false }); const items = (batch.items ?? []) as BatchItem[]; let made = 0;
    if (i.assignee_id && !(await query(`select 1 from membership where agency_id = $1 and user_id = $2 and status = 'active'`, [ctx.agency.id, i.assignee_id])).length) throw badRequest('Choose a person in this agency.');
    for (const id of new Set(i.member_ids)) {
      const item = items.find((x) => x.member_id === id); if (!item) throw badRequest('Choose members of this run.'); const member = await getRecord(ctx, 'member', id, { audit: false }).catch(ifMissing(null)); if (!member) continue;
      const [episode] = await query<{ id: string }>(`select id from o_episode where agency_id = $1 and member_id = $2 and deleted_at is null and coalesce(stage, '') <> 'closed' order by created_at desc limit 1`, [ctx.agency.id, id]); const key = `eligibility_run:${i.batch_id}:${id}`;
      if ((await query(`select 1 from o_task where agency_id = $1 and source_key = $2 and deleted_at is null and status not in ('done', 'cancelled')`, [ctx.agency.id, key])).length) continue;
      await createTask(ctx, { subject: WHY[item.result ?? ''] ?? (item.state === 'skipped' ? 'Complete the coverage so that eligibility can be checked' : 'Review the eligibility answer'), description: item.message ?? undefined, assignee_id: i.assignee_id ?? (member.care_manager_id as string | null) ?? (await careManagerOf(ctx, episode?.id)) ?? ctx.user.id, due_date: todayOf(ctx), member_id: id, episode_id: episode?.id ?? null, source: 'Eligibility', source_key: key }); made += 1;
    }
    return { made };
  },
});
