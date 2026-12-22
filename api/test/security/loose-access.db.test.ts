// Access checks that must hold for the record named in the address. Every person is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL; const PASS = 'violet-Harbor-lamp-42';
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('access to the record in the address', () => {
  let app: Awaited<ReturnType<typeof import('../../src/app.js')['buildApp']>>; let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let agencyId: string; let sys: any; const people: Record<string, { id: string; cookie: string }> = {}; let n = 0;
  const call = async (who: string, method: string, path: string, payload?: unknown) => { const r = await app.inject({ method: method as 'GET', url: path, headers: { cookie: people[who]!.cookie, 'x-agency-id': agencyId }, ...(payload === undefined ? {} : { payload: payload as object }) }); return { s: r.statusCode, b: r.payload ? JSON.parse(r.payload) : null }; };
  const make = (object: string, data: Record<string, unknown>) => engine.createRecord(sys, object, data, { system: true });
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); await (await import('../../src/db/migrate.js')).runMigrations(); const { syncObjectTables } = await import('../../src/platform/ddl.js'); await syncObjectTables(); app = await (await import('../../src/app.js')).buildApp({ logger: false }); await syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-loose-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Loose Agency', slug, timezone: 'America/Los_Angeles' }); agencyId = agency.id;
    for (const [key, name, role] of [['admin', 'Avery Quill', 'agency_admin'], ['ana', 'Ana Ortiz', 'care_manager']] as const) { const email = `${key}@${slug}.test`; const id = await addUserToAgency({ agencyId, roleId: agency.roles[role]!, name, email, password: PASS }); const r = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', headers: { 'x-forwarded-for': `10.8.0.${++n}` }, payload: { email, password: PASS } }); people[key] = { id, cookie: [r.headers['set-cookie']].flat().map((c) => String(c).split(';')[0]).join('; ') }; }
    sys = await (await import('../../src/modules/workflow/store.js')).systemCtx(agencyId);
  }, 120_000);
  afterAll(async () => { await app?.close(); await db?.pool.end().catch(() => undefined); });

  it('touches a to-do and a timeline entry only through the member they belong to', async () => {
    const mine = await make('member', { first_name: 'ZZTEST', last_name: 'Mine', date_of_birth: '1980-01-01', care_manager_id: people.ana!.id, status: 'active' }); const other = await make('member', { first_name: 'ZZTEST', last_name: 'Other', date_of_birth: '1981-01-01', care_manager_id: people.admin!.id, status: 'active' });
    const todo = (await call('admin', 'POST', `/api/members/${other.id}/portal/todos`, { kind: 'confirm', title: 'ZZTEST bring the letter', question: 'ZZTEST?' })).b; expect(JSON.stringify(todo)).not.toContain('invalid'); const id = (await db.query<{ id: string }>(`select id from portal_todo where member_id = $1`, [other.id]))[0]!.id;
    expect((await call('ana', 'POST', `/api/members/${mine.id}/portal/todos/${id}/action`, { action: 'cancel', reason: 'x' })).s).toBe(404); expect((await call('admin', 'POST', `/api/members/${other.id}/portal/todos/${id}/action`, { action: 'cancel', reason: 'ZZTEST' })).s).toBe(200);
    await call('admin', 'POST', `/api/o/member/${other.id}/activity`, { type: 'note', body: 'ZZTEST private' }); const [entry] = await db.query<{ id: string }>(`select id from activity where record_id = $1 and body = 'ZZTEST private'`, [other.id]);
    expect((await call('ana', 'PATCH', `/api/activity/${entry!.id}`, { pinned: true })).s).toBe(404); expect((await call('admin', 'PATCH', `/api/activity/${entry!.id}`, { pinned: true })).s).toBeLessThan(300);
  });
  it('keeps sign-in rules out of the agency profile, and the session key out of the sessions list', async () => {
    await call('admin', 'PATCH', '/api/setup/agency', { settings: { security: { passwordMinLength: 1 }, assistant: { on: false }, zztest: 1 } }); const [a] = await db.query<{ settings: any }>(`select settings from agency where id = $1`, [agencyId]); expect(a!.settings.zztest).toBe(1); expect(a!.settings.security?.passwordMinLength).not.toBe(1); expect(a!.settings.assistant).toBeUndefined();
    const s = (await call('ana', 'GET', '/api/me/sessions')).b; expect(Object.keys(s)).toEqual(['sessions']); expect(s.sessions[0].current).toBe(true);
  });
});
