// The end of somebody's access, whichever way it comes: an administrator ends it, the last day of a placement or an audit passes, or an access review
// decides so. Everything that person could still get in with ends at once, and what they leave behind goes to a named person.
// Precedent: Okta deactivation, which clears sessions and factors before anything else.
import { z } from 'zod';
import { atOnce, query, queryAs } from '../../db/client.js';
import { addDays, agencyToday } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, forbidden, logFailure, notFound } from '../../lib/errors.js';
import { usDay } from '../../lib/words.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { registerDdl } from '../../platform/ddl.js';
import { limitsOf } from '../../platform/staff-roles.js';
import { staffNotice } from '../portal/recovery.js';
import { notifyUsers } from '../scheduling/notify.js';
import { assertMayGrantRole } from './access.js';
import { settleDuties } from './duties.js';
import { afterLeaving, heirOf } from './handover.js';

// What somebody was told about an end date, so that nobody hears it twice.
registerDdl(`create table if not exists access_told (agency_id uuid not null references agency(id) on delete cascade, key text not null, at timestamptz not null, primary key (agency_id, key))`);
const once = async (agencyId: string, key: string) => (await query(`insert into access_told (agency_id, key, at) values ($1,$2,$3) on conflict do nothing returning key`, [agencyId, key, now()])).length > 0;

const ADMIN = `held_permissions(m.agency_id, m.user_id) @> array['setup.users', 'setup.roles']`;
const adminsOf = async (agencyId: string, not: string) => (await query<{ user_id: string }>(`select m.user_id from membership m where m.agency_id = $1 and m.status = 'active' and m.user_id <> $2 and ${ADMIN}`, [agencyId, not])).map((r) => r.user_id);

