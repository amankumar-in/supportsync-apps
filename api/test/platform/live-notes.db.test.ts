// Who has a record open, replies and mentions, bulk changes and planned maintenance: each person learns only what they may open. Every person is fictional.
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('what others do is told only to those who may see it', () => {
  let app: FastifyInstance; let db: typeof import('../../src/db/client.js'); let agency: string; let member: string; const cookie: Record<string, string> = {}; const ids: Record<string, string> = {};
  const call = async (who: string, method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, payload?: object) => {
    const r = await app.inject({ method, url: path, headers: { cookie: cookie[who]!, 'x-agency-id': agency, ...(payload ? { 'content-type': 'application/json' } : {}) }, ...(payload ? { payload: JSON.stringify(payload) } : {}) });
    return { status: r.statusCode, body: r.body ? r.json() : null };
  };
  const act = (who: string, name: string, input: object) => call(who, 'POST', `/api/actions/${name}`, input);
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    app = await (await import('../../src/app.js')).buildApp(); db = await import('../../src/db/client.js'); await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-live-${Date.now()}`; const made = await createAgency({ name: 'ZZTEST Live', slug }); agency = made.id;
    for (const [who, name, role] of [['ada', 'Ada Admin', 'agency_admin'], ['ana', 'Ana Admin', 'agency_admin'], ['cam', 'Cam Care', 'care_manager']] as const) {
      const email = `${who}@${slug}.test`; await addUserToAgency({ agencyId: agency, roleId: made.roles[role]!, name, email, password: 'violet-Harbor-lamp-1!' });
      const r = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', headers: { 'content-type': 'application/json' }, payload: JSON.stringify({ email, password: 'violet-Harbor-lamp-1!' }) });
      cookie[who] = ([r.headers['set-cookie']].flat() as string[]).map((c) => c.split(';')[0]).join('; '); ids[who] = r.json().user.id;
    }
    const m = await call('ada', 'POST', '/api/o/member', { first_name: 'ZZTEST', last_name: 'Rivera', date_of_birth: '1980-02-02' }); expect(m.status).toBe(201); member = m.body.id;
  });
  afterAll(async () => { const s = await import('../../src/modules/platform-console/service.js'); await db?.query(`delete from pc_maintenance where title like 'ZZTEST%'`); s.forgetNotice(); await app?.close(); await db?.pool.end(); });

  it('names who has the record open to people who may open it, and to nobody else', async () => {
    const at = `/api/live?record=member:${member}`; await call('ada', 'GET', `${at}&editing=1`);
    expect((await call('ana', 'GET', at)).body.viewers).toEqual([{ id: ids.ada, name: 'Ada Admin', editing: true }]);
    // The member is not in this care manager's caseload: nothing is said, and they are not listed as a viewer.
    expect((await call('cam', 'GET', at)).body).toMatchObject({ record: null, viewers: [] }); expect((await call('ada', 'GET', at)).body.viewers.map((v: { name: string }) => v.name)).toEqual(['Ana Admin']);
  });
  it('keeps replies under their note, with the earlier wording, and tells a mentioned person only when they may open the record', async () => {
    const path = `/api/o/member/${member}/activity`; const note = await call('ada', 'POST', path, { type: 'note', body: 'ZZTEST first words' }); expect(note.status).toBe(201);
    expect((await call('ana', 'POST', path, { type: 'note', body: 'ZZTEST reply', parent_id: note.body.id })).status).toBe(201);
    const told = async (who: string) => (await db.query<{ n: number }>(`select count(*)::int as n from notification where user_id = $1`, [ids[who]]))[0]!.n; await expect.poll(() => told('ada')).toBeGreaterThan(0);
    expect((await call('cam', 'POST', path, { type: 'note', body: 'x', parent_id: note.body.id })).status).toBeGreaterThanOrEqual(403); expect((await act('cam', 'react_to_note', { entry_id: note.body.id, emoji: '👍' })).status).toBeGreaterThanOrEqual(403);
    expect((await call('ada', 'PATCH', `/api/activity/${note.body.id}`, { body: 'ZZTEST second words' })).status).toBe(200);
    expect(JSON.stringify((await act('ana', 'list_wording_versions', { entry_id: note.body.id })).body)).toContain('ZZTEST first words'); expect((await act('cam', 'list_wording_versions', { entry_id: note.body.id })).status).toBeGreaterThanOrEqual(403); expect(await told('cam')).toBe(0);
  });
  it('changes many records with the rights of the person, and shows a bulk change to its owner only', async () => {
    const orgs: string[] = []; for (let n = 0; n < 5; n++) orgs.push((await call('ada', 'POST', '/api/o/organization', { name: `ZZTEST Bulk ${n}` })).body.id);
    const job = await act('ada', 'start_bulk_change', { object: 'organization', ids: orgs, action: 'update', patch: { phone: '8055550144' } }); expect(job.status).toBe(200);
    const state = async () => (await db.query<{ state: string }>(`select state from bulk_change where id = $1`, [job.body.id]))[0]?.state; await expect.poll(state, { timeout: 15_000 }).toBe('done');
    expect((await db.query<{ n: number }>(`select count(*)::int as n from o_organization where id = any($1::uuid[]) and phone = '+18055550144'`, [orgs]))[0]!.n).toBe(5);
    expect((await act('ana', 'show_bulk_change', { id: job.body.id })).status).toBeGreaterThanOrEqual(403); expect((await act('cam', 'start_bulk_change', { object: 'organization', ids: orgs, action: 'delete' })).status).toBe(403);
  });
  it('closes the app only while a window that closes it is running, and says until when', async () => {
    const s = await import('../../src/modules/platform-console/service.js'); const at = Date.now(); const add = (from: number, closed: boolean, title: string) => db.query(`insert into pc_maintenance (title, starts_at, ends_at, closed, made_by_name, made_at) values ($1,$2,$3,$4,'ZZTEST',now())`, [title, new Date(at + from), new Date(at + from + 3_600_000), closed]);
    await add(3_600_000, true, 'ZZTEST later'); s.forgetNotice(); expect((await call('ada', 'GET', '/api/live')).body.service.maintenance).toMatchObject([{ title: 'ZZTEST later', now: false }]);
    await add(-60_000, true, 'ZZTEST now'); s.forgetNotice(); expect(await call('ada', 'GET', '/api/live')).toMatchObject({ status: 503, body: { code: 'maintenance', until: expect.any(String) } }); expect((await call('ada', 'GET', '/api/status/notice')).status).toBe(200);
  });
  it('measures from the upper end of each step, so the figure is never too good', async () => {
    const { percentile } = await import('../../src/modules/platform-console/service.js'); expect(percentile([{ upto: 100, n: 94 }, { upto: 500, n: 5 }, { upto: 2000, n: 1 }], 0.95)).toBe(500); expect(percentile([], 0.95)).toBeNull();
  });
});
