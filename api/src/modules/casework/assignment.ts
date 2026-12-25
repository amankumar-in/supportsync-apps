/**
 * Who leads and who backs up a case: the choice shows each candidate's open cases, languages and whether they work in the program, and a change
 * carries the case's open tasks with a handoff note (MEMB-156 to 165). A whole caseload moves with workforce/handover.ts.
 */
import { z } from 'zod';
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { agencyToday } from '../../lib/agency-date.js';
import { badRequest, fieldError, forbidden, needs } from '../../lib/errors.js';
import { defineAction } from '../../platform/actions.js';
import { getRecord, updateRecord } from '../../platform/engine.js';
import { createTask } from '../clinical/common.js';
import { isActive, loadStaff } from '../workforce/service.js';
import { caseCounts, NO_CASES } from '../workforce/caseloads.js';
import { assertMayHandOver } from '../workforce/handover.js';
import { clearanceFor, notClearedWords } from '../workforce/clearance.js';

async function candidates(ctx: Ctx, programId: string | null) {
  const [staff, loads, program] = await Promise.all([loadStaff(ctx.agency.id), caseCounts(ctx.agency.id),
    programId ? query<{ staff_ids: unknown }>('select staff_ids from o_program where agency_id = $1 and id = $2', [ctx.agency.id, programId]) : Promise.resolve([])]);
  const named = Array.isArray(program[0]?.staff_ids) ? (program[0]!.staff_ids as string[]) : [];
  // A program that names nobody, in an agency that gives nobody programs, is open to all staff.
  const limited = named.length > 0 || staff.some((s) => programId && s.program_ids.includes(programId));
  // Only somebody whose role works on cases can lead or back up one.
  const works = new Set((await query<{ id: string }>(`select m.user_id as id from membership m join role r on r.id = m.role_id where m.agency_id = $1 and 'episode.edit' = any(held_permissions(m.agency_id, m.user_id))`, [ctx.agency.id])).map((r) => r.id));
  const clearance = await clearanceFor(ctx.agency.id, staff.map((s) => s.user_id));
  return staff.filter((s) => isActive(s) && works.has(s.user_id)).map((s) => ({
    not_cleared: notClearedWords(clearance.get(s.user_id), ctx.can('workforce.hr')),
    user_id: s.user_id, name: s.name, title: s.job_title ?? null, languages: s.languages ?? [], cases: (loads.get(s.user_id) ?? NO_CASES).led, backup: (loads.get(s.user_id) ?? NO_CASES).backup, limit: s.caseload_capacity,
    in_program: !limited || named.includes(s.user_id) || Boolean(programId && s.program_ids.includes(programId)),
  })).sort((a, b) => Number(b.in_program) - Number(a.in_program) || a.cases - b.cases || a.name.localeCompare(b.name));
}

defineAction({
  name: 'list_care_manager_choices', title: 'List who can lead a case', effect: 'read', permission: ['episode.edit'],
  description: 'Every active staff member with their open cases, languages and whether they work in the program of the case.',
  input: z.object({ episode_id: z.uuid('Episode is required.').describe('The case.') }),
  run: async (ctx, i) => { const e = await getRecord(ctx, 'episode', i.episode_id); return { people: await candidates(ctx, (e.program_id as string | null) ?? null), lead: (e.care_manager_id as string | null) ?? null, backup: (e.backup_care_manager_id as string | null) ?? null }; },
});