/** Ends the access of one person. The caller has checked that this may happen. */
export async function endAccess(agencyId: string, userId: string, by: { id: string; name: string; ip?: string | null } | null): Promise<void> {
  const { handToTakeover, tickSteps } = await import('./offboarding.js'); const { systemCtx } = await import('../workflow/store.js');
  const [who] = await query<{ email: string; name: string }>(`update membership m set status = 'deactivated', updated_at = $3 from "user" u where u.id = m.user_id and m.agency_id = $1 and m.user_id = $2 returning u.email, u.name`, [agencyId, userId, now()]); if (!who) return;
  // The way in is closed first, and whatever else happens it stays closed. Each step after it stands alone: one that fails is taken back by itself, the others are done, and the administrators read what is left to do by hand.
  const undone: string[] = [];
  const step = async (what: string, run: () => Promise<unknown>) => { try { await atOnce(async () => { await run(); }); } catch (error) { undone.push(what); console.error('A step of ending access failed', error); } };
  await queryAs('sign-in', `delete from session where user_id = $1`, [userId]);
  await query(`update invitation set revoked_at = $3 where agency_id = $1 and email = $2 and accepted_at is null and revoked_at is null`, [agencyId, who.email, now()]);
  await queryAs('sign-in', `delete from sso_link where agency_id = $1 and user_id = $2`, [agencyId, userId]);
  // Somebody who works at another agency too keeps their authenticator there.
  const [elsewhere] = await queryAs('sign-in', `select 1 from membership where user_id = $1 and agency_id <> $2 and status = 'active' limit 1`, [userId, agencyId]);
  if (!elsewhere) await (await import('../../auth/sessions.js')).resetTwoStep(userId);
  await step('Set the staff profile to Former', () => query(`update o_staff_profile set status = 'former', end_date = coalesce(end_date, agency_day($1, $3)), updated_at = $3 where agency_id = $1 and user_id = $2 and deleted_at is null`, [agencyId, userId, now()]));
  const ctx = await systemCtx(agencyId);
  await step('Give their open work to who takes over', () => handToTakeover(ctx, userId));
  await step('Give their booked visits to who takes over', async () => { const heir = await heirOf(agencyId, userId, by?.id ?? null); if (heir) await (await import('../scheduling/standing-visits.js')).visitsOfLeaver(ctx, userId, null, heir); });
  await step('Hand over their members, tasks and unsigned notes', () => afterLeaving(agencyId, userId, by?.id ?? null));
  await step('Take them out of shared inboxes and task lists', () => leaveQueues(agencyId, userId, by?.id ?? null));
  await step('End the connection to their own calendar', async () => (await import('../scheduling/interop.js')).revokeCalendarAccessOf(agencyId, userId, { id: by?.id ?? null, name: by?.name ?? 'SupportSync', ip: by?.ip ?? null }));
  await step('Close their onboarding checklists', async () => { const { CHECKLIST_DONE } = await import('./staff-facts.js'); await (await import('../../platform/facts.js')).settle(ctx, CHECKLIST_DONE, (await query<{ id: string }>(`select id from o_staff_checklist_run where agency_id = $1 and user_id = $2 and deleted_at is null`, [agencyId, userId])).map((r) => r.id)); });
  await step('Tick the offboarding steps that are done', () => tickSteps(ctx, userId));
  if (!undone.length) return;
  await step('Tell the administrators', async () => {
    await audit({ agencyId, userId: by?.id ?? null, userName: by?.name ?? 'SupportSync', action: 'setup', object: 'user', recordId: userId, recordLabel: who.name, summary: `Access ended, but ${undone.length === 1 ? 'one step was' : `${undone.length} steps were`} not done: ${undone.join('; ')}` });
    await notifyUsers(agencyId, await adminsOf(agencyId, userId), { kind: 'info', title: `The access of ${who.name} ended, but ${undone.length === 1 ? 'one step was' : `${undone.length} steps were`} not done`, body: `Do by hand: ${undone.join('; ')}.`, link: `/workforce/staff/${userId}?tab=leaving` });
  });
}
/** Takes the person out of every shared list. An inbox without members is open to everybody, so the last member's place goes to whoever takes over the work. */
async function leaveQueues(agencyId: string, userId: string, by: string | null): Promise<void> {
  const heir = await heirOf(agencyId, userId, by);
  for (const table of ['o_message_queue', 'o_task_queue']) await query(`update ${table} set member_ids = case when jsonb_array_length(member_ids) > 1 or $3::text is null then member_ids - $2::text else jsonb_build_array($3::text) end, updated_at = $4 where agency_id = $1 and member_ids ? $2::text and (jsonb_array_length(member_ids) > 1 or $3::text is not null)`, [agencyId, userId, heir, now()]);
  await query(`update o_task_queue set backup_user_id = $3, updated_at = $4 where agency_id = $1 and backup_user_id = $2`, [agencyId, userId, heir, now()]);
}

// ---------- More than one role, each with its dates ----------
const PERSON = z.string().min(1, 'Staff member is required.').max(80).describe('The staff member, from find_staff.');
const DAY = (words: string) => z.iso.date('Enter a date.').nullish().describe(words);
async function personOf(ctx: Ctx, userId: string) {
  const [m] = await query<{ name: string; status: string; role_id: string; key: string; based_on: string | null; role_name: string; access_ends_on: string | null }>(`select u.name, m.status, m.role_id, r.key, r.based_on, r.name as role_name, m.access_ends_on::text as access_ends_on from membership m join "user" u on u.id = m.user_id join role r on r.id = m.role_id where m.agency_id = $1 and m.user_id = $2`, [ctx.agency.id, userId]);
  if (!m) throw notFound('Staff member'); return m;
}
const log = (ctx: Ctx, userId: string, name: string, summary: string, changes: Record<string, { from: unknown; to: unknown }>) => audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', object: 'user', recordId: userId, recordLabel: name, summary, changes, ip: ctx.ip, userAgent: ctx.userAgent });
/** Whoever is in training or audits from outside holds that one role and nothing beside it. */
export async function assertOneRoleOnly(agencyId: string, userId: string, main: { key: string; based_on: string | null }): Promise<void> {
  if (limitsOf(main) && (await query(`select 1 from staff_role where agency_id = $1 and user_id = $2`, [agencyId, userId])).length) throw badRequest('A trainee or an auditor holds one role only. Remove the additional roles first.');
}

