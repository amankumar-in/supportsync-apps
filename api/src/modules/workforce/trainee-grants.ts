// Supervisors and the restricted work of their trainees: a grant to one member's restricted records or safety hold (WORK-156), and sending what a trainee prepared
// (WORK-139). Precedent: MedTrainer and CredentialStream, where a preceptor opens one case to a student for a set time; Epic, where a student's order waits for release.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { agencyToday } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { conflict, fieldError, forbidden, notFound } from '../../lib/errors.js';
import { usDay } from '../../lib/words.js';
import { defineAction } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { getRecord, onRecordEvent } from '../../platform/engine.js';
import { approvedTags, SENSITIVE_TAGS, TAG_KEYS, type SensitiveTag } from '../../platform/sensitive.js';
import { HOLD, TRAINEE_SQL } from '../../platform/trainee-grants.js';
import { isTrainee } from '../../platform/staff-roles.js';
import { assistantScope } from '../assistant/scope.js';
import { closeTask, createTask, notify, said, type Said } from '../clinical/common.js';
import { systemCtxFor } from '../workflow/store.js';
import { OPEN_CASE } from './caseloads.js';

const KINDS = [...TAG_KEYS, HOLD] as string[] as [string, ...string[]]; const labelOf = (tag: string) => (tag === HOLD ? 'Safety hold' : SENSITIVE_TAGS[tag as SensitiveTag]);
interface Placement { supervisors: string[]; end: string | null }

/** Who supervises this trainee today, and the day the placement ends: the earliest of the dates on file. */
export async function placementOf(agencyId: string, traineeId: string, today: string): Promise<Placement> {
  const rows = await query<{ supervisor_id: string; is_substitute: boolean | null; end_date: string | null; agreement_end: string | null; last_day: string | null }>(
    `select a.supervisor_id, a.is_substitute, a.end_date::text, a.agreement_end::text, p.end_date::text as last_day from o_supervision_assignment a left join o_staff_profile p on p.agency_id = a.agency_id and p.user_id = a.supervisee_id and p.deleted_at is null
      where a.agency_id = $1 and a.supervisee_id = $2 and a.deleted_at is null and a.start_date <= $3::date and coalesce(a.end_date, 'infinity'::date) >= $3::date order by a.is_substitute nulls first, a.is_primary desc nulls last`, [agencyId, traineeId, today]);
  const ends = rows.flatMap((r) => [r.is_substitute ? null : r.end_date, r.agreement_end, r.last_day]).filter((d): d is string => Boolean(d)).sort();
  return { supervisors: rows.map((r) => r.supervisor_id), end: ends[0] ?? null };
}
const traineeOf = async (ctx: Ctx, id: string) => { const [t] = await query<{ name: string }>(`select u.name from membership m join role r on r.id = m.role_id join "user" u on u.id = m.user_id where m.agency_id = $1 and m.user_id = $2 and m.status = 'active' and ${TRAINEE_SQL}`, [ctx.agency.id, id]); if (!t) throw notFound('Trainee'); return t; };
async function asSupervisor(ctx: Ctx, traineeId: string): Promise<Placement & { name: string }> {
  const t = await traineeOf(ctx, traineeId); const placement = await placementOf(ctx.agency.id, traineeId, agencyToday(ctx));
  if (traineeId === ctx.user.id || !placement.supervisors.includes(ctx.user.id)) throw forbidden('Only the trainee’s supervisor of record can do this.'); return { ...placement, name: t.name };
}
/** The tags this supervisor may give: the ones they may open themselves, and a safety hold on members they can open. */
const mayGive = async (ctx: Ctx): Promise<string[]> => [...(await approvedTags(ctx)), HOLD];

