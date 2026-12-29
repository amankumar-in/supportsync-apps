// A staff member's access: adding a person (their details, role and invitation in one step), the invitation itself,
// and what the Access tab of a staff profile shows. The staff record exists from the moment a person is added, so
// they can be screened, credentialed and assigned training before their first day; the invitation only lets them in.
//
//   invited      added, has not accepted the invitation yet: a staff record, no way in
//   active       may sign in
//   deactivated  may not sign in; records and history stay
import { settleDuties } from './duties.js';
import { button, hello, small, text } from '../messaging/mail.js';
import { waysOf } from '../../auth/devices.js';
import { passwordProblem } from '../../auth/passwords.js';
import { fieldError } from '../../platform/actions.js';
import { randomBytes } from 'node:crypto';
import { auth } from '../../auth/auth.js';
import { atOnce, query, queryAs } from '../../db/client.js';
import { inAgency } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import { assertRoleInUse } from '../clinical/trainees.js';
import { assertCan, type Ctx } from '../../lib/context.js';
import { agencyToday } from '../../lib/agency-date.js';
import { badRequest, conflict, fieldErrors, forbidden, notFound, logFailure } from '../../lib/errors.js';
import { audit } from '../../platform/audit.js';
import { createRecord, picklistOptions, updateRecord } from '../../platform/engine.js';
import { limitsOf } from '../../platform/staff-roles.js';
import { ensurePersonalCalendar, publicBaseUrl } from '../scheduling/access.js';
import { queueOutbox } from '../scheduling/tables.js';
import { ensureProfiles } from './identity.js';
import { INTERNAL } from './objects-people.js';

const INVITATION_DAYS = 7;
const isZone = (z: string): boolean => { try { new Intl.DateTimeFormat('en-US', { timeZone: z }); return true; } catch { return false; } };
const own = (values: Record<string, unknown>) => ({ ...values, [INTERNAL]: true });
const SYS = { system: true } as const;

/**
 * A role that can do something the person giving it cannot (an administrator role given by someone who only adds
 * staff) needs the permission to manage roles. Otherwise anyone who may invite could make themselves an administrator.
 */
export async function assertMayGrantRole(ctx: Ctx, roleId: string): Promise<{ id: string; name: string; key: string; based_on: string | null }> {
  const [role] = await query<{ id: string; name: string; key: string; based_on: string | null; permissions: string[] }>(`select id, name, key, based_on, permissions from role where id = $1 and agency_id = $2 and retired_at is null`, [roleId, ctx.agency.id]);
  if (!role) throw badRequest('Select a role.'); await assertRoleInUse(ctx, roleId);
  if (!ctx.can('setup.roles') && role.permissions.some((p) => !ctx.can(p))) throw forbidden(`The ${role.name} role has permissions you do not have. Someone who can manage roles must assign it.`);
  return role;
}

async function newInvitation(ctx: Ctx, email: string, name: string, roleId: string) {
  const at = now();
  await query(`update invitation set revoked_at = $3 where agency_id = $1 and email = $2 and accepted_at is null and revoked_at is null`, [ctx.agency.id, email, at]);
  const [row] = await query<{ id: string; token: string; expires_at: string }>(
    `insert into invitation (agency_id, email, name, role_id, token, invited_by, expires_at, created_at) values ($1,$2,$3,$4,$5,$6,$7,$8) returning id, token, expires_at`,
    [ctx.agency.id, email, name, roleId, randomBytes(32).toString('base64url'), ctx.user.id, new Date(at.getTime() + INVITATION_DAYS * 86400_000), at]);
  const [person] = await queryAs<{ id: string }>('sign-in', `select id from "user" where email = $1`, [email]);
  // The email names no role and no work of the agency, and says that the code comes another way.
  await queueOutbox({ agencyId: ctx.agency.id, channel: 'email', to: email, kind: 'staff_invitation', meta: { staff: true, product: true }, at, subject: `${ctx.user.name} invited you to SupportSync`,
    body: { lang: 'en', title: `Join ${ctx.agency.name} on SupportSync`, preview: 'Set up your account to get started.', blocks: [hello(name.split(' ')[0]), text(`${ctx.user.name} invited you to join ${ctx.agency.name} on SupportSync. Set up your account to get started.`), button('Set up your account', `${publicBaseUrl()}/invite/${row!.token}`, true),
      text('You’ll be asked for a code. Your administrator will give it to you in person or by phone.'), small(`This invitation is for ${email} and expires in ${INVITATION_DAYS}\u00a0days.`)] } });
  return { ...row!, code: person ? await joinCode(ctx, person.id) : null };
}

