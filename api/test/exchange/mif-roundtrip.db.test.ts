// The member file round trip, end to end, with the two synthetic CenCal member files a reviewer built
// (fixtures/: November and December 2026, every person ZZFRESH and fictional). It follows the members from the
// plan's file to the member record, the case, the care manager's access, the workflow's intake, and back out in
// the monthly return file, including the edge cases: a homeless member, a dual with a skilled nursing facility,
// a minor with a guardian, the same member twice, a person already referred by a hospital, a non-standard ID,
// a row with no ID, a row of bad formats, a move, a termination, a dropped member and a returning one.
//   TEST_DATABASE_URL=postgres://localhost:5432/supportsync_test_main npx vitest run test/exchange/mif-roundtrip.db.test.ts
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import type { RecordRow } from '../../src/platform/types.js';

const url = process.env.TEST_DATABASE_URL;
const NOV = 'MIF_1245319599_HARBOR_M_112026_11302026080000.csv';
const DEC = 'MIF_1245319599_HARBOR_M_122026_12182026080000.csv';
const fixture = (name: string) => readFileSync(path.join(import.meta.dirname, 'fixtures', name));

describe.skipIf(!url)('member file round trip with the synthetic CenCal files', () => {
  let db: typeof import('../../src/db/client.js');
  let engine: typeof import('../../src/platform/engine.js');
  let inbound: typeof import('../../src/modules/exchange/inbound.js');
  let outbound: typeof import('../../src/modules/exchange/outbound.js');
  let profiles: typeof import('../../src/modules/exchange/profiles.js');
  let packaging: typeof import('../../src/modules/exchange/packaging.js');
  let store: typeof import('../../src/modules/exchange/store.js');
  let admin: Ctx; let casey: Ctx; let intake: Ctx;
  let payer: RecordRow;
  let hospitalReferral: RecordRow;

  const ctxFor = async (agencyId: string, userId: string): Promise<Ctx> => {
    const [row] = await db.query<Record<string, unknown>>(
      `select m.id as m_id, m.role_id, m.team_id, m.credentials, m.preferences, r.key, r.name as r_name, r.record_access, r.permissions, u.name, u.email, row_to_json(a) as agency
         from staff_account m join role r on r.id = m.role_id join agency a on a.id = m.agency_id join "user" u on u.id = m.user_id where m.agency_id = $1 and m.user_id = $2`, [agencyId, userId]);
    const permissions = new Set(row!.permissions as string[]);
    return {
      user: { id: userId, name: String(row!.name), email: String(row!.email) }, agency: row!.agency as Ctx['agency'],
      membership: { id: String(row!.m_id), role_id: String(row!.role_id), team_id: (row!.team_id as string | null) ?? null, title: null, credentials: null, preferences: {} },
      role: { id: String(row!.role_id), key: String(row!.key), name: String(row!.r_name), record_access: row!.record_access as 'all' | 'team' | 'own' }, permissions, can: (p) => permissions.has(p), ip: 'test', userAgent: 'test',
    };
  };
  const member = async (first: string) => (await db.query<Record<string, any>>(`select * from o_member where agency_id = $1 and first_name = $2 and last_name = 'ZZFRESH' and deleted_at is null`, [admin.agency.id, first]))[0]!;
  const recordsOf = (table: string, memberId: string, extra = '') => db.query<Record<string, any>>(`select * from ${table} where agency_id = $1 and member_id = $2 and deleted_at is null ${extra}`, [admin.agency.id, memberId]);
  const rowsOf = (fileId: string) => db.query<Record<string, any>>(`select * from exchange_file_row where file_id = $1 order by row_index`, [fileId]);
  const receive = (name: string, data: Buffer, as: Ctx = intake) => inbound.receiveInbound(as, { kind: 'MIF', payerId: payer.id, fileName: name, data, source: 'upload' });

  /** Rows with wrong values wait; the person says to take them in without those values, and applies the file. */
  const takeIn = async (as: Ctx, fileId: string) => {
    const held = (await rowsOf(fileId)).filter((r) => r.match_status === 'review' && r.fits); await import('../../src/modules/exchange/queue.js');
    if (held.length) expect(await (await import('../../src/platform/actions.js')).runAction(as, 'take_in_plan_file_rows', { row_ids: held.map((r) => r.id) })).toMatchObject({ failed: [] });
    return inbound.applyInbound(as, fileId, { acknowledgeNotConfirmed: true });
  };

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:4310', NODE_ENV: 'test', DISABLE_JOBS: 'true', UPLOAD_DIR: mkdtempSync(path.join(tmpdir(), 'zzfresh-mif-')) });
    await import('../../src/objects/index.js');
    db = await import('../../src/db/client.js');
    engine = await import('../../src/platform/engine.js');
    inbound = await import('../../src/modules/exchange/inbound.js');
    outbound = await import('../../src/modules/exchange/outbound.js');
    profiles = await import('../../src/modules/exchange/profiles.js');
    packaging = await import('../../src/modules/exchange/packaging.js');
    store = await import('../../src/modules/exchange/store.js');
    const { runMigrations } = await import('../../src/db/migrate.js');
    const { syncObjectTables } = await import('../../src/platform/ddl.js');
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js');
    const { installCasework } = await import('../../src/modules/casework/engine.js');
    await runMigrations();
    await syncObjectTables();
    installCasework();
    const slug = `zzfresh-mif-${Date.now()}`;
    const agency = await createAgency({ name: 'Harbor Community Care (demo)', slug, legalName: 'Harbor Community Care Services (fictional)', npi: '1245319599' });
    await db.query(`update agency set phone = '8055550199' where id = $1`, [agency.id]);
    const pw = 'violet-Harbor-lamp-1!';
    const adminId = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles.agency_admin!, name: 'Avery Admin', email: `admin@${slug}.test`, password: pw });
    const caseyId = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles.care_manager!, name: 'Casey Caremanager', email: `cm@${slug}.test`, password: pw });
    const intakeId = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles.intake_coordinator!, name: 'Indy Intake', email: `intake@${slug}.test`, password: pw });
    [admin, casey, intake] = await Promise.all([ctxFor(agency.id, adminId), ctxFor(agency.id, caseyId), ctxFor(agency.id, intakeId)]);
    payer = await engine.createRecord(admin, 'payer', { name: 'CenCal Health', short_name: 'CenCal', type: 'medi_cal_mcp', status: 'active' }, { system: true });
    const ecm = await engine.createRecord(admin, 'program', { name: 'Enhanced Care Management', code: 'ECM', type: 'ecm', status: 'active' }, { system: true });
    await profiles.ensureDefaults(admin);
    // Felix was referred by a hospital before the plan assigned him: a referral with his name and birth date, no member yet.
    hospitalReferral = await engine.createRecord(intake, 'referral', { direction: 'in', status: 'new', origin: 'hospital', program_id: ecm.id, person_first_name: 'Felix', person_last_name: 'ZZFRESH', person_dob: '1966-02-28', received_at: '2026-11-10T17:00:00Z' }, { system: true });
  }, 180_000);

  afterAll(async () => { await db?.pool.end(); });

  let novId = '';
  it('intake staff receive the November file; repeated, unreadable and ID-less rows are handled, and the totals match the rows', async () => {
    expect(intake.can('exchange_file.create') && intake.can('exchange_file.edit')).toBe(true);
    const { file } = await receive(NOV, fixture(NOV));
    novId = file.id;
    expect(file).toMatchObject({ status: 'checked', row_count: 10, scope: 'full' });
    const rows = await rowsOf(file.id);
    const byName = (first: string) => rows.filter((r) => r.raw['Member First Name'] === first);
    // Elena is on the file twice: the first row is used, the second kept and not applied.
    expect(byName('Elena').map((r) => [r.match_status, r.fits])).toEqual([['review', 'new'], ['skipped', null]]);
    expect(byName('Elena')[1]!.problems.some((p: { code: string }) => p.code === 'repeated')).toBe(true);
    expect(byName('Nocin')[0]!.match_status).toBe('invalid');
    expect(byName('Badrow')[0]!.match_status).toBe('invalid');
    const warnings = rows.reduce((n, r) => n + r.problems.filter((p: { level: string }) => p.level === 'warning').length, 0);
    const errors = rows.reduce((n, r) => n + r.problems.filter((p: { level: string }) => p.level === 'error').length, 0);
    expect(Number(file.warning_count)).toBe(warnings + (file.header_problems as Array<{ level: string }>).filter((p) => p.level === 'warning').length);
    expect(Number(file.error_count)).toBe(errors + (file.header_problems as Array<{ level: string }>).filter((p) => p.level === 'error').length);
  });

  it('applying puts the plan’s data on the member record: languages, sex, state, race code as sent, primary care clinic', async () => {
    const outcome = await takeIn(intake, novId);
    expect(outcome.summary.failed).toBe(0);
    const alma = await member('Alma');
    expect(alma).toMatchObject({ spoken_language: 'spanish', written_language: 'english', sex_at_birth: 'F', state: 'CA', zip: '93454', plan_race_code: '7', cin: '91000001A' });
    const [pcp] = await db.query<Record<string, any>>(`select name, npi from o_organization where id = $1`, [alma.pcp_organization_id]);
    expect(pcp).toEqual({ name: 'ZZ Fictional Community Clinic', npi: '1234567893' });
    // The homeless member: no fixed address, never the 99999 placeholder ZIP. The file says homeless, not where they
    // sleep, so housing status is left for staff (no invented "unsheltered").
    expect(await member('Bruno')).toMatchObject({ no_fixed_address: true, housing_status: null, zip: null, phone: null });
    // A non-standard plan ID is kept as the plan member ID, not as a Medi-Cal ID.
    expect(await member('Gil')).toMatchObject({ cin: null, plan_member_id: 'CC7700123' });
  });

  it('…and its health facts as records marked as coming from the plan: conditions, emergency and hospital use, medications', async () => {
    const alma = await member('Alma');
    expect((await recordsOf('o_diagnosis', alma.id)).map((d) => [d.description, d.source, d.status]).sort()).toEqual([['Diabetes', 'plan', 'active'], ['Hypertension', 'plan', 'active']]);
    const stays = await recordsOf('o_transition_event', alma.id, 'order by admit_date');
    expect(stays.map((s) => [s.type, String(s.admit_date).slice(0, 10), s.facility, s.source])).toEqual([
      ['hospital_admission', '2026-08-02', 'ZZ Marian Fictional Medical Center', 'plan'], ['ed_visit', '2026-09-14', 'ZZ Marian Fictional Medical Center', 'plan'],
    ]);
    expect(stays.every((s) => s.follow_up_due === null)).toBe(true); // past stays from the plan do not open follow-ups
    expect((await recordsOf('o_medication', alma.id, 'order by name')).map((m) => [m.name, m.dose, m.prescriber, m.source])).toEqual([
      ['lisinopril', '10mg', 'ZZ Dr. Fictional Prescriber', 'plan'], ['metformin', '500mg', 'ZZ Dr. Fictional Prescriber', 'plan'],
    ]);
    // The minor: the guardian is a family contact marked as guardian; the emergency contact is the same person, so not added twice.
    const dario = await member('Dario');
    expect((await recordsOf('o_member_contact', dario.id)).map((c) => [c.first_name, c.last_name, c.relationship, c.is_guardian, c.phone])).toEqual([['Gina', 'ZZFRESH', 'legal_guardian', true, '+18055550144']]);
  });

  it('the person already referred by a hospital is linked, not referred twice; plan tasks go to the person who works the referral, not to whoever applied', async () => {
    const felix = await member('Felix');
    const referrals = await recordsOf('o_referral', felix.id);
    expect(referrals.map((r) => r.id)).toEqual([hospitalReferral.id]);
    expect(referrals[0]).toMatchObject({ payer_id: payer.id, person_cin: '91000006F' });
    const tasks = await db.query<{ assignee_id: string | null; owner_id: string | null }>(`select assignee_id, owner_id from o_task where agency_id = $1 and source = 'Plan data files' and subject not in ('Check the plan file and apply it', 'Confirm the coverage that the plan file lists', 'Decide on the open rows of the plan file')`, [admin.agency.id]); // work on the file itself stays with whoever applied it
    expect(tasks.length).toBeGreaterThan(0);
    expect(tasks.filter((t) => t.assignee_id === admin.user.id)).toEqual([]);
    expect(tasks.every((t) => t.assignee_id !== null)).toBe(true);
    const alma = await member('Alma');
    const [ref] = await recordsOf('o_referral', alma.id);
    // The referral itself gets an owner and a backup on arrival (flow a_inbox): an intake coordinator by workload.
    const [owner] = await db.query<{ key: string }>(`select r.key from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.user_id = $2`, [admin.agency.id, ref!.owner_id]);
    expect(owner?.key).toBe('intake_coordinator');
  });

  let almaEpisode: RecordRow;
  it('intake work joins the case when it opens: the plan’s authorization and the eligibility answer', async () => {
    const alma = await member('Alma');
    await engine.createRecord(intake, 'eligibility_check', { member_id: alma.id, payer_id: payer.id, service_date: '2026-12-15', status: 'active', active: true, run_at: '2026-12-15T18:00:00Z', method: 'manual' }, { system: true });
    const [ref] = await recordsOf('o_referral', alma.id);
    await engine.updateRecord(intake, 'referral', ref!.id, { status: 'converted' }, { system: true });
    const [episode] = await recordsOf('o_episode', alma.id);
    almaEpisode = episode as RecordRow;
    expect(episode).toMatchObject({ referral_id: ref!.id, care_manager_id: null, populations: ['avoidable_utilization'] });
    expect(String(episode!.eligibility_verified_on).slice(0, 10)).toBe('2026-12-15');
    const [auth] = await recordsOf('o_authorization', alma.id);
    expect(auth!.episode_id).toBe(episode!.id);
    // The plan's number is its outreach authorization (CenCal's A number, or unclear): it joins the case, but its dates are not the ECM benefit.
    expect(auth!.type).toBe('outreach');
    expect(episode!.benefit_start).toBeNull();
  });

  it('the care manager a supervisor assigns can open the member and everything recorded about them', async () => {
    const alma = await member('Alma');
    await expect(engine.getRecord(casey, 'member', alma.id)).rejects.toThrow(/not found/i);
    await engine.updateRecord(admin, 'episode', String(almaEpisode.id), { care_manager_id: casey.user.id }, { system: true });
    expect((await engine.getRecord(casey, 'member', alma.id)).id).toBe(alma.id);
    expect((await engine.getRecord(casey, 'episode', String(almaEpisode.id))).id).toBe(almaEpisode.id);
    const [dx] = await recordsOf('o_diagnosis', alma.id);
    expect((await engine.getRecord(casey, 'diagnosis', dx!.id)).id).toBe(dx!.id);
    const listed = await engine.listRecords(casey, 'member', {});
    expect(listed.records.map((r) => r.id)).toEqual([alma.id]); // only the caseload, not every member the plan sent
  });

  it('enrollment starts when the member agrees, never back-dated to the authorization, so outreach stays in the tracker', async () => {
    const alma = await member('Alma');
    await engine.createRecord(casey, 'outreach_attempt', { member_id: alma.id, episode_id: almaEpisode.id, attempted_at: '2026-12-02T18:00:00Z', method: 'phone', outcome: 'no_answer', staff_id: casey.user.id }, { system: true });
    await engine.createRecord(casey, 'outreach_attempt', { member_id: alma.id, episode_id: almaEpisode.id, attempted_at: '2026-12-09T18:00:00Z', method: 'in_person', outcome: 'reached', staff_id: casey.user.id }, { system: true });
    await engine.updateRecord(casey, 'episode', String(almaEpisode.id), { engagement_status: 'accepted', engagement_status_date: '2026-12-09' }, { system: true });
    // Agreeing is not yet enrollment: the first ECM service is.
    expect((await engine.getRecord(admin, 'episode', String(almaEpisode.id), { system: true })).stage).toBe('outreach');
    // The enrollment gate: her sharing choice, an active coverage answer and the plan's ECM authorization (the file only
    // carried the outreach authorization, which never covers services).
    await engine.createRecord(casey, 'authorization', { member_id: alma.id, episode_id: almaEpisode.id, payer_id: payer.id, type: 'initial', status: 'approved', decision_on: '2026-12-08', start_date: '2026-12-08', end_date: '2027-12-07' }, { system: true });
    await engine.createRecord(casey, 'consent', { member_id: alma.id, type: 'ascmi_ab133', declined: true, declined_on: '2026-12-09' }, { system: true });
    await engine.createRecord(casey, 'eligibility_check', { member_id: alma.id, payer_id: payer.id, service_date: '2026-12-09', active: true, run_at: '2026-12-09T18:00:00Z' }, { system: true });
    const note = await engine.createRecord(casey, 'note', { member_id: alma.id, episode_id: almaEpisode.id, type: 'care_coordination', service_date: '2026-12-10', status: 'draft' }, { system: true });
    await engine.updateRecord(casey, 'note', note.id, { status: 'signed' }, { system: true });
    // The care manager confirms it.
    await (await import('../../src/platform/actions.js')).runAction(admin, 'confirm_enrollment', { episode_id: almaEpisode.id });
    const episode = await engine.getRecord(admin, 'episode', String(almaEpisode.id), { system: true });
    expect(episode.stage).toBe('enrolled');
    expect(String(episode.enrolled_on).slice(0, 10)).toBe('2026-12-10');
    expect(String(episode.benefit_start).slice(0, 10)).toBe('2026-12-10');
    expect((await member('Alma')).status).toBe('active');
  });

  it('a homeless member needs four outreach attempts, as CenCal requires for hard-to-reach members', async () => {
    const bruno = await member('Bruno');
    const [ref] = await recordsOf('o_referral', bruno.id);
    await engine.updateRecord(intake, 'referral', ref!.id, { status: 'converted' }, { system: true });
    const [episode] = await recordsOf('o_episode', bruno.id);
    expect(episode!.populations).toContain('homeless_adult');
    expect(episode!.outreach_attempts_required).toBe(4);
  });

  let decId = '';
  it('the December file: a move updates the member with a task to confirm; Continuing is not a change; only usable members are reported as gone', async () => {
    const { file } = await receive(DEC, fixture(DEC));
    decId = file.id;
    const changes = file.changes as { new: number; changed: number; same: number; dropped: Array<{ name: string }> };
    expect(changes.dropped.map((d) => d.name)).toEqual(['ZZFRESH, Dario']); // not the unreadable rows of November
    const rows = await rowsOf(file.id);
    const change = (first: string) => rows.find((r) => r.raw['Member First Name'] === first)!.change;
    expect(change('Bruno')).toBe('same'); // New → Continuing only
    expect(change('Alma')).toBe('changed');
    expect(change('Carmen')).toBe('changed'); // Termed is a change
    await takeIn(intake, file.id);
    // The move is not written over what is on the record: a person decides, and the address is one decision.
    const alma = await member('Alma'); expect(alma).toMatchObject({ street: '101 Fictional Ave' }); const { runAction } = await import('../../src/platform/actions.js');
    const { members } = await runAction(admin, 'list_plan_file_values', { member_id: alma.id }) as any; expect(members[0].values.map((v: any) => v.part).sort()).toEqual(expect.arrayContaining(['address', 'phone']));
    await runAction(admin, 'decide_plan_file_values', { take: members[0].values.map((v: any) => v.id) });
    expect(await member('Alma')).toMatchObject({ street: '800 Moved Fictional Blvd', city: 'Lompoc', phone: '+18055550901' });
    expect(await db.query(`select 1 from o_task where agency_id = $1 and subject like '%ZZFRESH, Carmen%Termed%'`, [admin.agency.id])).toHaveLength(1);
  });

  it('a weekly additions file is recognised from its rows (no Continuing members) whatever its name, and staff can correct it', async () => {
    const text = fixture(DEC).toString('utf8').split('\n');
    const additions = Buffer.from([text[0], text.find((l) => l.startsWith('91000010K'))].join('\n') + '\n');
    // A name with neither _W_ nor _M_, as a plan might send it.
    const { file } = await receive('ZZFRESH_CenCal_weekly_2026-12-19.csv', additions);
    expect(file.scope).toBe('additions');
    expect((file.counts as { scopeReason: string }).scopeReason).toMatch(/current list|Continuing|days/);
    expect((file.changes as { dropped: unknown[] } | null)?.dropped ?? []).toEqual([]);
    // Said to be a full list by mistake: everyone else would count as gone. Correcting it back clears that.
    const asFull = await inbound.setScope(admin, file.id, 'full');
    expect((asFull.changes as { dropped: unknown[] }).dropped.length).toBeGreaterThan(3);
    const back = await inbound.setScope(admin, file.id, 'additions');
    expect((back.changes as { dropped: unknown[] }).dropped).toEqual([]);
  });

  it('placeholder text from the plan never becomes a record; the named nursing facility is kept on the care team', async () => {
    const text = fixture(NOV).toString('utf8').split('\n');
    const header = text[0]!;
    const cols = header.split(',');
    // A new fictional member whose pharmacy and prescriber cells say "None on file", with a skilled nursing facility.
    const row = text.find((l) => l.startsWith('91000003C'))!.replace(/91000003C/g, '91000077Z').replace(/Carmen/g, 'Petra').replace('metformin 500mg; lisinopril 10mg', 'None on file').replace('ZZ Dr. Fictional Prescriber', 'None on file');
    void cols;
    const { file } = await receive('ZZFRESH_placeholder_test.csv', Buffer.from([header, row].join('\n') + '\n'), admin);
    await takeIn(admin, file.id);
    const petra = await member('Petra');
    expect(await recordsOf('o_medication', petra.id)).toEqual([]);
    const team = await recordsOf('o_care_team_member', petra.id);
    expect(team.map((t) => t.name)).toEqual(['ZZ Fictional Skilled Nursing']);
  });

  // ---- second live review (21 Dec): regressions ----
  const parseCsv = (line: string) => { const out: string[] = []; let cur = ''; let q = false; for (const ch of line) { if (ch === '"') q = !q; else if (ch === ',' && !q) { out.push(cur); cur = ''; } else cur += ch; } out.push(cur); return out; };
  const toCsv = (cells: string[]) => cells.map((c) => (/[",]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(',');
  const novLines = () => fixture(NOV).toString('utf8').split('\n').filter(Boolean);
  const edited = (base: string, changes: Record<string, string>) => {
    const header = parseCsv(novLines()[0]!);
    const cells = parseCsv(base);
    for (const [label, value] of Object.entries(changes)) { const i = header.indexOf(label); if (i < 0) throw new Error(`no column ${label}`); cells[i] = value; }
    return toCsv(cells);
  };
  const PERIOD = 'Member Information File Reporting Period';
  const TYPE = 'ECM Member Record: New/Continuing/Returned/Termed (final report)';

  it('a file reporting one week is additions, even with a member resent as Continuing and no "weekly" in its name', async () => {
    const lines = novLines();
    const alma = lines.find((l) => l.startsWith('91000001A'))!;
    const rows = [
      edited(alma, { [PERIOD]: '12/13/2026.12/19/2026', [TYPE]: 'Continuing' }),
      edited(alma.replace(/91000001A/g, '91000088Q').replace(/Alma/g, 'Quinn'), { [PERIOD]: '12/13/2026.12/19/2026', [TYPE]: 'New' }),
    ];
    const { file } = await receive('ZZFRESH_plan_file_2026-12-19.csv', Buffer.from([lines[0], ...rows].join('\n') + '\n'));
    expect(file.scope).toBe('additions');
    expect((file.counts as { scopeReason: string }).scopeReason).toMatch(/7 days/);
    expect((file.changes as { dropped: unknown[] } | null)?.dropped ?? []).toEqual([]);
  });

  it('a row with a wrong value waits for a person; placeholders and zero counts never become records; a Termed stranger is not set up', async () => {
    const lines = novLines();
    const base = lines.find((l) => l.startsWith('91000002B'))!;
    const rows = [
      // A phone that breaks the layout: held for a person.
      edited(base.replace(/91000002B/g, '91000089R').replace(/Bruno/g, 'Rex'), { 'Member Primary Phone Number': '12345', 'Member Homelessness Indicator': '0', 'Member Residential Zip Code': '93454', 'Member Mailing Zip Code': '93454', 'Member Residential Address': '5 Fictional Rd', 'Member Mailing Address': '5 Fictional Rd' }),
      // Zero ER visits with "None on file" as the facility, and "Unknown" as the best time.
      edited(base.replace(/91000002B/g, '91000090S').replace(/Bruno/g, 'Saul'), { 'Emergency Room admissions in previous six (6) months, count': '0', 'Emergency Room admission, facility name': 'None on file', 'Inpatient days in previous six (6) months, count': '0', 'Inpatient admission, facility name': 'None on file', 'Best Contact Time for Member/Caregiver': 'Unknown' }),
      // Someone the plan lists as Termed who was never assigned here.
      edited(base.replace(/91000002B/g, '91000091T').replace(/Bruno/g, 'Tess'), { [TYPE]: 'Termed' }),
    ];
    const { file } = await receive('ZZFRESH_review_rows.csv', Buffer.from([lines[0], ...rows].join('\n') + '\n'), admin);
    const stored = await rowsOf(file.id);
    expect(stored.find((r) => r.raw['Member First Name'] === 'Rex')!.match_status).toBe('review');
    await (await import('../../src/platform/actions.js')).runAction(admin, 'take_in_plan_file_rows', { row_ids: stored.filter((r) => r.fits && r.raw['Member First Name'] !== 'Rex').map((r) => r.id) });
    await inbound.applyInbound(admin, file.id, { acknowledgeNotConfirmed: true });
    const saul = await member('Saul');
    expect(await recordsOf('o_transition_event', saul.id)).toEqual([]);
    expect(saul.best_time).toBeNull();
    expect(await db.query(`select 1 from o_member where agency_id = $1 and first_name = 'Tess' and last_name = 'ZZFRESH'`, [admin.agency.id])).toEqual([]);
    expect(await db.query(`select 1 from o_member where agency_id = $1 and first_name = 'Rex' and last_name = 'ZZFRESH'`, [admin.agency.id])).toEqual([]);
  });

  it('a service note never carries the plan’s outreach authorization', async () => {
    const bruno = await member('Bruno');
    const [episode] = await recordsOf('o_episode', bruno.id);
    const [outreachAuth] = await recordsOf('o_authorization', bruno.id, `and type = 'outreach'`);
    expect(outreachAuth).toBeDefined();
    // Listed in the plan's file, it covers nothing until a person confirms it.
    await import('../../src/modules/exchange/proposals.js'); await (await import('../../src/platform/actions.js')).runAction(admin, 'confirm_plan_file_authorizations', { authorization_ids: [outreachAuth!.id] });
    const note = await engine.createRecord(casey, 'note', { member_id: bruno.id, episode_id: episode!.id, type: 'care_coordination', service_date: '2026-12-16', status: 'draft' }, { system: true });
    expect((await engine.getRecord(admin, 'note', note.id, { system: true })).authorization_id ?? null).toBeNull();
    const attempt = await engine.createRecord(casey, 'note', { member_id: bruno.id, episode_id: episode!.id, type: 'outreach', service_date: '2026-12-16', status: 'draft' }, { system: true });
    expect((await engine.getRecord(admin, 'note', attempt.id, { system: true })).authorization_id).toBe(outreachAuth!.id);
  });

  it('the December return file has a row for every member on the plan’s list, with ID and name, and does not send old details as new', async () => {
    const file = await outbound.startOutbound(admin, { kind: 'ECM_RTF', payerId: payer.id, periodStart: '2026-12-01', periodEnd: '2026-12-31' });
    const rows = await rowsOf(file.id);
    const names = await db.query<{ first_name: string }>(`select first_name from o_member where id = any($1::uuid[]) order by first_name`, [rows.map((r) => r.member_id)]);
    // Everyone on the December list (Dario left), including those still waiting for outreach and Carmen, Termed this month.
    expect(names.map((n) => n.first_name)).toEqual(['Alma', 'Bruno', 'Carmen', 'Elena', 'Felix', 'Gil', 'Ines', 'Petra', 'Saul']); // Ines, Petra and Saul came in additions files
    const row = (first: string) => rows.find((r) => r.member_label?.endsWith(first))!;
    expect(row('Alma').values).toMatchObject({ 'ECM_RTF.T5.02': '0', 'ECM_RTF.T5.06': '0', 'ECM_RTF.T5.27': '3', 'ECM_RTF.T5.29': 'Casey Caremanager' });
    expect(row('Elena').values['ECM_RTF.T5.27']).toBe('1'); // Pending Outreach
    expect(row('Alma').extras).toMatchObject({ 'Medi-Cal Member Client Index Number (CIN)': '91000001A', 'Member Last Name': 'ZZFRESH', 'Member First Name': 'Alma', 'Member Date of Birth (MM/DD/YYYY)': '03/14/1971' });
    // The written file starts with the proposed identity columns.
    const profile = profiles.toProfile((await profiles.profileForPayer(admin, payer.id))!);
    const header = packaging.headerSlots(profile, 'ECM_RTF').map((s) => s.header);
    expect(header.slice(0, 4)).toEqual(['Medi-Cal Member Client Index Number (CIN)', 'Member Last Name', 'Member First Name', 'Member Date of Birth (MM/DD/YYYY)']);
    void store;
  });

  it('the outreach tracker keeps Alma’s attempts, made before she enrolled', async () => {
    const file = await outbound.startOutbound(admin, { kind: 'OUTREACH', payerId: payer.id, periodStart: '2026-12-01', periodEnd: '2026-12-31' });
    const rows = await rowsOf(file.id);
    expect(rows.filter((r) => r.member_label === 'ZZFRESH, Alma').map((r) => r.values['OUTREACH.T1.03'] ?? Object.values(r.values)[2])).toHaveLength(2);
  });
});
