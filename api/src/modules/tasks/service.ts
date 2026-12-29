// Tasks beyond the generic record: notifications when a task is given to someone or someone is mentioned,
// reminders at the time a person chose, a morning summary of what is due, repeating tasks, restoring a
// task you deleted, comments with @mentions, and the supervisor's workload view.
import { count, usDay } from '../../lib/words.js';
import { lateTaskSql } from './standing.js';
import { taskSeenSql } from './sensitive.js';
import { addDays, dayIn as dayInZone } from '../../lib/agency-date.js';
import { daysOff, offOn } from './away.js';
import { query } from '../../db/client.js';
import { inAgency } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, forbidden, notFound } from '../../lib/errors.js';
import { registerDdl } from '../../platform/ddl.js';
import { createRecord, deleteRecord, getRecord, onRecordEvent, updateRecord, visibleIds } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { groupMentions, noteMarks, readNote } from '../../platform/notes.js';
import { parentOf, react, REACTIONS, tellReplied } from '../../platform/comments.js';
import { notify, registerNotificationEvent } from '../messaging/notify.js';
import { closesAlarms, CRISIS } from '../../platform/alarm.js';
import { aboutSomeone, closedLink, mayHear, noticeWords } from './access.js';
import { onRequestCompleted, onRequestDeclined } from '../documents/sign-events.js';
import { rollToBusinessDay } from '../workflow/calendar.js';
import { agencySetup, isSystem, systemCtx } from '../workflow/store.js';
import { nextDue, parseRule } from './recurrence.js';

const CONTACT_TYPES = ['call', 'follow_up', 'outreach_attempt'];

registerNotificationEvent({ key: 'task.assigned', group: 'Tasks', label: 'A task is assigned to me', defaults: { push: true } });
registerNotificationEvent({ key: 'task.mention', group: 'Tasks', label: 'Someone mentions me on a task', defaults: { push: true, email: 'daily' } });
registerNotificationEvent({ key: 'task.comment', group: 'Tasks', label: 'Someone comments on a task I own or follow' });
registerNotificationEvent({ key: 'task.reminder', group: 'Tasks', label: 'A task reminder I set comes due', defaults: { push: true } });
registerNotificationEvent({ key: 'task.digest', group: 'Tasks', label: 'Morning summary of tasks due today and overdue' });
registerNotificationEvent({ key: 'task.completed', group: 'Tasks', label: 'A task I assigned or follow is completed' });
registerNotificationEvent({ key: 'task.unblocked', group: 'Tasks', label: 'A task blocking mine is completed' });

// Tasks assigned before owners followed assignees: give each to its assignee (idempotent).
registerDdl(`do $$ begin if exists (select 1 from information_schema.tables where table_name = 'o_task') then update o_task set owner_id = assignee_id where assignee_id is not null and owner_id is distinct from assignee_id; end if; end $$`);
// Tasks from before every task had a short number (TASK-025): numbered in the order they were made, after any given since.
registerDdl(`do $$ begin if exists (select 1 from information_schema.columns where table_name = 'o_task' and column_name = 'number') then
  with old as (select id, agency_id, row_number() over (partition by agency_id order by created_at, id) as n from o_task where number is null),
  taken as (insert into counter (agency_id, key, value) select agency_id, 'task', count(*) from old group by agency_id on conflict (agency_id, key) do update set value = counter.value + excluded.value returning agency_id, value)
  update o_task t set number = 'T-' || lpad((taken.value - (select count(*) from old o2 where o2.agency_id = old.agency_id) + old.n)::text, 6, '0') from old join taken on taken.agency_id = old.agency_id where t.id = old.id;
end if; end $$`);
registerDdl(`create table if not exists task_digest_sent (agency_id uuid not null, user_id text not null, day date not null, primary key (agency_id, user_id, day))`);

const link = (id: string) => `/tasks?task=${id}`;
const people = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []);

/** The agency's calendar day for an instant. */
export const dayIn = (at: Date, tz: string): string => dayInZone(tz, at);

