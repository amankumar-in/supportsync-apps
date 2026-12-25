// Coverage stops on the last day entered, and visits after it are not paid. The care manager of the member, or else who bills that payer, is asked
// 30 days and again 7 days before. Precedent: the insurance expiry worklists of practice management products.
import { query } from '../../db/client.js';
import { addDays, agencyDay } from '../../lib/agency-date.js';
import type { Ctx } from '../../lib/context.js';
import { billingPeople } from '../billing/payer-rules.js';
import { closeTask, createTask, todayOf } from '../clinical/common.js';
import { OPEN_CASE } from '../workforce/caseloads.js';
import { coverageGoesOnSql } from './in-use.js';

export const COVERAGE_NOTICE_DAYS = [30, 7] as const;

export async function tellEndingCoverage(ctx: Ctx): Promise<number> {
  const today = todayOf(ctx); const [first, last] = COVERAGE_NOTICE_DAYS;
  const rows = await query<{ id: string; member_id: string; payer_id: string; ends: string; episode_id: string | null; care_manager_id: string | null }>(
    `select c.id, c.member_id, c.payer_id, to_char(c.end_date, 'YYYY-MM-DD') as ends, e.id as episode_id, e.care_manager_id from o_coverage c
       join o_member m on m.id = c.member_id and m.deleted_at is null and m.status in ('active', 'prospect')
       left join lateral (select e.id, e.care_manager_id from o_episode e where e.agency_id = c.agency_id and e.member_id = c.member_id and e.deleted_at is null and e.care_manager_id is not null and ${OPEN_CASE} order by e.created_at desc limit 1) e on true
      where c.agency_id = $1 and c.deleted_at is null and coalesce(c.status, 'active') = 'active' and c.end_date between $2::date - 30 and $2::date + $3::int and not ${coverageGoesOnSql('c')}`, [ctx.agency.id, today, first]);
  let told = 0;
  for (const c of rows) {
    const stage = c.ends <= addDays(today, last) ? last : first;
    const key = (days: number) => `coverage:${c.id}:ends:${c.ends}:${days}`;
    const [asked] = await query(`select 1 from o_task where agency_id = $1 and source_key = $2 limit 1`, [ctx.agency.id, key(stage)]);
    if (asked) continue;
    const who = c.care_manager_id ?? (await billingPeople(ctx, { payerId: c.payer_id }))[0] ?? null;
    if (stage === last) await closeTask(ctx, key(first), 'Asked again a week before the last day.');
    const over = c.ends < today;
    await createTask(ctx, {
      subject: over ? 'Check the coverage of a member that has ended' : 'Check the coverage of a member before it ends',
      lines: [['Last day', agencyDay(ctx, c.ends) ?? c.ends]], assignee_id: who, member_id: c.member_id, episode_id: c.episode_id,
      due_date: over || addDays(c.ends, -last) < today ? today : addDays(c.ends, -last), priority: stage === last ? 'high' : 'normal', source: 'Eligibility', source_key: key(stage),
    });
    told += 1;
  }
  return told;
}
