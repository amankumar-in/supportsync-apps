// A texted code after a member's password, where the agency turns it on (PORT-027). Nothing is sent: the words are
// caught on their way to the text sender. Every person is made up.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const codes: string[] = [];
vi.mock('../../src/modules/messaging/send.js', async (real) => ({ ...await real<object>(), sendToPerson: vi.fn(async (input: { words?: { en: string }; ask?: boolean }) => {
  const code = /\b(\d{6})\b/.exec(input.words?.en ?? '')?.[1]; if (code && code !== '000000') codes.push(code);
  return { sent: true, checks: [], reasons: [], channel: 'sms' };
}) }));

const url = process.env.TEST_DATABASE_URL; const PASS = 'violet-Harbor-lamp-42';
describe.skipIf(!url)('a second step after the password', () => {
  let app: Awaited<ReturnType<typeof import('../../src/app.js')['buildApp']>>; let db: typeof import('../../src/db/client.js'); let n = 0;
  const stamp = Date.now(); const email = `second.${stamp}@example.invalid`; let agencyId = ''; let memberId = '';
  const post = async (path: string, payload: object, cookie = '', more: Record<string, string> = {}) => {
    const r = await app.inject({ method: 'POST', url: path, payload, headers: { cookie, origin: 'http://localhost:3100', 'x-forwarded-for': `10.9.0.${++n % 250}`, ...more } });
    const set = [r.headers['set-cookie']].flat().filter(Boolean).map(String);
    return { s: r.statusCode, b: (r.body ? r.json() : {}) as { twoFactorRedirect?: boolean; path?: string; code?: string }, cookies: set.map((c) => c.split(';')[0]!).filter((c) => !c.endsWith('=')) };
  };
  const signIn = (cookie = '') => post('/api/auth/sign-in/email', { email, password: PASS }, cookie);
  const agencySays = (portal: object) => db.query(`update agency set settings = jsonb_set(coalesce(settings, '{}'), '{portal}', coalesce(settings->'portal', '{}') || $2::jsonb) where id = $1`, [agencyId, JSON.stringify(portal)]);

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); const { syncObjectTables } = await import('../../src/platform/ddl.js'); await syncObjectTables(); app = await (await import('../../src/app.js')).buildApp({ logger: false }); await syncObjectTables();
    const engine = await import('../../src/platform/engine.js'); const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js');
    const slug = `zztest-second-${stamp}`; const agency = await createAgency({ name: 'ZZTEST Second Step', slug, timezone: 'America/Los_Angeles' }); agencyId = agency.id;
    await addUserToAgency({ agencyId, roleId: agency.roles.agency_admin!, name: 'Avery Quill', email: `staff@${slug}.test`, password: PASS });
    const staff = await post('/api/auth/sign-in/email', { email: `staff@${slug}.test`, password: PASS });
    const sys = await (await import('../../src/modules/workflow/store.js')).systemCtx(agencyId);
    memberId = (await engine.createRecord(sys, 'member', { first_name: 'ZZTEST', last_name: 'Secondstep', date_of_birth: '1980-01-31', email, phone: '805-555-0162', status: 'active' }, { system: true })).id;
    const made = await post(`/api/members/${memberId}/portal/invites`, { kind: 'link', identity_method: 'known_to_staff', email, send: false }, staff.cookies.join('; '), { 'x-agency-id': agencyId }); expect(made.s, JSON.stringify(made.b)).toBe(201);
    const accepted = await post(`/api/portal/invite/${made.b.path!.split('/').pop()!.split('?')[0]!}`, { password: PASS, accept_terms: true, date_of_birth: '1980-01-31', code: made.b.code }); expect(accepted.s, JSON.stringify(accepted.b)).toBe(200);
  }, 180_000);
  afterAll(async () => { await app?.close(); await db?.pool.end().catch(() => undefined); });

  it('asks only where the agency turned it on, remembers a device for the agency’s days, and never during a safety hold', async () => {
    expect((await signIn()).b.twoFactorRedirect).toBeUndefined();
    await agencySays({ second_step: true, remember_days: 7 });
    const first = await signIn(); expect(first.b.twoFactorRedirect).toBe(true);
    const step = first.cookies.join('; ');
    expect((await post('/api/auth/two-factor/send-otp', {}, step)).s).toBe(200);
    await expect.poll(() => codes.length).toBeGreaterThan(0);
    expect((await post('/api/auth/two-factor/verify-otp', { code: codes.at(-1) === '111111' ? '222222' : '111111' }, step)).s).toBeGreaterThanOrEqual(400);
    const done = await post('/api/auth/two-factor/verify-otp', { code: codes.at(-1) }, step, { 'x-remember-device': '1' });
    expect(done.s, JSON.stringify(done.b)).toBe(200);
    const device = done.cookies.filter((c) => c.startsWith('ss_remember=')).join('; '); expect(device).not.toBe('');
    expect((await signIn(device)).b.twoFactorRedirect).toBeUndefined();
    // Another device is still asked, and so is this one once the agency stops remembering.
    expect((await signIn()).b.twoFactorRedirect).toBe(true);
    await agencySays({ remember_days: 0 });
    expect((await signIn(device)).b.twoFactorRedirect).toBe(true);
    await db.query(`update o_member set safety_hold = true where id = $1`, [memberId]);
    expect((await signIn(device)).b.twoFactorRedirect).toBeUndefined();
  });
});
