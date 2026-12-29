// The server settings that take an Operator off and set the first demo hours: each once, strict, audited. Everyone is fictional.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('server settings of the console', () => {
  let db: typeof import('../../src/db/client.js'); let op: typeof import('../../src/modules/platform-console/server-operator.js'); let dh: typeof import('../../src/modules/platform-console/server-demo-hours.js');
  const tag = Date.now(); const mail = (n: string) => `zz-${n}-${tag}@zz.test`; const ids: Record<string, string> = {}; let home = '';
  const others: Array<{ user_id: string; role: string }> = []; const sales: Array<{ id: string; settings: unknown }> = [];
  const role = async (n: string) => (await db.query<{ role: string }>(`select role from platform_admin where user_id = $1`, [ids[n]]))[0]?.role;
  const audits = (action: string) => db.query<{ summary: string }>(`select summary from pc_audit where action = $1 and summary like $2`, [action, `%${tag}%`]);
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); await (await import('../../src/db/migrate.js')).runMigrations(); const { syncObjectTables } = await import('../../src/platform/ddl.js'); await syncObjectTables(); await (await import('../../src/app.js')).buildApp({ logger: false }); await syncObjectTables();
    op = await import('../../src/modules/platform-console/server-operator.js'); dh = await import('../../src/modules/platform-console/server-demo-hours.js');
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const agency = await createAgency({ name: 'ZZTEST Settings Home', slug: `zztest-set-${tag}` }); home = agency.id;
    for (const n of ['boss', 'client', 'host']) ids[n] = await addUserToAgency({ agencyId: home, roleId: (agency.roles as Record<string, string>).care_manager!, name: `ZZTEST ${n}`, email: mail(n), password: 'Quiet-Harbor-Lantern-9471!' });
    // Other test files leave Operators and a sales workspace behind: they stand aside while this one runs.
    others.push(...await db.query<{ user_id: string; role: string }>(`delete from platform_admin returning user_id, role`));
    sales.push(...await db.query<{ id: string; settings: unknown }>(`select id, settings from agency where settings->'platform'->>'company' = 'true'`));
    await db.query(`update agency set settings = settings #- '{platform,company}', slug = slug || '-aside-${tag}' where settings->'platform'->>'company' = 'true'`);
  }, 120_000);
  afterAll(async () => {
    vi.restoreAllMocks();
    await db.query(`update agency set settings = settings #- '{platform,company}', slug = slug || '-used-${tag}' where settings->'platform'->>'company' = 'true'`);
    for (const a of sales) await db.query(`update agency set settings = $2, slug = replace(slug, '-aside-${tag}', '') where id = $1`, [a.id, JSON.stringify(a.settings)]);
    await db.query(`delete from platform_admin where user_id = any($1)`, [Object.values(ids)]);
    for (const o of others) await db.query(`insert into platform_admin (user_id, role) values ($1, $2) on conflict do nothing`, [o.user_id, o.role]);
    await db?.pool.end().catch(() => undefined);
  });

  it('reads demo hours strictly', () => {
    expect(dh.readDemoHours('A@x.test, b@x.test; America/Los_Angeles; mon-wed 09:00-12:00,13:00-17:00; sat 10:00-11:00')).toEqual({ emails: ['a@x.test', 'b@x.test'], zone: 'America/Los_Angeles',
      hours: Object.fromEntries([...['mon', 'tue', 'wed'].map((d) => [d, [{ start: '09:00', end: '12:00' }, { start: '13:00', end: '17:00' }]]), ['sat', [{ start: '10:00', end: '11:00' }]]]) });
    for (const bad of ['a@x.test; America/Los_Angeles', 'a@x.test; Nowhere/City; mon 09:00-10:00', 'a@x.test; America/Los_Angeles; mon 9-10', 'a@x.test; America/Los_Angeles; mon 10:00-09:00', 'a@x.test; America/Los_Angeles; fri-mon 09:00-10:00', 'a@x.test; America/Los_Angeles; mon 09:00-12:00,11:00-13:00', 'a@x.test; America/Los_Angeles; mon 09:00-10:00; mon 11:00-12:00', 'x; America/Los_Angeles; mon 09:00-10:00']) expect(dh.readDemoHours(bad), bad).toBeNull();
  });

  it('never removes the last administrator, and removes a named Operator once', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await db.query(`insert into platform_admin (user_id, role) values ($1, 'admin')`, [ids.client]);
    expect(await op.removeFromServer('')).toBe('none'); expect(await op.removeFromServer('not an email')).toBe('not_valid'); expect(await op.removeFromServer(mail('nobody'))).toBe('no_account'); expect(await op.removeFromServer(mail('host'))).toBe('not_operator');
    expect(await op.removeFromServer(mail('client'))).toBe('last_administrator'); expect(await role('client')).toBe('admin');
    await db.query(`insert into platform_admin (user_id, role) values ($1, 'admin')`, [ids.boss]);
    expect(await op.removeFromServer(mail('client').toUpperCase())).toBe('removed'); expect(await role('client')).toBeUndefined(); expect(await role('boss')).toBe('admin');
    expect((await audits('operator.server_removal')).map((a) => a.summary)).toEqual([`Operator ${mail('client')} was removed by the server’s configuration.`]);
    // Added back on the Operators page, they stay: the setting worked once.
    await db.query(`insert into platform_admin (user_id, role) values ($1, 'operator')`, [ids.client]); expect(await op.removeFromServer(mail('client'))).toBe('done_before'); expect(await role('client')).toBe('operator');
    // Their account and their place at their own agency are as before.
    expect(await db.query(`select status from membership where user_id = $1 and agency_id = $2`, [ids.client, home])).toEqual([{ status: 'active' }]);
  });

  it('sets the first demo hours once, for accounts that exist', async () => {
    const setting = `${mail('boss')},${mail('host')}; America/Denver; tue-thu 10:00-14:00`;
    expect(await dh.demoHoursFromServer('')).toBe('none'); expect(await dh.demoHoursFromServer(`${mail('nobody')}; America/Denver; mon 09:00-10:00`)).toBe('no_account');
    // Who gives demos works in our sales already: the setting opens the console to nobody.
    expect(await dh.demoHoursFromServer(setting)).toBe('not_in_sales'); expect(await db.query(`select 1 from agency where settings->'platform'->>'company' = 'true'`)).toHaveLength(0);
    await db.query(`insert into platform_admin (user_id, role) values ($1, 'operator')`, [ids.host]); await db.query(`insert into pc_operator (user_id, keys) values ($1, '{sales.work}')`, [ids.host]);
    expect(await dh.demoHoursFromServer(setting)).toBe('set');
    const [company] = await db.query<{ id: string; timezone: string }>(`select id, timezone from agency where settings->'platform'->>'company' = 'true'`);
    expect(company!.timezone).toBe('America/Denver');
    const { inAgency } = await import('../../src/db/scope.js');
    const [page] = await inAgency(company!.id, () => db.query<{ staff_ids: string[]; active: boolean }>(`select staff_ids, active from o_booking_page where agency_id = $1 and slug = 'demo'`, [company!.id]));
    expect([page!.staff_ids, page!.active]).toEqual([[ids.boss, ids.host], true]);
    const rows = await inAgency(company!.id, () => db.query<{ staff_id: string; hours: Record<string, unknown> }>(`select staff_id, hours from o_staff_availability where agency_id = $1 and deleted_at is null and coalesce(status, 'active') = 'active'`, [company!.id]));
    expect(rows.map((r) => [r.staff_id, Object.keys(r.hours).sort()]).sort()).toEqual([[ids.boss, ['thu', 'tue', 'wed']], [ids.host, ['thu', 'tue', 'wed']]].sort());
    expect(await audits('sales.server_demo_hours')).toHaveLength(1);
    expect(await dh.demoHoursFromServer(setting.replace('10:00', '11:00'))).toBe('done_before');
    // An Operator who is taken off leaves the hosts and the sales workspace too.
    expect(await op.removeFromServer(mail('host'))).toBe('removed');
    const [after] = await inAgency(company!.id, () => db.query<{ staff_ids: string[] }>(`select staff_ids from o_booking_page where agency_id = $1 and slug = 'demo'`, [company!.id]));
    expect(after!.staff_ids).toEqual([ids.boss]);
    expect(await inAgency(company!.id, () => db.query(`select status from membership where agency_id = $1 and user_id = $2`, [company!.id, ids.host]))).toEqual([{ status: 'deactivated' }]);
  }, 60_000);

  it('leaves hours that somebody set', async () => {
    // A second sales workspace, made by the first Operator of a server: its week is the automatic one until somebody changes it.
    await db.query(`update agency set settings = settings #- '{platform,company}', slug = slug || '-first-${tag}' where settings->'platform'->>'company' = 'true'`);
    const { ensureCompanyWorkspace } = await import('../../src/modules/platform-console/sales/company.js'); const { inAgency } = await import('../../src/db/scope.js');
    const boss = { user: { id: ids.boss!, name: 'ZZTEST boss', email: mail('boss') }, role: 'admin', title: null, keys: new Set<string>(), scopeAgencyId: null, ip: '', userAgent: 'test', can: () => true } as unknown as Parameters<typeof ensureCompanyWorkspace>[0];
    const { id } = await ensureCompanyWorkspace(boss);
    await inAgency(id, () => db.query(`update o_staff_availability set hours = '{"mon":[{"start":"08:00","end":"09:00"}]}' where agency_id = $1`, [id]));
    expect(await dh.demoHoursFromServer(`${mail('boss')}; America/Denver; mon-fri 10:00-11:00`)).toBe('hours_exist');
    await inAgency(id, () => db.query(`update o_staff_availability set hours = '{"mon":[{"start":"09:00","end":"17:00"}],"tue":[{"start":"09:00","end":"17:00"}],"wed":[{"start":"09:00","end":"17:00"}],"thu":[{"start":"09:00","end":"17:00"}],"fri":[{"start":"09:00","end":"17:00"}]}' where agency_id = $1`, [id]));
    expect(await dh.demoHoursFromServer(`${mail('boss')}; America/Denver; mon-fri 10:00-11:00`)).toBe('set');
  }, 60_000);
});
