// Measures over time: assigned to the member once or on a schedule, answered in the member website or by a link, reminded, and drawn as a trend
// with the care plan's versions and the member's transitions. Precedent: patient-reported outcome assignments (Epic MyChart questionnaire series,
// SimplePractice measurement-based care). Answers arrive as member-reported (forms.publicSave) and are saved to no record until staff verify them.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { assertCan } from '../../lib/context.js';
import { badRequest, logFailure } from '../../lib/errors.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { getRecord } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { decide } from '../messaging/service.js';
import { loadPerson } from '../messaging/people.js';
import { memberLink } from '../portal/links.js';
import { queueOutbox } from '../scheduling/tables.js';
import { closeTask, createTask, sysCreate, sysUpdate, todayOf } from './common.js';
import { publishedForm, startResponse } from './forms.js';
import { addDays, toDay } from './rules.js';

/** Tells the member a form is waiting, only where their permission and the sending rules allow. Otherwise a person is asked to send it. Neutral words. */
async function tell(ctx: Ctx, assignment: RecordRow, responseId: string, reminder: boolean): Promise<boolean> {
  const memberId = String(assignment.member_id);
  const channel = String(assignment.channel);
  const [member] = await query<{ portal_enabled: boolean | null; date_of_death: string | null; reminders_exempt: boolean | null }>(`select portal_enabled, date_of_death, reminders_exempt from o_member where agency_id = $1 and id = $2`, [ctx.agency.id, memberId]);
  if (member?.date_of_death) return false;
  if (channel !== 'none' && member?.portal_enabled && !member.reminders_exempt) {
    const person = await loadPerson(ctx.agency.id, 'member', memberId);
    if (person) {
      const spanish = /spanish|español|^es$/i.test(String(person.language ?? ''));
      const link = memberLink(ctx.agency);
      const body = spanish ? `Su equipo de atención tiene un formulario para usted. Inicie sesión para llenarlo: ${link}` : `Your care team has a form for you. Sign in to fill it in: ${link}`;
      const subject = spanish ? 'Un formulario para usted' : 'A form for you';
      const d = await decide(ctx.agency, { person, channel: channel as 'sms' | 'email', purpose: 'operational', body, subject, fromApprovedTemplate: true });
      if (!d.connectionReason && d.decision.outcome !== 'block' && d.address) {
        await queueOutbox({ agencyId: ctx.agency.id, channel: channel as 'sms' | 'email', to: d.address, subject: channel === 'email' ? `${d.settings.displayName}: ${subject}` : null, body: `${d.settings.displayName}: ${body}`, memberId, kind: 'member_form', at: now(), sendAfter: d.decision.outcome === 'hold' ? d.decision.sendAt : null, meta: { staff: true } });
        return true;
      }
    }
  }
  // Nothing went out: the member website shows the form where the member has it; a person makes sure they know.
  if (channel === 'none' && member?.portal_enabled && !reminder) return false;
  const [episode] = await query<{ care_manager_id: string | null }>(`select care_manager_id from o_episode where agency_id = $1 and member_id = $2 and deleted_at is null and coalesce(stage, '') <> 'closed' order by created_at desc limit 1`, [ctx.agency.id, memberId]);
  await createTask(ctx, { subject: reminder ? 'Remind the member about the form waiting for them' : 'Give the member the form that was assigned to them', type: 'follow_up', assignee_id: episode?.care_manager_id ?? (ctx.user.id.startsWith('system') ? null : ctx.user.id), member_id: memberId, due_date: todayOf(ctx), description: 'No message was sent. Open the form to create a link, or help the member fill it in.', source: 'Assigned measure', source_key: `measure:${assignment.id}:send:${responseId}` });
  return false;
}

/** One assignment on one day: hand out the next form, or remind about the one still waiting. */
async function run(ctx: Ctx, a: RecordRow): Promise<void> {
  const today = todayOf(ctx);
  const [latest] = a.response_id ? await query<{ status: string }>(`select status from o_form_response where agency_id = $1 and id = $2 and deleted_at is null`, [ctx.agency.id, a.response_id]) : [];
  const waiting = latest?.status === 'draft';
  if (a.response_id && !waiting) await closeTask(ctx, `measure:${a.id}:send:${a.response_id}`);
  const due = toDay(a.next_on);
  if (!waiting && due && due <= today) {
    const started = await startResponse(ctx, { formId: String(a.form_id), memberId: String(a.member_id), fillSource: 'member', dueDate: a.every_days ? addDays(today, Number(a.every_days)) : null });
    const saved = await sysUpdate(ctx, 'measure_assignment', a.id, { response_id: started.response.id, sent_on: today, reminded_on: null, next_on: a.every_days ? addDays(today, Number(a.every_days)) : null });
    await tell(ctx, saved, started.response.id, false);
    return;
  }
  if (waiting) {
    // A new one is not stacked on one still unanswered; the schedule moves on.
    if (due && due <= today) await sysUpdate(ctx, 'measure_assignment', a.id, { next_on: a.every_days ? addDays(today, Number(a.every_days)) : null });
    const last = toDay(a.reminded_on) ?? toDay(a.sent_on);
    if (a.remind_days && last && addDays(last, Number(a.remind_days)) <= today) {
      await sysUpdate(ctx, 'measure_assignment', a.id, { reminded_on: today });
      await tell(ctx, a, String(a.response_id), true);
    }
    return;
  }
  if (!due) await sysUpdate(ctx, 'measure_assignment', a.id, { active: false });
}