/** The one-time code beside an invitation: handed over in person or by phone, never written into the email with the link. */
const joinCode = async (ctx: Ctx, userId: string): Promise<string> => (await import('../portal/recovery.js')).newCode(userId, ctx.agency.id, 'join', ctx.user.name, null);
export const IDENTITY_CHECKS = ['in_person', 'video_with_colleague'] as const;
/** A new code for somebody who has not joined yet; the link stays. */
export async function newJoinCode(ctx: Ctx, userId: string): Promise<{ code: string; hours: number }> {
  assertCan(ctx, 'setup.users'); const account = await accountOf(ctx, userId); if (account.status !== 'invited') throw badRequest('This person has joined already.'); await assertMayGrantRole(ctx, account.role_id);
  const code = await joinCode(ctx, userId); await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', object: 'user', recordId: userId, recordLabel: account.name, summary: `Created a new enrollment code for ${account.name}`, ip: ctx.ip });
  return { code, hours: 72 };
}
/** For somebody who lost their password or authenticator: who they are is checked first, and never by themselves. */
export async function recoveryCode(ctx: Ctx, target: { user_id: string; name: string; role_id: string }, check: (typeof IDENTITY_CHECKS)[number]): Promise<{ code: string; hours: number }> {
  if (target.user_id === ctx.user.id) throw badRequest('Another administrator must do this for you.'); await assertMayGrantRole(ctx, target.role_id);
  const code = await (await import('../portal/recovery.js')).newCode(target.user_id, ctx.agency.id, 'admin', ctx.user.name, check);
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', object: 'user', recordId: target.user_id, recordLabel: target.name, summary: `Created a recovery code for ${target.name} after checking who they are ${check === 'in_person' ? 'in person' : 'on a video call with a colleague'}`, ip: ctx.ip });
  return { code, hours: 72 };
}

/** Somebody in training, or an auditor from outside, comes for a time and under a named person: without both dates and that person the account is not saved (PLAT-064). */
const DATED = { start_date: 'Start date is required for a trainee or an auditor.', access_ends_on: 'Last day of access is required for a trainee or an auditor.', supervisor_id: 'A supervisor or approver is required for a trainee or an auditor.' } as const;
export function assertDated(role: { key: string; based_on: string | null }, facts: Partial<Record<keyof typeof DATED, string | null>>): void {
  if (!limitsOf(role)) return; const missing = (Object.keys(DATED) as Array<keyof typeof DATED>).filter((k) => !facts[k]); if (missing.length) throw fieldErrors(DATED[missing[0]!], missing.map((k) => ({ path: k, message: DATED[k] })));
}
/** The same for people who are here already and get such a role. */
export async function assertDatedPeople(agencyId: string, userIds: string[], role: { key: string; based_on: string | null }): Promise<void> {
  if (!limitsOf(role)) return; const lacking = await query<{ name: string }>(`select u.name from membership m join "user" u on u.id = m.user_id left join o_staff_profile p on p.agency_id = m.agency_id and p.user_id = m.user_id and p.deleted_at is null
    where m.agency_id = $1 and m.user_id = any($2::text[]) and (m.access_ends_on is null or p.start_date is null or p.supervisor_id is null) order by u.name`, [agencyId, userIds]);
  if (lacking.length) throw badRequest(`A trainee or an auditor needs a start date, a last day of access and a supervisor or approver. Set them first for ${lacking.map((p) => p.name).join(', ')}.`);
}