let installed = false;
// A signature asked for from a task comes back to it: what was signed or declined is written there, with the signed copy among its files (TASK-205).
const onTheTask = async (ctx: Ctx, request: Record<string, unknown>, words: string, file: unknown): Promise<void> => {
  if (request.object !== 'task' || !request.record_id) return;
  const at = now();
  await query(`insert into activity (agency_id, object, record_id, type, subject, occurred_at, created_at, updated_at) values ($1,'task',$2,'note',$3,$4,$4,$4)`, [ctx.agency.id, request.record_id, words.slice(0, 300), at]);
  if (file) await query(`insert into doc_link (agency_id, document_id, object, record_id, created_at) values ($1,$2,'task',$3,$4) on conflict do nothing`, [ctx.agency.id, file, request.record_id, at]);
};
onRequestCompleted((ctx, request) => onTheTask(ctx, request as unknown as Record<string, unknown>, `Signed: “${String((request as unknown as Record<string, unknown>).title)}”`, (request as unknown as Record<string, unknown>).signed_document_id));
onRequestDeclined((ctx, request) => onTheTask(ctx, request as unknown as Record<string, unknown>, `Declined to sign: “${String((request as unknown as Record<string, unknown>).title)}”`, null));

export function installTaskEvents(): void {
  if (installed) return;
  installed = true;
  // A task that calls for a visit or a contact is done when the note written from it is signed, not when it is opened (TASK-014).
  // An attempt that reached nobody leaves it open, and a workflow step is finished by its workflow.
  onRecordEvent(async (event) => {
    const note = event.record;
    if (event.object !== 'note' || event.type === 'deleted' || !note.from_task_id) return;
    if (!['signed', 'pending_cosign'].includes(String(note.status)) || !['completed', ''].includes(String(note.encounter_status ?? ''))) return;
    const [task] = await query<{ status: string; type: string | null; source: string | null }>(`select status, type, source from o_task where id = $1 and agency_id = $2 and deleted_at is null`, [note.from_task_id, event.ctx.agency.id]);
    if (!task || ['done', 'cancelled'].includes(task.status) || task.source === 'workflow' || !CONTACT_TYPES.includes(String(task.type)) || (task.source === CRISIS && !closesAlarms(event.ctx))) return;
    await updateRecord(event.ctx, 'task', String(note.from_task_id), { status: 'done', ...(task.source === CRISIS ? { outcome: `See note ${String(note.number)}.` } : {}) }, { system: true, reason: `Note ${String(note.number)} signed` });
  });
  onRecordEvent(async (event) => {
    if (event.object !== 'task' || event.type === 'deleted') return;
    const t = event.record;
    const actor = event.ctx.user;
    const subject = noticeWords(t);
    // Given to someone else: tell them. The workflow engine's own assignments say which step it is. Someone who cannot
    // open what the task is about is given no words from it.
    const assignee = event.type === 'created' ? t.assignee_id : event.changes.assignee_id?.to;
    // Workflow steps tell their owner themselves (with the step's name), and a possible crisis has a notice of its own, so their tasks are not announced twice.
    if (typeof assignee === 'string' && assignee !== actor.id && t.source !== 'workflow' && !(t.source === CRISIS && event.type === 'created')) {
      const open = await mayHear(event.ctx.agency.id, assignee, t);
      const title = !open ? 'A task is assigned to you' : !isSystem(event.ctx) ? `${actor.name} assigned you a task` : aboutSomeone(t) ? 'New task assigned to you' : `New task: ${subject}`;
      await notify(event.ctx.agency.id, assignee, { event: 'task.assigned', kind: 'task', title, body: open && (!isSystem(event.ctx) || aboutSomeone(t)) ? subject : null, link: link(String(t.id)) });
      // Given to someone who is off today: the backup hears at once (TASK-065).
      const backup = typeof t.backup_assignee_id === 'string' ? t.backup_assignee_id : null;
      const zone = event.ctx.agency.timezone;
      if (backup && backup !== assignee && backup !== actor.id && (await offOn(event.ctx.agency.id, zone, dayInZone(zone, now()), [assignee])).length && (await mayHear(event.ctx.agency.id, backup, t))) {
        await notify(event.ctx.agency.id, backup, { event: 'task.assigned', kind: 'task', title: 'A task went to someone who is out of office', body: noticeWords(t), link: link(String(t.id)) });
      }
    }
    // Named in the description: told once, when the name is added, and only if the task is open to them.
    const named = (html: unknown) => new Set([...String(html ?? '').matchAll(/data-ref="user:([0-9A-Za-z_-]{6,64})"/g)].map((m) => m[1]!));
    const before = event.type === 'created' ? new Set<string>() : event.changes.description_rich ? named(event.changes.description_rich.from) : null;
    if (before) for (const id of named(t.description_rich)) {
      if (before.has(id) || id === actor.id || !(await mayHear(event.ctx.agency.id, id, t))) continue;
      const [member] = await query(`select 1 from membership where agency_id = $1 and user_id = $2 and status = 'active'`, [event.ctx.agency.id, id]);
      if (member) await notify(event.ctx.agency.id, id, { event: 'task.mention', kind: 'mention', title: `${actor.name} mentioned you on a task`, body: aboutSomeone(t) ? noticeWords(t) : subject, link: link(String(t.id)) });
    }
    if (event.type === 'updated' && event.changes.status?.to === 'done') {
      // Completed: tell whoever assigned it and the followers.
      const tellIds = new Set<string>([...(typeof t.created_by === 'string' ? [t.created_by] : []), ...people(t.watcher_ids)]);
      tellIds.delete(actor.id);
      for (const id of tellIds) if (await mayHear(event.ctx.agency.id, id, t)) await notify(event.ctx.agency.id, id, { event: 'task.completed', kind: 'task', title: `${actor.name} completed a task`, body: subject, link: link(String(t.id)) });
      await unblock(event.ctx, t);
      await repeat(event.ctx, t);
    } else if (event.type === 'updated' && event.changes.status?.from === 'done') {
      await unrepeat(event.ctx, t);
    }
  });
}

