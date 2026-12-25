// Moving a member between Enhanced Care Management and Complex Care Management. The first program goes on, under a named owner, until the plan's written acceptance is on
// file with a date that is not in the past; then one step closes the first case and opens the second, so that never two are live (PROG-036, PROG-200 to PROG-202).
import { programNameSql } from '../../platform/program-name.js';
import { z } from 'zod';
import { atOnce } from '../../db/client.js';
import { inAgency } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import { query } from '../../db/client.js';
import { agencyToday } from '../../lib/agency-date.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict } from '../../lib/errors.js';
import { usDay } from '../../lib/words.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { createRecord, getRecord, updateRecord } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { closeTask, createTask, supervisorOf } from '../clinical/common.js';
import { codeFor } from '../casework/closing-reasons.js';
import { isEcmType } from '../casework/program-rules.js';

const NAME = (type: string) => (isEcmType(type) ? 'Enhanced Care Management' : type === 'ccm' ? 'Complex Care Management' : null); const SYS = { system: true } as const;
const day = (v: unknown) => (v ? String(v instanceof Date ? v.toISOString() : v).slice(0, 10) : null);
const taskKey = (id: string) => `transfer:${id}`;

defineAction({
  name: 'request_program_transfer', title: 'Request program transfer', effect: 'change', permission: ['episode.edit'], description: 'Records that the agency asks the plan to move a member from Enhanced Care Management to Complex Care Management, or back. The present program goes on under the named owner until the plan accepts in writing.',
  input: z.object({ episode_id: z.uuid('Episode is required.').describe('The open case the member is in now.'), to_program_id: z.uuid('Program is required.').describe('The program the member would move to.'), reason: z.string().trim().min(1, 'Reason is required.').max(2000).describe('Why.'), owner_user_id: z.string().min(1, 'Owner is required.').describe('Who is responsible for the member’s services while the plan decides.') }),
  run: async (ctx, i) => {
    const e = await getRecord(ctx, 'episode', i.episode_id); if (['closing', 'closed'].includes(String(e.stage))) throw conflict('This episode is closing or closed.');
    const types = await query<{ id: string; type: string }>(`select id, type from o_program where agency_id = $1 and id = any($2::uuid[])`, [ctx.agency.id, [e.program_id, i.to_program_id]]); const from = types.find((t) => t.id === e.program_id)?.type ?? ''; const to = types.find((t) => t.id === i.to_program_id)?.type ?? '';
    if (!NAME(from) || !NAME(to) || NAME(from) === NAME(to)) throw fieldError('to_program_id', 'Transfers are only between Enhanced Care Management and Complex Care Management.');
    const open = await query(`select 1 from o_care_transfer where agency_id = $1 and from_episode_id = $2 and status in ('requested', 'accepted') and deleted_at is null`, [ctx.agency.id, e.id]); if (open.length) throw conflict('A transfer is already open for this episode.');
    const t = await createRecord(ctx, 'care_transfer', { member_id: e.member_id, from_episode_id: e.id, to_program_id: i.to_program_id, reason: i.reason, owner_user_id: i.owner_user_id, status: 'requested', requested_on: agencyToday(ctx) }, SYS);
    await createTask(ctx, { subject: 'Record the plan’s answer on the transfer', lines: [['Transfer', String(t.number)], `${NAME(from)} stays open until the plan accepts in writing.`], assignee_id: i.owner_user_id, member_id: String(e.member_id), episode_id: e.id, due_date: agencyToday(ctx), source: 'Program transfer', source_key: taskKey(t.id), });
    return { id: t.id };
  },
});

defineAction({
  name: 'decide_program_transfer', title: 'Record plan’s answer on transfer', effect: 'change', permission: ['episode.edit'], description: 'Records the plan’s written answer on a transfer. An acceptance needs its effective date, today or later. When the plan does not accept, the member stays in the first program and a supervisor reviews what comes next.',
  input: z.object({ transfer_id: z.uuid('Transfer is required.').describe('The transfer.'), accepted: z.boolean().describe('Whether the plan accepted.'), reference: z.string().trim().min(1, 'Plan’s written answer is required.').max(250).describe('The plan’s letter, portal message or number.'), effective_on: z.iso.date().nullish().describe('The date the plan gives for the new program.'), reason: z.string().trim().max(500).nullish().describe('Why the plan did not accept.') }),
  run: async (ctx, i) => {
    const t = await getRecord(ctx, 'care_transfer', i.transfer_id); const today = agencyToday(ctx); if (t.status !== 'requested') throw conflict('The plan’s answer is already recorded.');
    if (!i.accepted) {
      if (!i.reason) throw fieldError('reason', 'Reason is required.');
      await updateRecord(ctx, 'care_transfer', t.id, { status: 'restored', decided_on: today, decision_reference: i.reference, rejection_reason: i.reason }, SYS); await closeTask(ctx, taskKey(t.id));
      const owner = String(t.owner_user_id); await createTask(ctx, { subject: 'Review the member’s needs: the transfer wasn’t accepted', lines: [['Transfer', String(t.number)], i.reason], assignee_id: (await supervisorOf(ctx, owner, String(t.from_episode_id))) ?? owner, member_id: String(t.member_id), episode_id: String(t.from_episode_id), due_date: today, priority: 'high', source: 'Program transfer', source_key: `${taskKey(t.id)}:review`, });
      return { status: 'restored', episode_id: t.from_episode_id };
    }
    if (!i.effective_on) throw fieldError('effective_on', 'Effective date is required.'); if (i.effective_on < today) throw fieldError('effective_on', 'The effective date can’t be in the past.');
    // An answer that takes effect today moves the case at once. When the case cannot move, the answer is not recorded either.
    return atOnce(async () => {
      await updateRecord(ctx, 'care_transfer', t.id, { status: 'accepted', decided_on: today, decision_reference: i.reference, effective_on: i.effective_on }, SYS); await closeTask(ctx, taskKey(t.id));
      return i.effective_on === today ? { status: 'done', episode_id: await switchPrograms(ctx, t.id) } : { status: 'accepted', effective_on: i.effective_on };
    });
  },
});

