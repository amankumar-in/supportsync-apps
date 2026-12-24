// A person who asks about a program with a sensitive tag before anybody made a referral: the lead from a website form, its eligibility checks, tasks, requests and
// appointments are closed like a restricted referral, until it becomes a member. Every person is fictional.
import { solved } from '../challenge.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixture, type Fixture } from '../compliance/fixture.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!process.env.TEST_DATABASE_URL)('a lead about a sensitive program', () => {
  let f: Fixture; let scope: typeof import('../../src/db/scope.js'); let app: any; let program = ''; let plain = ''; let payer = ''; let lead = ''; let number = ''; let opening = ''; let token = '';
  const NAME = 'Zztestquietlead'; const NEED = 'Zztestleadwords'; const who: Record<string, { id: string; cookie: string }> = {};
  const ask = async (person: string, method: string, url: string, payload?: unknown, open?: string) => { const r = await app.inject({ method, url, payload, headers: { origin: 'http://localhost:5173', cookie: who[person]?.cookie ?? '', ...(open ? { 'x-restricted-open': open } : {}) } }); let body: any = null; try { body = r.json(); } catch { /* a file */ } return { status: r.statusCode as number, body, text: r.body as string }; };
  const act = async (person: string, name: string, input: unknown, open?: string) => { const r = await ask(person, 'POST', `/api/actions/${name}`, input, open); return { ...r, out: r.body?.result ?? r.body }; };
  const open = async (person: string, record: string) => { const r = await act(person, 'open_restricted_records', { object: 'lead', record_id: record, reason: 'care_coordination', basis: 'program', details: 'ZZTEST calling the person back' }); expect(r.status, r.text).toBe(200); return r.out.id as string; };
  const send = async (extra: Record<string, unknown> = {}) => app.inject({ method: 'POST', url: `/api/public/lead-forms/${token}`, headers: { origin: 'http://localhost:5173' }, payload: { challenge: await solved(app, `/api/public/lead-forms/${token}`), first_name: NAME, last_name: 'Zztestlast', phone: '8055550188', need: NEED, consent: true, ...extra } });
  const row = async (id = lead) => (await f.db.query<any>(`select * from o_lead where id = $1`, [id]))[0];
  beforeAll(async () => {
    f = await fixture(process.env.TEST_DATABASE_URL!); scope = await import('../../src/db/scope.js'); app = await (await import('../../src/app.js')).buildApp({ logger: false }); (await import('../../src/modules/casework/engine.js')).installCasework();
    const { addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = f.backup.user.email.split('@')[1]!;
    for (const [name, role] of [['intake', 'intake_coordinator'], ['second', 'intake_coordinator'], ['admin', 'agency_admin']] as const) {
      const [r] = await f.db.query<{ id: string }>(`select id from role where agency_id = $1 and key = $2`, [f.agencyId, role]); const uid = await addUserToAgency({ agencyId: f.agencyId, roleId: r!.id, name: `Zztest ${name}`, email: `${name}@${slug}`, password: 'violet-Harbor-lamp-1!' });
      const s = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', headers: { origin: 'http://localhost:5173' }, payload: { email: `${name}@${slug}`, password: 'violet-Harbor-lamp-1!' } }); who[name] = { id: uid, cookie: s.cookies.map((c: any) => `${c.name}=${c.value}`).join('; ') };
    }
    const make = async (object: string, data: Record<string, unknown>) => (await f.engine.createRecord(f.officer, object, data, { system: true })).id;
    program = await make('program', { name: 'ZZTEST Safe House', type: 'other', status: 'active', record_tag: 'sensitive_service' }); plain = await make('program', { name: 'ZZTEST Food', type: 'other', status: 'active' }); payer = await make('payer', { name: 'ZZTEST Plan', payer_id: 'ZZ9', type: 'medi_cal_mcp' });
    await f.db.query(`update role set record_access = 'all' where agency_id = $1`, [f.agencyId]);
    const questions = [{ key: 'last_name' }, { key: 'phone' }, { key: 'need' }]; token = 'zztest-lead-token';
    await f.db.query(`insert into lead_form (agency_id, name, token, config, active, created_by, created_at) values ($1, 'ZZTEST Safe House help', $2, $3, true, $4, now())`, [f.agencyId, token, JSON.stringify({ kind: 'member', questions, programId: program, ownerId: who.intake!.id }), who.intake!.id]);
  }, 180_000);
  afterAll(async () => { await app?.close(); await f?.end(); });

  it('arrives closed from a website form, and with nobody approved the privacy officer is asked', async () => {
    const r = await send(); expect(r.statusCode, r.body).toBeLessThan(300); const [l] = await f.db.query<any>(`select * from o_lead where agency_id = $1`, [f.agencyId]); lead = l.id; number = l.number;
    expect(l).toMatchObject({ sensitive_tags: ['sensitive_service'], program_id: program, owner_id: null }); expect(await f.openTasks(`lead:${lead}:approve`)).toMatchObject([{ assignee_id: f.officer.user.id }]);
    // What lies in the database holds no word of it.
    for (const t of ['o_lead', 'activity', 'audit_log', 'notification', 'o_task', 'outbox_message']) { const [n] = await f.db.query<{ n: number }>(`select count(*)::int as n from ${t} t where agency_id = $1 and (position($2 in t::text) > 0 or position($3 in t::text) > 0)`, [f.agencyId, NAME, NEED]); expect(n!.n, t).toBe(0); }
    for (const p of ['intake', 'admin']) { for (const [how, url, body] of [['POST', '/api/o/lead/query', {}], ['POST', '/api/o/lead/query', { q: NAME }], ['GET', `/api/search?q=${NAME}`], ['POST', '/api/o/lead/aggregate', { groupBy: ['program_id'] }]] as const) { const a = await ask(p, how, url, body); expect(a.status, `${url} ${a.text}`).toBe(200); expect(a.text, url).not.toMatch(/Zztestquiet|Zztestlead|Zztestlast|LD-0/); } expect((await ask(p, 'GET', `/api/o/lead/${lead}`)).status).toBe(404); expect((await act(p, 'list_restricted_leads', { object: 'lead' })).out).toEqual({ records: [] }); }
  });

  it('goes to an approved person, who opens it by its number with a reason', async () => {
    const { allActions } = await import('../../src/platform/actions.js'); await scope.runScope(scope.requestScope(null), async () => { scope.enterAgency(f.agencyId); await allActions().find((a) => a.name === 'decide_tag_approval')!.run(f.officer, { tag: 'sensitive_service', user_id: who.second!.id, approved: true } as never); });
    expect((await row()).owner_id).toBe(who.second!.id); expect(await f.openTasks(`lead:${lead}:approve`)).toEqual([]); const told = await f.db.query<any>(`select title, body from notification where agency_id = $1 and user_id = $2 and link = $3`, [f.agencyId, who.second!.id, `/o/lead/${lead}`]); expect(told.length).toBeGreaterThan(0); expect(JSON.stringify(told)).not.toMatch(/Zztest|Safe House/);
    expect((await act('second', 'list_restricted_leads', { object: 'lead' })).out.records).toMatchObject([{ id: lead, number, mine: true }]); expect((await ask('second', 'GET', `/api/o/lead/${lead}`)).status).toBe(404);
    opening = await open('second', lead); const page = await ask('second', 'GET', `/api/o/lead/${lead}`, undefined, opening); expect(page.body).toMatchObject({ first_name: NAME, need: NEED }); expect((await ask('second', 'GET', `/api/o/lead/${lead}/activity?all=1`, undefined, opening)).text).toContain(NEED);
  });

  it('joins a second message of the same person to it, and never to a lead that everybody reads', async () => {
    expect((await send({ need: `${NEED} again` })).statusCode).toBeLessThan(300); expect((await f.db.query(`select 1 from o_lead where agency_id = $1`, [f.agencyId])).length).toBe(1); expect((await ask('second', 'GET', `/api/o/lead/${lead}/activity?all=1`, undefined, opening)).text).toContain(`${NEED} again`);
    const { takeInquiry } = await import('../../src/modules/crm/inquiries.js'); const facts = { first_name: 'Zztestopen', last_name: 'Zztestboth', phone: '8055550189', source: 'website_form', type: 'member' };
    const one = await scope.inAgency(f.agencyId, () => takeInquiry(f.officer, { facts, title: 'ZZTEST', ownerId: null })); const two = await scope.inAgency(f.agencyId, () => takeInquiry(f.officer, { facts: { ...facts, program_id: program }, title: 'ZZTEST', ownerId: null })); const three = await scope.inAgency(f.agencyId, () => takeInquiry(f.officer, { facts, title: 'ZZTEST', ownerId: null }));
    expect(two.isNew).toBe(true); expect(two.leadId).not.toBe(one.leadId); expect(three).toEqual({ leadId: one.leadId, isNew: false }); expect((await row(one.leadId)).sensitive_tags).toBeNull();
  });

  it('closes the task, request, appointment and eligibility check about it', async () => {
    const task = await ask('second', 'POST', '/api/o/task', { subject: `Call ${NAME}`, description: NEED, lead_id: lead, assignee_id: who.second!.id, status: 'open', due_date: '2026-12-30' }, opening); expect(task.status, task.text).toBeLessThan(300); expect((await f.db.query<any>(`select subject, description from o_task where id = $1`, [task.body.id]))[0]).toEqual({ subject: `Open restricted lead ${number}`, description: null });
    const request = await ask('second', 'POST', '/api/o/crm_request', { subject: 'ZZTEST question', lead_id: lead, type: 'question', status: 'open' }, opening); expect(request.status, request.text).toBeLessThan(300); expect(request.body.sensitive_tags).toEqual(['sensitive_service']); expect((await ask('intake', 'GET', `/api/o/crm_request/${request.body.id}`)).status).toBe(404); expect((await ask('second', 'GET', `/api/o/crm_request/${request.body.id}`, undefined, opening)).status).toBe(200);
    const check = (await scope.inAgency(f.agencyId, () => scope.openTags('inherit', () => f.engine.createRecord(f.officer, 'eligibility_check', { lead_id: lead, payer_id: payer, service_date: '2026-12-20', status: 'active', active: true, run_at: '2026-12-20T18:00:00Z', response_x12: `NM1*IL*1*${NAME}` }, { system: true })))).id;
    const raw = async () => (await f.db.query<any>(`select sensitive_tags, member_id, lead_id, response_x12 from o_eligibility_check where id = $1`, [check]))[0]; expect((await raw()).sensitive_tags).toEqual(['sensitive_service']); expect((await ask('admin', 'POST', '/api/o/eligibility_check/query', {})).text).not.toContain(NAME); expect((await ask('second', 'GET', `/api/o/eligibility_check/${check}`, undefined, opening)).body.response_x12).toContain(NAME);
    // Becoming a member: the referral and the lead stay closed, the check is an ordinary one of the member and names no lead.
    await ask('second', 'PATCH', `/api/o/lead/${lead}`, { date_of_birth: '1988-03-04' }, opening); const done = await ask('second', 'POST', `/api/crm/leads/${lead}/convert`, { mode: 'member', programId: program, payerId: payer }, opening); expect(done.status, done.text).toBe(200); expect(done.body.restricted).toBe('yes');
    expect(await row()).toMatchObject({ status: 'converted', member_id: done.body.memberId, sensitive_tags: ['sensitive_service'] }); expect(await raw()).toMatchObject({ sensitive_tags: null, member_id: done.body.memberId, lead_id: null, response_x12: `NM1*IL*1*${NAME}` });
    const line = await ask('intake', 'GET', `/api/o/member/${done.body.memberId}/activity?all=1`); expect(line.status).toBe(200); expect(line.text).not.toMatch(/Zztestleadwords|Safe House/);
  });

  it('closes an ordinary lead when it becomes a restricted referral', async () => {
    const made = await ask('second', 'POST', '/api/o/lead', { first_name: 'Zztestlater', last_name: 'Zztestlast', date_of_birth: '1990-01-02', phone: '8055550177', source: 'website_form', type: 'member', need: NEED, program_id: plain }); expect(made.status, made.text).toBeLessThan(300); expect(made.body.sensitive_tags ?? null).toBeNull();
    const done = await ask('second', 'POST', `/api/crm/leads/${made.body.id}/convert`, { mode: 'member', programId: program }); expect(done.status, done.text).toBe(200); expect((await row(made.body.id)).sensitive_tags).toEqual(['sensitive_service']); expect((await ask('admin', 'GET', `/api/o/lead/${made.body.id}`)).status).toBe(404);
    const [n] = await f.db.query<{ n: number }>(`select count(*)::int as n from activity t where agency_id = $1 and position('Zztestleadwords' in t::text) > 0`, [f.agencyId]); expect(n!.n).toBe(0);
  });
});
