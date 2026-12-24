// Errors reported by the browser: saved without sign-in, without the address's query string, limited per address.
//   TEST_DATABASE_URL=postgres://localhost:5432/supportsync_test_main npx vitest run test/platform/client-errors
import Fastify, { type FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('browser error reports', () => {
  let db: typeof import('../../src/db/client.js');
  let app: FastifyInstance;

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: '1' });
    await import('../../src/objects/index.js');
    db = await import('../../src/db/client.js');
    const { runMigrations } = await import('../../src/db/migrate.js');
    const { syncObjectTables } = await import('../../src/platform/ddl.js');
    const { clientErrorRoutes } = await import('../../src/routes/client-errors.js');
    await runMigrations(); await syncObjectTables();
    await db.query(`delete from client_error`);
    app = Fastify();
    app.setErrorHandler((error, _request, reply) => reply.code((error as { statusCode?: number }).statusCode ?? 500).send({ message: (error as Error).message }));
    await app.register(clientErrorRoutes);
  });
  afterAll(async () => { await app?.close(); await db?.pool.end(); });

  it('saves a report without a sign-in and drops the query string', async () => {
    const response = await app.inject({ method: 'POST', url: '/api/client-errors', headers: { 'user-agent': 'TestBrowser/1' }, payload: { kind: 'render', message: 'TypeError: x is undefined', stack: 'at Page', path: '/members/abc?q=ZZTEST+Name#top', release: 'abc123' } });
    expect(response.statusCode).toBe(204);
    const rows = await db.query<{ kind: string; path: string; release: string; user_agent: string; agency_id: string | null }>(`select kind, path, release, user_agent, agency_id from client_error`);
    expect(rows).toEqual([{ kind: 'render', path: '/members/abc', release: 'abc123', user_agent: 'TestBrowser/1', agency_id: null }]);
    const open = await app.inject({ method: 'POST', url: '/api/client-errors', payload: { kind: 'render', message: 'x', path: '/referral/taHYMFGM_oSNjD6PRF7qDpp2wER9q38F' } }); expect(open.statusCode).toBe(204);
    expect((await db.query<{ path: string }>(`delete from client_error where message = 'x' returning path`))[0]!.path).toBe('/referral/:link'); // The address of a public link opens something.
  });

  it('refuses a report that is too long or of an unknown kind', async () => {
    expect((await app.inject({ method: 'POST', url: '/api/client-errors', payload: { kind: 'other', message: 'x' } })).statusCode).toBeGreaterThanOrEqual(400);
    expect((await app.inject({ method: 'POST', url: '/api/client-errors', payload: { kind: 'script', message: 'x'.repeat(501) } })).statusCode).toBeGreaterThanOrEqual(400);
    expect((await db.query(`select 1 from client_error`)).length).toBe(1);
  });

  it('limits reports from one address and needs a sign-in to read them', async () => {
    const codes: number[] = [];
    for (let i = 0; i < 22; i++) codes.push((await app.inject({ method: 'POST', url: '/api/client-errors', payload: { kind: 'script', message: `Error ${i}` } })).statusCode);
    expect(codes.filter((c) => c === 204).length).toBeLessThanOrEqual(20);
    expect(codes.at(-1)).toBe(429);
    expect((await app.inject({ method: 'GET', url: '/api/client-errors' })).statusCode).toBe(401);
  });

  it('removes reports older than 30 days when a new one arrives', async () => {
    await db.query(`insert into client_error (at, kind, message) values (now() - interval '40 days', 'script', 'old')`);
    const { saveClientError } = await import('../../src/routes/client-errors.js');
    await saveClientError({ kind: 'script', message: 'new' }, { agencyId: null, userId: null }, null);
    expect((await db.query(`select 1 from client_error where message = 'old'`)).length).toBe(0);
  });
});