/** Tasks that were waiting on this one: their people are told that they can start (TASK-031). */
async function unblock(ctx: Ctx, t: RecordRow): Promise<void> {
  const waiting = await query<Record<string, unknown>>(`select * from o_task where agency_id = $1 and blocked_by_id = $2 and deleted_at is null and status in ('open','in_progress','waiting') and assignee_id is not null`, [ctx.agency.id, t.id]);
  for (const w of waiting) {
    const to = String(w.assignee_id);
    if (to !== ctx.user.id && (await mayHear(ctx.agency.id, to, w))) await notify(ctx.agency.id, to, { event: 'task.unblocked', kind: 'task', title: 'A task you were waiting on is completed', body: noticeWords(w), link: link(String(w.id)) });
  }
}

/** Reopening a repeating task takes back the next one it made, as long as nobody has touched it. */
async function unrepeat(ctx: Ctx, t: RecordRow): Promise<void> {
  const untouched = await query<{ id: string }>(`select id from o_task where agency_id = $1 and repeat_of = $2 and deleted_at is null and status = 'open' and updated_at = created_at`, [ctx.agency.id, String(t.id)]);
  for (const copy of untouched) {
    await deleteRecord(ctx, 'task', copy.id, { system: true, reason: 'The task it repeats from was reopened' });
    // Taken back, so it no longer counts as the next one: completing again makes a new one.
    await query(`update o_task set repeat_of = null where agency_id = $1 and id = $2`, [ctx.agency.id, copy.id]);
  }
}

