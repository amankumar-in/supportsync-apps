/**
 * Who leads and who backs up a case: the choice shows each candidate's open cases, languages and whether they work in the program, and a change
 * carries the case's open tasks with a handoff note (MEMB-156 to 165). The person chooses which tasks and visits go along, and may name a later
 * first day: the case then stays as it is until that day. A whole caseload moves with workforce/handover.ts.
 */
import { z } from 'zod';
import { query } from '../../db/client.js';
import { openTags } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { agencyToday } from '../../lib/agency-date.js';
import { badRequest, fieldError, forbidden, HttpError, needs } from '../../lib/errors.js';
import { defineAction } from '../../platform/actions.js';
import { getRecord, listRecords, updateRecord } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { createTask } from '../clinical/common.js';
import { isActive, loadStaff } from '../workforce/service.js';
import { caseCounts, NO_CASES } from '../workforce/caseloads.js';
import { assertMayHandOver } from '../workforce/handover.js';
import { handCase } from './engine.js';
import { clearanceFor, notClearedWords } from '../workforce/clearance.js';
import { systemCtxFor } from '../workflow/store.js';

interface Choice { role: 'lead' | 'backup'; user_id: string; note: string; keep_task_ids: string[]; visit_ids: string[] }
/** A change that waits for its first day. `from` is who held the role when it was planned, `by` who planned it. */
interface Planned extends Choice { from: string | null; by: string; name: string }
const fieldOf = (role: 'lead' | 'backup') => (role === 'lead' ? 'care_manager_id' : 'backup_care_manager_id');
const openTask = `agency_id = $1 and episode_id = $2 and assignee_id = $3 and deleted_at is null and status not in ('done', 'cancelled')`;

/** The lead's coming appointments with this member that happen once. A repeating one is changed in the calendar. */
async function visitsWith(ctx: Ctx, episode: RecordRow, lead: string) {
  const { loadRows } = await import('../scheduling/events.js');
  const rows = await loadRows(ctx.agency.id, now(), new Date(now().getTime() + 366 * 86_400_000), { staffIds: [lead], where: `t.kind = 'appointment' and t.status in ('requested', 'scheduled', 'confirmed')` });
  return rows.filter((r) => r.member_id === episode.member_id && (!r.episode_id || r.episode_id === episode.id) && !r.rrule && r.start_at > now());
}

/** What the lead has on this case that may go along, as far as whoever asks may see it. */
async function goesWith(ctx: Ctx, episode: RecordRow) {
  const lead = (episode.care_manager_id as string | null) ?? null;
  const tasks = lead && ctx.can('task.view') ? (await listRecords(ctx, 'task', { filters: [{ field: 'episode_id', op: 'eq', value: episode.id }, { field: 'assignee_id', op: 'eq', value: lead }, { field: 'status', op: 'in', value: ['open', 'in_progress', 'waiting'] }], sort: [{ field: 'due_date', dir: 'asc' }], pageSize: 100 })).records : [];
  const visits = lead && ctx.can('calendar_event.view') && ctx.can('calendar_event.edit') && ctx.can('scheduling.reschedule') ? await visitsWith(ctx, episode, lead) : [];
  return {
    tasks: tasks.map((t) => ({ id: String(t.id), subject: String(t.subject ?? ''), due: (t.due_date as string | null) ?? null, assessment: ['Assessment', 'Plan form'].includes(String(t.source)) })),
    visits: visits.map((v) => ({ id: String(v.id), title: String(v.title ?? 'Visit'), start_at: v.start_at.toISOString() })),
  };
}

const planOfCase = (episode: RecordRow) => (episode.handover_on && episode.handover_plan ? { on: String(episode.handover_on).slice(0, 10), plan: episode.handover_plan as unknown as Planned } : null);
const forget = (ctx: Ctx, id: string, reason: string) => updateRecord(ctx, 'episode', id, { handover_on: null, handover_plan: null }, { system: true, reason });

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
  description: 'Every active staff member with their open cases, languages and whether they work in the program of the case, what of the lead’s work on the case may go along, and a change that waits for its day.',
  input: z.object({ episode_id: z.uuid('Episode is required.').describe('The case.') }),
  run: async (ctx, i) => {
    const e = await getRecord(ctx, 'episode', i.episode_id); const planned = planOfCase(e);
    return { people: await candidates(ctx, (e.program_id as string | null) ?? null), lead: (e.care_manager_id as string | null) ?? null, backup: (e.backup_care_manager_id as string | null) ?? null, goes: await goesWith(ctx, e), planned: planned && { on: planned.on, role: planned.plan.role, name: planned.plan.name } };
  },
});

