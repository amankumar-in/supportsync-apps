// Setup: the agency's own details, people, roles, teams and everything an agency can customise
// (fields, dropdown lists, page layouts), plus the audit trail and notifications.
import { isCompanyAgency } from '../modules/platform-console/holdings.js';
import { hasRole } from '../platform/by-role.js';
import { assertClean } from '../modules/documents/storage.js';
import { typedKey } from '../lib/typed-key.js';
import { settingWords } from '../lib/words.js';
import { NOTICE_FILTERS, noticeList, unreadNotices } from '../modules/messaging/notice-list.js';
import { auditLogRoutes } from '../modules/security/audit-log.js';
import { handOverLink } from '../auth/held-link.js';
import { emailStaysIn } from '../modules/messaging/sender.js';
import { placesOf } from '../auth/places.js';
import { assertRoleInUse, traineesOn } from '../modules/clinical/trainees.js';
import '../modules/home/waiting.js';
import '../modules/casework/auth-actions.js';
import '../modules/casework/renewal-rules.js';
import { assertDatedPeople, IDENTITY_CHECKS, recoveryCode, acceptInvitation, addStaffMember, cancelInvitation, correctEmail, neverJoined, readInvitation, saveStaffFacts } from '../modules/workforce/access.js';
import { myWork } from '../modules/casework/my-work.js';
import { agencyTotals, seesAgencyTotals } from '../modules/home/agency-totals.js';
import { supervisorDashboard } from '../modules/casework/supervisor.js';
import { recheckWhere } from '../modules/billing/lines.js';
import { confirmedByPasskey, devicesOf, removeDevice, factOf, onlyFor, usedPasskey, waysOf, fromUs, passwordUnlocks } from '../auth/devices.js';
import { doorsOf, stepBefore } from '../auth/doors.js';
import { askAgain, localAdminUsed } from '../auth/sso.js';
import { countryOf, recordSignIn } from '../auth/events.js';
import { idleOn, policyOf, sessionLimitsFor } from '../auth/policy.js';
import { fromServerClock, endAllSessions, liveSessions, lockSession, resetTwoStep, unlockSession } from '../auth/sessions.js';
import { prove, proofWays } from '../modules/portal/step-up.js';
import { publicBaseUrl } from '../modules/scheduling/access.js';
import { randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { fromNodeHeaders } from 'better-auth/node';
import { auth } from '../auth/auth.js';
import { EXPIRY_WARNING_DAYS, forgetPasswordExpiry, lockedUntil, passwordExpires } from '../auth/passwords.js';
import { dayIn } from '../lib/agency-date.js';
import '../modules/security/emergency-access.js';
import '../modules/security/opening-reason.js';
import '../modules/security/single-sign-on.js';
import '../modules/security/program-limit.js';
import '../modules/security/match-access.js';
import '../modules/security/sensitive-records.js';
import '../modules/security/signals.js';
import { hoursFor } from '../modules/security/sign-in.js';
import { query, queryAs } from '../db/client.js';
import { env } from '../env.js';
import { now } from '../lib/clock.js';
import { assertCan, isUuid, requireMember, requireUser, requireUserLocked } from '../lib/context.js';
import { across } from '../db/scope.js';
import { badRequest, forbidden, logFailure, notFound, HttpError } from '../lib/errors.js';
import { assertOneRoleOnly } from '../modules/workforce/leaving.js';
import { locksOf } from '../platform/staff-roles.js';
import { audit } from '../platform/audit.js';
import { tableOf } from '../platform/ddl.js';
import { getRecord, invalidateAgencySetup, resolveObject } from '../platform/engine.js';
import { allPermissionKeys } from '../platform/permissions.js';
import { getObject, slug } from '../platform/registry.js';
import '../modules/setup/applied.js';
import '../modules/setup/history.js';
import { guarded } from '../platform/guardrails.js';
import '../modules/setup/settings-history.js';
import '../modules/setup/defaults.js';
import '../modules/setup/formats.js';
import '../modules/setup/features.js';
import '../modules/setup/hours.js';
import '../modules/setup/items.js';
import '../modules/setup/guardrails.js';
import '../modules/setup/starters.js';
import { setupHomeRoutes } from '../modules/setup/home.js';
import '../modules/platform-console/setup-requests.js';
import { accessDiff, accessNow, applyAgency, checkRole, roleChanged, roleDiff, roleNow, setTeamPeople, teamChanged, teamNow } from '../modules/setup/organization.js';
import { applyPicklist } from '../modules/setup/picklists.js';
import '../modules/setup/fields.js';
import '../modules/setup/record-types.js';
import '../modules/setup/picklist-actions.js';
import '../modules/setup/agency-actions.js';
import '../modules/setup/paper.js';
import '../modules/setup/names.js';
import '../modules/setup/translations.js';
import { type Branding, brandPicture, keepLogo } from '../modules/setup/brand.js';
import { limitTries } from '../lib/tries.js';
// Loaded with the server, so its table is made at start.
import * as closingModule from '../modules/casework/closing.js';


export async function setupRoutes(app: FastifyInstance) {
  // ----- Agency -----
  // The facts, the logo and the letterhead are changed with the action save_agency_profile. This route changes settings only.
  app.patch('/api/setup/agency', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'setup.agency');
    const { settings } = z.object({ settings: z.record(z.string(), z.unknown()) }).parse(request.body);
    // What SupportSync decides about an agency (its kind, its BAA, its package) is changed in the console only.
    // Areas with their own rules for turning on keep their settings behind their own routes.
    for (const key of ['platform', 'entitlements', 'knownObjects', 'roleGrantsVersion', 'knownSpecialPermissions', 'taskRolesKept', 'foster', 'meds', 'prescribing', 'time', 'security', 'assistant', 'contact', 'paper']) delete settings[key];
    if (Object.keys(settings).length) await applyAgency(ctx, 'profile', { settings }, { source: 'change' });
    return { ok: true };
  });
  app.post('/api/setup/agency/logo', async (request) => {
    const ctx = await requireMember(request); assertCan(ctx, 'setup.agency'); const file = await request.file({ limits: { fileSize: 5 * 1024 * 1024 } }); if (!file) throw badRequest('Choose a picture.');
    const data = await file.toBuffer().catch(() => null); if (!data || file.file.truncated) throw badRequest('The picture can be up to 5 MB.'); await assertClean(data); const use = z.enum(['logo', 'icon', 'sign_in']).default('logo').parse((request.query as { use?: string }).use); return keepLogo(ctx.agency.id, data, use);
  });
  // A logo stands on sign-in pages and in emails, so anybody may load it. Its address is made from the picture itself and never changes.
  app.get<{ Params: { file: string } }>('/api/public/brand/:file', async (request, reply) => {
    limitTries(request, 'brand', 300); const sha = /^([0-9a-f]{64})\.(?:png|webp)$/.exec(request.params.file)?.[1]; const data = sha ? await brandPicture(sha) : null; if (!data) throw notFound('Picture');
    return reply.header('content-type', data.mime).header('cache-control', 'public, max-age=31536000, immutable').header('x-content-type-options', 'nosniff').header('cross-origin-resource-policy', 'cross-origin').send(data.bytes);
  });
  // Whose sign-in page this is. The name alone, and the same answer for a name nobody has.
  app.get<{ Querystring: { agency?: string } }>('/api/public/sign-in-face', async (request) => {
    limitTries(request, 'sign-in-face', 30); const slug = String(request.query.agency ?? '').toLowerCase(); const [a] = /^[a-z0-9-]{1,80}$/.test(slug) ? await queryAs<{ name: string; branding: Branding }>('public', `select name, branding from agency where slug = $1 and status <> 'closed'`, [slug]) : [];
    return { agency: a ? { name: a.name, logo: a.branding?.logoUrl || null, logo_named: a.branding?.logoNamed === true, color: a.branding?.primaryColor || null, icon: a.branding?.iconUrl || null, picture: a.branding?.signInUrl || null } : null };
  });

  // A passkey works only at the address it is made for (auth/passkeys.ts): a sign-in page at another address says so and links there.
  app.get('/api/public/passkeys-at', async (request) => { limitTries(request, 'passkeys-at', 120); return { origin: new URL(env.WEB_ORIGINS[0]!).origin }; });

  // The signed-in person's session: also used by the web app to record activity after "Stay signed in".
  app.get('/api/session', async (request) => {
    const user = await requireUser(request);
    const limits = await sessionLimitsFor(user.id); const { maxHours, staff } = limits; return { ok: true, user_id: user.id, idle_minutes: idleOn(limits, request.headers['user-agent']), warn_seconds: limits.warnSeconds, max_hours: maxHours, ends_at: request.staff?.signedInAt ? new Date(fromServerClock(request.staff.signedInAt).getTime() + maxHours * 3_600_000).toISOString() : null, locks: staff, typed_key: typedKey(user.id) };
  });
  // The lock of the screen. The session goes on, nothing is answered until the person proves who they are, and the page keeps what was typed.
  app.post('/api/session/lock', async (request) => { const user = await requireUserLocked(request); if (!(await sessionLimitsFor(user.id)).staff) throw badRequest('Sign out instead.'); await lockSession(request.staff!.sessionId); return { ok: true }; });
  app.get('/api/session/unlock', async (request) => { const user = await requireUserLocked(request); const id = request.staff!.sessionId; const fact = await factOf(id); return { name: user.name, method: usedPasskey(fact) ? 'passkey' : fact.method === 'sso' ? 'sso' : 'password', passkey: (await proofWays(request)).passkey, password: await passwordUnlocks(user.id, id), sso: await askAgain(id) }; });
  /** The step between one sign-in and a place that asks for more (`next`: the page the person was going to): their own passkey, used right there. */
  app.get<{ Querystring: { next?: string } }>('/api/session/confirm', async (request) => {
    const user = await requireUser(request); const id = request.staff!.sessionId; const header = request.headers['x-agency-id']; const { step, ...about } = await stepBefore(user, id, String(request.query.next ?? ''), isUuid(header) ? header : null);
    return { name: user.name, email: user.email, needed: step !== null, step, ...about, passkey: step === 'use' ? (await proofWays(request)).passkey : null, may_add: step === 'add' };
  });
  app.post('/api/session/confirm', async (request) => {
    const user = await requireUser(request); const b = z.object({ passkey: z.looseObject({ id: z.string() }) }).parse(request.body); await prove(request, { passkey: b.passkey }); await confirmedByPasskey(request.staff!.sessionId, user.id, b.passkey.id);
    const from = { ip: request.ip, userAgent: request.headers['user-agent'] ?? null }; await recordSignIn({ email: user.email, userId: user.id, ...from, outcome: 'success', method: 'passkey' }); await localAdminUsed(user.id, 'passkey', from).catch(logFailure('A sign-in past single sign-on could not be told')); return { ok: true };
  });
  app.post('/api/session/unlock', async (request) => {
    const user = await requireUserLocked(request); const b = z.object({ password: z.string().min(1, 'Password is required.').max(200).optional(), passkey: z.record(z.string(), z.unknown()).optional() }).refine((v) => v.password || v.passkey, 'Password is required.').parse(request.body);
    if (!b.passkey && !(await passwordUnlocks(user.id, request.staff!.sessionId))) throw badRequest('Unlock with your passkey.');
    await prove(request, b.passkey ? { passkey: b.passkey } : { password: b.password }); await unlockSession(request.staff!.sessionId); return { ok: true };
  });

  /** Where this account may go: the staff app, the member website, the Operator console. Asked after signing in. */
  app.get('/api/session/places', async (request) => { const user = await requireUser(request); return { places: onlyFor(await factOf(request.staff!.sessionId)) ? ['staff'] : await placesOf(user.id) }; });
  /** The same places one by one and by name, with what each still asks this sign-in for: the choice after signing in and the account menu. */
  app.get('/api/session/doors', async (request) => { const user = await requireUser(request); return { who: { name: user.name, email: user.email }, doors: await doorsOf(user, request.staff!.sessionId) }; });

  // ----- People -----
  app.get('/api/setup/users', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'setup.users');
    const users = await queryAs('sign-in', 
      `select m.id, m.user_id, u.name, u.email, m.status, m.title, m.credentials, m.npi, m.phone, m.languages, m.role_id, r.name as role_name, m.team_id, t.name as team_name, m.supervisor_user_id, s.name as supervisor_name, m.created_at,
              m.staff_classification, m.is_external,
              (select max(se.updated_at) from session se where se.user_id = m.user_id) as last_active
         from staff_account m join "user" u on u.id = m.user_id join role r on r.id = m.role_id left join team t on t.id = m.team_id left join "user" s on s.id = m.supervisor_user_id
        where m.agency_id = $1 order by u.name`,
      [ctx.agency.id],
    );
    const invitations = await query(
      `select i.id, i.email, i.name, i.role_id, r.name as role_name, i.token, i.expires_at, i.created_at from invitation i join role r on r.id = i.role_id where i.agency_id = $1 and i.accepted_at is null and i.revoked_at is null order by i.created_at desc`,
      [ctx.agency.id],
    );
    return { users, invitations };
  });

  app.post('/api/setup/invitations', async (request, reply) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'setup.users');
    const row = await addStaffMember(ctx, z.object({ email: z.email(), name: z.string().min(1).max(120), roleId: z.string().uuid() }).parse(request.body));
    reply.code(201);
    return row;
  });

  app.delete<{ Params: { id: string } }>('/api/setup/invitations/:id', async (request, reply) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'setup.users');
    await cancelInvitation(ctx, { invitationId: request.params.id });
    return reply.code(204).send();
  });

  app.get<{ Params: { token: string } }>('/api/invitations/:token', async (request) => readInvitation(request.params.token));

  app.post<{ Params: { token: string } }>('/api/invitations/:token/accept', async (request) =>
    acceptInvitation(request.params.token, z.object({ name: z.string().min(1).max(120).optional(), password: z.string().min(12, 'Use at least 12 characters.').max(128).optional(), code: z.string().max(20).optional() }).parse(request.body ?? {})));

  // An administrator sends someone a password reset link (they choose the new password themselves).
  app.post<{ Params: { id: string } }>('/api/setup/users/:id/reset-password', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'setup.users');
    const body = z.object({ signOutEverywhere: z.boolean().default(true), identityCheck: z.enum(IDENTITY_CHECKS, { error: 'Record how you checked who this person is.' }) }).parse(request.body ?? {});
    const [target] = await query<{ user_id: string; email: string; name: string; role_id: string }>(`select m.user_id, m.role_id, u.email, u.name from membership m join "user" u on u.id = m.user_id where m.id = $1 and m.agency_id = $2`, [request.params.id, ctx.agency.id]);
    if (!target) throw notFound('Person'); const given = await recoveryCode(ctx, target, body.identityCheck);
    const link = await emailStaysIn(ctx.agency.id, target.email) ? await handOverLink(target.user_id) : null;
    if (!link) await auth.api.requestPasswordReset({ body: { email: target.email, redirectTo: `${publicBaseUrl()}/reset-password` } });
    if (body.signOutEverywhere) await queryAs('sign-in', `delete from session where user_id = $1`, [target.user_id]);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', summary: `${link ? 'Made a password reset link for' : 'Sent a password reset link to'} ${target.name}${body.signOutEverywhere ? ' and signed them out everywhere' : ''}`, ip: ctx.ip });
    return { ok: true, email: target.email, ...given, ...(link ? { link } : {}) };
  });

  app.patch<{ Params: { id: string } }>('/api/setup/users/:id', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'setup.users');
    const body = z.object({
      roleId: z.string().uuid().optional(), teamId: z.string().uuid().nullable().optional(), supervisorUserId: z.string().nullable().optional(), status: z.enum(['active', 'deactivated']).optional(), leaveOpen: z.boolean().optional(), email: z.email().optional(),
      title: z.string().max(120).nullable().optional(), credentials: z.string().max(120).nullable().optional(), npi: z.string().regex(/^\d{10}$/, 'Enter a 10-digit NPI.').nullable().optional(),
      phone: z.string().max(30).nullable().optional(), languages: z.array(z.string()).optional(), staffClassification: z.enum(['clinical', 'non_clinical']).nullable().optional(),
    }).parse(request.body);
    const [target] = await query<{ id: string; user_id: string; email: string; role_id: string; status: string; team_id: string | null; npi: string | null }>(`select m.id, m.user_id, u.email, m.role_id, m.status, m.team_id, m.npi from staff_account m join "user" u on u.id = m.user_id where m.id = $1 and m.agency_id = $2`, [request.params.id, ctx.agency.id]);
    if (!target) throw notFound('Staff member'); const was = await accessNow(ctx, target.user_id);
    if (body.roleId) {
      assertCan(ctx, 'setup.roles');
      const [role] = await query<{ key: string; based_on: string | null }>(`select key, based_on from role where id = $1 and agency_id = $2 and retired_at is null`, [body.roleId, ctx.agency.id]);
      if (!role) throw badRequest('Select a role.'); await assertOneRoleOnly(ctx.agency.id, String(target.user_id), role); if (body.roleId !== target.role_id) { await assertRoleInUse(ctx, body.roleId); await assertDatedPeople(ctx.agency.id, [String(target.user_id)], role); }
    }
    if (body.teamId && !(await query(`select 1 from team where id = $1 and agency_id = $2`, [body.teamId, ctx.agency.id])).length) throw badRequest('Select a team.');
    if (body.status === 'deactivated' && target.user_id === ctx.user.id) throw badRequest('You cannot deactivate your own access.');
    if (body.status === 'deactivated' && target.status === 'active' && !body.leaveOpen) { const { openWorkOf, toHandOver } = await import('../modules/workforce/handover.js'); const [w] = await openWorkOf(ctx, [String(target.user_id)]); const open = toHandOver(w); if (w && open.length) throw new HttpError(409, 'open_work', `${w.name} has open work: ${open.map((x) => `${x.label.toLowerCase()} (${x.n})`).join(', ')}. Reassign it first, or deactivate without reassigning.`); }
    if (body.status === 'active' && target.status !== 'active' && await neverJoined(ctx.agency.id, target.email)) throw badRequest('This person has not joined yet. Create a new invitation.');
    // An agency must always keep at least one active person who can manage users and roles.
    if ((body.status === 'deactivated' || body.roleId) && target.status === 'active') {
      const admins = await query<{ id: string }>(`select m.id from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.status = 'active' and held_permissions(m.agency_id, m.user_id) @> array['setup.users','setup.roles']`, [ctx.agency.id]);
      const stillAdmin = body.status !== 'deactivated' && (!body.roleId || (await query(`select 1 from role where (id = $1 or id in (select role_id from staff_role where agency_id = $2 and user_id = $3 and ends_on is null and starts_on is null)) and permissions @> array['setup.users','setup.roles']`, [body.roleId, ctx.agency.id, target.user_id])).length > 0);
      if (admins.length === 1 && admins[0]!.id === target.id && !stillAdmin) throw badRequest('This is the only person who can manage users and roles. Give that access to someone else first.');
    }
    if (body.email) await correctEmail(ctx, target.user_id, body.email);
    await query(`update membership set role_id = $2, team_id = $3, status = $4, updated_at = $5 where id = $1`,
      [target.id, body.roleId ?? target.role_id, body.teamId === undefined ? target.team_id : body.teamId, body.status ?? target.status, now()]);
    // The main role is not also an additional one. Somebody who is let in again starts without the old last day.
    if (body.roleId) await query(`delete from staff_role where agency_id = $1 and user_id = $2 and role_id = $3`, [ctx.agency.id, target.user_id, body.roleId]);
    if (body.status === 'active' && target.status !== 'active') { await query(`update membership set access_ends_on = null where id = $1 and access_ends_on < agency_day(agency_id, $2)`, [target.id, now()]); await query(`update o_staff_profile set status = 'active', end_date = case when end_date < agency_day($1, $3) then null else end_date end, updated_at = $3 where agency_id = $1 and user_id = $2 and deleted_at is null`, [ctx.agency.id, target.user_id, now()]); }
    // Everything else about the person is on their staff profile.
    await saveStaffFacts(ctx, target.user_id, { supervisor_id: body.supervisorUserId, job_title: body.title, credential_suffix: body.credentials, npi: body.npi, work_phone: body.phone, languages: body.languages, staff_classification: body.staffClassification });
    if (body.status === 'deactivated') {
      await (await import('../modules/workforce/leaving.js')).endAccess(ctx.agency.id, String(target.user_id), { id: ctx.user.id, name: ctx.user.name, ip: ctx.ip });
    }
    if (body.roleId || (body.status === 'active' && target.status !== 'active')) await (await import('../modules/workforce/duties.js')).settleDuties(ctx, String(target.user_id));
    // Charges held only because this person's staff type was missing are checked again now that it is known.
    if (body.staffClassification !== undefined || (body.npi !== undefined && body.npi !== target.npi)) await recheckWhere(ctx, "t.rendering_user_id = $2 and t.status = 'held'", [target.user_id]);
    const changes = accessDiff(was, await accessNow(ctx, target.user_id));
    if (Object.keys(changes).length) await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', object: 'user', recordId: target.user_id, recordLabel: was.Name ?? undefined, summary: `Changed a person’s access: ${Object.keys(changes).map((k) => k.toLowerCase()).join(', ')}`, changes, ip: ctx.ip, userAgent: ctx.userAgent });
    return { ok: true };
  });

  // ----- Roles -----
  app.get('/api/setup/roles', async (request) => {
    const ctx = await requireMember(request); if (isCompanyAgency(ctx.agency)) return { roles: [] }; // What a person may do in our own sales follows from their Operator account.
    const roles = (await query<{ id: string; key: string; name: string; based_on: string | null; retired: boolean }>(`select r.id, r.key, r.name, r.description, r.permissions, r.record_access, r.system, r.based_on, r.assigned_at is not null as assigned, r.retired_at is not null as retired,
      (select count(distinct x.user_id)::int from (select m.user_id from membership m where m.role_id = r.id and m.status = 'active' union all select s.user_id from staff_role s join membership m on m.agency_id = s.agency_id and m.user_id = s.user_id and m.status = 'active' where s.role_id = r.id) x) as people
      from role r where r.agency_id = $1 and (r.retired_at is null or $2) order by r.retired_at is not null, r.system desc, r.name`, [ctx.agency.id, (request.query as { retired?: string }).retired === '1' && ctx.can('setup.roles')]));
    const keys = allPermissionKeys(); const locks = ctx.can('setup.roles') && (request.query as { retired?: string }).retired === '1';
    const trainees = await traineesOn(ctx); // A role nobody can be given is still listed, so that its permissions can be read.
    return { ...(locks ? { new_locks: locksOf({ key: 'custom_' }, keys) } : {}), roles: ctx.can('setup.roles') || ctx.can('setup.users') ? roles.map((r) => ({ ...r, in_use: (r.based_on ?? r.key) !== 'trainee' || trainees, ...(locks ? { locks: locksOf(r, keys) } : {}) })) : roles.map((r) => ({ id: r.id, name: r.name })) };
  });

  const roleSchema = z.object({ name: z.string().min(2).max(80), description: z.string().max(400).nullable().optional(), permissions: z.array(z.string()), recordAccess: z.enum(['own', 'team', 'all']) });

  app.post('/api/setup/roles', async (request, reply) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'setup.roles');
    const body = roleSchema.extend({ basedOn: z.string().max(80).nullable().optional() }).parse(request.body);
    // A copy keeps the limits of the standard role it started from. Members, helpers and SupportSync's own staff have no role here to start from.
    const base = body.basedOn ? (await query<{ key: string; based_on: string | null; system: boolean }>(`select key, based_on, system from role where agency_id = $1 and key = $2`, [ctx.agency.id, body.basedOn]))[0] : null; if (body.basedOn && !base) throw badRequest('Choose a staff role to start from.');
    const basedOn = base ? base.based_on ?? (base.system ? base.key : null) : null;
    const valid = new Set(allPermissionKeys());
    const key = `custom_${slug(body.name)}_${randomBytes(3).toString('hex')}`; const permissions = body.permissions.filter((p) => valid.has(p)); checkRole(ctx, { id: '', key, based_on: basedOn }, permissions);
    const [row] = await query(`insert into role (agency_id, key, name, description, permissions, record_access, system, based_on, created_at, updated_at) values ($1,$2,$3,$4,$5,$6,false,$8,$7,$7) returning id`, [ctx.agency.id, key, body.name, body.description ?? null, permissions, body.recordAccess, now(), basedOn]);
    await roleChanged(ctx, String(row!.id), null); await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', object: 'setup_change', summary: `Created role ${body.name}`, ip: ctx.ip });
    reply.code(201);
    return row;
  });

  app.patch<{ Params: { id: string } }>('/api/setup/roles/:id', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'setup.roles');
    const body = roleSchema.partial().parse(request.body);
    const [role] = await query<{ id: string; key: string; name: string; based_on: string | null; permissions: string[] }>(`select id, key, name, based_on, permissions from role where id = $1 and agency_id = $2`, [request.params.id, ctx.agency.id]);
    if (!role) throw notFound('Role');
    const valid = new Set(allPermissionKeys());
    const permissions = body.permissions?.filter((p) => valid.has(p));
    checkRole(ctx, role, permissions); const before = await roleNow(ctx, role.id);
    await query(`update role set name = coalesce($2, name), description = coalesce($3, description), permissions = coalesce($4, permissions), record_access = coalesce($5, record_access), updated_at = $6 where id = $1`, [role.id, body.name ?? null, body.description ?? null, permissions ?? null, body.recordAccess ?? null, now()]);
    await roleChanged(ctx, role.id, before); await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', object: 'setup_change', recordId: role.id, recordLabel: role.name, summary: `Changed role ${role.name}`, changes: roleDiff(before, await roleNow(ctx, role.id)), ip: ctx.ip });
    return { ok: true };
  });

  app.delete<{ Params: { id: string } }>('/api/setup/roles/:id', async (request, reply) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'setup.roles');
    const [role] = await query<{ system: boolean; name: string; assigned: boolean }>(`select system, name, assigned_at is not null as assigned from role where id = $1 and agency_id = $2`, [request.params.id, ctx.agency.id]);
    if (!role) throw notFound('Role');
    if (role.system) throw badRequest('Standard roles cannot be deleted. You can change what they allow.');
    const used = await query(`select 1 from membership where role_id = $1 union all select 1 from staff_role where role_id = $1 limit 1`, [request.params.id]);
    if (used.length) { const [h] = await query<{ names: string }>(`select string_agg(distinct u.name, ', ') as names from "user" u where u.id in (select user_id from membership where role_id = $1 union select user_id from staff_role where role_id = $1)`, [request.params.id]); throw new HttpError(409, 'role_in_use', `These people still have this role: ${h!.names}. Move them to another role first.`); }
    await query(`delete from invitation where role_id = $1`, [request.params.id]);
    const before = await roleNow(ctx, request.params.id);
    // Somebody had it once: it is put away and keeps its name in the history.
    if (role.assigned) await query(`update role set retired_at = $2, updated_at = $2 where id = $1`, [request.params.id, now()]); else await query(`delete from role where id = $1`, [request.params.id]); await roleChanged(ctx, request.params.id, before);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', object: 'setup_change', summary: `${role.assigned ? 'Retired' : 'Deleted'} role ${role.name}`, ip: ctx.ip });
    return reply.code(204).send();
  });

  app.post<{ Params: { id: string } }>('/api/setup/roles/:id/restore', async (request) => {
    const ctx = await requireMember(request); assertCan(ctx, 'setup.roles'); const before = await roleNow(ctx, request.params.id);
    const [role] = await query<{ name: string }>(`update role set retired_at = null, updated_at = $3 where id = $1 and agency_id = $2 and retired_at is not null returning name`, [request.params.id, ctx.agency.id, now()]); if (!role) throw notFound('Role');
    await roleChanged(ctx, request.params.id, before); await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', object: 'setup_change', recordId: request.params.id, recordLabel: role.name, summary: `Brought back role ${role.name}`, ip: ctx.ip });
    return { ok: true };
  });

  // ----- Teams -----
  app.post('/api/setup/teams', async (request, reply) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'setup.users');
    const body = z.object({ name: z.string().trim().min(1).max(80), description: z.string().max(300).nullable().optional(), leadUserId: z.string().nullable().optional(), people: z.array(z.string()).max(500).optional() }).parse(request.body);
    const [row] = await query(`insert into team (agency_id, name, description, lead_user_id, created_at) values ($1,$2,$3,$4,$5) returning id`, [ctx.agency.id, body.name, body.description ?? null, body.leadUserId ?? null, now()]);
    if (body.people) await setTeamPeople(ctx, String(row!.id), body.people);
    await teamChanged(ctx, String(row!.id), null); reply.code(201);
    return row;
  });
  app.patch<{ Params: { id: string } }>('/api/setup/teams/:id', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'setup.users');
    const body = z.object({ name: z.string().trim().min(1).max(80).optional(), description: z.string().max(300).nullable().optional(), leadUserId: z.string().nullable().optional(), people: z.array(z.string()).max(500).optional() }).parse(request.body);
    const before = await teamNow(ctx, request.params.id); if (!before) throw notFound('Team');
    await query(`update team set name = coalesce($3, name), description = case when $7 then $4 else description end, lead_user_id = case when $5 then $6 else lead_user_id end where id = $1 and agency_id = $2`, [request.params.id, ctx.agency.id, body.name ?? null, body.description ?? null, body.leadUserId !== undefined, body.leadUserId ?? null, body.description !== undefined]);
    if (body.people) await setTeamPeople(ctx, request.params.id, body.people);
    await teamChanged(ctx, request.params.id, before); return { ok: true };
  });
  app.delete<{ Params: { id: string } }>('/api/setup/teams/:id', async (request, reply) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'setup.users');
    const before = await teamNow(ctx, request.params.id); if (!before) throw notFound('Team'); await query(`delete from team where id = $1 and agency_id = $2`, [request.params.id, ctx.agency.id]);
    await teamChanged(ctx, request.params.id, before); return reply.code(204).send();
  });

  // ----- Customisation: fields, layouts, dropdown lists -----
  app.put<{ Params: { key: string } }>('/api/setup/picklists/:key', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'setup.customize');
    const key = request.params.key;
    const DAY = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(); const body = z.object({ options: z.array(z.object({ value: z.string().max(80).optional(), label: z.string().min(1).max(120), color: z.string().max(20).optional(), icon: z.string().max(20).optional(), active: z.boolean().optional(), closed: z.boolean().optional(), pipelines: z.array(z.string().max(80)).max(20).optional(),
      outcome: z.enum(['won', 'lost']).nullable().optional(), probability: z.number().min(0).max(100).nullable().optional(), forecast: z.enum(['pipeline', 'best_case', 'commit', 'omitted']).nullable().optional(), required: z.array(z.string().max(80)).max(20).optional(), roles: z.array(z.string().max(80)).max(20).optional(),
      guidance: z.string().max(500).optional(), stale_days: z.number().int().min(1).max(365).nullable().optional(), forward_only: z.boolean().optional(), moves_to: z.array(z.string().max(80)).max(300).optional(), in_stage: z.string().max(80).nullable().optional(), reverse: z.string().max(120).optional(), start_date: DAY, end_date: DAY, dated: z.boolean().optional() })).min(1).max(300) }).parse(request.body);
    const seen = new Set<string>();
    const options = body.options.map((o) => {
      const value = o.value || slug(o.label);
      if (seen.has(value)) throw badRequest(`"${o.label}" is listed twice.`);
      seen.add(value);
      return { ...o, value, ...(o.outcome ? { closed: true } : {}) };
    });
    await applyPicklist(ctx, key, { options }, { source: 'change' });
    return { ok: true };
  });

  app.delete<{ Params: { key: string } }>('/api/setup/picklists/:key', async (request, reply) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'setup.customize');
    await applyPicklist(ctx, request.params.key, null, { source: 'change' });
    return reply.code(204).send();
  });

  await auditLogRoutes(app);
  await app.register(setupHomeRoutes);

  // ----- Notifications -----
  app.get('/api/notifications', async (request) => {
    const ctx = await requireMember(request);
    const q = z.object({ filter: z.enum(NOTICE_FILTERS).default('all') }).parse(request.query); const { items, unread } = await noticeList(ctx, { filter: q.filter, size: 100 });
    return { items, unread: q.filter === 'all' ? unread : await unreadNotices(ctx) };
  });
  app.post('/api/notifications/read', async (request) => {
    const ctx = await requireMember(request);
    const body = z.object({ ids: z.array(z.string().uuid()).optional() }).parse(request.body ?? {});
    if (body.ids?.length) await query(`update notification set read_at = $3 where agency_id = $1 and user_id = $2 and id = any($4::uuid[]) and read_at is null`, [ctx.agency.id, ctx.user.id, now(), body.ids]);
    else await query(`update notification set read_at = $3 where agency_id = $1 and user_id = $2 and read_at is null`, [ctx.agency.id, ctx.user.id, now()]);
    return { ok: true };
  });

  // ----- The signed-in person's own preferences -----
  app.patch('/api/me/preferences', async (request) => {
    const ctx = await requireMember(request);
    const body = z.record(z.string(), z.unknown()).parse(request.body ?? {});
    // Facts that decide how a person's notes are signed are set by others, never by the person.
    for (const k of ['staff_classification', 'requires_cosign']) delete body[k];
    await query(`update membership set preferences = preferences || $2::jsonb, updated_at = $3 where id = $1`, [ctx.membership.id, JSON.stringify(body), now()]);
    return { ok: true };
  });

  // ----- Admin › Security: policy, sign-in history, signing people out, resetting two-step verification -----
  app.get('/api/admin/security', async (request) => {
    const ctx = await requireMember(request);
    if (!ctx.can('setup.customize') && !ctx.can('setup.users')) throw forbidden();
    const { twoStepAlways, DEFAULT_POLICY } = await import('../auth/policy.js');
    // As they apply here: our own sales workspace differs from what is stored, and the page shows what is in force (R-500).
    const { policyHere } = await import('../modules/platform-console/two-step.js');
    const people = await queryAs<{ id: string; email?: string; two_factor_enabled: boolean | null; sso: boolean; sessions: number; last_sign_in: Date | null; locked_until?: Date | null }>('sign-in', 
      `select u.id, u.email, u.two_factor_enabled, (select count(*)::int from passkey k where k.user_id = u.id) as passkeys, exists (select 1 from sso_link l join sso_provider sp on sp.id = l.provider_id where l.user_id = u.id and l.agency_id = $1 and sp.status = 'on') as sso, (select count(*)::int from session s where s.user_id = u.id and s.expires_at > now()) as sessions,
              (select max(at) from auth_event e where e.user_id = u.id and e.outcome = 'success') as last_sign_in
         from membership m join "user" u on u.id = m.user_id where m.agency_id = $1 and m.status = 'active'`, [ctx.agency.id]);
    // Only people with failures today can be locked, so nobody else is looked up.
    const failing = new Set((await queryAs<{ email: string }>('sign-in', `select distinct lower(email) as email from auth_event where outcome = 'failed' and email is not null and at > $1`, [new Date(now().getTime() - 86_400_000)])).map((r) => r.email));
    for (const p of people) p.locked_until = p.email && failing.has(p.email.toLowerCase()) ? await lockedUntil(p.email) : null;
    return { policy: await policyHere(ctx.agency as unknown as { settings: Record<string, unknown> }), always: twoStepAlways(ctx.agency), defaults: DEFAULT_POLICY, people: people.map(({ email: _email, ...p }) => p), roles: await query(`select id, name, 'setup.users' = any(permissions) as admin from role where agency_id = $1 and retired_at is null order by name`, [ctx.agency.id]), canEdit: ctx.can('setup.customize') };
  });
  app.put('/api/admin/security', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'setup.customize');
    const { policySchema, forgetSessionLimits, twoStepAlways } = await import('../auth/policy.js');
    const asked = (request.body ?? {}) as { idleMinutes?: unknown; maxHours?: unknown; requireTwoStep?: unknown };
    if (Number(asked.idleMinutes) > 15) throw guarded('session_limits', 'SupportSync locks after 15 minutes at the latest.', 'idleMinutes');
    if (Number(asked.maxHours) > 12) throw guarded('session_limits', 'A sign-in ends after 12 hours at the latest.', 'maxHours');
    if (asked.requireTwoStep !== undefined && asked.requireTwoStep !== 'everyone' && twoStepAlways(ctx.agency)) throw guarded('two_steps', 'Two-step sign-in cannot be turned off at an agency with real records.', 'requireTwoStep');
    // Single sign-on has its own checks (modules/security/single-sign-on.ts).
    const { ssoRequired: _required, ssoLocalAdmins: _admins, ...patch } = policySchema.parse(asked);
    const { policyHere } = await import('../modules/platform-console/two-step.js');
    const before = await policyHere(ctx.agency as unknown as { settings: Record<string, unknown> });
    delete patch.passwordExpirySince;
    // Only what somebody changed is stored. A page sends every value it shows, and a value nobody touched is not a choice (R-500).
    for (const key of Object.keys(patch) as Array<keyof typeof patch>) if (JSON.stringify(patch[key]) === JSON.stringify(before[key])) delete patch[key];
    const next = { ...before, ...patch };
    // Expiry turned on or made shorter: everyone gets the full reminder period first.
    if (next.passwordExpiryDays !== before.passwordExpiryDays) next.passwordExpirySince = next.passwordExpiryDays === null ? null : now().toISOString();
    // Whoever turns a limit on must be able to sign in under it.
    if (next.usOnly && !before.usOnly && !fromUs(countryOf(request.headers['cf-ipcountry'] as string | undefined))) throw badRequest('This server cannot tell that you are in the United States now, so turning this on would keep you out.');
    if (next.adminDeviceKeys && !before.adminDeviceKeys && !(await queryAs('sign-in', `select 1 from passkey where user_id = $1 and device_type = 'singleDevice'`, [ctx.user.id])).length) throw badRequest('Add a passkey that stays on one device to your own account first, such as a security key.');
    if (next.accessHours && !next.accessHours.days.some(Boolean)) throw badRequest('Choose the hours for at least one day.');
    const stored: Record<string, unknown> = { ...patch, ...(next.passwordExpiryDays !== before.passwordExpiryDays ? { passwordExpirySince: next.passwordExpirySince } : {}) };
    if (!twoStepAlways(ctx.agency)) delete stored.passwordSignIn;
    await query(`update agency set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{security}', coalesce(settings->'security', '{}'::jsonb) || $2::jsonb), updated_at = $3 where id = $1`, [ctx.agency.id, JSON.stringify(stored), now()]);
    forgetSessionLimits(); forgetPasswordExpiry(); invalidateAgencySetup(ctx.agency.id);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', summary: `Changed the security policy: ${settingWords(Object.keys(patch).filter((k) => JSON.stringify(patch[k as keyof typeof patch]) !== JSON.stringify(before[k as keyof typeof before]))) || 'no change'}`, changes: Object.fromEntries(Object.keys(patch).filter((k) => JSON.stringify(patch[k as keyof typeof patch]) !== JSON.stringify(before[k as keyof typeof before])).map((k) => [k, { from: before[k as keyof typeof before], to: patch[k as keyof typeof patch] }])), ip: ctx.ip });
    return { policy: next };
  });
  app.get<{ Querystring: { outcome?: string; userId?: string; before?: string } }>('/api/admin/sign-ins', async (request) => {
    const ctx = await requireMember(request);
    if (!ctx.can('setup.users') && !ctx.can('audit.view')) throw forbidden();
    const params: unknown[] = [ctx.agency.id];
    let where = '';
    if (request.query.outcome) { params.push(request.query.outcome); where += ` and e.outcome = $${params.length}`; }
    if (request.query.userId) { params.push(request.query.userId); where += ` and e.user_id = $${params.length}`; }
    if (request.query.before) { params.push(request.query.before); where += ` and e.at < $${params.length}::timestamptz`; }
    const rows = await queryAs('sign-in', 
      `select e.id, e.at, e.email, e.user_id, u.name as user_name, e.outcome, e.method, e.ip, e.user_agent, e.place, e.detail
         from auth_event e left join membership m on m.user_id = e.user_id and m.agency_id = $1 left join "user" u on u.id = e.user_id
        where (m.user_id is not null or e.through_agency = $1) and (e.through_agency is null or e.through_agency = $1) ${where} order by e.at desc limit 200`, params);
    return { events: rows };
  });
  app.get('/api/me/access-hours', async (request) => {
    const ctx = await requireMember(request);
    return hoursFor(ctx);
  });
  app.get('/api/me/sign-in', async (request) => {
    const ctx = await requireMember(request); const policy = policyOf(ctx.agency); const fact = await factOf(request.staff!.sessionId); const ways = await waysOf(ctx.user.id);
    const due = await passwordExpires(ctx.user.id);
    return { method: fact.method, passkeys: ways.passkeys, app: ways.app, app_allowed: policy.passwordSignIn, device_keys: policy.adminDeviceKeys && ctx.can('setup.users'), password_expires_on: due && due.getTime() - now().getTime() < EXPIRY_WARNING_DAYS * 86_400_000 ? dayIn(ctx.agency.timezone, due) : null };
  });
  app.post<{ Params: { id: string } }>('/api/admin/users/:id/sign-out', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'setup.users');
    const [member] = await query<{ name: string }>(`select u.name from membership m join "user" u on u.id = m.user_id where m.agency_id = $1 and m.user_id = $2`, [ctx.agency.id, request.params.id]);
    if (!member) throw notFound('User');
    const ended = await endAllSessions(request.params.id); await (await import('../modules/offline/pack.js')).endPacks(ctx.agency.id, request.params.id);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', summary: `Signed ${member.name} out everywhere (${ended} ${ended === 1 ? 'session' : 'sessions'})`, ip: ctx.ip });
    return { ended };
  });
  app.post<{ Params: { id: string } }>('/api/admin/users/:id/reset-two-step', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'setup.users');
    const [member] = await query<{ name: string }>(`select u.name from membership m join "user" u on u.id = m.user_id where m.agency_id = $1 and m.user_id = $2`, [ctx.agency.id, request.params.id]);
    if (!member) throw notFound('User');
    await resetTwoStep(request.params.id);
    await endAllSessions(request.params.id);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', summary: `Reset the sign-in of ${member.name}: passkeys, authenticator app and backup codes stopped working`, ip: ctx.ip });
    return { ok: true };
  });

  // ----- The signed-in person's sessions (Settings › Password and security) -----
  app.get('/api/me/sessions', async (request) => {
    const ctx = await requireUser(request);
    const session = await auth.api.getSession({ headers: fromNodeHeaders(request.headers) });
    const sessions = await liveSessions(ctx.id);
    return { sessions: sessions.map(({ token, ...rest }) => ({ ...rest, current: token === session?.session.token })) };
  });
  app.get('/api/me/devices', async (request) => { const user = await requireUser(request); return { devices: await devicesOf(user.id, request.staff!.sessionId) }; });
  app.post<{ Params: { id: string } }>('/api/me/devices/:id/remove', async (request) => {
    const user = await requireUser(request); const name = await removeDevice(user.id, request.params.id, { ...user, ip: request.ip }); if (!name) throw notFound('Device'); return { ok: true };
  });
  app.get<{ Params: { id: string } }>('/api/admin/users/:id/devices', async (request) => {
    const ctx = await requireMember(request); assertCan(ctx, 'setup.users'); if (!(await query(`select 1 from membership where agency_id = $1 and user_id = $2`, [ctx.agency.id, request.params.id])).length) throw notFound('User');
    return { devices: (await across('sign-in', () => devicesOf(request.params.id, null))).map(({ current: _own, ...d }) => d) };
  });
  app.post<{ Params: { id: string; device: string } }>('/api/admin/users/:id/devices/:device/remove', async (request) => {
    const ctx = await requireMember(request); assertCan(ctx, 'setup.users'); if (!(await query(`select 1 from membership where agency_id = $1 and user_id = $2`, [ctx.agency.id, request.params.id])).length) throw notFound('User');
    if (!(await across('sign-in', () => removeDevice(request.params.id, request.params.device, { ...ctx.user, ip: ctx.ip })))) throw notFound('Device'); return { ok: true };
  });
  app.post('/api/me/sessions/:id/revoke', async (request) => {
    const ctx = await requireUser(request);
    const id = (request.params as { id: string }).id;
    const rows = await queryAs<{ id: string }>('sign-in', `delete from session where id = $1 and user_id = $2 returning id`, [id, ctx.id]);
    if (!rows.length) throw notFound('Session');
    await queryAs('sign-in', `delete from session_activity where session_id = $1`, [id]);
    return { ok: true };
  });

  // ----- The signed-in person's own profile (Settings › Profile) -----
  app.get('/api/me/profile', async (request) => {
    const ctx = await requireMember(request);
    const [profile] = await query<{ preferred_name: string | null; pronouns: string | null; phone: string | null; extension: string | null; languages: string[] | null }>(
      `select preferred_name, pronouns, work_phone as phone, work_phone_extension as extension, languages from o_staff_profile where agency_id = $1 and user_id = $2 and deleted_at is null`, [ctx.agency.id, ctx.user.id]);
    return { name: ctx.user.name, email: ctx.user.email, title: ctx.membership.title, credentials: ctx.membership.credentials, role: ctx.role.name, agency: ctx.agency.name,
      preferred_name: profile?.preferred_name ?? null, pronouns: profile?.pronouns ?? null, phone: profile?.phone ?? null, extension: profile?.extension ?? null, languages_spoken: profile?.languages ?? [] };
  });
  app.patch('/api/me/profile', async (request) => {
    const ctx = await requireMember(request);
    const text = (max: number) => z.string().trim().max(max).nullable().optional();
    const body = z.object({
      name: z.string().trim().min(2, 'Enter your full name.').max(120).optional(),
      preferred_name: text(60), pronouns: text(40), phone: z.string().trim().regex(/^[0-9()+\-.\s]{7,25}$/, 'Enter a phone number.').nullable().optional().or(z.literal('').transform(() => null)), extension: text(10),
      languages_spoken: z.array(z.string().trim().min(1).max(40)).max(10).optional(),
    }).parse(request.body ?? {});
    if (body.name && body.name !== ctx.user.name) {
      await query(`update "user" set name = $2, updated_at = $3 where id = $1`, [ctx.user.id, body.name, now()]);
      await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: body.name, action: 'update', summary: `Changed own name from ${ctx.user.name} to ${body.name}`, ip: ctx.ip });
    }
    const { name: _name, languages_spoken, ...rest } = body;
    void _name;
    await saveStaffFacts(ctx, ctx.user.id, { preferred_name: rest.preferred_name, pronouns: rest.pronouns, work_phone: rest.phone, work_phone_extension: rest.extension, languages: languages_spoken });
    return { ok: true };
  });

  // ----- A member's whole story (Overview tab) -----
  /** Supervisor dashboard: counts only (CM-S19). */
  app.get<{ Querystring: { scope?: string; program?: string; site?: string } }>('/api/home/supervisor', async (request) => {
    const ctx = await requireMember(request);
    if (!(hasRole(ctx, 'supervisor') || ctx.can('setup.users') || ctx.can('setup.customize'))) throw forbidden('The supervisor dashboard is for supervisors.');
    return supervisorDashboard(ctx, request.query.scope === 'all' ? 'all' : 'team', request.query.program ? z.string().uuid().parse(request.query.program) : null, request.query.site ? z.string().uuid().parse(request.query.site) : null);
  });

  /** Case overview for one member (CM-S06). */
  app.get<{ Params: { id: string }; Querystring: { episode?: string } }>('/api/members/:id/case', async (request) => {
    const ctx = await requireMember(request);
    const { caseOverview } = await import('../modules/casework/overview.js');
    return caseOverview(ctx, z.string().uuid().parse(request.params.id), z.object({ episode: z.string().uuid().optional() }).parse(request.query).episode);
  });

  /** The one contact log for a member (flow phase 3): what is safe, what was tried, and logging an attempt. */
  app.get<{ Params: { id: string } }>('/api/members/:id/contact', async (request) => {
    const ctx = await requireMember(request);
    const { contactContext } = await import('../modules/casework/contact.js');
    return contactContext(ctx, z.string().uuid().parse(request.params.id));
  });
  app.post<{ Params: { id: string } }>('/api/members/:id/contact', async (request, reply) => {
    const ctx = await requireMember(request);
    const { logContact } = await import('../modules/casework/contact.js');
    const body = z.object({
      method: z.enum(['in_person', 'phone', 'text', 'email', 'mail', 'video', 'street', 'collateral']), outcome: z.string().min(1).max(60).describe('An outcome from the agency’s list “Outreach outcome”.'),
      tookPlace: z.enum(['in_person', 'phone', 'electronic']).nullable().optional().describe('For a contact through a provider or family: how it took place.'),
      attemptedAt: z.string().datetime({ offset: true }).nullable().optional(), minutes: z.number().int().min(0).max(600).nullable().optional(), contactUsed: z.string().max(200).nullable().optional(),
      comment: z.string().max(4000).nullable().optional(), nextAttemptOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(), placeOfService: z.string().max(4).nullable().optional(), mobileTeam: z.boolean().nullable().optional(), startPrograms: z.array(z.uuid()).max(5).nullable().optional(), startReason: z.string().max(2000).nullable().optional(), source: z.enum(['quick_capture', 'activity']).optional(), agreed: z.enum(['yes', 'not_yet']).nullable().optional(), consentBasis: z.string().max(60).nullable().optional(), consentException: z.string().max(2000).nullable().optional(), declinedBy: z.enum(['member', 'representative']).nullable().optional(), declinedContactId: z.uuid().nullable().optional(), wantsOtherPrograms: z.boolean().nullable().optional(), correctsId: z.uuid().nullable().optional(),
    }).parse(request.body);
    reply.code(201);
    return logContact(ctx, z.string().uuid().parse(request.params.id), body);
  });

  app.post<{ Params: { id: string } }>('/api/members/:id/unable-to-reach', async (request, reply) => {
    const ctx = await requireMember(request);
    const { proposeUnableToReach } = await import('../modules/casework/contact.js');
    reply.code(201);
    const body = z.object({ note: z.string().max(2000), early: z.string().max(2000).nullable().optional() }).parse(request.body);
    return proposeUnableToReach(ctx, z.string().uuid().parse(request.params.id), body.note, body.early);
  });

  /** Authorization for ECM services on a member's case (flow phase 5). */
  const dayString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
  app.get<{ Params: { id: string } }>('/api/members/:id/authorization', async (request) => (await import('../modules/casework/authorization.js')).authorizationPanel(await requireMember(request), z.string().uuid().parse(request.params.id)));
  app.post<{ Params: { id: string } }>('/api/members/:id/authorization/request', async (request, reply) => {
    const body = z.object({ planFormId: z.string().uuid().nullable().optional(), route: z.enum(['portal', 'x12_278', 'fax', 'secure_email', 'phone', 'mail', 'in_person']), requestedOn: dayString.nullable().optional(), requestedTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable().optional(), expedited: z.boolean().optional(), unitsRequested: z.number().min(0).max(100000).nullable().optional(), startDate: dayString.nullable().optional(), endDate: dayString.nullable().optional(), reference: z.string().max(200).nullable().optional(), overrideReason: z.string().max(1000).nullable().optional(), proofDocumentId: z.string().uuid().nullable().optional(), portalUser: z.string().trim().max(120).nullable().optional() }).parse(request.body);
    const auth = await import('../modules/casework/authorization.js'); const ctx = await requireMember(request); auth.requireProof(body);
    reply.code(201);
    return auth.submitRequest(ctx, z.string().uuid().parse(request.params.id), body);
  });
  /** The request packet to upload to a plan's form or portal (ELIG-180). */
  app.post<{ Params: { id: string } }>('/api/authorizations/:id/packet', async (request, reply) => {
    const body = z.object({ documentIds: z.array(z.string().uuid()).max(30), reason: z.string().max(300).optional() }).parse(request.body);
    const packet = await (await import('../modules/casework/auth-packet.js')).requestPacket(await requireMember(request), z.string().uuid().parse(request.params.id), body.documentIds, body.reason);
    return reply.header('content-type', 'application/zip').header('content-disposition', `attachment; filename="${packet.name.replace(/[^\w. -]/g, '')}"`).send(packet.zip);
  });
  /** Closing a case (flow phase 14). */
  const closing = async () => closingModule;
  const uid = z.string().uuid();
  app.get<{ Params: { id: string } }>('/api/episodes/:id/closing', async (request) => (await closing()).closingView(await requireMember(request), uid.parse(request.params.id)));
  app.post<{ Params: { id: string } }>('/api/episodes/:id/closing', async (request, reply) => { reply.code(201); return (await closing()).startReview(await requireMember(request), uid.parse(request.params.id)); });
  app.post<{ Params: { id: string } }>('/api/closings/:id/decide', async (request) => (await closing()).decide(await requireMember(request), uid.parse(request.params.id), z.object({ decision: z.enum(['continue', 'discontinue']), reason: z.string().trim().min(10, 'Enter a brief reason.').max(2000) }).parse(request.body)));
  app.post<{ Params: { id: string } }>('/api/closings/:id/reasons', async (request) => (await closing()).saveReasons(await requireMember(request), uid.parse(request.params.id), z.object({ dhcsReason: z.string().max(40), detail: z.string().max(1000).nullable().optional(), loopReason: z.string().max(4).nullable().optional() }).parse(request.body)));
  app.post<{ Params: { id: string } }>('/api/closings/:id/discussion', async (request) => (await closing()).saveDiscussion(await requireMember(request), uid.parse(request.params.id), z.object({ discussed: z.boolean(), on: dayString.nullable().optional(), note: z.string().max(2000).nullable().optional(), whyNot: z.string().max(1000).nullable().optional() }).parse(request.body)));
  app.post<{ Params: { id: string } }>('/api/closings/:id/handoff', async (request) => (await closing()).saveHandoff(await requireMember(request), uid.parse(request.params.id), z.object({ disposition: z.string().max(60).nullable().optional(), receivingService: z.string().max(300).nullable().optional(), levelOfCare: z.string().max(300).nullable().optional(), note: z.string().max(2000).nullable().optional(), endDate: dayString.nullable().optional(), shortNoticeReason: z.string().max(1000).nullable().optional() }).parse(request.body)));
  app.post<{ Params: { id: string; taskId: string } }>('/api/closings/:id/tasks/:taskId', async (request) => (await closing()).resolveTask(await requireMember(request), uid.parse(request.params.id), uid.parse(request.params.taskId), z.object({ action: z.enum(['done', 'reassign', 'cancel']), to: z.string().max(100).nullable().optional(), reason: z.string().max(500).nullable().optional() }).parse(request.body)));
  app.post<{ Params: { id: string; referralId: string } }>('/api/closings/:id/referrals/:referralId', async (request) => (await closing()).resolveReferral(await requireMember(request), uid.parse(request.params.id), uid.parse(request.params.referralId), z.object({ action: z.enum(['close', 'hand_over']), reason: z.string().max(10).nullable().optional(), note: z.string().max(1000).nullable().optional() }).parse(request.body)));
  app.post<{ Params: { id: string } }>('/api/closings/:id/request-approval', async (request) => (await closing()).requestApproval(await requireMember(request), uid.parse(request.params.id), z.object({ reviewerId: z.string().max(100).nullable().optional() }).parse(request.body ?? {}).reviewerId));
  app.post<{ Params: { id: string } }>('/api/closings/:id/approval', async (request) => { const b = z.object({ decision: z.enum(['approved', 'returned']), comment: z.string().max(2000).nullable().optional() }).parse(request.body); return (await closing()).decideApproval(await requireMember(request), uid.parse(request.params.id), b.decision, b.comment); });
  app.post<{ Params: { id: string } }>('/api/closings/:id/plan-response', async (request) => (await closing()).recordPlanResponse(await requireMember(request), uid.parse(request.params.id), z.object({ response: z.enum(['accepted', 'asked_for_more', 'not_accepted']), on: dayString, source: z.string().trim().min(3).max(300), note: z.string().max(2000).nullable().optional() }).parse(request.body)));
  app.post<{ Params: { id: string } }>('/api/closings/:id/no-response', async (request) => (await closing()).closeWithoutResponse(await requireMember(request), uid.parse(request.params.id), z.object({ reason: z.string().trim().min(10).max(1000) }).parse(request.body).reason));
  app.post<{ Params: { id: string } }>('/api/closings/:id/close', async (request) => (await closing()).close(await requireMember(request), uid.parse(request.params.id)));
  app.post<{ Params: { id: string } }>('/api/closings/:id/cancel', async (request) => (await closing()).cancel(await requireMember(request), uid.parse(request.params.id), z.object({ reason: z.string().trim().min(10).max(1000) }).parse(request.body).reason));
  app.put('/api/casework/authorization-alert-days', async (request) => { const b = z.object({ days: z.array(z.number().int().min(1).max(180)).min(1).max(6), unitPercent: z.number().int().min(50, 'Use 50 percent or more.').max(100).optional() }).parse(request.body); return (await import('../modules/casework/authorization.js')).saveAlertDays(await requireMember(request), b.days, b.unitPercent); });
  app.post<{ Params: { id: string } }>('/api/members/:id/authorization/renewal', async (request, reply) => { reply.code(201); return (await import('../modules/casework/authorization.js')).startRenewal(await requireMember(request), z.string().uuid().parse(request.params.id)); });
  app.post<{ Params: { id: string } }>('/api/members/:id/authorization/renewal/continue', async (request) => (await import('../modules/casework/authorization.js')).decideContinue(await requireMember(request), z.string().uuid().parse(request.params.id),
    z.object({ decision: z.enum(['continue', 'step_down']), note: z.string().trim().min(10, 'Enter a brief reason.').max(2000) }).parse(request.body)));
  app.post<{ Params: { id: string } }>('/api/members/:id/authorization/renewal/review', async (request) => (await import('../modules/casework/authorization.js')).requestPacketReview(await requireMember(request), z.string().uuid().parse(request.params.id),
    z.object({ reviewerId: z.string().max(100).nullable().optional() }).parse(request.body ?? {}).reviewerId));
  app.post<{ Params: { id: string } }>('/api/authorizations/:id/packet-review', async (request) => (await import('../modules/casework/authorization.js')).decidePacketReview(await requireMember(request), z.string().uuid().parse(request.params.id),
    ...(() => { const b = z.object({ decision: z.enum(['approved', 'returned']), comment: z.string().max(2000).nullable().optional() }).parse(request.body); return [b.decision, b.comment] as const; })()));
  app.post<{ Params: { id: string } }>('/api/authorizations/:id/info-request', async (request) => (await import('../modules/casework/authorization.js')).recordInfoRequest(await requireMember(request), z.string().uuid().parse(request.params.id),
    z.object({ what: z.string().min(1).max(2000), askedOn: dayString.nullable().optional(), dueOn: dayString }).parse(request.body)));
  app.post<{ Params: { id: string } }>('/api/authorizations/:id/info-reply', async (request) => { const auth = await import('../modules/casework/authorization.js'); const ctx = await requireMember(request);
    const body = z.object({ repliedOn: dayString.nullable().optional(), reference: z.string().max(200).nullable().optional(), proofDocumentId: z.string().uuid().nullable().optional() }).parse(request.body); auth.requireProof(body); return auth.recordInfoReply(ctx, z.string().uuid().parse(request.params.id), body); });
  app.post<{ Params: { id: string } }>('/api/authorizations/:id/decision', async (request) => (await import('../modules/casework/authorization.js')).recordDecision(await requireMember(request), z.string().uuid().parse(request.params.id),
    z.object({ decision: z.enum(['approved', 'partial', 'denied']), decisionOn: dayString.nullable().optional(), planReference: z.string().max(60).nullable().optional(), startDate: dayString.nullable().optional(), endDate: dayString.nullable().optional(), unitsAuthorized: z.number().min(0).max(100000).nullable().optional(), reason: z.string().max(2000).nullable().optional(), evidenceSource: z.enum(['portal', 'letter', 'plan_file', 'electronic', 'phone']).nullable().optional(), evidenceDocumentId: z.uuid().nullable().optional() }).parse(request.body)));
  app.get<{ Querystring: { mine?: string } }>('/api/authorizations/worklist', async (request) => (await import('../modules/casework/auth-use.js')).authWorklist(await requireMember(request), { mine: request.query.mine === '1' }));
  app.get<{ Params: { id: string } }>('/api/authorizations/:id/use', async (request) => (await import('../modules/casework/auth-use.js')).authUse(await requireMember(request), z.string().uuid().parse(request.params.id)));
  app.post<{ Params: { id: string } }>('/api/members/:id/authorization/streamlined', async (request) => (await import('../modules/casework/authorization.js')).startStreamlined(await requireMember(request), z.string().uuid().parse(request.params.id), z.object({ startedOn: dayString.nullable().optional() }).parse(request.body ?? {}).startedOn));

  /** The executive director's figures: totals only (modules/home/agency-totals.ts). */
  app.get('/api/home/agency-totals', async (request) => {
    const ctx = await requireMember(request);
    if (!seesAgencyTotals(ctx)) throw forbidden();
    return { totals: await agencyTotals(ctx) };
  });

  /** My Work: what to do now, for the signed-in person (CM-S01). */
  app.get('/api/home/my-work', async (request) => {
    const ctx = await requireMember(request);
    return myWork(ctx);
  });

  app.get<{ Params: { id: string }; Querystring: { before?: string; objects?: string; episode?: string; from?: string; to?: string; staff?: string; q?: string; told?: string } }>('/api/members/:id/timeline', async (request) => {
    const ctx = await requireMember(request);
    if (!isUuid(request.params.id)) throw notFound('Member');
    await getRecord(ctx, 'member', request.params.id);
    const { memberTimeline } = await import('../modules/casework/timeline.js');
    const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional();
    const f = z.object({ episode: z.string().uuid().optional(), from: day, to: day, staff: z.string().max(200).optional(), q: z.string().max(200).optional(), told: z.string().max(1).optional() }).parse(request.query);
    return memberTimeline(ctx, request.params.id, { before: request.query.before ?? null, objects: request.query.objects ? request.query.objects.split(',') : undefined, episodeId: f.episode, from: f.from, to: f.to, staff: f.staff, q: f.q, told: f.told === '1' });
  });

  /** Global search across the record types the person can see. */
  app.get<{ Querystring: { q?: string; initials?: string } }>('/api/search', async (request) => {
    const ctx = await requireMember(request);
    const q = (request.query.q ?? '').trim();
    if (q.length < 2) return { groups: [], alike: [], near: [] };
    const { searchAll } = await import('../modules/records/search.js');
    return searchAll(ctx, q, 6, request.query.initials === '1');
  });
  void isUuid; void tableOf;
}
