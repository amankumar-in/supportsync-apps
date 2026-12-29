// The console's agencies, requests, packages, onboarding projects, operators and audit trail; the client's own view of
// its onboarding; and the sales team's requests from an opportunity.
import { endOperator, leaveSales } from '../end-operator.js';
import { secondStepLacks, twoStepRule } from '../two-step.js';
import { papersOf, papersProblem } from '../support-access.js';
import { onlyManager } from '../operator-papers.js';
import { worksHere } from '../../../auth/devices.js';
import { CLOSING } from '../holdings.js';
import { requireConfirmed } from '../confirm.js';
import { runEndings } from '../endings.js';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { env } from '../../../env.js';
import { query } from '../../../db/client.js';
import { across } from '../../../db/scope.js';
import { now } from '../../../lib/clock.js';
import { DEFAULT_ZONE, dayIn } from '../../../lib/agency-date.js';
import { assertCan, requireMember } from '../../../lib/context.js';
import { badRequest, fieldError, forbidden, HttpError, needs, notFound } from '../../../lib/errors.js';
import { getRecord } from '../../../platform/engine.js';
import { accessOf, assertMayGive, assertAgencyScope, consoleAudit, OPERATOR_KEYS, requireOperator, verifyConsoleAudit, type Operator } from '../access.js';
import { MODULE_CATALOG } from '../entitlements.js';
import { addNote, addTask, changeProject, changeTask, getTemplate, hasProject, listProjects, projectByToken, projectView, remindClients, removeTask, saveTemplate, startProject, type Actor } from '../onboarding/projects.js';
import type { TemplateStage } from '../onboarding/template.js';
import { saveAnswer, setSelectedPlans } from '../readiness/questionnaire.js';
import { asMember, clientQuestionnaire } from '../readiness/http.js';
import { PLANS, PROGRAMS } from '../registry.js';
import { companyAgency, ensureCompanyWorkspace, joinCompany } from '../sales/company.js';
import { enterSales, onlySales } from '../sales/door.js';
import { platformInfo, TENANT_KINDS } from '../tenant-info.js';
import { assignPackage, listPackages, savePackage } from './packages.js';
import { changeTenant, inviteOperator, listTenants, provisionAgency, passwordLink, resendInvitation, revokeInvitation, resetDemo, runTenantEndDates, tenantDetail } from './provision.js';
import { closeRequest, listRequests, openRequest } from './requests.js';
import { saleFacts } from './sale-facts.js';
import { every, type Job } from '../../../lib/jobs.js';

type P = { Params: Record<string, string> };
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a date.');
const kind = z.enum(['production', 'demo', 'trial', 'practice', 'template']);
const status = z.enum(['not_started', 'in_progress', 'done', 'not_needed']);
const side = z.enum(['client', 'supportsync']);
const email = z.email('Enter a valid email address.');

