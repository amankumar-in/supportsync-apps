// What a learner and a training manager do with one assigned course beside recording its completion: start or resume it, and record an accommodation.
// Precedent: Relias, where a course keeps its place and an administrator notes how a learner takes it.
import { z } from 'zod';
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { conflict, forbidden, notFound } from '../../lib/errors.js';
import { defineAction } from '../../platform/actions.js';
import { updateRecord } from '../../platform/engine.js';
import { INTERNAL } from './objects-people.js';
import { supervisorReads } from './settings.js';

const one = { assignment_id: z.uuid().describe('The assigned course, from the training list.') };
const save = (ctx: Ctx, id: string, values: Record<string, unknown>) => updateRecord(ctx, 'training_assignment', id, { ...values, [INTERNAL]: true }, { system: true });
async function assignmentOf(ctx: Ctx, id: string) {
  const [row] = await query<{ id: string; user_id: string; status: string; supervisor_id: string | null; link: string | null }>(
    `select a.id, a.user_id, a.status, p.supervisor_id, c.link from o_training_assignment a join o_training_course c on c.id = a.course_id and c.agency_id = a.agency_id left join o_staff_profile p on p.agency_id = a.agency_id and p.user_id = a.user_id and p.deleted_at is null where a.agency_id = $1 and a.id = $2 and a.deleted_at is null`, [ctx.agency.id, id]);
  if (!row) throw notFound('Assigned course'); return row;
}

defineAction({
  name: 'start_training', title: 'Start or resume a course', effect: 'change', permission: [], description: 'Marks your own assigned course as in progress and returns its link.', input: z.object(one),
  run: async (ctx, i) => {
    const row = await assignmentOf(ctx, i.assignment_id); if (row.user_id !== ctx.user.id) throw forbidden('Only the staff member can start their own course.');
    if (!['assigned', 'in_progress'].includes(row.status)) throw conflict('This course is no longer assigned.');
    if (row.status === 'assigned') await save(ctx, row.id, { status: 'in_progress' }); return { ok: true, link: row.link };
  },
});
defineAction({
  name: 'record_training_accommodation', title: 'Record a training accommodation', effect: 'change', permission: [], description: 'Records how a staff member takes a course that they cannot take as it is, for example with an interpreter. Empty text removes it.',
  input: z.object({ ...one, accommodation: z.string().trim().max(300).describe('What was arranged.') }),
  run: async (ctx, i) => {
    const row = await assignmentOf(ctx, i.assignment_id);
    if (!(ctx.can('workforce.manage') || ctx.can('workforce.hr') || (ctx.can('training.manage') && row.supervisor_id === ctx.user.id && supervisorReads(ctx.agency, 'training')))) throw forbidden('Only staff managers, HR and the supervisor can record an accommodation.');
    await save(ctx, row.id, { accommodation: i.accommodation || null }); return { ok: true };
  },
});