/** Whether this person can hold this role on this case now; says why not. */
async function mayTake(ctx: Ctx, episode: RecordRow, role: 'lead' | 'backup', userId: string) {
  if (episode.stage === 'closed') throw badRequest('This case is closed. A closed case is not reassigned.');
  if (((episode[fieldOf(role)] as string | null) ?? null) === userId) throw fieldError('user_id', 'This person holds that role already.');
  if (role === 'backup' && userId === episode.care_manager_id) throw fieldError('user_id', 'The lead cannot also be the backup.');
  const chosen = (await candidates(ctx, (episode.program_id as string | null) ?? null)).find((p) => p.user_id === userId);
  if (!chosen) throw fieldError('user_id', 'Choose someone who works here now.');
  if (!chosen.in_program) throw needs(`${chosen.name} is not set up for this program. An administrator adds them under the program’s staff.`, { to: `/o/program/${episode.program_id}`, label: 'Open the program', may: 'program.edit' }, 'user_id');
  if (chosen.not_cleared) throw fieldError('user_id', `${chosen.name} cannot be given members. ${chosen.not_cleared}`);
  return chosen;
}

/** Makes the change: the role, then the tasks and visits that go along, then the handoff. */
async function apply(ctx: Ctx, episode: RecordRow, i: Choice, name: string) {
  const before = (episode[fieldOf(i.role)] as string | null) ?? null;
  await updateRecord(ctx, 'episode', episode.id, { [fieldOf(i.role)]: i.user_id }, { reason: `${i.role === 'lead' ? 'Lead care manager' : 'Backup'}: ${name}${i.note ? `. ${i.note}` : ''}`.slice(0, 250) });
  let moved = 0; let visits = 0; let visitsLeft = 0;
  if (i.role === 'lead') {
    if (before) {
      const tasks = (await query<{ id: string }>(`select id from o_task where ${openTask}`, [ctx.agency.id, episode.id, before])).filter((t) => !i.keep_task_ids.includes(t.id));
      for (const t of tasks) await updateRecord(ctx, 'task', t.id, { assignee_id: i.user_id }, { system: true, reason: `The case moved to ${name}` });
      moved = tasks.length;
      if (i.visit_ids.length) {
        const { updateEvent } = await import('../scheduling/actions.js');
        for (const v of (await visitsWith(ctx, episode, before)).filter((x) => i.visit_ids.includes(String(x.id)))) {
          // One that clashes with the new person's calendar or hours stays, and is counted.
          try { await updateEvent(ctx, String(v.id), { staff_id: i.user_id }); visits++; } catch (e) { if (!(e instanceof HttpError)) throw e; visitsLeft++; }
        }
      }
    }
    // The save itself made the task (`onEpisode`); the note joins it.
    await handCase(ctx, episode, i.user_id, i.note);
  }
  return { moved, visits, visits_left: visitsLeft, name };
}

defineAction({
  name: 'assign_case', title: 'Change the care manager of a case', effect: 'final', permission: ['episode.edit'],
  description: 'Sets the lead or the backup care manager of a case, from today or from a later day. The open tasks of the case move with the lead unless they are named to stay, chosen visits move too, and the handoff note stays on the case.',
  input: z.object({
    episode_id: z.uuid('Episode is required.').describe('The case.'), role: z.enum(['lead', 'backup']).describe('Lead care manager or backup.'),
    user_id: z.uuid('Choose a person.').or(z.string().min(1, 'Choose a person.')).describe('Who takes it.'), note: z.string().max(2000).nullish().describe('Handoff note for them. Required when the lead changes from one person to another.'),
    from_date: z.iso.date('Enter the first day.').nullish().describe('First day of the change. Empty or today changes it now.'),
    keep_task_ids: z.array(z.uuid()).max(200).nullish().describe('Open tasks of the case that stay with the person who has them.'),
    visit_ids: z.array(z.uuid()).max(100).nullish().describe('Coming appointments of the member that move to the new lead.'),
  }),
  run: async (ctx, i) => {
    const episode = await getRecord(ctx, 'episode', i.episode_id);
    const before = (episode[fieldOf(i.role)] as string | null) ?? null;
    const chosen = await mayTake(ctx, episode, i.role, i.user_id);
    // Moving a case away from somebody else is a supervisor's decision; taking a case nobody leads, or one's own, is not.
    if (before && before !== ctx.user.id && i.role === 'lead') await assertMayHandOver(ctx, [before]);
    const note = i.note?.trim() ?? '';
    if (i.role === 'lead' && before && !note) throw fieldError('note', 'Enter notes for the new care manager.');
    if (!ctx.can('episode.edit')) throw forbidden('Your role cannot change the care team.');
    const choice: Choice = { role: i.role, user_id: i.user_id, note, keep_task_ids: i.keep_task_ids ?? [], visit_ids: i.visit_ids ?? [] };
    if (i.from_date && i.from_date < agencyToday(ctx)) throw fieldError('from_date', 'Choose today or a later day.');
    if (i.from_date && i.from_date > agencyToday(ctx)) {
      const plan: Planned = { ...choice, from: before, by: ctx.user.id, name: chosen.name };
      await updateRecord(ctx, 'episode', episode.id, { handover_on: i.from_date, handover_plan: plan }, { system: true, reason: `${chosen.name} takes over later` });
      return { moved: 0, visits: 0, visits_left: 0, name: chosen.name, on: i.from_date };
    }
    if (planOfCase(episode)?.plan.role === i.role) await forget(ctx, episode.id, 'The case was handed over sooner');
    return apply(ctx, episode, choice, chosen.name);
  },
});

