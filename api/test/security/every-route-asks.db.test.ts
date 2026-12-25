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

  it('still serves what has a key of its own: the pictures of a waiting room, the chat files of a visit, the speech service, and an error before sign-in', async () => {
    const { query } = await import('../../src/db/client.js'); const { across } = await import('../../src/db/scope.js'); const { env } = await import('../../src/env.js');
    const [a] = await across('test', () => query<{ id: string }>(`insert into agency (name, slug) values ('ZZTEST Own keys', 'zztest-own-keys-' || substr(md5(random()::text), 1, 8)) returning id`));
    const image = await (await import('../../src/platform/kept-files.js')).keepFile(a!.id, Buffer.from('89504e47', 'hex')); const [picture] = await across('test', () => query<{ id: string }>(`insert into visit_media (agency_id, name, mime, bytes, size, made_by, made_at) values ($1, 'garden.png', 'image/png', $2, 4, 'ZZTEST', '2027-05-12T16:00:00Z') returning id`, [a!.id, image]));
    const seen = await app.inject({ method: 'GET', url: `/api/visits/media/${picture!.id}` }); expect(seen.statusCode).toBe(200); expect(seen.headers['content-type']).toBe('image/png');
    // A seat of a visit that is not open is told so by the visit, not by the sign-in.
    const ticket = `zztest-ticket-${crypto.randomUUID()}`; const [v] = await across('test', () => query<{ id: string }>(`insert into video_visit (agency_id, event_id, room) values ($1, $2, 'zztestroom' || substr(md5(random()::text), 1, 8)) returning id`, [a!.id, ID]));
    await across('test', () => query(`insert into visit_seat (visit_id, agency_id, ticket, role, name) values ($1, $2, $3, 'guest', 'ZZTEST Guest')`, [v!.id, a!.id, ticket]));
    const send = () => app.inject({ method: 'POST', url: '/api/visits/seat/files?name=a.txt', headers: { 'x-visit-ticket': ticket, 'content-type': 'application/octet-stream' }, payload: Buffer.from('ZZTEST') });
    expect((await send()).json()).toMatchObject({ code: 'not_in_visit' }); await across('test', () => query(`update visit_seat set state = 'admitted' where visit_id = $1`, [v!.id])); const sent = await send(); expect(sent.statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: `/api/visits/seat/files/${sent.json().id ?? sent.json().file.id}`, headers: { 'x-visit-ticket': ticket } })).payload).toBe('ZZTEST');
    env.SPEECH_TOKEN = 'zztest-speech-token-0123'; const worker = (token: string) => app.inject({ method: 'POST', url: '/api/speech/worker/result/none', headers: { authorization: `Bearer ${token}` }, payload: {} });
    expect((await worker('zztest-speech-token-0123')).statusCode).toBe(200); expect((await worker('zztest-speech-token-0124')).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url: '/api/client-errors', payload: { kind: 'script', message: 'ZZTEST', path: '/sign-in' } })).statusCode).toBe(204);
    expect((await app.inject({ method: 'GET', url: '/api/client-errors' })).statusCode).toBe(401);
  }, 60_000);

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
});
