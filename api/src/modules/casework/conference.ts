// A case conference: who met, what was decided, and each thing to do as a task with an owner and a date (MEMB-219).
// Precedent: the case conference note of a care management platform, with its action items.
import { z } from 'zod';
import { badRequest } from '../../lib/errors.js';
import { defineAction } from '../../platform/actions.js';
import { createRecord, getRecord } from '../../platform/engine.js';
import { createTask } from '../clinical/common.js';

defineAction({
  name: 'record_case_conference', title: 'Record a case conference', effect: 'change', permission: ['note.create', 'task.create'],
  description: 'Keeps a note of who met and what was decided, and gives each action item to its owner as a task with a due date.',
  input: z.object({
    episode_id: z.uuid('Episode is required.').describe('The case.'),
    held_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date is required.').describe('The day of the conference.'),
    attendees: z.string().trim().min(1, 'Enter who attended.').max(2000).describe('Who attended.'),
    decisions: z.string().trim().min(1, 'Enter the decisions.').max(4000).describe('What was decided.'),
    actions: z.array(z.object({
      what: z.string().trim().min(1, 'Enter what to do.').max(200).describe('What to do.'),
      owner_id: z.string().min(1, 'Choose who does it.').describe('Who does it.'),
      due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Due date is required.').describe('By when.'),
    })).max(20).describe('The action items.'),
  }),
  run: async (ctx, i) => {
    const episode = await getRecord(ctx, 'episode', i.episode_id);
    if (episode.stage === 'closed') throw badRequest('This case is closed.');
    const list = i.actions.map((a) => `- ${a.what} (due ${a.due_date.slice(5, 7)}/${a.due_date.slice(8)}/${a.due_date.slice(0, 4)})`).join('\n');
    const note = await createRecord(ctx, 'note', {
      member_id: episode.member_id, episode_id: episode.id, program_id: episode.program_id ?? null, type: 'case_conference', service_date: i.held_on, billable: false, not_billable_reason: null,
      narrative: `Attended: ${i.attendees}\n\nDecided: ${i.decisions}${list ? `\n\nTo do:\n${list}` : ''}`,
    });
    for (const [n, a] of i.actions.entries()) {
      await createTask(ctx, { subject: a.what, assignee_id: a.owner_id, due_date: a.due_date, member_id: String(episode.member_id), episode_id: episode.id, source: 'manual', source_key: `conference:${note.id}:${n}`, words: true });
    }
    return { note_id: note.id, tasks: i.actions.length };
  },
});
