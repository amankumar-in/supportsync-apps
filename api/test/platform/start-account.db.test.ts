// The server serves requests on the limited database account, or it does not start. Tried with a real server process, as a host would start it.
import { spawn, type ChildProcess } from 'node:child_process';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL; const SECRET = 'test-only-secret-0123456789-0123456789';
describe.skipIf(!url)('the account that serves requests', () => {
  let isolation: typeof import('../../src/db/isolation.js'); let owner: typeof import('../../src/db/owner.js'); let accounts: typeof import('../../src/db/accounts.js'); let db: typeof import('../../src/db/client.js');
  const made: string[] = []; const name = `zz_${Date.now().toString(36)}`; const sql = (text: string) => owner.ownerPool.query(text); const running: ChildProcess[] = [];
  const as = (role: string) => { const u = new URL(url!); u.username = role; u.password = 'zztest'; return u.toString(); };
  const role = async (key: string, rights: string) => { const r = `${name}_${key}`; await sql(`create role ${r} login password 'zztest' ${rights}`); made.push(r); return r; };
  /** Starts the server and waits until it listens or stops. */
  const start = (env: Record<string, string>, port: number) => new Promise<{ code: number | null; said: string }>((resolve, reject) => {
    const p = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], { env: { ...process.env, DATABASE_URL: url!, BETTER_AUTH_SECRET: SECRET, BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true', HOST: '127.0.0.1', PORT: String(port), ...env } }); running.push(p); let said = '';
    const hear = (d: Buffer) => { said += d.toString(); if (said.includes('Server listening')) resolve({ code: null, said }); }; p.stdout.on('data', hear); p.stderr.on('data', hear); p.on('exit', (code) => resolve({ code, said })); p.on('error', reject);
  });
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: SECRET, BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' }); await import('../../src/objects/index.js');
    owner = await import('../../src/db/owner.js'); accounts = await import('../../src/db/accounts.js'); isolation = await import('../../src/db/isolation.js'); db = await import('../../src/db/client.js'); await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    const { createAgency } = await import('../../src/lib/agencies.js'); await createAgency({ name: 'ZZTEST Start', slug: `zztest-start-${Date.now()}`, timezone: 'America/Los_Angeles' });
  }, 120_000);
  afterAll(async () => { for (const p of running) p.kill(); for (const r of made) { await sql(`drop owned by ${r}`).catch(() => undefined); await sql(`drop role if exists ${r}`).catch(() => undefined); } await db?.pool.end().catch(() => undefined); });

  it('is neither a superuser nor allowed past the rules, and sees nothing without an agency', async () => {
    await expect(isolation.checkServingAccount()).resolves.toBeUndefined();
    const { rows: [who] } = await db.pool.query(`select session_user::text as name, r.rolsuper or r.rolbypassrls or r.rolcreaterole as strong, (select count(*)::int from agency) as agencies from pg_roles r where r.rolname = session_user`); expect(who).toEqual({ name: accounts.APP_ROLE, strong: false, agencies: 0 });
    expect((await sql(`select count(*)::int as n from agency`)).rows[0].n).toBeGreaterThan(0);
  });
  it('is refused when it is any stronger account, with the reason', async () => {
    await expect(isolation.checkServingAccount(url)).rejects.toThrow('Requests would run on the account that owns the tables');
    await expect(isolation.checkServingAccount(as(await role('super', 'superuser')))).rejects.toThrow('is a superuser');
    const past = await role('past', 'bypassrls'); await sql(`grant select on all tables in schema public to ${past}`); await expect(isolation.checkServingAccount(as(past))).rejects.toThrow(/may bypass the rules on rows/);
    const taker = await role('taker', ''); await sql(`grant ${past} to ${taker}`); await expect(isolation.checkServingAccount(as(taker))).rejects.toThrow(`can take on ${past}`);
    await expect(isolation.checkServingAccount(as(`${name}_nobody`))).rejects.toThrow('could not sign in');
    // A table whose rule was loosened shows rows to nobody in particular.
    await sql(`create policy zz_open on agency for select to "${accounts.APP_ROLE}" using (true)`); try { await expect(isolation.checkServingAccount()).rejects.toThrow('Without an agency the account still sees rows in: agency'); } finally { await sql(`drop policy zz_open on agency`); }
  }, 90_000);
  it('stops the start instead of going on with the first account', async () => {
    const small = await role('small', 'nocreaterole'); await sql(`grant all on schema public to ${small}`);
    const [first, none] = await Promise.all([start({ DATABASE_APP_URL: url! }, 4391), start({ DATABASE_APP_URL: as(`${name}_nobody`) }, 4392)]);
    expect(first.code, first.said.slice(-600)).toBe(1); expect(first.said).toContain('The server did not start, because the database would not keep agencies apart.'); expect(first.said).not.toContain('Server listening');
    expect(none.code).toBe(1); expect(none.said).toContain('does not exist on the database server'); expect(none.said).not.toContain('Server listening');
  }, 90_000);
  it('starts again and again with a first account that may make accounts and is no superuser', async () => {
    const first = await role('maker', 'createrole'); const base = `${name}_db`; await sql(`create database ${base} owner ${first}`); const own = new URL(as(first)); own.pathname = `/${base}`;
    try { for (const [n, port] of [[1, 4394], [2, 4395]] as const) { const r = await start({ DATABASE_URL: own.toString() }, port); expect(r.code, `start ${n}: ${r.said.slice(-600)}`).toBeNull(); const p = running.at(-1)!; p.kill(); await new Promise((done) => (p.exitCode !== null || p.signalCode ? done(null) : p.once('exit', done))); } }
    finally { await sql(`drop database if exists ${base} with (force)`); for (const r of [`${base}_app`, `${base}_app_system`]) await sql(`drop role if exists ${r}`); }
  }, 180_000);
  it('serves on the limited account alone once it runs', async () => {
    const ok = await start({}, 4393); expect(ok.code, ok.said.slice(-800)).toBeNull(); expect((await fetch('http://127.0.0.1:4393/api/session')).status).toBeLessThan(500);
    const pid = running.at(-1)!.pid; expect(pid).toBeTruthy(); await new Promise((r) => setTimeout(r, 1500));
    const { rows } = await sql(`select distinct usename::text as name from pg_stat_activity where datname = current_database() and pid <> pg_backend_pid() and backend_type = 'client backend' and client_port is not null`); expect(rows.map((r) => r.name).filter((n) => n !== new URL(url!).username)).toEqual([accounts.APP_ROLE]);
  }, 90_000);
});
