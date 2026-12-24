// Support access of SupportSync staff: nothing without the agency's approval, a passkey and a time limit, then only reading, only the approved records, and all of it in the agency's audit trail. Every person is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SoftPasskey } from './soft-passkey.js';

const url = process.env.TEST_DATABASE_URL; const PASS = 'violet-Harbor-lamp-42'; const REF = { 'x-request-reference': 'ZZTEST-4711' };
describe.skipIf(!url)('support access', () => {
  let app: Awaited<ReturnType<typeof import('../../src/app.js')['buildApp']>>; let db: typeof import('../../src/db/client.js'); let env: typeof import('../../src/env.js')['env']; let agencyId: string; let kept: Array<{ user_id: string; role: string }> = []; const at = Date.now(); let ip = 1; const ids: Record<string, string> = {}; const members: Array<{ id: string; number: string }> = [];
  class Browser {
    jar = new Map<string, string>(); constructor(private readonly more: Record<string, string> = {}) {}
    async send(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, payload?: object, extra: Record<string, string> = {}) {
      const r = await app.inject({ method, url: path, headers: { ...(this.jar.size ? { cookie: [...this.jar].map(([k, v]) => `${k}=${v}`).join('; ') } : {}), origin: env.WEB_ORIGINS[0]!, 'x-agency-id': agencyId, 'x-forwarded-for': `10.8.${Math.floor(ip / 250)}.${ip++ % 250}`, 'user-agent': 'Mozilla/5.0 (Windows NT 10.0) Chrome/130.0 Safari/537.36', ...this.more, ...extra }, ...(payload ? { payload } : {}) });
      for (const c of [r.headers['set-cookie']].flat().filter(Boolean).map(String)) { const [pair] = c.split(';'); const i = pair!.indexOf('='); const v = pair!.slice(i + 1); if (!v || /max-age=0/i.test(c)) this.jar.delete(pair!.slice(0, i)); else this.jar.set(pair!.slice(0, i), v); }
      let b: any = {}; try { b = r.body ? r.json() : {}; } catch { b = r.body; } return { s: r.statusCode, b, text: r.body, h: r.headers };
    }
    password(name: string) { return this.send('POST', '/api/auth/sign-in/email', { email: mail(name), password: PASS }); }
    act(name: string, input: object) { return this.send('POST', `/api/actions/${name}`, input); }
    async add(key: SoftPasskey) { const o = await this.send('GET', '/api/auth/passkey/generate-register-options'); return this.send('POST', '/api/auth/passkey/verify-registration', { response: key.register(o.b), name: 'ZZTEST key' }); }
    async open(id: string, key: SoftPasskey) { const o = await this.send('GET', '/api/console/support-access/passkey'); return this.send('POST', `/api/console/support-access/${id}/open`, { passkey: key.answer(o.b.passkey) }); }
  }
  const mail = (name: string) => `zztest-sa-${name}-${at}@example.com`; const US = { 'cf-ipcountry': 'US' }; let ada: Browser; let olga: Browser; let key: SoftPasskey;
  const ask = (more: object = {}) => ({ scope: 'records', member_numbers: [members[0]!.number], reason: 'A note cannot be opened by staff.', reference: 'T-1', minutes: 60, ...more });
  const step = async (b: Browser, name: string, input: object) => { let r = await b.act(name, input); if (r.b.code === 'identity_needed') { await b.send('POST', '/api/security/signing/check', { secret: PASS }); r = await b.act(name, input); } return r; };
  const mark = (kind: string) => db.query(`update agency set settings = coalesce(settings, '{}') || jsonb_build_object('platform', jsonb_build_object('kind', $2::text)) where id = $1`, [agencyId, kind]);

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true', DEEPSEEK_API_KEY: 'stand-in-key' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); ({ env } = await import('../../src/env.js')); await (await import('../../src/db/migrate.js')).runMigrations(); const { syncObjectTables } = await import('../../src/platform/ddl.js'); await syncObjectTables();
    app = await (await import('../../src/app.js')).buildApp({ logger: false }); await syncObjectTables(); const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js');
    const home = await createAgency({ name: 'ZZTEST Company', slug: `zztest-sa-home-${at}`, timezone: 'America/Los_Angeles' }); const agency = await createAgency({ name: 'ZZTEST Helped Agency', slug: `zztest-sa-${at}`, timezone: 'America/Los_Angeles' }); agencyId = agency.id;
    ids.ada = await addUserToAgency({ agencyId, roleId: (agency.roles as Record<string, string>).agency_admin!, name: 'ZZTEST ada', email: mail('ada'), password: PASS }); for (const n of ['olga', 'otto']) ids[n] = await addUserToAgency({ agencyId: home.id, roleId: (home.roles as Record<string, string>).care_manager!, name: `ZZTEST ${n}`, email: mail(n), password: PASS });
    kept = await db.query(`select user_id, role from platform_admin`); for (const n of ['olga', 'otto']) await db.query(`insert into platform_admin (user_id, role) values ($1, 'admin')`, [ids[n]]);
    ada = new Browser(); await ada.password('ada'); for (const last of ['ZZTESTONE', 'ZZTESTTWO']) { const r = await ada.send('POST', '/api/o/member', { first_name: 'Sam', last_name: last, date_of_birth: last.endsWith('ONE') ? '1980-02-03' : '1991-07-08' }); expect(r.s, r.text).toBeLessThan(300); const m = r.b.record ?? r.b; members.push({ id: m.id, number: m.number }); }
    olga = new Browser(US); await olga.password('olga'); key = new SoftPasskey(new URL(env.WEB_ORIGINS[0]!).hostname, env.WEB_ORIGINS[0]!); expect((await olga.add(key)).s).toBe(200);
  }, 120_000);
  afterAll(async () => { await db?.query(`delete from platform_admin where user_id = any($1)`, [[ids.olga, ids.otto]]).catch(() => undefined); for (const k of kept) await db.query(`insert into platform_admin (user_id, role) values ($1,$2) on conflict do nothing`, [k.user_id, k.role]); await app?.close(); await db?.pool.end().catch(() => undefined); });

  it('asks for training, agreements and a place in the United States first', async () => {
    const path = `/api/console/agencies/${agencyId}/support-access`; expect((await olga.send('POST', path, ask())).b.code).toBe('papers_missing');
    const papers = { trained_on: '2020-01-01', confidentiality_on: '2026-01-05', contractor: true, subcontractor_on: null }; expect((await olga.send('PUT', `/api/console/operators/${ids.olga}/papers`, papers)).s).toBe(403);
    const otto = new Browser(US); await otto.password('otto'); await otto.add(new SoftPasskey(new URL(env.WEB_ORIGINS[0]!).hostname, env.WEB_ORIGINS[0]!)); await otto.send('PUT', `/api/console/operators/${ids.olga}/papers`, papers); const lacks = (await olga.send('POST', path, ask())).b.message; expect(lacks).toMatch(/last 12 months/); expect(lacks).toMatch(/subcontractor/);
    const today = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10); expect((await otto.send('PUT', `/api/console/operators/${ids.olga}/papers`, { ...papers, trained_on: today, subcontractor_on: today })).s).toBe(200);
    expect((await olga.send('POST', path, ask(), { 'cf-ipcountry': 'FR' })).b.message).toMatch(/United States/); expect((await olga.send('POST', path, ask({ minutes: 300 }))).s).toBe(400);
  });

  it('opens nothing before the agency approves, then only the named member, only to read, and ends', async () => {
    expect((await olga.send('GET', `/api/o/member/${members[0]!.id}`)).s).toBe(403); const asked = await olga.send('POST', `/api/console/agencies/${agencyId}/support-access`, ask({ tags: ['part2'] })); expect(asked.s, asked.text).toBe(201); const id = asked.b.id as string;
    expect((await olga.open(id, key)).s).toBe(409); expect((await olga.act('decide_support_access', { access_id: id, approve: true })).s).toBe(403);
    expect((await step(ada, 'decide_support_access', { access_id: id, approve: true, allow_restricted: true })).s).toBe((await ada.send('GET', '/api/meta')).b.permissions.includes('compliance.manage') ? 200 : 403); const list = (await ada.act('list_support_access', {})).b.accesses; expect(list[0]).toMatchObject({ id, operator_name: 'ZZTEST olga', reference: 'T-1' });
    if (list[0].state === 'waiting') expect((await step(ada, 'decide_support_access', { access_id: id, approve: true })).s).toBe(200); expect((await olga.send('GET', '/api/meta')).s).toBe(403);
    expect((await olga.send('POST', `/api/console/support-access/${id}/open`, {})).s).toBe(400); const opened = await olga.open(id, key); expect(opened.s, opened.text).toBe(200);
    const meta = (await olga.send('GET', '/api/meta')).b; expect(meta.support.name).toMatch(/^SA-\d+$/); expect(meta.permissions.filter((p: string) => !/\.view$|^(module|feature|duty)\./.test(p))).toEqual([]);
    expect((await olga.send('GET', `/api/o/member/${members[0]!.id}`)).s).toBe(200); expect((await olga.send('GET', `/api/o/member/${members[1]!.id}`)).s).toBe(404); const rows = await olga.send('POST', '/api/o/member/query', {}); expect(rows.b.records.map((r: any) => r.id)).toEqual([members[0]!.id]);
    // The assistant answers from the rules library only: no record, whatever the access opens, and the question stands in the audit trail with the number of the access.
    const provider = await import('../../src/modules/assistant/provider.js'); const asks: any[] = []; const turns: any[] = [{ tool_calls: [{ index: 0, id: 'c1', function: { name: 'get_record', arguments: JSON.stringify({ record_type: 'member', id: members[0]!.id }) } }] }, { tool_calls: [{ index: 0, id: 'c2', function: { name: 'run_action', arguments: JSON.stringify({ name: 'list_support_access', input: {} }) } }, { index: 1, id: 'c3', function: { name: 'search_guidance', arguments: JSON.stringify({ query: 'grievance' }) } }] }, { content: 'During support access I answer questions about rules only.' }];
    provider.setProviderFetch((async (_u: string, init: { body: string }) => { asks.push(JSON.parse(init.body)); const delta = turns.shift() ?? { content: 'Done.' }; return new Response(`data: ${JSON.stringify({ model: 'stand-in', choices: [{ delta, finish_reason: delta.tool_calls ? 'tool_calls' : 'stop' }] })}\n\ndata: [DONE]\n\n`); }) as unknown as typeof fetch);
    expect((await olga.send('GET', '/api/assistant')).b).toMatchObject({ library_only: true, dictation: false }); const answer = await olga.send('POST', '/api/assistant/say', { text: 'Who is this?', page: { path: `/o/member/${members[0]!.id}`, title: 'Sam' } }); expect(answer.s, answer.text).toBe(200); expect(answer.text).toContain('rules only');
    expect(asks[0].tools.map((t: any) => t.function.name).sort()).toEqual(['run_action', 'search_guidance']); const told = JSON.stringify(asks); expect(told).not.toContain('ZZTESTONE'); expect(told).not.toContain(`/o/member/${members[0]!.id}`); expect(told.match(/Closed during support access/g)!.length).toBeGreaterThanOrEqual(2); provider.setProviderFetch(null);
    expect((await db.query<any>(`select user_name, summary from audit_log where agency_id = $1 and user_id = $2 and (summary ilike '%assistant%' or changes::text ilike '%assistant%') limit 1`, [agencyId, ids.olga]))[0]?.user_name).toMatch(/SA-\d+/); expect((await olga.send('DELETE', `/api/assistant/conversations/${answer.h['x-conversation']}`)).s).toBe(403);
    // Another sign-in of the same Operator has nothing.
    const second = new Browser(US); await second.password('olga'); expect((await second.send('GET', `/api/o/member/${members[0]!.id}`)).s).toBe(403);
    for (const [m, p, b] of [['PATCH', `/api/o/member/${members[0]!.id}`, { first_name: 'Other' }], ['DELETE', `/api/o/member/${members[0]!.id}`], ['POST', '/api/o/member', { first_name: 'A', last_name: 'ZZTEST' }], ['POST', '/api/actions/remember_record', { object: 'member', id: members[0]!.id }], ['GET', '/api/setup/users'], ['POST', '/api/assistant/chats', {}]] as const) { const r = await olga.send(m, p, b as object); expect([403, 404], `${m} ${p} ${r.text}`).toContain(r.s); }
    // The agency reads each step with the number of the access, also the same page twice.
    await olga.send('GET', `/api/o/member/${members[0]!.id}`); await expect.poll(async () => (await db.query<{ n: number }>(`select count(*)::int as n from audit_log where agency_id = $1 and user_id = $2 and action = 'view' and record_id = $3 and reason like 'Support access SA-%'`, [agencyId, ids.olga, members[0]!.id]))[0]!.n).toBeGreaterThanOrEqual(2);
    expect((await ada.act('show_support_access', { access_id: id })).b.entries.length).toBeGreaterThan(3); expect((await step(ada, 'end_support_access', { access_id: id })).s).toBe(200); expect((await olga.send('GET', `/api/o/member/${members[0]!.id}`)).s).toBe(403);
    expect(await db.query(`select 1 from o_task where agency_id = $1 and source_key = $2`, [agencyId, `support_access:${id}:review`])).toHaveLength(1);
    // Renewed once, approved again, and closed by the clock.
    const again = await olga.send('POST', `/api/console/support-access/${id}/renew`, {}); expect(again.s, again.text).toBe(201); expect((await olga.open(again.b.id, key)).s).toBe(409); await step(ada, 'decide_support_access', { access_id: again.b.id, approve: true, minutes: 15 }); expect((await olga.open(again.b.id, key)).s).toBe(200); expect((await olga.send('GET', '/api/meta')).s).toBe(200);
    await db.query(`update pc_support_access set expires_at = now() - interval '1 second' where id = $1`, [again.b.id]); expect((await olga.send('GET', '/api/meta')).s).toBe(403); const { runSupportJobs } = await import('../../src/modules/platform-console/support-access.js'); await runSupportJobs(); await runSupportJobs();
    expect(await db.query(`select 1 from o_task where agency_id = $1 and source_key = $2`, [agencyId, `support_access:${again.b.id}:review`])).toHaveLength(1); expect((await olga.send('POST', `/api/console/support-access/${again.b.id}/renew`, {})).s).toBe(409);
  });

  it('sets up for an agency that asked for it: setup only, no member, no user, no sign-in rule, and the agency reads each change', async () => {
    const asked = await olga.send('POST', `/api/console/agencies/${agencyId}/support-access`, { purpose: 'setup', scope: 'agency', reason: 'The agency asked us to set up its programs.', reference: 'T-2', minutes: 60 }); expect(asked.s, asked.text).toBe(201); const id = asked.b.id as string;
    expect((await olga.open(id, key)).s).toBe(409); expect((await step(ada, 'decide_support_access', { access_id: id, approve: true })).s).toBe(200); expect((await olga.open(id, key)).s).toBe(200);
    const meta = (await olga.send('GET', '/api/meta')).b; expect(meta.support.setup).toBe(true); expect(meta.permissions.filter((p: string) => /^(member|episode|note|claim|charge|document|consent)\.|users|roles|audit|phi/.test(p))).toEqual([]);
    const site = await olga.send('POST', '/api/o/site', { name: 'ZZTEST site by support' }); expect(site.s, site.text).toBeLessThan(300); const def = await olga.act('save_agency_default', { key: 'class_capacity', value: 9 }); expect(def.s, def.text).toBe(200);
    for (const [m, p, b] of [['GET', `/api/o/member/${members[0]!.id}`], ['POST', '/api/o/member/query', {}], ['POST', '/api/o/member', { first_name: 'A', last_name: 'ZZTEST' }], ['PATCH', `/api/o/member/${members[0]!.id}`, { first_name: 'Other' }], ['GET', '/api/setup/users'], ['PUT', '/api/admin/security', { minPasswordLength: 12 }], ['POST', '/api/o/site/export', {}], ['POST', '/api/assistant/chats', {}],
      ['POST', '/api/actions/decide_support_access', { access_id: id, approve: true }], ['POST', '/api/actions/ask_setup_change', { title: 'ZZTEST', text: 'ZZTEST' }], ['POST', '/api/actions/show_applied_setup', { object: 'member', id: members[0]!.id }]] as const) { const r = await olga.send(m, p, b as object); expect([403, 404], `${m} ${p} ${r.text}`).toContain(r.s); }
    // Every page that can be read without an ID, asked once: none of them says who is a member here.
    const { readFileSync, readdirSync } = await import('node:fs'); const dir = new URL('../../src/routes/', import.meta.url); const paths = new Set(readdirSync(dir).flatMap((f) => [...readFileSync(new URL(f, dir), 'utf8').matchAll(/app\.get(?:<[^(]*>)?\(\s*'(\/api\/[^':*]+)'/g)].map((m) => m[1]!))); expect(paths.size).toBeGreaterThan(100);
    for (const p of paths) { if (/auth|stream|events|console/.test(p)) continue; const r = await olga.send('GET', p); for (const m of members) { expect(r.text.includes(m.number), `${p} shows a member number`).toBe(false); expect(r.text, p).not.toMatch(/ZZTESTONE|ZZTESTTWO/); } }
    expect(await db.query(`select 1 from audit_log where agency_id = $1 and user_id = $2 and user_name like '%SupportSync, SA-%' and object = 'site'`, [agencyId, ids.olga])).not.toHaveLength(0); expect((await step(ada, 'end_support_access', { access_id: id })).s).toBe(200); expect((await olga.send('GET', '/api/meta')).s).toBe(403);
  });

  it('answers with no file and no change on any route of the product', async () => {
    const { supportMay } = await import('../../src/modules/platform-console/support-access.js'); const { allActions } = await import('../../src/platform/actions.js');
    for (const m of ['PUT', 'PATCH', 'DELETE']) expect(supportMay(m, '/api/o/:object/:id', {}, [])).toBe(false); for (const a of allActions()) if (a.effect !== 'read') expect(supportMay('POST', '/api/actions/:name', { name: a.name }, []), a.name).toBe(false);
    for (const r of ['/api/documents/:id/file', '/api/o/:object/export', '/api/assistant/chats', '/api/setup/users', '/api/audit', '/api/reports/:id/run']) expect(supportMay('GET', r, {}, []), r).toBe(false);
  });

  it('tells an Operator nothing about members in the console, and asks for the written request behind a change', async () => {
    const { getRoutes } = { getRoutes: app.printRoutes({ commonPrefix: false }) }; const paths = [...new Set([...getRoutes.matchAll(/(\/api\/console\/[^\s(]*)/g)].map((m) => m[1]!))].filter((p) => !/:(?!id\b)/.test(p)); expect(paths.length).toBeGreaterThan(20); let ok = 0;
    for (const p of paths) { const r = await olga.send('GET', p.replace(':id', agencyId)); if (r.s === 200) ok += 1; expect(r.s, `${p}: ${r.text}`).toBeLessThan(500); expect(r.text, p).not.toMatch(/ZZTESTONE|ZZTESTTWO/); } expect(ok).toBeGreaterThan(15);
    await mark('production'); const path = `/api/console/agencies/${agencyId}/onboarding/notes`; expect((await olga.send('POST', path, {})).b.code).toBe('reference_needed'); expect((await olga.send('POST', path, {}, REF)).b.code).not.toBe('reference_needed'); await mark('demo');
  });

  it('is refused by the database itself, whatever the code asks', async () => {
    const { across, enterOperator, enterSupport, inAgency, operatorWork } = await import('../../src/db/scope.js'); const count = (table: string) => db.query<{ n: number }>(`select count(*)::int as n from ${table} where agency_id = $1`, [agencyId]).then((r) => r[0]!.n);
    await across('console', async () => {
      enterOperator(); for (const run of [() => count('o_member'), () => inAgency(agencyId, () => count('o_member')), () => across('jobs', () => count('o_member')), () => db.query(`update o_member set first_name = 'Other' where agency_id = $1`, [agencyId])]) await expect(run()).rejects.toMatchObject({ code: 'SS020' });
      // Rows about no member, such as a task of the office, are the agency's setup and the sales workspace.
      expect(await db.query(`select 1 from o_task where agency_id = $1 and member_id is null`, [agencyId])).not.toHaveLength(0);
      expect(await operatorWork('figures', () => count('o_member'))).toBe(2);
    });
    // An access that names its members shows nobody else, also to a question that forgets to ask.
    await across('console', async () => { enterSupport([members[1]!.id]); expect(await db.query(`select id from o_member where agency_id = $1`, [agencyId])).toEqual([{ id: members[1]!.id }]); });
    await across('console', async () => { enterSupport([]); expect(await count('o_member')).toBe(0); });
    expect(await count('o_member')).toBe(2);
  });
});
