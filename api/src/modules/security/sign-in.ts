// Sign-in controls an administrator uses: unlocking a person, and access outside the agency's hours.
import { heldIds } from '../../platform/staff-roles.js';
import { z } from 'zod';
import { insideHours, openGrant } from '../../auth/access-hours.js';
import { recordSignIn } from '../../auth/events.js';
import { EXPIRY_WARNING_DAYS, passwordExpires } from '../../auth/passwords.js';
import { policyOf } from '../../auth/policy.js';
import { query } from '../../db/client.js';
import { dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { count, usDay } from '../../lib/words.js';
import { defineAction } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { notify } from '../clinical/common.js';
import { systemCtxFor } from '../workflow/store.js';

const GRANT_HOURS = 12;
const weekday = (zone: string) => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(new Intl.DateTimeFormat('en-US', { timeZone: zone, weekday: 'short' }).format(now()));

export async function hoursFor(ctx: Ctx) {
  const hours = policyOf(ctx.agency).accessHours;
  const free = !hours || ctx.can('setup.users') || hours.exemptUsers.includes(ctx.user.id) || heldIds(ctx).some((r) => hours.exemptRoles.includes(r)) || insideHours(hours, ctx.agency.timezone, now()) || Boolean(await openGrant(ctx.agency.id, ctx.user.id));
  return { allowed: free, mode: hours?.mode ?? 'reason', agency: ctx.agency.name, today: hours?.days[weekday(ctx.agency.timezone)] ?? null };
}

defineAction({
  name: 'start_after_hours_access', title: 'Use SupportSync after hours', effect: 'change', permission: [], description: `Opens the product for ${GRANT_HOURS} hours to a person outside the agency’s access hours, when the agency allows it with a reason. Administrators see the reason.`,
  input: z.object({ reason: z.string().trim().min(5, 'Reason for access now is required.').max(500).describe('Why access is needed now.') }),
  run: async (ctx, i) => {
    const state = await hoursFor(ctx);
    if (state.allowed) throw conflict('You have access now.');
    if (state.mode === 'block') throw badRequest('You can’t sign in outside your agency’s hours. Contact your administrator.');
    const at = now(); const until = new Date(at.getTime() + GRANT_HOURS * 3_600_000);
    await query(`insert into after_hours_access (agency_id, user_id, reason, at, until, ip) values ($1,$2,$3,$4,$5,$6)`, [ctx.agency.id, ctx.user.id, i.reason, at, until, ctx.ip]);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'after_hours_access', summary: 'Started after-hours access', reason: i.reason, ip: ctx.ip, userAgent: ctx.userAgent });
    return { until: until.toISOString() };
  },
});

defineAction({
  name: 'list_after_hours_access', title: 'List after-hours access', effect: 'read', permission: ['setup.users'], description: 'Who used the product outside the agency’s hours, when and why, newest first.', input: z.object({}),
  run: async (ctx) => ({ uses: await query(`select a.id, a.at, a.until, a.reason, a.ip, u.name as user_name from after_hours_access a left join "user" u on u.id = a.user_id where a.agency_id = $1 order by a.at desc limit 300`, [ctx.agency.id]) }),
});

defineAction({
  name: 'unlock_user', title: 'Unlock a user', effect: 'change', permission: ['setup.users'], description: 'Lets a person sign in again after too many failed attempts, without waiting. Their password stays the same.',
  input: z.object({ user_id: z.string().min(1, 'User is required.').describe('The person to unlock.') }),
  run: async (ctx, i) => {
    const [person] = await query<{ name: string; email: string }>(`select u.name, u.email from membership m join "user" u on u.id = m.user_id where m.agency_id = $1 and m.user_id = $2`, [ctx.agency.id, i.user_id]);
    if (!person) throw notFound('User');
    await recordSignIn({ email: person.email, userId: i.user_id, ip: ctx.ip, userAgent: ctx.userAgent, outcome: 'unlocked', method: 'admin' });
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', summary: `Unlocked ${person.name}`, ip: ctx.ip });
    return { ok: true };
  },
});

/** Reminds people 14, 7 and 1 days before their password expires. Safe to run again. */
export async function passwordReminders(agency: Ctx['agency']): Promise<number> {
  if (policyOf(agency).passwordExpiryDays === null) return 0;
  const ctx = await systemCtxFor(agency); let sent = 0;
  for (const { user_id: userId } of await query<{ user_id: string }>(`select user_id from membership where agency_id = $1 and status = 'active'`, [agency.id])) {
    const due = await passwordExpires(userId); if (!due) continue;
    const left = Math.ceil((due.getTime() - now().getTime()) / 86_400_000);
    const step = [1, 7, EXPIRY_WARNING_DAYS].find((d) => left <= d); if (left < 1 || !step) continue;
    const [first] = await query(`insert into startup_step (key, agency_id) values ($1, $2) on conflict do nothing returning 1`, [`password_expiry:${userId}:${dayIn(agency.timezone, due)}:${step}`, agency.id]);
    if (!first) continue;
    await notify(ctx, userId, `Your password expires on ${usDay(dayIn(agency.timezone, due))}`, 'Change it in Settings before then.', '/settings/security'); sent += 1;
  }
  return sent;
}
