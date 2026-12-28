// A new care manager is not cleared until what the agency requires is on file, and until then is given no members and opens none
// (WORK-035 to 043, 080). Every person is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('clearance to work with members', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let agencyId: string; let admin: any; let hr: any; let cm: any; let today: string;
  let act: (name: string, input: unknown, as?: any) => Promise<any>; let ctxOf: (id: string) => Promise<any>; let clearance: typeof import('../../src/modules/workforce/clearance.js');
  const addDays = (d: string, k: number) => new Date(Date.parse(`${d}T12:00:00Z`) + k * 86_400_000).toISOString().slice(0, 10);

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); await (await import('../../src/db/migrate.js')).runMigrations(); await (await (await import('../../src/app.js')).buildApp()).close();
    engine = await import('../../src/platform/engine.js'); clearance = await import('../../src/modules/workforce/clearance.js');
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const { ctxForUser } = await import('../../src/modules/reports/store.js'); const slug = `zztest-clear-${Date.now()}`;
    const agency = await createAgency({ name: 'ZZTEST Clearance', slug, timezone: 'America/Los_Angeles' }); agencyId = agency.id; ctxOf = async (id) => ctxForUser(agencyId, id);
    const user = async (role: string, name: string) => ctxOf(await addUserToAgency({ agencyId, roleId: agency.roles[role]!, name, email: `${name.split(' ')[0]!.toLowerCase()}@${slug}.test`, password: 'Test-password-4821!' }));
    admin = await user('agency_admin', 'Avery Admin'); hr = await user('agency_admin', 'Harper Records'); cm = await user('care_manager', 'Casey New');
    const { runAction } = await import('../../src/platform/actions.js'); act = (name, input, as = admin) => runAction(as, name, input); today = (await import('../../src/lib/agency-date.js')).agencyToday(admin);
  }, 180_000);
  afterAll(async () => { await db?.pool.end(); });

  const mine = async () => (await clearance.clearanceFor(agencyId, [cm.user.id])).get(cm.user.id)!;

  it('counts a missing item as not cleared, and changes nothing until the agency enforces it', async () => {
    const c = await mine(); expect(c.cleared).toBe(false); expect(c.missing.map((i) => i.key)).toEqual(['background', 'fingerprint', 'tb', 'oig', 'sam', 'medi_cal', 'hipaa', 'confidentiality']);
    expect((await ctxOf(cm.user.id)).can('member.view')).toBe(true);
    await expect(act('set_clearance_rules', { on: true, roles: ['care_manager', 'agency_admin'], modes: {} })).rejects.toThrow(/Your own role/);
    await act('set_clearance_rules', { on: true, roles: ['care_manager'], modes: { fingerprint: 'warn' } }); admin = await ctxOf(admin.user.id); hr = await ctxOf(hr.user.id);
  });

  it('then closes member records and assignment to the person, and names the health item only to HR', async () => {
    const after = await ctxOf(cm.user.id); expect(after.can('member.view')).toBe(false); expect(after.can('episode.view')).toBe(false); expect(after.can('staff_credential.create')).toBe(true);
    const { assertAssignable } = await import('../../src/modules/workforce/checks.js'); await expect(assertAssignable(agencyId, cm.user.id)).rejects.toThrow(/cannot be assigned members.*a health requirement/s);
    const seen = await act('get_staff_clearance', { user_id: cm.user.id }, { ...hr, can: (p: string) => p !== 'workforce.hr' && hr.can(p) }); expect(JSON.stringify(seen)).not.toContain('TB test');
  });

  it('clears the person when each item is on file and verified, and an override needs someone else and an end date', async () => {
    const put = (object: string, data: Record<string, unknown>) => engine.createRecord(admin, object, data, { system: true, skipHooks: true, incomplete: true });
    const credential = (type: string, more: Record<string, unknown> = {}) => put('staff_credential', { subject: 'staff', user_id: cm.user.id, type, name: type, verification_status: 'verified', ...more });
    await credential('background_check', { cleared_to_start: true }); await credential('tb_test', { expiry_date: addDays(today, 40) }); await credential('confidentiality_agreement');
    for (const list of ['oig_leie', 'sam']) await put('exclusion_screening', { user_id: cm.user.id, list, checked_on: today, result: 'clear' });
    const course = await put('training_course', { title: 'ZZTEST Privacy', category: 'hipaa_privacy_and_security', status: 'active' });
    await put('training_completion', { user_id: cm.user.id, course_id: course.id, completed_on: today, status: 'verified' });
    expect((await mine()).missing.map((i) => i.key)).toEqual(['medi_cal']);
    await expect(engine.createRecord(cm, 'clearance_override', { user_id: cm.user.id, item: 'medi_cal', reason: 'ZZTEST', ends_on: today })).rejects.toThrow();
    await expect(engine.createRecord(admin, 'clearance_override', { user_id: cm.user.id, item: 'medi_cal', reason: 'ZZTEST', ends_on: addDays(today, -1) })).rejects.toThrow(/end date/);
    await engine.createRecord(admin, 'clearance_override', { user_id: cm.user.id, item: 'medi_cal', reason: 'ZZTEST list site down', ends_on: addDays(today, 3) });
    expect(await mine()).toMatchObject({ cleared: true }); expect((await ctxOf(cm.user.id)).can('member.view')).toBe(true);
  });

  it('makes a task for a person when a list shows a possible match', async () => {
    await engine.createRecord(admin, 'exclusion_screening', { user_id: cm.user.id, list: 'oig_leie', result: 'possible_match' });
    await expect.poll(async () => (await db.query(`select 1 from o_task where agency_id = $1 and source_key like 'exclusion:%'`, [agencyId])).length).toBe(1);
    expect((await mine()).missing.map((i) => i.why)).toEqual(['Possible match, waiting for review']);
  });

  it('goes by the newest check at an agency without the hiring checks, also when an older match was never settled', async () => {
    const other = await ctxOf(await (await import('../../src/lib/agencies.js')).addUserToAgency({ agencyId, roleId: (await db.query<any>(`select id from role where agency_id = $1 and key = 'care_manager'`, [agencyId]))[0]!.id, name: 'Dana Earlier', email: `dana@${agencyId}.test`, password: 'Test-password-4821!' }));
    const put = (result: string, checked_on: string) => engine.createRecord(admin, 'exclusion_screening', { user_id: other.user.id, list: 'oig_leie', result, checked_on }, { system: true, skipHooks: true, incomplete: true }); const oig = async () => (await clearance.clearanceFor(agencyId, [other.user.id])).get(other.user.id)!.missing.find((m) => m.key === 'oig');
    await put('possible_match', addDays(today, -40)); expect((await oig())!.why).toMatch(/Possible match/); await put('clear', addDays(today, -5)); expect(await oig()).toBeUndefined();
  });

  it('takes over an approved calendar entry that names no approver, without naming one', async () => {
    const day = addDays(today, 3);
    await engine.createRecord(admin, 'calendar_event', { kind: 'out_of_office', staff_id: cm.user.id, title: 'Time off', time_off_type: 'vacation', all_day: true, start_date: day, end_date: day, start_at: `${day}T08:00:00Z`, end_at: `${day}T20:00:00Z`, approval_status: 'approved' }, { system: true, skipHooks: true, incomplete: true });
    await (await import('../../src/modules/workforce/time-off.js')).adoptTimeOff();
    expect(await db.query(`select status, decided_by, decision_note from o_time_off_request where agency_id = $1 and user_id = $2`, [agencyId, cm.user.id])).toEqual([{ status: 'approved', decided_by: null, decision_note: 'Taken over from the calendar' }]);
  });
});
