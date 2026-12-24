// A trainee's placement: moving its end, before or after it has passed, and the change from trainee to staff member. The account, the training
// history and the hours stay with the person. Every change of dates keeps its reason on the supervisor of record entry.
// Precedent: the internship to employee conversion of Workday, where the worker record goes on and only the position changes.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { addDays, agencyToday } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, forbidden } from '../../lib/errors.js';
import { usDay } from '../../lib/words.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { updateRecord } from '../../platform/engine.js';
import { limitsOf } from '../../platform/staff-roles.js';
import { assertMayGrantRole } from './access.js';
import { settleDuties } from './duties.js';
import { INTERNAL } from './objects-people.js';

const SYS = { system: true } as const; const own = (v: Record<string, unknown>) => ({ ...v, [INTERNAL]: true });
const PERSON = z.string().min(1, 'Trainee is required.').max(80).describe('The trainee, from find_staff.');
const REASON = z.string().trim().min(3, 'Reason is required.').max(300).describe('Why.');

async function traineeOf(ctx: Ctx, userId: string) {
  const [t] = await query<{ name: string; status: string; key: string; based_on: string | null; profile_id: string | null; ends: string | null; access_ends_on: string | null }>(
    `select u.name, m.status, r.key, r.based_on, p.id as profile_id, p.end_date::text as ends, m.access_ends_on::text as access_ends_on from membership m join "user" u on u.id = m.user_id join role r on r.id = m.role_id
       left join o_staff_profile p on p.agency_id = m.agency_id and p.user_id = m.user_id and p.deleted_at is null where m.agency_id = $1 and m.user_id = $2`, [ctx.agency.id, userId]);
  if (!t || (t.based_on ?? t.key) !== 'trainee') throw badRequest('This person is not a trainee.');
  return t;
}
const entries = (ctx: Ctx, userId: string) => query<{ id: string; start: string; ends: string | null }>(`select id, start_date::text as start, end_date::text as ends from o_supervision_assignment where agency_id = $1 and supervisee_id = $2 and deleted_at is null and is_substitute is not true order by start_date`, [ctx.agency.id, userId]);

defineAction({
  name: 'change_placement_end', title: 'Change the end of a placement', effect: 'change', permission: ['supervision_assignment.edit'],
  description: 'Extends a trainee’s placement, also after it has ended, or ends it early, with a reason. Sign-in ends after the last day. Turning sign-in on again after it ended needs the permission to manage users.',
  input: z.object({ user_id: PERSON, end_on: z.iso.date('Last day is required.').describe('The new last day.'), reason: REASON }),
  run: async (ctx, i) => {
    const t = await traineeOf(ctx, i.user_id); const today = agencyToday(ctx); if (i.user_id === ctx.user.id) throw forbidden('Somebody else must change your placement.');
    if (i.end_on < today) throw fieldError('end_on', 'Last day: choose today or a later day.');
    const all = await entries(ctx, i.user_id); const last = all.map((a) => a.ends ?? '9999').sort().pop();
    // The entries that run to the end of the placement move with it. An earlier supervisor stays as recorded.
    const move = all.filter((a) => (a.ends ?? '9999') === last || (a.ends ?? '9999') > i.end_on); if (!move.length) throw badRequest('This trainee has no supervisor of record yet. Add one first.');
    const late = move.find((a) => a.start > i.end_on); if (late) throw fieldError('end_on', `Last day cannot be before the start date, ${usDay(late.start)}.`);
    const closed = t.status === 'deactivated'; if (closed && !ctx.can('setup.users')) throw forbidden('Their access has ended. Ask an administrator to extend the placement.');
    for (const a of move) if (a.ends !== i.end_on) await updateRecord(ctx, 'supervision_assignment', a.id, { end_date: i.end_on, change_reason: i.reason }, SYS);
    if (t.profile_id && (t.ends || closed)) await updateRecord(ctx, 'staff_profile', t.profile_id, own({ end_date: i.end_on, ...(closed ? { status: 'active' } : {}) }), SYS);
    if (closed || t.access_ends_on) await query(`update membership set status = case when status = 'deactivated' then 'active' else status end, access_ends_on = case when access_ends_on is null then null else $3::date end, updated_at = $4 where agency_id = $1 and user_id = $2`, [ctx.agency.id, i.user_id, i.end_on, now()]);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', object: 'user', recordId: i.user_id, recordLabel: t.name, summary: `Placement ends on ${usDay(i.end_on)}${closed ? '. Access was turned on again' : ''}`, changes: { placement_end: { from: last === '9999' ? null : last, to: i.end_on } }, reason: i.reason, ip: ctx.ip });
    const [school] = await query<{ ends: string }>(`select max(agreement_end)::text as ends from o_supervision_assignment where agency_id = $1 and supervisee_id = $2 and deleted_at is null and agreement_end is not null`, [ctx.agency.id, i.user_id]);
    return { ok: true, access_restored: closed, warning: school?.ends && school.ends < i.end_on ? `The school agreement ends earlier, on ${usDay(school.ends)}.` : null };
  },
});
defineAction({
  name: 'hire_trainee', title: 'Hire a trainee', effect: 'final', permission: ['workforce.manage', 'setup.users', 'setup.roles'],
  description: 'Gives a trainee a staff role from today. The account, training history and approved hours stay. The placement ends, or goes on with the same supervisor when the person still needs supervision.',
  input: z.object({ user_id: PERSON, role_id: z.uuid('Role is required.').describe('The staff role.'), employment_type: z.string().max(60).nullish().describe('Employment type, a value of the staff profile.'), job_title: z.string().trim().max(120).nullish().describe('Job title.'), keep_supervisor: z.boolean().describe('Whether the supervisor of record stays, for example for a registered associate.') }),
  run: async (ctx, i) => {
    const t = await traineeOf(ctx, i.user_id); if (i.user_id === ctx.user.id) throw forbidden('Somebody else must change your role.');
    const role = await assertMayGrantRole(ctx, i.role_id); if (limitsOf(role)) throw fieldError('role_id', 'Role: choose a staff role.');
    if (t.status !== 'active') throw badRequest('Their access has ended. Extend the placement first.');
    const today = agencyToday(ctx); const reason = `Hired as ${role.name}`;
    await query(`update membership set role_id = $3, access_ends_on = null, updated_at = $4 where agency_id = $1 and user_id = $2`, [ctx.agency.id, i.user_id, role.id, now()]);
    for (const a of await entries(ctx, i.user_id)) if (!a.ends || a.ends >= today) await updateRecord(ctx, 'supervision_assignment', a.id, { end_date: i.keep_supervisor ? null : a.start > addDays(today, -1) ? a.start : addDays(today, -1), change_reason: reason }, SYS);
    // What a supervisor opened for a trainee was for the placement. Restricted records are approved for the new role in the ordinary way.
    await query(`update trainee_grant set ended_at = $3, ended_by_name = $4 where agency_id = $1 and trainee_id = $2 and ended_at is null`, [ctx.agency.id, i.user_id, now(), ctx.user.name]);
    if (t.profile_id) await updateRecord(ctx, 'staff_profile', t.profile_id, own({ end_date: null, status: 'active', ...(i.employment_type ? { employment_type: i.employment_type } : {}), ...(i.job_title ? { job_title: i.job_title } : {}) }), SYS);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', object: 'user', recordId: i.user_id, recordLabel: t.name, summary: reason, changes: { role: { from: 'Trainee', to: role.name } }, ip: ctx.ip });
    await settleDuties(ctx, i.user_id); return { ok: true };
  },
});
