// Nothing answers without knowing who asks: every route of the product is called without a sign-in, and none of them hands anything out (PLAT-030).
// A new route that forgets its check fails here, and the server refuses its answer by itself (`refuseUnrecognized` in app.ts).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL; const ID = '3f0a7c52-9a41-4a3e-9d7a-0f5b1c2d3e4f';
/** Addresses that work without a staff sign-in, each with its own token, key or code. A new one is a decision: add it here and in `OPEN` of app.ts. */
const OPEN = /^\/(api\/(public|status|auth|invitations|messaging\/webhooks|portal\/face)(\/|$)|fhir\/)/;
describe.skipIf(!url)('every route asks who is there', () => {
  let app: Awaited<ReturnType<typeof import('../../src/app.js')['buildApp']>>; const routes: Array<[method: string, path: string]> = [];
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); await (await import('../../src/db/migrate.js')).runMigrations();
    const { default: Fastify } = await import('fastify'); const { moduleRoutes } = await import('../../src/routes/index.js'); const { platformRoutes } = await import('../../src/platform/routes.js');
    const list = Fastify({ pluginTimeout: 120_000 }); list.addHook('onRoute', (r) => { for (const m of [r.method].flat()) if (!['HEAD', 'OPTIONS', 'QUERY', 'TRACE'].includes(m) && !(r as { websocket?: boolean }).websocket) routes.push([m, r.url]); });
    await list.register((await import('@fastify/multipart')).default); await list.register((await import('@fastify/websocket')).default); await list.register(moduleRoutes); await list.register(platformRoutes); await list.ready(); await list.close();
    app = await (await import('../../src/app.js')).buildApp(); app.get('/api/zztest/forgotten', async () => ({ secret: 'ZZTEST nobody asked who is there' })); await app.ready();
  }, 240_000);
  afterAll(async () => { await app?.close(); await (await import('../../src/db/client.js')).pool.end().catch(() => undefined); });

  it('answers nobody who has not signed in', async () => {
    expect(routes.length).toBeGreaterThan(1000); const said: string[] = []; 
    for (const [method, path] of routes) {
      if (OPEN.test(path)) continue;
      const at = path.replace(/:[a-z_]+(\([^)]*\))?/gi, ID).replace('*', 'x'); const r = await app.inject({ method: method as 'GET', url: at, headers: { 'x-agency-id': ID, origin: 'http://localhost:5173' }, ...(method === 'GET' ? {} : { payload: {} }) });
      if (r.statusCode < 400 || r.statusCode >= 500) said.push(`${method} ${path}: ${r.statusCode} ${r.body.slice(0, 80)}`);
    }
    expect(said).toEqual([]);
  }, 600_000);

  it('hands nothing out from a route that forgot to ask', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/zztest/forgotten' }); expect(r.statusCode).toBe(401); expect(r.body).not.toContain('ZZTEST');
  });

  it('tells a browser at the address of the app that it may ask, before anybody is signed in', async () => {
    // The app and the server have two addresses: the browser sends OPTIONS first, without the cookie, and gives up on anything but a good answer.
    const base = await app.listen({ port: 0, host: '127.0.0.1' }); const origin = process.env.WEB_ORIGINS!.split(',')[0]!; const wrong: string[] = [];
    for (const [method, path] of routes) {
      if (path.startsWith('/fhir/') || path.startsWith('/api/v1/')) continue;
      const r = await app.inject({ method: 'OPTIONS', url: path.replace(/:[a-z_]+(\([^)]*\))?/gi, ID).replace('*', 'x'), headers: { origin, 'access-control-request-method': method, 'access-control-request-headers': 'content-type,x-agency-id' } });
      if (r.statusCode !== 204 || r.headers['access-control-allow-origin'] !== origin || !String(r.headers['access-control-allow-methods']).includes(method) || r.body) wrong.push(`${method} ${path}: ${r.statusCode}`);
    }
    expect(wrong).toEqual([]);
    const ask = (from: string) => fetch(`${base}/api/meta`, { method: 'OPTIONS', headers: { origin: from, 'access-control-request-method': 'GET', 'access-control-request-headers': 'x-agency-id' } });
    const ours = await ask(origin); expect(ours.status).toBe(204); expect(ours.headers.get('access-control-allow-credentials')).toBe('true'); expect((await ask('https://zztest.example')).headers.get('access-control-allow-origin')).toBeNull();
    const real = await fetch(`${base}/api/meta`, { headers: { origin } }); expect(real.status).toBe(401); expect(real.headers.get('access-control-allow-origin')).toBe(origin);
  }, 300_000);

  it('answers that question also while the app is closed for maintenance', async () => {
    const { queryAs } = await import('../../src/db/client.js'); const { forgetNotice } = await import('../../src/modules/platform-console/service.js'); const { now } = await import('../../src/lib/clock.js'); const at = now().getTime();
    const [w] = await queryAs<{ id: string }>('controls', `insert into pc_maintenance (title, starts_at, ends_at, closed, made_by_name, made_at) values ('ZZTEST', $1, $2, true, 'ZZTEST', $1) returning id`, [new Date(at - 60_000), new Date(at + 600_000)]); forgetNotice();
    try {
      const origin = process.env.WEB_ORIGINS!.split(',')[0]!; expect((await app.inject({ method: 'GET', url: '/api/meta' })).statusCode).toBe(503);
      expect((await app.inject({ method: 'OPTIONS', url: '/api/meta', headers: { origin, 'access-control-request-method': 'GET' } })).statusCode).toBe(204);
    } finally { await queryAs('controls', 'delete from pc_maintenance where id = $1', [w!.id]); forgetNotice(); }
  });

  it('allows every header the web app sends and shows every header it reads', async () => {
    const { readdirSync, readFileSync } = await import('node:fs'); const path = await import('node:path'); const web = path.resolve(import.meta.dirname, '../../../web/src');
    const text = readdirSync(web, { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f) && !f.includes('Reference.tsx')).map((f) => readFileSync(path.join(web, f), 'utf8')).join('\n');
    const read = new Set([...text.matchAll(/\bget\('(x-[a-z0-9-]+)'\)/g)].map((m) => m[1]!)); const sent = new Set([...text.matchAll(/'(x-[a-z0-9-]+)'/g)].map((m) => m[1]!).filter((h) => !read.has(h))); expect(sent.size).toBeGreaterThan(10); expect(read.size).toBeGreaterThan(3);
    const origin = process.env.WEB_ORIGINS!.split(',')[0]!; const list = (v: unknown) => String(v).toLowerCase().split(/,\s*/);
    const may = list((await app.inject({ method: 'OPTIONS', url: '/api/meta', headers: { origin, 'access-control-request-method': 'GET' } })).headers['access-control-allow-headers']); const shown = list((await app.inject({ method: 'GET', url: '/api/meta', headers: { origin } })).headers['access-control-expose-headers']);
    expect([...sent].filter((h) => !may.includes(h)), 'sent, and not in allowedHeaders of app.ts').toEqual([]); expect([...read].filter((h) => !shown.includes(h)), 'read, and not in exposedHeaders of app.ts').toEqual([]);
  });
});
