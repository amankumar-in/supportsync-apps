// "Forgot your password?" on the member website, from the request to the new password, with two agencies; and whose website a page before sign-in says it is.
// The email is read from the outbox: nothing is sent. Every person is fictional.
import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL; const OLD = 'violet-Harbor-lamp-1!'; const NEW = 'copper-River-stone-2!';
describe.skipIf(!url)('a new password for a member', () => {
  let app: Awaited<ReturnType<typeof import('../../src/app.js')['buildApp']>>; let db: typeof import('../../src/db/client.js'); let clock: typeof import('../../src/lib/clock.js'); const slug = `zztest-reset-${Date.now()}`; const A = slug; const B = `${slug}-b`; const C = `${slug}-c`;
  const site = 'http://localhost:5183'; let n = 0; const ids: Record<string, string> = {};
  // Each call comes from its own address, so that the limits per address do not decide the test.
  const call = (method: 'GET' | 'POST', path: string, payload?: object, headers: Record<string, string> = {}, ip = `10.1.${n >> 8}.${n++ % 250}`) => app.inject({ method, url: path, remoteAddress: ip, headers: { origin: site, 'x-forwarded-for': ip, ...headers }, ...(payload ? { payload } : {}) });
  const ask = (email: string, back = `/my/new-password?agency=${B}`) => call('POST', '/api/auth/request-password-reset', { email, redirectTo: `${site}${back}` }); const signIn = async (email: string, password: string) => (await call('POST', '/api/auth/sign-in/email', { email, password })).statusCode;
  const mails = (email: string) => db.query<{ agency_id: string; subject: string; body: string }>(`select agency_id, subject, body from outbox_message where kind = 'password_reset' and to_address = $1 order by created_at, id`, [email]); const linkIn = (body: string) => new URL(/https?:\/\/\S+/.exec(body)![0]);
  const open = async (link: URL) => new URL(String((await call('GET', `${link.pathname}${link.search}`)).headers.location)); const save = (token: string | null, newPassword: string, code?: string) => call('POST', '/api/auth/reset-password', { newPassword, token, code });
  /** The code a staff member gives after checking who the person is. */
  const staffCode = async (email: string) => {
    const [user] = await db.query<{ id: string }>(`select id from "user" where email = $1`, [email]); const code = String(100000 + n++);
    await db.query(`insert into portal_recovery (user_id, agency_id, code_hash, channel, created_at, expires_at) values ($1, $2, $3, 'staff', $4, $4::timestamptz + interval '1 hour')`, [user!.id, ids[A], createHash('sha256').update(code).digest('hex'), clock.now()]);
    return code;
  };
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true', WEB_ORIGINS: site });
    db = await import('../../src/db/client.js'); clock = await import('../../src/lib/clock.js'); app = await (await import('../../src/app.js')).buildApp(); const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js');
    for (const [k, name] of [[A, 'ZZTEST First Agency'], [B, 'ZZTEST Second Agency'], [C, 'ZZTEST No Website']] as const) ids[k] = (await createAgency({ name, slug: k })).id; const role = async (k: string) => (await db.query<{ id: string }>(`select id from role where agency_id = $1 and key = 'agency_admin'`, [ids[k]]))[0]!.id;
    // Accounts with a password, as the invitation makes them; only the staff member has a place among the staff.
    for (const [key, lang] of [['mila', 'en'], ['luz', 'es'], ['staff', '']] as const) { const user = await addUserToAgency({ agencyId: ids[A]!, roleId: await role(A), name: `ZZTEST ${key}`, email: `${key}@${slug}.test`, password: OLD }); if (key === 'staff') continue;
      await db.query(`delete from membership where user_id = $1`, [user]); for (const k of key === 'mila' ? [A, B] : [A]) await db.query(`insert into portal_account (agency_id, user_id, kind, lang, created_at) values ($1, $2, 'member', $3, now())`, [ids[k], user, lang]); }
  }, 120_000);
  afterAll(async () => { clock?.setClockOffset(0); await app?.close(); });

  it('answers the same for an address with and without an account, and writes only to the one that has one', async () => {
    const known = await ask(`mila@${slug}.test`); const unknown = await ask(`nobody@${slug}.test`); expect(known.statusCode).toBe(200); expect([unknown.statusCode, unknown.body]).toEqual([known.statusCode, known.body]);
    await expect.poll(async () => (await mails(`mila@${slug}.test`)).length).toBe(1); expect(await mails(`nobody@${slug}.test`)).toEqual([]);
  });
  it('sends the link of the agency they asked at, and says nothing about the person or their care', async () => {
    const [mail] = await mails(`mila@${slug}.test`); expect(mail).toMatchObject({ agency_id: ids[B], subject: 'Your password for ZZTEST Second Agency' }); expect(mail!.body).not.toMatch(/mila|care|health|SupportSync/i);
    const page = await open(linkIn(mail!.body)); expect(`${page.origin}${page.pathname}`).toBe(`${site}/my/new-password`); expect(page.searchParams.get('agency')).toBe(B); expect(page.searchParams.get('token')).toBeTruthy();
  });
  it('holds a new password to the rules, wherever the link’s token stands in the request', async () => {
    const email = `mila@${slug}.test`; const token = (await open(linkIn((await mails(email))[0]!.body))).searchParams.get('token')!; const own = 'zztest-mila-2027-long'; const by = async (path: string, body: object) => { const r = await call('POST', path, body); return [r.statusCode, r.json().code]; };
    expect(await by('/api/auth/reset-password', { newPassword: own, token })).toEqual([400, 'PASSWORD_REFUSED']); expect(await by(`/api/auth/reset-password?token=${token}`, { newPassword: own })).toEqual([400, 'PASSWORD_REFUSED']); expect(await by(`/api/auth/reset-password?token=${token}`, { newPassword: own, token: '' })).toEqual([400, 'PASSWORD_REFUSED']); expect(await signIn(email, OLD)).toBe(200);
  });
  it('changes the password once: the old one and the link stop working, and other devices are signed out', async () => {
    const email = `mila@${slug}.test`; const session = await call('POST', '/api/auth/sign-in/email', { email, password: OLD }); const cookie = [session.headers['set-cookie']].flat().map((c) => String(c).split(';')[0]).join('; '); expect((await call('GET', '/api/portal/me', undefined, { cookie, 'x-agency-id': ids[A]! })).json().signed_in).toBe(true);
    const token = (await open(linkIn((await mails(email))[0]!.body))).searchParams.get('token'); // The link alone changes nothing; a wrong code does not either, and after five the right one is dead too.
    expect((await save(token, NEW)).json().code).toBe('RECOVERY_CODE'); expect(await signIn(email, NEW)).toBe(401);
    const spent = await staffCode(email); for (let i = 0; i < 5; i++) expect((await save(token, NEW, '000000')).statusCode).toBe(400); expect((await save(token, NEW, spent)).statusCode).toBe(400);
    const code = await staffCode(email); expect((await save(token, 'short', code)).statusCode).toBe(400); expect((await save(token, NEW, code)).statusCode).toBe(200);
    expect(await signIn(email, OLD)).toBe(401); expect(await signIn(email, NEW)).toBe(200); expect((await call('GET', '/api/portal/me', undefined, { cookie, 'x-agency-id': ids[A]! })).statusCode).toBe(401);
    expect((await save(token, 'silver-Garden-cloud-3!')).statusCode).toBe(400); expect((await open(linkIn((await mails(email))[0]!.body))).searchParams.get('error')).toBeTruthy();
  });
  it('writes in Spanish to a person who reads Spanish, and only the newest link works', async () => {
    const email = `luz@${slug}.test`; await ask(email, '/my/new-password'); await expect.poll(async () => (await mails(email)).length).toBe(1); await ask(email, '/my/new-password'); await expect.poll(async () => (await mails(email)).length).toBe(2);
    const [first, second] = await mails(email); expect(second).toMatchObject({ agency_id: ids[A], subject: 'Su contraseña de ZZTEST First Agency' }); expect((await open(linkIn(first!.body))).searchParams.get('error')).toBeTruthy(); const page = await open(linkIn(second!.body)); expect(page.searchParams.get('agency')).toBe(A); expect(page.searchParams.get('token')).toBeTruthy();
    // After three in an hour nothing more is sent, and the link they have goes on working.
    await ask(email); await expect.poll(async () => (await mails(email)).length).toBe(3); await ask(email); await new Promise((r) => setTimeout(r, 600)); expect(await mails(email)).toHaveLength(3); const last = linkIn((await mails(email))[2]!.body); expect((await open(last)).searchParams.get('token')).toBeTruthy();
    await db.query(`update verification set expires_at = now() - interval '1 minute' where identifier = $1`, [`reset-password:${last.pathname.split('/').pop()}`]); expect((await open(last)).searchParams.get('error')).toBeTruthy(); expect((await save(last.pathname.split('/').pop()!, NEW)).statusCode).toBe(400); expect(await signIn(email, OLD)).toBe(200);
  });
  it('asks for the second proof wherever the link’s token stands, gives five tries even at once, and ends the passkeys', async () => {
    const LAST = 'marble-Field-kite-4!'; const email = `mila@${slug}.test`; await db.query(`delete from outbox_message where to_address = $1`, [email]); await ask(email, '/my/new-password'); await expect.poll(async () => (await mails(email)).length).toBe(1);
    const token = (await open(linkIn((await mails(email))[0]!.body))).searchParams.get('token')!;
    for (const path of ['/api/auth/reset-password', `/api/auth/reset-password?token=${token}`]) expect((await call('POST', path, { newPassword: LAST, ...(path.includes('?') ? {} : { token }) })).json().code).toBe('RECOVERY_CODE');
    const [user] = await db.query<{ id: string }>(`select id from "user" where email = $1`, [email]);
    const spent = await staffCode(email); const tries = await Promise.all(Array.from({ length: 12 }, () => save(token, LAST, '000000'))); expect(tries.every((r) => r.statusCode === 400 || r.statusCode === 429)).toBe(true);
    const [row] = await db.query<{ attempts: number }>(`select max(attempts)::int as attempts from portal_recovery where user_id = $1`, [user!.id]); expect(row!.attempts).toBeLessThanOrEqual(5);
    expect((await save(token, LAST, spent)).statusCode).toBe(400);
    await db.query(`insert into passkey (id, user_id, public_key, credential_id, counter, device_type, backed_up) values ($1, $2, 'k', $1, 0, 'singleDevice', false)`, [`zz-${slug}`, user!.id]);
    const code = await staffCode(email); expect((await save(token, LAST, code)).statusCode).toBe(200);
    expect(await db.query(`select 1 from passkey where user_id = $1`, [user!.id])).toEqual([]);
  });

  it('leads staff to the staff page, wherever they asked', async () => {
    const email = `staff@${slug}.test`; await ask(email); await expect.poll(async () => (await mails(email)).length).toBe(1); const [mail] = await mails(email); expect(mail!.subject).toBe('Reset your SupportSync password'); expect((await open(linkIn(mail!.body))).pathname).toBe('/reset-password');
  });
  it('says whose website it is, and nothing for a name it does not serve', async () => {
    const face = async (q: string) => (await call('GET', `/api/portal/face${q}`)).json(); expect(await face(`?agency=${B}`)).toEqual({ agency: { slug: B, name: 'ZZTEST Second Agency', phone: null, logo: null, logo_named: false, color: null, quick_exit_url: expect.any(String) } });
    const nothing = { agency: null }; for (const q of [`?agency=${slug}-none`, `?agency=${C}`]) expect(await face(q), q).toEqual(nothing); await db.query(`update agency set status = 'closed' where id = $1`, [ids[B]]); expect(await face(`?agency=${B}`)).toEqual(nothing); await db.query(`update agency set status = 'active' where id = $1`, [ids[B]]);
    let last = 200; for (let i = 0; i < 31; i++) last = (await call('GET', '/api/portal/face?agency=x', undefined, {}, '10.9.9.9')).statusCode; expect(last).toBe(429);
  });
  it('names the agency in every link we send a member', async () => {
    const { messagingSettings } = await import('../../src/modules/messaging/settings.js'); const { memberLink } = await import('../../src/modules/portal/links.js'); const [b] = await db.query<any>(`select * from agency where id = $1`, [ids[B]]); // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(messagingSettings(b).secureLink).toMatch(new RegExp(`/my/messages\\?agency=${B}$`)); expect(memberLink(b, '/bills')).toMatch(new RegExp(`/my/bills\\?agency=${B}$`));
    // No address of the member website is written by hand anywhere else.
    const { readdirSync, readFileSync } = await import('node:fs'); const { join } = await import('node:path'); const files = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(d, e.name)) : [join(d, e.name)]));
    const found = files('src').filter((f) => f.endsWith('.ts') && !/scripts|links\.ts$/.test(f)).filter((f) => /publicBaseUrl\(\)\}\/my\b|WEB_ORIGINS\[0\][^`]*\/my\b/.test(readFileSync(f, 'utf8'))); expect(found).toEqual([]);
  });
});
