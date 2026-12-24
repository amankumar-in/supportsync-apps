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

  it('closes a member with a safety hold to a trainee until the supervisor of record grants access, and only within the placement', async () => {
    const { runAction } = await import('../../src/platform/actions.js'); await import('../../src/modules/workforce/trainee-grants.js');
    const m = await engine.createRecord(admin, 'member', { first_name: 'ZZTEST Hana', last_name: 'Hold', date_of_birth: '1988-02-02', status: 'active', owner_id: tia.user.id, care_manager_id: tia.user.id }, { system: true });
    await db.query(`update o_staff_profile set can_supervise = true where agency_id = $1 and user_id = $2`, [admin.agency.id, sam.user.id]);
    await engine.createRecord(admin, 'supervision_assignment', { supervisee_id: tia.user.id, supervisor_id: sam.user.id, supervisee_type: 'mft_trainee', is_primary: true, start_date: plus(-30), agreement_end: plus(20) }, { system: true });
    expect((await engine.getRecord(tia, 'member', m.id)).id).toBe(m.id);
    await engine.updateRecord(admin, 'member', m.id, { safety_hold: true }, { system: true });
    expect((await error(() => engine.getRecord(tia, 'member', m.id))).statusCode).toBe(404);
    expect((await engine.listRecords(tia, 'member', {})).records.map((r) => r.id)).not.toContain(m.id);
    // Their supervisor is asked to decide.
    await expect.poll(async () => (await db.query<{ assignee_id: string }>(`select assignee_id from o_task where agency_id = $1 and source_key = $2 and deleted_at is null`, [admin.agency.id, `trainee_hold:${m.id}:${tia.user.id}`]))[0]?.assignee_id).toBe(sam.user.id);
    const give = (as: Ctx, ends: string) => runAction(as, 'grant_trainee_access', { trainee_id: tia.user.id, member_id: m.id, tags: ['safety_hold'], reason: 'ZZTEST co-leads the visits', ends_on: ends }) as Promise<{ id: string }>;
    expect((await error(() => give(cara, plus(5)))).statusCode).toBe(403); expect((await error(() => give(tia, plus(5)))).statusCode).toBe(403);
    expect((await error(() => give(sam, plus(21)))).message).toMatch(/placement ends/);
    const grant = await give(sam, plus(5)); expect((await engine.getRecord(tia, 'member', m.id)).id).toBe(m.id);
    const list = (await runAction(sam, 'list_trainee_grants', { trainee_id: tia.user.id })) as { placement_end: string; grants: Array<{ state: string; tags: string[] }> };
    expect(list).toMatchObject({ placement_end: plus(20), grants: [{ state: 'active', tags: ['Safety hold'] }] });
    await runAction(sam, 'end_trainee_access', { grant_id: grant.id }); expect((await error(() => engine.getRecord(tia, 'member', m.id))).statusCode).toBe(404);
  });

  it('gives a trainee’s sending step to the supervisor, once', async () => {
    const { assertMaySend, sendKey } = await import('../../src/modules/workforce/trainee-grants.js');
    const m = await engine.createRecord(admin, 'member', { first_name: 'ZZTEST Sol', last_name: 'Send', date_of_birth: '1990-05-05', status: 'active', owner_id: tia.user.id }, { system: true });
    for (let n = 0; n < 2; n++) expect((await error(() => assertMaySend(tia, 'member', m.id))).statusCode).toBe(409);
    const tasks = await db.query<{ assignee_id: string }>(`select assignee_id from o_task where agency_id = $1 and source_key = $2 and deleted_at is null`, [admin.agency.id, sendKey('member', m.id)]);
    expect(tasks).toEqual([{ assignee_id: sam.user.id }]); await assertMaySend(sam, 'member', m.id);
  });

  it('opens a staff certificate only to its person, their supervisor and who keeps staff records', async () => {
    const { copyClause } = await import('../../src/modules/documents/copy-access.js');
    const [doc] = await db.query<{ id: string }>(`insert into o_document (agency_id, number, name) values ($1, 'DOC-ZZ1', 'ZZTEST certificate') returning id`, [admin.agency.id]); const course = await engine.createRecord(admin, 'training_course', { title: 'ZZTEST Fire safety', active: true }, { system: true });
    await db.query(`insert into o_training_completion (agency_id, user_id, course_id, completed_on, document_id) values ($1, $2, $3, $4, $5)`, [admin.agency.id, cara.user.id, course.id, today, doc!.id]);
    await db.query(`update o_staff_profile set supervisor_id = $3 where agency_id = $1 and user_id = $2`, [admin.agency.id, cara.user.id, sam.user.id]);
    const opens = async (as: Ctx) => { const values: unknown[] = [doc!.id]; const clause = copyClause(as, 'd', (v) => { values.push(v); return `$${values.length}`; }); return (await db.query(`select 1 from o_document d where d.id = $1${clause ? ` and ${clause}` : ''}`, values)).length === 1; };
    expect([await opens(cara), await opens(sam), await opens(admin), await opens(tia)]).toEqual([true, true, true, false]);
  });

  it('gives the executive director and the grants manager their steps and nobody else', async () => {
    const roles = await db.query<{ key: string; permissions: string[] }>(`select key, permissions from role where agency_id = $1`, [admin.agency.id]); const who = (p: string) => roles.filter((r) => r.permissions.includes(p)).map((r) => r.key).sort();
    expect(who('contracts.manage')).toContain('executive_director'); expect(who('grants.budget')).toContain('grants_manager');
    // Approving a required report stays with whoever could approve one before it became a right of its own, a clinician among them.
    expect(who('reports.approve')).not.toContain('trainee'); for (const p of ['funding.manage', 'grants.budget', 'contracts.manage']) expect(who(p).filter((k) => ['care_manager', 'trainee', 'outreach_marketing', 'auditor', ...(p === 'reports.approve' ? [] : ['clinician'])].includes(k))).toEqual([]); // who co-signs notes could always approve a report, and still can
  });
});