export interface NewStaff {
  /** Roles beside the main one. */ moreRoleIds?: string[]; /** The last day they can sign in. */ access_ends_on?: string | null; /** Where they work, for their calendar; without it the agency's. */ time_zone?: string | null; /** Their own number, on the personal contact that HR and the person see. */ mobile_phone?: string | null;
  license?: { license_type: string; identifier?: string | null; state?: string | null; expiry_date?: string | null } | null;
  name: string; email: string; roleId: string; teamId?: string | null; programIds?: string[];
  profile?: { legal_name?: string | null; job_title?: string | null; department?: string | null; employment_type?: string | null; supervisor_id?: string | null; start_date?: string | null; work_phone?: string | null; credential_suffix?: string | null; npi?: string | null; staff_classification?: string | null; site_id?: string | null; is_external?: boolean; external_organization?: string | null };
}

export async function addStaffMember(ctx: Ctx, input: NewStaff) {
  assertCan(ctx, 'setup.users');
  const email = input.email.trim().toLowerCase();
  const name = input.name.trim();
  const role = await assertMayGrantRole(ctx, input.roleId);
  if (input.teamId && !(await query(`select 1 from team where id = $1 and agency_id = $2`, [input.teamId, ctx.agency.id])).length) throw badRequest('Select a team.');
  if (input.profile?.is_external && !input.profile.external_organization?.trim()) throw badRequest('Organization is required for an external person.');
  const [existing] = await query<{ user_id: string; status: string }>(`select m.user_id, m.status from membership m join "user" u on u.id = m.user_id where m.agency_id = $1 and u.email = $2`, [ctx.agency.id, email]);
  if (existing) throw conflict(existing.status === 'deactivated' ? 'This email belongs to an inactive staff member. Open their staff record and restore access on the Access tab.' : 'This email already belongs to a staff member.');
  assertDated(role, { start_date: input.profile?.start_date, supervisor_id: input.profile?.supervisor_id, access_ends_on: input.access_ends_on });
  if (input.access_ends_on && input.access_ends_on < (input.profile?.start_date ?? agencyToday(ctx))) throw fieldError('access_ends_on', 'Last day of access cannot be before the start date.');
  if (input.time_zone && !isZone(input.time_zone)) throw fieldError('time_zone', 'Choose a time zone.');
  if (input.profile?.supervisor_id && !(await query(`select 1 from membership where agency_id = $1 and user_id = $2 and status <> 'deactivated'`, [ctx.agency.id, input.profile.supervisor_id])).length) throw fieldError('supervisor_id', 'Choose a current staff member.');
  const more = [...new Set(input.moreRoleIds ?? [])].filter((id) => id !== role.id); if (more.length && !ctx.can('setup.roles')) throw forbidden('Someone who can manage roles must add further roles.');
  for (const id of more) { const other = await assertMayGrantRole(ctx, id); if (limitsOf(role) || limitsOf(other)) throw fieldError('moreRoleIds', 'A trainee or an auditor holds one role only.'); }
  let [user] = await queryAs<{ id: string }>('sign-in', `select id from "user" where email = $1`, [email]);
  if (!user) {
    const created = await (await auth.$context).internalAdapter.createUser({ name, email, emailVerified: false }, { method: 'email-password' });
    user = { id: created.id };
  }
  // The whole person or nothing of them: a detail refused late (a phone number, a license) leaves the dialog able to save again.
  return atOnce(async () => {
    const programs = input.programIds?.length ? (await query<{ id: string }>(`select id from o_program where agency_id = $1 and id = any($2::uuid[]) and deleted_at is null`, [ctx.agency.id, input.programIds])).map((p) => p.id) : [];
    const at = now();
    await query(`insert into membership (agency_id, user_id, role_id, team_id, status, access_ends_on, created_at, updated_at) values ($1,$2,$3,$4,'invited',$6,$5,$5)`, [ctx.agency.id, user.id, role.id, input.teamId ?? null, at, input.access_ends_on ?? null]);
    const { is_external: external, external_organization: organization, ...details } = input.profile ?? {};
      await createRecord(ctx, 'staff_profile', own({ ...details, user_id: user.id, status: 'active', is_external: Boolean(external), external_organization: external ? organization : null, ...(programs.length ? { program_ids: programs } : {}) }), SYS);
    for (const id of more) await query(`insert into staff_role (agency_id, user_id, role_id, added_by, created_at) values ($1,$2,$3,$4,$5) on conflict do nothing`, [ctx.agency.id, user.id, id, ctx.user.id, at]);
    if (input.mobile_phone && !(await query(`select 1 from o_staff_personal_contact where agency_id = $1 and user_id = $2 and deleted_at is null`, [ctx.agency.id, user.id])).length) await createRecord(ctx, 'staff_personal_contact', { user_id: user.id, mobile_phone: input.mobile_phone }, SYS);
    if (input.license?.license_type) { const kind = (await picklistOptions(ctx.agency.id, 'wf_override_license')).find((o) => o.value === input.license!.license_type)?.label ?? 'Professional license'; await createRecord(ctx, 'staff_credential', own({ subject: 'staff', user_id: user.id, type: 'professional_license', name: kind, ...input.license }), SYS); }
    if (input.time_zone && input.time_zone !== ctx.agency.timezone) await ensurePersonalCalendar(ctx, user.id, input.time_zone);
    await settleDuties(ctx, user.id);
    const invitation = await newInvitation(ctx, email, name, role.id);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', object: 'user', recordId: user.id, recordLabel: name, summary: `Added ${name}${external ? ' (external)' : ''} as ${role.name} and created an invitation`, ip: ctx.ip });
    return { ...invitation, user_id: user.id };
  });
}

