// Task actions beyond saving one record. Copying follows Asana's "Duplicate task": choose what comes along
// (TASK-019), and give each of several people their own copy that is completed on its own (TASK-011).
import { audit } from '../../platform/audit.js';
import { z } from 'zod';
import type { Ctx } from '../../lib/context.js';
import { assertCan } from '../../lib/context.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { createRecord, getRecord, listRecords, visibleIds } from '../../platform/engine.js';
import { query } from '../../db/client.js';
import { ifMissing } from '../../lib/errors.js';
import { getDocument, linkDocument } from '../documents/files.js';
import type { RecordRow } from '../../platform/types.js';
import { closedLink } from './access.js';
import './limit-keeping.js';
import './name-keeping.js';
import './overdue.js';

const KEPT = ['subject', 'short', 'about', 'type', 'priority', 'member_id', 'episode_id', 'referral_id', 'lead_id', 'organization_id', 'contact_id', 'opportunity_id', 'queue_id', 'labels', 'estimate_minutes'];
const DATES = ['due_date', 'due_time', 'start_date'];

function copyOf(task: RecordRow, include: { details: boolean; dates: boolean }): Record<string, unknown> {
  const keys = [...KEPT, ...(include.dates ? DATES : []), ...(include.details ? ['description'] : [])];
  const copy: Record<string, unknown> = Object.fromEntries(keys.filter((k) => task[k] !== null && task[k] !== undefined && task[k] !== '').map((k) => [k, task[k]]));
  if (include.details && Array.isArray(task.checklist)) copy.checklist = (task.checklist as Array<Record<string, unknown>>).map((c) => ({ ...c, done: false }));
  copy.status = 'open';
  return copy;
}

async function copyTask(ctx: Ctx, input: { task_id: string; assignee_ids: string[]; details: boolean; dates: boolean; subtasks: boolean; files: boolean }) {
  assertCan(ctx, 'task.view');
  const task = await getRecord(ctx, 'task', input.task_id);
  const people = input.assignee_ids.length ? [...new Set(input.assignee_ids)] : [typeof task.assignee_id === 'string' ? task.assignee_id : ctx.user.id];
  // Everyone is checked before the first copy, so that a refusal leaves nothing half done.
  for (const id of people) {
    const closed = await closedLink(ctx.agency.id, id, task);
    if (closed) throw fieldError('assignee_ids', `${id === ctx.user.id ? 'You' : 'One of these people'} cannot open this ${closed.noun}, so no copy was made.`);
  }
  const subtasks = input.subtasks ? (await listRecords(ctx, 'task', { filters: [{ field: 'parent_task_id', op: 'eq', value: task.id }], sort: [{ field: 'created_at', dir: 'asc' }], pageSize: 100 })).records.filter((s) => s.status !== 'cancelled') : [];
  // The same files, attached to the copy too (not a second copy of each file). Ones this person cannot open are left out.
  const files: string[] = [];
  if (input.files) {
    const linked = await query<{ document_id: string }>(`select document_id from doc_link where agency_id = $1 and object = 'task' and record_id = $2`, [ctx.agency.id, task.id]);
    for (const { document_id } of linked) if (await getDocument(ctx, document_id).catch(ifMissing)) files.push(document_id);
    if (files.length && !ctx.can('document.edit')) throw fieldError('files', 'Your role can’t attach files. Clear the Files checkbox.');
  }
  const ids: string[] = [];
  for (const assignee of people) {
    const made = await createRecord(ctx, 'task', { ...copyOf(task, input), assignee_id: assignee, ...(typeof task.parent_task_id === 'string' ? { parent_task_id: task.parent_task_id } : {}) });
    ids.push(made.id);
    for (const file of files) await linkDocument(ctx, file, 'task', made.id);
    for (const sub of subtasks) await createRecord(ctx, 'task', { ...copyOf(sub, input), assignee_id: assignee, parent_task_id: made.id });
  }
  return { ids };
}

defineAction({
  name: 'copy_task', title: 'Copy a task', effect: 'change', permission: ['task.create'],
  description: 'Makes a copy of a task, or one copy for each of several people, each completed on its own.',
  input: z.object({
    task_id: z.uuid().describe('The task to copy.'),
    assignee_ids: z.array(z.string().max(80)).max(50).default([]).describe('Who gets a copy, one each. Empty keeps the same person.'),
    details: z.boolean().default(true).describe('Copy the description and the checklist, unticked.'),
    dates: z.boolean().default(true).describe('Copy the due date, due time and start date.'),
    subtasks: z.boolean().default(false).describe('Copy the subtasks too.'),
    files: z.boolean().default(false).describe('Attach the same files to each copy.'),
  }),
  run: copyTask,
});

/** Which open tasks wait on a task that is not done yet, among the ones this person can open (TASK-031). */
async function waitingTasks(ctx: Ctx): Promise<{ ids: string[] }> {
  assertCan(ctx, 'task.view');
  const rows = await query<{ id: string }>(
    `select t.id from o_task t join o_task b on b.id = t.blocked_by_id and b.agency_id = t.agency_id
      where t.agency_id = $1 and t.deleted_at is null and b.deleted_at is null and t.status not in ('done', 'cancelled') and b.status not in ('done', 'cancelled') limit 5000`, [ctx.agency.id]);
  return { ids: [...await visibleIds(ctx, 'task', rows.map((r) => r.id))] };
}

defineAction({
  name: 'list_waiting_tasks', title: 'See which tasks are waiting', effect: 'read', permission: ['task.view'],
  description: 'The open tasks that wait on another task which is not finished.',
  input: z.object({}),
  run: waitingTasks,
});

/** The note a next step came from, when this person can open it. */
async function stepNote(ctx: Ctx, input: { task_id: string }): Promise<{ note_id: string | null }> {
  const task = await getRecord(ctx, 'task', input.task_id);
  const step = String(task.source_key ?? '').startsWith('note_step:') ? String(task.source_key).slice('note_step:'.length) : null;
  if (!step) return { note_id: null };
  const [note] = await query<{ id: string }>(`select id::text as id from o_note where agency_id = $1 and deleted_at is null and next_steps @> jsonb_build_array(jsonb_build_object('id', $2::text)) limit 1`, [ctx.agency.id, step]);
  return { note_id: note && await getRecord(ctx, 'note', note.id).catch(ifMissing) ? note.id : null };
}

defineAction({
  name: 'get_step_note', title: 'Find the note a task came from', effect: 'read', permission: ['task.view'],
  description: 'The note whose next step made this task.',
  input: z.object({ task_id: z.uuid().describe('The task.') }),
  run: stepNote,
});

defineAction({
  name: 'record_task_print', title: 'Record a task print', effect: 'change', permission: ['task.view'],
  description: 'Writes a print of a task or of a task list to the audit log. The screens call it when the person prints; it does not print anything.',
  input: z.object({ task_id: z.uuid().optional().describe('The task, when one was printed. Left out for a list.') }),
  run: async (ctx, i) => {
    const task = i.task_id ? await getRecord(ctx, 'task', i.task_id) : null;
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'print', object: 'task', recordId: i.task_id ?? null, recordLabel: task ? String(task.number ?? '') : null, summary: task ? `Printed task ${String(task.number ?? '')}` : 'Printed a task list', ip: ctx.ip, userAgent: ctx.userAgent });
    return { recorded: true };
  },
});
