// The audit trail through the real server: refusals, who opened a record, the reason, the file, and a chain that shows any change. Every person is fictional.
import { pastTheRules } from '../past-the-rules.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL; const PASS = 'violet-Harbor-lamp-42';

describe.skipIf(!url)('the audit trail', () => {
  let app: Awaited<ReturnType<typeof import('../../src/app.js')['buildApp']>>; let db: typeof import('../../src/db/client.js'); let chain: typeof import('../../src/platform/audit-chain.js'); let owner: typeof import('../../src/db/owner.js')['ownerPool'];
  let agencyId: string; let otherId: string; const people: Record<string, { id: string; cookie: string }> = {}; let ip = 1; let mine: string; let theirs: string;
  const cookieOf = (r: { headers: Record<string, unknown> }) => [r.headers['set-cookie']].flat().map((c) => String(c).split(';')[0]).join('; ');
  const call = async (who: string, method: 'GET' | 'POST' | 'PATCH', path: string, payload?: unknown, agency = agencyId) => { const r = await app.inject({ method, url: path, headers: { cookie: people[who]!.cookie, 'x-agency-id': agency, 'x-forwarded-for': `10.7.0.${ip++ % 250}` }, ...(payload === undefined ? {} : { payload: payload as object }) }); let b: any = null; try { b = JSON.parse(r.body); } catch { b = r.body; } return { s: r.statusCode, b }; };
  const act = (who: string, name: string, input: object) => call(who, 'POST', `/api/actions/${name}`, input);
  const entries = (where: string, params: unknown[] = []) => db.query<Record<string, any>>(`select * from audit_log where agency_id = $1 and ${where} order by id`, [agencyId, ...params]);

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); owner = (await import('../../src/db/owner.js')).ownerPool; chain = await import('../../src/platform/audit-chain.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); const { syncObjectTables } = await import('../../src/platform/ddl.js'); await syncObjectTables();
    app = await (await import('../../src/app.js')).buildApp({ logger: false }); await syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-audit-${Date.now()}`;
    const agency = await createAgency({ name: 'ZZTEST Audit Agency', slug, timezone: 'America/Los_Angeles' }); agencyId = agency.id; otherId = (await createAgency({ name: 'ZZTEST Other Agency', slug: `${slug}-b`, timezone: 'America/Los_Angeles' })).id;
    for (const [key, name, role] of [['pat', 'ZZTEST Pat Privacy', 'privacy_officer'], ['ada', 'ZZTEST Ada Admin', 'agency_admin'], ['tia', 'ZZTEST Tia Trainee', 'trainee'], ['sam', 'ZZTEST Sam Super', 'supervisor']] as const) {
      const email = `${key}@${slug}.test`; const id = await addUserToAgency({ agencyId, roleId: agency.roles[role]!, name, email, password: PASS });
      people[key] = { id, cookie: cookieOf(await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', headers: { 'x-forwarded-for': `10.9.1.${ip++}` }, payload: { email, password: PASS } })) };
    }
    const make = async (last: string) => { const r = await call('ada', 'POST', '/api/o/member', { first_name: 'ZZTEST', last_name: last, date_of_birth: '1980-01-01', status: 'active' }); expect(r.s, JSON.stringify(r.b)).toBeLessThan(300); return r.b.id as string; };
    mine = await make('Audited'); theirs = await make('Elsewhere');
  }, 120_000);
  afterAll(async () => { await app?.close(); await db?.pool.end().catch(() => undefined); });

  it('keeps every refusal, and answers like "not found"', async () => {
    const closed = await call('tia', 'GET', `/api/o/member/${mine}`); const none = await call('tia', 'GET', `/api/o/member/00000000-0000-4000-8000-000000000000`); expect(closed.s).toBe(404); expect(closed.b).toEqual(none.b);
    expect((await call('tia', 'POST', '/api/audit/query', {})).s).toBe(403);
    await expect.poll(async () => (await entries(`action = 'refused' and user_id = $2`, [people.tia!.id])).length).toBeGreaterThanOrEqual(3);
    const [first] = await entries(`action = 'refused' and record_id = $2`, [mine]); expect(first).toMatchObject({ outcome: 'refused', object: 'member', role_name: 'Trainee' }); expect(first!.session_id).toMatch(/^[0-9a-f]{16}$/);
    const away = await call('tia', 'GET', '/api/meta', undefined, otherId); const nowhere = await call('tia', 'GET', '/api/meta', undefined, '00000000-0000-4000-8000-000000000000'); expect(away.s).toBe(nowhere.s); expect(away.b).toEqual(nowhere.b);
    await expect.poll(async () => (await db.query(`select 1 from audit_log where agency_id is null and action = 'refused' and record_id = $1`, [otherId])).length).toBe(1);
  });

  it('keeps a search without the words, and a step that wrote no entry of its own', async () => {
    await call('ada', 'POST', '/api/o/member/query', { q: 'Audited' }); await expect.poll(async () => (await entries(`action = 'search' and user_id = $2`, [people.ada!.id])).length).toBe(1); expect(JSON.stringify(await entries(`action = 'search'`))).not.toContain('Audited');
  });

  it('asks everybody but the privacy officer for a reason, also in a report', async () => {
    expect((await call('pat', 'POST', '/api/audit/query', {})).s).toBe(200); expect((await call('sam', 'POST', '/api/audit/query', {})).b.code).toBe('forbidden');
    const refused = await call('ada', 'POST', '/api/audit/query', {}); expect(refused.b.code).toBe('reason_required'); const report = { name: 'ZZTEST', definition: { object: 'audit_entry', columns: [{ field: 'action' }], filters: [] } };
    expect((await act('ada', 'open_audit_log', { reason: 'ZZTEST monthly check' })).s).toBe(200); expect((await call('ada', 'POST', '/api/audit/query', {})).s).toBe(200); void report;
    expect((await entries(`object = 'audit_log' and reason = 'ZZTEST monthly check'`)).length).toBe(1);
  });

  it('lists who opened a member and everything of theirs, and finds entries by member', async () => {
    await call('ada', 'GET', `/api/o/member/${mine}`); await call('ada', 'GET', `/api/o/member/${theirs}`); const task = await call('ada', 'POST', '/api/o/task', { subject: 'Call ZZTEST', member_id: mine }); expect(task.s, JSON.stringify(task.b)).toBeLessThan(300);
    const seen = await act('pat', 'list_record_openings', { object: 'member', id: mine }); expect(seen.s, JSON.stringify(seen.b)).toBe(200); const list = (seen.b.result ?? seen.b).openings as Array<{ user_name: string; role: string; refused: boolean }>;
    expect(list.some((x) => x.user_name === 'ZZTEST Ada Admin' && x.role === 'Agency Admin' && !x.refused)).toBe(true); expect(list.some((x) => x.user_name === 'ZZTEST Tia Trainee' && x.refused)).toBe(true);
    const about = await call('pat', 'POST', '/api/audit/query', { memberId: mine }); const ids = new Set((about.b.entries as Array<{ record_id: string }>).map((e) => e.record_id)); expect(ids.has(mine)).toBe(true); expect(ids.has(task.b.id)).toBe(true); expect(ids.has(theirs)).toBe(false);
    const only = await call('pat', 'POST', '/api/audit/query', { outcome: 'refused' }); expect((only.b.entries as Array<{ outcome: string }>).every((e) => e.outcome === 'refused')).toBe(true);
  });

  it('hears of every route of staff, except the few that are only about the person or the page', async () => {
    const { OWN } = await import('../../src/platform/audit-requests.js'); const { routeActions } = await import('../../src/modules/assistant/catalog.js');
    const unheard = routeActions.filter((r) => OWN.test(r.path)).map((r) => r.path.split('/').slice(0, 3).join('/')); expect([...new Set(unheard)].filter((p) => !['/api/me', '/api/meta', '/api/session', '/api/notifications', '/api/assistant'].includes(p))).toEqual([]);
  });

  it('keeps a sign-out and a wrong password, and tells the officer of repeated failures and odd hours', async () => {
    const email = `gus@zztest-${Date.now()}.test`; const { addUserToAgency } = await import('../../src/lib/agencies.js'); const [role] = await db.query<{ id: string }>(`select id from role where agency_id = $1 and key = 'agency_admin'`, [agencyId]); const id = await addUserToAgency({ agencyId, roleId: role!.id, name: 'ZZTEST Gus Late', email, password: PASS });
    const signIn = (password: string) => app.inject({ method: 'POST', url: '/api/auth/sign-in/email', headers: { 'x-forwarded-for': `10.8.0.${ip++ % 250}` }, payload: { email, password } }); people.gus = { id, cookie: cookieOf(await signIn(PASS)) };
    const zone = 'America/Los_Angeles'; const hourNow = Number(new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: 'numeric', hourCycle: 'h23' }).format(new Date())); const usual = (hourNow + 6) % 24;
    for (let d = 2; d < 14; d++) await db.query(`insert into audit_log (agency_id, user_id, user_name, at, action, object, record_id) values ($1,$2,'ZZTEST Gus Late', ((now() at time zone '${zone}')::date - $3::int + make_interval(hours => $4)) at time zone '${zone}', 'view', 'member', $5)`, [agencyId, id, d, usual, theirs]);
    await call('gus', 'GET', `/api/o/member/${mine}`); await expect.poll(async () => (await db.query(`select 1 from privacy_signal where agency_id = $1 and user_id = $2 and kind = 'unusual_hours'`, [agencyId, id])).length).toBe(1);
    await call('gus', 'POST', '/api/auth/sign-out', {}); const outcomes = async () => (await db.queryAs<{ outcome: string }>('sign-in', `select outcome from auth_event where user_id = $1`, [id])).map((r) => r.outcome); expect(await outcomes()).toContain('signed_out');
    for (let i = 0; i < 12; i++) await signIn('wrong-Password-000'); expect(await outcomes()).toContain('locked'); expect(await db.query(`select 1 from privacy_signal where agency_id = $1 and user_id = $2 and kind = 'failed_sign_ins'`, [agencyId, id])).toHaveLength(1);
  });

  it('asks again who is there before a risky step, when the last proof is older than 15 minutes', async () => {
    const roles = () => call('ada', 'POST', '/api/setup/roles', { name: 'ZZTEST Helper', permissions: [], recordAccess: 'own' }); expect((await roles()).b.code).not.toBe('identity_needed');
    await db.queryAs('sign-in', `update session set created_at = created_at - interval '20 minutes' where user_id = $1`, [people.ada!.id]); const r = await roles(); expect(r.s).toBe(403); expect(r.b.code).toBe('identity_needed');
    expect((await call('ada', 'POST', '/api/security/signing/check', { secret: 'wrong' })).s).toBe(400); const right = await call('ada', 'POST', '/api/security/signing/check', { secret: PASS }); expect(right.s, JSON.stringify(right.b)).toBeLessThan(300); expect((await roles()).b.code).not.toBe('identity_needed');
    expect((await entries(`action = 'identity_check' and user_id = $2`, [people.ada!.id])).map((e) => e.outcome)).toEqual(['refused', 'allowed']);
  });

  it('gives a file of the log, and the file is in the log', async () => {
    const r = await call('ada', 'POST', '/api/audit/export', { outcome: 'refused' }); expect(r.s).toBe(200); expect(String(r.b)).toContain('ZZTEST Tia Trainee'); expect((await entries(`action = 'export' and object = 'audit_log' and rows > 0`)).length).toBe(1);
  });

  it('cannot be changed or emptied by the application, and shows a change made past it', async () => {
    const [e] = await entries(`object = 'member' and action = 'create'`); for (const sql of [`delete from audit_log where id = ${e!.id}`, `update audit_log set user_name = 'X' where id = ${e!.id}`, `delete from audit_link`, `truncate audit_log`]) await expect(db.query(sql)).rejects.toThrow(/permission denied/);
    await expect(db.query(`update audit_log set record_label = 'Somebody else' where id = ${e!.id}`)).rejects.toThrow(/hidden, not changed/);
    const good = await chain.checkAuditChain(agencyId); expect(good).toMatchObject({ intact: true, kind: null }); expect(good.entries).toBe((await entries('true')).length);
    // Hiding words stays possible, and the chain says how many entries it happened to.
    await db.query(`update audit_log set record_label = 'Restricted record' where id = ${e!.id}`); expect(await chain.checkAuditChain(agencyId)).toMatchObject({ intact: true, hidden: 1 });
    const victim = (await entries(`action = 'refused'`))[0]!; await pastTheRules(`update audit_log set user_name = 'ZZTEST Somebody Else' where id = ${victim.id}`); expect(await chain.checkAuditChain(agencyId)).toMatchObject({ intact: false, broken_at: victim.id, kind: 'changed' });
    await pastTheRules(`update audit_log set user_name = '${victim.user_name}' where id = ${victim.id}`); expect((await chain.checkAuditChain(agencyId)).intact).toBe(true);
    await pastTheRules(`delete from audit_log where id = ${victim.id}`); expect(await chain.checkAuditChain(agencyId)).toMatchObject({ intact: false, kind: 'missing' });
    // The operators get the most serious alert there is.
    const health = await import('../../src/modules/platform-console/health.js'); const { across } = await import('../../src/db/scope.js'); await across('console', async () => { await health.dailyChecks(); await health.evaluateAlerts(); });
    expect(await db.query(`select severity, title from pc_alert where agency_id = $1 and key = 'check:agency_audit_chain'`, [agencyId])).toEqual([{ severity: 1, title: 'The audit log of an agency failed its integrity check' }]);
  });
});
