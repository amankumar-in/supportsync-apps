// Every start step runs on a database of its own, as the server does it: first with nothing in it, then with an agency and a member made before the step existed. None may fail.
// A step that failed was once only a line in the log, and members who had agreed to texts got no entry for it. Everyone is fictional.
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL; const name = `zztest_start_${process.pid}`;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('the start of the server', () => {
  let db: typeof import('../src/db/client.js'); let start: typeof import('../src/startup.js'); let agencyId = '';
  const admin = async (sql: string) => { const c = new pg.Client({ connectionString: url }); await c.connect(); try { await c.query(sql); } finally { await c.end(); } };
  const seen: string[] = []; const log = { error: (e: unknown, m: string) => { seen.push(`${m}: ${String(e)}`); } }; const run = async () => { seen.length = 0; await start.runStartSteps(log); return seen; };
  beforeAll(async () => {
    await admin(`create database ${name}`); const own = new URL(url!); own.pathname = `/${name}`;
    Object.assign(process.env, { DATABASE_URL: own.toString(), BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    db = await import('../src/db/client.js'); start = await import('../src/startup.js'); await (await import('../src/db/migrate.js')).runMigrations(); await (await import('../src/app.js')).buildApp({ logger: false }); await (await import('../src/platform/ddl.js')).syncObjectTables(); await (await import('../src/lib/agencies.js')).syncRolePermissions();
  }, 180_000);
  afterAll(async () => { await db?.pool.end().catch(() => undefined); await (await import('../src/db/owner.js')).ownerPool.end().catch(() => undefined); await admin(`drop database if exists ${name} with (force)`); });

  it('has no failure on an empty database, and none the second time', async () => { expect(await run()).toEqual([]); expect(await run()).toEqual([]); }, 120_000);
  it('has no failure with an agency from before, and gives members who said yes their entry', async () => {
    const a = await (await import('../src/lib/agencies.js')).createAgency({ name: 'ZZTEST Before', slug: 'zztest-before', timezone: 'America/Los_Angeles' }); agencyId = a.id;
    const [m] = await db.query<any>(`insert into o_member (agency_id, first_name, last_name, phone, email, ok_text, ok_email, status, created_at, updated_at) values ($1, 'ZZTEST', 'Before', '+18055550100', 'ZZ@example.test', true, true, 'active', '2026-10-02T06:30:00Z', '2026-10-02T06:30:00Z') returning id`, [agencyId]);
    await db.query(`insert into portal_account (id, agency_id, user_id, kind, member_id, created_at) values (gen_random_uuid(), $1, 'zz', 'member', $2, now())`, [agencyId, m.id]); await db.query(`insert into portal_prefs (account_id, agency_id, safe_number, unsafe_to_text, updated_at) select id, agency_id, '+18055550101', true, now() from portal_account where member_id = $1`, [m.id]);
    expect(await run()).toEqual([]);
    expect(await db.query(`select channel, address, basis, agreed_on::text as agreed_on from msg_agreement where person_id = $1 order by channel`, [m.id])).toEqual([{ channel: 'email', address: 'zz@example.test', basis: 'number_given', agreed_on: '2026-10-01' }, { channel: 'sms', address: '+18055550100', basis: 'number_given', agreed_on: '2026-10-01' }]);
    expect(await db.query(`select safe_phone, unsafe_to_text from o_member where id = $1`, [m.id])).toEqual([{ safe_phone: '+18055550101', unsafe_to_text: true }]);
    // Staff take the mark away later: the old choice does not come back at the next start.
    await db.query(`update o_member set unsafe_to_text = false where id = $1`, [m.id]); await run(); expect((await db.query<any>(`select unsafe_to_text from o_member where id = $1`, [m.id]))[0].unsafe_to_text).toBe(false);
  }, 120_000);
  it('repeats only the statements about tables that changed, and makes again what somebody removed', async () => {
    const { syncObjectTables, registerDdl } = await import('../src/platform/ddl.js'); const { ownerPool } = await import('../src/db/owner.js'); const { startMark } = await import('../src/db/start-mark.js'); const sync = async () => (await syncObjectTables()).changed;
    const has = async (kind: string, what: string) => (await ownerPool.query<{ n: number }>(kind === 'trigger' ? `select count(*)::int as n from pg_trigger where tgname = $1` : `select count(*)::int as n from pg_class where relname = $1`, [what])).rows[0]!.n > 0;
    const said = async () => (await ownerPool.query<{ v: string }>(`select zz_said() as v`)).rows[0]!.v; await sync(); expect(await sync()).toBe(false);
    registerDdl(`create or replace function zz_said() returns text language sql as $f$ select 'first' $f$`, `create table if not exists pc_zz (key text primary key)`); expect(await sync()).toBe(true); expect(await said()).toBe('first'); expect(await sync()).toBe(false);
    // Two statements name the same function: when an earlier one is new, the later one has to win again.
    registerDdl(`create or replace function zz_said() returns text language sql as $f$ select 'last' $f$`); await sync(); expect(await said()).toBe('last'); expect(await sync()).toBe(false);
    // An earlier release put its own words back, as after going back a version and forward again.
    await ownerPool.query(`create or replace function zz_said() returns text language sql as $f$ select 'earlier' $f$`); expect(await sync()).toBe(true); expect(await said()).toBe('last'); expect(await sync()).toBe(false);
    // A start that breaks off in the middle is followed by a complete one, also for the long steps.
    registerDdl(`do $f$ begin if to_regclass('public.zz_stop') is not null then raise exception 'broken off'; end if; end $f$`); await sync(); await startMark('kept_facts', 'done'); expect(await sync()).toBe(false); expect(await startMark('kept_facts')).toBe('done');
    await ownerPool.query(`create table zz_stop (x int)`); await expect(sync()).rejects.toThrow('broken off'); expect((await ownerPool.query(`select 1 from schema_made`)).rowCount).toBe(0); expect(await startMark('kept_facts')).toBeNull();
    await ownerPool.query(`drop table zz_stop`); expect(await sync()).toBe(true); expect(await sync()).toBe(false);
    // A removed table and a removed column.
    await ownerPool.query(`drop table pc_zz`); expect(await sync()).toBe(true); expect(await has('table', 'pc_zz')).toBe(true); expect(await sync()).toBe(false);
    await ownerPool.query(`alter table o_task drop column source_key cascade`); expect(await sync()).toBe(true); expect(await db.query(`select source_key from o_task limit 1`)).toEqual([]); expect(await has('trigger', 'zz_seal')).toBe(true);
    await ownerPool.query(`delete from schema_made`); expect(await sync()).toBe(true); expect(await sync()).toBe(false); await ownerPool.query(`drop table pc_zz; drop function zz_said()`);
  }, 120_000);
  it('gives a module of a later version to every package and agency, but the first list changes nothing', async () => {
    const { syncCatalog } = await import('../src/modules/platform-console/catalog-sync.js'); const has = async () => (await db.query<any>(`select settings #> '{entitlements,modules,foster}' as g from agency where id = $1`, [agencyId]))[0].g;
    await db.query(`update agency set settings = jsonb_set(settings, '{entitlements}', '{"packageKey": "zz", "modules": {"crm": {"on": true}}}') where id = $1`, [agencyId]); await db.query(`delete from pc_catalog_key`); expect(await syncCatalog()).toEqual([]); expect(await has()).toBeNull();
    await db.query(`delete from pc_catalog_key where key = 'foster'`); expect(await syncCatalog()).toEqual(['foster']); expect(await has()).toMatchObject({ on: true, source: 'package' }); expect(await syncCatalog()).toEqual([]);
  });
  it('names a step that fails in the log and in the console, and clears it when it works again', async () => {
    const step = (run: () => Promise<unknown>) => [{ key: 'zz', failed: 'ZZTEST could not be done', run }]; const open = () => db.query(`select detail from pc_check where name = 'start:zz' and not ok`); seen.length = 0;
    expect((await start.runStartSteps(log, step(async () => { throw new Error('no'); }))).map((f) => f.key)).toEqual(['zz']); expect(seen).toEqual(['ZZTEST could not be done: Error: no']); expect(await open()).toEqual([{ detail: 'ZZTEST could not be done' }]);
    const { evaluateAlerts } = await import('../src/modules/platform-console/health.js'); await evaluateAlerts(); expect(await db.query(`select title, state from pc_alert where key = 'check:start:zz'`)).toEqual([{ title: 'At the start of the server: ZZTEST could not be done', state: 'open' }]);
    await start.runStartSteps(log, step(async () => undefined)); expect(await open()).toEqual([]); await evaluateAlerts(); expect((await db.query<any>(`select state from pc_alert where key = 'check:start:zz'`))[0].state).toBe('closed');
  });
});