/** Closes the first case and opens the second in one transaction. The unique index in care-rules.ts refuses a second live case whoever saves first. */
export async function switchPrograms(ctx: Ctx, transferId: string): Promise<string> {
  return atOnce(async () => {
    const [locked] = await query<{ status: string }>(`select status from o_care_transfer where id = $1 and agency_id = $2 for update`, [transferId, ctx.agency.id]); if (locked?.status !== 'accepted') throw conflict('This transfer is not waiting to take effect.');
    const t = await getRecord(ctx, 'care_transfer', transferId, SYS); const e = await getRecord(ctx, 'episode', String(t.from_episode_id), SYS); const on = day(t.effective_on)!; const [p] = await query<{ type: string }>(`select type from o_program where id = $1`, [e.program_id]);
    const why = `Transferred with ${String(t.number)}`;
    await updateRecord(ctx, 'episode', e.id, { stage: 'closed', closure_reason: codeFor(p?.type, isEcmType(p?.type) ? 'lower_level' : 'referred') ?? codeFor(p?.type, 'other'), closed_on: on, benefit_end: e.enrolled_on ? on : null, closure_notes: `${why}. ${String(t.decision_reference ?? '')}`.trim() }, { ...SYS, reason: why });
    const next: RecordRow = await createRecord(ctx, 'episode', { member_id: e.member_id, program_id: t.to_program_id, payer_id: e.payer_id, site_id: e.site_id, prior_episode_id: e.id, care_manager_id: t.owner_user_id, backup_care_manager_id: e.backup_care_manager_id ?? null, supervisor_id: e.supervisor_id ?? null, stage: 'referral', engagement_status: 'pending' }, { ...SYS, reason: why });
    // Somebody new leads the case in the other program: they are told as with any case.
    if (t.owner_user_id && t.owner_user_id !== e.care_manager_id) await (await import('../casework/engine.js')).handCase(ctx, next, String(t.owner_user_id));
    await updateRecord(ctx, 'care_transfer', transferId, { status: 'done', to_episode_id: next.id }, SYS); return next.id;
  });
}

/** Accepted transfers whose date has come. Runs with the other daily work. */
export async function runDueTransfers(): Promise<number> {
  const due = await query<{ id: string; agency_id: string }>(`select id, agency_id from o_care_transfer where status = 'accepted' and deleted_at is null and effective_on <= agency_day(agency_id, $1::timestamptz)`, [now()]); let n = 0;
  for (const t of due) await inAgency(t.agency_id, async () => { try { await switchPrograms(await (await import('../workflow/store.js')).systemCtx(t.agency_id), t.id); n += 1; } catch (error) { console.error('Transfer could not take effect', t.id, error); } });
  return n;
}
export async function transferOf(ctx: Ctx, episodeId: string) {
  const [t] = await query<{ id: string; number: string; status: string; to: string; owner_user_id: string; effective_on: string | null; requested_on: string | null; rejection_reason: string | null }>(`select t.id, t.number, t.status, ${programNameSql('p', 't.member_id')} as to, t.owner_user_id, to_char(t.effective_on, 'YYYY-MM-DD') as effective_on, to_char(t.requested_on, 'YYYY-MM-DD') as requested_on, t.rejection_reason from o_care_transfer t join o_program p on p.id = t.to_program_id where t.agency_id = $1 and t.from_episode_id = $2 and t.deleted_at is null order by t.created_at desc limit 1`, [ctx.agency.id, episodeId]);
  return t && ['requested', 'accepted'].includes(t.status) ? { ...t, note: t.status === 'accepted' ? `Takes effect on ${usDay(t.effective_on!)}` : null } : null;
}
export const refuseIfTransferring = async (agencyId: string, episodeId: string) => { const open = await query(`select 1 from o_care_transfer where agency_id = $1 and from_episode_id = $2 and status in ('requested', 'accepted') and deleted_at is null`, [agencyId, episodeId]); if (open.length) throw badRequest('A transfer to another program is open. Record the plan’s answer first.'); };
