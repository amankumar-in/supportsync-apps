// Questions about eligibility that the stored checks answer: was a member covered on a day, how many messages went to payers, and who follows up on a run.
import { answersForSql, finishedSql, mainPayerSql, newestSql } from './latest.js';
import { z } from 'zod';
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, ifMissing } from '../../lib/errors.js';
import { defineAction } from '../../platform/actions.js';
import { now } from '../../lib/clock.js';
import { getRecord, updateRecord } from '../../platform/engine.js';
import { publishedRules } from './lookup-steps.js';
import { careManagerOf, createTask, todayOf, said, type Said } from '../clinical/common.js';
import { answerCovers } from './order.js';
import { verifiedSinceSql } from './in-use.js';
import type { BatchItem } from './service.js';

export interface CoveredAnswer { payer: string; check_id: string; number: string; status: string; covered: boolean; checked_on: string; from: string | null; to: string | null }
/** For each payer, the newest check whose answer holds for the day. Without one there is no evidence, which is not a "no". */
export async function coveredOn(ctx: Ctx, memberId: string, on: string): Promise<{ on: string; answers: CoveredAnswer[] }> {
  await getRecord(ctx, 'member', memberId, { audit: false });
  const rows = await query<{ id: string; number: string; status: string; active: boolean; payer_id: string; payer: string; service_date: string | null; coverage_start: string | null; coverage_end: string | null; checked_on: string }>(
    `select c.id, c.number, c.status, c.active, c.payer_id, coalesce(p.short_name, p.name) as payer, c.service_date::text, c.coverage_start::text, c.coverage_end::text, to_char(agency_day(c.agency_id, c.run_at), 'YYYY-MM-DD') as checked_on from o_eligibility_check c join o_payer p on p.id = c.payer_id
      where c.agency_id = $1 and c.member_id = $2 and ${finishedSql('c')} and c.active is not null order by ${newestSql('c')}`, [ctx.agency.id, memberId]);
  const answers = new Map<string, CoveredAnswer>();
  for (const c of rows) if (!answers.has(c.payer_id) && answerCovers(c, on)) answers.set(c.payer_id, { payer: c.payer, check_id: c.id, number: c.number, status: c.status, covered: c.active && (!c.coverage_start || c.coverage_start <= on) && (!c.coverage_end || c.coverage_end >= on), checked_on: c.checked_on, from: c.coverage_start, to: c.coverage_end });
  return { on, answers: [...answers.values()] };
}
type Standing = 'eligible' | 'not_eligible' | 'failed' | 'unverified';
/** Where each coverage in force stands today, from the answer about that coverage. An answer of one payer says nothing about another one. */
export async function coverageStandings(ctx: Ctx, memberId: string): Promise<Array<{ id: string; payer: string | null; main: boolean; state: Standing; on: string | null; check_id: string | null }>> {
  return query(
    `select c.id, (select coalesce(p.short_name, p.name) from o_payer p where p.id = c.payer_id) as payer, coalesce(${answersForSql('c', mainPayerSql('c.agency_id', 'c.member_id'))}, false) as main, coalesce(to_char(c.last_verified_on, 'YYYY-MM-DD'), k.on_day) as on, coalesce(case when k.failed then k.id end, c.last_check_id, k.id) as check_id,
            case when k.failed then 'failed' when c.last_verified_on is null or c.last_verified_on < ${verifiedSinceSql('c.agency_id', '$3::date')} then 'unverified' when c.last_verified_result ilike 'Active%' then 'eligible' else 'not_eligible' end as state
       from o_coverage c left join lateral (
         select x.id, to_char(agency_day(x.agency_id, x.run_at), 'YYYY-MM-DD') as on_day,
                x.status not in ('active', 'inactive', 'not_found') and agency_day(x.agency_id, x.run_at) >= greatest(${verifiedSinceSql('c.agency_id', '$3::date')}, coalesce(c.last_verified_on, '-infinity'::date)) as failed
           from o_eligibility_check x where x.agency_id = c.agency_id and x.member_id = c.member_id and x.payer_id = c.payer_id and ${finishedSql('x')}
          order by ${newestSql('x')} limit 1) k on true
      where c.agency_id = $1 and c.member_id = $2 and c.deleted_at is null and coalesce(c.status, 'active') = 'active' and (c.end_date is null or c.end_date >= $3::date) and (c.effective_date is null or c.effective_date <= $3::date)
      order by c.rank nulls last, c.effective_date desc nulls last`, [ctx.agency.id, memberId, todayOf(ctx)]);
}
/**
 * The marker beside a member wherever staff meet them (ELIG-109). It speaks about the payer of the member's care: that of the open case, else the first coverage in force. With more than one coverage the payer
 * is named, and every other one that is not known to be active is told by its own name, because Medicare not being active says nothing about Medi-Cal.
 * The notice on the member's page reads the same standings, so the two never disagree.
 */
