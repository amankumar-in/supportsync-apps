// The picture on a task's board card (TASK-042). A card shows one only when a person chose one of the task's own pictures: files on tasks
// are often identity or medical papers, so none appears by itself. Precedent: "Set cover" on an Asana or Trello card.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { assertCan, type Ctx } from '../../lib/context.js';
import { ifMissing } from '../../lib/errors.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { registerDdl } from '../../platform/ddl.js';
import { getRecord } from '../../platform/engine.js';
import { getDocument } from '../documents/files.js';

registerDdl(`create table if not exists task_cover (agency_id uuid not null references agency(id) on delete cascade, task_id uuid primary key, document_id uuid not null, chosen_by text not null, chosen_at timestamptz not null)`);

/** The task's own pictures that this person may open. */
async function picturesOf(ctx: Ctx, taskId: string): Promise<Array<{ id: string; name: string }>> {
  const linked = await query<{ id: string; name: string }>(`select d.id, d.name from o_document d join doc_link l on l.document_id = d.id and l.object = 'task' and l.record_id = $2 where d.agency_id = $1 and d.deleted_at is null and d.mime like 'image/%' order by d.created_at`, [ctx.agency.id, taskId]);
  const out: Array<{ id: string; name: string }> = [];
  for (const d of linked) if (await getDocument(ctx, d.id).catch(ifMissing(null))) out.push(d);
  return out;
}

/** The chosen card picture of each of these tasks, where this person may open it. */
export async function coversOf(ctx: Ctx, taskIds: string[]): Promise<Map<string, string>> {
  const rows = await query<{ task_id: string; document_id: string }>(`select c.task_id, c.document_id from task_cover c join o_document d on d.id = c.document_id and d.agency_id = c.agency_id and d.deleted_at is null where c.agency_id = $1 and c.task_id = any($2::uuid[])`, [ctx.agency.id, taskIds]);
  const out = new Map<string, string>();
  for (const r of rows) if (await getDocument(ctx, r.document_id).catch(ifMissing(null))) out.set(r.task_id, r.document_id);
  return out;
}

defineAction({
  name: 'list_task_pictures', title: 'List a task’s pictures', effect: 'read', permission: ['task.view'], description: 'The pictures attached to a task, and which one shows on its board card.',
  input: z.object({ task_id: z.uuid().describe('The task.') }),
  run: async (ctx, i) => {
    await getRecord(ctx, 'task', i.task_id);
    const [chosen] = await query<{ document_id: string }>(`select document_id from task_cover where agency_id = $1 and task_id = $2`, [ctx.agency.id, i.task_id]);
    return { pictures: await picturesOf(ctx, i.task_id), chosen: chosen?.document_id ?? null };
  },
});

defineAction({
  name: 'set_task_cover', title: 'Choose a task’s card picture', effect: 'change', permission: ['task.edit'], description: 'Shows one of the task’s own pictures on its board card, or none.',
  input: z.object({ task_id: z.uuid().describe('The task.'), document_id: z.uuid().nullable().describe('One of the task’s pictures; null takes the picture off the card.') }),
  run: async (ctx, i) => {
    assertCan(ctx, 'task.edit'); await getRecord(ctx, 'task', i.task_id);
    if (!i.document_id) await query(`delete from task_cover where agency_id = $1 and task_id = $2`, [ctx.agency.id, i.task_id]);
    else {
      if (!(await picturesOf(ctx, i.task_id)).some((d) => d.id === i.document_id)) throw fieldError('document_id', 'Choose one of this task’s pictures.');
      await query(`insert into task_cover (agency_id, task_id, document_id, chosen_by, chosen_at) values ($1,$2,$3,$4,$5) on conflict (task_id) do update set document_id = $3, chosen_by = $4, chosen_at = $5`, [ctx.agency.id, i.task_id, i.document_id, ctx.user.id, now()]);
    }
    return { chosen: i.document_id };
  },
});