/** The programs and sites a person is held to, by name (platform/within.ts). */
const limitsHeld = async (agencyId: string, userId: string) => (await query<{ programs: Array<{ id: string; name: string }>; sites: Array<{ id: string; name: string }> }>(`select coalesce((select json_agg(json_build_object('id', p.id, 'name', p.name) order by p.name) from o_program p where p.agency_id = m.agency_id and p.id = any(m.within_programs)), '[]') as programs,
    coalesce((select json_agg(json_build_object('id', s.id, 'name', s.name) order by s.name) from o_site s where s.agency_id = m.agency_id and s.id = any(m.within_sites)), '[]') as sites from membership m where m.agency_id = $1 and m.user_id = $2`, [agencyId, userId]))[0]!;
defineAction({
  name: 'set_access_limits', title: 'Limit access to programs and sites', effect: 'final', permission: ['setup.users'],
  description: 'Holds a staff member whose role shows team or all records to the members, cases and work of some programs and sites. Their own caseload stays open. Members without a case or site there are not shown. Empty lists remove the limit.',
  input: z.object({ user_id: PERSON, program_ids: z.array(z.uuid()).max(100).describe('The only programs, or empty for every program.'), site_ids: z.array(z.uuid()).max(200).describe('The only sites, or empty for every site.') }),
  run: async (ctx, i) => {
    if (i.user_id === ctx.user.id) throw forbidden('Somebody else must change your own access.'); const m = await personOf(ctx, i.user_id); const before = await limitsHeld(ctx.agency.id, i.user_id);
    for (const [field, table, ids, what] of [['program_ids', 'o_program', i.program_ids, 'programs'], ['site_ids', 'o_site', i.site_ids, 'sites']] as const) if ((await query(`select id from ${table} where agency_id = $1 and deleted_at is null and id = any($2::uuid[])`, [ctx.agency.id, ids])).length !== new Set(ids).size) throw fieldError(field, `Choose ${what} of your agency.`);
    if ((i.program_ids.length || i.site_ids.length) && !(await adminsOf(ctx.agency.id, i.user_id)).length) throw conflict('This is the only person who can manage users and roles. They need to see everything.');
    await query(`update membership set within_programs = $3, within_sites = $4, updated_at = $5 where agency_id = $1 and user_id = $2`, [ctx.agency.id, i.user_id, i.program_ids.length ? [...new Set(i.program_ids)] : null, i.site_ids.length ? [...new Set(i.site_ids)] : null, now()]);
    const after = await limitsHeld(ctx.agency.id, i.user_id); const words = (l: Array<{ name: string }>) => l.map((x) => x.name).join(', ') || null;
    await log(ctx, i.user_id, m.name, i.program_ids.length || i.site_ids.length ? 'Limited access to programs and sites' : 'Removed the limit to programs and sites', { Programs: { from: words(before.programs), to: words(after.programs) }, Sites: { from: words(before.sites), to: words(after.sites) } }); return after;
  },
});

