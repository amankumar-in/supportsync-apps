// Somebody leaves: the last day, who takes over the work, equipment to return, and the steps of the checklist on one page. On the last day access ends
// by itself (leaving.ts), the work goes to the person named here, and the steps that the product can see for itself are ticked.
// Precedent: BambooHR offboarding (a list of tasks and assets per person) with the transfer of ownership of Google Workspace.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { agencyToday } from '../../lib/agency-date.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, fieldError, forbidden, logFailure, notFound } from '../../lib/errors.js';

import { defineAction } from '../../platform/actions.js';
import { createRecord, onRecordEvent, updateRecord } from '../../platform/engine.js';
import { closeTask } from '../clinical/common.js';
import { assertMayHandOver, handOver, openWorkOf, toHandOver } from './handover.js';
import { INTERNAL } from './objects-people.js';

const SYS = { system: true } as const; const own = (v: Record<string, unknown>) => ({ ...v, [INTERNAL]: true });
/** Steps the product ticks itself, because it can see that they are done. */
export type StepKind = 'access' | 'work' | 'supervision' | 'equipment' | 'profile' | 'enrollment';
export const stepKey = (runId: string, step: StepKind | number) => `staff_checklist_run:${runId}:${step}`;

interface Run { id: string; anchor_date: string; takeover_id: string | null; takeover: string | null; started_on: string }
/** The open checklist of somebody who is leaving. */
export async function leavingRun(agencyId: string, userId: string): Promise<Run | null> {
  const [run] = await query<Run>(`select r.id, r.anchor_date::text as anchor_date, r.takeover_id, u.name as takeover, agency_day(r.agency_id, r.created_at)::text as started_on from o_staff_checklist_run r left join "user" u on u.id = r.takeover_id
     where r.agency_id = $1 and r.user_id = $2 and r.kind = 'offboarding' and r.status = 'in_progress' and r.deleted_at is null order by r.created_at desc limit 1`, [agencyId, userId]);
  return run ?? null;
}
const outstanding = (agencyId: string, userId: string) => query<{ id: string; name: string; type: string | null; asset_number: string | null; issued_on: string | null }>(`select id, name, type, asset_number, issued_on::text as issued_on from o_staff_equipment where agency_id = $1 and user_id = $2 and deleted_at is null and returned_on is null order by name`, [agencyId, userId]);
const enrolled = (agencyId: string, userId: string, today: string) => query<{ id: string; payer: string | null }>(`select e.id, p.name as payer from o_payer_enrollment e left join o_payer p on p.id = e.payer_id where e.agency_id = $1 and e.user_id = $2 and e.deleted_at is null and e.status = 'approved' and (e.end_date is null or e.end_date >= $3::date) order by p.name`, [agencyId, userId, today]);

/** Ticks what is done by itself. A step already done or canceled by hand stays as it is. */
export async function tickSteps(ctx: Ctx, userId: string): Promise<void> {
  const run = await leavingRun(ctx.agency.id, userId); if (!run) return;
  const today = agencyToday(ctx); const [[work], things, plans, [m]] = await Promise.all([openWorkOf(ctx, [userId]), outstanding(ctx.agency.id, userId), enrolled(ctx.agency.id, userId, today), query<{ status: string }>(`select status from membership where agency_id = $1 and user_id = $2`, [ctx.agency.id, userId])]);
  const left = toHandOver(work); const done: Record<StepKind, boolean> = { access: m?.status === 'deactivated', profile: m?.status === 'deactivated', work: !left.some((x) => x.key !== 'supervision'), supervision: !left.some((x) => x.key === 'supervision'), equipment: !things.length, enrollment: !plans.length };
  for (const [kind, is] of Object.entries(done)) if (is) await closeTask(ctx, stepKey(run.id, kind as StepKind));
}
onRecordEvent(async ({ object, record, ctx }) => {
  if ((object !== 'staff_equipment' && object !== 'payer_enrollment') || !record.user_id) return;
  await tickSteps(ctx as Ctx, String(record.user_id));
});

/** On the last day: what can move goes to the person named on the checklist. The rest becomes a task of the supervisor (handover.ts). */
export async function handToTakeover(ctx: Ctx, userId: string): Promise<void> {
  const run = await leavingRun(ctx.agency.id, userId); if (run?.takeover_id) { await handOver(ctx, userId, run.takeover_id).catch(logFailure('Handing over the work of a person who left')); return; }
  // Nobody was named: open tasks still do not wait in the list of somebody who cannot sign in.
  const [boss] = await query<{ id: string }>(`select m.user_id as id from o_staff_profile p join membership m on m.agency_id = p.agency_id and m.user_id = p.supervisor_id and m.status = 'active' where p.agency_id = $1 and p.user_id = $2 and p.deleted_at is null and p.supervisor_id <> $2`, [ctx.agency.id, userId]);
  if (boss) await handOver(ctx, userId, boss.id, ['tasks']).catch(logFailure('Handing over the tasks of a person who left'));
}

