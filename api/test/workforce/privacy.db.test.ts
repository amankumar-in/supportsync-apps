// What decides about privacy in Staff: HR-only documents, the auditor's register, and no note before a member was told (WORK-011, 053, 150, 154).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('workforce: who reads staff records, and a trainee’s disclosure', () => {
  let db: typeof import('../../src/db/client.js');
  let engine: typeof import('../../src/platform/engine.js');
  let people: typeof import('../../src/modules/workforce/service.js');
  let checks: typeof import('../../src/modules/workforce/checks.js');
  let work: typeof import('../../src/modules/workforce/work.js');
  let settingsOf: typeof import('../../src/modules/workforce/settings.js');
  let audit: Ctx; let admin: Ctx; let sam: Ctx; let cara: Ctx; let tia: Ctx;
  const error = async (run: () => Promise<unknown>) => { try { await run(); } catch (e) { return e as { statusCode?: number; message: string }; } throw new Error('expected an error'); };
  let today = '';
  const plus = (days: number) => new Date(Date.parse(`${today}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true', PUBLIC_WEB_URL: 'https://app.example.test', CALENDAR_TOKEN_KEY: 'zztest-only-calendar-token-key-0123456789' });
    await import('../../src/objects/index.js');
    db = await import('../../src/db/client.js');
    engine = await import('../../src/platform/engine.js');
    const { runMigrations } = await import('../../src/db/migrate.js');
    const { syncObjectTables } = await import('../../src/platform/ddl.js');
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js');
    people = await import('../../src/modules/workforce/service.js');
    checks = await import('../../src/modules/workforce/checks.js');
    work = await import('../../src/modules/workforce/work.js');
    settingsOf = await import('../../src/modules/workforce/settings.js');
    await import('../../src/modules/workforce/routes-people.js');
    await runMigrations(); await syncObjectTables();
    const slug = `zztest-wp-${Date.now()}`;
    const agency = await createAgency({ name: 'ZZTEST Staff Privacy Agency', slug, timezone: 'America/Los_Angeles' });
    const [row] = await db.query<Ctx['agency']>(`select * from agency where id = $1`, [agency.id]);
    const person = async (name: string, roleKey: string): Promise<Ctx> => {
      const id = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles[roleKey]!, name, email: `${name.split(' ')[0]!.toLowerCase()}@${slug}.test`, password: 'violet-Harbor-lamp-1!' });
      const [role] = await db.query<{ permissions: string[] }>(`select permissions from role where id = $1`, [agency.roles[roleKey]]);
      const [m] = await db.query<{ id: string }>(`select id from membership where agency_id = $1 and user_id = $2`, [agency.id, id]);
      const permissions = new Set(role!.permissions);
      return { user: { id, name, email: `${id}@x.test` }, agency: row!, membership: { id: m!.id, role_id: agency.roles[roleKey]!, team_id: null, title: null, credentials: null, preferences: {} }, role: { id: agency.roles[roleKey]!, key: roleKey, name: roleKey, record_access: 'all' }, permissions, can: (p: string) => permissions.has(p), ip: 'test', userAgent: 'test' };
    };
    admin = await person('Avery Admin', 'agency_admin'); sam = await person('Sam Supervisor', 'supervisor'); cara = await person('Cara Manager', 'care_manager'); tia = await person('Tia Trainee', 'trainee');
    audit = await person('Audra Auditor', 'auditor');
    today = settingsOf.todayIn('America/Los_Angeles');
  });
  afterAll(async () => { await db?.pool.end(); });

  it('shows a supervisor only the documents that are not HR-only, and another colleague none', async () => {
    await people.directory(admin);
    await db.query(`update o_staff_profile set supervisor_id = $3 where agency_id = $1 and user_id = $2`, [admin.agency.id, cara.user.id, sam.user.id]);
    for (const [title, hr] of [['ZZTEST offer letter', false], ['ZZTEST review', true]] as const) await engine.createRecord(admin, 'staff_document', { user_id: cara.user.id, title, category: 'hiring', hr_only: hr });
    const titles = async (ctx: Ctx) => (await engine.listRecords(ctx, 'staff_document', {})).records.map((r) => String(r.title)).sort();
    expect(await titles(cara)).toEqual(['ZZTEST offer letter', 'ZZTEST review']);
    expect(await titles(sam)).toEqual(['ZZTEST offer letter']);
    expect(await titles(tia)).toEqual([]);
  });
  it('lets an auditor read the credentialing register and change nothing', async () => {
    await engine.createRecord(admin, 'staff_credential', { subject: 'staff', user_id: cara.user.id, type: 'professional_license', name: 'ZZTEST license' });
    expect((await engine.listRecords(audit, 'staff_credential', {})).records.map((r) => r.name)).toContain('ZZTEST license');
    await expect(engine.createRecord(audit, 'staff_credential', { subject: 'staff', user_id: cara.user.id, type: 'professional_license', name: 'ZZTEST other' })).rejects.toThrow();
    expect((await engine.listRecords(tia, 'staff_credential', {})).records).toEqual([]);
  });
  it('refuses a trainee’s note until the member was told and agreed', async () => {
    const member = await engine.createRecord(admin, 'member', { first_name: 'ZZTEST', last_name: 'Told', date_of_birth: '1980-01-01' });
    const { assertDisclosed } = await import('../../src/modules/workforce/disclosure.js');
    const trainee = { ...tia, can: () => true } as Ctx;
    await expect(assertDisclosed(trainee, member.id)).rejects.toThrow(/trainee/);
    await db.query(`insert into trainee_disclosure (agency_id, member_id, user_id, answer, disclosed_on, recorded_by, recorded_at) values ($1,$2,$3,'prefers_not',$4,$3,now())`, [admin.agency.id, member.id, tia.user.id, today]);
    await expect(assertDisclosed(trainee, member.id)).rejects.toThrow(/asked not to/);
    await db.query(`update trainee_disclosure set answer = 'accepts' where agency_id = $1`, [admin.agency.id]);
    await expect(assertDisclosed(trainee, member.id)).resolves.toBeUndefined();
    await expect(assertDisclosed(cara, member.id)).resolves.toBeUndefined();
  });
});