defineAction({
  name: 'cancel_handover', title: 'Cancel a planned change of care manager', effect: 'change', permission: ['episode.edit'],
  description: 'Removes a change of care manager that waits for its first day. The care team stays as it is.',
  input: z.object({ episode_id: z.uuid('Episode is required.').describe('The case.') }),
  run: async (ctx, i) => {
    const episode = await getRecord(ctx, 'episode', i.episode_id); const planned = planOfCase(episode);
    if (!planned) throw badRequest('No change is planned for this case.');
    if (planned.plan.role === 'lead' && planned.plan.from && planned.plan.from !== ctx.user.id && planned.plan.by !== ctx.user.id) await assertMayHandOver(ctx, [planned.plan.from]);
    await forget(ctx, episode.id, 'The planned change was canceled');
    return { canceled: true };
  },
});

/** Changes whose first day has come. One that can no longer be made is dropped, and whoever planned it gets a task. Safe to run twice. */
export async function runPlannedHandovers(agency: Parameters<typeof systemCtxFor>[0]): Promise<void> {
  const ctx = systemCtxFor(agency);
  await openTags('follow-up', async () => {
    const due = await query<{ id: string }>(`select id from o_episode where agency_id = $1 and deleted_at is null and handover_on <= $2::date`, [agency.id, agencyToday(ctx)]);
    for (const { id } of due) {
      const episode = await getRecord(ctx, 'episode', id); const planned = planOfCase(episode);
      // Cleared first, so that a second run finds nothing.
      await forget(ctx, id, 'The day of the planned change came');
      if (!planned) continue;
      const { plan } = planned;
      try {
        if (((episode[fieldOf(plan.role)] as string | null) ?? null) !== plan.from) throw badRequest('The care team changed in the meantime.');
        const chosen = await mayTake(ctx, episode, plan.role, plan.user_id);
        await apply(ctx, episode, plan, chosen.name);
      } catch (e) {
        if (!(e instanceof HttpError)) throw e;
        if (episode.stage !== 'closed') await createTask(ctx, { subject: 'Hand over the case again: the planned change was not made', assignee_id: plan.by, due_date: agencyToday(ctx), member_id: String(episode.member_id), episode_id: id, description: e.message, source: 'assignment', source_key: `episode:${id}:handover-failed` });
      }
    }
  });
}

defineAction({
  name: 'request_care_manager_change', title: 'Record that the member asked for a different care manager or provider', effect: 'change', permission: ['episode.view'],
  description: 'Records the request and gives the supervisor a task. A change of provider is the health plan’s decision.',
  input: z.object({ episode_id: z.uuid('Episode is required.').describe('The case.'), wants: z.enum(['care_manager', 'provider']).describe('What they asked to change.'), note: z.string().trim().min(1, 'Enter what the member asked for.').max(2000).describe('Their request, in their words.') }),
  run: async (ctx, i) => {
    const episode = await getRecord(ctx, 'episode', i.episode_id);
    const { supervisorOf } = await import('../clinical/common.js');
    const to = (episode.supervisor_id as string | null) ?? (await supervisorOf(ctx, (episode.care_manager_id as string | null) ?? ctx.user.id)) ?? ctx.user.id;
    await createTask(ctx, { subject: i.wants === 'provider' ? 'The member asked for a different ECM provider: tell the health plan' : 'The member asked for a different care manager: decide and answer', assignee_id: to, due_date: agencyToday(ctx), priority: 'high', member_id: String(episode.member_id), episode_id: episode.id, description: i.note, source: 'assignment', source_key: `episode:${episode.id}:change-request:${i.wants}` });
    return { asked: true };
  },
});
