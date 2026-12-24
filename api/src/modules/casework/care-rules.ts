// Rules that keep a case honest while it moves: one care management program at a time, no outreach stage without a care manager and a
// coverage answer, enrollment confirmed by a person, a decline with the member's own reason, and a death that stops everything.
// Sources: research phases 2 to 4 and 14 (docs/ehr-flow.md) and the PHM guide's rule that ECM and Complex Care Management exclude each other.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { agencyToday } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, HttpError } from '../../lib/errors.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { getRecord, updateRecord } from '../../platform/engine.js';
import type { HookContext, RecordRow } from '../../platform/types.js';
import { closeTask, createTask, supervisorOf } from '../clinical/common.js';
import { codeFor } from './closing-reasons.js';
import { asksCoverage, ECM_TYPES, isEcmType, rulesFor } from './program-rules.js';

type Q = HookContext['query'];
const day = (v: unknown) => (v ? String(v instanceof Date ? v.toISOString() : v).slice(0, 10) : null);
const EXCLUSIVE = [...ECM_TYPES, 'ccm'];

/** ECM and Complex Care Management are never both open for one member. Neither are ECM and ECM after release: they are one benefit, and the plan's file has one row for the member. */
export async function refuseSecondCareManagement(q: Q, agencyId: string, episode: Record<string, unknown>, id: string | null): Promise<void> {
  if (!episode.member_id || !episode.program_id || episode.stage === 'closed') return;
  const [mine] = await q<{ type: string }>(`select type from o_program where agency_id = $1 and id = $2`, [agencyId, episode.program_id]); if (!mine || !EXCLUSIVE.includes(mine.type)) return;
  // Two people saving at the same moment wait for each other here, so that both can't pass the check.
  await q(`select pg_advisory_xact_lock(hashtext($1))`, [`care-management:${String(episode.member_id)}`]);
  const [other] = await q<{ number: string; type: string }>(`select e.number, p.type from o_episode e join o_program p on p.id = e.program_id where e.agency_id = $1 and e.member_id = $2 and e.deleted_at is null and coalesce(e.stage, '') <> 'closed' and p.type = any($3::text[]) and p.type <> $4 and ($5::uuid is null or e.id <> $5) limit 1`, [agencyId, episode.member_id, EXCLUSIVE, mine.type, id]);
  if (!other) return; if (isEcmType(other.type) && isEcmType(mine.type)) throw badRequest(`The member already has an open Enhanced Care Management episode (${other.number}). Care after release goes on in that episode.`);
  throw badRequest(`The member has an open ${isEcmType(other.type) ? 'Enhanced Care Management' : 'Complex Care Management'} episode (${other.number}). A member can’t have both. Use Transfer to another program on that episode.`);
}

/** What an episode still needs before it leaves Referral: who leads it, and any answer about coverage. Care itself never waits for this. */
export async function outreachGaps(q: Q, agencyId: string, episode: Record<string, unknown>): Promise<string[]> {
  const gaps: string[] = []; if (!episode.care_manager_id) gaps.push('assign a lead care manager');
  if (!(await asksCoverage(q, agencyId, await rulesFor(q, agencyId, episode.program_id), episode.payer_id))) return gaps;
  const [seen] = await q(`select 1 from o_eligibility_check where agency_id = $1 and member_id = $2 and deleted_at is null and active is not null limit 1`, [agencyId, episode.member_id]); if (!seen) gaps.push('check the member’s coverage'); return gaps;
}
/** The coverage answer is missing: one task for the person who does intake. The case shows the hold; notes, tasks and outreach go on. */
export async function askForCoverage(ctx: Ctx, episode: RecordRow): Promise<void> {
  const [who] = await query<{ user_id: string }>(`select m.user_id from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.status = 'active' and r.key = 'intake_coordinator' order by m.created_at limit 1`, [ctx.agency.id]);
  await createTask(ctx, { subject: `Check coverage for case ${String(episode.number)}`, assignee_id: who?.user_id ?? (episode.care_manager_id as string | null) ?? null, due_date: agencyToday(ctx), priority: 'high', member_id: episode.member_id as string, episode_id: episode.id, source: 'Case', source_key: `episode:${episode.id}:coverage` });
}
export const coverageAnswered = (ctx: Ctx, episodeId: string) => closeTask(ctx, `episode:${episodeId}:coverage`);

