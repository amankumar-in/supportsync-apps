// Starting, moving and leaving as an agency goes through them: health items, policies and trainings that follow the roles, a placement that is extended or
// becomes a job, and offboarding from the last day to the last step (WORK-011, 012, 036, 040, 076, 089, 090). Everyone here is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('staff who start, move and leave', () => {
  let db: typeof import('../../src/db/client.js');
  let engine: typeof import('../../src/platform/engine.js');
  let people: typeof import('../../src/modules/workforce/service.js');
  let checks: typeof import('../../src/modules/workforce/checks.js');
  let work: typeof import('../../src/modules/workforce/work.js');
  let settingsOf: typeof import('../../src/modules/workforce/settings.js');
  let admin: Ctx; let sam: Ctx; let cara: Ctx; let tia: Ctx;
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
    await import('../../src/routes/workforce.js'); await import('../../src/modules/workforce/leaving.js');
    await runMigrations(); await syncObjectTables();
    const slug = `zztest-of-${Date.now()}`;
    const agency = await createAgency({ name: 'ZZTEST Workforce Agency', slug, timezone: 'America/Los_Angeles' });
    const [row] = await db.query<Ctx['agency']>(`select * from agency where id = $1`, [agency.id]);
    const person = async (name: string, roleKey: string): Promise<Ctx> => {
      const id = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles[roleKey]!, name, email: `${name.split(' ')[0]!.toLowerCase()}@${slug}.test`, password: 'violet-Harbor-lamp-1!' });
      const [role] = await db.query<{ permissions: string[] }>(`select permissions from role where id = $1`, [agency.roles[roleKey]]);
      const [m] = await db.query<{ id: string }>(`select id from membership where agency_id = $1 and user_id = $2`, [agency.id, id]);
      const permissions = new Set(role!.permissions);
      return { user: { id, name, email: `${id}@x.test` }, agency: row!, membership: { id: m!.id, role_id: agency.roles[roleKey]!, team_id: null, title: null, credentials: null, preferences: {} }, role: { id: agency.roles[roleKey]!, key: roleKey, name: roleKey, record_access: 'all' }, permissions, can: (p: string) => permissions.has(p), ip: 'test', userAgent: 'test' };
    };
    admin = await person('Avery Admin', 'agency_admin'); sam = await person('Sam Supervisor', 'supervisor'); cara = await person('Cara Manager', 'care_manager'); tia = await person('Tia Trainee', 'trainee');
    today = settingsOf.todayIn('America/Los_Angeles');
  });
  afterAll(async () => { await db?.pool.end(); });

  const act = async (who: Ctx, name: string, input: object): Promise<any> => (await import('../../src/platform/actions.js')).runAction(who, name, input);
  const make = (who: Ctx, object: string, data: object) => engine.createRecord(who, object, data as Record<string, unknown>); const profileOf = async (who: Ctx) => (await db.query<any>(`select id, status, end_date::text as end_date, employment_type from o_staff_profile where agency_id = $1 and user_id = $2 and deleted_at is null`, [admin.agency.id, who.user.id]))[0]!;
  const memberOf = async (who: Ctx) => (await db.query<any>(`select status, role_id, access_ends_on::text as ends from membership where agency_id = $1 and user_id = $2`, [admin.agency.id, who.user.id]))[0]!;
  const tasks = (who: Ctx, prefix: string) => db.query<any>(`select id, subject, status, due_date::text as due from o_task where agency_id = $1 and assignee_id = $2 and starts_with(source_key, $3) and deleted_at is null order by created_at`, [admin.agency.id, who.user.id, prefix]);
  const refused = async (run: () => Promise<unknown>) => (await error(run)).statusCode ?? 0;

  it('keeps health items for HR and the person, and says that something is left out', async () => {
    const tb = await make(admin, 'staff_credential', { subject: 'staff', user_id: cara.user.id, type: 'tb_test', name: 'ZZTEST TB result', expiry_date: plus(20) }); await make(admin, 'staff_credential', { subject: 'staff', user_id: cara.user.id, type: 'cpr', name: 'ZZTEST CPR', expiry_date: plus(20) });
    const lead = { ...sam, permissions: new Set([...sam.permissions, 'credentialing.manage', 'credentialing.read', 'staff_credential.view']) } as Ctx; lead.can = (p: string) => lead.permissions.has(p); lead.permissions.delete('workforce.hr');
    expect((await engine.listRecords(lead, 'staff_credential', {})).records.map((r: any) => r.name)).toEqual(['ZZTEST CPR']); expect(await refused(() => engine.getRecord(lead, 'staff_credential', tb.id))).toBe(404);
    const board = await people.credentialDashboard(lead); expect(board.all.map((c) => c.name)).toEqual(['ZZTEST CPR']); expect(board.hidden).toBe(1); expect(JSON.stringify(board)).not.toContain('TB');
    expect((await engine.listRecords(cara, 'staff_credential', {})).records).toHaveLength(2); expect((await people.credentialDashboard(admin)).hidden).toBe(0);
    // The calendar shows the same dates to the same people.
    const { listEvents } = await import('../../src/modules/scheduling/queries.js'); const days = async (who: Ctx) => ((await listEvents(who, { from: new Date(`${today}T00:00:00Z`), to: new Date(`${plus(40)}T00:00:00Z`), include: ['expirations'] } as any)) as any).tasks.map((t: any) => t.title as string).sort();
    expect(await days(lead)).toEqual(['ZZTEST CPR expires: Cara Manager']); expect(await days(cara)).toHaveLength(2); expect(await days(tia)).toEqual([]);
  });

  it('asks everybody a policy is for, also who joins later or gets a second role, and stops asking when it is no longer for them', async () => {
    const { askPolicies, acknowledgePolicy } = await import('../../src/modules/compliance/program.js'); const p = await engine.createRecord(admin, 'policy', { name: 'ZZTEST field visits', area: 'privacy', assignee_id: admin.user.id, needs_ack: true, ack_days: 10, ack_roles: ['supervisor'], status: 'active', version: 1 }, { system: true });
    await askPolicies(admin); expect(await tasks(sam, `policy:${p.id}`)).toMatchObject([{ status: 'open', due: plus(10) }]); expect(await tasks(cara, `policy:${p.id}`)).toEqual([]);
    const [role] = await db.query<{ id: string }>(`select id from role where agency_id = $1 and key = 'supervisor'`, [admin.agency.id]); await act(admin, 'add_staff_role', { user_id: cara.user.id, role_id: role!.id });
    expect(await tasks(cara, `policy:${p.id}`)).toMatchObject([{ status: 'open' }]); await act(admin, 'remove_staff_role', { user_id: cara.user.id, role_id: role!.id }); expect(await tasks(cara, `policy:${p.id}`)).toMatchObject([{ status: 'cancelled' }]);
    await acknowledgePolicy(sam, p.id); expect(await askPolicies(admin)).toBe(0); expect(await tasks(sam, `policy:${p.id}`)).toMatchObject([{ status: 'done' }]);
  });

  it('gives a second role its trainings, and takes them back with it', async () => {
    const course = await make(admin, 'training_course', { title: 'ZZTEST Supervision basics', status: 'active' }); await make(admin, 'training_requirement', { course_id: course.id, label: 'required', roles: ['supervisor'], due_days: 30, active: true, source_type: 'agency_policy', source_title: 'ZZTEST', source_section: '1', source_url: 'ZZTEST binder', source_checked_on: today, source_checked_by: admin.user.id });
    const needs = async () => (await people.myTraining(cara, cara.user.id)).items.some((i: any) => i.course.title === 'ZZTEST Supervision basics'); const [role] = await db.query<{ id: string }>(`select id from role where agency_id = $1 and key = 'supervisor'`, [admin.agency.id]);
    expect(await needs()).toBe(false); await act(admin, 'add_staff_role', { user_id: cara.user.id, role_id: role!.id }); expect(await needs()).toBe(true); await act(admin, 'remove_staff_role', { user_id: cara.user.id, role_id: role!.id }); expect(await needs()).toBe(false);
  });

  it('keeps every version of a course, and asks again only after a material change', async () => {
    const course = await make(admin, 'training_course', { title: 'ZZTEST Safety', status: 'active', version: '1' });
    await people.recordCompletion(admin, { userId: cara.user.id, courseId: course.id, completedOn: plus(-3), proofType: 'pass_fail', passed: true });
    const stale = async () => (await people.trainingData(admin.agency.id)).completions.filter((c) => c.course_id === course.id).map((c) => c.stale);
    const save = (data: object) => engine.updateRecord(admin, 'training_course', course.id, data as Record<string, unknown>);
    await save({ version: '1.1' }); expect(await stale()).toEqual([false]);
    expect((await error(() => save({ material_change: true }))).message).toContain('new version');
    const next = await save({ version: '2', material_change: true }) as Record<string, any>; expect(next.versions).toMatchObject([{ version: '1', material: false }, { version: '1.1', material: true, changed_by: 'Avery Admin' }]);
    // The tick belongs to version 2 only: a later correction asks nobody.
    expect(next.material_change).toBe(false); expect(await stale()).toEqual([true]);
    const last = await save({ version: '2.1' }) as Record<string, any>; expect(last.versions.at(-1)).toMatchObject({ version: '2', material: false });
  });

  it('holds a copied trainee role to every limit of a trainee', async () => {
    const [made] = await db.query<{ id: string }>(`insert into role (agency_id, key, name, permissions, record_access, system, based_on) select agency_id, 'custom_msw_zz', 'ZZTEST MSW intern', permissions, record_access, false, 'trainee' from role where agency_id = $1 and key = 'trainee' returning id`, [admin.agency.id]);
    const { roleOfRow, rolesOfRow } = await import('../../src/lib/context.js'); const [row] = await db.query<Record<string, unknown>>(`select r.id as role_id, r.key as r_key, r.name as r_name, r.record_access, r.permissions, r.based_on, '[]'::json as more_roles from role r where r.id = $1`, [made!.id]);
    const role = roleOfRow(row!, rolesOfRow(row!, 'America/Los_Angeles')); expect(role.based_on).toBe('trainee');
    const ina = { ...tia, role } as Ctx; await import('../../src/modules/scheduling/import-export.js'); expect((await error(() => act(ina, 'export_calendar', {}))).message).toContain('supervisor');
    const { cosignRequirement, CLINICAL_DEFAULTS } = await import('../../src/modules/clinical/rules.js') as any; expect(cosignRequirement({ roleKey: role.key, roleKind: role.based_on, noteType: null }, CLINICAL_DEFAULTS ?? { cosignRoles: ['trainee'], cosignNoteTypes: [] }).required).toBe(true);
  });

  it('reminds before a training, a placement, a credential and a contract run out, copies the supervisor at the end, and never twice', async () => {
    const told = async (who: Ctx, text: string) => (await db.query<{ title: string }>(`select title from notification where agency_id = $1 and user_id = $2 and title ilike '%' || $3 || '%'`, [admin.agency.id, who.user.id, text])).map((n) => n.title);
    const [m] = await db.query<{ id: string }>(`select id from o_staff_profile where agency_id = $1 and user_id = $2`, [admin.agency.id, cara.user.id]); await db.query(`update o_staff_profile set supervisor_id = $2 where id = $1`, [m!.id, sam.user.id]);
    const course = await make(admin, 'training_course', { title: 'ZZTEST Reminder course', status: 'active' }); const { SYSTEM } = { SYSTEM: { system: true } as const };
    const a = await engine.createRecord(admin, 'training_assignment', { user_id: cara.user.id, course_id: course.id, course_title: 'ZZTEST Reminder course', status: 'assigned', label: 'recommended', due_date: plus(14), assigned_on: today }, SYSTEM);
    await make(admin, 'staff_credential', { subject: 'staff', user_id: cara.user.id, type: 'cpr', name: 'ZZTEST reminder CPR', expiry_date: plus(28), item_owner_id: admin.user.id });
    const contract = await make(admin, 'agency_contract', { name: 'ZZTEST county contract', counterparty: 'ZZTEST County', owner_id: admin.user.id, effective_date: plus(-300), end_date: plus(60), notice_days: 32 });
    const duty = await make(admin, 'contract_duty', { contract_id: contract.id, title: 'ZZTEST quarterly count', type: 'report', due_date: plus(9), repeats_months: 3, owner_id: admin.user.id, source_clause: '4.2' });
    await expect.poll(async () => (await tasks(admin, `contract_duty:${duty.id}`)).map((t: any) => t.due)).toEqual([plus(9)]);
    await people.runWorkforceReminders();
    expect(await told(cara, 'ZZTEST Reminder course')).toContain('Training due in 14 days: ZZTEST Reminder course'); expect(await told(sam, 'almost due')).toEqual([]);
    expect(await told(cara, 'in your staff file')).toEqual(expect.arrayContaining(['An item in your staff file expires in 28 days'])); for (const who of [sam, admin]) expect((await told(who, 'in the staff file of')).some((t) => /^An item in the staff file of .+ expires in 28 days$/.test(t))).toBe(true);
    for (const who of [cara, sam, admin]) expect(await told(who, 'ZZTEST reminder CPR')).toEqual([]);
    expect(await told(admin, 'ZZTEST county contract')).toEqual(['Contract needs a decision in 28 days: ZZTEST county contract']);
    await people.runWorkforceReminders(); expect(await told(admin, 'ZZTEST county contract')).toHaveLength(1);
    await engine.updateRecord(admin, 'training_assignment', a.id, { due_date: plus(1) }, SYSTEM); await people.runWorkforceReminders(); expect(await told(sam, 'almost due')).toHaveLength(1);
    await engine.updateRecord(admin, 'training_assignment', a.id, { due_date: plus(-1) }, SYSTEM); await people.runWorkforceReminders(); expect(await told(sam, 'Training overdue')).toHaveLength(1); expect(await told(cara, 'Training overdue: ZZTEST')).toHaveLength(1);
    // A finished duty that repeats comes back on its next date.
    await engine.updateRecord(admin, 'contract_duty', duty.id, { done_on: today }); await expect.poll(async () => (await tasks(admin, `contract_duty:${duty.id}`)).filter((t: any) => t.status === 'open').length).toBe(1);
  });

  it('extends a placement after it ended, warns about the school agreement, and only somebody who manages users turns sign-in on again', async () => {
    await engine.updateRecord(admin, 'staff_profile', (await profileOf(sam)).id, { can_supervise: true }, { system: true }); await make(admin, 'supervision_assignment', { supervisee_id: tia.user.id, supervisor_id: sam.user.id, supervisee_type: 'mft_trainee', is_primary: true, start_date: plus(-60), end_date: plus(10), agreement_end: plus(12) });
    expect(await refused(() => act(tia, 'change_placement_end', { user_id: tia.user.id, end_on: plus(20), reason: 'ZZTEST' }))).toBe(403); expect(await refused(() => act(admin, 'change_placement_end', { user_id: cara.user.id, end_on: plus(20), reason: 'ZZTEST' }))).toBe(400);
    expect(await act(admin, 'change_placement_end', { user_id: tia.user.id, end_on: plus(20), reason: 'ZZTEST longer term' })).toMatchObject({ access_restored: false, warning: expect.stringMatching(/school agreement/) });
    // The placement ends, and with it the access.
    await db.query(`update o_supervision_assignment set end_date = $2 where agency_id = $1 and supervisee_id = $3`, [admin.agency.id, plus(-1), tia.user.id]); await (await import('../../src/modules/workforce/leaving.js')).endAccess(admin.agency.id, tia.user.id, null); expect(await memberOf(tia)).toMatchObject({ status: 'deactivated' }); expect(await profileOf(tia)).toMatchObject({ status: 'former' });
    const boss = { ...sam, permissions: new Set([...sam.permissions, 'supervision_assignment.edit']) } as Ctx; boss.can = (p: string) => boss.permissions.has(p); boss.permissions.delete('setup.users'); expect(await refused(() => act(boss, 'change_placement_end', { user_id: tia.user.id, end_on: plus(20), reason: 'ZZTEST' }))).toBe(403); expect(await memberOf(tia)).toMatchObject({ status: 'deactivated' });
    expect(await act(admin, 'change_placement_end', { user_id: tia.user.id, end_on: plus(5), reason: 'ZZTEST back' })).toMatchObject({ access_restored: true, warning: null }); expect(await memberOf(tia)).toMatchObject({ status: 'active' }); expect(await profileOf(tia)).toMatchObject({ status: 'active', end_date: plus(5) });
    // Five days before the end the trainee, the supervisor and the administrator hear of it, once (WORK-146).
    await people.runWorkforceReminders(); await people.runWorkforceReminders();
    for (const who of [tia, sam, admin]) expect(await db.query(`select title from notification where agency_id = $1 and user_id = $2 and title like 'Placement ends%'`, [admin.agency.id, who.user.id])).toEqual([{ title: 'Placement ends in 5 days: Tia Trainee' }]);
  });

  it('hires a trainee: another role, no end, and nothing the supervisor opened for the placement', async () => {
    const [cm] = await db.query<{ id: string }>(`select id from role where agency_id = $1 and key = 'care_manager'`, [admin.agency.id]); const [tr] = await db.query<{ id: string }>(`select id from role where agency_id = $1 and key = 'trainee'`, [admin.agency.id]);
    expect(await refused(() => act(sam, 'hire_trainee', { user_id: tia.user.id, role_id: cm!.id, keep_supervisor: false }))).toBe(403); expect(await refused(() => act(admin, 'hire_trainee', { user_id: tia.user.id, role_id: tr!.id, keep_supervisor: false }))).toBeGreaterThanOrEqual(400);
    await act(admin, 'hire_trainee', { user_id: tia.user.id, role_id: cm!.id, employment_type: 'full_time', keep_supervisor: false }); expect(await memberOf(tia)).toEqual({ status: 'active', role_id: cm!.id, ends: null }); expect(await profileOf(tia)).toMatchObject({ status: 'active', end_date: null, employment_type: 'full_time' });
    expect(await db.query(`select 1 from o_supervision_assignment where agency_id = $1 and supervisee_id = $2 and (end_date is null or end_date >= $3::date)`, [admin.agency.id, tia.user.id, today])).toEqual([]); expect(await refused(() => act(admin, 'hire_trainee', { user_id: tia.user.id, role_id: cm!.id, keep_supervisor: false }))).toBe(400);
  });

  it('takes somebody through leaving: the last day, the work, the equipment, and steps that tick themselves', async () => {
    const [template] = await db.query<{ id: string }>(`select id from o_staff_checklist_template where agency_id = $1 and kind = 'offboarding'`, [admin.agency.id]) as [{ id: string }] | []; const id = template?.id ?? (await people.ensureStarterTemplates(admin.agency.id), (await db.query<{ id: string }>(`select id from o_staff_checklist_template where agency_id = $1 and kind = 'offboarding'`, [admin.agency.id]))[0]!.id);
    const laptop = await make(admin, 'staff_equipment', { user_id: cara.user.id, name: 'ZZTEST laptop', type: 'laptop', asset_number: 'ZZ-7', issued_on: plus(-90) }); await make(admin, 'task', { subject: 'ZZTEST call the pharmacy', type: 'to_do', status: 'open', assignee_id: cara.user.id });
    const start = (more: object) => people.startChecklist(admin, { userId: cara.user.id, templateId: id, anchorDate: plus(7), ...more }); expect((await error(() => start({ anchorDate: plus(-1) }))).message).toMatch(/today or a later day/); expect((await error(() => start({ takeoverId: cara.user.id }))).message).toMatch(/somebody else/);
    await start({ takeoverId: tia.user.id }); expect(await refused(() => start({}))).toBe(409); expect(await profileOf(cara)).toMatchObject({ status: 'offboarding', end_date: plus(7) }); expect(await memberOf(cara)).toMatchObject({ status: 'active' });
    const see = (who = admin) => act(who, 'get_offboarding', { user_id: cara.user.id }); const step = (d: any, words: RegExp) => d.steps.find((s: any) => words.test(s.subject)); let d = await see();
    expect(d).toMatchObject({ run: { last_day: plus(7), takeover_id: tia.user.id }, signed_out: false, equipment: [{ name: 'ZZTEST laptop', asset_number: 'ZZ-7' }] }); expect(d.work.map((w: any) => w.key)).toContain('tasks'); expect(step(d, /Collect keys/)).toMatchObject({ done: false, description: expect.stringContaining('ZZTEST laptop (ZZ-7)') }); expect(step(d, /supervisor of record/).done).toBe(true); expect(await refused(() => see(tia))).toBe(403); expect(await refused(() => see(cara))).toBe(403);
    // Another last day moves the open steps with it.
    await act(admin, 'change_offboarding', { user_id: cara.user.id, last_day: plus(9), takeover_id: tia.user.id }); d = await see(); expect(step(d, /Turn off sign-in/).due_date).toBe(plus(9)); expect((await profileOf(cara)).end_date).toBe(plus(9));
    await engine.updateRecord(admin, 'staff_equipment', laptop.id, { returned_on: today }); await expect.poll(async () => step(await see(), /Collect keys/).done).toBe(true);
    // Staying after all, and leaving again.
    await act(admin, 'cancel_offboarding', { user_id: cara.user.id }); expect(await see()).toEqual({ run: null }); expect(await profileOf(cara)).toMatchObject({ status: 'active', end_date: null }); await start({ takeoverId: tia.user.id, anchorDate: today });
    const { endDatedAccess } = await import('../../src/modules/workforce/leaving.js'); await endDatedAccess(admin.agency.id, today); expect(await memberOf(cara)).toMatchObject({ status: 'active' }); await endDatedAccess(admin.agency.id, plus(1)); expect(await memberOf(cara)).toMatchObject({ status: 'deactivated' });
    const [moved] = await db.query<{ assignee_id: string }>(`select assignee_id from o_task where agency_id = $1 and subject = 'ZZTEST call the pharmacy'`, [admin.agency.id]); expect(moved!.assignee_id).toBe(tia.user.id);
    d = await see(); expect(d.signed_out).toBe(true); expect([/Turn off sign-in/, /Reassign open tasks/, /Collect keys/, /profile to Former/].map((w) => step(d, w).done)).toEqual([true, true, true, true]); expect(step(d, /payer portals/).done).toBe(false);
    expect(await refused(() => act(admin, 'cancel_offboarding', { user_id: cara.user.id }))).toBe(400);
  });

  it('shows equipment to the person, and lets only staff managers change it', async () => {
    const mine = await make(admin, 'staff_equipment', { user_id: tia.user.id, name: 'ZZTEST phone', type: 'phone' }); expect((await engine.listRecords(tia, 'staff_equipment', {})).records.map((r: any) => r.id)).toEqual([mine.id]);
    expect(await refused(() => engine.updateRecord(tia, 'staff_equipment', mine.id, { returned_on: today }))).toBe(403);
  });

  it('exports training by course and dates with what an auditor asks for', async () => {
    const [course] = await db.query<{ id: string }>(`select id from o_training_course where agency_id = $1 and title = 'ZZTEST Supervision basics'`, [admin.agency.id]); const rows = await people.complianceReport(admin, { courseId: course!.id });
    expect(rows.length).toBeGreaterThan(1); expect(new Set(rows.slice(1).map((r) => r[rows[0]!.indexOf('Course')]))).toEqual(new Set(['ZZTEST Supervision basics'])); expect(await people.complianceReport(admin, { courseId: course!.id, from: plus(-1), to: today })).toHaveLength(1);
  });
});