/** Completing a repeating task makes the next one, carrying its people, links and checklist (unticked). */
async function repeat(ctx: Ctx, t: RecordRow): Promise<void> {
  const rule = parseRule(typeof t.recurrence === 'string' ? t.recurrence : null);
  if (!rule || t.source === 'workflow') return;
  const occurrence = Number(t.occurrence ?? 1) || 1;
  if (rule.count && occurrence >= rule.count) return;
  // Completed, reopened and completed again: the next one is already there, unless reopening took it back.
  const [made] = await query(`select 1 from o_task where agency_id = $1 and repeat_of = $2 limit 1`, [ctx.agency.id, String(t.id)]);
  if (made) return;
  const doneOn = dayIn(now(), ctx.agency.timezone);
  const planned = nextDue(rule, typeof t.due_date === 'string' ? t.due_date.slice(0, 10) : null, doneOn);
  if (!planned) return;
  // The task keeps its own day in the rule; only this occurrence moves off a weekend or holiday (TASK-038).
  const due = rule.workdays ? rollToBusinessDay(planned, (await agencySetup(ctx.agency.id)).calendar) : planned;
  // A start date and a reminder keep their distance from the due date.
  let start: string | null = null;
  if (typeof t.start_date === 'string' && typeof t.due_date === 'string') {
    const gap = Date.parse(`${t.due_date.slice(0, 10)}T12:00:00Z`) - Date.parse(`${t.start_date.slice(0, 10)}T12:00:00Z`);
    start = new Date(Date.parse(`${due}T12:00:00Z`) - gap).toISOString().slice(0, 10);
  }
  let remind: string | null = null;
  if (typeof t.remind_at === 'string' && typeof t.due_date === 'string') {
    const offset = new Date(t.remind_at).getTime() - new Date(`${t.due_date.slice(0, 10)}T00:00:00Z`).getTime();
    remind = new Date(new Date(`${due}T00:00:00Z`).getTime() + offset).toISOString();
  }
  const checklist = Array.isArray(t.checklist) ? (t.checklist as Array<Record<string, unknown>>).map((c) => ({ ...c, done: false })) : null;
  const copy: Record<string, unknown> = {
    subject: t.subject, type: t.type, priority: t.priority, status: 'open', due_date: due, due_time: t.due_time, remind_at: remind, assignee_id: t.assignee_id, backup_assignee_id: t.backup_assignee_id,
    team_queue: t.team_queue, queue_id: t.queue_id, parent_task_id: t.parent_task_id, start_date: start, repeat_of: String(t.id), member_id: t.member_id, episode_id: t.episode_id, referral_id: t.referral_id, lead_id: t.lead_id, organization_id: t.organization_id, contact_id: t.contact_id, opportunity_id: t.opportunity_id,
    description: t.description, description_rich: t.description_rich, checklist, labels: t.labels, recurrence: t.recurrence, estimate_minutes: t.estimate_minutes, watcher_ids: t.watcher_ids, occurrence: occurrence + 1,
  };
  await createRecord(ctx, 'task', copy, { system: true, reason: `Repeats: next after ${String(t.number ?? t.id)}` });
}

/** Reminders that have come due, and the morning summary at 8 AM agency time. Safe to run twice. */
export async function runTaskJobs(agencyId?: string): Promise<{ reminders: number; digests: number }> {
  const at = now();
  const due = await dueReminders(at, agencyId);
  for (const r of due) await inAgency(r.agency_id, async () => {
    const to = r.assignee_id ?? r.backup_assignee_id;
    if (to) await notify(r.agency_id, to, { event: 'task.reminder', kind: 'task', title: 'Task reminder', body: (await mayHear(r.agency_id, to, r)) ? noticeWords(r) : null, link: link(r.id) });
  });

  const { escalateTasks } = await import('./overdue.js');
  let digests = 0;
  const agencies = await query<{ id: string; timezone: string }>(`select id, timezone from agency ${agencyId ? 'where id = $1' : ''}`, agencyId ? [agencyId] : []);
  for (const agency of agencies) await inAgency(agency.id, async () => {
    const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone: agency.timezone, hour: 'numeric', hourCycle: 'h23' }).format(at));
    const [own] = await query<{ settings: Record<string, unknown> | null }>(`select settings from agency where id = $1`, [agency.id]);
    await escalateTasks(agency.id, own?.settings ?? {}, agency.timezone);
    if (hour !== 8) return;
    const today = dayIn(at, agency.timezone);
    const rows = await taskCounts(agency.id, today);
    for (const row of rows) {
      if (!row.due_today && !row.overdue) continue;
      const fresh = await query(`insert into task_digest_sent (agency_id, user_id, day) values ($1, $2, $3) on conflict do nothing returning user_id`, [agency.id, row.user_id, today]);
      if (!fresh.length) continue;
      digests += 1;
      await notify(agency.id, row.user_id, { event: 'task.digest', kind: 'task', title: row.due_today ? `${count(row.due_today, 'task')} due ${usDay(today)}${row.overdue ? `, ${row.overdue} already late` : ''}` : `${count(row.overdue, 'task')} late on ${usDay(today)}`, body: 'Your morning summary', link: '/tasks' });
    }
  });
  return { reminders: due.length, digests };
}

