// The Trainee role: only at an agency that turned it on, never on paper, and never on a member with a safety hold unless a named person let this
// trainee in (CLIN-266, CLIN-270, COMP-153). What members are told about a trainee is the agency's own wording, from its lawyer.
import { isTrainee } from '../../platform/staff-roles.js';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, forbidden } from '../../lib/errors.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { registerDdl } from '../../platform/ddl.js';
import { getRecord } from '../../platform/engine.js';
import { settingsOf } from './common.js';

registerDdl(
  `create table if not exists trainee_hold_access (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, member_id uuid not null, user_id text not null, reason text not null, granted_by text not null, granted_by_name text, granted_at timestamptz not null, ended_at timestamptz, ended_by text)`,
  `create unique index if not exists trainee_hold_access_open on trainee_hold_access (agency_id, member_id, user_id) where ended_at is null`,
);

/** Turned on by the agency. Where nobody decided yet, a role that somebody already has stays usable. */
export async function traineesOn(ctx: Ctx): Promise<boolean> {
  const set = settingsOf(ctx).traineesOn; if (set !== null) return set;
  return (await query(`select 1 from membership m join role r on r.id = m.role_id where m.agency_id = $1 and coalesce(r.based_on, r.key) = 'trainee' and m.status <> 'deactivated' limit 1`, [ctx.agency.id])).length > 0;
}
export async function assertRoleInUse(ctx: Ctx, roleId: string): Promise<void> {
  const [role] = await query<{ key: string }>(`select coalesce(based_on, key) as key from role where id = $1 and agency_id = $2`, [roleId, ctx.agency.id]);
  if (role?.key === 'trainee' && !(await traineesOn(ctx))) throw badRequest('Your agency has not turned on trainees. An administrator turns them on in Admin, Review and trainees.');
}
export function refusePaper(ctx: Ctx): void { if (isTrainee(ctx)) throw forbidden('Trainees can’t print or export. Ask your supervisor.'); }

defineAction({
  name: 'list_trainee_hold_access', title: 'List trainees who may open a member with a safety hold', effect: 'read', permission: ['member.view'], description: 'Trainees who were let in to one member while a safety hold is on, and every trainee who could be.',
  input: z.object({ member_id: z.uuid().describe('The member.') }),
  run: async (ctx, i) => {
    const member = await getRecord(ctx, 'member', i.member_id); if (!ctx.can('safety.lift_hold')) return { hold: member.safety_hold === true, may_change: false, open: [], trainees: [] };
    const open = await query(`select a.user_id, u.name, a.reason, a.granted_by_name, a.granted_at from trainee_hold_access a join "user" u on u.id = a.user_id where a.agency_id = $1 and a.member_id = $2 and a.ended_at is null order by u.name`, [ctx.agency.id, i.member_id]);
    const trainees = await query(`select u.id, u.name from membership m join role r on r.id = m.role_id join "user" u on u.id = m.user_id where m.agency_id = $1 and coalesce(r.based_on, r.key) = 'trainee' and m.status = 'active' order by u.name`, [ctx.agency.id]);
    return { hold: member.safety_hold === true, may_change: true, open, trainees };
  },
});
defineAction({
  name: 'set_trainee_hold_access', title: 'Let a trainee open a member with a safety hold', effect: 'final', permission: ['safety.lift_hold'], description: 'While a safety hold is on, no trainee opens the member. This lets one named trainee in, with a reason, or takes that back.',
  input: z.object({ member_id: z.uuid().describe('The member.'), user_id: z.string().min(1, 'Trainee is required.').max(80).describe('The trainee.'), allowed: z.boolean().describe('True to let the trainee in, false to take it back.'), reason: z.string().trim().max(500).default('').describe('Why this trainee works with this member. Required when letting in.') }),
  run: async (ctx, i) => {
    const member = await getRecord(ctx, 'member', i.member_id); const [who] = await query<{ name: string; key: string }>(`select u.name, coalesce(r.based_on, r.key) as key from membership m join role r on r.id = m.role_id join "user" u on u.id = m.user_id where m.agency_id = $1 and m.user_id = $2 and m.status = 'active'`, [ctx.agency.id, i.user_id]);
    if (i.allowed) {
      if (member.safety_hold !== true) throw badRequest('This member has no safety hold.'); if (who?.key !== 'trainee') throw fieldError('user_id', 'Choose a trainee.'); if (i.reason.length < 3) throw fieldError('reason', 'Reason is required.');
      await query(`insert into trainee_hold_access (agency_id, member_id, user_id, reason, granted_by, granted_by_name, granted_at) values ($1,$2,$3,$4,$5,$6,$7) on conflict do nothing`, [ctx.agency.id, i.member_id, i.user_id, i.reason, ctx.user.id, ctx.user.name, now()]);
    } else await query(`update trainee_hold_access set ended_at = $4, ended_by = $5 where agency_id = $1 and member_id = $2 and user_id = $3 and ended_at is null`, [ctx.agency.id, i.member_id, i.user_id, now(), ctx.user.id]);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'access', object: 'member', recordId: i.member_id, recordLabel: String(member._name ?? ''), summary: `${i.allowed ? 'Let' : 'Stopped letting'} the trainee ${who?.name ?? 'who left'} open this member during the safety hold`, reason: i.reason || null, ip: ctx.ip });
    return { ok: true };
  },
});
