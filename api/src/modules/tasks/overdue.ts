// What a person does with work that is late or cannot be done today (TASK-182 to 191). A due date is never moved by any of
// this: snoozing hides a task from My Work, an extension records a later working date beside the due date, and escalation
// tells the backup and then the supervisor after the days the agency set. Deadlines of workflow steps escalate with their step.
import { z } from 'zod';
import type { Ctx } from '../../lib/context.js';
import { assertCan } from '../../lib/context.js';
import { forbidden } from '../../lib/errors.js';
import { query } from '../../db/client.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { getRecord, onRecordEvent, updateRecord } from '../../platform/engine.js';
import { agencyToday, addDays, dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import { audit } from '../../platform/audit.js';
import { notify, registerNotificationEvent } from '../messaging/notify.js';
import { supervisorsOn } from '../workforce/supervision.js';
import { mayHear, noticeWords } from './access.js';
import { addComment } from './service.js';
import { ESCALATE, supervises, todoSettingsOf } from './my.js';
import type { RecordRow } from '../../platform/types.js';

registerNotificationEvent({ key: 'task.escalated', group: 'Tasks', label: 'A task of someone I cover or supervise is overdue' });

const OPEN = ['open', 'in_progress', 'waiting'];
const day = (v: unknown) => (v ? String(v instanceof Date ? v.toISOString() : v).slice(0, 10) : null);

async function openTask(ctx: Ctx, id: string): Promise<RecordRow> {
  assertCan(ctx, 'task.edit');
  const task = await getRecord(ctx, 'task', id);
  if (!OPEN.includes(String(task.status))) throw fieldError('task_id', 'This task is already closed.');
  return task;
}

/** The person who covers this task: the one named on it, else the backup care manager of its case. */
export async function backupOf(agencyId: string, task: Record<string, unknown>): Promise<string | null> {
  if (task.backup_assignee_id) return String(task.backup_assignee_id);
  if (!task.episode_id) return null;
  const [episode] = await query<{ id: string | null }>(`select backup_care_manager_id as id from o_episode where id = $1 and agency_id = $2`, [task.episode_id, agencyId]);
  return episode?.id ?? null;
}

/** Only a supervisor of the person doing the task, or someone who runs the agency's staff, extends it. */
export async function mayExtend(ctx: Ctx, task: Record<string, unknown>): Promise<boolean> {
  if (ctx.can('task.extend')) return true;
  return Boolean(task.assignee_id) && (await supervisorsOn(ctx.agency.id, String(task.assignee_id), agencyToday(ctx))).some((a) => a.supervisor_id === ctx.user.id);
}

defineAction({
  name: 'snooze_task', title: 'Snooze a task', effect: 'change', permission: ['task.edit'],
  description: 'Hides a task from My Work until a later day, with a reason. The due date and any deadline stay as they are.',
  input: z.object({
    task_id: z.uuid().describe('The task.'),
    until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe('The day it shows again.'),
    reason: z.string().trim().min(3).max(500).describe('Why it waits.'),
  }),
  run: async (ctx, i) => {
    await openTask(ctx, i.task_id);
    if (i.until <= agencyToday(ctx)) throw fieldError('until', 'Choose a day after today.');
    await updateRecord(ctx, 'task', i.task_id, { snoozed_until: i.until }, { system: true, reason: i.reason });
    await addComment(ctx, i.task_id, `Snoozed until ${i.until.slice(5, 7)}/${i.until.slice(8)}/${i.until.slice(0, 4)}: ${i.reason}`);
    return { snoozed_until: i.until };
  },
});

defineAction({
  name: 'extend_task', title: 'Extend a task', effect: 'change', permission: ['task.edit'],
  description: 'A supervisor gives a task a later working date, with a reason. The due date stays and both are shown.',
  input: z.object({
    task_id: z.uuid().describe('The task.'),
    working_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe('The new working date.'),
    reason: z.string().trim().min(3, 'Reason is required.').max(500).describe('Why it is extended.'),
  }),
  run: async (ctx, i) => {
    const task = await openTask(ctx, i.task_id);
    if (!(await mayExtend(ctx, task))) throw forbidden('Only a supervisor can extend a task.');
    if (i.working_date <= agencyToday(ctx)) throw fieldError('working_date', 'Choose a day after today.');
    const old = day(task.working_date) ?? day(task.due_date);
    await updateRecord(ctx, 'task', i.task_id, { working_date: i.working_date, extension_reason: i.reason, escalated_backup_at: null, escalated_supervisor_at: null }, { system: true, reason: i.reason });
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'activity', object: 'task', recordId: i.task_id, recordLabel: String(task.number ?? ''), summary: `Extended from ${old ?? 'no date'} to ${i.working_date}: ${i.reason}` });
    return { working_date: i.working_date };
  },
});

defineAction({
  name: 'hand_to_backup', title: 'Hand a task to the backup', effect: 'change', permission: ['task.edit'],
  description: 'Gives a task to the backup named on it, or to the backup care manager of its case.',
  input: z.object({ task_id: z.uuid().describe('The task.') }),
  run: async (ctx, i) => {
    const task = await openTask(ctx, i.task_id);
    const backup = await backupOf(ctx.agency.id, task);
    if (!backup) throw fieldError('task_id', 'This task has no backup. Name a backup assignee on the task or on the case.');
    if (backup === task.assignee_id) throw fieldError('task_id', 'The backup already has this task.');
    // The person who had it stays on as the backup, so it can be handed back.
    await updateRecord(ctx, 'task', i.task_id, { assignee_id: backup, backup_assignee_id: task.assignee_id ?? null, snoozed_until: null });
    return { assignee_id: backup };
  },
});

