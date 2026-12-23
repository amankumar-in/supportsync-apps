// Task actions beyond saving one record. Copying follows Asana's "Duplicate task": choose what comes along
// (TASK-019), and give each of several people their own copy that is completed on its own (TASK-011).
import { z } from 'zod';
import type { Ctx } from '../../lib/context.js';
import { assertCan } from '../../lib/context.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { createRecord, getRecord, listRecords } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { closedLink } from './access.js';

const KEPT = ['subject', 'type', 'priority', 'member_id', 'episode_id', 'referral_id', 'lead_id', 'organization_id', 'contact_id', 'opportunity_id', 'queue_id', 'labels', 'estimate_minutes'];
const DATES = ['due_date', 'due_time', 'start_date'];

function copyOf(task: RecordRow, include: { details: boolean; dates: boolean }): Record<string, unknown> {
  const keys = [...KEPT, ...(include.dates ? DATES : []), ...(include.details ? ['description'] : [])];
  const copy: Record<string, unknown> = Object.fromEntries(keys.filter((k) => task[k] !== null && task[k] !== undefined && task[k] !== '').map((k) => [k, task[k]]));
  if (include.details && Array.isArray(task.checklist)) copy.checklist = (task.checklist as Array<Record<string, unknown>>).map((c) => ({ ...c, done: false }));
  copy.status = 'open';
  return copy;
}

async function copyTask(ctx: Ctx, input: { task_id: string; assignee_ids: string[]; details: boolean; dates: boolean; subtasks: boolean }) {
  assertCan(ctx, 'task.view');
  const task = await getRecord(ctx, 'task', input.task_id);
  const people = input.assignee_ids.length ? [...new Set(input.assignee_ids)] : [typeof task.assignee_id === 'string' ? task.assignee_id : ctx.user.id];
  // Everyone is checked before the first copy, so that a refusal leaves nothing half done.
  for (const id of people) {
    const closed = await closedLink(ctx.agency.id, id, task);
    if (closed) throw fieldError('assignee_ids', `${id === ctx.user.id ? 'You' : 'One of these people'} cannot open this ${closed.noun}, so no copy was made.`);
  }
  const subtasks = input.subtasks ? (await listRecords(ctx, 'task', { filters: [{ field: 'parent_task_id', op: 'eq', value: task.id }], sort: [{ field: 'created_at', dir: 'asc' }], pageSize: 100 })).records.filter((s) => s.status !== 'cancelled') : [];
  const ids: string[] = [];
  for (const assignee of people) {
    const made = await createRecord(ctx, 'task', { ...copyOf(task, input), assignee_id: assignee, ...(typeof task.parent_task_id === 'string' ? { parent_task_id: task.parent_task_id } : {}) });
    ids.push(made.id);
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
  }),
  run: copyTask,
});
