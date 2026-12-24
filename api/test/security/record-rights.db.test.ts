// Export, print and approve per record type, document categories for some, what a person can do, and access copied or moved. Every person is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL; const PASS = 'violet-Harbor-lamp-42'; const ZONE = 'America/Los_Angeles';
describe.skipIf(!url)('rights per record type', () => {
  let app: Awaited<ReturnType<typeof import('../../src/app.js')['buildApp']>>; let db: typeof import('../../src/db/client.js'); let agencyId: string; let roles: Record<string, string>; const people: Record<string, { id: string; cookie: string }> = {}; const at = Date.now(); let ip = 1; 
  const send = async (who: string, method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, payload?: object) => { const r = await app.inject({ method, url: path, headers: { cookie: people[who]!.cookie, 'x-agency-id': agencyId, 'x-forwarded-for': `10.17.0.${ip++ % 250}` }, ...(payload ? { payload } : {}) }); return { s: r.statusCode, b: r.body ? r.json() : {} }; };
  const act = (who: string, name: string, input: object) => send(who, 'POST', `/api/actions/${name}`, input);
  const signIn = async (name: string) => { const r = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', headers: { 'x-forwarded-for': `10.18.0.${ip++ % 250}` }, payload: { email: `zztest-${name}-${at}@example.com`, password: PASS } }); return [r.headers['set-cookie']].flat().map((c) => String(c).split(';')[0]).join('; '); };

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); await (await import('../../src/db/migrate.js')).runMigrations(); const { syncObjectTables } = await import('../../src/platform/ddl.js'); await syncObjectTables();
    app = await (await import('../../src/app.js')).buildApp({ logger: false }); await syncObjectTables(); const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js');
    const agency = await createAgency({ name: 'ZZTEST Rights Agency', slug: `zztest-rights-${at}`, timezone: ZONE }); agencyId = agency.id; roles = agency.roles as Record<string, string>;
    for (const [name, role] of [['ada', 'agency_admin'], ['bea', 'agency_admin'], ['mia', 'outreach_marketing'], ['tom', 'trainee'], ['sam', 'supervisor'], ['cam', 'care_manager'], ['cat', 'care_manager']] as const) people[name] = { id: await addUserToAgency({ agencyId, roleId: roles[role]!, name: `ZZTEST ${name}`, email: `zztest-${name}-${at}@example.com`, password: PASS }), cookie: await signIn(name) };
  }, 120_000);
  afterAll(async () => { await app?.close(); await db?.pool.end().catch(() => undefined); });

  const custom = async (name: string, permissions: string[]) => { const r = await send('ada', 'POST', '/api/setup/roles', { name, permissions, recordAccess: 'all' }); expect(r.s, JSON.stringify(r.b)).toBe(201); return r.b.id as string; };
  const status = async (who: string, path: string, payload?: object) => (await app.inject({ method: 'POST', url: path, headers: { cookie: people[who]!.cookie, 'x-agency-id': agencyId, 'x-forwarded-for': `10.17.1.${ip++ % 250}` }, payload: payload ?? {} })).statusCode;

  it('exports, prints and approves only the record types the role allows', async () => {
    const role = await custom('ZZTEST Exporter', ['task.view', 'task.export', 'organization.view', 'data.export']);
    expect((await act('ada', 'add_staff_role', { user_id: people.mia!.id, role_id: role })).s).toBe(200); await db.query(`update membership set role_id = $3 where agency_id = $1 and user_id = $2`, [agencyId, people.mia!.id, role]); await db.query(`delete from staff_role where agency_id = $1 and user_id = $2`, [agencyId, people.mia!.id]);
    expect(await status('mia', '/api/o/task/export')).toBe(200); expect(await status('mia', '/api/o/organization/export')).toBe(403);
    const { ctxForUser } = await import('../../src/modules/reports/store.js'); const rights = await import('../../src/platform/record-rights.js'); const ctx = (await ctxForUser(agencyId, people.mia!.id))!;
    expect([rights.mayExport(ctx, 'task'), rights.mayExport(ctx, 'organization'), rights.mayPrint(ctx, 'task'), rights.mayApprove(ctx, 'task')]).toEqual([true, false, false, false]);
    expect(() => rights.assertPrint(ctx, 'task')).toThrow(); expect(() => rights.assertApprove(ctx, 'task')).toThrow();
  });

  it('gives a trainee and an auditor none of these rights, and an existing role once what it could do before', async () => {
    const held = async (key: string) => (await db.query<{ permissions: string[] }>(`select permissions from role where agency_id = $1 and key = $2`, [agencyId, key]))[0]!.permissions;
    for (const key of ['trainee', 'auditor']) expect((await held(key)).filter((p) => /\.(export|print|approve)$/.test(p) && p !== 'data.export' && !p.startsWith('transcripts.'))).toEqual([]);
    expect(await held('agency_admin')).toEqual(expect.arrayContaining(['member.export', 'member.print', 'member.approve']));
    expect((await send('ada', 'POST', '/api/setup/roles', { name: 'ZZTEST Copy', permissions: ['member.view', 'member.export'], recordAccess: 'own', basedOn: 'trainee' })).s).toBe(400);
  });

  it('opens a limited document category only to those named, and to whoever added the document', async () => {
    const add = async (name: string, by: string) => (await db.query<{ id: string }>(`insert into o_document (agency_id, name, category, owner_id, created_by, created_at, updated_at) values ($1, $2, 'id', $3, $3, now(), now()) returning id`, [agencyId, name, by]))[0]!.id;
    const id = await add('ZZTEST Card', people.sam!.id); const sees = async (who: string) => { const { ctxForUser } = await import('../../src/modules/reports/store.js'); const { copyClause } = await import('../../src/modules/documents/copy-access.js'); void copyClause; const { listRecords } = await import('../../src/platform/engine.js'); const ctx = (await ctxForUser(agencyId, people[who]!.id))!; return (await listRecords(ctx, 'document', { q: 'ZZTEST Card' })).records.some((r) => r.id === id); };
    const before = await sees('cam');
    expect((await act('cam', 'set_document_category_access', { category: 'id', access: [] })).s).toBe(403);
    const set = (access: object[]) => act('ada', 'set_document_category_access', { category: 'id', access });
    expect((await set([{ type: 'user', id: 'nobody' }])).s).toBe(400); const r = await set([{ type: 'user', id: people.cat!.id }]); expect(r.s, JSON.stringify(r.b)).toBe(200);
    expect([await sees('cam'), await sees('sam')]).toEqual([false, true]); expect(await sees('cat')).toBe(before);
    const shown = (await act('ada', 'show_staff_permissions', { user_id: people.cam!.id })).b; expect((shown.result ?? shown).closed_categories).toEqual(['id']);
    expect((await set([])).s).toBe(200); expect(await sees('cam')).toBe(before);
  });

  it('says what a person can do, through which role, and copies access from a colleague', async () => {
    const extra = await custom('ZZTEST Grants', ['grant.view', 'grants.manage']); expect((await act('ada', 'add_staff_role', { user_id: people.cat!.id, role_id: extra })).s).toBe(200);
    const body = async (who: string, name: string, input: object) => { const r = await act(who, name, input); expect(r.s, `${name}: ${JSON.stringify(r.b)}`).toBe(200); return r.b.result ?? r.b; };
    const shown = await body('ada', 'show_staff_permissions', { user_id: people.cat!.id }); expect(shown.special.find((s: any) => s.key === 'grants.manage').from).toEqual(['ZZTEST Grants']); expect(shown.objects.find((o: any) => o.key === 'member').functions.find((f: any) => f.action === 'view').from).toEqual(['Care Manager']);
    const pair = { from_user_id: people.cat!.id, to_user_id: people.cam!.id }; const compared = await body('ada', 'compare_staff_access', pair); expect(compared.parts.find((p: any) => p.part === 'roles').items).toEqual(['ZZTEST Grants']);
    expect((await act('cam', 'copy_staff_access', { ...pair, parts: ['roles'] })).s).toBe(403); expect((await act('ada', 'copy_staff_access', { from_user_id: people.cat!.id, to_user_id: people.ada!.id, parts: ['roles'] })).s).toBe(403);
    await body('ada', 'copy_staff_access', { ...pair, parts: ['roles'] }); expect((await db.query<{ p: string[] }>(`select held_permissions($1, $2) as p`, [agencyId, people.cam!.id]))[0]!.p).toContain('grants.manage');
    expect((await act('ada', 'copy_staff_access', { ...pair, parts: ['roles'] })).s).toBe(409);
    expect((await act('ada', 'copy_staff_access', { from_user_id: people.cat!.id, to_user_id: people.tom!.id, parts: ['roles'] })).s).toBe(409);
  });

  it('names the steps that need two people, moves everybody to another role, and logs before and after', async () => {
    const [asks, both] = [await custom('ZZTEST Asks', ['task.view', 'billing.request_write_off']), await custom('ZZTEST Both', ['task.view', 'billing.request_write_off', 'billing.write_off'])];
    const check = (await act('ada', 'check_role_for_staff', { user_id: people.sam!.id, role_id: both })).b; expect((check.result ?? check).both_sides).toContain('Ask for write-offs and approve them');
    expect((await act('ada', 'add_staff_role', { user_id: people.sam!.id, role_id: asks })).s).toBe(200); const refused = await send('ada', 'DELETE', `/api/setup/roles/${asks}`); expect(refused.s).toBe(409); expect(refused.b.message).toMatch(/ZZTEST sam/);
    expect((await act('ada', 'move_role_holders', { role_id: asks, to_role_id: both })).s).toBe(200); expect((await db.query<{ role_id: string }>(`select role_id from staff_role where agency_id = $1 and user_id = $2`, [agencyId, people.sam!.id])).map((r) => r.role_id)).toEqual([both]);
    const [seat] = await db.query<{ id: string }>(`select id from membership where agency_id = $1 and user_id = $2`, [agencyId, people.cam!.id]);
    expect((await send('ada', 'PATCH', `/api/setup/users/${seat!.id}`, { roleId: roles.supervisor })).s).toBeLessThan(300);
    const [log] = await db.query<{ changes: unknown }>(`select changes from audit_log where agency_id = $1 and object = 'user' and record_id = $2 order by at desc limit 1`, [agencyId, people.cam!.id]); expect(JSON.stringify(log!.changes)).toEqual(JSON.stringify({ Role: { to: "Supervisor", from: "Care Manager" } }));
  });
});