defineAction({
  name: 'list_trainee_grants', title: 'Trainee access to restricted records', effect: 'read', permission: ['member.view'], description: 'The grants of one trainee you supervise: member, tags, reason and last day, and what you may grant.', input: z.object({ trainee_id: z.string().max(100).describe('The trainee.') }),
  run: async (ctx, i) => {
    if (assistantScope()) throw forbidden('Restricted access is handled by a person, never by the assistant.'); const p = await asSupervisor(ctx, i.trainee_id);
    const rows = await query<{ id: string; member_id: string; tags: string[]; reason: string; starts_on: string; ends_on: string; granted_by_name: string; ended_at: Date | null; ended_by_name: string | null }>(`select id, member_id, tags, reason, starts_on::text, ends_on::text, granted_by_name, ended_at, ended_by_name from trainee_grant where agency_id = $1 and trainee_id = $2 order by ended_at nulls first, ends_on desc limit 100`, [ctx.agency.id, i.trainee_id]);
    // Which tags a member has is told only to somebody who may open them.
    const give = await mayGive(ctx); const names = new Map<string, string>(); for (const id of new Set(rows.map((r) => r.member_id))) { const m = await getRecord(ctx, 'member', id).catch((e: { statusCode?: number }) => { if (e.statusCode === 404 || e.statusCode === 403) return null; throw e; }); if (m) names.set(id, String(m._name)); }
    const today = agencyToday(ctx);
    return { placement_end: p.end, may_grant: give.map((value) => ({ value, label: labelOf(value) })), grants: rows.map((r) => ({ ...r, member_name: names.get(r.member_id) ?? 'Restricted', tags: r.tags.filter((t) => give.includes(t)).map(labelOf), state: r.ended_at ? 'ended' : r.ends_on < today ? 'expired' : 'active' })) };
  },
});

defineAction({
  name: 'grant_trainee_access', title: 'Grant a trainee access to restricted records', effect: 'final', permission: ['member.view'], description: 'Lets one trainee open the restricted records of one member, by named tags, until a date within the placement. Only their supervisor of record, and only for tags the supervisor may open.',
  input: z.object({ trainee_id: z.string().max(100).describe('The trainee.'), member_id: z.uuid('Member is required.').describe('The member.'), tags: z.array(z.enum(KINDS)).min(1, 'Choose at least one.').describe('The tags, or safety_hold for a member with a safety hold.'), reason: z.string().trim().min(10, 'Give the reason in at least 10 characters.').max(500).describe('Why the trainee needs it.'), ends_on: z.iso.date().describe('Last day, no later than the end of the placement.') }),
  run: async (ctx, i) => {
    if (assistantScope()) throw forbidden('Restricted access is granted by a person, never by the assistant.'); const p = await asSupervisor(ctx, i.trainee_id); const today = agencyToday(ctx); await getRecord(ctx, 'member', i.member_id);
    const give = await mayGive(ctx); const not = i.tags.filter((t) => !give.includes(t)); if (not.length) throw fieldError('tags', `You are not approved for ${not.map(labelOf).join(', ')}, so you cannot grant it.`);
    if (!p.end) throw fieldError('ends_on', 'The placement has no end date on file. Add it to the supervisor of record entry first.');
    if (i.ends_on < today) throw fieldError('ends_on', 'The last day cannot be in the past.'); if (i.ends_on > p.end) throw fieldError('ends_on', `The placement ends on ${usDay(p.end)}. The last day cannot be later.`);
    await query(`update trainee_grant set ended_at = $4, ended_by_name = $5 where agency_id = $1 and trainee_id = $2 and member_id = $3 and ended_at is null`, [ctx.agency.id, i.trainee_id, i.member_id, now(), ctx.user.name]);
    const [g] = await query<{ id: string }>(`insert into trainee_grant (agency_id, trainee_id, member_id, tags, reason, starts_on, ends_on, granted_by, granted_by_name, granted_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning id`, [ctx.agency.id, i.trainee_id, i.member_id, i.tags, i.reason, today, i.ends_on, ctx.user.id, ctx.user.name, now()]);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'security', object: 'member', recordId: i.member_id, summary: `Access to restricted records granted to trainee ${p.name} through ${usDay(i.ends_on)}`, reason: i.reason, restricted: true });
    await closeTask(ctx, `trainee_hold:${i.member_id}:${i.trainee_id}`); await notify(ctx, i.trainee_id, 'Your supervisor granted you access to a member', 'Open it to see the member.', `/o/member/${i.member_id}`); return { id: g!.id };
  },
});