interface Mark { state: Standing; on: string | null; check_id: string | null; payer: string | null }
export async function eligibilityMarker(ctx: Ctx, memberId: string): Promise<Mark & { covered: boolean; others: Mark[] }> {
  await getRecord(ctx, 'member', memberId, { audit: false }); const all = await coverageStandings(ctx, memberId); const lead = all.find((c) => c.main) ?? all[0];
  if (!lead) return { state: 'unverified', on: null, check_id: null, payer: null, covered: false, others: [] };
  const mark = (c: typeof lead): Mark => ({ state: c.state, on: c.on, check_id: c.check_id, payer: all.length > 1 ? c.payer : null });
  return { ...mark(lead), covered: true, others: all.filter((c) => c !== lead && c.state !== 'eligible').map(mark) };
}
defineAction({ name: 'get_eligibility_marker', title: 'See whether a member’s coverage is verified', effect: 'read', permission: ['eligibility_check.view'], description: 'Eligible, not eligible, check failed or unverified with the payer of the member’s open case, and the other payers whose coverage is not known to be active, from the stored answer about each coverage in force, this month and within the agency’s re-check interval.', input: z.object({ member_id: z.uuid('Member is required.').describe('The member.') }), run: (ctx, i) => eligibilityMarker(ctx, i.member_id) });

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

const WHY: Record<string, Said> = { inactive: ['Ask the member about coverage that is not active', 'Ask about the coverage'], not_found: ['Correct the coverage details the payer did not find', 'Correct the coverage details'], payer_unavailable: ['Check eligibility again', 'Check eligibility again'], rejected: ['Correct the coverage details the payer did not accept', 'Correct the coverage details'], error: ['Check eligibility again', 'Check eligibility again'] };
defineAction({
  name: 'assign_eligibility_follow_up', title: 'Add follow-up tasks from an eligibility run', effect: 'change', permission: ['task.create', 'eligibility_batch.view'], description: 'One task for each chosen member of a run, for the person named or the member’s care manager. A member who already has an open task from this run gets no second one.',
  input: z.object({ batch_id: z.uuid('Run is required.').describe('The run.'), member_ids: z.array(z.uuid()).min(1, 'Choose at least one member.').max(500).describe('The members.'), assignee_id: z.string().max(80).nullish().describe('Who gets the tasks. The member’s care manager when left out.') }),
  run: async (ctx, i) => {
    const batch = await getRecord(ctx, 'eligibility_batch', i.batch_id, { audit: false }); const items = (batch.items ?? []) as BatchItem[]; let made = 0;
    if (i.assignee_id && !(await query(`select 1 from membership where agency_id = $1 and user_id = $2 and status = 'active'`, [ctx.agency.id, i.assignee_id])).length) throw badRequest('Choose a staff member.');
    for (const id of new Set(i.member_ids)) {
      const item = items.find((x) => x.member_id === id); if (!item) throw badRequest('Choose members of this run.'); const member = await getRecord(ctx, 'member', id, { audit: false }).catch(ifMissing(null)); if (!member) continue;
      const [episode] = await query<{ id: string }>(`select id from o_episode where agency_id = $1 and member_id = $2 and deleted_at is null and coalesce(stage, '') <> 'closed' order by created_at desc limit 1`, [ctx.agency.id, id]); const key = `eligibility_run:${i.batch_id}:${id}`;
      if ((await query(`select 1 from o_task where agency_id = $1 and source_key = $2 and deleted_at is null and status not in ('done', 'cancelled')`, [ctx.agency.id, key])).length) continue;
      await createTask(ctx, { ...said(WHY[item.result ?? ''] ?? (item.state === 'skipped' ? ['Complete the coverage so that eligibility can be checked', 'Complete the coverage'] : ['Review the eligibility answer', 'Review the eligibility answer'])), description: item.message ?? undefined, assignee_id: i.assignee_id ?? (member.care_manager_id as string | null) ?? (await careManagerOf(ctx, episode?.id)) ?? ctx.user.id, due_date: todayOf(ctx), member_id: id, episode_id: episode?.id ?? null, source: 'Eligibility', source_key: key }); made += 1;
    }
    return { made };
  },
});

