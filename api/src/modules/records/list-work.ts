// Work on the records chosen in a list. Changing, deleting, exporting, groups, campaigns and broadcasts have their own places; tasks for each of them are made here.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { badRequest } from '../../lib/errors.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { listRecords, objectFor } from '../../platform/engine.js';
import { getObject } from '../../platform/registry.js';
import { createTask } from '../clinical/common.js';

/** The field of a task that names a record of this type, such as contact_id; null when tasks are not about such records. */
export const taskLink = (object: string): string | null => getObject('task')!.fields.find((f) => f.ref === object && f.key === `${object}_id`)?.key ?? null;

defineAction({
  name: 'create_record_tasks', title: 'Create a task for each chosen record', effect: 'change', permission: ['task.create'],
  description: 'Makes one task for each of the chosen records, for the person whose record it is or for one person. Running it again with the same subject does not make a second open task.',
  input: z.object({
    object: z.string().describe('The record type, such as contact or lead.'), ids: z.array(z.uuid()).min(1).max(500).describe('The chosen records.'), subject: z.string().trim().min(1, 'Subject is required.').max(200).describe('Starts with a verb.'),
    due_date: z.iso.date().nullable().optional().describe('Due date.'), assign_to: z.string().min(1, 'Assignee is required.').describe('owner for the person whose record it is, or one person’s user id.'), description: z.string().trim().max(2000).optional().describe('More for the person doing it.'),
  }),
  run: async (ctx, i) => {
    const object = await objectFor(ctx, i.object); const link = taskLink(object.key); if (!link) throw badRequest(`Tasks cannot be about ${object.plural.toLowerCase()}.`);
    const staff = new Set((await query<{ user_id: string }>(`select user_id from membership where agency_id = $1 and status = 'active'`, [ctx.agency.id])).map((r) => r.user_id));
    if (i.assign_to !== 'owner' && !staff.has(i.assign_to)) throw fieldError('assign_to', 'Choose a person in this agency.');
    // Read as this person: a record they may not open gets no task.
    const { records } = await listRecords(ctx, object.key, { filters: [{ field: 'id', op: 'in', value: i.ids }], pageSize: i.ids.length }); let fallback = 0;
    for (const r of records) {
      const theirs = String((object.key === 'member' ? r.care_manager_id : null) ?? r.owner_id ?? ''); const who = i.assign_to !== 'owner' ? i.assign_to : staff.has(theirs) ? theirs : null; if (!who) fallback += 1;
      await createTask(ctx, { subject: i.subject, due_date: i.due_date ?? null, assignee_id: who ?? ctx.user.id, member_id: object.key === 'member' ? r.id : object.fieldMap.get('member_id')?.ref === 'member' ? (r.member_id as string | null) : null, description: i.description ?? null, source: object.plural, source_key: `list:${object.key}:${r.id}:${i.subject.toLowerCase()}`.slice(0, 200), links: { [link]: r.id } });
    }
    return { tasks: records.length, assigned_to_you: fallback, left_out: new Set(i.ids).size - records.length };
  },
});
