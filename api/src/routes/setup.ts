// Setup: the agency's own details, people, roles, teams and everything an agency can customise
// (fields, dropdown lists, page layouts), plus the audit trail and notifications.
import '../modules/casework/auth-actions.js';
import { acceptInvitation, addStaffMember, cancelInvitation, correctEmail, neverJoined, readInvitation, saveStaffFacts } from '../modules/workforce/access.js';
import { myWork } from '../modules/casework/my-work.js';
import { supervisorDashboard } from '../modules/casework/supervisor.js';
import { recheckWhere } from '../modules/billing/lines.js';
import { endAllSessions, IDLE_MINUTES, liveSessions, MAX_HOURS, resetTwoStep } from '../auth/sessions.js';
import { publicBaseUrl } from '../modules/scheduling/access.js';
import { randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { fromNodeHeaders } from 'better-auth/node';
import { auth } from '../auth/auth.js';
import { EXPIRY_WARNING_DAYS, forgetPasswordExpiry, lockedUntil, passwordExpires } from '../auth/passwords.js';
import { dayIn } from '../lib/agency-date.js';
import '../modules/security/emergency-access.js';
import { hoursFor } from '../modules/security/sign-in.js';
import { query } from '../db/client.js';
import { now } from '../lib/clock.js';
import { assertCan, isUuid, requireMember, requireUser } from '../lib/context.js';
import { badRequest, conflict, forbidden, notFound, HttpError } from '../lib/errors.js';
import { audit } from '../platform/audit.js';
import { NEVER_TRAINEE } from '../platform/default-roles.js';
import { tableOf } from '../platform/ddl.js';
import { agencyObjects, getRecord, invalidateAgencySetup, picklistOptions, resolveObject } from '../platform/engine.js';
import { changesFor } from '../platform/fields.js';
import { allPermissionKeys } from '../platform/permissions.js';
import { changeLines } from '../platform/readable.js';
import { allObjects, getObject, getPicklist, slug } from '../platform/registry.js';
import '../modules/setup/history.js';
import { refreshResults, stageListProblem } from '../platform/stages.js';
// Loaded with the server, so its table is made at start.
import * as closingModule from '../modules/casework/closing.js';

const customTypes = ['text', 'textarea', 'number', 'currency', 'percent', 'date', 'datetime', 'boolean', 'picklist', 'multipicklist', 'email', 'phone', 'url', 'lookup', 'user', 'tags'] as const;

export async function setupRoutes(app: FastifyInstance) {
  // ----- Agency -----
  app.patch('/api/setup/agency', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'setup.agency');
    const body = z.object({
      name: z.string().min(2).max(120).optional(), legalName: z.string().max(200).nullable().optional(), npi: z.string().regex(/^\d{10}$/, 'Enter a 10-digit NPI.').nullable().optional(),
      taxId: z.string().regex(/^\d{9}$/, 'Enter a 9-digit tax ID.').nullable().optional(), timezone: z.string().max(60).optional(), phone: z.string().max(30).nullable().optional(),
      address: z.record(z.string(), z.string()).nullable().optional(),
      branding: z.object({ primaryColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(), logoUrl: z.string().max(500).optional(), appName: z.string().max(40).optional(), printLogo: z.boolean().optional(), printHeader: z.string().max(200, 'Use 200 characters or fewer.').optional(), printFooter: z.string().max(300, 'Use 300 characters or fewer.').optional() }).optional(),
      settings: z.record(z.string(), z.unknown()).optional(),
    }).parse(request.body);
    if (body.timezone) { try { new Intl.DateTimeFormat('en-US', { timeZone: body.timezone }); } catch { throw badRequest('Choose a valid time zone.'); } }
    // What SupportSync decides about an agency (its kind, its BAA, its package) is changed in the console only.
    // Areas with their own rules for turning on keep their settings behind their own routes.
    for (const key of ['platform', 'entitlements', 'knownObjects', 'roleGrantsVersion', 'knownSpecialPermissions', 'foster', 'meds', 'prescribing', 'time', 'security', 'assistant']) if (body.settings) delete body.settings[key];
    const current = ctx.agency;
    await query(
      `update agency set name = $2, legal_name = $3, npi = $4, tax_id = $5, timezone = $6, phone = $7, address = $8, branding = $9, settings = settings || $10::jsonb, updated_at = $11 where id = $1`,
      [current.id, body.name ?? current.name, body.legalName === undefined ? current.legal_name : body.legalName, body.npi === undefined ? current.npi : body.npi, body.taxId === undefined ? current.tax_id : body.taxId,
        body.timezone ?? current.timezone, body.phone === undefined ? current.phone : body.phone, JSON.stringify(body.address === undefined ? current.address : body.address),
        JSON.stringify({ ...current.branding, ...(body.branding ?? {}) }), JSON.stringify(body.settings ?? {}), now()],
    );
    await audit({ agencyId: current.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', summary: 'Changed agency details', ip: ctx.ip });
    return { ok: true };
  });

  // The signed-in person's session: also used by the web app to record activity after "Stay signed in".
  app.get('/api/session', async (request) => {
    const user = await requireUser(request);
    return { ok: true, user_id: user.id, idle_minutes: IDLE_MINUTES, max_hours: MAX_HOURS };
  });

  // ----- People -----
  app.get('/api/setup/users', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'setup.users');
    const users = await query(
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
    acceptInvitation(request.params.token, z.object({ name: z.string().min(1).max(120).optional(), password: z.string().min(12, 'Use at least 12 characters.').max(128).optional() }).parse(request.body ?? {})));

  // An administrator sends someone a password reset link (they choose the new password themselves).
  app.post<{ Params: { id: string } }>('/api/setup/users/:id/reset-password', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'setup.users');
    const body = z.object({ signOutEverywhere: z.boolean().default(true) }).parse(request.body ?? {});
    const [target] = await query<{ user_id: string; email: string; name: string }>(`select m.user_id, u.email, u.name from membership m join "user" u on u.id = m.user_id where m.id = $1 and m.agency_id = $2`, [request.params.id, ctx.agency.id]);
    if (!target) throw notFound('Person');
    await auth.api.requestPasswordReset({ body: { email: target.email, redirectTo: `${publicBaseUrl()}/reset-password` } });
    if (body.signOutEverywhere) await query(`delete from session where user_id = $1`, [target.user_id]);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', summary: `Sent a password reset link to ${target.name}${body.signOutEverywhere ? ' and signed them out everywhere' : ''}`, ip: ctx.ip });
    return { ok: true, email: target.email };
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
    if (!target) throw notFound('Staff member');
    if (body.roleId) {
      assertCan(ctx, 'setup.roles');
      const role = await query(`select 1 from role where id = $1 and agency_id = $2`, [body.roleId, ctx.agency.id]);
      if (!role.length) throw badRequest('Select a role.');
    }
    if (body.teamId && !(await query(`select 1 from team where id = $1 and agency_id = $2`, [body.teamId, ctx.agency.id])).length) throw badRequest('Select a team.');
    if (body.status === 'deactivated' && target.user_id === ctx.user.id) throw badRequest('You cannot deactivate your own access.');
    if (body.status === 'deactivated' && target.status === 'active' && !body.leaveOpen) { const { openWorkOf } = await import('../modules/workforce/handover.js'); const [w] = await openWorkOf(ctx, [String(target.user_id)]); if (w?.items.length) throw new HttpError(409, 'open_work', `${w.name} has open work: ${w.items.map((x) => `${x.label.toLowerCase()} (${x.n})`).join(', ')}. Hand it over first, or deactivate and leave it.`); }
    if (body.status === 'active' && target.status !== 'active' && await neverJoined(ctx.agency.id, target.email)) throw badRequest('This person has not joined yet. Create a new invitation.');
    // An agency must always keep at least one active person who can manage users and roles.
    if ((body.status === 'deactivated' || body.roleId) && target.status === 'active') {
      const admins = await query<{ id: string }>(`select m.id from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.status = 'active' and r.permissions @> array['setup.users','setup.roles']`, [ctx.agency.id]);
      const stillAdmin = body.status !== 'deactivated' && (!body.roleId || (await query(`select 1 from role where id = $1 and permissions @> array['setup.users','setup.roles']`, [body.roleId])).length > 0);
      if (admins.length === 1 && admins[0]!.id === target.id && !stillAdmin) throw badRequest('This is the only person who can manage users and roles. Give that access to someone else first.');
    }
    if (body.email) await correctEmail(ctx, target.user_id, body.email);
    await query(`update membership set role_id = $2, team_id = $3, status = $4, updated_at = $5 where id = $1`,
      [target.id, body.roleId ?? target.role_id, body.teamId === undefined ? target.team_id : body.teamId, body.status ?? target.status, now()]);
    // Everything else about the person is on their staff profile.
    await saveStaffFacts(ctx, target.user_id, { supervisor_id: body.supervisorUserId, job_title: body.title, credential_suffix: body.credentials, npi: body.npi, work_phone: body.phone, languages: body.languages, staff_classification: body.staffClassification });
    if (body.status === 'deactivated') {
      await (await import('../modules/workforce/handover.js')).afterLeaving(ctx.agency.id, String(target.user_id), ctx.user.id);
      await query(`delete from session where user_id = $1`, [target.user_id]);
      await query(`update invitation set revoked_at = $3 where agency_id = $1 and email = $2 and accepted_at is null and revoked_at is null`, [ctx.agency.id, target.email, now()]);
      await (await import('../modules/scheduling/interop.js')).revokeCalendarAccessOf(ctx.agency.id, String(target.user_id), { id: ctx.user.id, name: ctx.user.name, ip: ctx.ip });
    }
    // Charges held only because this person's staff type was missing are checked again now that it is known.
    if (body.staffClassification !== undefined || (body.npi !== undefined && body.npi !== target.npi)) await recheckWhere(ctx, "t.rendering_user_id = $2 and t.status = 'held'", [target.user_id]);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', object: 'user', recordId: target.user_id, summary: `Changed a person’s access: ${Object.keys(body).join(', ')}`, ip: ctx.ip });
    return { ok: true };
  });

  // ----- Roles -----
  app.get('/api/setup/roles', async (request) => {
    const ctx = await requireMember(request);
    const roles = await query(`select r.id, r.key, r.name, r.description, r.permissions, r.record_access, r.system, (select count(*)::int from membership m where m.role_id = r.id and m.status = 'active') as people from role r where r.agency_id = $1 order by r.system desc, r.name`, [ctx.agency.id]);
    return { roles: ctx.can('setup.roles') || ctx.can('setup.users') ? roles : roles.map((r) => ({ id: r.id, name: r.name })) };
  });

  const roleSchema = z.object({ name: z.string().min(2).max(80), description: z.string().max(400).nullable().optional(), permissions: z.array(z.string()), recordAccess: z.enum(['own', 'team', 'all']) });

  app.post('/api/setup/roles', async (request, reply) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'setup.roles');
    const body = roleSchema.parse(request.body);
    const valid = new Set(allPermissionKeys());
    const key = `custom_${slug(body.name)}_${randomBytes(3).toString('hex')}`;
    const [row] = await query(`insert into role (agency_id, key, name, description, permissions, record_access, system, created_at, updated_at) values ($1,$2,$3,$4,$5,$6,false,$7,$7) returning id`, [ctx.agency.id, key, body.name, body.description ?? null, body.permissions.filter((p) => valid.has(p)), body.recordAccess, now()]);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', summary: `Created role ${body.name}`, ip: ctx.ip });
    reply.code(201);
    return row;
  });

  app.patch<{ Params: { id: string } }>('/api/setup/roles/:id', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'setup.roles');
    const body = roleSchema.partial().parse(request.body);
    const [role] = await query<{ id: string; key: string; name: string; permissions: string[] }>(`select id, key, name, permissions from role where id = $1 and agency_id = $2`, [request.params.id, ctx.agency.id]);
    if (!role) throw notFound('Role');
    const valid = new Set(allPermissionKeys());
    const permissions = body.permissions?.filter((p) => valid.has(p));
    if (role.key === 'trainee' && permissions?.some((p) => NEVER_TRAINEE.includes(p))) throw badRequest('A trainee can never download, share or export recordings and transcripts.');
    if (permissions && role.id === ctx.role.id && (!permissions.includes('setup.roles') || !permissions.includes('setup.users'))) throw badRequest('You cannot remove your own access to manage users and roles.');
    await query(`update role set name = coalesce($2, name), description = coalesce($3, description), permissions = coalesce($4, permissions), record_access = coalesce($5, record_access), updated_at = $6 where id = $1`, [role.id, body.name ?? null, body.description ?? null, permissions ?? null, body.recordAccess ?? null, now()]);
    const added = permissions?.filter((p) => !role.permissions.includes(p)) ?? [];
    const removed = permissions ? role.permissions.filter((p) => !permissions.includes(p)) : [];
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', object: 'role', recordId: role.id, recordLabel: role.name, summary: `Changed role ${role.name}`, changes: { permissions: { from: removed, to: added } }, ip: ctx.ip });
    return { ok: true };
  });

  app.delete<{ Params: { id: string } }>('/api/setup/roles/:id', async (request, reply) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'setup.roles');
    const [role] = await query<{ system: boolean; name: string }>(`select system, name from role where id = $1 and agency_id = $2`, [request.params.id, ctx.agency.id]);
    if (!role) throw notFound('Role');
    if (role.system) throw badRequest('Standard roles cannot be deleted. You can change what they allow.');
    const used = await query(`select 1 from membership where role_id = $1 limit 1`, [request.params.id]);
    if (used.length) throw badRequest('People still have this role. Move them to another role first.');
    await query(`delete from invitation where role_id = $1`, [request.params.id]);
    await query(`delete from role where id = $1`, [request.params.id]);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', summary: `Deleted role ${role.name}`, ip: ctx.ip });
    return reply.code(204).send();
  });

  // ----- Teams -----
  app.post('/api/setup/teams', async (request, reply) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'setup.users');
    const body = z.object({ name: z.string().min(1).max(80), description: z.string().max(300).nullable().optional(), leadUserId: z.string().nullable().optional() }).parse(request.body);
    const [row] = await query(`insert into team (agency_id, name, description, lead_user_id, created_at) values ($1,$2,$3,$4,$5) returning id`, [ctx.agency.id, body.name, body.description ?? null, body.leadUserId ?? null, now()]);
    reply.code(201);
    return row;
  });
  app.patch<{ Params: { id: string } }>('/api/setup/teams/:id', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'setup.users');
    const body = z.object({ name: z.string().min(1).max(80).optional(), description: z.string().max(300).nullable().optional(), leadUserId: z.string().nullable().optional() }).parse(request.body);
    await query(`update team set name = coalesce($3, name), description = coalesce($4, description), lead_user_id = case when $5 then $6 else lead_user_id end where id = $1 and agency_id = $2`, [request.params.id, ctx.agency.id, body.name ?? null, body.description ?? null, body.leadUserId !== undefined, body.leadUserId ?? null]);
    return { ok: true };
  });
  app.delete<{ Params: { id: string } }>('/api/setup/teams/:id', async (request, reply) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'setup.users');
    await query(`delete from team where id = $1 and agency_id = $2`, [request.params.id, ctx.agency.id]);
    return reply.code(204).send();
  });

  // ----- Customisation: fields, layouts, dropdown lists -----
  app.get<{ Params: { object: string } }>('/api/setup/objects/:object', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'setup.customize');
    const base = getObject(request.params.object);
    if (!base) throw notFound('Record type');
    const [override] = await query<{ config: Record<string, unknown> }>(`select config from object_override where agency_id = $1 and object = $2`, [ctx.agency.id, base.key]);
    const customFields = await query(`select id, key, label, type, config, section, position, active from custom_field where agency_id = $1 and object = $2 order by position, created_at`, [ctx.agency.id, base.key]);
    const { hooks: _hooks, ...plain } = base;
    return { base: plain, override: override?.config ?? {}, customFields };
  });

  app.put<{ Params: { object: string } }>('/api/setup/objects/:object', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'setup.customize');
    const base = getObject(request.params.object);
    if (!base) throw notFound('Record type');
    const sectionSchema = z.object({ key: z.string().max(60), label: z.string().min(1).max(80), columns: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]).optional(), fields: z.array(z.string()), collapsed: z.boolean().optional() });
    const body = z.object({
      label: z.string().min(1).max(60).optional(), plural: z.string().min(1).max(60).optional(), fieldLabels: z.record(z.string(), z.string().max(80)).optional(), fieldHelp: z.record(z.string(), z.string().max(300)).optional(),
      hiddenFields: z.array(z.string()).optional(), requiredFields: z.array(z.string()).optional(), sections: z.array(sectionSchema).optional(), listColumns: z.array(z.string()).optional(),
    }).parse(request.body);
    const baseRequired = new Set(base.fields.filter((f) => f.required).map((f) => f.key));
    if (body.hiddenFields?.some((k) => baseRequired.has(k))) throw badRequest('Required fields cannot be hidden.');
    await query(`insert into object_override (agency_id, object, config, updated_at) values ($1,$2,$3,$4) on conflict (agency_id, object) do update set config = excluded.config, updated_at = excluded.updated_at`, [ctx.agency.id, base.key, JSON.stringify(body), now()]);
    invalidateAgencySetup(ctx.agency.id);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', object: base.key, summary: `Customized ${base.plural}`, ip: ctx.ip });
    return { ok: true };
  });

  const fieldSchema = z.object({
    label: z.string().min(1).max(80), type: z.enum(customTypes), section: z.string().max(60).nullable().optional(), required: z.boolean().optional(), help: z.string().max(300).optional(),
    sensitive: z.boolean().optional(), picklist: z.string().optional(), ref: z.string().optional(), options: z.array(z.string().min(1).max(80)).max(200).optional(), position: z.number().int().optional(),
  });

  app.post<{ Params: { object: string } }>('/api/setup/objects/:object/fields', async (request, reply) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'setup.customize');
    const base = getObject(request.params.object);
    if (!base) throw notFound('Record type');
    const body = fieldSchema.parse(request.body);
    const key = `c_${slug(body.label).slice(0, 40)}`;
    if (key === 'c_') throw badRequest('Give the field a name with letters or numbers.');
    const exists = await query(`select 1 from custom_field where agency_id = $1 and object = $2 and key = $3`, [ctx.agency.id, base.key, key]);
    if (exists.length || base.fields.some((f) => f.key === key)) throw conflict('A field with this name already exists.');
    const config: Record<string, unknown> = { required: body.required ?? false, help: body.help, sensitive: body.sensitive ?? false };
    if (body.type === 'picklist' || body.type === 'multipicklist') {
      if (body.picklist && getPicklist(body.picklist)) config.picklist = body.picklist;
      else {
        if (!body.options?.length) throw badRequest('Add at least one option.');
        // The field gets its own list, stored as an agency dropdown list.
        const listKey = `custom.${base.key}.${key}`;
        await query(`insert into picklist_override (agency_id, key, options, updated_at) values ($1,$2,$3,$4) on conflict (agency_id, key) do update set options = excluded.options`, [ctx.agency.id, listKey, JSON.stringify(body.options.map((o) => ({ value: slug(o), label: o }))), now()]);
        config.picklist = listKey;
      }
    }
    if (body.type === 'lookup') {
      if (!body.ref || !getObject(body.ref)) throw badRequest('Choose which record type this field links to.');
      config.ref = body.ref;
    }
    const [row] = await query(`insert into custom_field (agency_id, object, key, label, type, config, section, position, created_at, updated_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$9) returning id, key`, [ctx.agency.id, base.key, key, body.label, body.type, JSON.stringify(config), body.section ?? null, body.position ?? 100, now()]);
    invalidateAgencySetup(ctx.agency.id);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', object: base.key, summary: `Added field "${body.label}" to ${base.plural}`, ip: ctx.ip });
    reply.code(201);
    return row;
  });

  app.patch<{ Params: { id: string } }>('/api/setup/fields/:id', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'setup.customize');
    const body = fieldSchema.partial().extend({ active: z.boolean().optional() }).parse(request.body);
    const [field] = await query<{ id: string; config: Record<string, unknown>; label: string }>(`select id, config, label from custom_field where id = $1 and agency_id = $2`, [request.params.id, ctx.agency.id]);
    if (!field) throw notFound('Field');
    const config = { ...field.config, ...(body.required !== undefined ? { required: body.required } : {}), ...(body.help !== undefined ? { help: body.help } : {}), ...(body.sensitive !== undefined ? { sensitive: body.sensitive } : {}) };
    await query(`update custom_field set label = coalesce($2, label), section = case when $3 then $4 else section end, position = coalesce($5, position), active = coalesce($6, active), config = $7, updated_at = $8 where id = $1`, [field.id, body.label ?? null, body.section !== undefined, body.section ?? null, body.position ?? null, body.active ?? null, JSON.stringify(config), now()]);
    invalidateAgencySetup(ctx.agency.id);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', summary: `Changed field "${field.label}"`, ip: ctx.ip });
    return { ok: true };
  });

  app.put<{ Params: { key: string } }>('/api/setup/picklists/:key', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'setup.customize');
    const key = request.params.key;
    const base = getPicklist(key);
    const isCustom = key.startsWith('custom.');
    if (!base && !isCustom) throw notFound('Dropdown list');
    if (base?.locked) throw forbidden('This list follows an outside standard or drives the software’s own steps, so its values are fixed.');
    const body = z.object({ options: z.array(z.object({ value: z.string().max(80).optional(), label: z.string().min(1).max(120), color: z.string().max(20).optional(), active: z.boolean().optional(), closed: z.boolean().optional(), pipelines: z.array(z.string().max(80)).max(20).optional(),
      outcome: z.enum(['won', 'lost']).nullable().optional(), probability: z.number().min(0).max(100).nullable().optional(), forecast: z.enum(['pipeline', 'best_case', 'commit', 'omitted']).nullable().optional(), required: z.array(z.string().max(80)).max(20).optional(), roles: z.array(z.string().max(80)).max(20).optional(),
      guidance: z.string().max(500).optional(), stale_days: z.number().int().min(1).max(365).nullable().optional(), forward_only: z.boolean().optional(), reverse: z.string().max(120).optional() })).min(1).max(300) }).parse(request.body);
    const seen = new Set<string>();
    const options = body.options.map((o) => {
      const value = o.value || slug(o.label);
      if (seen.has(value)) throw badRequest(`"${o.label}" is listed twice.`);
      seen.add(value);
      return { ...o, value, ...(o.outcome ? { closed: true } : {}) };
    });
    // A stage can only ask for fields the record has. One the server never lets a person fill would stop everybody.
    const staged = options.some((o) => o.required?.length) ? (await Promise.all(allObjects().filter((o) => o.stageField && o.fields.some((f) => f.key === o.stageField && f.picklist === key)).map((o) => resolveObject(ctx.agency.id, o.key)))) : [];
    for (const o of options) for (const need of o.required ?? []) if (!staged.some((s) => s.fields.some((f) => f.key === need && !f.readOnly))) throw badRequest(`${o.label}: a required field is no longer on the record. Remove it from the stage.`);
    // Values already used on records can be retired (hidden from new entries) but not removed.
    for (const original of base?.options ?? []) if (!seen.has(original.value)) options.push({ ...original, active: false });
    const wrong = stageListProblem(key, options); if (wrong) throw badRequest(wrong);
    await query(`insert into picklist_override (agency_id, key, options, updated_at) values ($1,$2,$3,$4) on conflict (agency_id, key) do update set options = excluded.options, updated_at = excluded.updated_at`, [ctx.agency.id, key, JSON.stringify(options), now()]);
    invalidateAgencySetup(ctx.agency.id); await refreshResults(ctx.agency.id, key, options);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', summary: `Changed dropdown list ${base?.label ?? key}`, ip: ctx.ip });
    return { ok: true };
  });

  app.delete<{ Params: { key: string } }>('/api/setup/picklists/:key', async (request, reply) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'setup.customize');
    const key = request.params.key; const base = getPicklist(key); if (!base) throw badRequest('Only standard lists can be reset.');
    // Options the agency added stay on the records that have them, so they are kept and no longer offered.
    const added = (await picklistOptions(ctx.agency.id, key)).filter((o) => !base.options.some((b) => b.value === o.value)).map((o) => ({ ...o, active: false }));
    if (added.length) await query(`update picklist_override set options = $3, updated_at = $4 where agency_id = $1 and key = $2`, [ctx.agency.id, key, JSON.stringify([...base.options, ...added]), now()]);
    else await query(`delete from picklist_override where agency_id = $1 and key = $2`, [ctx.agency.id, key]);
    invalidateAgencySetup(ctx.agency.id); await refreshResults(ctx.agency.id, key, [...base.options, ...added]);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', summary: `Reset dropdown list ${base.label}`, ip: ctx.ip });
    return reply.code(204).send();
  });

  // ----- Audit trail -----
  app.post('/api/audit/query', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'audit.view');
    const body = z.object({ userId: z.string().optional(), action: z.string().optional(), object: z.string().optional(), recordId: z.string().optional(), from: z.string().optional(), to: z.string().optional(), q: z.string().max(100).optional(), page: z.number().int().min(1).optional(), pageSize: z.number().int().min(1).max(200).optional() }).parse(request.body ?? {});
    const where = ['agency_id = $1'];
    const params: unknown[] = [ctx.agency.id];
    const add = (sql: string, value: unknown) => { params.push(value); where.push(sql.replace('?', `$${params.length}`)); };
    if (body.userId) add('user_id = ?', body.userId);
    if (body.action) add('action = ?', body.action);
    if (body.object) add('object = ?', body.object);
    if (body.recordId) add('record_id = ?', body.recordId);
    if (body.from) add('at >= ?::timestamptz', body.from);
    if (body.to) add('at <= ?::timestamptz', body.to);
    if (body.q) add("(coalesce(summary,'') || ' ' || coalesce(record_label,'') || ' ' || coalesce(user_name,'')) ilike ?", `%${body.q}%`);
    const pageSize = body.pageSize ?? 50;
    const page = body.page ?? 1;
    const [entries, count] = await Promise.all([
      query<{ object: string | null; changes: Record<string, unknown> | null }>(`select id, at, user_id, user_name, action, object, record_id, record_label, summary, changes, reason, ip from audit_log where ${where.join(' and ')} order by at desc, id desc limit ${pageSize} offset ${(page - 1) * pageSize}`, params),
      query<{ count: number }>(`select count(*)::int as count from audit_log where ${where.join(' and ')}`, params),
    ]);
    const types = new Map((await agencyObjects(ctx.agency.id)).map((o) => [o.key, o]));
    const lines = await changeLines(ctx, entries.map((e) => ({ object: e.object, changes: changesFor(ctx, types.get(e.object ?? ''), e.changes) })));
    return { entries: entries.map(({ changes: _, ...e }, i) => ({ ...e, lines: lines[i]! })), total: count[0]?.count ?? 0, page, pageSize };
  });

  // ----- Notifications -----
  app.get('/api/notifications', async (request) => {
    const ctx = await requireMember(request);
    const items = await query(`select id, kind, title, body, link, read_at, created_at from notification where agency_id = $1 and user_id = $2 and archived_at is null and (snoozed_until is null or snoozed_until <= $3) order by created_at desc limit 100`, [ctx.agency.id, ctx.user.id, now()]);
    return { items, unread: items.filter((i) => !i.read_at).length };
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
    const { policyOf, DEFAULT_POLICY } = await import('../auth/policy.js');
    const people = await query<{ id: string; email?: string; two_factor_enabled: boolean | null; sessions: number; last_sign_in: Date | null; locked_until?: Date | null }>(
      `select u.id, u.email, u.two_factor_enabled, (select count(*)::int from session s where s.user_id = u.id and s.expires_at > now()) as sessions,
              (select max(at) from auth_event e where e.user_id = u.id and e.outcome = 'success') as last_sign_in
         from membership m join "user" u on u.id = m.user_id where m.agency_id = $1 and m.status = 'active'`, [ctx.agency.id]);
    // Only people with failures today can be locked, so nobody else is looked up.
    const failing = new Set((await query<{ email: string }>(`select distinct lower(email) as email from auth_event where outcome = 'failed' and email is not null and at > $1`, [new Date(now().getTime() - 86_400_000)])).map((r) => r.email));
    for (const p of people) p.locked_until = p.email && failing.has(p.email.toLowerCase()) ? await lockedUntil(p.email) : null;
    return { policy: policyOf(ctx.agency as unknown as { settings: Record<string, unknown> }), defaults: DEFAULT_POLICY, people: people.map(({ email: _email, ...p }) => p), roles: await query(`select id, name, 'setup.users' = any(permissions) as admin from role where agency_id = $1 order by name`, [ctx.agency.id]), canEdit: ctx.can('setup.customize') };
  });
  app.put('/api/admin/security', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'setup.customize');
    const { policySchema, policyOf, forgetSessionLimits } = await import('../auth/policy.js');
    const patch = policySchema.parse(request.body ?? {});
    const before = policyOf(ctx.agency as unknown as { settings: Record<string, unknown> });
    delete patch.passwordExpirySince;
    const next = { ...before, ...patch };
    // Expiry turned on or made shorter: everyone gets the full reminder period first.
    if (next.passwordExpiryDays !== before.passwordExpiryDays) next.passwordExpirySince = next.passwordExpiryDays === null ? null : now().toISOString();
    if (next.accessHours && !next.accessHours.days.some(Boolean)) throw badRequest('Choose the hours for at least one day.');
    await query(`update agency set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{security}', $2::jsonb), updated_at = $3 where id = $1`, [ctx.agency.id, JSON.stringify(next), now()]);
    forgetSessionLimits(); forgetPasswordExpiry(); invalidateAgencySetup(ctx.agency.id);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', summary: `Changed the security policy: ${Object.keys(patch).filter((k) => JSON.stringify(patch[k as keyof typeof patch]) !== JSON.stringify(before[k as keyof typeof before])).join(', ') || 'no change'}`, changes: Object.fromEntries(Object.keys(patch).filter((k) => JSON.stringify(patch[k as keyof typeof patch]) !== JSON.stringify(before[k as keyof typeof before])).map((k) => [k, { from: before[k as keyof typeof before], to: patch[k as keyof typeof patch] }])), ip: ctx.ip });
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
    const rows = await query(
      `select e.id, e.at, e.email, e.user_id, u.name as user_name, e.outcome, e.method, e.ip, e.user_agent
         from auth_event e join membership m on m.user_id = e.user_id and m.agency_id = $1 left join "user" u on u.id = e.user_id
        where true ${where} order by e.at desc limit 200`, params);
    return { events: rows };
  });
  app.get('/api/me/access-hours', async (request) => {
    const ctx = await requireMember(request);
    return hoursFor(ctx);
  });
  app.get('/api/me/sign-in', async (request) => {
    const ctx = await requireMember(request);
    const due = await passwordExpires(ctx.user.id);
    return { password_expires_on: due && due.getTime() - now().getTime() < EXPIRY_WARNING_DAYS * 86_400_000 ? dayIn(ctx.agency.timezone, due) : null };
  });
  app.post<{ Params: { id: string } }>('/api/admin/users/:id/sign-out', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'setup.users');
    const [member] = await query<{ name: string }>(`select u.name from membership m join "user" u on u.id = m.user_id where m.agency_id = $1 and m.user_id = $2`, [ctx.agency.id, request.params.id]);
    if (!member) throw notFound('User');
    const ended = await endAllSessions(request.params.id);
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
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', summary: `Reset two-step verification for ${member.name}; they set it up again at next sign-in`, ip: ctx.ip });
    return { ok: true };
  });

  // ----- The signed-in person's sessions (Settings › Password and security) -----
  app.get('/api/me/sessions', async (request) => {
    const ctx = await requireUser(request);
    const session = await auth.api.getSession({ headers: fromNodeHeaders(request.headers) });
    const sessions = await liveSessions(ctx.id);
    return { sessions: sessions.map(({ token, ...rest }) => ({ ...rest, current: token === session?.session.token })) };
  });
  app.post('/api/me/sessions/:id/revoke', async (request) => {
    const ctx = await requireUser(request);
    const id = (request.params as { id: string }).id;
    const rows = await query<{ id: string }>(`delete from session where id = $1 and user_id = $2 returning id`, [id, ctx.id]);
    if (!rows.length) throw notFound('Session');
    await query(`delete from session_activity where session_id = $1`, [id]);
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
  app.get<{ Querystring: { scope?: string } }>('/api/home/supervisor', async (request) => {
    const ctx = await requireMember(request);
    if (!(ctx.role.key === 'supervisor' || ctx.can('setup.users') || ctx.can('setup.customize'))) throw forbidden('The supervisor dashboard is for supervisors.');
    return supervisorDashboard(ctx, request.query.scope === 'all' ? 'all' : 'team');
  });

  /** Case overview for one member (CM-S06). */
  app.get<{ Params: { id: string } }>('/api/members/:id/case', async (request) => {
    const ctx = await requireMember(request);
    const { caseOverview } = await import('../modules/casework/overview.js');
    return caseOverview(ctx, z.string().uuid().parse(request.params.id));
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
      method: z.enum(['in_person', 'phone', 'text', 'email', 'mail', 'video', 'street', 'collateral']), outcome: z.enum(['reached', 'reached_helper', 'left_message', 'no_answer', 'wrong_number', 'not_home', 'declined', 'booked', 'deceased']),
      attemptedAt: z.string().datetime({ offset: true }).nullable().optional(), minutes: z.number().int().min(0).max(600).nullable().optional(), contactUsed: z.string().max(200).nullable().optional(),
      comment: z.string().max(4000).nullable().optional(), nextAttemptOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(), placeOfService: z.string().max(4).nullable().optional(), source: z.enum(['quick_capture', 'activity']).optional(), agreed: z.enum(['yes', 'not_yet']).nullable().optional(), consentException: z.string().max(2000).nullable().optional(),
    }).parse(request.body);
    reply.code(201);
    return logContact(ctx, z.string().uuid().parse(request.params.id), body);
  });

  app.post<{ Params: { id: string } }>('/api/members/:id/unable-to-reach', async (request, reply) => {
    const ctx = await requireMember(request);
    const { proposeUnableToReach } = await import('../modules/casework/contact.js');
    reply.code(201);
    return proposeUnableToReach(ctx, z.string().uuid().parse(request.params.id), z.object({ note: z.string().max(2000) }).parse(request.body).note);
  });

  /** Authorization for ECM services on a member's case (flow phase 5). */
  const dayString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
  app.get<{ Params: { id: string } }>('/api/members/:id/authorization', async (request) => (await import('../modules/casework/authorization.js')).authorizationPanel(await requireMember(request), z.string().uuid().parse(request.params.id)));
  app.post<{ Params: { id: string } }>('/api/members/:id/authorization/request', async (request, reply) => {
    const body = z.object({ planFormId: z.string().uuid().nullable().optional(), route: z.enum(['portal', 'x12_278', 'fax', 'secure_email', 'phone', 'mail', 'in_person']), requestedOn: dayString.nullable().optional(), expedited: z.boolean().optional(), unitsRequested: z.number().min(0).max(100000).nullable().optional(), startDate: dayString.nullable().optional(), endDate: dayString.nullable().optional(), reference: z.string().max(200).nullable().optional(), overrideReason: z.string().max(1000).nullable().optional(), proofDocumentId: z.string().uuid().nullable().optional() }).parse(request.body);
    const auth = await import('../modules/casework/authorization.js'); const ctx = await requireMember(request); auth.requireProof(body);
    reply.code(201);
    return auth.submitRequest(ctx, z.string().uuid().parse(request.params.id), body);
  });
  /** Closing a case (flow phase 14). */
  const closing = async () => closingModule;
  const uid = z.string().uuid();
  app.get<{ Params: { id: string } }>('/api/episodes/:id/closing', async (request) => (await closing()).closingView(await requireMember(request), uid.parse(request.params.id)));
  app.post<{ Params: { id: string } }>('/api/episodes/:id/closing', async (request, reply) => { reply.code(201); return (await closing()).startReview(await requireMember(request), uid.parse(request.params.id)); });
  app.post<{ Params: { id: string } }>('/api/closings/:id/decide', async (request) => (await closing()).decide(await requireMember(request), uid.parse(request.params.id), z.object({ decision: z.enum(['continue', 'discontinue']), reason: z.string().trim().min(10, 'Say why, in a sentence.').max(2000) }).parse(request.body)));
  app.post<{ Params: { id: string } }>('/api/closings/:id/reasons', async (request) => (await closing()).saveReasons(await requireMember(request), uid.parse(request.params.id), z.object({ dhcsReason: z.string().max(4), detail: z.string().max(1000).nullable().optional(), loopReason: z.string().max(4).nullable().optional() }).parse(request.body)));
  app.post<{ Params: { id: string } }>('/api/closings/:id/discussion', async (request) => (await closing()).saveDiscussion(await requireMember(request), uid.parse(request.params.id), z.object({ discussed: z.boolean(), on: dayString.nullable().optional(), note: z.string().max(2000).nullable().optional(), whyNot: z.string().max(1000).nullable().optional() }).parse(request.body)));
  app.post<{ Params: { id: string } }>('/api/closings/:id/handoff', async (request) => (await closing()).saveHandoff(await requireMember(request), uid.parse(request.params.id), z.object({ receivingService: z.string().max(300).nullable().optional(), levelOfCare: z.string().max(300).nullable().optional(), note: z.string().max(2000).nullable().optional(), endDate: dayString.nullable().optional(), shortNoticeReason: z.string().max(1000).nullable().optional() }).parse(request.body)));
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
    z.object({ decision: z.enum(['continue', 'step_down']), note: z.string().trim().min(10, 'Say why, in a sentence.').max(2000) }).parse(request.body)));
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

  /** My Work: what to do now, for the signed-in person (CM-S01). */
  app.get('/api/home/my-work', async (request) => {
    const ctx = await requireMember(request);
    return myWork(ctx);
  });

  app.get<{ Params: { id: string }; Querystring: { before?: string; objects?: string } }>('/api/members/:id/timeline', async (request) => {
    const ctx = await requireMember(request);
    if (!isUuid(request.params.id)) throw notFound('Member');
    await getRecord(ctx, 'member', request.params.id);
    const { memberTimeline } = await import('../modules/casework/timeline.js');
    return memberTimeline(ctx, request.params.id, { before: request.query.before ?? null, objects: request.query.objects ? request.query.objects.split(',') : undefined });
  });

  /** Global search across the record types the person can see. */
  app.get<{ Querystring: { q?: string } }>('/api/search', async (request) => {
    const ctx = await requireMember(request);
    const q = (request.query.q ?? '').trim();
    if (q.length < 2) return { groups: [] };
    const { lookupSearch } = await import('../platform/engine.js');
    const keys = ['member', 'referral', 'episode', 'lead', 'organization', 'contact', 'opportunity', 'task', 'claim', 'authorization', 'payer', 'campaign', 'calendar_event', 'document', 'legacy_record', 'legacy_claim'];
    const { byPriorId } = await import('../modules/migration/kept.js');
    const groups = [];
    for (const key of keys) {
      if (!getObject(key) || !ctx.can(`${key}.view`)) continue;
      const object = await resolveObject(ctx.agency.id, key);
      const results = ['calendar_event', 'document'].includes(key) ? [] : await lookupSearch(ctx, key, q, 6, [], false); if (results.length < 6) results.push(...(await byPriorId(ctx, key, q, results.map((r) => r.id))));
      if (results.length) groups.push({ object: key, label: object.plural, results });
    }
    return { groups };
  });
  void isUuid; void tableOf;
}