const PERSON = z.string().min(1, 'Staff member is required.').max(80).describe('The staff member, from find_staff.');
defineAction({
  name: 'get_offboarding', title: 'See what is left before a person leaves', effect: 'read', permission: [], description: 'The last day of a staff member who is leaving, who takes over their work, what is still open, equipment to return and the steps of the checklist.', input: z.object({ user_id: PERSON }),
  run: async (ctx, i) => {
    if (!ctx.can('workforce.manage') && !ctx.can('workforce.hr')) await assertMayHandOver(ctx, [i.user_id]);
    const run = await leavingRun(ctx.agency.id, i.user_id); if (!run) return { run: null };
    await tickSteps(ctx, i.user_id); const today = agencyToday(ctx);
    const [[work], things, plans, [m], steps] = await Promise.all([openWorkOf(ctx, [i.user_id]), outstanding(ctx.agency.id, i.user_id), enrolled(ctx.agency.id, i.user_id, today), query<{ status: string }>(`select status from membership where agency_id = $1 and user_id = $2`, [ctx.agency.id, i.user_id]),
      query<{ id: string; subject: string; status: string; due_date: string | null; assignee_id: string | null; assignee: string | null; description: string | null }>(`select t.id, t.subject, t.status, t.due_date::text as due_date, t.assignee_id, u.name as assignee, t.description from o_task t left join "user" u on u.id = t.assignee_id where t.agency_id = $1 and starts_with(t.source_key, $2) and t.deleted_at is null order by t.due_date nulls last, t.created_at`, [ctx.agency.id, `staff_checklist_run:${run.id}`])]);
    return {
      run: { id: run.id, last_day: run.anchor_date, takeover_id: run.takeover_id, takeover: run.takeover }, today, signed_out: m?.status === 'deactivated', work: work?.items ?? [], equipment: things, enrollments: plans, can_change: ctx.can('workforce.manage'),
      steps: steps.map((t) => ({ ...t, subject: t.subject.replace(/^Offboarding: /, '').replace(/ \([^)]*\)$/, ''), done: t.status === 'done', canceled: t.status === 'cancelled' })),
    };
  },
});
defineAction({
  name: 'change_offboarding', title: 'Change the last day or who takes over', effect: 'change', permission: ['workforce.manage'], description: 'Changes the last day of a staff member who is leaving, or the colleague who takes over their work. Sign-in ends after the last day.',
  input: z.object({ user_id: PERSON, last_day: z.iso.date('Last day is required.').describe('The last day of work.'), takeover_id: z.string().max(80).nullish().describe('Who takes over the open work, or empty.') }),
  run: async (ctx, i) => {
    const run = await leavingRun(ctx.agency.id, i.user_id); if (!run) throw notFound('Checklist');
    if (i.last_day < agencyToday(ctx)) throw fieldError('last_day', 'Last day: choose today or a later day.'); await assertTakeover(ctx, i.user_id, i.takeover_id);
    await updateRecord(ctx, 'staff_checklist_run', run.id, own({ anchor_date: i.last_day, takeover_id: i.takeover_id ?? null }), SYS); await setLastDay(ctx, i.user_id, i.last_day, 'offboarding');
    // The steps keep their distance to the last day.
    const moved = Math.round((Date.parse(i.last_day) - Date.parse(run.anchor_date)) / 86_400_000);
    if (moved) for (const t of await query<{ id: string; due: string }>(`select id, (due_date + $3::int)::text as due from o_task where agency_id = $1 and starts_with(source_key, $2) and deleted_at is null and due_date is not null and status not in ('done', 'cancelled')`, [ctx.agency.id, `staff_checklist_run:${run.id}`, moved])) await updateRecord(ctx, 'task', t.id, { due_date: t.due }, SYS);
    return { ok: true };
  },
});
defineAction({
  name: 'cancel_offboarding', title: 'Cancel offboarding', effect: 'change', permission: ['workforce.manage'], description: 'The person stays: the last day is taken off and the open steps are canceled. Work that was handed over stays with the new owner.', input: z.object({ user_id: PERSON }),
  run: async (ctx, i) => {
    const run = await leavingRun(ctx.agency.id, i.user_id); if (!run) throw notFound('Checklist');
    if (!(await query(`select 1 from membership where agency_id = $1 and user_id = $2 and status in ('active', 'invited')`, [ctx.agency.id, i.user_id])).length) throw badRequest('Their access has already ended. Turn it on again on the Access tab first.');
    await setLastDay(ctx, i.user_id, null, 'active');
    for (const t of await query<{ id: string }>(`select id from o_task where agency_id = $1 and starts_with(source_key, $2) and deleted_at is null and status not in ('done', 'cancelled')`, [ctx.agency.id, `staff_checklist_run:${run.id}`])) await updateRecord(ctx, 'task', t.id, { status: 'cancelled', cancel_reason: 'Offboarding was canceled' }, SYS);
    await updateRecord(ctx, 'staff_checklist_run', run.id, own({ status: 'cancelled' }), SYS); return { ok: true };
  },
});
/** The colleague works here now, and is not the person who leaves. */
export async function assertTakeover(ctx: Ctx, userId: string, to: string | null | undefined): Promise<void> {
  if (!to) return; if (to === userId) throw fieldError('takeover_id', 'Takes over the work: choose somebody else.');
  if (!(await query(`select 1 from membership where agency_id = $1 and user_id = $2 and status = 'active'`, [ctx.agency.id, to])).length) throw fieldError('takeover_id', 'Takes over the work: choose somebody who works here now.');
}
export async function setLastDay(ctx: Ctx, userId: string, day: string | null, status: 'offboarding' | 'active'): Promise<void> {
  if (!ctx.can('workforce.manage')) throw forbidden('You need the staff management permission.');
  const [p] = await query<{ id: string }>(`select id from o_staff_profile where agency_id = $1 and user_id = $2 and deleted_at is null`, [ctx.agency.id, userId]);
  if (p) await updateRecord(ctx, 'staff_profile', p.id, own({ end_date: day, status }), SYS); else if (day) await createRecord(ctx, 'staff_profile', own({ user_id: userId, end_date: day, status }), SYS);
}
/** What the steps say about things to collect, so that whoever collects them has the list on the task. */
export async function equipmentWords(agencyId: string, userId: string): Promise<string | null> { const things = await outstanding(agencyId, userId); return things.length ? `To return: ${things.map((t) => `${t.name}${t.asset_number ? ` (${t.asset_number})` : ''}`).join(', ')}.` : null; }