type Late = Record<string, unknown> & { id: string; type: string | null; assignee_id: string; counted_from: string; escalated_backup_at: Date | null; escalated_supervisor_at: Date | null };

/** The supervisor who may hear of the task. When none of them is approved for its restricted case, the privacy officer hears, so that it is not lost. */
async function supervisorHeard(agencyId: string, task: Late, today: string): Promise<string | null> {
  const over = await supervisorsOn(agencyId, task.assignee_id, today); for (const s of over) if (await mayHear(agencyId, s.supervisor_id, task)) return s.supervisor_id;
  const officer = over.length ? await (await import('../compliance/settings.js')).officerFor(agencyId) : null; return officer && (await mayHear(agencyId, officer, task)) ? officer : null;
}

/** Late tasks that no workflow step watches: the backup hears first, then the supervisor. Safe to run twice. */
export async function escalateTasks(agencyId: string, settings: Record<string, unknown>, timezone: string): Promise<number> {
  const rules = todoSettingsOf(settings).escalation;
  if (!Object.keys(rules).length) return 0;
  const today = dayIn(timezone, now());
  // Days nobody chose do not reach back: old tasks would otherwise all be reported on one day.
  const since = rules === ESCALATE ? addDays(today, -14) : '1900-01-01';
  const rows = await query<Late>(
    `select t.id, t.number, t.subject, t.type, t.assignee_id, t.backup_assignee_id, t.member_id, t.episode_id, t.referral_id, t.lead_id, t.contact_id, t.opportunity_id,
            to_char(coalesce(t.working_date, t.due_date), 'YYYY-MM-DD') as counted_from, t.escalated_backup_at, t.escalated_supervisor_at
       from o_task t where t.agency_id = $1 and t.deleted_at is null and t.status in ('open','in_progress','waiting') and t.assignee_id is not null
        and coalesce(t.working_date, t.due_date) < $2::date and coalesce(t.working_date, t.due_date) >= $3::date and (t.escalated_backup_at is null or t.escalated_supervisor_at is null)
        and not exists (select 1 from wf_step s where s.task_id = t.id and s.agency_id = t.agency_id)`, [agencyId, today, since]);
  let told = 0;
  for (const task of rows) {
    const rule = { ...rules['*'], ...rules[task.type ?? ''] };
    for (const [who, days, column] of [['backup', rule.backup, 'escalated_backup_at'], ['supervisor', rule.supervisor, 'escalated_supervisor_at']] as const) {
      if (days === undefined || task[column] || today < addDays(task.counted_from, Math.max(days, 1))) continue;
      const to = who === 'backup' ? await backupOf(agencyId, task) : await supervisorHeard(agencyId, task, today);
      // Marking first makes a second run in the same minute a no-op.
      const marked = await query(`update o_task set ${column} = $2 where id = $1 and ${column} is null returning id`, [task.id, now()]);
      if (!marked.length) continue;
      const heard = to && to !== task.assignee_id && (await mayHear(agencyId, to, task))
        && (await notify(agencyId, to, { event: 'task.escalated', kind: 'task', title: 'A task is overdue', body: noticeWords(task), link: `/tasks?task=${task.id}` }));
      const [person] = heard ? await query<{ name: string }>(`select name from "user" where id = $1`, [to]) : [];
      await audit({ agencyId, userId: null, userName: 'System', action: 'activity', object: 'task', recordId: task.id, recordLabel: String(task.number ?? ''), summary: person ? `Escalated: told ${person.name}, the ${who}` : `Escalated: there is no ${who} who can be told` });
      told += 1;
    }
  }
  return told;
}

/** When someone's supervisor changes, what waits for the old supervisor about that person moves to the new one (TASK-194). */
onRecordEvent(async (event) => {
  if (event.object !== 'staff_profile' || !('supervisor_id' in (event.changes ?? {}))) return;
  const person = String(event.record.user_id ?? '');
  const next = typeof event.record.supervisor_id === 'string' ? event.record.supervisor_id : null;
  const before = typeof event.previous?.supervisor_id === 'string' ? event.previous.supervisor_id : null;
  if (!person || !next || next === before) return;
  const agencyId = event.ctx.agency.id;
  const late = await query<{ id: string; number: string }>(`select id, number from o_task where agency_id = $1 and assignee_id = $2 and escalated_supervisor_at is not null and deleted_at is null and status not in ('done','cancelled')`, [agencyId, person]);
  for (const task of late) await notify(agencyId, next, { event: 'task.escalated', kind: 'task', title: 'An overdue task is now yours to follow', body: `${task.number}. You are now this person’s supervisor.`, link: `/tasks?task=${task.id}` });
  // Somebody who covers an absence takes over nothing here: cover is read from the calendar and ends with the absence.
  if (before) await (await import('../workflow/approvals.js')).supervisorChanged(agencyId, person, before, next);
});
