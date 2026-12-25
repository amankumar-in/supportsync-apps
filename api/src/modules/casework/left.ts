// Somebody who left for good (died, moved away, is in jail) can't be visited any more. Nothing is canceled by itself: the lead care manager's task lists the booked
// visits and the open tasks, and one press cancels them, without a message to the member or the family. Precedent: the deceased patient work list of Epic.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { defineAction } from '../../platform/actions.js';
import { getRecord, listRecords, onRecordEvent, updateRecord } from '../../platform/engine.js';
import { agencyToday, dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import { badRequest } from '../../lib/errors.js';
import type { Line } from '../../platform/task-lines.js';
import type { Ctx } from '../../lib/context.js';
import { closeTask, createTask, supervisorOf } from '../clinical/common.js';
import { reasonByCode, type Means } from './closing-reasons.js';

/** The reasons of a closing after which a visit is not possible. A death is told by the date of death. */
export const NO_VISITS: Means[] = ['moved', 'incarcerated'];
/** The task that carries the button: the closing after a death, or what another way of leaving leaves open. */
export const LEFT_KEY = /^(episode:[0-9a-f-]{36}:(death|left)|member:[0-9a-f-]{36}:left)$/;
/** Work that goes on after somebody left (claims, papers, compliance, the closing itself) is not in the list. */
const STAYS = ['workflow', 'Case', 'Billing', 'Eligibility', 'Authorization', 'Compliance', 'Plan form', 'Documentation rule', 'Crisis'];

interface Visit { id: string; occurrence: string | null; start: Date; staff: string | null; staffId: string | null; group: boolean }

async function bookedVisits(ctx: Ctx, memberId: string): Promise<Visit[]> {
  const { expandRows, loadRows } = await import('../scheduling/events.js');
  const from = now(); const to = new Date(from.getTime() + 730 * 86_400_000);
  const rows = (await loadRows(ctx.agency.id, from, to, { tagged: true })).filter((r) => r.kind === 'appointment'
    && (r.member_id === memberId || (r.is_group && (r.roster ?? []).some((e) => e.member_id === memberId && e.status !== 'removed'))));
  const { instances } = await expandRows(ctx.agency.id, rows, from, to, ctx.agency.timezone);
  const open = instances.filter((i) => i.start > from && ['requested', 'scheduled', 'confirmed'].includes(String(i.row.status))).sort((a, b) => a.start.getTime() - b.start.getTime());
  const names = new Map((await query<{ id: string; name: string }>(`select id, name from "user" where id = any($1::text[])`, [[...new Set(open.map((i) => i.row.staff_id).filter(Boolean))]])).map((u) => [u.id, u.name]));
  const seen = new Set<string>();
  // A series is one line: its next date.
  return open.filter((i) => !seen.has(i.row.id) && seen.add(i.row.id)).map((i) => ({ id: i.row.id, occurrence: i.row.rrule ? i.key ?? null : null, start: i.start, staff: names.get(String(i.row.staff_id)) ?? null, staffId: (i.row.staff_id as string | null) ?? null, group: Boolean(i.row.is_group) }));
}

const when = (ctx: Ctx, at: Date) => new Intl.DateTimeFormat('en-US', { timeZone: ctx.agency.timezone, month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }).format(at);
const visitWords = (ctx: Ctx, v: Visit) => `${when(ctx, v.start)}${v.staff ? ` with ${v.staff}` : ''}${v.group ? ' (group)' : ''}${v.occurrence ? ' (repeats)' : ''}`;

async function openTasks(ctx: Ctx, memberId: string): Promise<Array<{ id: string; subject: string }>> {
  if (!ctx.can('task.view')) return [];
  const { records } = await listRecords(ctx, 'task', { filters: [{ field: 'member_id', op: 'eq', value: memberId }], pageSize: 200 });
  return records.filter((t) => !['done', 'cancelled'].includes(String(t.status)) && !STAYS.includes(String(t.source)) && !LEFT_KEY.test(String(t.source_key ?? ''))).map((t) => ({ id: t.id, subject: String(t.subject) }));
}

/** Whoever is booked for a visit in the next two weeks hears of a death at once: the closing task goes to the care manager only, and may wait. */
export async function tellBookedStaff(ctx: Ctx, memberId: string): Promise<void> {
  const until = now().getTime() + 14 * 86_400_000;
  const soon = (await bookedVisits(ctx, memberId)).filter((v) => v.start.getTime() < until && v.staffId && v.staffId !== ctx.user.id);
  const { notifyUsers } = await import('../scheduling/notify.js');
  for (const staffId of new Set(soon.map((v) => v.staffId!))) {
    const mine = soon.filter((v) => v.staffId === staffId); const alone = mine.find((v) => !v.group); const first = alone ?? mine[0]!;
    // A group goes on without this person: only a visit with them alone is to be cancelled.
    await notifyUsers(ctx.agency.id, [staffId], { kind: 'calendar', event: 'calendar.change', ...(alone
      ? { title: 'Do not go: a member you have a visit with has died', body: `Your visit on ${when(ctx, first.start)} is still on the calendar. Cancel it or ask the care manager.` }
      : { title: 'A member of your group has died', body: `Take them off the list of the group on ${when(ctx, first.start)}. The group goes on.` }), link: `/calendar/day/${dayIn(ctx.agency.timezone, first.start)}` });
  }
}

/** What the task says is still open, one line each. */
export async function leftLines(ctx: Ctx, memberId: string): Promise<{ lines: Line[]; any: boolean }> {
  const visits = await bookedVisits(ctx, memberId); const tasks = await openTasks(ctx, memberId);
  return { any: visits.length + tasks.length > 0, lines: [...visits.map((v): Line => ['Booked visit', visitWords(ctx, v)]), ...tasks.map((t): Line => ['Open task', t.subject])] };
}

async function memberOfTask(ctx: Ctx, taskId: string): Promise<{ memberId: string; why: string; died: boolean }> {
  const task = await getRecord(ctx, 'task', taskId);
  if (!task.member_id || !LEFT_KEY.test(String(task.source_key ?? ''))) throw badRequest('This task has no visits to cancel.');
  const member = await getRecord(ctx, 'member', String(task.member_id));
  const died = Boolean(member.date_of_death);
  return { memberId: member.id, died, why: died ? 'The member died' : 'The member left the program' };
}

defineAction({
  name: 'get_left_open', title: 'What is still open for somebody who left', effect: 'read', permission: ['task.view'], description: 'The booked visits and open tasks of a member who died, moved away or is in jail.',
  input: z.object({ task_id: z.uuid('Task is required.').describe('The closing task.') }),
  run: async (ctx, i) => {
    const { memberId } = await memberOfTask(ctx, i.task_id);
    return { visits: (await bookedVisits(ctx, memberId)).map((v) => visitWords(ctx, v)), tasks: (await openTasks(ctx, memberId)).map((t) => t.subject) };
  },
});

defineAction({
  name: 'cancel_left_open', title: 'Cancel what is still open for somebody who left', effect: 'change', permission: ['task.edit'], description: 'Cancels the booked visits and open tasks of a member who died, moved away or is in jail. No message goes to the member or family.',
  input: z.object({ task_id: z.uuid('Task is required.').describe('The closing task.') }),
  run: async (ctx, i) => {
    const { memberId, why, died } = await memberOfTask(ctx, i.task_id);
    const { cancelEvent, changeRoster } = await import('../scheduling/actions.js');
    let visits = 0; let tasks = 0; const kept: string[] = [];
    for (const v of await bookedVisits(ctx, memberId)) {
      try {
        if (v.group) await changeRoster(ctx, v.id, { occurrence: v.occurrence, remove: [memberId], scope: v.occurrence ? 'all' : 'this' });
        else await cancelEvent(ctx, v.id, { reason: died ? 'deceased' : 'member_no_longer_in_the_program', note: why, cancelled_by: 'agency', occurrence: v.occurrence, scope: v.occurrence ? 'following' : 'this', notify: false });
        visits += 1;
      } catch (error) { kept.push(`${visitWords(ctx, v)}: ${(error as Error).message}`); }
    }
    for (const t of await openTasks(ctx, memberId)) {
      try { await updateRecord(ctx, 'task', t.id, { status: 'cancelled', cancel_reason: why }, { reason: why }); tasks += 1; } catch (error) { kept.push(`${t.subject}: ${(error as Error).message}`); }
    }
    return { visits, tasks, kept };
  },
});

// A closing for another reason after which no visit is possible: the same list, as a task of its own.
onRecordEvent(async ({ type, ctx, object, record, changes }) => {
  if (object !== 'episode' || type !== 'updated' || !(changes?.stage || changes?.closure_reason)) return;
  const means = reasonByCode(record.closure_reason)?.means;
  if (!record.member_id || !means || !NO_VISITS.includes(means) || !['closing', 'closed'].includes(String(record.stage))) return;
  const memberId = String(record.member_id);
  const open = await leftLines(ctx, memberId); if (!open.any) return closeTask(ctx, `episode:${record.id}:left`);
  const lead = (record.care_manager_id as string | null) ?? ctx.user.id;
  await createTask(ctx, { subject: 'Close what is still open on the case', assignee_id: (record.care_manager_id as string | null) ?? (await supervisorOf(ctx, lead)) ?? lead, due_date: agencyToday(ctx), priority: 'high', member_id: memberId, episode_id: record.id, source: 'Case', source_key: `episode:${record.id}:left`, lines: [['Case', String(record.number)], ...(open.lines ?? [])] });
});