export async function tenantRoutes(app: FastifyInstance) {
  const forAgency = async (request: FastifyRequest<P>, key?: string) => { const o = await requireOperator(request, key); assertAgencyScope(o, request.params.id!); return o; };
  const acting = (o: Operator): Actor & { operator: Operator } => ({ name: o.user.name, side: 'supportsync', operator: o });

  app.get('/api/console/me', async (request) => {
    const o = await requireOperator(request, undefined, { beforeTwoStep: true });
    const twoStep = { missing: await secondStepLacks(o.user.id, request.staff?.sessionId), off: (await twoStepRule()).off, /** A passkey is offered to somebody with a place in an agency. */ passkeys: await worksHere(o.user.id) };
    const company = await companyAgency();
    const beforeReal = { papers: papersProblem(await papersOf(o.user.id), dayIn(DEFAULT_ZONE, now())), ownPapers: await onlyManager(o.user.id), twoStep: await secondStepLacks(o.user.id, request.staff?.sessionId, true) };
    return { user: { id: o.user.id, name: o.user.name, email: o.user.email }, role: o.role, title: o.title, keys: [...o.keys], scopeAgencyId: o.scopeAgencyId, twoStep, beforeReal, company: company ? { id: company.id, slug: company.slug } : null };
  });
  app.get('/api/console/options', async (request) => {
    const o = await requireOperator(request);
    const operators = await query(`select u.id, u.name from platform_admin a join "user" u on u.id = a.user_id order by u.name`);
    return { plans: PLANS.map((p) => ({ value: p.id, label: p.name })), programs: PROGRAMS.map((p) => ({ value: p.key, label: p.name })), kinds: Object.entries(TENANT_KINDS).map(([value, label]) => ({ value, label })), packages: await listPackages(), modules: MODULE_CATALOG.map((m) => ({ ...m, finishable: m.key in CLOSING })), operators, keys: o.role === 'admin' ? OPERATOR_KEYS : {} };
  });
  app.post('/api/console/sales/open', async (request) => enterSales(await requireOperator(request, 'sales.work')));
  app.post('/api/console/company', async (request) => ensureCompanyWorkspace(await requireOperator(request, 'sales.settings')));

  // ---- agencies ----
  app.get('/api/console/agencies', async (request) => { const o = await requireOperator(request); return { agencies: (await listTenants()).filter((a) => !o.scopeAgencyId || a.id === o.scopeAgencyId) }; });
  app.post('/api/console/agencies', async (request, reply) => {
    const o = await requireOperator(request, 'tenants.manage');
    if (o.scopeAgencyId) throw forbidden('Your Operator account is limited to one agency.');
    const body = z.object({
      name: z.string().max(120), slug: z.string().max(60), kind, legalName: z.string().max(200).nullish(), npi: z.string().max(10).nullish(), timezone: z.string().max(60).nullish(), packageKey: z.string(), packageFrom: day.nullish(), packageTo: day.nullish(),
      orderReference: z.string().max(200).nullish(), baaReference: z.string().max(200).nullish(), baaSignedOn: day.nullish(), admin: z.object({ name: z.string().max(120), email: z.string().max(200) }).nullish(), cells: z.array(z.object({ planId: z.string(), program: z.string() })).max(60).optional(),
      endsOn: day.nullish(), demoRecords: z.boolean().optional(), onboarding: z.boolean().optional(), targetOn: day.nullish(), requestId: z.uuid().nullish(), setupPackId: z.string().max(80).nullish(),
    }).parse(request.body);
    // A real agency is made only by somebody who can go on working on it: afterwards the second step is asked for at once, and every step on it asks for the training and agreements on record.
    if (body.kind === 'production') {
      const lacks = await secondStepLacks(o.user.id, request.staff?.sessionId, true); if (lacks) throw new HttpError(403, 'two_step_needed', lacks);
      const papers = papersProblem(await papersOf(o.user.id), dayIn(DEFAULT_ZONE, now())); if (papers) throw needs(papers, { to: '/console/operators', label: 'Open Operators' });
    }
    reply.code(201);
    return provisionAgency(body, o);
  });
  app.get<P>('/api/console/agencies/:id', async (request) => { await forAgency(request); return tenantDetail(request.params.id!); });
  app.patch<P>('/api/console/agencies/:id', async (request) => {
    const o = await forAgency(request, 'tenants.manage'); if ((request.body as { status?: string } | null)?.status) await requireConfirmed(request, o);
    await changeTenant(request.params.id!, z.object({ name: z.string().min(2).max(120).optional(), kind: kind.optional(), baaReference: z.string().max(200).nullable().optional(), orderReference: z.string().max(200).nullable().optional(), endsOn: day.nullable().optional(), graceDays: z.number().int().min(0).max(3650).nullable().optional(), agreements: z.object({ baaSignedOn: day.nullable(), baaExhibits: z.string().max(300).nullable(), servicesReference: z.string().max(200).nullable(), servicesSignedOn: day.nullable(), part2Reference: z.string().max(200).nullable(), part2SignedOn: day.nullable(), textVendorSignedOn: day.nullable(), textRegisteredOn: day.nullable(), textReviewedOn: day.nullable(), emailVendorSignedOn: day.nullable() }).partial().optional(), status: z.enum(['active', 'read_only', 'suspended', 'closed']).optional(), reason: z.string().max(1000).nullish() }).parse(request.body), o);
    return { ok: true };
  });
  app.post<P>('/api/console/agencies/:id/reset', async (request) => { await resetDemo(request.params.id!, z.object({ name: z.string() }).parse(request.body).name, await forAgency(request, 'tenants.manage')); return { ok: true }; });
  app.post<P>('/api/console/agencies/:id/invitations/:user', async (request) => resendInvitation(request.params.id!, request.params.user!, await forAgency(request, 'tenants.manage')));
  app.delete<P>('/api/console/agencies/:id/invitations/:user', async (request) => { await revokeInvitation(request.params.id!, request.params.user!, await forAgency(request, 'tenants.manage')); return { ok: true }; });
  app.post<P>('/api/console/agencies/:id/password-links/:user', async (request) => passwordLink(request.params.id!, request.params.user!, await forAgency(request, 'tenants.manage')));
  app.post<P>('/api/console/agencies/:id/package', async (request) => { const o = await forAgency(request, 'entitlements.edit'); await requireConfirmed(request, o); await assignPackage(request.params.id!, z.object({ packageKey: z.string(), from: day.nullish(), to: day.nullish(), orderRef: z.string().max(200).nullish(), reason: z.string().max(1000).nullish() }).parse(request.body), o); return { ok: true }; });

  // ---- packages ----
  const packageBody = z.object({ name: z.string().max(80), description: z.string().max(500).nullish(), modules: z.array(z.string()).max(60), active: z.boolean().optional() });
  app.get('/api/console/packages', async (request) => { await requireOperator(request); return { packages: await listPackages(), modules: MODULE_CATALOG.map((m) => ({ ...m, finishable: m.key in CLOSING })) }; });
  app.post('/api/console/packages', async (request, reply) => { reply.code(201); return savePackage(null, packageBody.parse(request.body), await requireOperator(request, 'entitlements.edit')); });
  app.put<P>('/api/console/packages/:key', async (request) => savePackage(request.params.key!, packageBody.parse(request.body), await requireOperator(request, 'entitlements.edit')));

  // ---- requests from sales ----
  app.get('/api/console/requests', async (request) => {
    await requireOperator(request, 'tenants.manage');
    // A won sale brings what is already on file, for the form of the new agency.
    return { requests: await Promise.all((await listRequests()).map(async (r) => ({ ...r, sale: r.status === 'open' && r.kind === 'agency' && r.opportunity_id ? await saleFacts(r.opportunity_id) : null }))) };
  });
  app.post<P>('/api/console/requests/:request/decline', async (request) => { await closeRequest(request.params.request!, { status: 'declined', note: z.object({ reason: z.string().max(1000) }).parse(request.body).reason }, await requireOperator(request, 'tenants.manage')); return { ok: true }; });
  app.get('/api/sales/requests', async (request) => {
    const ctx = await requireMember(request);
    if (!platformInfo(ctx.agency).company) return { company: false, requests: [] };
    const id = z.uuid().parse((request.query as { opportunity?: string }).opportunity);
    await getRecord(ctx, 'opportunity', id);
    return across('sales', async () => {
      const [platform] = await query(`select 1 from platform_admin where user_id = $1`, [ctx.user.id]);
      return { company: true, operator: Boolean(platform), requests: await listRequests({ opportunityId: id }) };
    });
  });
  // The order form and BAA of a sale: the file, its signature request and whether both sides have signed (SCRM-234, 235).
  app.get('/api/sales/papers', async (request) => {
    const ctx = await requireMember(request);
    if (!platformInfo(ctx.agency).company) return { papers: [] };
    const id = z.uuid().parse((request.query as { opportunity?: string }).opportunity);
    await getRecord(ctx, 'opportunity', id);
    return { papers: await (await import('../sales/company.js')).salePapers(ctx.agency.id, id) };
  });
  // The onboarding project made when the sale was won (SCRM-237).
  app.get('/api/sales/onboarding-plan', async (request) => {
    const ctx = await requireMember(request);
    if (!platformInfo(ctx.agency).company) return { plan: null };
    const id = z.uuid().parse((request.query as { opportunity?: string }).opportunity);
    await getRecord(ctx, 'opportunity', id);
    return { plan: await (await import('../sales/onboarding-plan.js')).salePlan(ctx.agency.id, id) };
  });
  app.get('/api/sales/account', async (request) => {
    const ctx = await requireMember(request);
    if (!platformInfo(ctx.agency).company) return { agencies: [], requests: [], renewal: null };
    const id = z.uuid().parse((request.query as { organization?: string }).organization);
    await getRecord(ctx, 'organization', id); assertCan(ctx, 'opportunity.view');
    const { accountOf } = await import('../sales/account.js');
    return across('sales', () => accountOf(ctx.agency.id, id));
  });
  app.post('/api/sales/requests', async (request, reply) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'opportunity.edit');
    if (!platformInfo(ctx.agency).company) throw notFound('Request');
    const body = z.object({ opportunityId: z.uuid(), days: z.number().int().min(1).max(90), warnDays: z.number().int().min(1).max(30).optional(), note: z.string().max(1000).nullish() }).parse(request.body);
    await getRecord(ctx, 'opportunity', body.opportunityId);
    reply.code(201);
    return { id: await across('sales', () => openRequest('demo', body, ctx.user)) };
  });

  // ---- onboarding projects ----
  app.get('/api/console/onboarding', async (request) => { const o = await requireOperator(request); return { projects: (await listProjects()).filter((p) => !o.scopeAgencyId || p.agency_id === o.scopeAgencyId) }; });
  app.get('/api/console/onboarding/template', async (request) => { await requireOperator(request, 'readiness.manage'); return { stages: await getTemplate() }; });
  app.put('/api/console/onboarding/template', async (request) => {
    const o = await requireOperator(request, 'readiness.manage');
    const task = z.object({ key: z.string().max(60), title: z.string().max(200), side, day: z.number(), description: z.string().max(2000).nullish(), auto: z.string().max(40).nullish(), link: z.string().max(200).nullish(), required: z.boolean().optional() });
    await saveTemplate(z.object({ stages: z.array(z.object({ key: z.string().max(60), name: z.string().max(80), tasks: z.array(task).max(60) })).max(20) }).parse(request.body).stages as TemplateStage[], o);
    return { ok: true };
  });
  app.get<P>('/api/console/agencies/:id/onboarding', async (request) => {
    await forAgency(request);
    const [has] = await query(`select 1 from ob_project where agency_id = $1`, [request.params.id]);
    return has ? projectView({ agencyId: request.params.id! }, 'supportsync') : { project: null };
  });
  app.post<P>('/api/console/agencies/:id/onboarding', async (request, reply) => {
    const o = await forAgency(request, 'readiness.manage');
    const b = z.object({ startOn: day.nullish(), targetOn: day.nullish(), contactName: z.string().max(120).nullish(), contactEmail: email.nullish() }).parse(request.body ?? {});
    reply.code(201);
    return { id: await startProject({ agencyId: request.params.id!, ...b }, o) };
  });
  app.patch<P>('/api/console/agencies/:id/onboarding', async (request) => {
    const o = await forAgency(request, 'readiness.manage');
    await changeProject(request.params.id!, z.object({ status: z.enum(['active', 'on_hold', 'complete']).optional(), hold_reason: z.string().max(500).nullish(), target_on: day.nullable().optional(), owner_id: z.string().nullable().optional(), contact_name: z.string().max(120).nullable().optional(), contact_email: email.nullable().optional(), shift_days: z.number().int().min(-60).max(60).optional(), new_link: z.boolean().optional() }).parse(request.body), acting(o));
    return { ok: true };
  });
  const taskPatch = z.object({ status: status.optional(), assignee_name: z.string().max(120).nullable().optional(), assignee_email: email.nullable().optional(), due_on: day.nullable().optional(), title: z.string().max(200).optional(), description: z.string().max(2000).nullable().optional() });
  app.post<P>('/api/console/agencies/:id/onboarding/tasks', async (request, reply) => { const o = await forAgency(request, 'readiness.manage'); await addTask(request.params.id!, z.object({ stage: z.string().min(1).max(80), title: z.string().trim().min(1, 'Title is required.').max(200), side, due_on: day.nullish(), assignee_name: z.string().max(120).nullish(), assignee_email: email.nullish(), description: z.string().max(2000).nullish() }).parse(request.body), acting(o)); return reply.code(201).send({ ok: true }); });
  app.patch<P>('/api/console/agencies/:id/onboarding/tasks/:task', async (request) => { const o = await forAgency(request, 'readiness.manage'); await changeTask({ agencyId: request.params.id! }, z.uuid().parse(request.params.task), taskPatch.parse(request.body), acting(o)); return { ok: true }; });
  app.delete<P>('/api/console/agencies/:id/onboarding/tasks/:task', async (request) => { const o = await forAgency(request, 'readiness.manage'); await removeTask(request.params.id!, z.uuid().parse(request.params.task), acting(o)); return { ok: true }; });
  const noteBody = z.object({ body: z.string().max(4000), taskId: z.uuid().nullish(), internal: z.boolean().optional() });
  app.post<P>('/api/console/agencies/:id/onboarding/notes', async (request, reply) => { const o = await forAgency(request, 'readiness.manage'); await addNote({ agencyId: request.params.id! }, noteBody.parse(request.body), acting(o)); return reply.code(201).send({ ok: true }); });

  // ---- the client: signed in as an administrator ----
  app.get('/api/onboarding', async (request) => {
    const ctx = await requireMember(request);
    if (!ctx.can('setup.agency') || !(await hasProject(ctx.agency.id))) return { project: null };
    return { ...(await projectView({ agencyId: ctx.agency.id }, 'client')), questionnaire: await clientQuestionnaire(ctx.agency.id) };
  });
  const client = async (request: FastifyRequest) => { const ctx = await requireMember(request); assertCan(ctx, 'setup.agency'); return ctx; };
  app.patch<P>('/api/onboarding/tasks/:task', async (request) => { const ctx = await client(request); await changeTask({ agencyId: ctx.agency.id }, z.uuid().parse(request.params.task), taskPatch.parse(request.body), { name: ctx.user.name, side: 'client' }); return { ok: true }; });
  app.post('/api/onboarding/notes', async (request, reply) => { const ctx = await client(request); await addNote({ agencyId: ctx.agency.id }, noteBody.parse(request.body), { name: ctx.user.name, side: 'client' }); return reply.code(201).send({ ok: true }); });
  app.put('/api/onboarding/questionnaire/plans', async (request) => { const ctx = await client(request); await setSelectedPlans(ctx.agency.id, z.object({ plans: z.array(z.string()).max(30) }).parse(request.body).plans, asMember(ctx)); return { ok: true }; });
  app.put<P>('/api/onboarding/questionnaire/:question', async (request) => { const ctx = await client(request); await saveAnswer(ctx.agency.id, request.params.question!, z.object({ value: z.unknown() }).parse(request.body).value, asMember(ctx)); return { ok: true }; });

  // ---- the client: private link, before anyone can sign in ----
  const named = z.string().trim().min(1, 'Enter your name.').max(120);
  app.get<P>('/api/public/onboarding/:token', async (request) => { const p = await projectByToken(request.params.token!); return { ...(await projectView({ token: request.params.token! }, 'client')), questionnaire: await clientQuestionnaire(p.agency_id) }; });
  app.patch<P>('/api/public/onboarding/:token/tasks/:task', async (request) => { const b = taskPatch.extend({ name: named }).parse(request.body); const { name, ...patch } = b; await changeTask({ token: request.params.token! }, z.uuid().parse(request.params.task), patch, { name, side: 'client' }); return { ok: true }; });
  app.post<P>('/api/public/onboarding/:token/notes', async (request, reply) => { const b = noteBody.extend({ name: named }).parse(request.body); await addNote({ token: request.params.token! }, { body: b.body, taskId: b.taskId }, { name: b.name, side: 'client' }); return reply.code(201).send({ ok: true }); });
  app.put<P>('/api/public/onboarding/:token/questionnaire/plans', async (request) => { const p = await projectByToken(request.params.token!); const b = z.object({ name: named, plans: z.array(z.string()).max(30) }).parse(request.body); await setSelectedPlans(p.agency_id, b.plans, { id: null, name: b.name, via: 'link', actor: null }); return { ok: true }; });
  app.put<P>('/api/public/onboarding/:token/questionnaire/:question', async (request) => { const p = await projectByToken(request.params.token!); const b = z.object({ name: named, value: z.unknown() }).parse(request.body); await saveAnswer(p.agency_id, request.params.question!, b.value, { id: null, name: b.name, via: 'link', actor: null }); return { ok: true }; });

  // ---- operators ----
  app.get('/api/console/operators', async (request) => {
    const o = await requireOperator(request, 'operators.manage');
    return { keys: OPERATOR_KEYS, /** What the person who asks may give to others. */ mayGive: Object.keys(OPERATOR_KEYS).filter(o.can), ownPapers: await onlyManager(o.user.id), operators: await query(`select a.user_id, u.name, u.email, a.role, o.title, coalesce(o.keys, '{}') as keys, o.scope_agency_id, g.name as scope_agency, o.ends_on, coalesce(u.two_factor_enabled, false) as two_factor, (select count(*)::int from passkey k where k.user_id = u.id) as passkeys, exists (select 1 from membership i join agency c on c.id = i.agency_id where i.user_id = a.user_id and i.status = 'invited' and c.settings->'platform'->>'company' = 'true') as invited, o.trained_on::text, o.confidentiality_on::text, coalesce(o.contractor, false) as contractor, o.subcontractor_on::text, coalesce(o.papers_self, false) as papers_self,
      (select coalesce(json_agg(json_build_object('id', f.id, 'kind', f.kind, 'name', f.name, 'added_by_name', f.added_by_name, 'added_at', f.added_at) order by f.added_at desc), '[]'::json) from pc_operator_paper f where f.user_id = a.user_id) as files from platform_admin a join "user" u on u.id = a.user_id left join pc_operator o on o.user_id = a.user_id left join agency g on g.id = o.scope_agency_id order by u.name`) };
  });
  const operatorBody = z.object({ role: z.enum(['admin', 'operator']), title: z.string().max(120).nullish(), keys: z.array(z.enum(Object.keys(OPERATOR_KEYS) as [string, ...string[]])).max(40), scope_agency_id: z.uuid().nullish(), ends_on: day.nullish() });
  const saveOperator = async (userId: string, b: z.infer<typeof operatorBody>) => {
    await query(`insert into platform_admin (user_id, role) values ($1,$2) on conflict (user_id) do update set role = excluded.role`, [userId, b.role]);
    await query(`insert into pc_operator (user_id, title, keys, scope_agency_id, ends_on, created_at, updated_at) values ($1,$2,$3,$4,$5,$6,$6) on conflict (user_id) do update set title = excluded.title, keys = excluded.keys, scope_agency_id = excluded.scope_agency_id, ends_on = excluded.ends_on, updated_at = excluded.updated_at`,
      [userId, b.title?.trim() || null, b.keys, b.scope_agency_id ?? null, b.ends_on ?? null, now()]);
  };
  const neverSignedIn = async (userId: string) => !(await query(`select 1 from account where user_id = $1 union all select 1 from passkey where user_id = $1 union all select 1 from membership where user_id = $1 and status = 'active'`, [userId])).length;
  const lastAdmin = async (userId: string) => !(await query(`select 1 from platform_admin a left join pc_operator o on o.user_id = a.user_id where a.role = 'admin' and a.user_id <> $1 and (o.ends_on is null or o.ends_on >= $2)`, [userId, dayIn(DEFAULT_ZONE)])).length;
  app.post('/api/console/operators', async (request, reply) => {
    const o = await requireOperator(request, 'operators.manage');
    const b = operatorBody.extend({ email, name: z.string().trim().max(120).nullish() }).parse(request.body);
    if (b.role === 'admin' && o.role !== 'admin') throw forbidden('Only an administrator can add an administrator.');
    assertMayGive(o, { role: b.role, keys: b.keys, scope_agency_id: b.scope_agency_id ?? null, ends_on: b.ends_on ?? null }, null);
    const find = async () => (await query<{ id: string; name: string }>(`select id, name from "user" where lower(email) = lower($1)`, [b.email]))[0];
    let user = await find(); let invitation: { url: string; code: string | null } | null = null;
    if (user && (await query(`select 1 from platform_admin where user_id = $1`, [user.id])).length) throw badRequest('This person is already an Operator.');
    const company = await companyAgency();
    // Somebody new gets an account by an invitation, and is an Operator from the start: no agency has to take them on first. The same for somebody an agency invited who never joined.
    if (!user) {
      if (!b.name) throw fieldError('name', 'Name is required for somebody without an account.');
      invitation = await inviteOperator(o, { name: b.name, email: b.email }); user = await find();
      if (!user) throw badRequest('The invitation could not be made.');
    } else if (await neverSignedIn(user.id)) {
      const [listed] = company ? await query(`select 1 from membership where agency_id = $1 and user_id = $2`, [company.id, user.id]) : [];
      invitation = listed ? await resendInvitation(company!.id, user.id, o) : await inviteOperator(o, { name: user.name, email: b.email });
    }
    await saveOperator(user.id, b);
    if (company && !b.scope_agency_id && !invitation) await joinCompany(company.id, user.id);
    await consoleAudit(o, { action: 'operator.add', area: 'operators', target: user.id, summary: `${user.name} was made an Operator.`, after: { role: b.role, keys: b.keys } });
    return reply.code(201).send({ ok: true, invitation });
  });
  /** A new link for somebody who has not joined yet. */
  app.post<P>('/api/console/operators/:user/invitation', async (request) => {
    const o = await requireOperator(request, 'operators.manage'); const [them] = await query<{ role: string }>(`select role from platform_admin where user_id = $1`, [request.params.user]); if (!them) throw notFound('Operator');
    if (them.role === 'admin' && o.role !== 'admin') throw forbidden('Only an administrator can change an administrator.');
    const company = await companyAgency(); if (!company) throw badRequest('Sales is not set up yet.'); return resendInvitation(company.id, request.params.user!, o);
  });
  app.patch<P>('/api/console/operators/:user', async (request) => {
    const o = await requireOperator(request, 'operators.manage');
    const b = operatorBody.parse(request.body);
    const [before] = await query<{ role: string; name: string }>(`select a.role, u.name from platform_admin a join "user" u on u.id = a.user_id where a.user_id = $1`, [request.params.user]);
    if (!before) throw notFound('Operator');
    if (request.params.user === o.user.id) throw badRequest('Ask another administrator to change your own access.');
    if ((b.role === 'admin' || before.role === 'admin') && o.role !== 'admin') throw forbidden('Only an administrator can change an administrator.');
    if (before.role === 'admin' && b.role !== 'admin' && await lastAdmin(request.params.user!)) throw badRequest('At least one administrator is needed.');
    assertMayGive(o, { role: b.role, keys: b.keys, scope_agency_id: b.scope_agency_id ?? null, ends_on: b.ends_on ?? null }, await accessOf(request.params.user!));
    await saveOperator(request.params.user!, b);
    if (!(await onlySales([{ id: request.params.user! }])).length) await leaveSales(request.params.user!, { id: o.user.id, name: o.user.name, ip: request.ip });
    await consoleAudit(o, { action: 'operator.change', area: 'operators', target: request.params.user, summary: `The access of ${before.name} was changed.`, before: { role: before.role }, after: { role: b.role, keys: b.keys } });
    return { ok: true };
  });
  // A lost device: another Operator takes its passkeys away, and the person signs in with password and code and adds a new one.
  app.post<P>('/api/console/operators/:user/passkeys/remove', async (request) => {
    const o = await requireOperator(request, 'operators.manage'); await requireConfirmed(request, o);
    if (request.params.user === o.user.id) throw badRequest('Ask another administrator to remove your own passkeys.');
    const [them] = await query<{ role: string; name: string }>(`select a.role, u.name from platform_admin a join "user" u on u.id = a.user_id where a.user_id = $1`, [request.params.user]); if (!them) throw notFound('Operator');
    if (them.role === 'admin' && o.role !== 'admin') throw forbidden('Only an administrator can change an administrator.');
    await query(`delete from passkey where user_id = $1`, [request.params.user]);
    await consoleAudit(o, { action: 'operator.passkeys.remove', area: 'operators', target: request.params.user, summary: `The passkeys of ${them.name} were removed.` });
    return { ok: true };
  });
  app.delete<P>('/api/console/operators/:user', async (request) => {
    const o = await requireOperator(request, 'operators.manage');
    const [before] = await query<{ role: string; name: string }>(`select a.role, u.name from platform_admin a join "user" u on u.id = a.user_id where a.user_id = $1`, [request.params.user]);
    if (!before) throw notFound('Operator');
    if (request.params.user === o.user.id) throw badRequest('Ask another administrator to remove your own access.');
    if (before.role === 'admin' && o.role !== 'admin') throw forbidden('Only an administrator can remove an administrator.');
    await endOperator(request.params.user!, { id: o.user.id, name: o.user.name, ip: request.ip });
    await consoleAudit(o, { action: 'operator.remove', area: 'operators', target: request.params.user, summary: `${before.name} is no longer an Operator.` });
    return { ok: true };
  });

  // ---- audit trail ----
  app.get('/api/console/audit', async (request) => {
    const o = await requireOperator(request, 'audit.view');
    const q = z.object({ agency: z.uuid().optional(), area: z.string().max(40).optional(), q: z.string().max(100).optional(), page: z.coerce.number().int().min(1).default(1) }).parse(request.query);
    const params = [o.scopeAgencyId ?? q.agency ?? null, q.area ?? null, q.q ? `%${q.q}%` : null];
    const where = `where ($1::uuid is null or p.agency_id = $1) and ($2::text is null or p.area = $2) and ($3::text is null or p.summary ilike $3 or p.user_name ilike $3)`;
    const rows = await query(`select p.id, p.at, p.user_name, p.action, p.area, p.agency_id, a.name as agency, p.summary, p.reason, p.before, p.after from pc_audit p left join agency a on a.id = p.agency_id ${where} order by p.id desc limit 50 offset $4`, [...params, (q.page - 1) * 50]);
    const [total] = await query<{ n: number }>(`select count(*)::int as n from pc_audit p ${where}`, params);
    return { entries: rows, total: total!.n, areas: (await query<{ area: string }>(`select distinct area from pc_audit order by area`)).map((r) => r.area) };
  });
  app.get('/api/console/audit/verify', async (request) => { await requireOperator(request, 'audit.view'); return verifyConsoleAudit(); });

  // Reminders go out in the morning, and end dates are looked at once an hour; both do each thing once.
  let timer: Job | null = null;
  app.addHook('onReady', async () => {
    if (env.DISABLE_JOBS || env.NODE_ENV === 'test' || timer) return;
    const run = async () => {
      try {
        await runTenantEndDates(); await (await import('../sales/company.js')).runRenewals(); await runEndings(); await (await import('./copies.js')).nightlyResets(); await (await import('./closing.js')).runClosings(); await (await import('./deletion.js')).runDeletions();
        const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone: DEFAULT_ZONE, hour: 'numeric', hourCycle: 'h23' }).format(now()));
        if (hour >= 8 && hour < 18) await remindClients();
      } catch (error) { app.log.error(error, 'Onboarding reminders failed'); }
    };
    timer = every(run, 3_600_000);
  });
  app.addHook('onClose', async () => { if (timer) timer.stop(); });
}
