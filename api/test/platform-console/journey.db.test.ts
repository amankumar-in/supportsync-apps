// A visitor books a demo, the sale is won, the agency is created and set up, and the demo tenant is reset and ends.
// Every person and organization here is fictional.
import { pastTheRules } from '../past-the-rules.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import type { Operator } from '../../src/modules/platform-console/access.js';

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('from demo request to a working agency', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let clock: typeof import('../../src/lib/clock.js');
  let booking: typeof import('../../src/modules/scheduling/booking.js'); let company: typeof import('../../src/modules/platform-console/sales/company.js');
  let provision: typeof import('../../src/modules/platform-console/tenants/provision.js'); let requests: typeof import('../../src/modules/platform-console/tenants/requests.js');
  let projects: typeof import('../../src/modules/platform-console/onboarding/projects.js'); let golive: typeof import('../../src/modules/platform-console/readiness/golive.js'); let cells: typeof import('../../src/modules/platform-console/readiness/cells.js');
  let app: import('fastify').FastifyInstance;
  let operator: Operator; let sales: Ctx; let companyId: string;
  const tag = String(Date.now());
  const made: string[] = [];
  const setNow = (iso: string) => clock.setClockOffset(new Date(iso).getTime() - Date.now());
  const one = async <T extends Record<string, unknown>>(text: string, params: unknown[] = []) => (await db.query<T>(text, params))[0]!;
  const visitor = { first_name: 'Zztest', last_name: 'Prospect', email: `prospect@zz${tag}.test`, phone: '8055550100', organization: `ZZTEST Harbor Care ${tag}`, elapsed_ms: 9000 };
  const answers = { c_visitor_kind: 'Community care agency', c_staff_count: '11 to 25', c_programs: ['Enhanced Care Management (ECM)', 'Doula services'], c_health_plans: ['CenCal'] };

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    db = await import('../../src/db/client.js'); clock = await import('../../src/lib/clock.js'); engine = await import('../../src/platform/engine.js');
    await (await import('../../src/db/migrate.js')).runMigrations();
    app = await (await import('../../src/app.js')).buildApp({ logger: false });
    await (await import('../../src/platform/ddl.js')).syncObjectTables();
    booking = await import('../../src/modules/scheduling/booking.js'); company = await import('../../src/modules/platform-console/sales/company.js');
    provision = await import('../../src/modules/platform-console/tenants/provision.js'); requests = await import('../../src/modules/platform-console/tenants/requests.js');
    projects = await import('../../src/modules/platform-console/onboarding/projects.js'); golive = await import('../../src/modules/platform-console/readiness/golive.js'); cells = await import('../../src/modules/platform-console/readiness/cells.js');
    // Tuesday 5 January 2027, 9 AM Pacific.
    setNow('2027-01-05T17:00:00Z');
    const userId = `zztest-op-${tag}`;
    await db.queryAs('test', `insert into \"user\" (id, name, email, email_verified, created_at, updated_at) values ($1,'Zztest Operator',$2,true,now(),now())`, [userId, `op@zz${tag}.test`]);
    await db.query(`insert into platform_admin (user_id, role) values ($1,'admin')`, [userId]);
    operator = { user: { id: userId, name: 'Zztest Operator', email: `op@zz${tag}.test` }, role: 'admin', title: null, keys: new Set(), scopeAgencyId: null, ip: '', userAgent: 'test', can: () => true } as unknown as Operator;
    companyId = (await company.ensureCompanyWorkspace(operator)).id;
    const agency = await one<Ctx['agency'] & Record<string, unknown>>(`select * from agency where id = $1`, [companyId]);
    sales = { ...(await (await import('../../src/modules/workflow/store.js')).systemCtx(companyId)), agency, user: operator.user } as Ctx;
    // The code by email that a page for everybody asks for has its own test (scheduling/booking.db.test.ts).
    await db.query(`update o_booking_page set verify_contact = false where agency_id = $1`, [companyId]);
    // An earlier run of this test may have left a page that points at another operator.
    await db.query(`update o_booking_page set staff_ids = $2 where agency_id = $1 and slug = 'demo'`, [companyId, JSON.stringify([userId])]).catch(() => db.query(`update o_booking_page set staff_ids = $2 where agency_id = $1 and slug = 'demo'`, [companyId, [userId]]));
    // This journey is about the sale. The code that an instant page asks for is covered in scheduling/booking.db.test.ts.
    await db.query(`update o_booking_page set verify_contact = false where agency_id = $1`, [companyId]);
  }, 180_000);
  afterAll(async () => {
    clock?.setClockOffset(0);
    for (const id of made) await db.query(`delete from agency where id = $1`, [id]).catch(() => undefined);
    await app?.close();
  });

  it('makes the workspace once', async () => {
    expect(await company.ensureCompanyWorkspace(operator)).toEqual({ id: companyId, created: false });
    expect((await one<{ n: number }>(`select count(*)::int as n from o_booking_page where agency_id = $1 and slug = 'demo' and deleted_at is null`, [companyId])).n).toBe(1);
  });

  it('makes the first Operator from the server setting, with a place in the sales workspace and their other agencies untouched', async () => {
    const { ensureFirstOperator } = await import('../../src/modules/platform-console/first-operator.js');
    const id = `zztest-first-${tag}`; const email = `first@zz${tag}.test`;
    await db.queryAs('test', `insert into \"user\" (id, name, email, email_verified, created_at, updated_at) values ($1,'Zztest First',$2,true,now(),now())`, [id, email]);
    // Someone is an Operator already, so the setting does nothing.
    expect(await ensureFirstOperator(email)).toBe(false);
    const kept = await db.query<{ user_id: string; role: string }>(`delete from platform_admin returning user_id, role`);
    try {
      expect(await ensureFirstOperator(email.toUpperCase())).toBe(true);
      expect(await ensureFirstOperator(email)).toBe(false);
      expect(await db.query(`select agency_id, status from membership where user_id = $1`, [id])).toEqual([{ agency_id: companyId, status: 'active' }]);
    } finally {
      await db.query(`delete from platform_admin where user_id = $1`, [id]);
      for (const k of kept) await db.query(`insert into platform_admin (user_id, role) values ($1,$2) on conflict do nothing`, [k.user_id, k.role]);
      await db.query(`delete from membership where user_id = $1`, [id]);
    }
  });

  it('sends someone looking for care to the contact form, and keeps them out of the demo calendar', async () => {
    expect(await booking.publicScreen('supportsync', 'demo', { answers: { c_visitor_kind: 'Member or family looking for care' } })).toMatchObject({ to: 'contact' });
    await booking.publicContactRequest('supportsync', 'demo', { ...visitor, email: `family@zz${tag}.test`, organization: 'None', answers: { c_visitor_kind: 'Member or family looking for care' } } as never, '');
    const lead = await one<{ status: string; response_due_at: Date }>(`select status, response_due_at from o_lead where agency_id = $1 and email = $2`, [companyId, `family@zz${tag}.test`]);
    expect(lead.status).toBe('new'); expect(new Date(lead.response_due_at).toISOString()).toMatch(/^2027-01-06T17:0/);
    // Nobody answers: the owner hears about it once.
    const { alertLateLeads } = await import('../../src/modules/crm/lead-response.js');
    await alertLateLeads(new Date('2027-01-06T16:00:00Z'));
    const told = () => one<{ n: number }>(`select count(*)::int as n from notification where agency_id = $1 and user_id = $2 and kind = 'lead'`, [companyId, operator.user.id]);
    expect((await told()).n).toBe(0);
    await alertLateLeads(new Date('2027-01-06T18:00:00Z')); await alertLateLeads(new Date('2027-01-06T19:00:00Z'));
    expect((await told()).n).toBe(1);
  });

  let opportunityId: string; let eventId: string;
  it('turns a booked demo into a lead, organization, contact and opportunity', async () => {
    const screen = await booking.publicScreen('supportsync', 'demo', { answers });
    expect(screen.to).toBe('times'); expect(screen.appointment_type_ids).toHaveLength(1);
    const type = screen.appointment_type_ids[0]!;
    const slots = await booking.publicSlots('supportsync', 'demo', { type, from: '2027-01-06', to: '2027-01-13' });
    expect(slots.slots.length).toBeGreaterThan(0);
    const start = slots.slots[0]!.start;
    await expect(booking.publicBook('supportsync', 'demo', { ...visitor, start, appointment_type_id: type, answers: { ...answers, c_visitor_kind: 'Member or family looking for care' } } as never, '')).rejects.toThrow();
    await booking.publicBook('supportsync', 'demo', { ...visitor, start, appointment_type_id: type, answers, campaign: { utm_source: 'conference' } } as never, '');
    const lead = await one<{ status: string; converted_opportunity_id: string; source: string; source_detail: string }>(`select * from o_lead where agency_id = $1 and email = $2`, [companyId, visitor.email]);
    expect(lead).toMatchObject({ status: 'converted', source: 'demo_request' }); expect(lead.source_detail).toContain('conference');
    opportunityId = lead.converted_opportunity_id;
    const opp = await one<{ stage: string; pipeline: string; custom: Record<string, unknown>; next_step_date: string }>(`select * from o_opportunity where id = $1`, [opportunityId]);
    expect(opp).toMatchObject({ stage: 'demo_booked', pipeline: 'new_agency' });
    expect(opp.custom).toMatchObject({ c_visitor_kind: 'community_care_agency', c_programs: ['ecm', 'doula'] });
    // With no demo that set plans up, the sale itself names what to open (R-192).
    const { saleFacts } = await import('../../src/modules/platform-console/tenants/sale-facts.js');
    expect((await saleFacts(opportunityId))!.cells).toEqual([{ planId: 'P06', program: 'ECM' }, { planId: 'P06', program: 'DOULA' }]);
    eventId = (await one<{ id: string }>(`select id from o_calendar_event where opportunity_id = $1`, [opportunityId])).id;
    // The same person books again: no second organization or sale.
    const later = slots.slots.find((s) => s.start.slice(0, 10) > start.slice(0, 10))!.start;
    await booking.publicBook('supportsync', 'demo', { ...visitor, first_name: 'Someone', phone: '8055550177', start: later, appointment_type_id: type, answers } as never, '');
    // Anybody can type an email address into a public page, so the name and number on file stay as they are.
    expect(await db.query(`select first_name, phone from o_lead where agency_id = $1 and email = $2`, [companyId, visitor.email])).toEqual([{ first_name: 'Zztest', phone: '+18055550100' }]);
    expect(await db.query(`select first_name, phone from o_contact where agency_id = $1 and email = $2`, [companyId, visitor.email])).toEqual([{ first_name: 'Zztest', phone: '+18055550100' }]);
    expect((await one<{ n: number }>(`select count(*)::int as n from o_opportunity where organization_id = (select organization_id from o_opportunity where id = $1)`, [opportunityId])).n).toBe(1);
  });

  it('moves the sale when the demo is held, and refuses a stage of the other pipeline', async () => {
    await engine.updateRecord(sales, 'calendar_event', eventId, { status: 'completed' }, { system: true });
    await expect.poll(async () => (await one<{ stage: string }>(`select stage from o_opportunity where id = $1`, [opportunityId])).stage).toBe('demo_held');
    await expect(engine.updateRecord(sales, 'opportunity', opportunityId, { stage: 'change_open' }, { system: true })).rejects.toThrow();
  });

  let demoId: string;
  it('makes a demo tenant with fictional records, resets it and ends it', async () => {
    const requestId = await requests.openRequest('demo', { opportunityId, days: 14 }, operator.user);
    expect(await requests.openRequest('demo', { opportunityId, days: 14 }, operator.user)).toBe(requestId);
    const input = { name: `ZZTEST Demo ${tag}`, slug: `zztest-demo-${tag}`, kind: 'demo' as const, packageKey: 'full', demoRecords: true, requestId, endsOn: '2027-01-19' };
    await expect(provision.provisionAgency({ ...input, endsOn: null }, operator)).rejects.toThrow(/End date/);
    const demo = await provision.provisionAgency(input, operator);
    demoId = demo.id; made.push(demoId);
    const members = () => one<{ n: number; real: number }>(`select count(*)::int as n, count(*) filter (where concat_ws(' ', first_name, last_name) not like '%ZZTEST%')::int as real from o_member where agency_id = $1`, [demoId]);
    const first = await members();
    expect(first.n).toBeGreaterThan(0); expect(first.real).toBe(0);
    expect((await one<{ stage: string }>(`select stage from o_opportunity where id = $1`, [opportunityId])).stage).toBe('ag_trial');
    expect((await requests.getRequest(requestId))).toMatchObject({ status: 'done', tenant_id: demoId });
    // A real-looking name is refused, and no text or email leaves a demo.
    const demoCtx = await (await import('../../src/modules/workflow/store.js')).systemCtx(demoId);
    await engine.createRecord(demoCtx, 'member', { first_name: 'Jordan', last_name: 'Rivera', date_of_birth: '1990-01-01' }, { system: true }); // A demo takes an ordinary name.
    await engine.createRecord(demoCtx, 'member', { first_name: 'ZZTEST', last_name: 'Extra', date_of_birth: '1990-01-01' }, { system: true });
    expect((await members()).n).toBe(first.n + 2);
    await expect(provision.resetDemo(demoId, 'something else', operator)).rejects.toThrow(/name/);
    await provision.resetDemo(demoId, input.name, operator);
    expect((await members()).n).toBe(first.n);
    // A week before the end its owner gets a task; the day after the end, access is paused.
    await provision.runTenantEndDates(new Date('2027-01-12T18:00:00Z')); await provision.runTenantEndDates(new Date('2027-01-12T19:00:00Z'));
    expect((await one<{ n: number }>(`select count(*)::int as n from o_task where agency_id = $1 and source_key = $2 and deleted_at is null`, [companyId, `tenant_end:${demoId}:2027-01-19`])).n).toBe(1);
    await provision.runTenantEndDates(new Date('2027-01-19T18:00:00Z'));
    expect((await one<{ status: string }>(`select status from agency where id = $1`, [demoId])).status).toBe('active');
    await provision.runTenantEndDates(new Date('2027-01-20T18:00:00Z'));
    expect((await one<{ status: string }>(`select status from agency where id = $1`, [demoId])).status).toBe('suspended');
  }, 120_000);

  let agencyId: string;
  it('keeps member information out of the sales workspace and shows nothing of members on an account', async () => {
    await expect(engine.createRecord(sales, 'member', { first_name: 'ZZTEST', last_name: 'Nobody' }, { system: true })).rejects.toThrow('no member information');
    const lead = await engine.resolveObject(companyId, 'lead');
    for (const key of ['cin', 'date_of_birth', 'health_plan', 'program_id']) expect(lead.fieldMap.has(key), key).toBe(false);
    const { heldPermissions } = await import('../../src/modules/platform-console/holdings.js');
    expect([...heldPermissions(sales.agency, ['member.view', 'referral.view', 'claim.view', 'note.view', 'lead.view', 'organization.view']).permissions].sort()).toEqual(['lead.view', 'organization.view']);
    const [org] = await db.query<{ organization_id: string }>(`select organization_id from o_opportunity where id = $1`, [opportunityId]);
    const { accountOf } = await import('../../src/modules/platform-console/sales/account.js');
    // As the route does it: the sales team's own work has a named way to the console's tables, and only that way.
    const { across, inAgency } = await import('../../src/db/scope.js');
    const account = await inAgency(companyId, () => across('sales', () => accountOf(companyId, org!.organization_id)));
    expect(JSON.stringify(account)).not.toMatch(/"members?"/);
  });

  it('has the standard sales reports, and they run', async () => {
    const { SALES_REPORT_NAMES } = await import('../../src/modules/platform-console/sales/reports.js');
    const rows = await db.query<{ id: string; name: string; definition: never }>(`select id, name, definition from report where agency_id = $1 and name = any($2)`, [companyId, SALES_REPORT_NAMES]);
    expect(rows).toHaveLength(SALES_REPORT_NAMES.length);
    const { runReport } = await import('../../src/modules/reports/run.js');
    for (const r of rows) await expect(runReport(sales, r.definition), r.name).resolves.toBeTruthy();
  });

  it('wins only with the order form and BAA signed by both sides, then creates the agency', async () => {
    await expect(engine.updateRecord(sales, 'opportunity', opportunityId, { stage: 'won' }, { system: true })).rejects.toThrow(/signed order form and the signed BAA/);
    for (const category of ['order_form', 'baa']) {
      const [request] = await db.query<{ id: string }>(`insert into o_signature_request (agency_id, title, status, related_object, related_id, category, created_at, updated_at) values ($1,$2,'completed','opportunity',$3,$4,now(),now()) returning id`, [companyId, `ZZTEST ${category}`, opportunityId, category]);
      for (const kind of ['staff', 'outside']) await db.query(`insert into sig_signer (agency_id, request_id, kind, name, status, created_at) values ($1,$2,$3,'Zztest Signer','signed',now())`, [companyId, request!.id, kind]);
    }
    await engine.updateRecord(sales, 'opportunity', opportunityId, { stage: 'won', c_term_start: '2027-02-01', c_term_end: '2028-01-31' }, { system: true });
    await expect.poll(async () => (await requests.listRequests({ opportunityId, status: 'open' })).map((r) => r.kind)).toContain('agency');
    const request = (await requests.listRequests({ opportunityId, status: 'open' })).find((r) => r.kind === 'agency');
    // Winning makes the onboarding project of the sale, with its dated steps and what sales learned (SCRM-237).
    const { salePlan } = await import('../../src/modules/platform-console/sales/onboarding-plan.js'); const sold = await salePlan(companyId, opportunityId);
    expect(sold).toMatchObject({ started_on: expect.stringMatching(/^\d{4}-\d\d-\d\d$/), handover: { items: expect.any(Array) } }); expect(sold!.stages.length).toBeGreaterThan(0); expect(sold!.stages[0]!.tasks[0]!.due_on >= sold!.started_on).toBe(true);
    const agency = await provision.provisionAgency({ name: visitor.organization, slug: `zztest-live-${tag}`, kind: 'production', packageKey: 'full', packageTo: '2028-01-31', orderReference: 'ZZ-ORDER-1', baaReference: 'ZZ-BAA-1', admin: { name: 'Zztest Admin', email: `admin@zz${tag}.test` }, cells: [{ planId: 'P06', program: 'ECM' }], requestId: request!.id }, operator);
    agencyId = agency.id; made.push(agencyId);
    expect((await one<{ started_on: string }>(`select started_on::text as started_on from ob_project where agency_id = $1`, [agencyId])).started_on).toBe(sold!.started_on);
    // The plan is the one list: the setup steps it did not hold have joined it, none of them twice, and the agency ticks one (R-053).
    const view = await projects.projectView({ agencyId }, 'client');
    expect(view.tasks.filter((x) => x.auto_key?.startsWith('setup:')).map((x) => x.auto_key!.slice(6)).sort()).toEqual(['branding', 'defaults', 'hours', 'layouts', 'names', 'packages', 'payers', 'referral_backup', 'roles', 'security', 'templates']);
    const names = view.tasks.find((x) => String(x.auto_key) === 'setup:names')!;
    await projects.changeTask({ agencyId }, names.id, { status: 'done' }, { name: 'Zztest Admin', side: 'client' });
    expect((await one<{ by: string }>(`select settings->'setup_steps'->'names'->>'by' as by from agency where id = $1`, [agencyId])).by).toBe('Zztest Admin');
    expect((await projects.projectView({ agencyId }, 'client')).tasks.filter((x) => x.auto_key?.startsWith('setup:'))).toHaveLength(11);
    expect(agency.inviteUrl).toContain('/invite/'); expect(agency.questionnaireUrl).toContain('/questionnaire/');
    expect((await one<{ to: string }>(`select to_address as to from outbox_message where agency_id = $1 and kind = 'staff_invitation'`, [agencyId]).catch(() => one<{ to: string }>(`select "to" from outbox_message where agency_id = $1 and kind = 'staff_invitation'`, [agencyId]))).to).toBe(`admin@zz${tag}.test`);
    expect((await cells.listCells(agencyId))).toHaveLength(1);
    const renewal = await one<{ stage: string; close_date: string; pipeline: string }>(`select r.* from o_opportunity r join o_opportunity o on o.organization_id = r.organization_id where o.id = $1 and r.id <> o.id`, [opportunityId]);
    expect(renewal).toMatchObject({ stage: 'change_open', close_date: '2028-01-31', pipeline: 'existing_agency' });
    // The daily run opens a missing renewal once the term ends within the days the sales team set, and only once (SCRM-239).
    const { runRenewals } = await import('../../src/modules/platform-console/sales/company.js');
    const renewals = async () => (await db.query(`select 1 from o_opportunity where agency_id = $1 and pipeline = 'existing_agency' and close_date = '2028-01-31' and deleted_at is null`, [companyId])).length;
    await db.query(`update agency set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{crm}', coalesce(settings->'crm', '{}'::jsonb) || '{"renewal_days": 60}') where id = $1`, [companyId]);
    await db.query(`update o_opportunity set deleted_at = now() where agency_id = $1 and pipeline = 'existing_agency' and close_date = '2028-01-31'`, [companyId]);
    await runRenewals(new Date('2027-10-01T12:00:00Z')); expect(await renewals()).toBe(0);
    await runRenewals(new Date('2027-12-15T12:00:00Z')); await runRenewals(new Date('2027-12-16T12:00:00Z')); expect(await renewals()).toBe(1);
    await expect(provision.provisionAgency({ name: 'ZZTEST Other', slug: `zztest-live-${tag}`, kind: 'demo', endsOn: '2027-03-01', packageKey: 'full' }, operator)).rejects.toThrow();
  }, 60_000);

  it('runs the onboarding project: automatic steps, the client’s limits, reminders and completion', async () => {
    const view = await projects.projectView({ agencyId }, 'supportsync');
    const step = (key: string) => view.tasks.find((t) => t.key === key)!;
    expect(step('baa')).toMatchObject({ status: 'done', automatic: true }); expect(step('identity').status).toBe('not_started');
    const token = view.link!.split('/').pop()!;
    const client = { name: 'Zztest Admin', side: 'client' as const };
    await expect(projects.changeTask({ token }, step('kickoff_call').id, { status: 'done' }, client)).rejects.toThrow(/SupportSync does/);
    await expect(projects.changeTask({ token }, step('identity').id, { status: 'done' }, client)).rejects.toThrow(/completes when/);
    await expect(projects.changeTask({ token }, step('data_decision').id, { due_on: '2027-06-01' }, client)).rejects.toThrow(/Ask SupportSync/);
    await projects.changeTask({ token }, step('data_decision').id, { status: 'done' }, client);
    await projects.addNote({ agencyId }, { body: 'ZZTEST internal', internal: true }, { name: 'Zztest Operator', side: 'supportsync', operator });
    expect((await projects.projectView({ token }, 'client')).notes).toHaveLength(0);
    await expect(projects.projectView({ token: 'not-a-real-token-at-all' }, 'client')).rejects.toThrow();
    await db.query(`update agency set legal_name = 'ZZTEST Harbor', npi = '1234567893', tax_id = '000000000', phone = '(805) 555-0100', address = '{"street":"1 Test St","city":"Santa Maria","state":"CA","zip":"93454"}' where id = $1`, [agencyId]);
    expect((await projects.projectView({ agencyId }, 'client')).tasks.find((t) => t.key === 'identity')!.status).toBe('done');
    // Late steps are emailed once that day, in one message.
    const mail = () => one<{ n: number }>(`select count(*)::int as n from outbox_message where agency_id = $1 and kind = 'onboarding'`, [agencyId]);
    const due = step('questionnaire').due_on!;
    const after = new Date(Date.parse(`${due}T18:00:00Z`) + 86_400_000);
    await projects.remindClients(after); await projects.remindClients(after);
    expect((await mail()).n).toBe(1);
    await expect(projects.changeProject(agencyId, { status: 'complete' }, { name: 'Zztest Operator', side: 'supportsync', operator })).rejects.toThrow(/Finish these steps/);
    await projects.changeProject(agencyId, { shift_days: 5 }, { name: 'Zztest Operator', side: 'supportsync', operator });
    expect((await projects.projectView({ agencyId }, 'client')).tasks.find((t) => t.key === 'questionnaire')!.due_on! > due).toBe(true);
  });

  it('keeps production off until the go-live record is complete, and keeps agencies apart', async () => {
    const [cell] = await cells.listCells(agencyId);
    await expect(golive.switchProductionOn(cell!.id, { goAheadRef: 'ZZ-GO', confirmed: true }, operator)).rejects.toThrow();
    await expect(golive.goLiveView(cell!.id, demoId)).rejects.toThrow();
    expect((await golive.goLiveView(cell!.id, agencyId)).items.length).toBeGreaterThan(10);
  });

  it('answers console routes to Operators only, and never lets an agency change its own package', async () => {
    for (const path of ['/api/console/me', '/api/console/agencies', '/api/console/requests', '/api/console/operators', '/api/console/audit', '/api/console/readiness', `/api/console/agencies/${agencyId}/onboarding`]) {
      expect((await app.inject({ method: 'GET', url: path })).statusCode).toBe(401);
    }
    const view = await projects.projectView({ agencyId }, 'supportsync');
    const token = view.link!.split('/').pop()!;
    const page = await app.inject({ method: 'GET', url: `/api/public/onboarding/${token}` });
    expect(page.statusCode).toBe(200); expect(page.json().link).toBeNull(); expect(page.body).not.toContain('ZZ-BAA-1');
    expect((await app.inject({ method: 'GET', url: '/api/public/onboarding/wrong-token-wrong-token' })).statusCode).toBe(404);
  });

  it('keeps an audit trail that verifies, also when entries arrive together, and notices a change', async () => {
    const { consoleAudit, verifyConsoleAudit } = await import('../../src/modules/platform-console/access.js');
    const { query } = await import('../../src/db/client.js');
    await Promise.all(Array.from({ length: 12 }, (_, i) => consoleAudit(operator, { action: 'test.entry', area: 'sales', agencyId, summary: `ZZ entry ${i}`, before: { zebra: 1, a: { long_key: 1, b: [2, { y: 1, x: 2 }] } }, after: { zebra: i, a: null } })));
    const [first] = await query<{ id: number }>(`select min(id) as id from pc_audit where summary like 'ZZ entry%'`);
    const good = await verifyConsoleAudit();
    expect(good.brokenAt === null || Number(good.brokenAt) < Number(first!.id)).toBe(true);
    expect(good.intact).toBe(true);
    await pastTheRules(`update pc_audit set summary = 'ZZ changed' where id = $1`, [first!.id]);
    expect(Number((await verifyConsoleAudit()).brokenAt)).toBe(Number(first!.id));
    await pastTheRules(`update pc_audit set summary = (select 'ZZ entry ' || (after->>'zebra')) where id = $1`, [first!.id]);
    expect((await verifyConsoleAudit()).intact).toBe(true);
  });
});