async function accountOf(ctx: Ctx, userId: string) {
  const [row] = await query<{ id: string; user_id: string; name: string; email: string; status: string; role_id: string; role_name: string; team_id: string | null; two_factor: boolean; created_at: string }>(
    `select m.id, m.user_id, u.name, u.email, m.status, m.role_id, r.name as role_name, m.team_id, coalesce(u.two_factor_enabled, false) as two_factor, m.created_at
       from membership m join "user" u on u.id = m.user_id join role r on r.id = m.role_id where m.agency_id = $1 and m.user_id = $2`, [ctx.agency.id, userId]);
  if (!row) throw notFound('Staff member');
  return row;
}

/** True when the person was invited and never accepted, so their access cannot simply be switched on. */
export async function neverJoined(agencyId: string, email: string): Promise<boolean> {
  const [row] = await query<{ invited: number; accepted: number }>(`select count(*)::int as invited, count(accepted_at)::int as accepted from invitation where agency_id = $1 and email = $2`, [agencyId, email]);
  return row!.invited > 0 && row!.accepted === 0;
}

export async function staffAccess(ctx: Ctx, userId: string) {
  assertCan(ctx, 'setup.users');
  const account = await accountOf(ctx, userId);
  const [open] = await query<{ id: string; token: string; expires_at: string; created_at: string; invited_by: string | null }>(
    `select i.id, i.token, i.expires_at, i.created_at, u.name as invited_by from invitation i left join "user" u on u.id = i.invited_by where i.agency_id = $1 and i.email = $2 and i.accepted_at is null and i.revoked_at is null order by i.created_at desc limit 1`, [ctx.agency.id, account.email]);
  const [accepted] = await query<{ accepted_at: string }>(`select accepted_at from invitation where agency_id = $1 and email = $2 and accepted_at is not null order by accepted_at desc limit 1`, [ctx.agency.id, account.email]);
  const [seen] = await queryAs<{ at: string | null }>('sign-in', `select max(updated_at) as at from session where user_id = $1`, [userId]);
  const [places] = await query<{ site_id: string | null; site: string | null; program_ids: string[] | null; programs: string[]; limit_program_ids: string[] | null; limit_counties: string[] | null; limit_site_ids: string[] | null; limit_programs: string[]; limit_sites: string[] }>(`select p.site_id, s.name as site, p.program_ids, p.limit_program_ids, p.limit_counties, p.limit_site_ids, array(select g.name from o_program g where g.agency_id = p.agency_id and g.deleted_at is null and p.limit_program_ids ? g.id::text order by g.name) as limit_programs, array(select t.name from o_site t where t.agency_id = p.agency_id and t.deleted_at is null and p.limit_site_ids ? t.id::text order by t.name) as limit_sites, array(select g.name from o_program g where g.agency_id = p.agency_id and g.deleted_at is null and p.program_ids ? g.id::text order by g.name) as programs
    from o_staff_profile p left join o_site s on s.id = p.site_id and s.deleted_at is null where p.agency_id = $1 and p.user_id = $2 and p.deleted_at is null`, [ctx.agency.id, userId]);
  return {
    site_id: places?.site ? places.site_id : null, site: places?.site ?? null, program_ids: places?.program_ids ?? [], programs: places?.programs ?? [], can_change_places: ctx.can('workforce.manage'),
    limit_program_ids: places?.limit_program_ids ?? [], limit_counties: places?.limit_counties ?? [], limit_site_ids: places?.limit_site_ids ?? [], limit_programs: places?.limit_programs ?? [], limit_sites: places?.limit_sites ?? [],
    membership_id: account.id, user_id: userId, name: account.name, email: account.email, status: account.status, role_id: account.role_id, role_name: account.role_name, team_id: account.team_id, passkeys: (await waysOf(userId)).passkeys, two_factor: account.two_factor, added_at: account.created_at,
    last_active: seen?.at ?? null, joined_at: accepted?.accepted_at ?? null, never_joined: await neverJoined(ctx.agency.id, account.email), self: userId === ctx.user.id, can_change_role: ctx.can('setup.roles'),
    invitation: open ? { ...open, expired: new Date(open.expires_at) < now() } : null,
  };
}