/** The member said no: their reason is kept, and the closing starts with it. */
export async function closeAfterDecline(ctx: Ctx, episode: RecordRow, reason: string): Promise<void> {
  await updateRecord(ctx, 'episode', episode.id, { stage: 'closing', not_enrolled_reason: episode.enrolled_on ? null : 'declined' }, { system: true, reason: `The member declined: ${reason}`.slice(0, 250) });
  await (await import('./closing.js')).startDecided(ctx, episode.id, { from: `The member declined ${(await rulesFor(query, ctx.agency.id, episode.program_id)).name}`, why: `The member declined. In their words: ${reason}` });
}

/** A death stops messages elsewhere (clinical/transitions.ts). Here the member's to-dos and calls to make end, and every open case goes to closing, with a task for its lead care manager. */
export async function closeAfterDeath(ctx: Ctx, memberId: string): Promise<number> {
  await query(`update portal_todo set status = 'cancelled', cancel_reason = 'The member died', updated_at = $3 where agency_id = $1 and member_id = $2 and status in ('open', 'reported', 'returned')`, [ctx.agency.id, memberId, now()]);
  const attempts = await query<{ id: string }>(`select id from o_task where agency_id = $1 and member_id = $2 and deleted_at is null and type in ('outreach_attempt', 'call') and status not in ('done', 'cancelled')`, [ctx.agency.id, memberId]);
  for (const t of attempts) await updateRecord(ctx, 'task', t.id, { status: 'cancelled', cancel_reason: 'The member died' }, { system: true, reason: 'The member died' });
  await (await import('../forms/assign.js')).cancelMemberAssignments(ctx, memberId, 'The member died');
  const open = await query<{ id: string }>(`select id from o_episode where agency_id = $1 and member_id = $2 and deleted_at is null and coalesce(stage, '') not in ('closed')`, [ctx.agency.id, memberId]);
  for (const { id } of open) {
    const e = await getRecord(ctx, 'episode', id, { system: true }); if (e.stage !== 'closing') await updateRecord(ctx, 'episode', id, { stage: 'closing', closure_reason: codeFor((await rulesFor(query, ctx.agency.id, e.program_id)).type, 'deceased') }, { system: true, reason: 'The member died' });
    await (await import('./closing.js')).startDecided(ctx, id, { from: 'The member died', why: 'The member died.', means: 'deceased' }); const lead = (e.care_manager_id as string | null) ?? ctx.user.id;
    await createTask(ctx, { subject: `Finish closing case ${String(e.number)}`, assignee_id: (e.care_manager_id as string | null) ?? (await supervisorOf(ctx, lead)) ?? lead, due_date: agencyToday(ctx), priority: 'high', member_id: memberId, episode_id: id, source: 'Case', source_key: `episode:${id}:death` });
  }
  return open.length;
}

