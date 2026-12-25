// When a task is open, late or due, said once. Home, My work, the Tasks page, its queue, the supervisor's lists and the staff pages ask here, so that one person's late tasks are one number everywhere.
// A task that waits for somebody is still open and can be late. A snoozed one is out of its owner's day until the day they chose, and a supervisor still sees it as late.
import { query } from '../../db/client.js';
import { agencyToday } from '../../lib/agency-date.js';
import type { Ctx } from '../../lib/context.js';
import { taskSeenSql } from './sensitive.js';

export const OPEN_TASK = ['open', 'in_progress', 'waiting'] as const;
export const openTaskSql = (t: string): string => `${t}.deleted_at is null and ${t}.status in ('open', 'in_progress', 'waiting')`;
/** Late for everybody who looks after the work. `today` is the agency's day in SQL. */
export const lateTaskSql = (t: string, today: string): string => `${openTaskSql(t)} and ${t}.due_date < ${today}`;
const awakeSql = (t: string, today: string): string => `(${t}.snoozed_until is null or ${t}.snoozed_until <= ${today})`;
/** In its owner's day: due today or late, and not snoozed. */
export const dueNowSql = (t: string, today: string): string => `${openTaskSql(t)} and ${t}.due_date <= ${today} and ${awakeSql(t, today)}`;
/** A task about somebody's safety: a possible crisis, or an urgent follow-up that a form's answers asked for. */
export const safetySql = (t: string): string => `(${t}.source = 'Safety check' or (${t}.source = 'Form result' and ${t}.priority = 'urgent'))`;
export const isSafetyTask = (t: Record<string, unknown>): boolean => t.source === 'Safety check' || (t.source === 'Form result' && t.priority === 'urgent');
/** The order in which a person takes them. Somebody who may be in danger comes before all late work. */
export const TASK_ORDER = (t: string): string => `${safetySql(t)} desc nulls last, ${t}.due_date, ${t}.due_time nulls last, case ${t}.priority when 'urgent' then 0 when 'high' then 1 when 'normal' then 2 else 3 end, ${t}.created_at`;

export interface MyTaskCounts { open: number; due_today: number; late: number; snoozed: number; /** The tasks of today and the late ones, in order. */ now: string[] }
/** One person's own tasks in numbers. */
export async function myTaskCounts(ctx: Ctx, day = agencyToday(ctx)): Promise<MyTaskCounts> {
  const params: unknown[] = [ctx.agency.id, ctx.user.id, day]; const seen = taskSeenSql(ctx, 't', (value) => `$${params.push(value)}`); const today = '$3::date';
  const [n] = await query<MyTaskCounts>(
    `select count(*)::int as open, (count(*) filter (where ${dueNowSql('t', today)} and t.due_date = ${today}))::int as due_today, (count(*) filter (where ${dueNowSql('t', today)} and t.due_date < ${today}))::int as late,
            (count(*) filter (where not ${awakeSql('t', today)}))::int as snoozed, coalesce(array_agg(t.id::text order by ${TASK_ORDER('t')}) filter (where ${dueNowSql('t', today)}), '{}') as now
       from o_task t where t.agency_id = $1 and t.assignee_id = $2 and ${openTaskSql('t')} and ${seen}`, params);
  return n ?? { open: 0, due_today: 0, late: 0, snoozed: 0, now: [] };
}