/** Marks reminders that have come due as sent and returns them (each is sent once). */
async function dueReminders(at: Date, agencyId?: string) {
  return query<{ id: string; agency_id: string; subject: string; assignee_id: string | null; backup_assignee_id: string | null; [link: string]: string | null }>(
    `update o_task set reminded_at = $1 where deleted_at is null and status in ('open','in_progress','waiting') and remind_at is not null and remind_at <= $1 and reminded_at is null ${agencyId ? 'and agency_id = $2' : ''}
      returning id, agency_id, number, subject, assignee_id, backup_assignee_id, member_id, episode_id, referral_id, lead_id, contact_id, opportunity_id`, agencyId ? [at, agencyId] : [at]);
}

/** Open, overdue, due today and undated tasks per person: the supervisor's workload view and the morning summary. */
export async function taskCounts(agencyId: string, today: string, userIds?: string[]) {
  return query<{ user_id: string; open: number; overdue: number; due_today: number; no_date: number; urgent: number; done_7d: number }>(
    `select m.user_id,
            count(t.id) filter (where t.status in ('open','in_progress','waiting'))::int as open,
            count(t.id) filter (where ${lateTaskSql('t', '$2::date')})::int as overdue,
            count(t.id) filter (where t.status in ('open','in_progress','waiting') and t.due_date = $2::date)::int as due_today,
            count(t.id) filter (where t.status in ('open','in_progress','waiting') and t.due_date is null)::int as no_date,
            count(t.id) filter (where t.status in ('open','in_progress','waiting') and t.priority in ('urgent','high'))::int as urgent,
            count(t.id) filter (where t.status = 'done' and t.completed_at > ($2::date - interval '7 days'))::int as done_7d
       from membership m left join o_task t on t.agency_id = m.agency_id and t.assignee_id = m.user_id and t.deleted_at is null
      where m.agency_id = $1 and m.status = 'active' ${userIds ? 'and m.user_id = any($3::text[])' : ''}
      group by m.user_id`,
    userIds ? [agencyId, today, userIds] : [agencyId, today],
  );
}

/**
 * Workload by day, after Asana Workload: for each person and each day of the range, how many open tasks are due and
 * their estimated minutes, plus what is overdue and undated, against the person's daily capacity (agency setting, in
 * tasks per day; Asana lets each person set their own, which comes later).
 */
export async function workloadByDay(agencyId: string, from: string, to: string, today: string, userIds: string[] | undefined, by: { capacity: number; timezone: string }) {
  const rows = await query<{ user_id: string; day: string | null; tasks: number; minutes: number; estimated: number }>(
    `select t.assignee_id as user_id, to_char(t.due_date, 'YYYY-MM-DD') as day, count(*)::int as tasks, coalesce(sum(t.estimate_minutes), 0)::int as minutes, count(*) filter (where t.estimate_minutes > 0)::int as estimated
       from o_task t where t.agency_id = $1 and t.deleted_at is null and t.status in ('open','in_progress','waiting') and t.assignee_id is not null
        and (t.due_date between $2::date and $3::date or t.due_date < $4::date or t.due_date is null) ${userIds ? 'and t.assignee_id = any($5::text[])' : ''}
      group by 1, 2`, userIds ? [agencyId, from, to, today, userIds] : [agencyId, from, to, today]);
  const people = await query<{ user_id: string }>(`select user_id from membership where agency_id = $1 and status = 'active' ${userIds ? 'and user_id = any($2::text[])' : ''}`, userIds ? [agencyId, userIds] : [agencyId]);
  const { off, holidays, dayHours } = await daysOff(agencyId, by.timezone, from, to, people.map((p) => p.user_id));
  const dates: string[] = []; for (let d = from; d <= to; d = addDays(d, 1)) dates.push(d);
  return people.map((p) => {
    const mine = rows.filter((r) => r.user_id === p.user_id);
    const days: Record<string, { tasks: number; minutes: number; load: number; off: 'day' | 'part' | 'holiday' | null }> = {};
    for (const date of dates) {
      const r = mine.find((x) => x.day === date); const away = off.get(p.user_id)?.get(date);
      const status = holidays.has(date) ? 'holiday' as const : away?.full ? 'day' as const : away ? 'part' as const : null;
      if (!r && !status) continue;
      // A task with an estimate takes its share of the working day; one without counts as one of the agency's number per day.
      const work = r ? r.minutes / (dayHours * 60) + (r.tasks - r.estimated) / by.capacity : 0;
      const share = status === 'part' ? Math.max(0.1, 1 - away!.hours / dayHours) : 1;
      days[date] = { tasks: r?.tasks ?? 0, minutes: r?.minutes ?? 0, load: Math.round((work / share) * 100) / 100, off: status };
    }
    return {
      user_id: p.user_id, days,
      overdue: mine.filter((r) => r.day && r.day < today).reduce((n, r) => n + r.tasks, 0),
      undated: mine.filter((r) => !r.day).reduce((n, r) => n + r.tasks, 0),
    };
  });
}

