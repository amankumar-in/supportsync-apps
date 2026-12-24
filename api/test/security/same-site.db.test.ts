// A page of another website, also one on a neighboring address of the same domain, cannot change anything with somebody's sign-in cookie. Every person is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixture, type Fixture } from '../compliance/fixture.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!process.env.TEST_DATABASE_URL)('a request from another website', () => {
  let f: Fixture; let app: any; let cookie = ''; let set: string[] = []; let task = '';
  const APP = 'http://localhost:5173'; const SELF = 'http://localhost:3100';
  const OTHERS: Array<Record<string, string>> = [{ origin: 'https://share.example.com' }, { origin: 'http://localhost:5173.example.com' }, { origin: 'http://localhost' }, { origin: 'null' }, { 'sec-fetch-site': 'same-site' }, { 'sec-fetch-site': 'cross-site' }, { origin: 'https://example.com', 'sec-fetch-site': 'same-origin' }];
  const send = (method: string, url: string, headers: Record<string, string>, payload?: unknown) => app.inject({ method, url, headers: { cookie, ...headers }, ...(payload === undefined ? {} : { payload }) });
  beforeAll(async () => {
    f = await fixture(process.env.TEST_DATABASE_URL!); app = await (await import('../../src/app.js')).buildApp({ logger: false }); const { addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = f.backup.user.email.split('@')[1]!;
    const [r] = await f.db.query<{ id: string }>(`select id from role where agency_id = $1 and key = 'agency_admin'`, [f.agencyId]); const id = await addUserToAgency({ agencyId: f.agencyId, roleId: r!.id, name: 'Zztest admin', email: `admin@${slug}`, password: 'violet-Harbor-lamp-1!' });
    const s = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', headers: { origin: APP }, payload: { email: `admin@${slug}`, password: 'violet-Harbor-lamp-1!' } }); set = [s.headers['set-cookie']].flat(); cookie = s.cookies.map((c: any) => `${c.name}=${c.value}`).join('; ');
    task = (await f.engine.createRecord(f.officer, 'task', { subject: 'ZZTEST call', assignee_id: id, status: 'open', due_date: '2026-12-30' }, { system: true })).id;
  }, 180_000);
  afterAll(async () => { await app?.close(); await f?.end(); });

  it('changes nothing on any kind of address, and says why', async () => {
    for (const from of OTHERS) for (const [method, url, body] of [['POST', '/api/o/task', { subject: 'ZZTEST planted', status: 'open' }], ['PATCH', `/api/o/task/${task}`, { subject: 'ZZTEST planted' }], ['DELETE', `/api/o/task/${task}`, undefined], ['POST', '/api/actions/list_sensitive_tags', {}], ['POST', '/api/notifications/read-all', undefined], ['POST', '/api/portal/terms-call', undefined]] as const) {
      const r = await send(method, url, from, body); expect([401, 403, 404], `${method} ${url} ${JSON.stringify(from)} ${r.body}`).toContain(r.statusCode);
    }
    const r = await send('PATCH', `/api/o/task/${task}`, OTHERS[0]!, { subject: 'ZZTEST planted' }); expect(r.json()).toMatchObject({ code: 'other_site' });
    expect((await f.db.query<any>(`select subject, deleted_at from o_task where agency_id = $1 and (id = $2 or subject like '%planted%')`, [f.agencyId, task]))).toEqual([{ subject: 'ZZTEST call', deleted_at: null }]);
  });

  it('refuses every changing route of the app the same way, whoever wrote it', async () => {
    const routes: Array<[string, string]> = []; const { default: Fastify } = await import('fastify'); void Fastify; const table = app.printRoutes({ commonPrefix: false }) as string; expect(table.length).toBeGreaterThan(1000);
    const stack: string[] = []; for (const line of table.split('\n')) { const m = /^([│ ]*)(?:├──|└──) (\S+)(?: \(([A-Z, ]+)\))?/.exec(line); if (!m) continue; const depth = m[1]!.length / 4; stack.length = depth; stack[depth] = m[2]!; for (const verb of (m[3] ?? '').split(', ')) if (['POST', 'PATCH', 'PUT', 'DELETE'].includes(verb)) routes.push([verb, stack.join('')]); }
    expect(routes.length).toBeGreaterThan(300); const passed: string[] = [];
    for (const [method, route] of routes) { if (/^\/(api\/(public|auth|status|messaging\/webhooks)|fhir)\b/.test(route)) continue; const r = await send(method, route.replace(/:[A-Za-z]+(\([^)]*\))?|\*/g, task), OTHERS[0]!, method === 'DELETE' ? undefined : {}); if (r.statusCode < 300) passed.push(`${method} ${route}`); }
    expect(passed).toEqual([]);
  }, 300_000);

  it('works from the app, from the server’s own pages, and for a program that is no browser', async () => {
    for (const from of [{ origin: APP }, { origin: SELF }, { origin: APP, 'sec-fetch-site': 'same-site' }, { 'sec-fetch-site': 'same-origin' }, {}] as Array<Record<string, string>>) { const r = await send('PATCH', `/api/o/task/${task}`, from, { subject: `ZZTEST ${JSON.stringify(from).length}` }); expect(r.statusCode, `${JSON.stringify(from)} ${r.body}`).toBe(200); }
    // Reading is held back by the browser, which may show the answer to the app only.
    const read = await send('GET', `/api/o/task/${task}`, OTHERS[0]!); expect(read.headers['access-control-allow-origin']).not.toBe(OTHERS[0]!.origin); expect((await send('GET', `/api/o/task/${task}`, { origin: APP })).headers['access-control-allow-origin']).toBe(APP);
  });

  it('opens no live connection for a page of another website', async () => {
    const hello = (origin: string) => app.injectWS('/api/visits/live', { headers: { cookie, origin } }).then(async (ws: any) => { const said = await new Promise<string>((done) => { ws.on('message', (m: Buffer) => done(String(m))); ws.on('close', (code: number, why: Buffer) => done(`closed ${code} ${why}`)); setTimeout(() => done('open'), 1500); }); ws.terminate(); return said; }, (e: Error) => `refused ${e.message}`);
    expect(await hello('https://share.example.com')).toMatch(/closed|refused|website/);
  });

  it('keeps public forms open to other websites, and signs nobody out from there', async () => {
    const form = await send('POST', '/api/public/lead-forms/zztest-none', OTHERS[0]!, { first_name: 'ZZTEST' }); expect(form.json().code).not.toBe('other_site');
    expect((await send('POST', '/api/auth/sign-out', { ...OTHERS[0]!, 'content-type': 'application/json' }, {})).statusCode).toBe(403); expect((await send('GET', `/api/o/task/${task}`, { origin: APP })).statusCode).toBe(200);
  });

  it('gives the cookie to this host only', () => {
    const session = set.filter((c) => /session/.test(c)); expect(session.length).toBeGreaterThan(0);
    for (const c of set) { expect(c).not.toMatch(/;\s*domain=/i); } for (const c of session) { expect(c).toMatch(/;\s*HttpOnly/i); expect(c).toMatch(/;\s*SameSite=Lax/i); }
  });
});