/** A new link for someone who has not joined: the first one expired, was lost or was cancelled. The earlier link stops working. */
export async function renewInvitation(ctx: Ctx, userId: string) {
  assertCan(ctx, 'setup.users');
  const account = await accountOf(ctx, userId);
  if (account.status === 'active') throw badRequest('This person already has access.');
  if (!(await neverJoined(ctx.agency.id, account.email))) throw badRequest('This person has joined before. Activate their access.');
  await assertMayGrantRole(ctx, account.role_id);
  await query(`update membership set status = 'invited', updated_at = $2 where id = $1`, [account.id, now()]);
  const invitation = await newInvitation(ctx, account.email, account.name, account.role_id);
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', object: 'user', recordId: userId, recordLabel: account.name, summary: `Created a new invitation for ${account.name}`, ip: ctx.ip });
  return invitation;
}

export async function cancelInvitation(ctx: Ctx, where: { userId?: string; invitationId?: string }) {
  assertCan(ctx, 'setup.users');
  const [invitation] = await query<{ id: string; email: string; name: string }>(
    `select i.id, i.email, i.name from invitation i where i.agency_id = $1 and i.accepted_at is null and i.revoked_at is null and (i.id::text = $2 or i.email = (select email from "user" where id = $3)) order by i.created_at desc limit 1`,
    [ctx.agency.id, where.invitationId ?? null, where.userId ?? null]);
  if (!invitation) throw notFound('Invitation');
  await query(`update invitation set revoked_at = $3 where agency_id = $1 and email = $2 and accepted_at is null and revoked_at is null`, [ctx.agency.id, invitation.email, now()]);
  await query(`update membership m set status = 'deactivated', updated_at = $3 from "user" u where m.agency_id = $1 and u.id = m.user_id and u.email = $2 and m.status = 'invited'`, [ctx.agency.id, invitation.email, now()]);
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', object: 'user', recordLabel: invitation.name, summary: `Canceled the invitation for ${invitation.name}`, ip: ctx.ip });
}

/** The sign-in email can be corrected only until the person joins; after that it is theirs. */
export async function correctEmail(ctx: Ctx, userId: string, next: string): Promise<void> {
  assertCan(ctx, 'setup.users');
  const account = await accountOf(ctx, userId);
  const email = next.trim().toLowerCase();
  if (email === account.email) return;
  if (!(await neverJoined(ctx.agency.id, account.email))) throw badRequest('This person has joined, so you can no longer change their sign-in email here.');
  if ((await queryAs('sign-in', `select 1 from membership where user_id = $1 and agency_id <> $2`, [userId, ctx.agency.id])).length || (await queryAs('sign-in', `select 1 from account where user_id = $1`, [userId])).length) throw badRequest('This email is already used to sign in elsewhere, so it cannot be changed here.');
  if ((await queryAs('sign-in', `select 1 from "user" where email = $1`, [email])).length) throw conflict('Another person already uses this email.');
  await query(`update "user" set email = $2, updated_at = $3 where id = $1`, [userId, email, now()]);
  await query(`update invitation set email = $3 where agency_id = $1 and email = $2`, [ctx.agency.id, account.email, email]);
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', object: 'user', recordId: userId, recordLabel: account.name, summary: `Changed the sign-in email of ${account.name} before they joined`, ip: ctx.ip });
}