defineAction({
  name: 'end_trainee_access', title: 'End a trainee’s access to restricted records', effect: 'change', permission: ['member.view'], description: 'Ends one grant today.', input: z.object({ grant_id: z.uuid().describe('The grant, from list_trainee_grants.') }),
  run: async (ctx, i) => {
    const [g] = await query<{ trainee_id: string; member_id: string }>(`select trainee_id, member_id from trainee_grant where agency_id = $1 and id = $2 and ended_at is null`, [ctx.agency.id, i.grant_id]); if (!g) throw notFound('Grant'); const p = await asSupervisor(ctx, g.trainee_id);
    await query(`update trainee_grant set ended_at = $2, ended_by_name = $3 where id = $1`, [i.grant_id, now(), ctx.user.name]);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'security', object: 'member', recordId: g.member_id, summary: `Access of trainee ${p.name} to restricted records ended`, restricted: true }); return { ok: true };
  },
});

// A safety hold closes the member to trainees. Whoever supervises a trainee on the case grants access or gives the case to somebody else.
onRecordEvent(async ({ type, ctx, object, record, changes }) => {
  if (object !== 'member' || type === 'deleted' || !changes.safety_hold || record.safety_hold !== true) return; const today = agencyToday(ctx); const system = await systemCtxFor(ctx.agency);
  const on = await query<{ user_id: string }>(`select distinct m.user_id from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.status = 'active' and ${TRAINEE_SQL} and (m.user_id in ($3, $4) or exists (select 1 from o_episode e where e.agency_id = $1 and e.member_id = $2 and ${OPEN_CASE} and m.user_id in (e.care_manager_id, e.backup_care_manager_id)))`, [ctx.agency.id, record.id, record.care_manager_id ?? null, record.backup_care_manager_id ?? null]);
  for (const t of on) { const [supervisor] = (await placementOf(ctx.agency.id, t.user_id, today)).supervisors; if (supervisor) await createTask(system, { subject: 'Decide on a trainee’s access to a member with a safety hold', short: 'Decide on a trainee’s access', assignee_id: supervisor, due_date: today, priority: 'high', member_id: record.id, source: 'Supervision', source_key: `trainee_hold:${record.id}:${t.user_id}` }); }
});

// ----- Sending what a trainee prepared -----
/** Records that a trainee writes and somebody else sends. */
const SENDS: Record<string, { words: Said }> = { referral_out: { words: ['Send the outgoing referral', 'Send the referral out'] }, care_plan: { words: ['Send the member the care plan summary', 'Send the care plan summary'] }, member: { words: ['Send the health summary', 'Send the health summary'] } };
export const sendKey = (object: string, id: string) => `trainee_send:${id}:${object}`;
/** Stops a trainee at the step that leaves the agency, and gives the step to their supervisor. */
export async function assertMaySend(ctx: Ctx, object: keyof typeof SENDS & string, id: string): Promise<void> {
  if (!isTrainee(ctx)) return; const record = await getRecord(ctx, object, id); const [supervisor] = (await placementOf(ctx.agency.id, ctx.user.id, agencyToday(ctx))).supervisors;
  if (!supervisor) throw forbidden('A trainee’s work is sent by their supervisor, and you have no supervisor of record.');
  await createTask(await systemCtxFor(ctx.agency), { ...said(SENDS[object]!.words), lines: record.number && object !== 'member' ? [[object === 'care_plan' ? 'Care plan' : 'Referral', String(record.number)]] : undefined, assignee_id: supervisor, due_date: agencyToday(ctx), member_id: object === 'member' ? id : (record.member_id as string | null), episode_id: (record.episode_id as string | null) ?? null, source: 'Supervision', source_key: sendKey(object, id) });
  throw conflict('Your supervisor sends this. It is on their task list now.');
}