/** Undo a delete: the person who deleted it, or anyone who may restore records, within 30 days. */
export async function restoreTask(ctx: Ctx, id: string): Promise<RecordRow> {
  const [row] = await query<{ updated_by: string | null; deleted_at: Date | null }>(`select updated_by, deleted_at from o_task where id = $1 and agency_id = $2`, [id, ctx.agency.id]);
  if (!row?.deleted_at) throw notFound('Deleted task');
  const mine = row.updated_by === ctx.user.id && ctx.can('task.delete');
  if (!mine && !ctx.can('data.restore')) throw forbidden('Only the person who deleted this task, or an administrator, can restore it.');
  if (now().getTime() - row.deleted_at.getTime() > 30 * 86_400_000) throw badRequest('Deleted tasks can be restored for 30 days.');
  await query(`update o_task set deleted_at = null, updated_at = $3, updated_by = $4 where id = $1 and agency_id = $2`, [id, ctx.agency.id, now(), ctx.user.id]);
  return getRecord(ctx, 'task', id);
}

/** Tasks I deleted in the last 30 days (all deleted tasks for people who may restore records). */
export async function deletedTasks(ctx: Ctx) {
  const params: unknown[] = [ctx.agency.id, new Date(now().getTime() - 30 * 86_400_000)];
  const mine = ctx.can('data.restore') ? '' : `and t.updated_by = $${params.push(ctx.user.id)}`;
  return query<{ id: string; subject: string; deleted_at: Date; deleted_by: string | null }>(
    `select t.id, t.subject, t.deleted_at, t.updated_by as deleted_by from o_task t where t.agency_id = $1 and t.deleted_at > $2 ${mine} and ${taskSeenSql(ctx, 't', (value) => `$${params.push(value)}`)} order by t.deleted_at desc limit 200`, params);
}

