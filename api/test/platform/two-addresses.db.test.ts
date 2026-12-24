// The pages and the server stand on two addresses (app.… and api.…). Before a request with a header of our own the browser asks the server with OPTIONS, without the sign-in cookie.
// A refusal of that question stops every request of a signed-in person, and tests on one address never see it.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL; const PAGES = 'https://app.example.test';
const files = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(d, e.name)) : /\.tsx?$/.test(e.name) ? [join(d, e.name)] : []));

describe.skipIf(!url)('pages and server on two addresses', () => {
  let app: FastifyInstance;
  const ask = (path: string, method: string, origin = PAGES, headers = 'content-type,x-agency-id') => app.inject({ method: 'OPTIONS', url: path, headers: { origin, 'access-control-request-method': method, 'access-control-request-headers': headers } });
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'https://api.example.test', WEB_ORIGINS: PAGES, NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    app = await (await import('../../src/app.js')).buildApp({ logger: false }); await app.ready();
  }, 120_000);
  afterAll(async () => { await app?.close(); await (await import('../../src/db/client.js')).pool.end(); });

  it('answers the browser before any sign-in, at every kind of address', async () => {
    for (const [method, path] of [['GET', '/api/meta'], ['POST', '/api/o/member/query'], ['PATCH', '/api/o/task/zz'], ['POST', '/api/actions/list_seats'], ['GET', '/api/portal/me'], ['POST', '/api/portal/messages'], ['GET', '/api/console/me'], ['POST', '/api/assistant/say'], ['GET', '/api/public/sign/zz'], ['POST', '/api/auth/sign-in/email']] as const) {
      const r = await ask(path, method); expect([r.statusCode, r.headers['access-control-allow-origin'], r.headers['access-control-allow-credentials']], path).toEqual([204, PAGES, 'true']); expect(r.body, path).toBe('');
    }
  });
  it('allows no other website, and still refuses a stranger who asks for data', async () => {
    expect((await ask('/api/meta', 'GET', 'https://other.example.test')).headers['access-control-allow-origin']).toBeUndefined();
    expect((await app.inject({ method: 'GET', url: '/api/meta', headers: { origin: PAGES } })).statusCode).toBe(401);
  });
  it('answers that question also while the app is closed for maintenance', async () => {
    const { queryAs } = await import('../../src/db/client.js'); const { forgetNotice } = await import('../../src/modules/platform-console/service.js'); const { now } = await import('../../src/lib/clock.js'); const at = now().getTime();
    const [w] = await queryAs<{ id: string }>('controls', `insert into pc_maintenance (title, starts_at, ends_at, closed, made_by_name, made_at) values ('ZZTEST', $1, $2, true, 'ZZTEST', $1) returning id`, [new Date(at - 60_000), new Date(at + 600_000)]); forgetNotice();
    try {
      const origin = PAGES; expect((await app.inject({ method: 'GET', url: '/api/meta' })).statusCode).toBe(503);
      expect((await app.inject({ method: 'OPTIONS', url: '/api/meta', headers: { origin, 'access-control-request-method': 'GET' } })).statusCode).toBe(204);
    } finally { await queryAs('controls', 'delete from pc_maintenance where id = $1', [w!.id]); forgetNotice(); }
  });

  it('allows every header the web app sends and shows every header it reads', async () => {
    // The words x-custom and the like in the page about the agency's API are parts of its description, not headers.
    const text = files('../web/src').filter((f) => !f.endsWith('Reference.tsx')).map((f) => readFileSync(f, 'utf8')).join('\n');
    const read = new Set([...text.matchAll(/\bget\('(x-[a-z0-9-]+)'\)/g)].map((m) => m[1]!)); const sent = new Set([...text.matchAll(/'(x-[a-z0-9-]+)'/g)].map((m) => m[1]!).filter((h) => !read.has(h))); expect(sent.size).toBeGreaterThan(10); expect(read.size).toBeGreaterThan(3);
    const origin = PAGES; const list = (v: unknown) => String(v).toLowerCase().split(/,\s*/);
    const may = list((await app.inject({ method: 'OPTIONS', url: '/api/meta', headers: { origin, 'access-control-request-method': 'GET' } })).headers['access-control-allow-headers']); const shown = list((await app.inject({ method: 'GET', url: '/api/meta', headers: { origin } })).headers['access-control-expose-headers']);
    expect([...sent].filter((h) => !may.includes(h)), 'sent, and not in allowedHeaders of app.ts').toEqual([]); expect([...read].filter((h) => !shown.includes(h)), 'read, and not in exposedHeaders of app.ts').toEqual([]);
  });
});
