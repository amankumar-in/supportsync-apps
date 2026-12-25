// Password rules, lockout, expiry, access hours and emergency access, through the real server. Every person is fictional.
import { createHash } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AccessHours } from '../../src/auth/access-hours.js';

const url = process.env.TEST_DATABASE_URL;
const LA = 'America/Los_Angeles'; const PASS = 'violet-Harbor-lamp-42';

describe.skipIf(!url)('sign-in rules and emergency access', () => {
  let app: Awaited<ReturnType<typeof import('../../src/app.js')['buildApp']>>; let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let clock: typeof import('../../src/lib/clock.js'); let words: typeof import('../../src/auth/passwords.js');
  let agencyId: string; let slug: string; let ip = 1;
  type Who = { id: string; email: string; cookie: string }; const people: Record<string, Who> = {};
  const signIn = (email: string, password = PASS) => app.inject({ method: 'POST', url: '/api/auth/sign-in/email', headers: { 'x-forwarded-for': `10.1.0.${ip++ % 250}` }, payload: { email, password } });
  const cookieOf = (r: { headers: Record<string, unknown> }) => [r.headers['set-cookie']].flat().map((c) => String(c).split(';')[0]).join('; ');
  const call = async (who: string, method: 'GET' | 'POST' | 'PUT', path: string, payload?: unknown) => { const r = await app.inject({ method, url: path, headers: { cookie: people[who]!.cookie, 'x-agency-id': agencyId, 'x-forwarded-for': `10.2.0.${ip++ % 250}` }, ...(payload === undefined ? {} : { payload: payload as object }) }); return { s: r.statusCode, b: r.body ? JSON.parse(r.body) : null }; };
  const act = (who: string, name: string, input: object = {}) => call(who, 'POST', `/api/actions/${name}`, input);
  const policy = async (values: object) => { const r = await call('admin', 'PUT', '/api/admin/security', values); expect(r.s).toBe(200); };
  const setNow = (iso: string | null) => clock.setClockOffset(iso ? new Date(iso).getTime() - Date.now() : 0);

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); clock = await import('../../src/lib/clock.js'); words = await import('../../src/auth/passwords.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); const { syncObjectTables } = await import('../../src/platform/ddl.js'); await syncObjectTables();
    app = await (await import('../../src/app.js')).buildApp({ logger: false }); await syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); slug = `zztest-sign-${Date.now()}`;
    const agency = await createAgency({ name: 'ZZTEST Sign Agency', slug, timezone: LA }); agencyId = agency.id;
    for (const [key, name, role] of [['admin', 'Avery Quill', 'agency_admin'], ['ana', 'Ana Ortiz', 'care_manager'], ['sam', 'Sam Boss', 'supervisor'], ['tia', 'Tia Trainee', 'trainee'], ['lou', 'Lou Lock', 'care_manager']] as const) {
      const email = `${key}@${slug}.test`; const id = await addUserToAgency({ agencyId, roleId: agency.roles[role]!, name, email, password: PASS });
      people[key] = { id, email, cookie: cookieOf(await signIn(email)) };
    }
    await db.query(`update membership set preferences = preferences where agency_id = $1`, [agencyId]);
  }, 120_000);
  beforeEach(() => setNow(null));
  afterAll(async () => { clock?.setClockOffset(0); await app?.close(); await db?.pool.end().catch(() => undefined); });

  const nine = { from: '09:00', to: '17:00' };
  it('stores only what was changed, and leaves what nobody touched alone', async () => {
    const stored = async () => (await db.query<{ s: Record<string, unknown> | null }>(`select settings->'security' as s from agency where id = $1`, [agencyId]))[0]!.s ?? {};
    const shown = (await call('admin', 'GET', '/api/admin/security')).b.policy; const before = await stored();
    await policy({ ...shown, lockoutMinutes: shown.lockoutMinutes + 5 }); // the page sends every value it shows
    expect(await stored()).toEqual({ ...before, lockoutMinutes: shown.lockoutMinutes + 5 });
    await policy({ lockoutMinutes: shown.lockoutMinutes });
  });
  const hours = (days: AccessHours['days']): AccessHours => ({ mode: 'reason', days, exemptRoles: [], exemptUsers: [] });
  it('uses the agency’s day and time, and carries a night shift past midnight', async () => {
    const { insideHours } = await import('../../src/auth/access-hours.js');
    const week = hours([null, nine, nine, nine, nine, { from: '20:00', to: '06:00' }, null]);
    expect(insideHours(week, LA, new Date('2027-05-03T16:00:00Z'))).toBe(true); // Monday 9:00
    expect(insideHours(week, LA, new Date('2027-05-04T00:00:00Z'))).toBe(false); // Monday 17:00
    expect(insideHours(week, LA, new Date('2027-05-02T19:00:00Z'))).toBe(false); // Sunday
    expect(insideHours(week, LA, new Date('2027-05-08T12:59:00Z'))).toBe(true); // Saturday 5:59, from Friday night
    expect(insideHours(week, LA, new Date('2027-05-08T13:00:00Z'))).toBe(false); // Saturday 6:00
  });

  it('refuses a short, personal, breached or earlier password and says why', async () => {
    const who = { userId: people.lou!.id };
    expect(await words.passwordProblem('short', who)).toBe('Use at least 12 characters.');
    expect(await words.passwordProblem('Avery-likes-boats', { name: 'Avery Quill', email: 'q@x.test' })).toContain('without your name');
    const sha = createHash('sha1').update('correct-horse-9912').digest('hex').toUpperCase(); let asked = '';
    const list = (async (u: string) => { asked = String(u); return new Response(`${sha.slice(5)}:12\nABC:0`); }) as unknown as typeof fetch;
    expect(await words.passwordProblem('correct-horse-9912', who, { fetcher: list })).toContain('data breach'); expect(asked.endsWith(sha.slice(0, 5))).toBe(true);
    expect(await words.passwordProblem('correct-horse-9912', who, { fetcher: (async () => { throw new Error('offline'); }) as unknown as typeof fetch })).toBeNull();
    const change = (from: string, to: string) => call('lou', 'POST', '/api/auth/change-password', { currentPassword: from, newPassword: to });
    expect((await change(PASS, PASS)).b.message).toContain('different from your current one');
    expect((await change(PASS, 'amber-Window-tree-77')).s).toBe(200);
    const back = await change('amber-Window-tree-77', PASS); expect(back.s).toBe(400); expect(back.b.message).toContain('last 4 passwords');
  });

  it('locks a sign-in after repeated failures, lets an administrator unlock it, and shows both', async () => {
    await policy({ lockoutAttempts: 3, lockoutMinutes: 15 }); const email = people.lou!.email; const good = 'amber-Window-tree-77';
    for (let i = 0; i < 3; i++) expect((await signIn(email, 'wrong-wrong-wrong')).statusCode).toBe(401);
    const held = await signIn(email, good); expect(held.statusCode).toBe(403); expect(held.json().message).toMatch(/Too many failed attempts\. Try again in 1[45] minutes/);
    const row = (await call('admin', 'GET', '/api/admin/security')).b.people.find((p: any) => p.id === people.lou!.id); expect(row.locked_until).toBeTruthy(); expect(row.email).toBeUndefined();
    expect((await act('ana', 'unlock_user', { user_id: people.lou!.id })).s).toBe(403);
    expect((await act('admin', 'unlock_user', { user_id: people.lou!.id })).s).toBe(200); expect((await signIn(email, good)).statusCode).toBe(200);
    expect((await call('admin', 'GET', `/api/admin/sign-ins?userId=${people.lou!.id}`)).b.events.map((e: any) => e.outcome)).toEqual(expect.arrayContaining(['locked', 'unlocked', 'failed', 'success']));
    for (let i = 0; i < 10; i++) await signIn('nobody@zztest.test', 'wrong-wrong-wrong'); expect((await signIn('nobody@zztest.test', 'wrong-wrong-wrong')).statusCode).toBe(403);
  });

  it('expires passwords only after the reminder period, then asks for a new one', async () => {
    await policy({ passwordExpiryDays: 30 }); await db.query(`update account set updated_at = updated_at - interval '90 days' where user_id = $1`, [people.ana!.id]); words.forgetPasswordExpiry();
    expect((await call('ana', 'GET', '/api/permissions/catalog')).s).toBe(200); expect((await call('ana', 'GET', '/api/me/sign-in')).b.password_expires_on).toMatch(/^\d{4}-/);
    const { passwordReminders } = await import('../../src/modules/security/sign-in.js'); const [agency] = await db.query<any>(`select * from agency where id = $1`, [agencyId]);
    expect(await passwordReminders(agency)).toBe(1); expect(await passwordReminders(agency)).toBe(0);
    await db.query(`update agency set settings = jsonb_set(settings, '{security,passwordExpirySince}', '"2020-01-01T00:00:00.000Z"') where id = $1`, [agencyId]); words.forgetPasswordExpiry();
    const r = await call('ana', 'GET', '/api/permissions/catalog'); expect(r.s).toBe(403); expect(r.b.code).toBe('password_expired');
    expect((await call('ana', 'POST', '/api/auth/change-password', { currentPassword: PASS, newPassword: 'cobalt-River-stone-18' })).s).toBe(200); expect((await call('ana', 'GET', '/api/permissions/catalog')).s).toBe(200);
    await policy({ passwordExpiryDays: null });
  });

  it('asks for a reason outside the agency’s hours, or refuses, and never holds an administrator', async () => {
    const closed = { mode: 'reason', days: [null, null, null, null, null, null, null], exemptRoles: [], exemptUsers: [] };
    expect((await call('admin', 'PUT', '/api/admin/security', { accessHours: closed })).s).toBe(400);
    const day = (new Date(new Date().toLocaleString('en-US', { timeZone: LA })).getDay() + 3) % 7; const days = closed.days.map((_, i) => (i === day ? { from: '09:00', to: '10:00' } : null));
    await policy({ accessHours: { ...closed, days, mode: 'block' } });
    expect((await call('admin', 'GET', '/api/permissions/catalog')).s).toBe(200); const r = await call('ana', 'GET', '/api/permissions/catalog'); expect([r.s, r.b.code]).toEqual([403, 'outside_hours']);
    expect((await call('ana', 'GET', '/api/me/access-hours')).b).toMatchObject({ allowed: false, mode: 'block', today: null }); expect((await act('ana', 'start_after_hours_access', { reason: 'Member in crisis' })).s).toBe(400);
    await policy({ accessHours: { ...closed, days, exemptUsers: [people.sam!.id] } }); expect((await call('sam', 'GET', '/api/permissions/catalog')).s).toBe(200);
    expect((await act('ana', 'start_after_hours_access', { reason: 'Member in crisis' })).s).toBe(200); expect((await call('ana', 'GET', '/api/permissions/catalog')).s).toBe(200);
    expect((await act('admin', 'list_after_hours_access')).b.uses[0]).toMatchObject({ user_name: 'Ana Ortiz', reason: 'Member in crisis' });
    await policy({ accessHours: null });
  });

  it('opens one member in an emergency for the person who asked, for a day, and has it reviewed', async () => {
    const { systemCtx } = await import('../../src/modules/workflow/store.js'); const system = await systemCtx(agencyId);
    const make = (last: string) => engine.createRecord(system, 'member', { first_name: 'ZZTEST', last_name: last, date_of_birth: '1980-01-01', owner_id: people.sam!.id }, { system: true });
    const omar = await make('Bell'); const other = await make('Vance');
    const note = await engine.createRecord(system, 'allergy', { member_id: omar.id, allergen: 'Penicillin', owner_id: people.sam!.id }, { system: true }).catch(() => null);
    expect((await call('ana', 'GET', `/api/o/member/${omar.id}`)).s).toBe(404);
    expect((await act('tia', 'find_emergency_member', { last_name: 'Bell', date_of_birth: '1980-01-01' })).s).toBe(403); expect((await act('ana', 'find_emergency_member', { last_name: 'Bell' })).b.fields[0].path).toBe('date_of_birth');
    expect((await act('ana', 'find_emergency_member', { last_name: 'Bel', date_of_birth: '1980-01-01' })).b.members).toEqual([]);
    expect((await act('ana', 'find_emergency_member', { last_name: 'bell', date_of_birth: '1980-01-01' })).b.members[0]).toMatchObject({ id: omar.id, already_open: false });
    const reason = (await engine.picklistOptions(agencyId, 'emergency_access_reason'))[0]!.value; const started = await act('ana', 'start_emergency_access', { member_id: omar.id, reason, details: 'Omar called and is unsafe at home' }); expect(started.s).toBe(200);
    expect((await call('ana', 'GET', `/api/o/member/${omar.id}`)).s).toBe(200); expect((await call('ana', 'GET', `/api/o/member/${other.id}`)).s).toBe(404); expect((await call('lou', 'GET', `/api/o/member/${omar.id}`)).s).not.toBe(200);
    if (note) expect((await call('ana', 'GET', `/api/o/allergy/${note.id}`)).s).toBe(200);
    expect((await act('sam', 'start_emergency_access', { member_id: omar.id, reason, details: 'Not needed for a supervisor' })).s).toBe(409);
    const id = started.b.access.id; expect((await db.query(`select 1 from o_task where agency_id = $1 and source_key = $2`, [agencyId, `emergency_access:${id}:review`])).length).toBe(1);
    expect((await act('ana', 'review_emergency_access', { access_id: id, outcome: 'appropriate' })).s).toBe(403);
    const row = (await act('sam', 'list_emergency_access', { status: 'to_review' })).b.uses[0]; expect(row).toMatchObject({ id, open: true, member_name: 'ZZTEST Bell' }); expect(row.opened).toBeGreaterThan(0);
    expect((await act('sam', 'review_emergency_access', { access_id: id, outcome: 'not_appropriate' })).b.fields[0].path).toBe('note');
    expect((await act('sam', 'review_emergency_access', { access_id: id, outcome: 'not_appropriate', note: 'The care team was in the office' })).s).toBe(200); expect((await call('ana', 'GET', `/api/o/member/${omar.id}`)).s).toBe(404);
    const again = (await act('ana', 'start_emergency_access', { member_id: omar.id, reason, details: 'Second call from the member' })).b.access.id; await db.query(`update emergency_access set expires_at = now() - interval '1 day' where id = $1`, [again]);
    expect((await call('ana', 'GET', `/api/o/member/${omar.id}`)).s).toBe(404);
    const role = (await engine.picklistOptions(agencyId, 'care_team_role'))[0]!.value; expect((await act('sam', 'review_emergency_access', { access_id: again, outcome: 'add_to_team', team_role: role })).s).toBe(200); expect((await call('ana', 'GET', `/api/o/member/${omar.id}`)).s).toBe(200);
  });
});
