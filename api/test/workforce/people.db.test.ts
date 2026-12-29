// The people side of Workforce against a real database: every overview and action runs at least once, with the
// rules that matter (nobody verifies their own credential, only a supervisor of record approves hours, an expired
// credential answers the gate). Everyone here is fictional.
//   TEST_DATABASE_URL=postgres://localhost:5432/supportsync_test_main npx vitest run test/workforce/people
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('workforce: people', () => {
  let db: typeof import('../../src/db/client.js');
  let engine: typeof import('../../src/platform/engine.js');
  let people: typeof import('../../src/modules/workforce/service.js');
  let checks: typeof import('../../src/modules/workforce/checks.js');
  let work: typeof import('../../src/modules/workforce/work.js');
  let settingsOf: typeof import('../../src/modules/workforce/settings.js');
  let person2: (name: string, role: string) => Promise<Ctx>;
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
    await import('../../src/modules/workforce/routes-people.js');
    await runMigrations(); await syncObjectTables();
    const slug = `zztest-wf-${Date.now()}`;
    const agency = await createAgency({ name: 'ZZTEST Workforce Agency', slug, timezone: 'America/Los_Angeles' });
    const [row] = await db.query<Ctx['agency']>(`select * from agency where id = $1`, [agency.id]);
    const person = async (name: string, roleKey: string): Promise<Ctx> => {
      const id = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles[roleKey]!, name, email: `${name.split(' ')[0]!.toLowerCase()}@${slug}.test`, password: 'violet-Harbor-lamp-1!' });
      const [role] = await db.query<{ permissions: string[] }>(`select permissions from role where id = $1`, [agency.roles[roleKey]]);
      const [m] = await db.query<{ id: string }>(`select id from membership where agency_id = $1 and user_id = $2`, [agency.id, id]);
      const permissions = new Set(role!.permissions);
      return { user: { id, name, email: `${id}@x.test` }, agency: row!, membership: { id: m!.id, role_id: agency.roles[roleKey]!, team_id: null, title: null, credentials: null, preferences: {} }, role: { id: agency.roles[roleKey]!, key: roleKey, name: roleKey, record_access: 'all' }, permissions, can: (p: string) => permissions.has(p), ip: 'test', userAgent: 'test' };
    };
    person2 = person;
    admin = await person('Avery Admin', 'agency_admin'); sam = await person('Sam Supervisor', 'supervisor'); cara = await person('Cara Manager', 'care_manager'); tia = await person('Tia Trainee', 'trainee');
    today = settingsOf.todayIn('America/Los_Angeles');
  });
  afterAll(async () => { await db?.pool.end(); });

  it('gives every person a staff profile and lists them in the directory and org chart', async () => {
    const dir = await people.directory(admin);
    expect(dir.people.map((p) => p.name).sort()).toEqual(['Avery Admin', 'Cara Manager', 'Sam Supervisor', 'Tia Trainee']);
    expect(dir.people.every((p) => p.profile_id)).toBe(true);
    const cm = dir.people.find((p) => p.name === 'Cara Manager')!;
    await engine.updateRecord(admin, 'staff_profile', cm.profile_id!, { supervisor_id: sam.user.id, job_title: 'Lead Care Manager', caseload_capacity: 2 });
    const chart = await people.orgChart(admin);
    expect(chart.count).toBe(4);
    const profile = await people.staffProfile(admin, cara.user.id);
    expect(profile.person).toMatchObject({ supervisor_name: 'Sam Supervisor', job_title: 'Lead Care Manager', caseload: 0 });
    expect((await people.staffProfile(sam, sam.user.id)).reports.map((r) => r.name)).toEqual(['Cara Manager']);
  });

  it('tracks a credential from missing proof to verified to expired, and nobody verifies their own', async () => {
    const cred = await engine.createRecord(admin, 'staff_credential', { subject: 'staff', user_id: cara.user.id, type: 'professional_license', name: 'ZZTEST LCSW license', identifier: 'ZZ-0001', expiry_date: plus(45), essential: true });
    let board = await people.credentialDashboard(admin);
    expect(board.all.find((c) => c.id === cred.id)).toMatchObject({ person: 'Cara Manager', essential: true });
    expect(board.counts.total).toBe(1);
    expect((await error(() => people.verifyCredential(cara, String(cred.id), { verified: true, source: 'Board lookup' }))).message).toMatch(/credentialing permission|Another staff member/);
    expect((await error(() => people.verifyCredential(admin, String(cred.id), { verified: true, source: ' ' }))).message).toMatch(/Verification source/);
    expect((await error(() => people.verifyCredential(admin, String(cred.id), { verified: true, source: 'ZZTEST lookup' }))).message).toMatch(/license type and standing/);
    await people.verifyCredential(admin, String(cred.id), { verified: true, source: 'ZZTEST board public lookup', license_type: 'lcsw', license_standing: 'licensed' });
    board = await people.credentialDashboard(admin);
    expect(board.all.find((c) => c.id === cred.id)).toMatchObject({ verification_status: 'verified', state: 'due_60' });
    // The gate: with a rule that blocks scheduling, an expired essential credential says so.
    await settingsOf.saveWorkforceSettings(admin.agency.id, { credentialRules: { professional_license: 'block_both' } });
    expect((await checks.credentialGate(admin.agency.id, cara.user.id, 'schedule', today)).allowed).toBe(true);
    await engine.updateRecord(admin, 'staff_credential', String(cred.id), { expiry_date: plus(-3) });
    const gate = await checks.credentialGate(admin.agency.id, cara.user.id, 'schedule', today);
    expect(gate.allowed).toBe(false);
    expect(JSON.stringify(gate)).toContain('ZZTEST LCSW license');
    expect((await people.credentialDashboard(admin)).counts.expired).toBe(1);
    expect((await people.staffProfile(admin, cara.user.id)).gates.schedule.allowed).toBe(false);
    await engine.updateRecord(admin, 'staff_credential', String(cred.id), { expiry_date: plus(400) });
    // A person adds their own item; someone else's needs the credentialing permission, and the list shows only their own.
    const mine = await engine.createRecord(tia, 'staff_credential', { subject: 'staff', user_id: tia.user.id, type: 'cpr', name: 'ZZTEST CPR card', expiry_date: plus(200) });
    expect((await error(() => engine.createRecord(tia, 'staff_credential', { subject: 'staff', user_id: cara.user.id, type: 'cpr', name: 'ZZTEST not mine' }))).statusCode).toBe(403);
    expect((await error(() => engine.updateRecord(tia, 'staff_credential', String(cred.id), { name: 'ZZTEST changed' }))).statusCode).toBeGreaterThanOrEqual(403);
    const seen = await engine.listRecords(tia, 'staff_credential', {});
    expect(seen.records.map((r: { id: unknown }) => r.id)).toEqual([mine.id]);
    await engine.deleteRecord(admin, 'staff_credential', String(mine.id));
  });

  it('records exclusion checks, reads an uploaded exclusion file and has a second person review a possible match', async () => {
    const before = await people.screeningOverview(admin);
    expect(before.dueCount).toBe(4);
    expect((await error(() => people.recordScreeningRound(admin, { userIds: [cara.user.id], list: 'sam', evidence: ' ' }))).message).toMatch(/Evidence/);
    expect(await people.recordScreeningRound(admin, { userIds: [cara.user.id, tia.user.id], list: 'sam', evidence: 'ZZTEST search results saved' })).toEqual({ created: 2 });
    const csv = 'LASTNAME,FIRSTNAME,MIDNAME,BUSNAME,GENERAL,SPECIALTY,UPIN,NPI,DOB,ADDRESS,CITY,STATE,ZIP,EXCLTYPE,EXCLDATE,REINDATE,WAIVERDATE,WVRSTATE\nTRAINEE,TIA,,,,,,0000000000,19900101,1 ZZTEST RD,NOWHERE,CA,93454,1128a1,20200101,00000000,00000000,\nNOBODY,NED,,,,,,0000000000,19800101,2 ZZTEST RD,NOWHERE,NV,89000,1128b4,20190101,00000000,00000000,';
    const preview = await people.importLeie(admin, { csv, fileName: 'ZZTEST.csv', record: false });
    expect(preview).toMatchObject({ rows: 2, staffChecked: 4, recorded: 0 });
    expect(preview.matches.map((m) => m.name)).toEqual(['Tia Trainee']);
    expect((await people.importLeie(admin, { csv, fileName: 'ZZTEST.csv', record: true })).recorded).toBe(4);
    const after = await people.screeningOverview(admin);
    expect(after.openMatches).toHaveLength(1);
    const match = after.openMatches[0] as unknown as { id: string };
    expect((await error(() => people.reviewScreening(admin, match.id, { result: 'not_a_match', note: '' }))).message).toMatch(/Basis for decision/);
    await people.reviewScreening(admin, match.id, { result: 'not_a_match', note: 'ZZTEST: different date of birth and state' });
    expect((await people.screeningOverview(admin)).openMatches).toHaveLength(0);
  });

  it('shows payer enrollment, and answers whether a provider is enrolled with a payer on a date', async () => {
    const payer = await engine.createRecord(admin, 'payer', { name: 'ZZTEST Health Plan', type: 'medi_cal_mcp' });
    expect(await people.enrollmentActive(admin.agency.id, cara.user.id, String(payer.id), today)).toEqual({ active: false, known: false });
    await engine.createRecord(admin, 'payer_enrollment', { kind: 'individual', user_id: cara.user.id, payer_id: payer.id, status: 'submitted', submitted_date: plus(-20), follow_up_date: plus(-2) });
    let board = await people.enrollmentDashboard(admin);
    expect(board.counts).toMatchObject({ pending: 1, active: 0, follow_up_overdue: 1 });
    expect(board.list[0]).toMatchObject({ person: 'Cara Manager', payer: 'ZZTEST Health Plan', days_pending: 20 });
    expect(await people.enrollmentActive(admin.agency.id, cara.user.id, String(payer.id), today)).toEqual({ active: false, known: true });
    await engine.updateRecord(admin, 'payer_enrollment', board.list[0]!.id, { status: 'approved', decision_date: plus(-1), effective_date: plus(-1) });
    board = await people.enrollmentDashboard(admin);
    expect(board.counts).toMatchObject({ pending: 0, active: 1 });
    expect(board.medianTurnaroundDays).toBe(19);
    expect(await people.enrollmentActive(admin.agency.id, cara.user.id, String(payer.id), today)).toEqual({ active: true, known: true });
    expect((await people.enrollmentActive(admin.agency.id, cara.user.id, String(payer.id), plus(-10))).active).toBe(false);
  });

  it('assigns training from requirements, records a completion and verifies it, and exports the reports', async () => {
    const course = await engine.createRecord(admin, 'training_course', { title: 'ZZTEST Privacy basics', status: 'active', hours: 1, recurrence_months: 12 });
    await engine.createRecord(admin, 'training_requirement', { course_id: course.id, label: 'required', roles: ['care_manager', 'trainee'], due_days: 30, active: true, source_type: 'agency_policy', source_title: 'ZZTEST policy 1', source_section: '2', source_url: 'ZZTEST policy binder, page 4', source_checked_on: today, source_checked_by: admin.user.id });
    const sync = await people.syncAssignments(admin);
    expect(sync.created).toBeGreaterThanOrEqual(2);
    const matrix = await people.trainingMatrix(admin);
    expect(matrix.courses.map((c) => c.title)).toContain('ZZTEST Privacy basics');
    expect(matrix.rows.find((r) => r.name === 'Cara Manager')!.cells[String(course.id)]!.status).not.toBe('not_required');
    const mine = await people.myTraining(cara, cara.user.id);
    expect(mine.items.map((i) => i.course.title)).toContain('ZZTEST Privacy basics');
    expect((await error(() => people.myTraining(cara, tia.user.id))).statusCode).toBe(403);
    await people.recordCompletion(cara, { userId: cara.user.id, courseId: String(course.id), proofType: 'attestation', attest: true, completedOn: today });
    const transcript = await people.transcriptRows(admin, cara.user.id);
    expect(transcript.rows.map((r) => r.title)).toContain('ZZTEST Privacy basics');
    const row = transcript.rows.find((r) => r.title === 'ZZTEST Privacy basics')!;
    if (row.status === 'pending_verification') await people.verifyCompletion(admin, row.id, { accept: true });
    expect((await people.trainingMatrix(admin)).rows.find((r) => r.name === 'Cara Manager')!.cells[String(course.id)]!.status).toBe('complete');
    const report = await people.complianceReport(admin);
    expect(report[0]).toEqual(['Staff member', 'Role', 'Site', 'Course', 'Version', 'Status', 'Due date', 'Completion date', 'Valid until', 'Proof', 'Required by', 'Source checked']);
    expect(report.some((l) => l[0] === 'Cara Manager' && l[3] === 'ZZTEST Privacy basics')).toBe(true);
    expect(people.toCsv(report)).toContain('ZZTEST Privacy basics');
    expect((await checks.trainingGate(admin.agency.id, cara.user.id)).allowed).toBe(true);
    expect((await people.installPack(admin, 'cencal_ecm'))).toBeTruthy();
  });

  it('logs supervision hours, and only the supervisor of record approves a week', async () => {
    const samProfile = (await people.directory(admin)).people.find((p) => p.name === 'Sam Supervisor')!;
    await engine.updateRecord(admin, 'staff_profile', samProfile.profile_id!, { can_supervise: true }, { system: true });
    await engine.createRecord(admin, 'supervision_assignment', { supervisee_id: tia.user.id, supervisor_id: sam.user.id, supervisee_type: 'mft_trainee', is_primary: true, start_date: plus(-60) });
    await engine.createRecord(tia, 'supervision_hours', { user_id: tia.user.id, date: today, category: 'direct_client', hours: 6 });
    await engine.createRecord(tia, 'supervision_hours', { user_id: tia.user.id, date: today, category: 'individual_supervision', hours: 1, supervisor_id: sam.user.id });
    await people.submitHours(tia, { week: today });
    expect((await error(() => people.decideHours(tia, { userId: tia.user.id, week: today, approve: true }))).message).toMatch(/your own hours/);
    expect((await error(() => people.decideHours(cara, { userId: tia.user.id, week: today, approve: true }))).statusCode).toBe(403);
    expect((await error(() => people.decideHours(sam, { userId: tia.user.id, week: today, approve: false }))).message).toMatch(/Comments/);
    await people.decideHours(sam, { userId: tia.user.id, week: today, approve: true });
    const log = await people.hoursLog(sam, tia.user.id);
    expect(JSON.stringify(log)).toContain('approved');
    const overview = await people.supervisionOverview(sam);
    expect(JSON.stringify(overview)).toContain('Tia Trainee');
  });

  it('adds the hours of a signed session once, keeps the old version of a correction, and lets a substitute stand in', async () => {
    const sup = await import('../../src/modules/workforce/supervision.js'); const clinical = await import('../../src/modules/clinical/supervision.js'); const { runAction } = await import('../../src/platform/actions.js');
    const day = plus(-14); const hours = async () => (await people.hoursLog(tia, tia.user.id)).filter((h) => h.date === day); const session = (values: object) => engine.createRecord(sam, 'supervision_session', { supervisor_id: sam.user.id, supervisee_id: tia.user.id, session_date: day, format: 'individual', notes: 'ZZTEST talked', counts_toward_hours: true, ...values });
    // The supervisee typed the same supervision already: it is taken over, not counted twice.
    await engine.createRecord(tia, 'supervision_hours', { user_id: tia.user.id, date: day, category: 'individual_supervision', hours: 2, supervisor_id: sam.user.id });
    const short = await session({}); expect((await error(() => clinical.signSupervision(sam, short.id))).message).toMatch(/duration/i); await engine.updateRecord(sam, 'supervision_session', short.id, { duration_minutes: 90 });
    await clinical.signSupervision(sam, short.id); const [one, ...more] = await hours(); expect(more).toEqual([]); expect(one).toMatchObject({ hours: 1.5, status: 'approved', from_session: true, session_id: short.id });
    await sup.countSignedSessions(); expect(await hours()).toHaveLength(1);
    // Somebody who does not supervise this person cannot make it count.
    const other = await engine.createRecord(admin, 'supervision_session', { supervisor_id: admin.user.id, supervisee_id: tia.user.id, session_date: day, duration_minutes: 60, notes: 'ZZTEST', counts_toward_hours: true }); expect((await error(() => clinical.signSupervision(admin, other.id))).message).toMatch(/not a supervisor of record/);
    // Approved hours are locked; the supervisee's correction waits, and the old hours count until it is approved.
    expect((await error(() => engine.updateRecord(tia, 'supervision_hours', one!.id, { hours: 5 }))).message).toMatch(/locked/);
    expect((await error(() => sup.correctHours(cara, one!.id, { date: day, hours: 1, reason: 'ZZTEST' }))).statusCode).toBe(403);
    await sup.correctHours(tia, one!.id, { date: day, hours: 1.25, reason: 'ZZTEST left early' }); expect((await error(() => sup.correctHours(tia, one!.id, { date: day, hours: 1, reason: 'ZZTEST again' }))).message).toMatch(/already waiting/);
    expect((await clinical.supervisionLog(tia, tia.user.id, day, day)).hoursCounted).toBe(1.5); await people.decideHours(sam, { userId: tia.user.id, week: day, approve: true });
    expect((await clinical.supervisionLog(tia, tia.user.id, day, day)).hoursCounted).toBe(1.25); expect((await hours()).map((h) => [h.version, h.status, h.hours]).sort()).toEqual([[1, 'corrected', 1.5], [2, 'approved', 1.25]]);
    const second = (await hours()).find((h) => h.version === 2)!; await sup.correctHours(sam, second.id, { date: day, hours: 1, reason: 'ZZTEST checked the calendar' }); expect((await hours()).filter((h) => h.status === 'approved')).toMatchObject([{ version: 3, hours: 1 }]);
    // The file says what it is, and names no notes.
    await db.query(`update o_supervision_hours set notes = 'ZZTEST private' where agency_id = $1 and user_id = $2`, [admin.agency.id, tia.user.id]); const csv = String((await sup.logFile(tia, tia.user.id, 'csv')).body); expect(csv).toContain('Not a Board of Behavioral Sciences form'); expect(csv).not.toContain('ZZTEST private'); expect(csv).not.toContain('Corrected');
    expect(((await sup.logFile(tia, tia.user.id, 'pdf')).body as Buffer).subarray(0, 4).toString()).toBe('%PDF'); expect((await error(() => sup.logFile(cara, tia.user.id, 'csv'))).statusCode).toBe(403);
    // What waits for the supervisor goes to the substitute, back when the period is over, and nobody else may take it.
    const item = await engine.createRecord(admin, 'review_item', { type: 'other', object: 'note', record_id: short.id, summary: 'ZZTEST', requested_by: tia.user.id, requested_at: new Date().toISOString(), reviewer_id: sam.user.id, status: 'pending' }, { system: true }); const reviewer = async () => (await db.query<{ reviewer_id: string }>(`select reviewer_id from o_review_item where id = $1`, [item.id]))[0]!.reviewer_id;
    expect((await error(() => clinical.reassignReview(sam, item.id, admin.user.id))).message).toMatch(/supervisor of record/);
    await engine.updateRecord(admin, 'staff_profile', (await people.directory(admin)).people.find((p) => p.user_id === admin.user.id)!.profile_id!, { can_supervise: true }, { system: true });
    await expect(runAction(admin, 'change_supervisor_of_record', { supervisee_id: tia.user.id, supervisor_id: admin.user.id, kind: 'substitute', start_on: today, reason: 'ZZTEST leave' })).rejects.toThrow(/End date/);
    expect(await runAction(admin, 'change_supervisor_of_record', { supervisee_id: tia.user.id, supervisor_id: admin.user.id, kind: 'substitute', start_on: today, end_on: plus(3), reason: 'ZZTEST leave' })).toMatchObject({ moved: 1 }); expect(await reviewer()).toBe(admin.user.id);
    expect(await sup.moveWaiting(admin.agency.id, plus(4))).toBe(1); expect(await reviewer()).toBe(sam.user.id);
    // The limit counts people seen alone or in pairs, and is said only where the setting is known to be non-exempt.
    expect((await people.supervisionOverview(admin)).supervisors.find((x) => x.user_id === sam.user.id)).toMatchObject({ counted: 1, over_limit: false }); expect((await people.supervisionOverview(admin)).setting).toBeNull();
    await db.query(`delete from o_supervision_assignment where agency_id = $1 and is_substitute`, [admin.agency.id]); await db.query(`delete from o_review_item where id = $1`, [item.id]);
  });

  it('counts open cases once for everyone: led and backed up apart, closed ones not at all', async () => {
    const { caseCounts } = await import('../../src/modules/workforce/caseloads.js'); const before = (await caseCounts(admin.agency.id, [cara.user.id])).get(cara.user.id) ?? { led: 0, backup: 0 };
    const [m] = await db.query<{ id: string }>(`insert into o_member (agency_id, first_name, last_name, status) values ($1, 'ZZTEST', 'Counted', 'active') returning id`, [admin.agency.id]);
    const open = (stage: string, lead: string | null, backup: string | null) => db.query(`insert into o_episode (agency_id, member_id, stage, care_manager_id, backup_care_manager_id) values ($1, $2, $3, $4, $5)`, [admin.agency.id, m!.id, stage, lead, backup]);
    await open('enrolled', cara.user.id, sam.user.id); await open('outreach', sam.user.id, cara.user.id); await open('closed', cara.user.id, null); await open('enrolled', cara.user.id, cara.user.id);
    expect((await caseCounts(admin.agency.id, [cara.user.id])).get(cara.user.id)).toEqual({ led: before.led + 2, backup: before.backup + 1 });
    const { caseloadSummary } = await import('../../src/modules/clinical/supervision.js'); const { supervisorDashboard } = await import('../../src/modules/casework/supervisor.js'); const { myWork } = await import('../../src/modules/casework/my-work.js');
    expect((await caseloadSummary(admin)).managers.find((x) => x.care_manager_id === cara.user.id)).toMatchObject({ total: before.led + 2, backup: before.backup + 1 });
    expect((await supervisorDashboard(admin, 'all')).workload.find((x) => x.user_id === cara.user.id)).toMatchObject({ caseload: before.led + 2, backup: before.backup + 1 });
    expect(await myWork(cara)).toMatchObject({ caseload: before.led + 2, backup: before.backup + 1 });
    await db.query(`update o_episode set deleted_at = now() where agency_id = $1 and member_id = $2`, [admin.agency.id, m!.id]);
  });

  it('lets a supervisor hand over the work of the own team only, and says missing training without stopping an assignment', async () => {
    const { runAction } = await import('../../src/platform/actions.js'); const run = (who: Ctx, name: string, input: object) => runAction(who, name, input) as Promise<Record<string, unknown>>;
    expect((await run(sam, 'list_open_work_of_staff', { user_ids: [cara.user.id] })).people).toHaveLength(1);
    await expect(run(sam, 'list_open_work_of_staff', { user_ids: [cara.user.id, admin.user.id] })).rejects.toThrow(/staff you supervise/); await expect(run(cara, 'hand_over_staff_work', { from_user_id: sam.user.id, to_user_id: cara.user.id })).rejects.toThrow(/staff you supervise/);
    const [t] = await db.query<{ id: string }>(`insert into o_task (agency_id, subject, status, assignee_id) values ($1, 'ZZTEST to hand over', 'open', $2) returning id`, [admin.agency.id, cara.user.id]);
    await run(sam, 'hand_over_staff_work', { from_user_id: cara.user.id, to_user_id: sam.user.id, kinds: ['tasks'] }); expect((await db.query<{ assignee_id: string }>(`select assignee_id from o_task where id = $1`, [t!.id]))[0]!.assignee_id).toBe(sam.user.id);
    const course = await engine.createRecord(admin, 'training_course', { title: 'ZZTEST needed first', status: 'active' }, { system: true });
    await db.query(`insert into o_training_requirement (agency_id, course_id, label, gate_blocking, active, source_type, source_url, source_title, source_section, source_checked_on, source_checked_by, source_verified_by, source_verified_on) select $1, $2, 'required', true, true, 'plan', 'https://example.test', 'ZZTEST contract', '1', current_date, $3, $4, current_date`, [admin.agency.id, course.id, admin.user.id, sam.user.id]);
    const { assignable } = await import('../../src/modules/workforce/work.js'); const row = (await assignable(admin, null)).people.find((p) => p.user_id === cara.user.id)!; expect(row).toMatchObject({ blocked: null, training: true }); expect(row.warning).toMatch(/Required training is missing: ZZTEST needed first/);
    await (await import('../../src/modules/workforce/checks.js')).assertAssignable(admin.agency.id, cara.user.id);
    await db.query(`update o_training_requirement set deleted_at = now() where agency_id = $1 and course_id = $2`, [admin.agency.id, course.id]);
  });

  it('takes a time off request through approval and cancelling', async () => {
    const made = await people.requestTimeOff(cara, { type: 'vacation', startDate: plus(20), endDate: plus(22), reason: 'ZZTEST' }) as { id: string };
    let board = await people.timeOffOverview(sam);
    expect(board.toDecide.length).toBe(1);
    expect((await error(() => people.decideTimeOffRequest(cara, made.id, { approve: true }))).statusCode).toBeGreaterThanOrEqual(400);
    await people.decideTimeOffRequest(sam, made.id, { approve: true });
    board = await people.timeOffOverview(admin);
    expect(board.toDecide.length).toBe(0);
    expect(JSON.stringify(board.upcoming)).toContain('Cara Manager');
    const entry = async () => (await db.query<{ approval_status: string; gone: boolean }>(`select e.approval_status, e.deleted_at is not null as gone from o_calendar_event e join o_time_off_request r on r.calendar_event_id = e.id where r.id = $1`, [made.id]))[0];
    expect(await entry()).toEqual({ approval_status: 'approved', gone: false }); await people.cancelTimeOff(cara, made.id); expect(await entry()).toEqual({ approval_status: 'approved', gone: true });
    expect(await db.query(`select 1 from o_time_off_request where agency_id = $1 and user_id = $2`, [admin.agency.id, cara.user.id])).toHaveLength(1);
  });

  it('starts an onboarding checklist, lists it, warns before a departure, and reports productivity and the home figures', async () => {
    await people.ensureStarterTemplates(admin.agency.id);
    const [template] = await db.query<{ id: string }>(`select id from o_staff_checklist_template where agency_id = $1 and kind = 'onboarding' and deleted_at is null limit 1`, [admin.agency.id]);
    expect(template).toBeTruthy();
    await people.startChecklist(admin, { userId: tia.user.id, templateId: template!.id, anchorDate: today });
    expect(JSON.stringify(await people.checklistRuns(admin))).toContain('Tia Trainee');
    expect(Array.isArray(await people.departureWarnings(admin, cara.user.id))).toBe(true);
    expect(await people.productivity(admin)).toBeTruthy();
    const home = await people.workforceHome(admin);
    expect(home.staff).toMatchObject({ active: 4 });
    expect(home.credentials).toMatchObject({ total: 1 });
    expect(await people.runWorkforceReminders()).toBeGreaterThanOrEqual(0);
  });

  it('adds the starter checklist templates when checklists are first opened, and clears a confirmation when its figure changes', async () => {
    const n = (await db.query<{ n: number }>(`select count(*)::int as n from o_staff_checklist_template where agency_id = $1 and deleted_at is null`, [admin.agency.id]))[0]!.n;
    expect(n).toBeGreaterThan(0);
    await people.checklistRuns(admin);
    const again = (await db.query<{ n: number }>(`select count(*)::int as n from o_staff_checklist_template where agency_id = $1 and deleted_at is null`, [admin.agency.id]))[0]!.n;
    expect(again).toBe(n);
    await people.changeSettings(admin, { minSupervisionHoursPerWeek: 1 });
    await people.changeSettings(admin, { confirm: { key: 'supervisionHours', source: 'ZZTEST board letter, page 2' } });
    expect((await settingsOf.loadWorkforceSettings(admin.agency.id)).confirmations.supervisionHours).toMatchObject({ source: 'ZZTEST board letter, page 2', byName: 'Avery Admin' });
    await people.changeSettings(admin, { maxWorkHoursPerWeek: 40 });
    expect((await settingsOf.loadWorkforceSettings(admin.agency.id)).confirmations.supervisionHours).toBeUndefined();
    expect((await error(() => people.changeSettings(admin, { confirm: { key: 'nonsense', source: 'ZZTEST source' } }))).statusCode).toBe(403);
    expect((await error(() => people.changeSettings(tia, { timeOffNeedsApproval: false }))).statusCode).toBe(403);
  });

  it('lists records with no member link for a person whose role sees only their own or their team\'s records', async () => {
    // Trainees have "own" record access. These record types have no member on them, which once made every list fail.
    const own: Ctx = { ...tia, role: { ...tia.role, record_access: 'own' } };
    for (const object of ['supervision_hours', 'time_off_request', 'training_course', 'staff_credential']) {
      if (!own.can(`${object}.view`)) continue;
      expect(Array.isArray((await engine.listRecords(own, object, {})).records)).toBe(true);
    }
    const team: Ctx = { ...cara, role: { ...cara.role, record_access: 'team' } };
    expect(Array.isArray((await engine.listRecords(team, 'supervision_hours', {})).records)).toBe(true);
    expect(Array.isArray((await engine.listRecords(own, 'task', {})).records)).toBe(true);
    expect(Array.isArray((await engine.listRecords(own, 'member', {})).records)).toBe(true);
  });

  it('keeps each fact about a person once, on the staff profile, and everything else reads it from there', async () => {
    const { staffFacts } = await import('../../src/modules/billing/store.js');
    const { supervisorOf } = await import('../../src/modules/clinical/common.js');
    const seen = async () => (await db.query<Record<string, unknown>>(`select npi, credentials, title, phone, languages, staff_classification, taxonomy, supervisor_user_id from staff_account where agency_id = $1 and user_id = $2`, [admin.agency.id, cara.user.id]))[0]!;
    const profileId = (await people.directory(admin)).people.find((p) => p.user_id === cara.user.id)!.profile_id!;
    await engine.updateRecord(admin, 'staff_profile', profileId, { npi: '1245319599', credential_suffix: 'LCSW', work_phone: '+18055550142', languages: ['spanish'], taxonomy_code: '1041C0700X', staff_classification: 'clinical' });
    expect(await seen()).toMatchObject({ npi: '1245319599', credentials: 'LCSW', phone: '+18055550142', languages: ['spanish'], taxonomy: '1041C0700X', staff_classification: 'clinical', supervisor_user_id: sam.user.id });
    expect(await staffFacts(admin, cara.user.id)).toMatchObject({ npi: '1245319599', credentials: 'LCSW', taxonomy: '1041C0700X' });
    expect(await supervisorOf(admin, cara.user.id)).toBe(sam.user.id);
    // An account from before this change still has its own columns: its facts move to the profile where the profile has
    // none, and the columns go. (Put back here for the test, as such a database would have them.)
    const columns = async () => (await db.query<{ column_name: string }>(`select column_name from information_schema.columns where table_name = 'membership' and column_name in ('npi', 'title', 'credentials', 'phone', 'languages', 'supervisor_user_id')`)).length;
    expect(await columns()).toBe(0);
    await (await import('../../src/db/scope.js')).asOwner(() => db.query(`alter table membership add column npi text, add column title text, add column credentials text, add column phone text, add column supervisor_user_id text, add column languages text[] not null default '{}'`));
    await db.query(`update o_staff_profile set npi = null, pronouns = null where id = $1`, [profileId]);
    await db.query(`update membership set npi = '1679576722', title = 'Older title', preferences = '{"profile": {"pronouns": "she/her"}, "staff_classification": "non_clinical", "homeDashboard": "x"}' where agency_id = $1 and user_id = $2`, [admin.agency.id, cara.user.id]);
    await (await import('../../src/platform/ddl.js')).syncObjectTables();
    expect(await columns()).toBe(0);
    expect(await seen()).toMatchObject({ npi: '1679576722', title: 'Lead Care Manager', staff_classification: 'clinical' });
    expect((await people.staffProfile(admin, cara.user.id)).person.pronouns).toBe('she/her');
    expect((await db.query<{ preferences: unknown }>(`select preferences from membership where agency_id = $1 and user_id = $2`, [admin.agency.id, cara.user.id]))[0]!.preferences).toEqual({ homeDashboard: 'x' });
    // Clearing a fact stays cleared after a restart.
    await engine.updateRecord(admin, 'staff_profile', profileId, { npi: null });
    await (await import('../../src/platform/ddl.js')).syncObjectTables();
    expect((await seen()).npi).toBeNull();
    expect((await error(() => engine.deleteRecord(admin, 'staff_profile', profileId))).message).toMatch(/cannot be deleted/);
  });

  it('adds a person with their details, role and invitation at once; the record exists before they sign in', async () => {
    const access = await import('../../src/modules/workforce/access.js');
    const { auth } = await import('../../src/auth/auth.js');
    const roleOf = async (key: string) => (await db.query<{ id: string }>(`select id from role where agency_id = $1 and key = $2`, [admin.agency.id, key]))[0]!.id;
    const email = `zztest.new.${Date.now()}@example.test`;
    const added = await access.addStaffMember(admin, { name: 'ZZTEST Nadia New', email: ` ${email.toUpperCase()} `, roleId: await roleOf('care_manager'), profile: { job_title: 'Care Manager', supervisor_id: sam.user.id, npi: '1245319599', start_date: plus(14) } });
    expect(added.token.length).toBeGreaterThan(30);
    // Before accepting: a full staff record that can be screened and credentialed, but not assigned a case and with no way in.
    const listed = (await people.directory(admin)).people.find((p) => p.user_id === added.user_id)!;
    expect(listed).toMatchObject({ name: 'ZZTEST Nadia New', email, account_status: 'invited', job_title: 'Care Manager', supervisor_name: 'Sam Supervisor', npi: '1245319599' });
    expect((await people.screeningOverview(admin)).people.some((p) => p.user_id === added.user_id)).toBe(true);
    expect((await work.assignable(admin, null)).people.some((p) => p.user_id === added.user_id)).toBe(false);
    expect(await access.staffAccess(admin, added.user_id)).toMatchObject({ status: 'invited', never_joined: true, invitation: { token: added.token, expired: false } });
    expect((await error(() => access.addStaffMember(admin, { name: 'Again', email, roleId: added.id }))).statusCode).toBeGreaterThanOrEqual(400);
    // A wrong email can be corrected until they join; a new link replaces the old one.
    const right = email.replace('new', 'right');
    await access.correctEmail(admin, added.user_id, right);
    const renewed = await access.renewInvitation(admin, added.user_id);
    expect((await error(() => access.readInvitation(added.token))).statusCode).toBe(404);
    expect(await access.readInvitation(renewed.token)).toMatchObject({ email: right, hasAccount: false, role: 'Care Manager' });
    // The role was changed after the invitation went out: accepting keeps the new one.
    await db.query(`update membership set role_id = $3 where agency_id = $1 and user_id = $2`, [admin.agency.id, added.user_id, await roleOf('intake_coordinator')]);
    expect((await access.readInvitation(renewed.token)).role).toBe('Intake Coordinator');
    expect((await error(() => access.acceptInvitation(renewed.token, {}))).message).toMatch(/Password is required/);
    await access.acceptInvitation(renewed.token, { name: 'ZZTEST Nadia Newer', password: 'violet-Harbor-lamp-1!', code: renewed.code! });
    expect((await people.directory(admin)).people.find((p) => p.user_id === added.user_id)).toMatchObject({ name: 'ZZTEST Nadia Newer', account_status: 'active', role_key: 'intake_coordinator' });
    const signedIn = await auth.api.signInEmail({ body: { email: right, password: 'violet-Harbor-lamp-1!' } });
    expect(signedIn.user.id).toBe(added.user_id);
    expect((await error(() => access.acceptInvitation(renewed.token, { password: 'zztest-Password-2!' }))).statusCode).toBe(404);
    expect((await error(() => access.correctEmail(admin, added.user_id, 'zz@example.test'))).message).toMatch(/has joined/);
    expect((await error(() => access.renewInvitation(admin, added.user_id))).message).toMatch(/already has access/);
  });

  it('cancels an invitation, marks outside people as external, leaves nothing behind when a detail is refused, and stops a role being given by someone without its permissions', async () => {
    const access = await import('../../src/modules/workforce/access.js');
    const role = async (key: string) => (await db.query<{ id: string }>(`select id from role where agency_id = $1 and key = $2`, [admin.agency.id, key]))[0]!.id;
    const stamp = Date.now();
    expect((await error(() => access.addStaffMember(admin, { name: 'ZZTEST Outside', email: `zztest.out.${stamp}@example.test`, roleId: '00000000-0000-0000-0000-000000000000' }))).message).toMatch(/Select a role/);
    const auditor = await role('auditor');
    expect((await error(() => access.addStaffMember(admin, { name: 'ZZTEST Outside', email: `zztest.out.${stamp}@example.test`, roleId: auditor, profile: { is_external: true } }))).message).toMatch(/Organization is required/);
    const outside = await access.addStaffMember(admin, { name: 'ZZTEST Outside', email: `zztest.out.${stamp}@example.test`, roleId: auditor, access_ends_on: '2099-12-31', profile: { is_external: true, external_organization: 'ZZTEST Audit Firm', start_date: '2026-01-05', supervisor_id: admin.user.id } });
    expect((await people.directory(admin)).people.find((p) => p.user_id === outside.user_id)).toMatchObject({ is_external: true, external_organization: 'ZZTEST Audit Firm' });
    await access.cancelInvitation(admin, { userId: outside.user_id });
    expect(await access.staffAccess(admin, outside.user_id)).toMatchObject({ status: 'deactivated', invitation: null, never_joined: true });
    expect((await error(() => access.readInvitation(outside.token))).statusCode).toBe(404);
    expect((await error(() => access.addStaffMember(admin, { name: 'ZZTEST Badnpi', email: `zztest.bad.${stamp}@example.test`, roleId: auditor, access_ends_on: '2099-12-31', profile: { npi: '1234567890', start_date: '2026-01-05', supervisor_id: admin.user.id } }))).statusCode).toBeGreaterThanOrEqual(400);
    expect((await people.directory(admin)).people.some((p) => p.name === 'ZZTEST Badnpi')).toBe(false);
    // Someone who may add staff but not manage roles cannot create an administrator.
    const permissions = new Set([...sam.permissions, 'setup.users']);
    const inviter: Ctx = { ...sam, permissions, can: (p: string) => permissions.has(p) };
    expect((await error(async () => access.addStaffMember(inviter, { name: 'ZZTEST Takeover', email: `zztest.admin.${stamp}@example.test`, roleId: await role('agency_admin') }))).message).toMatch(/permissions you do not have/);
    expect((await error(() => access.addStaffMember(cara, { name: 'ZZTEST No', email: `zztest.no.${stamp}@example.test`, roleId: auditor }))).statusCode).toBe(403);
  });

  it('asks for dates and a named person for a trainee, takes every detail at once, and lists and exports what changed', async () => {
    const access = await import('../../src/modules/workforce/access.js'); const { runAction } = await import('../../src/platform/actions.js'); const act = async (ctx: Ctx, name: string, input: unknown) => (await runAction(ctx, name, input)) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    const role = async (key: string) => (await db.query<{ id: string }>(`select id from role where agency_id = $1 and key = $2`, [admin.agency.id, key]))[0]!.id; const stamp = Date.now(); const trainee = await role('trainee'); const email = `zztest.full.${stamp}@example.test`;
    // Every one of the three facts is asked for, and an end before the start is refused.
    const facts = { start_date: plus(0), supervisor_id: sam.user.id }; for (const [profile, ends, said] of [[{ supervisor_id: sam.user.id }, plus(60), /Start date/], [facts, null, /Last day of access/], [{ start_date: plus(0) }, plus(60), /supervisor or approver/], [facts, plus(-1), /before the start date/]] as const) expect((await error(() => access.addStaffMember(admin, { name: 'ZZTEST Trainee', email: `zztest.tr.${stamp}@example.test`, roleId: trainee, access_ends_on: ends, profile }))).message).toMatch(said);
    expect((await error(async () => access.addStaffMember(admin, { name: 'ZZTEST Trainee', email: `zztest.tr.${stamp}@example.test`, roleId: trainee, moreRoleIds: [await role('care_manager')], access_ends_on: plus(60), profile: facts }))).message).toMatch(/one role only/);
    const added = await access.addStaffMember(admin, { name: 'ZZTEST Fia Full', email, roleId: await role('care_manager'), moreRoleIds: [await role('intake_coordinator')], access_ends_on: plus(90), time_zone: 'America/New_York', mobile_phone: '805-555-0143', license: { license_type: 'lcsw', identifier: 'ZZ123', state: 'CA', expiry_date: plus(300) }, profile: { legal_name: 'ZZTEST Fiona Full', start_date: plus(0) } });
    const listed = (await people.directory(admin)).people.find((p) => p.user_id === added.user_id)!; expect(listed).toMatchObject({ legal_name: 'ZZTEST Fiona Full', more_roles: ['Intake Coordinator'] });
    expect((await db.query(`select 1 from membership where agency_id = $1 and user_id = $2 and access_ends_on = $3::date`, [admin.agency.id, added.user_id, plus(90)])).length).toBe(1);
    // The export holds the people asked for and nobody else, and is itself on the trail. Without the right to export it is refused.
    const file = await act(admin, 'export_staff_list', { user_ids: [added.user_id] }); expect(file.lines).toBe(1); expect(file.csv).toContain('ZZTEST Fia Full'); expect(file.csv).toContain('Intake Coordinator'); expect(file.csv).not.toContain('Cara Manager'); expect((await error(() => act(cara, 'export_staff_list', {}))).statusCode).toBe(403);
    expect((await db.query(`select 1 from audit_log where agency_id = $1 and action = 'export' and summary like 'Exported the staff list (1 %'`, [admin.agency.id])).length).toBe(1);
    const history = await act(admin, 'list_access_history', { user_id: added.user_id }); expect(history.entries.length).toBeGreaterThan(0); expect(history.entries.every((e: { user_name: string }) => e.user_name === 'Avery Admin')).toBe(true); expect((await error(() => act(cara, 'list_access_history', { user_id: added.user_id }))).statusCode).toBe(403);
    expect((await error(() => act(admin, 'list_access_history', { user_id: 'nobody' }))).statusCode).toBe(404);
  });

  it('shows a person their work, and refuses someone who neither supervises nor manages them', async () => {
    const member = await engine.createRecord(admin, 'member', { first_name: 'ZZTEST', last_name: 'Workload', date_of_birth: '1980-01-01', care_manager_id: cara.user.id });
    await engine.createRecord(admin, 'task', { subject: 'ZZTEST call the member', assignee_id: cara.user.id, member_id: member.id, due_date: plus(1) });
    const mine = await work.staffWork(cara, cara.user.id);
    expect(mine.tasks.map((t) => (t as { subject?: string }).subject)).toContain('ZZTEST call the member');
    expect(mine.caseload).toMatchObject({ capacity: 2 });
    expect((await work.staffWork(sam, cara.user.id)).tasks.length).toBeGreaterThan(0);
    expect((await error(() => work.staffWork(tia, cara.user.id))).statusCode).toBe(403);
  });

  it('adds a person wholly or not at all, so a refused dialog can be saved again', async () => {
    const { addStaffMember } = await import('../../src/modules/workforce/access.js');
    const [role] = await db.query<{ id: string }>(`select id from role where agency_id = $1 and key = 'care_manager'`, [admin.agency.id]);
    const input = { name: 'ZZTEST Half Saved', email: `half-${Date.now()}@zztest-wf.test`, roleId: role!.id };
    await error(() => addStaffMember(admin, { ...input, mobile_phone: '12' }));
    expect(await db.query(`select 1 from membership m join "user" u on u.id = m.user_id where m.agency_id = $1 and u.email = $2`, [admin.agency.id, input.email])).toEqual([]);
    expect((await addStaffMember(admin, { ...input, mobile_phone: '8055550100' })).user_id).toBeTruthy();
  });

  it('saves a note for everybody or for nobody', async () => {
    const { runAction } = await import('../../src/platform/actions.js');
    const count = async () => (await db.query<{ n: number }>(`select count(*)::int as n from o_supervision_session where agency_id = $1`, [admin.agency.id]))[0]!.n;
    const before = await count();
    const session = { session_date: '2026-12-21', format: 'group', duration_minutes: 60, supervisor_id: admin.user.id };
    await expect(runAction(admin, 'record_group_supervision', { supervisee_ids: [cara.user.id, 'nobody-here'], session })).rejects.toThrow();
    expect(await count()).toBe(before);
    await runAction(admin, 'record_group_supervision', { supervisee_ids: [cara.user.id], session });
    expect(await count()).toBe(before + 1);
  });

  it('shows a supervision note to the two people in it, their supervisor and who manages staff, and to nobody else', async () => {
    const note = await engine.createRecord(sam, 'supervision_session', { supervisor_id: sam.user.id, supervisee_id: cara.user.id, session_date: today, format: 'individual', duration_minutes: 60, notes: 'ZZTEST private words' });
    for (const who of [admin, sam, cara]) expect((await engine.getRecord(who, 'supervision_session', note.id)).id).toBe(note.id);
    const listed = async (who: Ctx) => (await engine.listRecords(who, 'supervision_session', { pageSize: 100 })).records.map((r) => r.id);
    expect(await listed(cara)).toContain(note.id);
    expect(await listed(tia)).not.toContain(note.id);
    await error(() => engine.getRecord(tia, 'supervision_session', note.id));
  });

  it('keeps what is recorded about a colleague from the others', async () => {
    const target = await engine.createRecord(admin, 'productivity_target', { user_id: cara.user.id, metric: 'notes_signed', period: 'week', target: 5, effective_from: today });
    const check = await engine.createRecord(admin, 'exclusion_screening', { user_id: cara.user.id, list: 'oig_leie', checked_on: today, result: 'possible_match' }, { system: true });
    for (const [object, id] of [['productivity_target', target.id], ['exclusion_screening', check.id]] as const) {
      for (const who of [admin, cara, sam]) expect((await engine.getRecord(who, object, id)).id).toBe(id);
      await error(() => engine.getRecord(tia, object, id));
    }
  });

  it('shows the task of an incident or a referral without a member to who works on it, not to everybody who sees tasks', async () => {
    const task = await engine.createRecord(admin, 'task', { subject: 'ZZTEST Triage privacy incident', assignee_id: admin.user.id, source: 'Compliance', source_key: 'privacy_incident:zz:triage' }, { system: true });
    const director = await person2('Dee Director', 'executive_director');
    expect((await engine.getRecord(admin, 'task', task.id)).id).toBe(task.id);
    await error(() => engine.getRecord(director, 'task', task.id));
    await error(() => engine.getRecord(tia, 'task', task.id));
  });
});