interface OpenInvitation { id: string; email: string; name: string; agency_id: string; role_id: string; expires_at: string; accepted_at: string | null; revoked_at: string | null }

/** Whether this email can already sign in (with this product, in any agency). */
const hasPassword = async (email: string) => (await queryAs('sign-in', `select 1 from account a join "user" u on u.id = a.user_id where u.email = $1`, [email])).length > 0;

export async function readInvitation(token: string) {
  const [row] = await query<OpenInvitation & { agency: string; role: string; ours: boolean }>(
    `select i.*, a.name as agency, coalesce(a.settings->'platform'->>'company' = 'true', false) as ours, r.name as role from invitation i join agency a on a.id = i.agency_id
       left join "user" u on u.email = i.email left join membership m on m.agency_id = i.agency_id and m.user_id = u.id
       join role r on r.id = coalesce(m.role_id, i.role_id) where i.token = $1`, [token]);
  if (!row || row.revoked_at || row.accepted_at || new Date(row.expires_at) < now()) throw notFound('Invitation');
  // An agency's first administrator has nobody inside it to ask: SupportSync reads them the code.
  const [someone] = await query(`select 1 from membership where agency_id = $1 and status = 'active' limit 1`, [row.agency_id]);
  return { email: row.email, name: row.name, agency: row.agency, role: row.role, first: !someone, /** An Operator of SupportSync: they join the console, and no agency. */ console: row.ours, hasAccount: await hasPassword(row.email) };
}

/** Somebody the agency added joins by signing in through the agency's own identity provider: it vouches for the person in place of the code and the password. False without an open invitation. */
export async function joinWithSso(agencyId: string, userId: string, email: string): Promise<boolean> {
  const [inv] = await query<OpenInvitation>(`update invitation set accepted_at = $3 where agency_id = $1 and lower(email) = lower($2) and accepted_at is null and revoked_at is null and expires_at >= $3 returning *`, [agencyId, email, now()]); if (!inv) return false;
  await joined(inv, { id: userId, name: inv.name }, 'Accepted the invitation by signing in through the agency’s identity provider'); return true;
}
/** What follows from an invitation that was accepted. The role is the one on the person's account, which may have changed since the invitation was made. */
async function joined(inv: OpenInvitation, user: { id: string; name: string }, summary: string): Promise<void> {
  const at = now(); await queryAs('member-website', `update portal_recovery set used_at = $2 where user_id = $1 and channel = 'join' and used_at is null`, [user.id, at]);
  await query(`insert into membership (agency_id, user_id, role_id, created_at, updated_at) values ($1,$2,$3,$4,$4) on conflict (agency_id, user_id) do update set status = 'active', updated_at = excluded.updated_at`, [inv.agency_id, user.id, inv.role_id, at]);
  await ensureProfiles(inv.agency_id); await audit({ agencyId: inv.agency_id, userId: user.id, userName: user.name, action: 'setup', object: 'user', recordId: user.id, summary });
  await (await import('./service.js')).syncAssignments(await (await import('../workflow/store.js')).systemCtx(inv.agency_id), user.id).catch(logFailure('Assigning the training of a new person'));
  await (await import('./clearance-actions.js')).tellIfNotCleared(inv.agency_id, user.id).catch(logFailure('Telling who can clear a new person'));
}