defineAction({
  name: 'assign_case', title: 'Change the care manager of a case', effect: 'final', permission: ['episode.edit'],
  description: 'Sets the lead or the backup care manager of a case. The open tasks of the case move with the lead, and the handoff note stays on the case.',
  input: z.object({
    episode_id: z.uuid('Episode is required.').describe('The case.'), role: z.enum(['lead', 'backup']).describe('Lead care manager or backup.'),
    user_id: z.uuid('Choose a person.').or(z.string().min(1, 'Choose a person.')).describe('Who takes it.'), note: z.string().max(2000).nullish().describe('Handoff note for them. Required when the lead changes from one person to another.'),
  }),
  run: async (ctx, i) => {
    const episode = await getRecord(ctx, 'episode', i.episode_id);
    if (episode.stage === 'closed') throw badRequest('This case is closed. A closed case is not reassigned.');
    const field = i.role === 'lead' ? 'care_manager_id' : 'backup_care_manager_id';
    const before = (episode[field] as string | null) ?? null;
    if (before === i.user_id) throw fieldError('user_id', 'This person holds that role already.');
    if (i.role === 'backup' && i.user_id === episode.care_manager_id) throw fieldError('user_id', 'The lead cannot also be the backup.');
    // Moving a case away from somebody else is a supervisor's decision; taking a case nobody leads, or one's own, is not.
    if (before && before !== ctx.user.id && i.role === 'lead') await assertMayHandOver(ctx, [before]);
    const chosen = (await candidates(ctx, (episode.program_id as string | null) ?? null)).find((p) => p.user_id === i.user_id);
    if (!chosen) throw fieldError('user_id', 'Choose someone who works here now.');
    if (!chosen.in_program) throw needs(`${chosen.name} is not set up for this program. An administrator adds them under the program’s staff.`, { to: `/o/program/${episode.program_id}`, label: 'Open the program', may: 'program.edit' }, 'user_id');
    if (chosen.not_cleared) throw fieldError('user_id', `${chosen.name} cannot be given members. ${chosen.not_cleared}`);
    const note = i.note?.trim() ?? '';
    if (i.role === 'lead' && before && !note) throw fieldError('note', 'Enter notes for the new care manager.');
    if (!ctx.can('episode.edit')) throw forbidden('Your role cannot change the care team.');
    await updateRecord(ctx, 'episode', episode.id, { [field]: i.user_id }, { reason: `${i.role === 'lead' ? 'Lead care manager' : 'Backup'}: ${chosen.name}${note ? `. ${note}` : ''}`.slice(0, 250) });
    let moved = 0;
    if (i.role === 'lead') {
      if (before) {
        const tasks = await query<{ id: string }>(`select id from o_task where agency_id = $1 and episode_id = $2 and assignee_id = $3 and deleted_at is null and status not in ('done', 'cancelled')`, [ctx.agency.id, episode.id, before]);
        for (const t of tasks) await updateRecord(ctx, 'task', t.id, { assignee_id: i.user_id }, { system: true, reason: `The case moved to ${chosen.name}` });
        moved = tasks.length;
      }
      if (i.user_id !== ctx.user.id) await createTask(ctx, { subject: 'Read the handoff and take on this case', short: 'Read the handoff', assignee_id: i.user_id, due_date: agencyToday(ctx), member_id: String(episode.member_id), episode_id: episode.id, description: note || undefined, source: 'assignment', source_key: `episode:${episode.id}:acknowledge:${i.user_id}` });
    }
    return { moved, name: chosen.name };
  },
});

defineAction({
  name: 'request_care_manager_change', title: 'Record that the member asked for a different care manager or provider', effect: 'change', permission: ['episode.view'],
  description: 'Records the request and gives the supervisor a task. A change of provider is the health plan’s decision.',
  input: z.object({ episode_id: z.uuid('Episode is required.').describe('The case.'), wants: z.enum(['care_manager', 'provider']).describe('What they asked to change.'), note: z.string().trim().min(1, 'Enter what the member asked for.').max(2000).describe('Their request, in their words.') }),
  run: async (ctx, i) => {
    const episode = await getRecord(ctx, 'episode', i.episode_id);
    const { supervisorOf } = await import('../clinical/common.js');
    const to = (episode.supervisor_id as string | null) ?? (await supervisorOf(ctx, (episode.care_manager_id as string | null) ?? ctx.user.id)) ?? ctx.user.id;
    await createTask(ctx, { subject: i.wants === 'provider' ? 'Tell the plan that the member wants a different ECM provider' : 'Decide on the member’s wish for a different care manager', short: i.wants === 'provider' ? 'Report the wish to change' : 'Decide on a new care manager', assignee_id: to, due_date: agencyToday(ctx), priority: 'high', member_id: String(episode.member_id), episode_id: episode.id, description: i.note, source: 'assignment', source_key: `episode:${episode.id}:change-request:${i.wants}` });
    return { asked: true };
  },
});