defineAction({
  name: 'list_roles_of_staff', title: 'List a person’s roles', effect: 'read', permission: ['setup.users'], description: 'The main role of a staff member, their additional roles with start and end dates, the day their access ends, and the programs and sites they are held to.', input: z.object({ user_id: PERSON }),
  run: async (ctx, i) => { const m = await personOf(ctx, i.user_id); return { role: m.role_name, access_ends_on: m.access_ends_on, one_only: limitsOf(m), limits: await limitsHeld(ctx.agency.id, i.user_id), more: await query(`select s.id, s.role_id, r.name, s.starts_on::text as starts_on, s.ends_on::text as ends_on from staff_role s join role r on r.id = s.role_id where s.agency_id = $1 and s.user_id = $2 and (s.ends_on is null or s.ends_on >= $3::date) order by r.name`, [ctx.agency.id, i.user_id, agencyToday(ctx)]) }; },
});
defineAction({
  name: 'add_staff_role', title: 'Add a role to a person', effect: 'final', permission: ['setup.users', 'setup.roles'], description: 'Gives a staff member a further role beside the main one, with optional start and end dates. They can then do what either role allows.',
  input: z.object({ user_id: PERSON, role_id: z.uuid('Role is required.').describe('The role to add.'), starts_on: DAY('First day, or empty for today.'), ends_on: DAY('Last day, or empty.') }),
  run: async (ctx, i) => {
    const m = await personOf(ctx, i.user_id); const today = agencyToday(ctx); if (m.role_id === i.role_id) throw fieldError('role_id', 'This is already the main role.'); if (i.ends_on && i.ends_on < (i.starts_on ?? today)) throw fieldError('ends_on', 'End date cannot be earlier than the start date.'); if (i.ends_on && i.ends_on < today) throw fieldError('ends_on', 'End date: choose today or a later day.');
    const role = await assertMayGrantRole(ctx, i.role_id); if (limitsOf(m) || limitsOf(role)) throw badRequest('A trainee or an auditor holds one role only.');
    await query(`insert into staff_role (agency_id, user_id, role_id, starts_on, ends_on, added_by, created_at) values ($1,$2,$3,$4,$5,$6,$7) on conflict (agency_id, user_id, role_id) do update set starts_on = excluded.starts_on, ends_on = excluded.ends_on, added_by = excluded.added_by`, [ctx.agency.id, i.user_id, i.role_id, i.starts_on ?? null, i.ends_on ?? null, ctx.user.id, now()]);
    await log(ctx, i.user_id, m.name, `Added role ${role.name}`, { role: { from: null, to: role.name }, ...(i.starts_on ? { starts_on: { from: null, to: i.starts_on } } : {}), ...(i.ends_on ? { ends_on: { from: null, to: i.ends_on } } : {}) }); await settleDuties(ctx, i.user_id); return { ok: true };
  },
});
defineAction({
  name: 'remove_staff_role', title: 'Remove an additional role', effect: 'final', permission: ['setup.users', 'setup.roles'], description: 'Takes one additional role away from a staff member. Their main role stays.', input: z.object({ user_id: PERSON, role_id: z.uuid('Role is required.').describe('The additional role.') }),
  run: async (ctx, i) => {
    const m = await personOf(ctx, i.user_id); const [had] = await query<{ name: string }>(`select r.name from staff_role s join role r on r.id = s.role_id where s.agency_id = $1 and s.user_id = $2 and s.role_id = $3`, [ctx.agency.id, i.user_id, i.role_id]); if (!had) throw notFound('Role');
    if (m.status === 'active' && !(await adminsOf(ctx.agency.id, i.user_id)).length && !(await query(`select 1 from role where id = $1 and permissions @> array['setup.users', 'setup.roles']`, [m.role_id])).length) throw badRequest('This is the only person who can manage users and roles. Give that access to someone else first.');
    await query(`delete from staff_role where agency_id = $1 and user_id = $2 and role_id = $3`, [ctx.agency.id, i.user_id, i.role_id]); await log(ctx, i.user_id, m.name, `Removed role ${had.name}`, { role: { from: had.name, to: null } }); await settleDuties(ctx, i.user_id); return { ok: true };
  },
});
defineAction({
  name: 'set_access_end', title: 'Set the day access ends', effect: 'final', permission: ['setup.users'], description: 'Sets or clears the last day on which a staff member can sign in, for example the end of a placement, an audit or a consulting contract. Their access then ends by itself.', input: z.object({ user_id: PERSON, ends_on: DAY('The last day of access, or empty for no end.') }),
  run: async (ctx, i) => {
    if (i.user_id === ctx.user.id) throw forbidden('Someone else must set the end of your own access.'); const m = await personOf(ctx, i.user_id); if (!i.ends_on && limitsOf(m)) throw fieldError('ends_on', 'A trainee or an auditor needs a last day of access.'); if (i.ends_on && i.ends_on < agencyToday(ctx)) throw fieldError('ends_on', 'Access ends: choose today or a later day.');
    if (i.ends_on && !(await adminsOf(ctx.agency.id, i.user_id)).length) throw conflict('This is the only person who can manage users and roles. Give that access to someone else first.');
    await query(`update membership set access_ends_on = $3, updated_at = $4 where agency_id = $1 and user_id = $2`, [ctx.agency.id, i.user_id, i.ends_on ?? null, now()]); await log(ctx, i.user_id, m.name, i.ends_on ? 'Set the day access ends' : 'Removed the day access ends', { access_ends_on: { from: m.access_ends_on, to: i.ends_on ?? null } }); return { ok: true };
  },
});