export async function acceptInvitation(token: string, input: { name?: string; password?: string; code?: string }) {
  const [found] = await query<OpenInvitation>(`select * from invitation where token = $1`, [token]);
  if (!found || found.revoked_at || found.accepted_at || new Date(found.expires_at) < now()) throw notFound('Invitation');
  const signsInAlready = await hasPassword(found.email);
  if (!signsInAlready && !input.password) throw badRequest('Password is required.');
  if (!signsInAlready) { const why = await passwordProblem(input.password!, { name: input.name ?? found.name, email: found.email, agencyId: found.agency_id }); if (why) throw fieldError('password', why); }
  // The link alone activates nothing. Asked last, so that a refused password costs no try.
  const [invited] = await queryAs<{ id: string }>('sign-in', `select id from "user" where email = $1`, [found.email]); const { checkCode } = await import('../portal/recovery.js');
  // An Operator sets their first password with SupportSync's own invitation. An agency's works after that, with the sign-in the person has by then.
  if (!signsInAlready && invited && (await queryAs('sign-in', `select 1 from platform_admin where user_id = $1 and not exists (select 1 from agency where id = $2 and settings->'platform'->>'company' = 'true')`, [invited.id, found.agency_id])).length) throw forbidden('Accept the invitation from SupportSync first. This one works after that.');
  if (!input.code?.trim()) throw fieldError('code', 'Enrollment code is required.');
  if (!invited || !(await checkCode(invited.id, input.code, ['join']))) throw fieldError('code', (await query(`select 1 from membership where agency_id = $1 and status = 'active' limit 1`, [found.agency_id])).length ? 'That code did not work. Ask your administrator for a new one.' : 'That code did not work. Ask SupportSync for a new one.');
  // Claimed first, in one statement: two clicks on the same link cannot both go through.
  const at = now();
  const [inv] = await query<OpenInvitation>(`update invitation set accepted_at = $2 where id = $1 and accepted_at is null and revoked_at is null returning *`, [found.id, at]);
  if (!inv) throw notFound('Invitation');
  let [user] = await queryAs<{ id: string; name: string }>('sign-in', `select id, name from "user" where email = $1`, [inv.email]);
  try {
    const signIn = await auth.$context;
    if (!user) { const created = await signIn.internalAdapter.createUser({ name: input.name ?? inv.name, email: inv.email, emailVerified: false }, { method: 'email-password' }); user = { id: created.id, name: created.name }; }
    if (!signsInAlready) {
      await signIn.internalAdapter.createAccount({ userId: user.id, providerId: 'credential', accountId: user.id, password: await signIn.password.hash(input.password!) });
      if (input.name && input.name.trim() !== user.name) await queryAs('sign-in', `update "user" set name = $2, updated_at = $3 where id = $1`, [user.id, input.name.trim(), at]);
    }
  } catch (error) {
    await query(`update invitation set accepted_at = null where id = $1`, [inv.id]);
    throw error;
  }
  await joined(inv, { id: user.id, name: input.name ?? user.name }, 'Accepted invitation');
  return { ok: true, email: inv.email, agencyId: inv.agency_id };
}

/** Changes facts on a person's staff profile from another screen (Admin, or their own settings), with its history. */
export async function saveStaffFacts(ctx: Ctx, userId: string, facts: Record<string, unknown>): Promise<void> {
  const patch = Object.fromEntries(Object.entries(facts).filter(([, v]) => v !== undefined));
  if (!Object.keys(patch).length) return;
  await ensureProfiles(ctx.agency.id);
  const [profile] = await query<{ id: string }>(`select id from o_staff_profile where agency_id = $1 and user_id = $2 and deleted_at is null`, [ctx.agency.id, userId]);
  if (!profile) throw notFound('Staff profile');
  await updateRecord(ctx, 'staff_profile', profile.id, own(patch), SYS);
}

/** Invitations made before adding a person created their staff record: the record is made now. Runs at start-up. */
export async function adoptOpenInvitations(): Promise<number> {
  const open = await query<OpenInvitation>(
    `select distinct on (i.agency_id, i.email) i.* from invitation i where i.accepted_at is null and i.revoked_at is null and i.expires_at > $1
        and not exists (select 1 from membership m join "user" u on u.id = m.user_id where m.agency_id = i.agency_id and u.email = i.email) order by i.agency_id, i.email, i.created_at desc`, [now()]);
  for (const inv of open) await inAgency(inv.agency_id, async () => {
    let [user] = await queryAs<{ id: string }>('sign-in', `select id from "user" where email = $1`, [inv.email]);
    if (!user) user = { id: (await (await auth.$context).internalAdapter.createUser({ name: inv.name, email: inv.email, emailVerified: false }, { method: 'email-password' })).id };
    await query(`insert into membership (agency_id, user_id, role_id, status, created_at, updated_at) values ($1,$2,$3,'invited',$4,$4) on conflict do nothing`, [inv.agency_id, user.id, inv.role_id, now()]);
    await ensureProfiles(inv.agency_id);
  });
  return open.length;
}
