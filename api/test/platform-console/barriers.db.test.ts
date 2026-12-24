// Reports from the accessibility page: number, owner, day to answer by, the answer behind the person's own link, and nothing private kept. Fictional text only.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { Operator } from '../../src/modules/platform-console/access.js';

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('accessibility reports', () => {
  let app: FastifyInstance; let db: typeof import('../../src/db/client.js'); let mod: typeof import('../../src/modules/platform-console/barriers.js'); let scope: typeof import('../../src/db/scope.js'); let op: Operator; const user = `zz-barrier-${Date.now()}`; const made: string[] = [];
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); await (await import('../../src/db/migrate.js')).runMigrations(); app = await (await import('../../src/app.js')).buildApp({ logger: false }); await (await import('../../src/platform/ddl.js')).syncObjectTables(); await app.ready();
    scope = await import('../../src/db/scope.js'); mod = await import('../../src/modules/platform-console/barriers.js');
    await db.queryAs('test', `insert into \"user\" (id, name, email, email_verified, created_at, updated_at) values ($1,'ZZTEST Operator',$2,true,now(),now())`, [user, `${user}@example.test`]); await db.query(`insert into platform_admin (user_id, role) values ($1,'admin')`, [user]);
    op = { user: { id: user, name: 'ZZTEST Operator', email: '' }, role: 'admin', title: null, keys: new Set(['operations.manage']), scopeAgencyId: null, ip: '127.0.0.1', userAgent: 'test' } as unknown as Operator;
  }, 180_000);
  afterAll(async () => { await db.query(`delete from pc_barrier where number = any($1)`, [made]); await db.query(`delete from platform_admin where user_id = $1`, [user]); await db.query(`delete from "user" where id = $1`, [user]); await app?.close(); await db?.pool.end().catch(() => undefined); });
  const send = (payload: object) => app.inject({ method: 'POST', url: '/api/public/accessibility', payload });

  it('gives a number and a private link, keeps no private address and shows the answer only behind the link', async () => {
    const r = await send({ doing: 'ZZTEST sign a form', problem: 'The button has no name', page: '/sign/abcdefghijklmnopqrstuvwxyz123?x=ZZTEST', uses: ['screen_reader'], stops: true, from: 'member' }); expect(r.statusCode).toBe(200); const { number, key } = r.json() as { number: string; key: string }; made.push(number); expect(number).toMatch(/^AB-\d{4}$/);
    const [row] = await db.query<{ id: string; page: string; key_hash: string; owner_id: string; due_on: string }>(`select id, page, key_hash, owner_id, due_on::text from pc_barrier where number = $1`, [number]); expect(row!.page).toBe('/sign/…'); expect(row!.key_hash).not.toContain(key); expect(row!.owner_id).toBeTruthy(); expect(row!.due_on).toBeTruthy();
    const change = { state: 'working' as const, owner_id: user, due_on: row!.due_on }; const work = (i: object) => scope.across('console', () => mod.workBarrier(op, row!.id, { ...change, ...i } as never));
    await expect(work({ state: 'fixed' })).rejects.toThrow('Answer is required'); await expect(work({ due_on: '2030-01-01' })).rejects.toThrow('Note is required');
    await work({ state: 'fixed', answer: 'ZZTEST the button says Sign now', note: 'Inside only' }); const read = await app.inject({ url: `/api/public/accessibility/${key}` }); expect(read.json()).toMatchObject({ number, state: 'fixed', answer: 'ZZTEST the button says Sign now' }); expect(read.body).not.toContain('Inside only'); expect((await app.inject({ url: '/api/public/accessibility/wrong' })).statusCode).toBe(404);
  });
  it('refuses a phone number, an email address and an ID number, in the language of the page', async () => {
    for (const problem of ['Call me at (555) 010-0100', 'zz@example.test', 'ID 91234567A']) expect((await send({ doing: 'ZZTEST', problem })).statusCode).toBe(400);
    expect((await send({ doing: 'ZZTEST', problem: 'zz@example.test', lang: 'es' })).json().message).toContain('Quite');
  });
  it('raises an alert for a late report and lets nobody else read the list', async () => {
    const number = await scope.across('console', () => mod.sendReport({ doing: 'ZZTEST late', problem: 'ZZTEST', uses: [], stops: false, lang: 'en' }, { from: 'public', agencyId: null, userId: null })); made.push(number.number); await db.query(`update pc_barrier set due_on = '2020-01-01' where number = $1`, [number.number]);
    expect((await scope.across('jobs', () => mod.barrierFindings())).map((f) => f.key)).toEqual(['barriers_late', 'barriers_new']); expect((await app.inject({ url: '/api/console/accessibility' })).statusCode).toBeGreaterThanOrEqual(401); expect((await app.inject({ url: '/api/accessibility' })).statusCode).toBe(401);
  });
});
