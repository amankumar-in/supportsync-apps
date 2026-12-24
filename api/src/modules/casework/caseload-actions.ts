// What can be done with several cases at once from the caseload: a task for each, and counts to take away (MEMB-170, MEMB-171).
import { count } from '../../lib/words.js';
import { z } from 'zod';
import { badRequest } from '../../lib/errors.js';
import { audit } from '../../platform/audit.js';
import { defineAction } from '../../platform/actions.js';
import { agencyPicklists, getRecord, listRecords } from '../../platform/engine.js';
import { createTask } from '../clinical/common.js';

defineAction({
  name: 'add_case_tasks', title: 'Add a task to several cases', effect: 'change', permission: ['task.create'],
  description: 'Adds the same task to each chosen case, given to that case’s care manager.',
  input: z.object({
    episode_ids: z.array(z.uuid()).min(1, 'Choose a case.').max(200).describe('The cases.'),
    subject: z.string().trim().min(1, 'Enter what to do.').max(200).describe('What to do.'),
    due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Due date is required.').describe('By when.'),
  }),
  run: async (ctx, i) => {
    // Every case is opened as this person first, so one they may not see stops the whole step.
    const cases = [];
    for (const id of i.episode_ids) cases.push(await getRecord(ctx, 'episode', id));
    const batch = Date.now().toString(36);
    for (const e of cases) await createTask(ctx, { subject: i.subject, assignee_id: (e.care_manager_id as string | null) ?? ctx.user.id, due_date: i.due_date, member_id: String(e.member_id), episode_id: e.id, source: 'manual', source_key: `caseload:${batch}:${e.id}` });
    return { tasks: cases.length };
  },
});

defineAction({
  name: 'count_caseload', title: 'Count the open cases', effect: 'read', permission: ['episode.view', 'data.export'],
  description: 'How many open cases there are by program, stage and care manager. Names no member.',
  input: z.object({}),
  run: async (ctx) => {
    const found = await listRecords(ctx, 'episode', { filters: [{ field: 'stage', op: 'ne', value: 'closed' }], page: 1, pageSize: 10000 });
    if (found.total > found.records.length) throw badRequest('There are too many cases to count here. Use Reports.');
    const stages = (await agencyPicklists(ctx.agency.id)).find((p) => p.key === 'episode_stage')?.options ?? [];
    const rows = new Map<string, { program: string; stage: string; care_manager: string; cases: number }>();
    for (const e of found.records) {
      const labels = (e._labels ?? {}) as Record<string, string>;
      const row = { program: labels.program_id ?? '', stage: stages.find((s) => s.value === e.stage)?.label ?? String(e.stage ?? ''), care_manager: labels.care_manager_id ?? 'No care manager', cases: 0 };
      const key = `${row.program}|${row.stage}|${row.care_manager}`;
      rows.set(key, { ...row, cases: (rows.get(key)?.cases ?? 0) + 1 });
    }
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'export', rows: 0, object: 'episode', summary: `Exported counts of ${count(found.records.length, 'case')}`, ip: ctx.ip, userAgent: ctx.userAgent });
    return { rows: [...rows.values()].sort((a, b) => a.program.localeCompare(b.program) || a.care_manager.localeCompare(b.care_manager)) };
  },
});
