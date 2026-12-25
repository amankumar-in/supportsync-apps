// "My team's records" never names a member this person may not open: a task or note of a teammate, or of nobody, about somebody else's member is not listed,
// found, counted or exported. What is the person's own, or waits in their queue, stays. Every person is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL; const PASS = 'violet-Harbor-lamp-42';
describe.skipIf(!url)('records of a team about members outside the caseload', () => {
  let app: Awaited<ReturnType<typeof import('../../src/app.js')['buildApp']>>; let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let agencyId: string; let cookie = '';
  const MARK = `Quillfeather${Date.now().toString(36)}`;
  const call = async (method: 'GET' | 'POST', path: string, payload?: object) => { const r = await app.inject({ method, url: path, headers: { cookie, 'x-agency-id': agencyId }, ...(payload ? { payload } : {}) }); return { s: r.statusCode, text: r.payload, b: (() => { try { return JSON.parse(r.payload); } catch { return null; } })() }; };
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); await (await import('../../src/db/migrate.js')).runMigrations(); const { syncObjectTables } = await import('../../src/platform/ddl.js'); await syncObjectTables(); app = await (await import('../../src/app.js')).buildApp({ logger: false }); await syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-team-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Team Agency', slug, timezone: 'America/Los_Angeles' }); agencyId = agency.id;
    const person = (key: string, name: string, role: string) => addUserToAgency({ agencyId, roleId: agency.roles[role]!, name: `ZZTEST ${name}`, email: `${key}@${slug}.test`, password: PASS });
    const nell = await person('nell', 'Nell Ford', 'care_manager'); const mate = await person('mate', 'Bo Tran', 'billing_specialist'); const other = await person('other', 'Avery Quill', 'agency_admin');
    const [team] = await db.query<{ id: string }>(`insert into team (agency_id, name) values ($1, 'ZZTEST Team') returning id`, [agencyId]);
    await db.query(`update membership set team_id = $2 where agency_id = $1 and user_id = any($3::text[])`, [agencyId, team!.id, [nell, mate]]);
    const signed = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', headers: { 'x-forwarded-for': '10.9.7.1', origin: 'http://localhost:5173' }, payload: { email: `nell@${slug}.test`, password: PASS } }); cookie = signed.cookies.map((c) => `${c.name}=${c.value}`).join('; ');
    const sys = await (await import('../../src/modules/workflow/store.js')).systemCtx(agencyId); const make = (object: string, data: Record<string, unknown>) => engine.createRecord(sys, object, data, { system: true, skipHooks: true });
    const theirs = (await make('member', { first_name: 'ZZTEST', last_name: MARK, date_of_birth: '1981-04-09', care_manager_id: other, owner_id: other, status: 'active' })).id;
    const ours = (await make('member', { first_name: 'ZZTEST', last_name: 'Ownwell', date_of_birth: '1970-02-03', care_manager_id: nell, status: 'active' })).id;
    const task = (subject: string, member_id: string, owner: string | null) => make('task', { subject, member_id, assignee_id: owner, owner_id: owner, status: 'open', type: 'follow_up' });
    await task(`${MARK} of a teammate`, theirs, mate); await task(`${MARK} of nobody`, theirs, null); await task('Kept: given to me', theirs, nell); await task('Kept: teammate, our member', ours, mate); await task('Kept: nobody, our member', ours, null);
    await make('note', { member_id: theirs, owner_id: mate, author_id: mate, type: 'care_coordination', status: 'draft', narrative: MARK, service_date: '2026-01-02' });
  }, 120_000);
  afterAll(async () => { await app?.close(); await db?.pool.end().catch(() => undefined); });

  it('lists, finds and counts only what names somebody the person may open', async () => {
    const list = await call('POST', '/api/o/task/query', { pageSize: 100 }); expect(list.s).toBe(200);
    expect(list.b.records.map((r: { subject: string }) => r.subject).sort()).toEqual(['Kept: given to me', 'Kept: nobody, our member', 'Kept: teammate, our member']); expect(list.b.total).toBe(3);
    for (const [method, path, body] of [['POST', '/api/o/task/query', { q: MARK }], ['POST', '/api/o/task/lookup', { q: '' }], ['POST', '/api/o/note/query', {}], ['GET', `/api/search?q=${MARK}`, undefined]] as const) {
      const r = await call(method, path, body); expect(r.s, path).toBe(200); expect(r.text.replace(`"q":"${MARK}"`, ''), path).not.toContain(`${MARK} of`);
    }
    expect((await call('POST', '/api/o/note/query', {})).b.total).toBe(0);
  });
});