/** Every active assignment of one agency, or of all. Run daily; safe to run again on the same day. */
export async function runMeasures(agencyId?: string): Promise<number> {
  const rows = await query<RecordRow & { agency_id: string }>(`select * from o_measure_assignment where deleted_at is null and active ${agencyId ? 'and agency_id = $1' : ''}`, agencyId ? [agencyId] : []);
  if (!rows.length) return 0;
  const { systemCtx } = await import('../workflow/store.js');
  for (const row of rows) await run(await systemCtx(row.agency_id), row).catch(logFailure('An assigned measure'));
  return rows.length;
}

defineAction({
  name: 'assign_measure', title: 'Assign a measure', effect: 'final', permission: ['form_response.create'],
  description: 'Assigns a measure to the member once or every so many days. The member fills it in on the member website or by a link; reminders go only where the member agreed to them.',
  input: z.object({
    member_id: z.uuid().describe('The member.'), form_id: z.uuid().describe('A published form members may fill in.'), every_days: z.number().int().min(1).max(365).nullish().describe('Days between forms. Empty means once.'),
    remind_days: z.number().int().min(1).max(60).nullish().describe('Days without an answer before a reminder. Empty means no reminder.'), channel: z.enum(['none', 'email', 'sms']).default('none').describe('How the member is told.'),
  }),
  run: async (ctx, i) => {
    await getRecord(ctx, 'member', i.member_id);
    const { definition, form } = await publishedForm(ctx, i.form_id);
    if (!definition.settings?.whoMayFill?.includes('member')) throw fieldError('form_id', 'This form is filled in by staff. It cannot be assigned to a member.');
    if (form.license_confirm_needed && !form.license_confirmed_at) throw badRequest('An administrator must confirm the form license first.');
    const there = await query(`select 1 from o_measure_assignment where agency_id = $1 and member_id = $2 and form_id = $3 and active and deleted_at is null`, [ctx.agency.id, i.member_id, i.form_id]);
    if (there.length) throw badRequest('This measure is already assigned. Stop it first to change the schedule.');
    const saved = await sysCreate(ctx, 'measure_assignment', { member_id: i.member_id, form_id: i.form_id, every_days: i.every_days ?? null, remind_days: i.remind_days ?? null, channel: i.channel, next_on: todayOf(ctx), active: true });
    await run(ctx, saved);
    return { id: saved.id };
  },
});

defineAction({
  name: 'stop_measure', title: 'Stop an assigned measure', effect: 'change', permission: ['measure_assignment.view', 'form_response.create'], description: 'Stops a measure schedule. Forms already answered are kept.',
  input: z.object({ assignment_id: z.uuid().describe('The assignment.') }),
  run: async (ctx, i) => {
    const a = await getRecord(ctx, 'measure_assignment', i.assignment_id);
    await sysUpdate(ctx, 'measure_assignment', a.id, { active: false, next_on: null }, 'Stopped');
    if (a.response_id) await closeTask(ctx, `measure:${a.id}:send:${a.response_id}`);
    return { id: a.id };
  },
});

export interface Trend { formKey: string; name: string; points: Array<{ id: string; on: string; score: number; band: string | null; reported: boolean }> }
/** Every measure with a score, over time, and what happened alongside: care plan versions approved and transitions. */
export async function measureTrends(ctx: Ctx, memberId: string): Promise<{ measures: Trend[]; events: Array<{ on: string; kind: 'care_plan' | 'transition'; label: string }> }> {
  assertCan(ctx, 'form_response.view');
  await getRecord(ctx, 'member', memberId);
  const rows = await query<{ id: string; form_key: string; form_name: string; on: string; total_score: number | string; score_band: string | null; sensitive: boolean | null; fill_source: string; verified: boolean | null }>(
    `select id, form_key, form_name, to_char(coalesce(administered_on, completed_at::date), 'YYYY-MM-DD') as on, total_score, score_band, sensitive, fill_source, verified from o_form_response
      where agency_id = $1 and member_id = $2 and deleted_at is null and status <> 'draft' and total_score is not null and practice_mode is not true order by 4, created_at`, [ctx.agency.id, memberId]);
  const measures = new Map<string, Trend>();
  for (const r of rows.filter((x) => ctx.can('phi.sensitive') || x.sensitive !== true)) {
    const m = measures.get(r.form_key) ?? { formKey: r.form_key, name: r.form_name, points: [] };
    m.points.push({ id: r.id, on: r.on, score: Number(r.total_score), band: r.score_band, reported: r.fill_source === 'member' && r.verified !== true });
    measures.set(r.form_key, m);
  }
  const plans = ctx.can('care_plan.view') ? await query<{ on: string; version: number }>(`select to_char(approved_at, 'YYYY-MM-DD') as on, version from o_care_plan where agency_id = $1 and member_id = $2 and deleted_at is null and approved_at is not null order by approved_at`, [ctx.agency.id, memberId]) : [];
  const moves = ctx.can('transition_event.view') ? await query<{ on: string; type: string }>(`select to_char(coalesce(admit_date, discharge_date, learned_on), 'YYYY-MM-DD') as on, type from o_transition_event where agency_id = $1 and member_id = $2 and deleted_at is null and coalesce(admit_date, discharge_date, learned_on) is not null order by 1`, [ctx.agency.id, memberId]) : [];
  const { picklistOptions } = await import('../../platform/engine.js');
  const types = new Map((await picklistOptions(ctx.agency.id, 'transition_type')).map((o) => [o.value, o.label]));
  return { measures: [...measures.values()], events: [...plans.map((p) => ({ on: p.on, kind: 'care_plan' as const, label: `Care plan version ${p.version}` })), ...moves.map((t) => ({ on: t.on, kind: 'transition' as const, label: types.get(t.type) ?? 'Transition' }))].sort((a, b) => a.on.localeCompare(b.on)) };
}