defineAction({
  name: 'get_payer_eligibility_health', title: 'Check a payer’s eligibility connection status', effect: 'read', permission: ['payer.view'], description: 'Last answered check, checks and failures in the last 24 hours, failures in a row and the usual time to an answer. Checks by hand do not count.', input: z.object({ payer_id: z.uuid('Payer is required.').describe('The payer.') }),
  run: async (ctx, i) => {
    const rows = await query<{ status: string; run_at: Date; ms: number | null }>(`select status, run_at, duration_ms::float as ms from o_eligibility_check where agency_id = $1 and payer_id = $2 and deleted_at is null and coalesce(method, '') not like 'manual%' and status <> 'pending' and run_at is not null order by run_at desc limit 500`, [ctx.agency.id, i.payer_id]);
    const failed = (s: string) => ['payer_unavailable', 'error'].includes(s); const since = now().getTime() - 86_400_000; const day = rows.filter((r) => new Date(r.run_at).getTime() >= since); const good = rows.filter((r) => !failed(r.status)); const times = good.map((r) => r.ms ?? 0).filter((n) => n > 0).slice(0, 100); const at = rows.findIndex((r) => !failed(r.status));
    return { last_answer: good[0]?.run_at ?? null, checks_24h: day.length, failed_24h: day.filter((r) => failed(r.status)).length, failed_in_a_row: at === -1 ? rows.length : at, average_seconds: times.length ? Math.round(times.reduce((a, b) => a + b, 0) / times.length / 100) / 10 : null };
  },
});

/** Values a plan published, offered to fill what is empty. They say where they come from and are not confirmed as current (ELIG-028). */
defineAction({
  name: 'use_published_eligibility_rules', title: 'Fill in the eligibility rules a plan published', effect: 'change', permission: ['payer.edit'], description: 'Fills the empty eligibility settings of a payer with the values from the plan’s own companion guide. Nothing that is filled in already is changed.', input: z.object({ payer_id: z.uuid('Payer is required.').describe('The payer.') }),
  run: async (ctx, i) => {
    const p = await getRecord(ctx, 'payer', i.payer_id, { audit: false }); const known = publishedRules(String(p.name)); if (!known) throw badRequest('No published rules are on file for this payer.'); const patch = Object.fromEntries(Object.entries(known.values).filter(([k]) => p[k] === null || p[k] === undefined || p[k] === '' || p[k] === false || p[k] === 'any')); if (!Object.keys(patch).length) throw badRequest('Everything the plan published is filled in already.');
    await updateRecord(ctx, 'payer', i.payer_id, { ...patch, eligibility_rules_source: known.source }, { reason: known.source }); return { filled: Object.keys(patch).length, source: known.source, receiver_id_to_request: p.edi_receiver_id === known.receiver ? null : known.receiver };
  },
});
