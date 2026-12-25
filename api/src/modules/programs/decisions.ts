// The points where something that happened elsewhere may end a case: the plan denied the authorization, or a transition changed who serves the member. A person decides; the closing then
// starts with where it came from and why, so that nobody types it again (PROG-067, PROG-102, PROG-119, PROG-127).
import { hasRole } from '../../platform/by-role.js';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { agencyToday } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict } from '../../lib/errors.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { createRecord, getRecord, updateRecord } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { notify } from '../messaging/notify.js';
import type { Means } from '../casework/closing-reasons.js';
import { startDecided } from '../casework/closing.js';
import { closeTask } from '../clinical/common.js';
import { ENDING_TYPES } from '../clinical/transitions.js';

const SYS = { system: true } as const; const SUPERVISES = ['supervisor', 'agency_admin'];
const MEANS: Record<string, Means> = { plan_change: 'plan_changed', coverage_loss: 'coverage_lost', moved_away: 'moved', incarceration: 'incarcerated', provider_change: 'provider_changed', death: 'deceased' };
async function toClosing(ctx: Ctx, e: RecordRow, from: string, why: string, means: Means | null) {
  if (e.stage === 'closed') throw conflict('This episode is closed.'); if (e.stage !== 'closing') await updateRecord(ctx, 'episode', e.id, { stage: 'closing' }, { ...SYS, reason: `${from}: ${why}`.slice(0, 250) });
  await startDecided(ctx, e.id, { from, why, means }); return { episode_id: e.id, path: `/closing/${e.id}` };
}

defineAction({
  name: 'close_after_denial', title: 'Start closing after a denial', effect: 'change', permission: ['episode.edit'], description: 'Starts closing a case because the plan denied its authorization. Every care record is kept. The plan, not the agency, sends the member the notice with appeal rights.',
  input: z.object({ authorization_id: z.uuid('Authorization is required.').describe('The denied authorization.'), reason: z.string().trim().min(10, 'Reason for closing without a new request is required.').max(1000).describe('Why the case closes instead of a new request or an appeal.') }),
  run: async (ctx, i) => {
    const a = await getRecord(ctx, 'authorization', i.authorization_id); if (a.status !== 'denied' || !a.episode_id) throw conflict('This authorization was not denied on a case.');
    const e = await getRecord(ctx, 'episode', String(a.episode_id)); const out = await toClosing(ctx, e, `Authorization ${String(a.number)} was denied`, i.reason, 'not_reauthorized');
    for (const t of await query<{ id: string }>(`select id from o_task where agency_id = $1 and episode_id = $2 and subject like 'Authorization denied:%' and status in ('open', 'in_progress', 'waiting') and deleted_at is null`, [ctx.agency.id, e.id])) await updateRecord(ctx, 'task', t.id, { status: 'done' }, { ...SYS, reason: 'Closing started' }); return out;
  },
});

