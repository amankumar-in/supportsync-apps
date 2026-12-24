// A save needs one connection and never a second one. On 2026-12-24 ten saves at once each held a connection and asked for another, and the server stood still.
// Here the whole product has one connection, so anything that asks for a second one inside a transaction waits forever and fails its test.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('one connection is enough', () => {
  let db: typeof import('../../src/db/client.js'); let scope: typeof import('../../src/db/scope.js'); let engine: typeof import('../../src/platform/engine.js'); let app: any; let sys: any; let id = '';
  const people = () => db.query<{ last_name: string }>(`select last_name from o_member where agency_id = $1 and first_name = 'ZZTEST' order by 1`, [id]).then((r) => r.map((x) => x.last_name));
  const add = (last_name: string) => engine.createRecord(sys, 'member', { first_name: 'ZZTEST', last_name, date_of_birth: '1980-01-01', status: 'active' }, { system: true });
  const inside = <T>(run: () => Promise<T>) => scope.inAgency(id, run);
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, DATABASE_POOL: '1', BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); scope = await import('../../src/db/scope.js'); engine = await import('../../src/platform/engine.js');
    app = await (await import('../../src/app.js')).buildApp({ logger: false }); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    const agency = await (await import('../../src/lib/agencies.js')).createAgency({ name: 'ZZTEST One connection', slug: `zztest-one-${Date.now()}`, timezone: 'America/Los_Angeles' }); id = agency.id; sys = await (await import('../../src/modules/workflow/store.js')).systemCtx(id);
  }, 120_000);
  afterAll(async () => { await app?.close(); await db?.pool.end().catch(() => undefined); });

  it('does forty saves at once, with all that follows from them', async () => {
    expect(db.pool.options.max).toBe(1);
    await inside(async () => { const made = await Promise.all(Array.from({ length: 40 }, async (_, i) => { const m = await add(`Many ${i}`); return engine.createRecord(sys, 'task', { subject: `ZZTEST ${i}`, member_id: m.id }, { system: true }); })); expect(new Set(made.map((m) => m.number)).size).toBe(40); });
    await db.query(`delete from o_task where agency_id = $1`, [id]); await db.query(`delete from o_member where agency_id = $1`, [id]);
  }, 60_000);
  it('keeps everything that was asked inside a transaction, or nothing, whichever way it was asked', async () => inside(async () => {
    await expect(db.transaction(async (q) => { await q(`insert into counter (agency_id, key, value) values ($1, 'zz', 1)`, [id]); await add('Taken back'); expect(await people()).toEqual(['Taken back']); throw new Error('stop'); })).rejects.toThrow('stop');
    expect(await people()).toEqual([]); expect(await db.query(`select 1 from counter where agency_id = $1 and key = 'zz'`, [id])).toEqual([]);
    await db.transaction(async () => { await add('Kept'); }); expect(await people()).toEqual(['Kept']);
  }));
  it('goes on after a question that failed and was answered for', async () => inside(async () => {
    await db.transaction(async (q) => { await add('Before'); await db.query(`select 1 / 0`).catch(() => undefined); await expect(q(`select * from no_such_table`)).rejects.toThrow('no_such_table'); await expect(engine.createRecord(sys, 'member', { first_name: 'ZZTEST' }, { system: true })).rejects.toThrow('required'); await add('Before and after'); });
    expect(await people()).toEqual(['Before', 'Before and after', 'Kept']);
  }));
  it('takes back one step of a transaction and keeps the others, also when they run together', async () => inside(async () => {
    await db.transaction(async () => {
      const said = await Promise.allSettled(Array.from({ length: 6 }, (_, i) => db.atOnce(async () => { await add(`Step ${i}`); await db.atOnce(() => add(`Within ${i}`)); if (i % 2) throw new Error('not this one'); })));
      expect(said.map((s) => s.status === 'fulfilled')).toEqual([true, false, true, false, true, false]);
    });
    expect((await people()).filter((n) => /Step|Within/.test(n))).toEqual(['Step 0', 'Step 2', 'Step 4', 'Within 0', 'Within 2', 'Within 4']);
    // What was saved beside a step that is taken back cannot be told apart from it, so then nothing is kept.
    await expect(db.transaction(async () => { let go = () => {}; const started = new Promise<void>((r) => { go = r; }); const step = db.atOnce(async () => { await db.query(`select 1`); go(); await new Promise((r) => { setTimeout(r, 40); }); throw new Error('no'); }).catch(() => undefined); await started; await db.query(`insert into counter (agency_id, key, value) values ($1, 'beside', 1)`, [id]); await step; })).rejects.toThrow('beside it');
    expect(await db.query(`select 1 from counter where agency_id = $1 and key = 'beside'`, [id])).toEqual([]);
  }));
  it('does what follows a transaction after it, with the agency of the work and no longer inside', async () => inside(async () => {
    const said: string[] = []; const free = () => db.query<{ n: number }>(`select count(*)::int as n from o_member where agency_id = $1 and last_name = 'Told'`, [id]).then(([r]) => r!.n);
    await db.transaction(async () => { await add('Told'); await db.whenKept(async () => { said.push(`kept ${await free()}`); }); await db.afterwards(async () => { said.push(`over ${await free()}`); }); said.push('inside'); });
    await db.transaction(async () => { await add('Untold'); await db.whenKept(() => { said.push('never'); }); await db.afterwards(async () => { said.push(`undone ${(await people()).includes('Untold')}`); }); throw new Error('no'); }).catch(() => undefined);
    expect(said).toEqual(['inside', 'kept 1', 'over 1', 'undone false']);
    // A write beside the transaction does not wait for the connection it holds.
    await db.transaction(async () => { await db.outside(() => db.query(`insert into counter (agency_id, key, value) values ($1, 'outside', 1)`, [id])); throw new Error('no'); }).catch(() => undefined);
    expect(await db.query(`select 1 as ok from counter where agency_id = $1 and key = 'outside'`, [id])).toEqual([{ ok: 1 }]);
  }));
  it('lets work that was started and not waited for go on by itself once the changes are there, and stops it when they were taken back', async () => inside(async () => {
    let later: Promise<unknown> = Promise.resolve(); const start = () => { later = new Promise((r) => { setTimeout(r, 30); }).then(() => people()).catch((e: Error) => e.message); };
    await db.transaction(async () => { await add('Slow'); start(); }); expect(await later).toContain('Slow');
    await db.transaction(async () => { start(); throw new Error('no'); }).catch(() => undefined); expect(await later).toContain('taken back');
  }));
  it('does a job without holding a connection, once at a time', async () => {
    const { onOneServer } = await import('../../src/db/locks.js'); let done = 0; const job = () => onOneServer('viewers', async () => { await scope.across('jobs', () => db.query(`select pg_sleep(0.05)`)); done += 1; });
    expect((await Promise.all([job(), job(), onOneServer('billing', async () => { await scope.across('jobs', () => db.query(`select 1`)); })])).filter(Boolean)).toHaveLength(2); expect(done).toBe(1); expect(await job()).toBe(true);
  });
});
