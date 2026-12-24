// Steps that one person asks for and another decides: who else may decide, and the way out when nobody does. A request that nobody can answer is refused before it is
// made, and whoever manages roles names a person right there. Precedent: the approver setup of the leading accounting packages, which ask for an approver before the first request.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, fieldError } from '../../lib/errors.js';
import { audit } from '../../platform/audit.js';
import { specialPermissions } from '../../platform/permissions.js';
import { SEAT_OUT } from '../platform-console/usage.js';
import { checkRole, roleChanged, roleNow } from '../setup/organization.js';
import { defineAction } from './access.js';
import { billingSettings, twoPeopleRequired } from './store.js';

/** `any`: the rights of which one is enough to decide. The first is the one that is given. */
const STEPS = {
  write_off: ['billing.write_off'], member_refund: ['billing.write_off'], card_refund: ['billing.write_off', 'setup.agency'], payer_refund: ['billing.post'], setup_change: ['billing.approve_setup'], exception: ['billing.approve_setup'],
  overpayment: ['billing.write_off', 'setup.agency'], overpayment_return: ['billing.post'], month: ['billing.close_period'], till: ['billing.write_off', 'setup.agency'], service_funding: ['service_line.edit'], funding_flag: ['grants.flag_review'],
  route: ['billing.submit', 'setup.agency'], claim: ['billing.submit'],
} as const satisfies Record<string, readonly string[]>;
export type SecondStep = keyof typeof STEPS;
const STEP = z.enum(Object.keys(STEPS) as [SecondStep, ...SecondStep[]]).describe('The step that waits for a second person.');

/** The exception itself always takes two people, and preparing and approving claims has a setting of its own. */
const needed = (ctx: Ctx, step: SecondStep) => (step === 'exception' ? true : step === 'claim' ? billingSettings(ctx).separationOfDuty : twoPeopleRequired(ctx));
const labelOf = (key: string) => (key === 'service_line.edit' ? 'Edit charges' : specialPermissions.find((p) => p.key === key)?.label ?? key);
const holders = (ctx: Ctx, step: SecondStep, not: string | null) => query<{ user_id: string; name: string }>(
  `select m.user_id, u.name from membership m join role r on r.id = m.role_id join "user" u on u.id = m.user_id where m.agency_id = $1 and m.status = 'active' and not (${SEAT_OUT}) and held_permissions(m.agency_id, m.user_id) && $2::text[] and ($3::text is null or m.user_id <> $3)
    order by ('agency_admin' = any(held_role_keys(m.agency_id, m.user_id))) desc, m.created_at`, [ctx.agency.id, [...STEPS[step], '*'], not]);

/** Who gets the task to decide: somebody who may, and not the person who asks unless one person is enough. */
export async function deciderOf(ctx: Ctx, step: SecondStep): Promise<string | null> { return (await holders(ctx, step, needed(ctx, step) ? ctx.user.id : null))[0]?.user_id ?? null; }
/** Refuses a request that nobody could answer. */
export async function needSecond(ctx: Ctx, step: SecondStep): Promise<void> {
  if (!needed(ctx, step) || (await holders(ctx, step, ctx.user.id)).length) return;
  throw badRequest(`No one else at your agency can approve this. ${ctx.can('setup.roles') ? 'Give another person' : 'Ask an administrator to give another person'} the “${labelOf(STEPS[step][0])}” permission first.`);
}

defineAction({
  name: 'who_can_decide', title: 'See who can approve a step', effect: 'read', permission: [], description: 'Says who else may decide a billing step that needs a second person, and whom an administrator could give that right.',
  input: z.object({ step: STEP, asked_by: z.string().max(100).nullish().describe('Who asked. Left out: the person signed in.') }),
  run: async (ctx, i) => {
    const asker = i.asked_by ?? ctx.user.id; const on = needed(ctx, i.step); const others = on ? await holders(ctx, i.step, asker) : []; const right = labelOf(STEPS[i.step][0]); const canGive = ctx.can('setup.roles');
    const people = on && !others.length && canGive ? await query<{ user_id: string; name: string; role: string; also: string[] }>(
      `select m.user_id, u.name, r.name as role, array(select x.name from membership y join "user" x on x.id = y.user_id where y.agency_id = m.agency_id and y.role_id = m.role_id and y.status = 'active' and y.user_id <> m.user_id order by x.name) as also
         from staff_account m join "user" u on u.id = m.user_id join role r on r.id = m.role_id where m.agency_id = $1 and m.status = 'active' and not (${SEAT_OUT}) and m.user_id <> $2 and not 'trainee' = any(held_role_keys(m.agency_id, m.user_id)) and m.is_external is not true order by u.name`, [ctx.agency.id, asker]) : [];
    return { needed: on, others: others.map((o) => o.name), right, can_give: canGive, people };
  },
});
defineAction({
  name: 'name_second_person', title: 'Add a second approver', effect: 'final', permission: ['setup.roles'], description: 'Gives a person the right to decide a billing step that needs two people. The right goes to the role of that person, so everyone with the role gets it.',
  input: z.object({ step: STEP, user_id: z.string({ error: 'Person is required.' }).min(1, 'Person is required.').max(100).describe('The person.') }),
  run: async (ctx, i) => {
    if (i.user_id === ctx.user.id) throw fieldError('user_id', 'Choose someone other than yourself.');
    const [who] = await query<{ id: string; key: string; trainee: boolean; role: string; name: string; permissions: string[] }>(`select r.id, r.key, 'trainee' = any(held_role_keys(m.agency_id, m.user_id)) as trainee, r.name as role, u.name, held_permissions(m.agency_id, m.user_id) as permissions from membership m join role r on r.id = m.role_id join "user" u on u.id = m.user_id where m.agency_id = $1 and m.user_id = $2 and m.status = 'active'`, [ctx.agency.id, i.user_id]);
    if (!who) throw fieldError('user_id', 'This person no longer works here.'); if (who.trainee) throw fieldError('user_id', 'A trainee cannot approve this.');
    const right = STEPS[i.step][0]; const permissions = [...new Set([...who.permissions, right])]; checkRole(ctx, who, permissions); const before = await roleNow(ctx, who.id);
    await query(`update role set permissions = $3, updated_at = $4 where id = $1 and agency_id = $2`, [who.id, ctx.agency.id, permissions, now()]); await roleChanged(ctx, who.id, before);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', object: 'setup_change', recordId: who.id, recordLabel: who.role, summary: `Gave the role ${who.role} the “${labelOf(right)}” permission so ${who.name} can be a second approver`, ip: ctx.ip });
    return { name: who.name, role: who.role };
  },
});