defineAction({
  name: 'set_episode_waitlist', title: 'Put a case on the waitlist or take it off', effect: 'change', permission: ['episode.edit'], description: 'A case that waits for a place in its program. A higher priority is served first. Enhanced Care Management keeps no waitlist unless the program says it does.',
  input: z.object({ episode_id: z.uuid('Episode is required.').describe('The episode.'), priority: z.number().int().min(1).max(100).nullable().describe('1 to 100 to put it on the waitlist, higher first. Empty takes it off.'), reason: z.string().trim().min(1, 'Enter a reason.').max(500).describe('Why.') }),
  run: async (ctx, i) => {
    const e = await getRecord(ctx, 'episode', i.episode_id); if (!['referral', 'outreach'].includes(String(e.stage ?? 'referral'))) throw conflict('Only a case that is not yet enrolled can wait for a place.');
    if (i.priority === null) { if (!e.waitlisted_on) throw badRequest('This case is not on the waitlist.'); } else await assertKeepsWaitlist(ctx, e.program_id);
    await updateRecord(ctx, 'episode', e.id, { waitlist_priority: i.priority, waitlisted_on: i.priority === null ? null : e.waitlisted_on ?? agencyToday(ctx) }, { system: true, reason: i.reason });
    return { waitlisted: i.priority !== null };
  },
});

/** A waitlist is off for ECM unless the program turns it on (MEMB-152). */
export async function assertKeepsWaitlist(ctx: Ctx, programId: unknown) {
  if (!programId) return;
  const [p] = await query<{ type: string | null; keeps_waitlist: boolean | null }>(`select type, keeps_waitlist from o_program where agency_id = $1 and id = $2`, [ctx.agency.id, programId]);
  if (p && isEcmType(p.type) && !p.keeps_waitlist) throw badRequest('This program keeps no waitlist. An admin can turn it on in the program.');
}

defineAction({
  name: 'confirm_enrollment', title: 'Confirm enrollment', effect: 'change', permission: ['episode.edit'], description: 'The lead care manager confirms that the member is enrolled: in ECM with the date of the first ECM service that is not outreach, in another program with the day its services start.',
  input: z.object({ episode_id: z.uuid('Episode is required.').describe('The episode.'), on: z.iso.date('Enter a date.').nullish().describe('Date of enrollment. When left out: in ECM the first signed ECM service, else today.'), without_service: z.boolean().optional().describe('Enroll although no billable ECM service is signed yet, after the warning.') }),
  run: async (ctx, i) => {
    const e = await getRecord(ctx, 'episode', i.episode_id); if (!['referral', 'outreach'].includes(String(e.stage ?? 'referral'))) throw conflict('This episode is already past outreach.');
    const { firstEcmService } = await import('./gates.js'); const rules = await rulesFor(query, ctx.agency.id, e.program_id);
    if (!rules.firstService) { const on = i.on ?? agencyToday(ctx); if (on > agencyToday(ctx)) throw fieldError('on', 'The enrollment date can’t be in the future.'); await updateRecord(ctx, 'episode', e.id, { stage: 'enrolled', enrolled_on: on }, { reason: 'Enrollment confirmed' }); return { enrolled_on: on }; }
    const first = await firstEcmService(query, ctx.agency.id, e.id); const known = day(e.benefit_start_suggested) ?? first?.service_date ?? day(e.benefit_start);
    // Only outreach so far: a person is warned, and what they chose is kept in the history (MEMB-206).
    if (!known && !i.without_service) throw new HttpError(409, 'no_billable_service', 'No billable ECM service is signed yet. Confirm to enroll anyway, or cancel.');
    const on = i.on ?? known ?? agencyToday(ctx);
    if (on > agencyToday(ctx)) throw fieldError('on', 'The enrollment date can’t be in the future.'); const from = [first?.service_date, day(e.benefit_start)].filter(Boolean).sort()[0]; if (first && from && on < from) throw fieldError('on', `The first signed ECM service is ${first.number} on ${first.service_date}. Enrollment can’t be earlier.`);
    await updateRecord(ctx, 'episode', e.id, { stage: 'enrolled', enrolled_on: on, benefit_start: on, benefit_start_suggested: null }, { reason: first ? `Enrollment confirmed from ${first.number}` : known ? 'Enrollment confirmed' : 'Enrollment confirmed with no billable ECM service signed, after the warning' }); await closeTask(ctx, `episode:${e.id}:enroll`); return { enrolled_on: on };
  },
});
