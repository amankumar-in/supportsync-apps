// Finding a person and "Why can't they see it?", on a real database: who may look and act, what a search tells and what it writes down, and each reason with real roles.
// Every person is fictional, and nothing leaves this machine.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('finding a person', () => {
  let app: any; let db: typeof import('../../src/db/client.js'); let was: string | undefined; let n = 0; const tag = Date.now(); const PASS = 'violet-Harbor-lamp-1!'; const who: Record<string, { id: string; email: string; cookie: string }> = {}; const ag: Record<string, { id: string; roles: Record<string, string> }> = {}; const staff: Record<string, string> = {}; let addUser: any;
  const call = async (as: string, method: string, path: string, payload?: any, headers: Record<string, string> = {}) => { const r = await app.inject({ method, url: path, headers: { cookie: who[as]!.cookie, ...headers }, ...(payload === undefined ? {} : { payload }) }); return { status: r.statusCode as number, body: String(r.headers['content-type']).includes('json') ? r.json() : null, said: r.body as string }; };
  const find = (as: string, text: string) => call(as, 'POST', '/api/console/people/search', { text }); const at = (a: string, p: string) => `/api/console/agencies/${ag[a]!.id}/people/${staff[p] ?? p}`;
  const why = async (a: string, p: string, topic: string) => { const r = await call('owner', 'GET', `${at(a, p)}/why?topic=${encodeURIComponent(topic)}`); expect(r.status, `${topic}: ${r.said}`).toBe(200); return r.body; };
  const signIn = async (email: string, password: string) => app.inject({ method: 'POST', url: '/api/auth/sign-in/email', headers: { 'x-forwarded-for': `10.8.${n % 200}.${++n % 250}` }, payload: { email, password } });
  const settings = (a: string, path: string, value: unknown) => db.query(`update agency set settings = jsonb_set(coalesce(settings, '{}'), $2::text[], $3::jsonb, true) where id = $1`, [ag[a]!.id, path.split('.'), JSON.stringify(value)]);

  beforeAll(async () => {
    was = process.env.OPERATOR_TWO_STEP; for (const k of ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'ZEPTOMAIL_TOKEN', 'ZEPTOMAIL_API_URL', 'MAIL_FROM', 'CONSOLE_HOST']) delete process.env[k];
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true', OPERATOR_TWO_STEP: 'off' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); await (await import('../../src/db/migrate.js')).runMigrations(); app = await (await import('../../src/app.js')).buildApp({ logger: false }); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); addUser = addUserToAgency;
    for (const k of ['a', 'b', 'ops']) ag[k] = await createAgency({ name: `ZZTEST People ${k} ${tag}`, slug: `zztest-people-${k}-${tag}`, timezone: 'America/Los_Angeles' }) as any;
    for (const [key, role, keys, scope] of [['owner', 'admin', [], null], ['helper', 'operator', ['operations.manage'], null], ['limited', 'operator', ['tenants.manage'], ag.a!.id], ['none', 'operator', ['audit.view'], null]] as const) {
      const email = `${key}@people${tag}.test`; const id = await addUser({ agencyId: ag.ops!.id, roleId: ag.ops!.roles.agency_admin!, name: `Zoperator ${key}`, email, password: PASS }); await db.query(`insert into platform_admin (user_id, role) values ($1, $2)`, [id, role]);
      await db.query(`insert into pc_operator (user_id, keys, scope_agency_id) values ($1, $2, $3) on conflict (user_id) do update set keys = excluded.keys, scope_agency_id = excluded.scope_agency_id`, [id, keys, scope]);
      const r = await signIn(email, PASS); who[key] = { id, email, cookie: [r.headers['set-cookie']].flat().map((c) => String(c).split(';')[0]).join('; ') }; await db.query(`update "user" set two_factor_enabled = true where id = $1`, [id]); await db.query(`delete from session_fact where user_id = $1`, [id]);
    }
    for (const [key, a, role] of [['ada', 'a', 'agency_admin'], ['cody', 'a', 'care_manager'], ['bill', 'a', 'billing_specialist'], ['bea', 'b', 'care_manager']] as const) staff[key] = await addUser({ agencyId: ag[a]!.id, roleId: ag[a]!.roles[role]!, name: `Zed${tag} ${key}`, email: `${key}@staff${tag}.test`, password: PASS });
    expect((await call('owner', 'POST', '/api/console/confirm', { password: PASS })).status).toBe(200); expect((await call('limited', 'POST', '/api/console/confirm', { password: PASS })).status).toBe(200);
  }, 180_000);
  afterAll(async () => {
    await db?.query(`update agency set settings = settings - 'platform' where id = $1`, [ag.a?.id]).catch(() => undefined);
    if (was === undefined) delete process.env.OPERATOR_TWO_STEP; else process.env.OPERATOR_TWO_STEP = was; for (const t of ['pc_operator', 'platform_admin']) await db?.query(`delete from ${t} where user_id = any($1::text[])`, [Object.values(who).map((w) => w.id)]).catch(() => undefined);
    await db?.query(`delete from pc_flag where key = 'own_assessment' and owner_name = 'ZZTEST'`).catch(() => undefined); await app?.close(); await db?.pool.end().catch(() => undefined);
  });

  it('refuses whoever may not help people, on every route, and keeps an Operator of one agency to it', async () => {
    for (const [m, p, b] of [['POST', '/api/console/people/search', { text: 'Zed' }], ['GET', at('a', 'cody')], ['GET', `${at('a', 'cody')}/why?topic=page:member`], ['POST', `${at('a', 'cody')}/unlock`, {}], ['POST', `${at('a', 'cody')}/sign-out`, {}]] as const) expect((await call('none', m, p, b)).status, p).toBe(403);
    for (const [m, p, b] of [['GET', at('b', 'bea')], ['GET', `${at('b', 'bea')}/why?topic=page:member`], ['POST', `${at('b', 'bea')}/unlock`, {}], ['POST', `${at('b', 'bea')}/sign-out`, {}]] as const) expect((await call('limited', m, p, b)).status, p).toBe(403);
    // Looks, and may not act.
    expect((await call('helper', 'GET', at('a', 'cody'))).status).toBe(200); expect((await call('helper', 'POST', `${at('a', 'cody')}/sign-out`, {})).status).toBe(403);
    expect((await find('owner', `Zed${tag}`)).body.people).toHaveLength(4); expect((await find('limited', `Zed${tag}`)).body.people.map((p: any) => p.agencyId)).toEqual([ag.a!.id, ag.a!.id, ag.a!.id]); expect((await find('limited', `bea@staff${tag}.test`)).body.people).toEqual([]);
  });

  it('finds by the whole address or by three letters, and writes down no name', async () => {
    for (const t of ['Ze', '12', '%%%', `cody@staff${tag}`]) expect((await find('owner', t)).status, t).toBe(400);
    const r = await find('owner', `CODY@staff${tag}.test`); expect(r.body.people).toHaveLength(1); expect(r.body.people[0]).toMatchObject({ userId: staff.cody, state: 'active', lastSignIn: null, twoStep: false, invitation: null, operator: false }); expect(r.said).not.toMatch(/password|token|secret/i);
    expect((await find('owner', `Zed%${tag}`)).body.people).toEqual([]);
    const log = await db.query<{ t: string }>(`select row_to_json(x)::text as t from pc_audit x where action = 'people.search'`); expect(log.length).toBeGreaterThan(3); expect(log.map((l) => l.t).join()).not.toMatch(new RegExp(`Zed${tag}|cody@staff`, 'i'));
  });

  it('never finds an account of the member website', async () => {
    await db.query(`insert into "user" (id, name, email, "email_verified", created_at, updated_at) values ($1, $2, $3, true, now(), now())`, [`zzmember${tag}`, `Zmemberonly${tag} Person`, `member@staff${tag}.test`]);
    expect((await find('owner', `Zmemberonly${tag}`)).body.people).toEqual([]); expect((await find('owner', `member@staff${tag}.test`)).body.people).toEqual([]); await db.query(`delete from "user" where id = $1`, [`zzmember${tag}`]);
  });

  it('shows an invitation, and that it has expired', async () => {
    await db.query(`update membership set status = 'invited' where user_id = $1`, [staff.bea]); await db.query(`insert into invitation (agency_id, email, name, role_id, token, invited_by, expires_at, created_at) values ($1,$2,'x',$3,$4,$5, now() - interval '1 day', now() - interval '8 days')`, [ag.b!.id, `bea@staff${tag}.test`, Object.values(ag.b!.roles)[0], `zz${tag}`, who.owner!.id]);
    const r = await find('owner', `bea@staff${tag}.test`); expect(r.body.people[0]).toMatchObject({ state: 'invited', invitation: { expired: true } }); expect(r.said).not.toContain(`zz${tag}`);
    expect(await why('b', 'bea', 'page:member')).toMatchObject({ code: 'account', title: 'They have not accepted the invitation' }); expect((await call('owner', 'POST', `/api/console/agencies/${ag.b!.id}/invitations/${staff.bea}`)).status).toBe(200); expect((await find('owner', `bea@staff${tag}.test`)).body.people[0].invitation.expired).toBe(false);
  });

  it('unlocks a sign-in once, and signs out everywhere', async () => {
    const email = `cody@staff${tag}.test`; const good = await signIn(email, PASS); expect(good.statusCode).toBe(200); for (let i = 0; i < 12; i += 1) await signIn(email, 'wrong-Password-99!');
    expect((await find('owner', email)).body.people[0].state).toBe('locked'); expect((await why('a', 'cody', 'page:member')).title).toBe('Their sign-in is locked');
    expect((await call('owner', 'POST', `${at('a', 'cody')}/unlock`)).status).toBe(200); expect((await call('owner', 'POST', `${at('a', 'cody')}/unlock`)).status).toBe(409); expect((await signIn(email, PASS)).statusCode).toBe(200);
    const page = await call('owner', 'GET', at('a', 'cody')); expect(page.body.sessions).toBeGreaterThan(0); expect(page.body.recovery).toBeNull(); expect(page.body.person.lastSignIn).toMatch(/^\d{4}-\d\d-\d\d$/);
    const out = await call('limited', 'POST', `${at('a', 'cody')}/sign-out`); expect(out.status, out.said).toBe(200); expect(out.body.ended).toBeGreaterThan(0); expect((await call('owner', 'GET', at('a', 'cody'))).body.sessions).toBe(0);
    expect((await db.query(`select 1 from audit_log where agency_id = $1 and summary like 'Signed Zed%'`, [ag.a!.id])).length).toBe(1);
  });

  it('signs somebody who works at two agencies out only for an Operator of all, and writes it down at both', async () => {
    const email = `duo@staff${tag}.test`; const id = await addUser({ agencyId: ag.a!.id, roleId: ag.a!.roles.care_manager!, name: `Zduo${tag}`, email, password: PASS }); staff.duo = id; await db.query(`insert into membership (agency_id, user_id, role_id, status) values ($1, $2, $3, 'active')`, [ag.b!.id, id, ag.b!.roles.care_manager]); await signIn(email, PASS); const page = async (as: string) => (await call(as, 'GET', at('a', 'duo'))).body; const live = (await page('owner')).sessions; expect(live).toBeGreaterThan(0);
    expect((await page('owner')).elsewhere).toEqual({ any: true, names: [`ZZTEST People b ${tag}`] }); const seen = await call('limited', 'GET', at('a', 'duo')); expect(seen.body.elsewhere).toEqual({ any: true, names: [] }); expect(seen.said).not.toContain('ZZTEST People b');
    const no = await call('limited', 'POST', `${at('a', 'duo')}/sign-out`); expect(no.status).toBe(403); expect(no.said).toContain('also works at another agency'); expect(no.said).not.toContain('ZZTEST People b'); expect((await page('owner')).sessions).toBe(live); const history = () => db.query<{ agency_id: string; summary: string }>(`select agency_id, summary from audit_log where summary like $1`, [`Signed Zduo${tag} out%`]); expect(await history()).toEqual([]);
    expect((await call('owner', 'POST', `${at('a', 'duo')}/sign-out`, {}, { 'x-request-reference': 'ZZREF-A' })).status).toBe(200); expect(await db.query(`select agency_id from audit_log where summary like $1 and reason like '%ZZREF-A%'`, [`Signed Zduo${tag}%`])).toEqual([{ agency_id: ag.a!.id }]); expect((await page('owner')).sessions).toBe(0); const wrote = await history(); expect(wrote.map((h) => h.agency_id).sort()).toEqual([ag.a!.id, ag.b!.id].sort()); expect(JSON.stringify(wrote)).not.toContain('ZZTEST People');
    // Where they no longer work, nothing can end for them.
    await db.query(`update membership set status = 'inactive' where agency_id = $1 and user_id = $2`, [ag.b!.id, id]); await signIn(email, PASS); expect((await call('limited', 'POST', `${at('a', 'duo')}/sign-out`)).status).toBe(200);
  });

  it('asks for the password again, asks for the written request at a real agency, and leaves Operators alone', async () => {
    const e = `fresh@people${tag}.test`; const id = await addUser({ agencyId: ag.ops!.id, roleId: ag.ops!.roles.agency_admin!, name: 'Zoperator fresh', email: e, password: PASS }); await db.query(`insert into platform_admin (user_id, role) values ($1, 'admin')`, [id]); const s = await signIn(e, PASS); who.fresh = { id, email: e, cookie: [s.headers['set-cookie']].flat().map((c) => String(c).split(';')[0]).join('; ') }; await db.query(`update "user" set two_factor_enabled = true where id = $1`, [id]); await db.query(`delete from session_fact where user_id = $1`, [id]);
    const asked = await call('fresh', 'POST', `${at('a', 'cody')}/sign-out`); expect(asked.status).toBe(403); expect(asked.said).toContain('confirm_identity');
    const op = await call('owner', 'POST', `/api/console/agencies/${ag.ops!.id}/people/${who.helper!.id}/sign-out`); expect(op.status).toBe(403); expect(op.said).toContain('Operator too');
    await settings('a', 'platform', { kind: 'production' }); const r = await call('owner', 'POST', `${at('a', 'cody')}/sign-out`); expect(r.status).toBe(403); expect(r.said).toMatch(/reference_needed|papers_missing/); expect((await call('owner', 'GET', at('a', 'cody'))).status).toBe(200); await settings('a', 'platform', { kind: 'demo' });
  });

  it('offers the recovery only for the one administrator', async () => { expect((await call('owner', 'GET', at('a', 'ada'))).body.recovery).toEqual({ waiting: false }); });

  it('gives the first true reason, with real roles', async () => {
    expect((await why('a', 'cody', 'page:member')).code).toMatch(/yes|limit/); expect((await why('a', 'ada', 'page:member')).code).toBe('yes'); expect((await why('a', 'cody', 'right:setup.roles')).code).toBe('role');
    // Package before role: who is not allowed and has not bought hears of the package.
    const { MODULE_CATALOG } = await import('../../src/modules/platform-console/entitlements.js'); const day = (k: number) => new Date(Date.now() + k * 864e5).toISOString().slice(0, 10); const all = Object.fromEntries(MODULE_CATALOG.map((m) => [m.key, { on: true, from: day(-400), to: null }]));
    const { billing: _billing, ...without } = all as any; await settings('a', 'entitlements', { package: null, modules: without }); expect(await why('a', 'cody', 'module:billing')).toMatchObject({ code: 'not_bought', to: { path: `/console/agencies/${ag.a!.id}?tab=package` } });
    await settings('a', 'entitlements', { package: null, modules: { ...without, billing: { on: true, from: day(-400), to: day(-300), closed: day(-290) } } }); 
    // Ended records stay readable for the days of the contract. Only then they are gone.
    const reads = await why('a', 'ada', 'module:billing'); expect(reads.code).toBe('yes'); expect(reads.next[0]).toContain('has ended: its records can be read'); await settings('a', 'platform', { graceDays: 30 }); expect((await why('a', 'ada', 'module:billing')).code).toBe('ended');
    await settings('a', 'entitlements', { package: null, modules: { ...without, billing: { on: true, from: day(20), to: null } } }); expect((await why('a', 'ada', 'module:billing')).code).toBe('not_started'); await db.query(`update agency set settings = settings - 'entitlements' where id = $1`, [ag.a!.id]);
    await db.query(`update membership set status = 'deactivated' where user_id = $1`, [staff.bill]); expect((await why('a', 'bill', 'page:member')).title).toBe('Their account is turned off'); await db.query(`update membership set status = 'active', access_ends_on = '2020-01-01' where user_id = $1`, [staff.bill]); expect((await why('a', 'bill', 'page:member')).title).toBe('Their access has ended'); await db.query(`update membership set access_ends_on = null where user_id = $1`, [staff.bill]);
    await db.query(`update agency set status = 'suspended' where id = $1`, [ag.a!.id]); expect((await why('a', 'ada', 'page:claim')).next[0]).toContain('The agency is suspended'); expect((await why('a', 'ada', 'right:plan_form.send')).code).toBe('status'); await db.query(`update agency set status = 'active' where id = $1`, [ag.a!.id]);
    expect((await why('a', 'ada', 'module:forms.plan_pack')).code).toMatch(/not_live|not_bought/);
    await db.query(`insert into pc_flag (key, name, type, owner_name, on_for_all, percent, created_at, created_by_name) values ('own_assessment','Own assessment','release','ZZTEST',false,0,now(),'ZZTEST') on conflict (key) do update set archived_at = null, on_for_all = false`); (await import('../../src/modules/platform-console/switches.js')).forgetSwitches(); expect((await why('a', 'ada', 'flag:own_assessment')).code).toBe('flag');
    for (const t of ['page:nothing', 'flag:nothing', 'zzz', 'module:']) expect((await call('owner', 'GET', `${at('a', 'ada')}/why?topic=${t}`)).status, t).toBe(400);
  });

  it('says that the off switch is on, and blames no role for it', async () => {
    const { forgetSwitches } = await import('../../src/modules/platform-console/switches.js') ; const before = await why('a', 'ada', 'outside:texting'); expect(before.code).not.toBe('switch');
    await db.query(`insert into pc_switch (key, agency_id, reason, on_at, on_by_name) values ('texting', $1, 'ZZTEST', now(), 'ZZTEST')`, [ag.a!.id]); forgetSwitches();
    expect((await why('a', 'ada', 'outside:texting')).code).toBe('switch'); await db.query(`delete from pc_switch where agency_id = $1`, [ag.a!.id]); forgetSwitches();
  });

  it('answers every page and feature on the list, for every role', async () => {
    const topics = (await call('owner', 'GET', at('a', 'ada'))).body.topics as Array<{ value: string }>; expect(topics.length).toBeGreaterThan(80); const { whyNot } = await import('../../src/modules/platform-console/work/why-not.js'); const { across } = await import('../../src/db/scope.js');
    await across('console', async () => { for (const p of ['ada', 'cody', 'bill']) for (const t of topics) { const w = await whyNot(ag.a!.id, staff[p]!, t.value); expect(w.title, t.value).toBeTruthy(); expect(w.code === 'yes' || w.code === 'limit' || Boolean(w.who), `${t.value}: who`).toBe(true); } });
  }, 120_000);
});
