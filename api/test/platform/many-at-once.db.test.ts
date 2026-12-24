// Many saves at the same moment. Each once held a database connection and asked more questions on others; when all connections were held that way, the server answered nobody any more. Now everything a save asks runs on its own connection (one-connection.db.test.ts), and a few connections stay free for single questions.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupAgency, url } from '../setup/people.js';

describe.skipIf(!url)('many saves at once', () => {
  let s: Awaited<ReturnType<typeof setupAgency>>; let scope: typeof import('../../src/db/scope.js');
  beforeAll(async () => { s = await setupAgency('Many at once'); scope = await import('../../src/db/scope.js'); }, 120_000);
  afterAll(async () => { await s?.db.pool.end(); });
  const soon = <T>(work: Promise<T>) => Promise.race([work, new Promise<never>((_, no) => { setTimeout(() => no(new Error('It hangs')), 15_000).unref(); })]);

  it('all get done, also when each asks a question or saves something of its own on the way', async () => {
    const n = s.db.pool.options.max! * 2;
    const done = await soon(Promise.all(Array.from({ length: n }, (_, i) => scope.inAgency(s.agency.id, () => s.db.transaction(async (q) => {
      await q(`select pg_sleep(0.05)`); const [a] = await s.db.query<{ id: string }>(`select id from agency where id = $1`, [s.agency.id]);
      await s.db.transaction(async (own) => { await own(`select pg_sleep(0.02)`); await s.db.query(`select 1`); await s.db.transaction(async () => s.db.query(`select 1`)); }); return a!.id === s.agency.id ? i : -1;
    })))));
    expect(done).toEqual(Array.from({ length: n }, (_, i) => i));
  }, 30_000);

  it('keeps answering single questions meanwhile', async () => {
    const work = Promise.all(Array.from({ length: 40 }, () => scope.inAgency(s.agency.id, () => s.db.transaction(async (q) => { await q(`select pg_sleep(0.3)`); await s.db.query(`select 1`); }))));
    const from = Date.now(); await soon(scope.across('start-up', () => s.db.query(`select 1`))); expect(Date.now() - from).toBeLessThan(1_000); await soon(work);
  }, 30_000);

  it('saves 40 records at the same moment', async () => {
    const admin = await s.person('Ada Zztest', 'agency_admin');
    const made = await soon(Promise.all(Array.from({ length: 40 }, (_, i) => scope.inAgency(s.agency.id, () => s.engine.createRecord(admin, 'task', { subject: `ZZTEST ${i}`, assignee_id: admin.user.id } as never)))));
    expect(new Set(made.map((m) => m.id)).size).toBe(40);
  }, 30_000);

  it('says to try again when no connection comes free, saves nothing halfway, and recovers', async () => {
    const admin = await s.person('Bea Zztest', 'agency_admin'); const options = s.db.pool.options as { connectionTimeoutMillis?: number; max?: number }; const before = options.connectionTimeoutMillis; options.connectionTimeoutMillis = 300;
    const held = await Promise.all(Array.from({ length: options.max! }, () => s.db.pool.connect()));
    const save = () => scope.inAgency(s.agency.id, () => s.engine.createRecord(admin, 'task', { subject: 'ZZTEST busy', assignee_id: admin.user.id } as never));
    try {
      await expect(save()).rejects.toMatchObject({ statusCode: 503, code: 'busy' });
      // One connection is free, and one is enough.
      held.pop()!.release(); expect((await save()).id).toBeTruthy();
    } finally { for (const c of held) c.release(); options.connectionTimeoutMillis = before; }
    const rows = await scope.inAgency(s.agency.id, () => s.db.query<{ n: number }>(`select count(*)::int as n from o_task where agency_id = $1 and subject = 'ZZTEST busy'`, [s.agency.id])); expect(rows[0]!.n).toBe(1);
    expect((await save()).id).toBeTruthy();
  }, 30_000);

  it('gives a turn back after an error', async () => {
    for (let i = 0; i < 30; i += 1) await expect(scope.inAgency(s.agency.id, () => s.db.transaction(async () => { throw new Error('ZZTEST'); }))).rejects.toThrow('ZZTEST');
    expect(await scope.inAgency(s.agency.id, () => s.db.transaction(async (q) => (await q<{ n: number }>(`select 1 as n`))[0]!.n))).toBe(1);
  });
});
