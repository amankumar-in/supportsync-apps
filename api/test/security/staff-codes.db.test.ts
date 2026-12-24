// Joining and coming back need a code from an administrator beside the link, and a real agency always signs in with two steps. Every person is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL; const PASS = 'violet-Harbor-lamp-42'; const NEXT = 'amber-Meadow-stone-77'; const LAST = 'quiet-Copper-river-19';

describe.skipIf(!url)('codes for staff', () => {
  let app: Awaited<ReturnType<typeof import('../../src/app.js')['buildApp']>>; let db: typeof import('../../src/db/client.js'); let agencyId: string; let roles: Record<string, string>; let ada: { id: string; cookie: string }; let ip = 1; const at = Date.now(); const mail = (n: string) => `${n}@zztest-codes-${at}.test`;
  const cookieOf = (r: { headers: Record<string, unknown> }) => [r.headers['set-cookie']].flat().map((c) => String(c).split(';')[0]).join('; ');
  const send = async (method: 'GET' | 'POST', path: string, payload?: object, cookie = '') => { const r = await app.inject({ method, url: path, headers: { ...(cookie ? { cookie, 'x-agency-id': agencyId } : {}), 'x-forwarded-for': `10.6.${ip % 200}.${ip++ % 250}` }, ...(payload ? { payload } : {}) }); let b: any = null; try { b = JSON.parse(r.body); } catch { b = r.body; } return { s: r.statusCode, b, r }; };
  const signIn = (email: string, password: string) => send('POST', '/api/auth/sign-in/email', { email, password });

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); await (await import('../../src/db/migrate.js')).runMigrations(); const { syncObjectTables } = await import('../../src/platform/ddl.js'); await syncObjectTables();
    app = await (await import('../../src/app.js')).buildApp({ logger: false }); await syncObjectTables(); const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js');
    const agency = await createAgency({ name: 'ZZTEST Codes Agency', slug: `zztest-codes-${at}`, timezone: 'America/Los_Angeles' }); agencyId = agency.id; roles = agency.roles as Record<string, string>;
    const id = await addUserToAgency({ agencyId, roleId: roles.agency_admin!, name: 'ZZTEST Ada Admin', email: mail('ada'), password: PASS }); ada = { id, cookie: cookieOf((await signIn(mail('ada'), PASS)).r) };
  }, 120_000);
  afterAll(async () => { await app?.close(); await db?.pool.end().catch(() => undefined); });

  it('activates nothing with the link alone, and works once with the code', async () => {
    const made = await send('POST', '/api/workforce/staff', { name: 'ZZTEST Nia New', email: mail('nia'), roleId: roles.care_manager }, ada.cookie); expect(made.s, JSON.stringify(made.b)).toBe(201); expect(made.b.code).toMatch(/^\d{6}$/);
    const [email] = await db.query<{ body: string }>(`select body from outbox_message where agency_id = $1 and kind = 'staff_invitation'`, [agencyId]); expect(email!.body).toContain(made.b.token); expect(email!.body).not.toContain(made.b.code);
    const join = (code?: string) => send('POST', `/api/invitations/${made.b.token}/accept`, { name: 'ZZTEST Nia New', password: PASS, ...(code ? { code } : {}) }); const wrong = made.b.code === '000000' ? '000001' : '000000';
    expect((await join()).s).toBe(400); expect((await join(wrong)).b.message).toMatch(/did not work/); expect((await signIn(mail('nia'), PASS)).s).not.toBe(200);
    const again = await send('POST', `/api/workforce/staff/${made.b.user_id}/enrollment-code`, {}, ada.cookie); expect(again.s, JSON.stringify(again.b)).toBe(201); if (again.b.code !== made.b.code) expect((await join(made.b.code)).s).toBe(400);
    expect((await join(again.b.code)).s).toBe(200); expect((await signIn(mail('nia'), PASS)).s).toBe(200); expect((await join(again.b.code)).s).toBe(404);
  });

  it('refuses a new password with the emailed link alone, and takes a code given after an identity check', async () => {
    const [m] = await db.query<{ id: string; user_id: string }>(`select m.id, m.user_id from membership m join "user" u on u.id = m.user_id where u.email = $1`, [mail('nia')]); const reset = (body: object) => send('POST', `/api/setup/users/${m!.id}/reset-password`, body, ada.cookie);
    expect((await reset({})).s).toBe(400); const given = await reset({ identityCheck: 'in_person' }); expect(given.s, JSON.stringify(given.b)).toBe(200); expect(given.b.code).toMatch(/^\d{6}$/);
    let token = ''; await expect.poll(async () => { const [r] = await db.queryAs<{ identifier: string }>('sign-in', `select identifier from verification where value = $1 and identifier like 'reset-password:%'`, [m!.user_id]); token = r?.identifier.split(':')[1] ?? ''; return token; }).not.toBe('');
    expect((await send('POST', '/api/portal/recovery/start', { token })).b).toMatchObject({ code_needed: true, app: false });
    expect((await send('POST', '/api/auth/reset-password', { newPassword: NEXT, token })).s).toBe(400); expect((await signIn(mail('nia'), NEXT)).s).not.toBe(200);
    const done = await send('POST', '/api/auth/reset-password', { newPassword: NEXT, token, code: given.b.code }); expect(done.s, JSON.stringify(done.b)).toBe(200); expect((await signIn(mail('nia'), NEXT)).s).toBe(200);
    await expect.poll(async () => (await db.query(`select 1 from outbox_message where agency_id = $1 and kind = 'staff_security' and subject = 'Your password was changed' and "to" = $2`, [agencyId, mail('nia')])).length).toBe(1);
    const [self] = await db.query<{ id: string }>(`select id from membership where user_id = $1`, [ada.id]); expect((await send('POST', `/api/setup/users/${self!.id}/reset-password`, { identityCheck: 'in_person' }, ada.cookie)).b.message).toMatch(/Another administrator/);
  });

  it('takes the code of the authenticator app, and never an old one', async () => {
    const cookie = cookieOf((await signIn(mail('nia'), NEXT)).r); const on = await send('POST', '/api/auth/two-factor/enable', { password: NEXT }, cookie); expect(on.s, JSON.stringify(on.b)).toBe(200); const { createOTP } = await import('@better-auth/utils/otp'); const { base32 } = await import('@better-auth/utils/base32');
    const secret = new TextDecoder().decode(base32.decode(new URL(on.b.totpURI).searchParams.get('secret')!)); const now = () => createOTP(secret, { period: 30, digits: 6 }).totp(); expect((await send('POST', '/api/auth/two-factor/verify-totp', { code: await now() }, cookie)).s).toBe(200);
    await send('POST', '/api/auth/request-password-reset', { email: mail('nia'), redirectTo: '/reset-password' }); const [u] = await db.query<{ id: string }>(`select id from "user" where email = $1`, [mail('nia')]);
    let token = ''; await expect.poll(async () => { const [r] = await db.queryAs<{ identifier: string }>('sign-in', `select identifier from verification where value = $1 and identifier like 'reset-password:%'`, [u!.id]); token = r?.identifier.split(':')[1] ?? ''; return token; }).not.toBe('');
    const good = await now(); const save = (code: string) => send('POST', '/api/auth/reset-password', { newPassword: LAST, token, code }); expect((await save(good === '123456' ? '654321' : '123456')).s).toBe(400); const r = await save(await now()); expect(r.s, JSON.stringify(r.b)).toBe(200);
    expect((await signIn(mail('nia'), LAST)).b.twoFactorRedirect).toBe(true);
  });

  it('asks everybody at a real agency for two steps, whatever its settings say', async () => {
    await db.query(`update agency set settings = jsonb_set(jsonb_set(coalesce(settings, '{}'), '{platform}', '{"kind":"production"}'), '{security}', '{"requireTwoStep":"off"}') where id = $1`, [agencyId]);
    const r = await send('GET', '/api/setup/roles', undefined, ada.cookie); expect(r.b.code, JSON.stringify(r.b)).toBe('two_step_required');
  });
});