/** A comment on a task. "@[Name](user-id)" tokens mention people, who are told; the owner and followers hear about every comment. */
export async function addComment(ctx: Ctx, taskId: string, body: string, more: { rich?: string | null; files?: string[]; mentions?: string[]; parent_id?: string } = {}): Promise<{ id: string; not_told: string[] }> {
  const task = await getRecord(ctx, 'task', taskId);
  if (!ctx.can('task.view')) throw forbidden();
  const note = more.rich ? readNote(more.rich) : null;
  const text = (note?.text ?? body).trim() || (more.files?.length ? 'Attached files.' : '');
  if (!text) throw badRequest('Write a comment first.');
  if (text.length > 5000) throw badRequest('Keep a comment under 5,000 characters.');
  const members = new Set((await query<{ user_id: string }>(`select user_id from membership where agency_id = $1 and status = 'active'`, [ctx.agency.id])).map((m) => m.user_id));
  const groups = await groupMentions(ctx, 'task', taskId, text, more.mentions ?? []); const parent = more.parent_id ? await parentOf(ctx, more.parent_id, 'task', taskId) : null;
  const mentions = [...new Set([...groups.people, ...[...text.matchAll(/@\[[^\]]{1,120}\]\(([A-Za-z0-9_-]{6,64})\)/g)].map((m) => m[1]!), ...(more.mentions ?? [])])].filter((id) => members.has(id));
  const marks = await noteMarks(ctx, 'task', taskId, text, note?.html ?? null, { files: more.files });
  const at = now();
  const [row] = await query<{ id: string }>(
    `insert into activity (agency_id, object, record_id, type, subject, body, meta, pinned, occurred_at, user_id, created_at, updated_at, parent_id) values ($1,'task',$2,'comment',null,$3,$4,false,$5,$6,$5,$5,$7) returning id`,
    [ctx.agency.id, task.id, text, JSON.stringify({ ...marks, mentions, ...(groups.names.length ? { mention_groups: groups.names } : {}) }), at, ctx.user.id, parent],
  );
  const plain = text.replace(/@\[([^\]]+)\]\([^)]+\)/g, '@$1');
  // Someone mentioned who cannot open what the task is about is told nothing, and the writer hears who.
  const shut: string[] = [];
  for (const id of mentions) if (id !== ctx.user.id && (await closedLink(ctx.agency.id, id, task))) shut.push(id);
  for (const id of mentions) if (id !== ctx.user.id && !shut.includes(id)) await notify(ctx.agency.id, id, { event: 'task.mention', kind: 'mention', title: `${ctx.user.name} mentioned you on a task`, body: aboutSomeone(task) ? noticeWords(task) : `${String(task.subject ?? '')}: ${plain.slice(0, 140)}`, link: link(task.id as string) });
  const followers = new Set<string>([...(typeof task.assignee_id === 'string' ? [task.assignee_id] : []), ...people(task.watcher_ids)]);
  for (const id of followers) if (id !== ctx.user.id && !mentions.includes(id) && (await mayHear(ctx.agency.id, id, task))) await notify(ctx.agency.id, id, { event: 'task.comment', kind: 'task', title: `${ctx.user.name} commented on a task`, body: aboutSomeone(task) ? noticeWords(task) : `${String(task.subject ?? '')}: ${plain.slice(0, 140)}`, link: link(task.id as string) });
  const names = shut.length ? await query<{ name: string }>(`select name from "user" where id = any($1::text[]) order by name`, [shut]) : [];
  if (parent) await tellReplied(ctx, parent, 'Task', task, 'task', [...mentions, ...followers]);
  return { id: row!.id, not_told: [...new Set([...groups.shut, ...names.map((n) => n.name)])] };
}

export async function runTaskJobsForAll(): Promise<void> {
  try { await runTaskJobs(); } catch (error) { console.error('Task jobs failed', error); }
}
export { systemCtx };

export { REACTIONS };
/** A reaction on a task comment is a reaction on a note. */
export const reactToComment = (ctx: Ctx, commentId: string, emoji: (typeof REACTIONS)[number]) => react(ctx, commentId, emoji);

/** How many subtasks each of these tasks has, and how many are done, as the person may see them (TASK-030). */
export async function subtaskCounts(ctx: Ctx): Promise<Record<string, [number, number]>> {
  const rows = await query<{ parent_task_id: string; id: string; status: string }>(`select parent_task_id, id, status from o_task where agency_id = $1 and parent_task_id is not null and deleted_at is null and status <> 'cancelled' and parent_task_id in (select parent_task_id from o_task where agency_id = $1 and parent_task_id is not null and deleted_at is null and status in ('open','in_progress','waiting') union select id from o_task where agency_id = $1 and status in ('open','in_progress','waiting') and deleted_at is null)`, [ctx.agency.id]);
  const seen = await visibleIds(ctx, 'task', rows.map((r) => r.id));
  const out: Record<string, [number, number]> = {};
  for (const r of rows) {
    if (!seen.has(r.id)) continue;
    const n = (out[r.parent_task_id] ??= [0, 0]);
    n[1] += 1; if (r.status === 'done') n[0] += 1;
  }
  return out;
}

/** Puts the subtasks of one task in the order given. */
export async function orderSubtasks(ctx: Ctx, taskId: string, ids: string[]): Promise<void> {
  await getRecord(ctx, 'task', taskId);
  if (!ctx.can('task.edit')) throw forbidden();
  for (const [i, id] of ids.entries()) await query(`update o_task set position = $4 where id = $1 and agency_id = $2 and parent_task_id = $3`, [id, ctx.agency.id, taskId, i + 1]);
}
