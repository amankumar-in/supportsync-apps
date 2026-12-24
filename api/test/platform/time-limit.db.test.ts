// No question to the database runs without an end. On 2026-12-24 the list of documents asked one question that the database needed minutes and more than a
// gigabyte to prepare; nothing stopped it, more copies followed, and the server ran out of memory. Each question now carries its time limit and runs
// without the database's own compiler (JIT), which is what took the minutes. Every person is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('a question to the database has a time limit', () => {
  let db: typeof import('../../src/db/client.js'); let scope: typeof import('../../src/db/scope.js'); let id = '';
  const settings = () => db.query<{ jit: string; ms: string }>(`select current_setting('jit') as jit, (select setting from pg_settings where name = 'statement_timeout') as ms`).then((r) => r[0]!);
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); scope = await import('../../src/db/scope.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    id = (await (await import('../../src/lib/agencies.js')).createAgency({ name: 'ZZTEST Time limit', slug: `zztest-limit-${Date.now()}`, timezone: 'America/Los_Angeles' })).id;
  }, 120_000);
  afterAll(async () => { await db?.pool.end().catch(() => undefined); });

  it('gives what a person waits for the short limit, a job the long one, and a script none', async () => {
    const request = await scope.runScope({ ...scope.requestScope(null), agency: id }, settings); expect(request).toEqual({ jit: 'off', ms: '30000' });
    // What a request starts keeps the short limit, also where it opened tags for a piece of work.
    expect(await scope.runScope({ ...scope.requestScope(null), agency: id }, () => scope.openTags('follow-up', settings))).toEqual({ jit: 'off', ms: '30000' });
    expect(await scope.runScope({ agency: id, way: null }, settings)).toEqual({ jit: 'off', ms: '900000' });
    expect(await scope.across('jobs', settings)).toEqual({ jit: 'off', ms: '900000' });
    expect(await scope.across('script', settings)).toEqual({ jit: 'off', ms: '0' });
    expect(await db.timeLimit(7, () => scope.inAgency(id, settings))).toEqual({ jit: 'off', ms: '7000' });
  });
  it('stops a question at its limit and goes on with the next one', async () => scope.inAgency(id, async () => {
    const at = Date.now(); const failed = await db.timeLimit(1, () => db.query(`select pg_sleep(20)`)).then(() => null, (error: unknown) => error);
    expect(db.tookTooLong(failed)).toBe(true); expect(Date.now() - at).toBeLessThan(8_000);
    expect(await db.query<{ one: number }>(`select 1 as one`)).toEqual([{ one: 1 }]);
  }), 30_000);
  it('lets a transaction go on after one of its questions was stopped and answered for', async () => scope.inAgency(id, async () => {
    const rows = await db.transaction(async (q) => { await db.timeLimit(1, () => q(`select pg_sleep(20)`)).catch((error: unknown) => { if (!db.tookTooLong(error)) throw error; }); return q<{ one: number }>(`select 1 as one`); });
    expect(rows).toEqual([{ one: 1 }]);
  }), 30_000);
  it('answers a stopped question with words a person can act on, and asks the page not to try again by itself', async () => {
    const app = await (await import('../../src/app.js')).buildApp({ logger: false });
    app.get('/api/public/zztest-slow', async () => scope.inAgency(id, () => db.timeLimit(1, () => db.query(`select pg_sleep(20)`))));
    const r = await app.inject({ method: 'GET', url: '/api/public/zztest-slow' }); await app.close();
    expect(r.statusCode).toBe(503); expect(JSON.parse(r.payload)).toMatchObject({ code: 'took_too_long' }); expect(r.headers['retry-after']).toBe('30');
  }, 60_000);
});
