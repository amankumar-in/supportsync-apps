// My day: one person's appointments, video visits and tasks for a day in one list, in time order. Follows Epic's
// "My Schedule" beside the In Basket and Salesforce's Today's Events and Today's Tasks: the day is read in one place,
// and each line opens the record it comes from.
import { taskSeenSql } from './sensitive.js';
import { rowOpened } from '../../platform/sensitive.js';
import { dayIn } from '../../lib/agency-date.js';
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { visibleIds } from '../../platform/engine.js';
import { expandRows, loadRows } from '../scheduling/events.js';

const CANCELLED = ['cancelled_by_member', 'cancelled_by_agency', 'rescheduled'];
const dayOf = (d: Date, tz: string) => dayIn(tz, d);

export async function myDay(ctx: Ctx, date?: string | null) {
  const tz = ctx.agency.timezone || 'America/Los_Angeles';
  const { now } = await import('../../lib/clock.js');
  const day = date ?? dayOf(now(), tz);
  // A window wide enough for any time zone, then narrowed to the agency's day.
  const from = new Date(Date.parse(`${day}T00:00:00Z`) - 14 * 3600_000); const to = new Date(Date.parse(`${day}T00:00:00Z`) + 38 * 3600_000);
  const me = ctx.user.id;
  const appointments: Array<Record<string, unknown>> = [];
  if (ctx.can('calendar_event.view')) {
    const rows = (await loadRows(ctx.agency.id, from, to, { staffIds: [me], tagged: true })).filter((r) => !CANCELLED.includes(r.status) && (r.staff_id === me || r.organizer_id === me || (r.attendees ?? []).some((a) => (a as { user_id?: string }).user_id === me)));
    const { instances } = await expandRows(ctx.agency.id, rows, from, to, tz);
    const mine = instances.filter((i) => dayOf(i.start, tz) === day);
    // An entry of a restricted case stands there with its time, so that the day is right; whose it is and what for is not said.
    const memberIds = [...new Set(mine.filter((i) => rowOpened(i.row)).map((i) => i.row.member_id).filter(Boolean))] as string[];
    const seen = memberIds.length && ctx.can('member.view') ? await visibleIds(ctx, 'member', memberIds) : new Set<string>();
    const names = seen.size ? await query<{ id: string; name: string }>(`select id, coalesce(preferred_name, first_name) || ' ' || last_name as name from o_member where agency_id = $1 and id = any($2::uuid[])`, [ctx.agency.id, [...seen]]) : [];
    const visits = mine.length ? await query<{ id: string; event_id: string; occurrence: string; status: string; outcome: string | null; note_id: string | null; waiting: number }>(
      `select v.id, v.event_id, v.occurrence, v.status, v.outcome, v.note_id, (select count(*)::int from visit_seat s where s.visit_id = v.id and s.state = 'waiting') as waiting from video_visit v where v.agency_id = $1 and v.event_id = any($2::uuid[])`, [ctx.agency.id, [...new Set(mine.map((i) => i.row.id))]]) : [];
    for (const i of mine) {
      const occurrence = i.key && !i.exception ? i.key : '';
      const video = i.row.location_type === 'telehealth' || i.row.location_type === 'video';
      const visit = visits.find((v) => v.event_id === i.row.id && v.occurrence === occurrence) ?? null;
      appointments.push({
        kind: video ? 'video_visit' : i.row.kind === 'appointment' ? 'appointment' : 'event', id: occurrence ? `${i.row.id}_${occurrence}` : i.row.id, event_id: i.row.id, title: rowOpened(i.row) ? i.row.title : i.row.kind === 'appointment' ? 'Restricted appointment' : 'Restricted entry', restricted: !rowOpened(i.row), start: i.start, end: i.end, all_day: i.row.all_day === true,
        status: i.row.status, member: rowOpened(i.row) && i.row.member_id && seen.has(i.row.member_id) ? { id: i.row.member_id, name: names.find((n) => n.id === i.row.member_id)?.name ?? '' } : null,
        visit: video ? { id: visit?.id ?? null, status: visit?.status ?? 'not_started', outcome: visit?.outcome ?? null, waiting: visit?.waiting ?? 0, note_id: visit?.note_id ?? null } : null,
        note_id: rowOpened(i.row) ? i.row.note_id ?? visit?.note_id ?? null : null,
      });
    }
    appointments.sort((a, b) => new Date(String(a.start)).getTime() - new Date(String(b.start)).getTime());
  }
  let tasks: Array<Record<string, unknown>> = []; const counted = { due: 0, late: 0 };
  if (ctx.can('task.view')) {
    const params: unknown[] = [ctx.agency.id, me, day]; const seenTasks = taskSeenSql(ctx, 't', (value) => `$${params.push(value)}`);
    const rows = await query<Record<string, unknown>>(
      `select t.id, t.subject, to_char(t.due_date, 'YYYY-MM-DD') as due_date, t.due_time, t.priority, t.status, t.member_id, t.source_key
         from o_task t where t.agency_id = $1 and t.deleted_at is null and t.assignee_id = $2 and t.status in ('open', 'in_progress', 'waiting') and t.due_date is not null and t.due_date <= $3 and (t.snoozed_until is null or t.snoozed_until <= $3) and ${seenTasks}
        order by t.due_date asc, t.due_time asc nulls last, t.created_at asc limit 200`, params);
    // The numbers are counted, not taken from the 200 lines that are shown: somebody with 1,207 late tasks reads 1,207.
    { const p: unknown[] = [ctx.agency.id, me, day]; const seenAll = taskSeenSql(ctx, 't', (value) => `$${p.push(value)}`);
      const [n] = await query<{ due: number; late: number }>(`select (count(*) filter (where t.due_date = $3))::int as due, (count(*) filter (where t.due_date < $3))::int as late from o_task t where t.agency_id = $1 and t.deleted_at is null and t.assignee_id = $2 and t.status in ('open', 'in_progress', 'waiting') and t.due_date is not null and t.due_date <= $3 and (t.snoozed_until is null or t.snoozed_until <= $3) and ${seenAll}`, p);
      counted.due = n?.due ?? 0; counted.late = n?.late ?? 0; }
    const memberIds = [...new Set(rows.map((r) => r.member_id).filter(Boolean))] as string[];
    const seen = memberIds.length && ctx.can('member.view') ? await visibleIds(ctx, 'member', memberIds) : new Set<string>();
    const names = seen.size ? await query<{ id: string; name: string }>(`select id, coalesce(preferred_name, first_name) || ' ' || last_name as name from o_member where agency_id = $1 and id = any($2::uuid[])`, [ctx.agency.id, [...seen]]) : [];
    tasks = rows.map((r) => ({ kind: 'task', id: r.id, subject: r.subject, due_date: r.due_date, due_time: r.due_time ?? null, priority: r.priority, status: r.status, overdue: String(r.due_date) < day,
      member: r.member_id && seen.has(String(r.member_id)) ? { id: r.member_id, name: names.find((n) => n.id === r.member_id)?.name ?? '' } : null }));
  }
  return { date: day, time_zone: tz, appointments, tasks, counts: { appointments: appointments.length, video_visits: appointments.filter((a) => a.kind === 'video_visit').length, tasks_due: counted.due, tasks_overdue: counted.late } };
}
