// A member is told that somebody is a trainee before that trainee works with them (WORK-150), and may prefer not to
// (WORK-154). Until the answer is on file the trainee cannot write a note about the member; a member who prefers
// someone else is reassigned by the supervisor. Followed: the consent-before-first-session rule of supervised practice.
import { isTrainee as inTraining } from '../../platform/staff-roles.js';
import { query } from '../../db/client.js';
import { registerDdl } from '../../platform/ddl.js';
import { onRecordEvent, getRecord } from '../../platform/engine.js';
import { defineAction } from '../../platform/actions.js';
import { z } from 'zod';
import { badRequest, fieldError, forbidden, needs } from '../../lib/errors.js';
import { agencyToday } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import './trainee-grants.js';
import { closeTask, createTask } from '../clinical/common.js';

registerDdl(`create table if not exists trainee_disclosure (agency_id uuid not null references agency(id) on delete cascade, member_id uuid not null, user_id text not null,
  answer text not null, disclosed_on date not null, recorded_by text not null, recorded_at timestamptz not null, primary key (agency_id, member_id, user_id))`);

const key = (memberId: string, userId: string) => `trainee_disclosure:${memberId}:${userId}`;
const isTrainee = async (agencyId: string, userId: string) => (await query(`select 1 from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.user_id = $2 and 'trainee' = any(held_role_keys(m.agency_id, m.user_id))`, [agencyId, userId])).length > 0;
const answerOf = async (agencyId: string, memberId: string, userId: string) => (await query<{ answer: string; disclosed_on: string }>(`select answer, to_char(disclosed_on, 'YYYY-MM-DD') as disclosed_on from trainee_disclosure where agency_id = $1 and member_id = $2 and user_id = $3`, [agencyId, memberId, userId]))[0] ?? null;
const supervisorsOf = async (agencyId: string, userId: string) => (await query<{ id: string }>(`select supervisor_id as id from o_supervision_assignment where agency_id = $1 and supervisee_id = $2 and deleted_at is null order by is_primary desc nulls last, start_date desc limit 1`, [agencyId, userId]))[0]?.id ?? null;

/** Refuses a trainee's note about a member who has not been told, or who asked for somebody else. */
export async function assertDisclosed(ctx: Ctx, memberId: string): Promise<void> {
  if (!inTraining(ctx)) return;
  const found = await answerOf(ctx.agency.id, memberId, ctx.user.id);
  if (!found) throw needs('Tell this member that you are a trainee and record their answer on the member’s page first.', { to: `/o/member/${memberId}`, label: 'Open the member' });
  if (found.answer !== 'accepts') throw badRequest('This member asked not to work with a trainee. Your supervisor reassigns them.');
}

// Given a case to lead, a trainee gets the task of telling the member first.
onRecordEvent(async ({ type, ctx, object, record }) => {
  if (object !== 'episode' || type === 'deleted' || !record.care_manager_id || !record.member_id) return;
  const [member, who] = [String(record.member_id), String(record.care_manager_id)];
  if (!(await isTrainee(ctx.agency.id, who)) || (await answerOf(ctx.agency.id, member, who))) return;
  await createTask(ctx, { subject: 'Tell the member before the first session that you are a trainee', short: 'Introduce yourself as trainee', assignee_id: who, due_date: agencyToday(ctx), priority: 'high', member_id: member, episode_id: record.id, source: 'Supervision', source_key: key(member, who) });
});

const about = async (ctx: Ctx, memberId: string, userId: string) => {
  await getRecord(ctx, 'member', memberId);
  if (userId !== ctx.user.id && !ctx.can('workforce.manage') && (await supervisorsOf(ctx.agency.id, userId)) !== ctx.user.id) throw forbidden('A trainee records their own disclosure, or their supervisor does.');
};

defineAction({
  name: 'get_trainee_disclosure', title: 'See whether a member was told of trainee status', effect: 'read', permission: ['note.view'],
  description: 'For a trainee: whether this member was told they are a trainee, and the member’s answer.',
  input: z.object({ member_id: z.string().uuid().describe('The member.') }),
  run: async (ctx, i) => {
    await getRecord(ctx, 'member', i.member_id);
    return { needed: inTraining(ctx), record: inTraining(ctx) ? await answerOf(ctx.agency.id, i.member_id, ctx.user.id) : null };
  },
});

defineAction({
  name: 'record_trainee_disclosure', title: 'Record that a member was told of trainee status', effect: 'change', permission: ['note.create'],
  description: 'Records that a member was told the staff member is a trainee, and whether the member accepts that.',
  input: z.object({
    member_id: z.string().uuid().describe('The member.'), user_id: z.string().max(80).optional().describe('The trainee; left empty for yourself.'),
    answer: z.enum(['accepts', 'prefers_not']).describe('accepts: agrees to work with a trainee. prefers_not: wants somebody else.'), disclosed_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe('The day the member was told.'),
  }),
  run: async (ctx, i) => {
    const who = i.user_id || ctx.user.id; await about(ctx, i.member_id, who);
    if (!(await isTrainee(ctx.agency.id, who))) throw badRequest('This staff member is not a trainee.');
    if (i.disclosed_on > agencyToday(ctx)) throw fieldError('disclosed_on', 'Date cannot be in the future.');
    await query(`insert into trainee_disclosure (agency_id, member_id, user_id, answer, disclosed_on, recorded_by, recorded_at) values ($1,$2,$3,$4,$5,$6,$7)
      on conflict (agency_id, member_id, user_id) do update set answer = excluded.answer, disclosed_on = excluded.disclosed_on, recorded_by = excluded.recorded_by, recorded_at = excluded.recorded_at`, [ctx.agency.id, i.member_id, who, i.answer, i.disclosed_on, ctx.user.id, now()]);
    await closeTask(ctx, key(i.member_id, who));
    const supervisor = i.answer === 'prefers_not' ? await supervisorsOf(ctx.agency.id, who) : null;
    if (supervisor) await createTask(ctx, { subject: 'Reassign a member who prefers not to work with a trainee', short: 'Reassign the member', assignee_id: supervisor, due_date: agencyToday(ctx), priority: 'high', member_id: i.member_id, source: 'Supervision', source_key: `${key(i.member_id, who)}:reassign` });
    return { ok: true };
  },
});
