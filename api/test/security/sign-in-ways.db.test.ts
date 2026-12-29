// How staff sign in: passkeys first, a password alone never where the agency holds real records, the lock of the screen, devices, wrong tries and sign-in from abroad. Every person is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SoftPasskey } from './soft-passkey.js';

const url = process.env.TEST_DATABASE_URL; const PASS = 'violet-Harbor-lamp-42';
describe.skipIf(!url)('signing in as staff', () => {
  let app: Awaited<ReturnType<typeof import('../../src/app.js')['buildApp']>>; let db: typeof import('../../src/db/client.js'); let env: typeof import('../../src/env.js')['env']; let agencyId: string; let roles: Record<string, string>; const at = Date.now(); let ip = 1; const ids: Record<string, string> = {};
  /** A browser: it keeps its cookies. */
  class Browser {
    jar = new Map<string, string>(); constructor(private readonly more: Record<string, string> = {}) {}
    get cookie() { return [...this.jar].map(([k, v]) => `${k}=${v}`).join('; '); }
    async send(method: 'GET' | 'POST' | 'PUT', path: string, payload?: object, extra: Record<string, string> = {}) {
      const r = await app.inject({ method, url: path, headers: { ...(this.jar.size ? { cookie: this.cookie } : {}), origin: env.WEB_ORIGINS[0]!, 'x-agency-id': agencyId, 'x-forwarded-for': `10.9.${Math.floor(ip / 250)}.${ip++ % 250}`, 'user-agent': 'Mozilla/5.0 (Windows NT 10.0) Chrome/130.0 Safari/537.36', ...this.more, ...extra }, ...(payload ? { payload } : {}) });
      for (const c of [r.headers['set-cookie']].flat().filter(Boolean).map(String)) { const [pair] = c.split(';'); const i = pair!.indexOf('='); const v = pair!.slice(i + 1); if (!v || /max-age=0/i.test(c)) this.jar.delete(pair!.slice(0, i)); else this.jar.set(pair!.slice(0, i), v); }
      return { s: r.statusCode, b: r.body ? r.json() : {}, set: [r.headers['set-cookie']].flat().filter(Boolean).map(String), h: r.headers };
    }
    password(name: string, password = PASS) { return this.send('POST', '/api/auth/sign-in/email', { email: mail(name), password }); }
    async passkey(key: SoftPasskey) { const o = await this.send('GET', '/api/auth/passkey/generate-authenticate-options'); return this.send('POST', '/api/auth/passkey/verify-authentication', { response: key.answer(o.b) }); }
    async add(key: SoftPasskey) { const o = await this.send('GET', '/api/auth/passkey/generate-register-options'); return o.s === 200 ? this.send('POST', '/api/auth/passkey/verify-registration', { response: key.register(o.b), name: 'ZZTEST key' }) : o; }
    meta() { return this.send('GET', '/api/setup/roles'); }
  }
  const mail = (name: string) => `zztest-${name}-${at}@example.com`; const key = (synced = false) => new SoftPasskey(new URL(env.WEB_ORIGINS[0]!).hostname, env.WEB_ORIGINS[0]!, synced);
  const real = (on: boolean, security: object = {}) => db.query(`update agency set settings = coalesce(settings, '{}') || jsonb_build_object('platform', jsonb_build_object('kind', $2::text), 'security', $3::jsonb) where id = $1`, [agencyId, on ? 'production' : 'demo', JSON.stringify(security)]);

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); ({ env } = await import('../../src/env.js')); await (await import('../../src/db/migrate.js')).runMigrations(); const { syncObjectTables } = await import('../../src/platform/ddl.js'); await syncObjectTables();
    app = await (await import('../../src/app.js')).buildApp({ logger: false }); await syncObjectTables(); const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js');
    const agency = await createAgency({ name: 'ZZTEST Ways Agency', slug: `zztest-ways-${at}`, timezone: 'America/Los_Angeles' }); agencyId = agency.id; roles = agency.roles as Record<string, string>;
    for (const [name, role] of [['ada', 'agency_admin'], ['ben', 'care_manager'], ['cat', 'care_manager'], ['dan', 'care_manager'], ['eve', 'care_manager'], ['flo', 'agency_admin']] as const) ids[name] = await addUserToAgency({ agencyId, roleId: roles[role]!, name: `ZZTEST ${name}`, email: mail(name), password: PASS });
  }, 120_000);
  afterAll(async () => { await app?.close(); await db?.pool.end().catch(() => undefined); });

  it('asks staff of a real agency for a passkey, and lets a password alone add only the first one', async () => {
    await real(true); const b = new Browser(); expect((await b.password('ada')).s).toBe(200); expect((await b.meta()).b.code).toBe('two_step_required'); const first = key(); expect((await b.add(first)).s).toBe(200); expect((await b.meta()).s).toBe(200);
    // Whoever only knows the password gets nowhere now, and cannot add a way of their own.
    const thief = new Browser(); await thief.password('ada'); expect((await thief.meta()).b.code).toBe('passkey_needed'); expect((await thief.add(key())).b.code).toBe('SIGN_IN_AGAIN'); expect((await thief.send('POST', '/api/auth/two-factor/enable', { password: PASS })).b.code).toBe('SIGN_IN_AGAIN');
    const own = new Browser(); const r = await own.passkey(first); expect(r.s, JSON.stringify(r.b)).toBe(200); expect((await own.meta()).s).toBe(200); expect((await new Browser().passkey(key())).s).toBe(401);
    // The cookie of the sign-in ends with the browser, and no answer is kept by it.
    expect(r.set.find((c) => /session_token/.test(c))).not.toMatch(/max-age|expires/i); expect((await own.meta()).h['cache-control']).toBe('no-store');
    const [k] = await db.queryAs<{ id: string }>('sign-in', `select id from passkey where user_id = $1`, [ids.ada]); expect((await own.send('POST', '/api/auth/passkey/delete-passkey', { id: k!.id })).b.code).toBe('LAST_PASSKEY');
    expect((await db.query(`select 1 from outbox_message where agency_id = $1 and "to" = $2 and subject = 'A passkey was added to your account'`, [agencyId, mail('ada')])).length).toBe(1);
  });

  it('locks the screen and keeps the session, and opens it with the password or a passkey', async () => {
    await real(false); const b = new Browser(); await b.password('ben'); expect((await b.meta()).s).toBe(200); expect((await b.send('POST', '/api/session/lock', {})).s).toBe(200);
    expect((await b.meta()).b.code).toBe('session_locked'); expect((await b.send('GET', '/api/me/devices')).s).toBe(423); expect((await b.send('GET', '/api/auth/passkey/generate-register-options')).s).toBe(423); expect((await b.send('POST', '/api/auth/change-password', { currentPassword: PASS, newPassword: 'amber-Meadow-kite-77' })).s).toBe(423); expect((await b.send('POST', '/api/session/unlock', { password: 'not-the-one-1234' })).s).toBe(400); expect((await b.meta()).s).toBe(423);
    expect((await b.send('POST', '/api/session/unlock', { password: PASS })).s).toBe(200); expect((await b.meta()).s).toBe(200);
    // Sixteen minutes without use lock it too, whatever time the browser then claims.
    await db.queryAs('sign-in', `update session_activity set last_active_at = now() - interval '16 minutes' where session_id in (select id from session where user_id = $1)`, [ids.ben]); expect((await b.send('GET', '/api/setup/roles', undefined, { 'x-activity-at': new Date().toISOString() })).s).toBe(423); expect((await b.meta()).s).toBe(423);
    const other = new Browser(); await other.password('cat'); expect((await other.send('POST', '/api/session/unlock', { password: PASS })).s).toBe(200); expect((await b.meta()).s).toBe(423);
    const o = await b.send('GET', '/api/session/unlock'); expect(o.b).toMatchObject({ name: 'ZZTEST ben', passkey: null }); await b.send('POST', '/api/session/unlock', { password: PASS }); const own = key(true); expect((await b.add(own)).s).toBe(200); await b.send('POST', '/api/session/lock', {});
    const ways = await b.send('GET', '/api/session/unlock'); const stranger = key(true); expect((await b.send('POST', '/api/session/unlock', { passkey: stranger.answer(ways.b.passkey) })).s).toBe(400); expect((await b.send('POST', '/api/session/unlock', { passkey: own.answer(ways.b.passkey) })).s).toBe(200); expect((await b.meta()).s).toBe(200);
  });

  it('lists devices, tells of a new one, and ends its sign-ins when it is removed', async () => {
    const one = new Browser(); await one.password('dan'); await one.password('dan'); const two = new Browser({ 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) Version/18.0 Safari/604.1', 'cf-ipcountry': 'US', 'cf-ipcity': 'Goleta', 'cf-region': 'California' }); await two.password('dan');
    const mine = (await one.send('GET', '/api/me/devices')).b.devices; expect(mine.map((d: any) => [d.name, d.current, d.place])).toEqual(expect.arrayContaining([['Chrome on Windows', true, null], ['Safari on iPhone', false, 'Goleta, California']])); expect(mine).toHaveLength(2);
    expect(await db.query(`select 1 from outbox_message where agency_id = $1 and "to" = $2 and subject = 'A new device was used to sign in to your account'`, [agencyId, mail('dan')])).toHaveLength(1);
    const phone = mine.find((d: any) => d.name === 'Safari on iPhone').id; const eve = new Browser(); await eve.password('eve'); expect((await eve.send('POST', `/api/me/devices/${phone}/remove`, {})).s).toBe(404); expect((await eve.send('GET', `/api/admin/users/${ids.dan}/devices`)).s).toBe(403); expect((await two.meta()).s).toBe(200);
    expect((await one.send('POST', `/api/me/devices/${phone}/remove`, {})).s).toBe(200); expect((await two.meta()).s).toBe(401); expect((await one.meta()).s).toBe(200);
  });

  it('opens the locked screen of a real agency with the passkey only', async () => {
    await real(true); const b = new Browser(); await b.password('cat'); const own = key(); expect((await b.add(own)).s).toBe(200); expect((await b.meta()).s).toBe(200); await b.send('POST', '/api/session/lock', {});
    const ways = await b.send('GET', '/api/session/unlock'); expect(ways.b.password).toBe(false); expect((await b.send('POST', '/api/session/unlock', { password: PASS })).s).toBe(400); expect((await b.send('POST', '/api/session/unlock', { passkey: own.answer(ways.b.passkey) })).s).toBe(200); await real(false);
  });

  /** Like an account that works at an agency and in SupportSync's own workspace and runs the console: its agency takes a password, the two others ask for the passkey. */
  const three = async () => {
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const tag = `gia-${at}-${ip}`; const ours = await createAgency({ name: 'ZZTEST Our Workspace', slug: `zztest-ours-${tag}` }); const own = key(true); await real(false);
    await db.query(`update agency set settings = jsonb_set(coalesce(settings, '{}'), '{platform}', '{"kind":"production","company":true}') where id = $1`, [ours.id]);
    const id = await addUserToAgency({ agencyId, roleId: roles.agency_admin!, name: 'ZZTEST gia', email: mail(tag), password: PASS }); await db.query(`insert into membership (agency_id, user_id, role_id, status, created_at) values ($1, $2, $3, 'active', now() + interval '1 minute')`, [ours.id, id, (ours.roles as Record<string, string>).agency_admin]);
    await db.query(`insert into platform_admin (user_id, role) values ($1, 'admin')`, [id]); const first = new Browser(); await first.password(tag); expect((await first.add(own)).s).toBe(200);
    return { tag, id, own, ours: ours.id as string, done: () => db.query(`delete from platform_admin where user_id = $1`, [id]) };
  };
  const at_ = (id: string) => ({ 'x-agency-id': id });

  it('names every place of an account with what it still asks for, and takes the passkey right there', async () => {
    const p = await three(); const b = new Browser(); await b.password(p.tag); const doors = async (x: Browser) => (await x.send('GET', '/api/session/doors')).b.doors.map((d: any) => [d.place, d.name ?? null, d.asks]);
    expect(await doors(b)).toEqual([['staff', 'ZZTEST Ways Agency', null], ['console', null, 'passkey']]); expect((await b.meta()).s).toBe(200);
    // What is said is what holds: the console refuses this sign-in, and so does our own sales, which is a part of it and no place of its own.
    expect((await b.send('GET', '/api/setup/roles', undefined, at_(p.ours))).b.code).toBe('console_step'); expect((await b.send('GET', '/api/console/operators')).s).toBe(403);
    const q = (await b.send('GET', '/api/session/confirm?next=%2Fconsole')).b; expect(q).toMatchObject({ needed: true, step: 'use', console: true, may_add: false, by_work: false, app_allowed: false, instead: { place: 'staff', name: 'ZZTEST Ways Agency' } }); expect(q.keys).toMatchObject([{ name: 'ZZTEST key', synced: true }]);
    // Another passkey, an answer to an older question, and the password in its place open nothing.
    expect((await b.send('POST', '/api/session/confirm', { passkey: key().answer(q.passkey) })).s).toBe(400); expect((await b.send('POST', '/api/session/confirm', { password: PASS })).s).toBe(400);
    const old = p.own.answer(q.passkey); const q2 = (await b.send('GET', '/api/session/confirm?next=%2Fconsole')).b; expect((await b.send('POST', '/api/session/confirm', { passkey: old })).s).toBe(400); expect((await b.send('GET', '/api/console/operators')).s).toBe(403);
    expect((await b.send('POST', '/api/session/confirm', { passkey: p.own.answer(q2.passkey) })).s).toBe(200); expect((await b.send('GET', '/api/console/operators')).s).toBe(200); expect((await b.send('GET', '/api/setup/roles', undefined, at_(p.ours))).s).toBe(200);
    expect((await doors(b)).map((d: unknown[]) => d[2])).toEqual([null, null]); expect((await b.send('GET', '/api/session/confirm?next=%2Fconsole')).b).toMatchObject({ needed: false, step: null, passkey: null, instead: null });
    expect((await db.queryAs('sign-in', `select 1 from auth_event where user_id = $1 and method = 'passkey' and outcome = 'success'`, [p.id])).length).toBe(1);
    // Only this sign-in was raised: the same person elsewhere is still asked.
    const other = new Browser(); await other.password(p.tag); expect((await other.send('GET', '/api/console/operators')).s).toBe(403); await p.done();
  });

  it('opens the lock with what the person signed in with, and opens nothing more by it', async () => {
    const p = await three(); const lock = (x: Browser) => x.send('POST', '/api/session/lock', {}); const ways = async (x: Browser) => (await x.send('GET', '/api/session/unlock')).b;
    // After a password: the password, although two places of this account ask for the passkey. Those stay closed.
    const b = new Browser(); await b.password(p.tag); await lock(b); expect(await ways(b)).toMatchObject({ method: 'password', password: true }); expect((await b.send('POST', '/api/session/confirm', { passkey: p.own.answer((await ways(b)).passkey) })).s).toBe(423);
    expect((await b.send('POST', '/api/session/unlock', { password: 'not-the-one-1234' })).s).toBe(400); expect((await b.meta()).s).toBe(423); expect((await b.send('POST', '/api/session/unlock', { password: PASS })).s).toBe(200); expect((await b.meta()).s).toBe(200);
    expect((await b.send('GET', '/api/console/operators')).s).toBe(403); expect((await b.send('GET', '/api/setup/roles', undefined, at_(p.ours))).b.code).toBe('console_step');
    // The passkey opens it too, and unlocking with it does not raise the sign-in by the way.
    await lock(b); expect((await b.send('POST', '/api/session/unlock', { passkey: p.own.answer((await ways(b)).passkey) })).s).toBe(200); expect((await b.send('GET', '/api/console/operators')).s).toBe(403);
    // Once the passkey was used for the console, and after signing in with it: only the passkey, wherever the person is.
    const q = (await b.send('GET', '/api/session/confirm?next=%2Fconsole')).b; expect((await b.send('POST', '/api/session/confirm', { passkey: p.own.answer(q.passkey) })).s).toBe(200); const k = new Browser(); expect((await k.passkey(p.own)).s).toBe(200);
    for (const x of [b, k]) {
      await lock(x); expect(await ways(x)).toMatchObject({ method: 'passkey', password: false }); expect((await x.send('POST', '/api/session/unlock', { password: PASS })).s).toBe(400); expect((await x.send('GET', '/api/console/operators')).s).toBe(423);
      expect((await x.send('POST', '/api/session/unlock', { passkey: p.own.answer((await ways(x)).passkey) })).s).toBe(200); expect((await x.send('GET', '/api/console/operators')).s).toBe(200);
    }
    await p.done();
  });

  it('has a new person add the first passkey at the step itself, and offers the app only where it opens the place', async () => {
    const { addUserToAgency } = await import('../../src/lib/agencies.js'); await addUserToAgency({ agencyId, roleId: roles.care_manager!, name: 'ZZTEST hal', email: mail('hal'), password: PASS }); await addUserToAgency({ agencyId, roleId: roles.agency_admin!, name: 'ZZTEST ivy', email: mail('ivy'), password: PASS }); await real(true); const b = new Browser(); await b.password('hal');
    expect((await b.send('GET', '/api/session/confirm?next=%2Fmembers')).b).toMatchObject({ step: 'add', place: 'ZZTEST Ways Agency', may_add: true, passkeys: true, app_allowed: false, passkey: null, instead: null, one_device: false }); await real(true, { passwordSignIn: true }); expect((await b.send('GET', '/api/session/confirm?next=%2Fmembers')).b.app_allowed).toBe(true);
    await real(true); expect((await b.add(key())).s).toBe(200); expect((await b.send('GET', '/api/session/confirm?next=%2Fmembers')).b.needed).toBe(false); expect((await b.meta()).s).toBe(200);
    // Administrators may be asked for a passkey that stays on one device: a synced one is used first, and then the other is added.
    const ivy = new Browser(); await ivy.password('ivy'); expect((await ivy.add(key(true))).s).toBe(200); await real(true, { adminDeviceKeys: true }); const step = async (x: Browser) => (await x.send('GET', '/api/session/confirm?next=%2F')).b; expect(await step(ivy)).toMatchObject({ step: 'add', one_device: true });
    const again = new Browser(); await again.password('ivy'); expect((await step(again)).step).toBe('use'); await real(false); expect((await again.send('GET', '/api/public/passkeys-at')).b.origin).toBe(new URL(env.WEB_ORIGINS[0]!).origin); expect((await new Browser().send('GET', '/api/session/doors')).s).toBe(401);
  });

  it('stops a password after one hundred wrong tries, until a new one is set', async () => {
    await db.queryAs('sign-in', `insert into auth_event (at, email, user_id, outcome, method) select now() - interval '2 hours' + n * interval '1 second', $1, $2, 'failed', 'password' from generate_series(1, 99) n`, [mail('eve'), ids.eve]); await db.queryAs('sign-in', `update account set updated_at = now() - interval '1 day' where user_id = $1`, [ids.eve]); await db.queryAs('sign-in', `delete from auth_event where user_id = $1 and outcome = 'success'`, [ids.eve]);
    expect((await new Browser().password('eve', 'wrong-one-for-sure-1')).s).toBe(401); expect((await new Browser().password('eve')).b.code).toBe('METHOD_OFF');
    const { closedByTries } = await import('../../src/auth/devices.js'); const wrong = (n: number, ago: string) => db.queryAs('sign-in', `insert into auth_event (at, email, user_id, outcome, method) select now() - $4::interval, $1, $2, 'failed', 'authenticator' from generate_series(1, $3::int)`, [mail('eve'), ids.eve, n, ago]);
    await wrong(9, '1 minute'); expect(await closedByTries(ids.eve!, 'authenticator')).toBe(false); await wrong(1, '1 minute'); expect(await closedByTries(ids.eve!, 'authenticator')).toBe(true); expect(await closedByTries(ids.eve!, 'backup_code')).toBe(false);
    expect(await db.query(`select 1 from audit_log where agency_id = $1 and summary like 'The password stopped working%'`, [agencyId])).toHaveLength(1);
  });

  it('keeps administrators to a passkey of one device, and staff to the United States', async () => {
    await real(true, { adminDeviceKeys: true, usOnly: true }); const us = { 'cf-ipcountry': 'US' }; const away = { 'cf-ipcountry': 'FR' }; expect((await new Browser(away).password('ada')).b.code).toBe('OUTSIDE_US'); expect((await new Browser().password('ada')).b.code).toBe('OUTSIDE_US');
    await db.queryAs('sign-in', `delete from passkey where user_id = $1`, [ids.ada]); const b = new Browser(us); await b.password('ada'); const synced = key(true); expect((await b.add(synced)).s).toBe(200); expect((await b.meta()).b.message).toMatch(/stays on one device/);
    expect((await new Browser(away).passkey(synced)).b.code).toBe('OUTSIDE_US'); const bound = key(); expect((await b.add(bound)).s).toBe(200); expect((await b.meta()).s).toBe(200); const own = new Browser(us); await own.passkey(bound); expect((await own.meta()).s).toBe(200);
  });
  it('asks for the passkey again before a document marked sensitive, a quarter of an hour after sign-in; a demo asks once a day', async () => {
    const { ctxForUser } = await import('../../src/modules/reports/store.js'); const { inAgency } = await import('../../src/db/scope.js'); const engine = await import('../../src/platform/engine.js'); const flo = (await ctxForUser(agencyId, ids.flo!))!;
    const { createDocumentFromBuffer } = await import('../../src/modules/documents/files.js'); const made = async (sensitive: boolean) => inAgency(agencyId, async () => { const d = await createDocumentFromBuffer(flo, Buffer.from('ZZTEST words'), { name: 'zztest.txt', mime: 'text/plain' }); if (sensitive) await engine.updateRecord(flo, 'document', d.id, { sensitive: true }, { system: true, skipHooks: true }); return d.id; });
    const secret = await made(true); const plain = await made(false);
    const older = (hours: number) => db.queryAs('sign-in', `update session set created_at = now() - $2::int * interval '1 hour' where user_id = $1`, [ids.flo, hours]);
    await real(true); const b = new Browser(); await b.password('flo'); await b.add(key()); const open = (id: string) => b.send('GET', `/api/documents/${id}/text?reason=ZZTEST`);
    expect((await open(secret)).s).toBe(200);
    await db.query(`update agency set settings = jsonb_set(settings, '{platform,baaReference}', '"ZZ-1"') where id = $1`, [agencyId]); await older(1); await db.queryAs('sign-in', `delete from signing_ok where user_id = $1`, [ids.flo]); expect((await open(secret)).b.code).toBe('identity_needed'); expect((await open(plain)).s).toBe(200);
    await real(false); expect((await open(secret)).s).toBe(200);
  });
});