// ---------- Every hour ----------
const SOON = 7;
/** Ends what has passed its last day and tells the person and the administrators, a week before and on the day. An expired license ends nothing: it only warns. */
export async function endDatedAccess(agencyId: string, today: string): Promise<{ ended: number; told: number }> {
  let ended = 0; let told = 0; const tellAdmins = async (not: string, title: string, link: string) => { await notifyUsers(agencyId, await adminsOf(agencyId, not), { kind: 'info', title, link }); };
  const people = await query<{ user_id: string; name: string; email: string; ends: string }>(`select m.user_id, u.name, u.email, x.ends::text as ends from membership m join "user" u on u.id = m.user_id join role r on r.id = m.role_id left join o_staff_profile p on p.agency_id = m.agency_id and p.user_id = m.user_id and p.deleted_at is null
      cross join lateral (select least(m.access_ends_on, p.end_date) as ends) x where m.agency_id = $1 and m.status in ('active', 'invited') and x.ends <= $2::date`, [agencyId, addDays(today, SOON)]);
  for (const p of people) {
    const link = `/workforce/staff/${p.user_id}?tab=access`;
    if (p.ends < today) {
      await endAccess(agencyId, p.user_id, null); ended++; await audit({ agencyId, userId: null, userName: 'SupportSync', action: 'setup', object: 'user', recordId: p.user_id, recordLabel: p.name, summary: `Access ended on its last day, ${usDay(p.ends)}` });
      await tellAdmins(p.user_id, `The access of ${p.name} ended`, link); await staffNotice(agencyId, p, 'Your access has ended').catch(logFailure('Notice about the end of access'));
    } else if (await once(agencyId, `access:${p.user_id}:${p.ends}`)) { told++; await notifyUsers(agencyId, [p.user_id], { kind: 'info', title: `Your access ends on ${usDay(p.ends)}`, body: 'Ask your administrator if you need it longer.' }); await tellAdmins(p.user_id, `The access of ${p.name} ends on ${usDay(p.ends)}`, link); }
  }
  for (const r of await query<{ id: string; user_id: string; name: string; role: string; ends_on: string }>(`select s.id, s.user_id, u.name, r.name as role, s.ends_on::text as ends_on from staff_role s join "user" u on u.id = s.user_id join role r on r.id = s.role_id where s.agency_id = $1 and s.ends_on < $2::date`, [agencyId, today])) {
    await query(`delete from staff_role where id = $1`, [r.id]); ended++; await audit({ agencyId, userId: null, userName: 'SupportSync', action: 'setup', object: 'user', recordId: r.user_id, recordLabel: r.name, summary: `Role ${r.role} ended on its last day, ${usDay(r.ends_on)}`, changes: { role: { from: r.role, to: null } } });
    await notifyUsers(agencyId, [r.user_id], { kind: 'info', title: `Your role ${r.role} has ended` }); await tellAdmins(r.user_id, `The role ${r.role} of ${r.name} has ended`, `/workforce/staff/${r.user_id}?tab=access`);
  }
  // A place on a care team that has ended opens the case no longer (care-access.ts). No member and no case is named.
  for (const c of await query<{ id: string; user_id: string; name: string; ends: string }>(`select c.id, c.user_id, u.name, c.end_date::text as ends from o_care_team_member c join membership m on m.agency_id = c.agency_id and m.user_id = c.user_id and m.status = 'active' join "user" u on u.id = c.user_id where c.agency_id = $1 and c.deleted_at is null and c.end_date < $2::date and c.end_date >= $2::date - 7`, [agencyId, today]))
    if (await once(agencyId, `care_team:${c.id}:${c.ends}`)) { told++; await notifyUsers(agencyId, [c.user_id], { kind: 'info', title: 'Your place on a care team has ended', body: 'You no longer open the case through it.' }); await tellAdmins(c.user_id, `A care team place of ${c.name} has ended`, `/workforce/staff/${c.user_id}`); }
  return { ended, told };
}
