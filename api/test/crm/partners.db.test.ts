// Partners and stages: the contact log and what is planned, notes that hold member details, links, referral volume, requests, gifts,
// what a stage asks for, lead scores, and what goes along when a lead becomes a member.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { Ctx } from '../../src/lib/context.js';

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('partners, stages and scores', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let clock: typeof import('../../src/lib/clock.js');
  let queues: typeof import('../../src/modules/crm/queues.js'); let auto: typeof import('../../src/modules/workflow/automation.js');
  let cookies: Record<string, string> = {}; let app: FastifyInstance; let admin: Ctx; let ana: Ctx; let ben: Ctx; let cleo: Ctx; let outreach: Ctx; let supervisor: Ctx; let privacy: Ctx;
  const at = (iso: string) => { cookies = {}; clock.setClockOffset(new Date(iso).getTime() - Date.now()); }; // A jump ends the sessions.
  const person = async (agency: Ctx['agency'], roles: Record<string, string>, name: string, role: string): Promise<Ctx> => {
    const { addUserToAgency } = await import('../../src/lib/agencies.js');
    const id = await addUserToAgency({ agencyId: agency.id, roleId: roles[role]!, name, email: `${name.split(' ')[1]!.toLowerCase()}@${agency.slug}.test`, password: 'violet-Harbor-lamp-1!' });
    const [m] = await db.query<{ id: string }>(`select id from membership where agency_id = $1 and user_id = $2`, [agency.id, id]);
    const [r] = await db.query<{ record_access: Ctx['role']['record_access']; permissions: string[] }>(`select record_access, permissions from role where id = $1`, [roles[role]!]);
    const permissions = new Set(r!.permissions);
    return { user: { id, name, email: `${id}@x.test` }, agency, membership: { id: m!.id, role_id: roles[role]!, team_id: null, title: null, credentials: null, preferences: {} },
      role: { id: roles[role]!, key: role, name: role, record_access: r!.record_access, permissions: r!.permissions }, permissions, can: (p: string) => permissions.has(p), ip: null, userAgent: null } as unknown as Ctx;
  };
  const url_ = (o: string, id: string) => `/api/o/${o}/${id}/activity`; 
  const signIn = async (who: Ctx) => { cookies[who.user.id] ??= String((await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', payload: { email: `${who.user.name.split(' ')[1]!.toLowerCase()}@${who.agency.slug}.test`, password: 'violet-Harbor-lamp-1!' } })).headers['set-cookie']).split(';')[0]!; return cookies[who.user.id]!; };
  const call = async (who: Ctx, method: 'GET' | 'POST', path: string, payload?: object) => { const r = await app.inject({ method, url: path, payload, headers: { cookie: await signIn(who), 'x-agency-id': who.agency.id } }); return { status: r.statusCode, body: r.body ? r.json() : null }; };
  const act = (who: Ctx, name: string, input: object) => call(who, 'POST', `/api/actions/${name}`, input);
  let org: { id: string }; let person1: { id: string };
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); clock = await import('../../src/lib/clock.js');
    app = await (await import('../../src/app.js')).buildApp({ logger: false });
    queues = await import('../../src/modules/crm/queues.js'); auto = await import('../../src/modules/workflow/automation.js');
    const { createAgency } = await import('../../src/lib/agencies.js');
    const made = await createAgency({ name: 'ZZTEST Partners', slug: `zztest-partners-${Date.now()}`, timezone: 'America/Los_Angeles' });
    await db.query(`delete from auto_rule where agency_id = $1`, [made.id]);
    const [agency] = await db.query<Ctx['agency']>(`select * from agency where id = $1`, [made.id]);
    admin = await person(agency!, made.roles, 'ZZTEST Avery', 'agency_admin'); supervisor = await person(agency!, made.roles, 'ZZTEST Sam', 'supervisor');
    ana = await person(agency!, made.roles, 'ZZTEST Ana', 'intake_coordinator'); ben = await person(agency!, made.roles, 'ZZTEST Ben', 'intake_coordinator'); cleo = await person(agency!, made.roles, 'ZZTEST Cleo', 'intake_coordinator');
    privacy = await person(agency!, made.roles, 'ZZTEST Priya', 'privacy_officer');
    outreach = await person(agency!, made.roles, 'ZZTEST Olga', 'outreach_marketing');
    at('2027-03-01T18:00:00Z');
    org = await engine.createRecord(outreach, 'organization', { name: 'ZZTEST Harbor Hospital', visit_every_days: 30 }); person1 = await engine.createRecord(outreach, 'contact', { first_name: 'ZZTEST Dana', last_name: 'Planner', organization_id: org.id });
  });
  afterAll(async () => { clock.setClockOffset(0); await app?.close(); await db?.pool.end(); });

  it('logs a visit for several records and plans the next one', async () => {
    const r = await call(outreach, 'POST', url_('organization', org.id), { type: 'visit', subject: 'ZZTEST spring visit', meta: { outcome: 'reached', minutes: 30, automatic: true }, also: [{ object: 'contact', id: person1.id }] });
    expect(r.status).toBe(201);
    const o = await engine.getRecord(admin, 'organization', org.id); expect(String(o.next_follow_up).slice(0, 10)).toBe('2027-03-31');
    const t = (await call(outreach, 'GET', url_('contact', person1.id))).body; const e = t.entries.find((x: { subject: string }) => x.subject === 'ZZTEST spring visit');
    expect(e.meta).toMatchObject({ outcome: 'reached', minutes: 30, elsewhere: true }); expect(e.meta.automatic).toBeUndefined();
    const mine = (await call(outreach, 'GET', url_('organization', org.id))).body; expect(mine.upcoming).toMatchObject([{ kind: 'task', at: expect.stringContaining('2027-03-31'), overdue: false }]);
    at('2027-04-02T18:00:00Z'); expect((await call(outreach, 'GET', url_('organization', org.id))).body.upcoming[0].overdue).toBe(true); at('2027-03-01T18:00:00Z');
  });

  it('keeps member details out of partner notes', async () => {
    await engine.createRecord(admin, 'member', { first_name: 'ZZTEST Paloma', last_name: 'Quintero', date_of_birth: '1980-01-02' }, { system: true });
    for (const body of ['Asked about 91234567A', 'ZZTEST Paloma Quintero was there', 'dob 1/2/1980']) expect((await call(outreach, 'POST', url_('organization', org.id), { type: 'note', body })).status).toBe(400);
    const held = await call(outreach, 'POST', url_('organization', org.id), { type: 'note', body: 'Asked about 91234567A', hold: true }); expect(held.status).toBe(201);
    const seen = async (who: Ctx) => (await call(who, 'GET', url_('organization', org.id))).body.entries.find((x: { id: string }) => x.id === held.body.id);
    expect((await seen(outreach)).body).toContain('91234567A'); expect((await seen(ben)).body).toBeNull();
    expect((await act(outreach, 'review_partner_note', { entry_id: held.body.id, decision: 'keep' })).status).toBe(403);
    expect((await act(privacy, 'review_partner_note', { entry_id: held.body.id, decision: 'keep' })).status).toBe(200); expect((await seen(ben)).body).toContain('91234567A');
  });

  it('shows a link on both records, each in its own words', async () => {
    const second = await engine.createRecord(outreach, 'organization', { name: 'ZZTEST Second Clinic', parent_id: org.id });
    expect((await act(outreach, 'save_relationship', { object: 'organization', record_id: second.id, other_object: 'contact', other_id: person1.id, role: 'works_at' })).status).toBe(200);
    expect((await act(outreach, 'save_relationship', { object: 'organization', record_id: second.id, other_object: 'contact', other_id: person1.id, role: 'works_at' })).status).toBe(400);
    expect((await act(outreach, 'list_relationships', { object: 'organization', record_id: second.id })).body.relationships).toMatchObject([{ label: 'Staff', name: 'ZZTEST Dana Planner' }]);
    expect((await act(outreach, 'list_relationships', { object: 'contact', record_id: person1.id })).body.relationships).toMatchObject([{ label: 'Works at', name: 'ZZTEST Second Clinic' }]);
    expect((await act(outreach, 'get_organization_tree', { organization_id: second.id })).body.organizations).toHaveLength(2);
    // A branch carries its parent's name and is not a duplicate of it; another organization with that name is.
    const branch = await engine.createRecord(outreach, 'organization', { name: `${String((org as { name?: string }).name)} E`, parent_id: org.id }); const twin = await engine.createRecord(outreach, 'organization', { name: `${String((org as { name?: string }).name)} F` });
    const { findDuplicates } = await import('../../src/routes/crm.js'); const found = (await findDuplicates(admin, 'organization', org, org.id)).map((c) => c.id); expect(found).toContain(twin.id); expect(found).not.toContain(branch.id);
    const desk = { phone: '(805) 555-0177', organization_id: org.id }; const one = await engine.createRecord(outreach, 'contact', { first_name: 'ZZTEST Uma', last_name: 'Frost', ...desk }); await engine.createRecord(outreach, 'contact', { first_name: 'ZZTEST Ben', last_name: 'Okoye', ...desk });
    expect(await findDuplicates(admin, 'contact', one, one.id)).toEqual([]);
  });

  it('shows referral volume as a range to people without care access', async () => {
    const program_id = (await engine.createRecord(admin, 'program', { name: 'ZZTEST Volume', type: 'ecm', status: 'active' }, { system: true })).id;
    for (let i = 0; i < 3; i++) await engine.createRecord(admin, 'referral', { program_id, person_first_name: 'ZZTEST Ref', person_last_name: `P${i}`, source_organization_id: org.id, status: 'new', received_at: '2027-02-10T18:00:00Z' }, { system: true });
    expect((await engine.getRecord(outreach, 'organization', org.id)).referral_volume).toBe('under_11');
    const partner = (await act(outreach, 'get_partner_volume', { organization_id: org.id })).body; expect(partner).toMatchObject({ exact: false, band: 'under_11', last_referral: '2027-02' }); expect(JSON.stringify(partner)).not.toMatch(/"count"/);
    expect((await act(ana, 'get_partner_volume', { organization_id: org.id })).body).toMatchObject({ exact: true, count: 3, last_referral: '2027-02-10' });
    // A person marked Referral partner has the same volume of their own (SCRM-002).
    const person = await engine.createRecord(outreach, 'contact', { first_name: 'ZZTEST Rae', last_name: 'Partner', type: 'referral_partner', organization_id: org.id });
    await engine.createRecord(admin, 'referral', { program_id, person_first_name: 'ZZTEST Ref', person_last_name: 'Own', source_organization_id: org.id, source_contact_id: person.id, status: 'new', received_at: '2027-02-11T18:00:00Z' }, { system: true });
    expect((await act(ana, 'get_partner_volume', { contact_id: person.id })).body).toMatchObject({ exact: true, count: 1, last_referral: '2027-02-11' });
    // Numbers only: neither record lists the people referred (SCRM-075).
    const { resolveObject } = await import('../../src/platform/engine.js');
    for (const key of ['organization', 'contact']) expect((await resolveObject(admin.agency.id, key)).related?.map((r) => r.object)).not.toContain('referral');
  });

  it('hands a question to the care team and closes the task with the answer', async () => {
    const sent = await act(outreach, 'send_to_care_team', { organization_id: org.id, question: 'Has the family been called?', referral_number: 'REF-1' }); expect(sent.status).toBe(200);
    const task = async () => (await db.query<{ status: string }>(`select status from o_task where source_key = $1`, [`crm_request:${sent.body.id}`]))[0]!.status;
    expect(await task()).toBe('open'); await expect(engine.updateRecord(ana, 'crm_request', sent.body.id, { status: 'answered' })).rejects.toThrow('Answer is required');
    await engine.updateRecord(ana, 'crm_request', sent.body.id, { status: 'answered', answer: 'Yes, we will write to you.' }); expect(await task()).toBe('done');
  });

  it('asks an agency admin to review a gift', async () => {
    const gift = await engine.createRecord(outreach, 'crm_gift', { description: 'ZZTEST lunch', organization_id: org.id, value: 40, status: 'reviewed' }); expect(gift.status).toBe('to_review');
    await expect(engine.updateRecord(outreach, 'crm_gift', gift.id, { status: 'reviewed' })).rejects.toThrow('admin'); await engine.updateRecord(admin, 'crm_gift', gift.id, { status: 'reviewed' });
    await expect(engine.updateRecord(outreach, 'crm_gift', gift.id, { value: 4 })).rejects.toThrow('reviewed'); await expect(engine.deleteRecord(admin, 'crm_gift', gift.id)).rejects.toThrow('You can’t delete a gift');
  });

  it('refuses a stage until its fields, roles and direction are right', async () => {
    const options = (await engine.picklistOptions(admin.agency.id, 'opportunity_stage')).map((o) => ({ ...o })); options.find((o) => o.value === 'proposal')!.required = ['amount', 'close_date']; options.find((o) => o.value === 'negotiation')!.roles = ['supervisor']; options.find((o) => o.value === 'meeting')!.stale_days = 10;
    const put = async (key: string, o: object[]) => { const r = await app.inject({ method: 'PUT', url: `/api/setup/picklists/${key}`, payload: { options: o }, headers: { cookie: await signIn(admin), 'x-agency-id': admin.agency.id } }); expect(r.body).toContain('ok'); };
    await put('opportunity_stage', options); await put('opportunity_pipeline', [{ value: 'partnerships', label: 'Partnerships', forward_only: true }]);
    const opp = await engine.createRecord(outreach, 'opportunity', { name: 'ZZTEST Deal', organization_id: org.id }); expect(opp).toMatchObject({ stage: 'identified', probability: 10, forecast: 'pipeline' });
    await expect(engine.updateRecord(outreach, 'opportunity', opp.id, { stage: 'proposal' })).rejects.toThrow('Before Proposal or application, add Annual value and Close date.');
    const moved = await engine.updateRecord(outreach, 'opportunity', opp.id, { stage: 'proposal', amount: 1000, close_date: '2027-06-01' }); expect(moved).toMatchObject({ probability: 60, forecast: 'best_case' });
    await expect(engine.updateRecord(outreach, 'opportunity', opp.id, { stage: 'outreach' })).rejects.toThrow('only moves forward'); await expect(engine.updateRecord(outreach, 'opportunity', opp.id, { stage: 'negotiation' })).rejects.toThrow('Only Supervisor');
    await expect(engine.updateRecord(outreach, 'opportunity', opp.id, { stage: 'lost' })).rejects.toThrow('Lost reason'); await engine.updateRecord(supervisor, 'opportunity', opp.id, { stage: 'negotiation' });
    const steps = (await act(outreach, 'get_stage_history', { object: 'opportunity', record_id: opp.id })).body.steps; expect(steps.map((s: { stage: string }) => s.stage)).toEqual(['negotiation', 'proposal', 'identified']);
    const quiet = await engine.createRecord(outreach, 'opportunity', { name: 'ZZTEST Quiet', organization_id: org.id, stage: 'meeting' }); at('2027-03-15T19:00:00Z');
    expect((await act(outreach, 'get_board_facts', { object: 'opportunity', record_ids: [quiet.id] })).body.cards[quiet.id]).toMatchObject({ stale: true, quiet_days: 14 }); at('2027-03-01T18:00:00Z');
  });

  it('keeps one result for the agency\'s own stages, and keeps their names after a reset', async () => {
    const send = async (method: 'PUT' | 'DELETE', key: string, payload?: object) => app.inject({ method, url: `/api/setup/picklists/${key}`, ...(payload ? { payload } : {}), headers: { cookie: await signIn(admin), 'x-agency-id': admin.agency.id } });
    const own = (await engine.picklistOptions(admin.agency.id, 'opportunity_stage')).map((o) => ({ ...o })); const signed = { value: 'signed', label: 'Signed', outcome: 'won', closed: true, probability: 100 };
    expect((await send('PUT', 'opportunity_stage', { options: [...own, signed] })).statusCode).toBe(200);
    const deal = await engine.createRecord(outreach, 'opportunity', { name: 'ZZTEST Signed', organization_id: org.id, stage: 'meeting' }); expect(deal.result).toBe('open');
    expect(await engine.updateRecord(outreach, 'opportunity', deal.id, { stage: 'signed' })).toMatchObject({ result: 'won', forecast: null });
    const result = async () => (await engine.getRecord(admin, 'opportunity', deal.id)).result;
    expect((await send('PUT', 'opportunity_stage', { options: [...own, { ...signed, outcome: null, closed: false, probability: null }] })).statusCode).toBe(200); expect(await result()).toBe('open');
    expect((await send('PUT', 'opportunity_stage', { options: own.map((o) => (o.value === 'won' ? { ...o, active: false } : o)) })).statusCode).toBe(400);
    expect((await send('DELETE', 'opportunity_stage')).statusCode).toBe(204); expect((await engine.picklistOptions(admin.agency.id, 'opportunity_stage')).find((o) => o.value === 'signed')).toMatchObject({ label: 'Signed', active: false });
    const statuses = (await engine.picklistOptions(admin.agency.id, 'lead_status')).map((o) => ({ ...o }));
    expect((await send('PUT', 'lead_status', { options: statuses.map((o) => (o.value === 'qualified' ? { ...o, closed: true, outcome: 'won' } : o)) })).json().message ?? '').toContain('Converted is the only converted status, and it’s always on');
    expect((await send('PUT', 'lead_status', { options: [...statuses, { value: 'moved', label: 'Moved away', closed: true, outcome: 'lost' }] })).statusCode).toBe(200);
    const gone = await engine.createRecord(admin, 'lead', { first_name: 'ZZTEST Kit', last_name: 'Away', source: 'phone_call' }); await expect(engine.updateRecord(admin, 'lead', gone.id, { status: 'moved' })).rejects.toThrow('Closed reason');
    const closed = await engine.updateRecord(admin, 'lead', gone.id, { status: 'moved', lost_reason: 'timing' }); expect(closed.result).toBe('lost'); expect(closed.closed_on).toBeTruthy(); await send('DELETE', 'lead_status');
  });

  it('scores partner inquiries line by line and never scores people on health', async () => {
    const lead = await engine.createRecord(admin, 'lead', { first_name: 'ZZTEST Pat', last_name: 'Partner', company: 'ZZTEST Clinic', email: 'pat@zztest.example', source: 'phone_call' }); expect((await engine.getRecord(admin, 'lead', lead.id)).score).toBe(15);
    expect((await act(admin, 'get_lead_score', { lead_id: lead.id })).body).toMatchObject({ on: true, total: 15, lines: [{ label: 'Organization given', points: 10 }, { label: 'Email given', points: 5 }] });
    const asks = await engine.createRecord(admin, 'lead', { first_name: 'ZZTEST Mia', last_name: 'Care', email: 'mia@zztest.example', source: 'phone_call' }); expect((await engine.getRecord(admin, 'lead', asks.id)).score).toBeNull();
    const bad = await act(admin, 'save_scoring_rules', { partner: { on: true, rules: [] }, member: { on: true, rules: [{ kind: 'field', field: 'interests', points: 5 }] } }); expect(bad.status).toBe(400); expect(bad.body.message ?? bad.body.error?.message).toContain('Health and personal traits');
    await expect(engine.createRecord(admin, 'lead', { first_name: 'ZZTEST No', last_name: 'Source' })).rejects.toThrow('Source is required');
  });

  it('takes attempts, eligibility and an unsure duplicate along when a lead becomes a member', async () => {
    const [payer] = await db.query<{ id: string }>(`select id from o_payer where agency_id = $1 and type = 'medi_cal_mcp' limit 1`, [admin.agency.id]); const plan = payer?.id ?? (await engine.createRecord(admin, 'payer', { name: 'ZZTEST Plan', type: 'medi_cal_mcp', payer_id: 'ZZ1' }, { system: true })).id;
    const program = (await db.query<{ id: string }>(`select id from o_program where agency_id = $1 limit 1`, [admin.agency.id]))[0]?.id ?? (await engine.createRecord(admin, 'program', { name: 'ZZTEST ECM', type: 'ecm', status: 'active' }, { system: true })).id;
    const old = await engine.createRecord(admin, 'member', { first_name: 'ZZTEST Rosa', last_name: 'Twin', date_of_birth: '1970-05-05' }, { system: true });
    await engine.createRecord(admin, 'billing_provider', { name: 'ZZTEST Billing', legal_name: 'ZZTEST Billing', npi: '1234567893', submitter_id: 'ZZSUB', is_default: true }, { system: true });
    const lead = await engine.createRecord(ana, 'lead', { first_name: 'ZZTEST Rosa', last_name: 'Twin', date_of_birth: '1970-05-05', cin: '91234567B', source: 'phone_call' });
    expect((await call(ana, 'POST', url_('lead', lead.id), { type: 'call', meta: { outcome: 'left_message', direction: 'out', minutes: 3 } })).status).toBe(201); await call(ana, 'POST', url_('lead', lead.id), { type: 'note', body: 'ZZTEST a note' });
    const check = await act(ana, 'check_lead_eligibility', { lead_id: lead.id, payer_id: plan }); expect(check.status, JSON.stringify(check.body)).toBe(200);
    const done = await call(ana, 'POST', `/api/crm/leads/${lead.id}/convert`, { mode: 'member', programId: program, payerId: plan, unsureIds: [old.id] }); expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(await db.query(`select method, outcome, duration_minutes, billable, source, referral_id from o_outreach_attempt where member_id = $1`, [done.body.memberId])).toEqual([{ method: 'phone', outcome: 'left_message', duration_minutes: expect.anything(), billable: false, source: 'lead', referral_id: done.body.referralId }]);
    expect((await db.query(`select type from activity where object = 'member' and record_id = $1 and type in ('note', 'call')`, [done.body.memberId]))).toEqual([{ type: 'note' }]);
    expect(await db.query(`select 1 from o_eligibility_check where lead_id = $1 and member_id = $2`, [lead.id, done.body.memberId])).toHaveLength(1);
    // Someone who returns after the coverage ended gets coverage again; someone still covered, or waiting for the dates, gets no second one.
    const covers = async () => (await db.query<{ n: number }>(`select count(*)::int as n from o_coverage where member_id = $1 and payer_id = $2 and deleted_at is null`, [old.id, plan]))[0]!.n;
    const again = async () => { const l = await engine.createRecord(admin, 'lead', { first_name: 'ZZTEST Rosa', last_name: 'Twin', date_of_birth: '1970-05-05', source: 'phone_call' }); const r = await call(admin, 'POST', `/api/crm/leads/${l.id}/convert`, { mode: 'member', programId: program, payerId: plan, existingMemberId: old.id }); expect(r.status, JSON.stringify(r.body)).toBe(200); return covers(); };
    await engine.createRecord(admin, 'coverage', { member_id: old.id, payer_id: plan, status: 'active', rank: 1, effective_date: '2020-01-01', end_date: '2020-12-31' }, { system: true });
    expect(await again()).toBe(2); expect(await again()).toBe(2);
    expect(await db.query(`select assignee_id from o_task where source_key = $1`, [`crm_duplicate:member:${done.body.memberId}`])).toEqual([{ assignee_id: supervisor.user.id }]);
  });

  it('lets the people of a queue, and nobody else with own records only, see and accept what waits in it (SCRM-012)', async () => {
    // Opportunities and requests are not on the agency's shared lists (contacts and organizations are).
    const own = (who: Ctx): Ctx => { const permissions = new Set([...who.permissions, 'opportunity.view', 'opportunity.edit', 'crm_request.view', 'crm_request.edit']); return { ...who, role: { ...who.role, record_access: 'own' }, permissions, can: (p: string) => permissions.has(p) } as Ctx; };
    const queue = await engine.createRecord(admin, 'task_queue', { name: 'ZZTEST Partners desk', active: true, member_ids: [ben.user.id] }, { system: true });
    for (const object of ['opportunity', 'crm_request'] as const) {
      const data = object === 'opportunity' ? { name: 'ZZTEST Queued contract', organization_id: org.id } : { subject: 'ZZTEST Queued request', organization_id: org.id };
      const made = await engine.createRecord(admin, object, { ...data, queue_id: queue.id });
      expect(made).toMatchObject({ owner_id: null, queue_id: queue.id });
      await expect(engine.getRecord(own(cleo), object, made.id)).rejects.toThrow();
      expect((await engine.getRecord(own(ben), object, made.id)).id).toBe(made.id);
      expect((await queues.acceptRecord(own(ben), object, made.id)).owner_id).toBe(ben.user.id);
      await expect(queues.acceptRecord(admin, object, made.id)).rejects.toThrow('already accepted');
      await expect(engine.getRecord(own(cleo), object, made.id)).rejects.toThrow();
    }
  });

});