defineAction({
  name: 'decide_after_transition', title: 'Decide whether the case continues', effect: 'change', permission: ['episode.edit'], description: 'After a transition: the case ends, which starts the closing with the transition as its origin, or it goes on, which starts a new version of the care plan. For a change of health plan a new referral in the new plan can be opened, linked to the earlier one.',
  input: z.object({ transition_id: z.uuid('Transition is required.').describe('The transition.'), ends: z.boolean().describe('True when services here end because of it.'), reason: z.string().trim().min(10, 'Reason is required.').max(1000).describe('Why, in a sentence.'), supervisor_id: z.string().nullish().describe('The supervisor who decided it with you. Not needed when you are a supervisor, or after a death.'), new_payer_id: z.uuid().nullish().describe('For a change of plan: the new health plan, to open a linked referral there.') }),
  run: async (ctx, i) => {
    const t = await getRecord(ctx, 'transition_event', i.transition_id); const type = String(t.type); if (!ENDING_TYPES.includes(type)) throw badRequest('This kind of transition does not end a case.');
    const [open] = await query<{ id: string }>(`select id from o_episode where agency_id = $1 and member_id = $2 and deleted_at is null and coalesce(stage, '') <> 'closed' ${t.episode_id ? 'and id = $3' : ''} order by created_at desc limit 1`, t.episode_id ? [ctx.agency.id, t.member_id, t.episode_id] : [ctx.agency.id, t.member_id]); if (!open) throw conflict('The member has no open case.');
    const e = await getRecord(ctx, 'episode', open.id); const done = async () => { await updateRecord(ctx, 'transition_event', t.id, { case_decision: i.ends ? 'ends' : 'continues', case_decided_by: ctx.user.id, case_decided_with: withWhom, case_decided_on: agencyToday(ctx), case_decision_reason: i.reason }, SYS); await closeTask(ctx, `transition:${t.id}:decide`); };
    // Staff decide this together with a supervisor, who hears of it (PROG-102).
    const withWhom = hasRole(ctx, ...SUPERVISES) || type === 'death' ? null : i.supervisor_id ?? null;
    if (!withWhom && !hasRole(ctx, ...SUPERVISES) && type !== 'death') throw fieldError('supervisor_id', 'Supervisor is required.');
    if (withWhom) { const [s] = await query(`select 1 from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.user_id = $2 and m.status = 'active' and held_role_keys(m.agency_id, m.user_id) && $3::text[]`, [ctx.agency.id, withWhom, SUPERVISES]); if (!s || withWhom === ctx.user.id) throw fieldError('supervisor_id', 'Choose a supervisor.'); await notify(ctx.agency.id, withWhom, { event: 'general', title: `${ctx.user.name} recorded a decision made with you: case ${String(e.number)} ${i.ends ? 'ends' : 'goes on'}`, link: `/o/transition_event/${t.id}`, actorId: ctx.user.id }); }
    if (!i.ends) {
      if (i.new_payer_id) throw fieldError('new_payer_id', 'A new referral applies only to a case that ends here.'); await done(); const [plan] = await query<{ id: string }>(`select id from o_care_plan where agency_id = $1 and episode_id = $2 and status = 'active' and deleted_at is null limit 1`, [ctx.agency.id, e.id]);
      if (!plan) return { ends: false, path: `/o/member/${String(e.member_id)}?tab=case` }; const { newVersion } = await import('../clinical/careplans.js'); const next = (await newVersion(ctx, plan.id, `Transition ${String(t.number)}: ${i.reason}`.slice(0, 250)).catch((error) => { if ((error as { status?: number }).status === 409) return null; throw error; })) as { plan?: { id: string }; id?: string } | null; const id = next?.plan?.id ?? next?.id; return { ends: false, path: id ? `/care-plans/${id}` : `/care-plans/${plan.id}` };
    }
    // Said before the closing starts: a wrong plan must not leave a case half closed.
    if (i.new_payer_id && type !== 'plan_change') throw fieldError('new_payer_id', 'A new health plan applies only to a change of health plan.'); if (i.new_payer_id && i.new_payer_id === e.payer_id) throw fieldError('new_payer_id', 'This is the current plan of the case.');
    const out = await toClosing(ctx, e, `Transition ${String(t.number)}`, i.reason, MEANS[type] ?? null); let referral: string | null = null;
    if (i.new_payer_id) {
      const m = await getRecord(ctx, 'member', String(e.member_id), SYS); const made = await createRecord(ctx, 'referral', { direction: 'in', status: 'new', program_id: e.program_id, payer_id: i.new_payer_id, received_at: now().toISOString(), origin: 'staff_identified', member_id: e.member_id, person_first_name: m.first_name, person_last_name: m.last_name, person_dob: m.date_of_birth ?? null, person_phone: m.phone ?? null, person_cin: m.cin ?? null, re_referral_of_id: e.referral_id ?? null, reason: `The member changed health plans. Previous case ${String(e.number)}.` }, SYS); referral = made.id;
    }
    await done(); return { ends: true, ...out, referral_id: referral };
  },
});
