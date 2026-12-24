// The contacts an ECM return file reports, against a count by hand, and ECM after a release from custody: the same benefit, in the same file, one row per member.
// Every person and ID here is fictional.   TEST_DATABASE_URL=… npx vitest run test/exchange/contacts.db.test.ts
import { cinKey } from '../cin.js';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import type { RecordRow } from '../../src/platform/types.js';
import { mifRow } from './samples.js';

const url = process.env.TEST_DATABASE_URL;
const COUNTS = ['ECM_RTF.T6.01', 'ECM_RTF.T6.02', 'ECM_RTF.T6.03', 'ECM_RTF.T6.04'];

describe.skipIf(!url)('contacts in the ECM return file', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let outbound: typeof import('../../src/modules/exchange/outbound.js'); let inbound: typeof import('../../src/modules/exchange/inbound.js');
  let ctx: Ctx; let careManagerId: string; let payer: RecordRow; let ecm: RecordRow; let release: RecordRow; let fileId: string; let writeMif: (rows: ReturnType<typeof mifRow>[]) => Promise<Buffer>;
  const make = (object: string, data: Record<string, unknown>) => engine.createRecord(ctx, object, data, { system: true });
  let n = 0;
  const person = (first: string) => make('member', { first_name: first, last_name: 'ZZTEST', date_of_birth: '1980-05-05', cin: `9000010${++n}A`, status: 'active' });
  const kase = (m: RecordRow, program: RecordRow, data: Record<string, unknown>) => make('episode', { member_id: m.id, program_id: program.id, payer_id: payer.id, care_manager_id: careManagerId, ...data });
  /** Notes as they stand in the record: [day, method, what differs]. */
  const notes = async (m: RecordRow, e: RecordRow, rows: Array<[string, string, Record<string, unknown>?]>) => {
    for (const [on, method, more = {}] of rows) {
      const v = { type: 'care_coordination', status: 'signed', member_present: true, encounter_status: 'completed', ...more } as Record<string, unknown>;
      await db.query(`insert into o_note (agency_id, member_id, episode_id, number, type, status, service_date, contact_method, member_present, encounter_status) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`, [ctx.agency.id, m.id, e.id, `ZZN-${++n}`, v.type, v.status, on, method, v.member_present, v.encounter_status]);
    }
  };
  const attempt = (m: RecordRow, e: RecordRow, on: string, method: string) => make('outreach_attempt', { member_id: m.id, episode_id: e.id, attempted_at: `${on}T20:00:00Z`, method, outcome: 'no_answer', staff_id: careManagerId });
  const rowsOf = async (m: RecordRow) => (await db.query<Record<string, any>>(`select * from exchange_file_row where file_id = $1 and member_id = $2 order by row_index`, [fileId, m.id]));
  const codes = (r: Record<string, any>) => r.problems.map((p: { code: string }) => p.code);
  const counts = (r: Record<string, any>) => COUNTS.map((c) => Number(r.values[c]));
  let ana: RecordRow; let bo: RecordRow; let cy: RecordRow; let anaCase: RecordRow; let boRelease: RecordRow; let boEcm: RecordRow;

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true', UPLOAD_DIR: mkdtempSync(path.join(tmpdir(), 'zztest-contacts-')) });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); outbound = await import('../../src/modules/exchange/outbound.js'); inbound = await import('../../src/modules/exchange/inbound.js');
    const profiles = await import('../../src/modules/exchange/profiles.js'); const packaging = await import('../../src/modules/exchange/packaging.js'); const { runMigrations } = await import('../../src/db/migrate.js'); const { syncObjectTables } = await import('../../src/platform/ddl.js'); const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js');
    await runMigrations(); await syncObjectTables();
    const slug = `zztest-contacts-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Contacts Agency', slug, legalName: 'ZZTEST Community Care', npi: '1234567893' }); await db.query(`update agency set phone = '8055550199' where id = $1`, [agency.id]);
    const adminId = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles.agency_admin!, name: 'Avery Admin', email: `admin@${slug}.test`, password: 'violet-Harbor-lamp-1!' });
    careManagerId = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles.care_manager!, name: 'Casey Caremanager', email: `cm@${slug}.test`, password: 'violet-Harbor-lamp-1!' });
    const [row] = await db.query<Ctx['agency']>(`select * from agency where id = $1`, [agency.id]);
    ctx = { agency: row!, user: { id: adminId, name: 'Avery Admin', email: `admin@${slug}.test` }, membership: { id: '', role_id: agency.roles.agency_admin!, team_id: null, title: null, credentials: null, preferences: {} }, role: { id: agency.roles.agency_admin!, key: 'agency_admin', name: 'Agency Admin', record_access: 'all' }, permissions: new Set<string>(), can: () => true, ip: 'test', userAgent: 'test' };
    payer = await make('payer', { name: 'CenCal Health', short_name: 'CenCal', type: 'medi_cal_mcp', status: 'active', ack_window_days: 3 });
    ecm = await make('program', { name: 'Enhanced Care Management', code: 'ECM', type: 'ecm', status: 'active' }); release = await make('program', { name: 'Justice-involved ECM after release', code: 'JIECM', type: 'reentry', status: 'active' });
    await profiles.ensureDefaults(ctx); const profile = profiles.toProfile((await profiles.profileForPayer(ctx, payer.id))!); writeMif = async (rows) => (await packaging.writePlanFile(profile, 'MIF', rows)).buffer;

    ana = await person('Ana'); anaCase = await kase(ana, ecm, { stage: 'enrolled', assigned_on: '2026-01-20', enrolled_on: '2026-02-05', benefit_start: '2026-02-05' });
    await attempt(ana, anaCase, '2026-02-02', 'in_person');
    await notes(ana, anaCase, [
      ['2026-02-02', 'in_person', { type: 'outreach' }], ['2026-02-03', 'phone'], // before the start: outreach, the second without an attempt
      ['2026-02-05', 'in_person', { type: 'home_visit' }], ['2026-02-14', 'street'], ['2026-02-20', 'in_person', { status: 'amended' }], // in person: 3
      ['2026-02-08', 'phone'], ['2026-02-09', 'video'], // by phone or video: 2
      ['2026-02-10', 'in_person', { type: 'supervision' }], ['2026-02-11', 'phone', { type: 'administrative' }], // no contact with anybody
      ['2026-02-12', 'in_person', { member_present: false }], ['2026-02-13', 'collateral'], // only a relative or a provider
      ['2026-02-16', 'in_person', { encounter_status: 'no_show' }], ['2026-02-17', 'phone', { encounter_status: 'attempted' }], // the member was not reached
      ['2026-02-17', 'phone', { status: 'draft' }], ['2026-02-18', 'phone', { status: 'entered_in_error' }], ['2026-02-18', 'phone', { status: 'superseded' }], ['2026-02-19', 'in_person', { status: 'pending_cosign' }], // not signed, or not true
      ['2026-02-21', 'text'], // the file has no column for it
      ['2026-01-31', 'phone'], ['2026-03-01', 'phone'], // outside the period
    ]);
    // Both cases open for one member, as they stand from before the rule that refuses the second.
    bo = await person('Bo'); boEcm = await kase(bo, ecm, { stage: 'outreach', assigned_on: '2026-01-10', populations: ['homeless_adult'], populations_confirmed: ['homeless_adult'], populations_evidence: 'ZZTEST' }); boRelease = await engine.createRecord(ctx, 'episode', { member_id: bo.id, program_id: release.id, payer_id: payer.id, care_manager_id: careManagerId, ...{ stage: 'enrolled', assigned_on: '2026-01-25', enrolled_on: '2026-02-03', benefit_start: '2026-02-03', populations: ['justice_adult'], populations_confirmed: ['justice_adult'], populations_evidence: 'ZZTEST' } }, { system: true, skipHooks: true });
    await attempt(bo, boEcm, '2026-02-01', 'phone'); await notes(bo, boRelease, [['2026-02-04', 'in_person']]); await notes(bo, boEcm, [['2026-02-06', 'phone']]);
    // One case ended before the next began: the plan hears of the end and of the new start.
    cy = await person('Cy'); const ended = await kase(cy, ecm, { stage: 'enrolled', assigned_on: '2025-11-01', enrolled_on: '2025-11-10', benefit_start: '2025-11-10' }); await db.query(`update o_episode set stage = 'closed', closed_on = '2026-02-15', closure_reason = '1' where id = $1`, [ended.id]);
    await notes(cy, ended, [['2026-02-10', 'phone'], ['2026-02-15', 'in_person'], ['2026-02-16', 'phone']]); await kase(cy, release, { stage: 'outreach', assigned_on: '2026-02-20' });
    fileId = (await outbound.startOutbound(ctx, { kind: 'ECM_RTF', payerId: payer.id, periodStart: '2026-02-01', periodEnd: '2026-02-28' })).id;
  }, 180_000);
  afterAll(async () => { await db?.pool.end(); });

  it('counts signed contacts with the member while in ECM, and outreach from the attempts', async () => {
    const [row, ...more] = await rowsOf(ana); expect(more).toEqual([]);
    // By hand: in person on the 5th, 14th and 20th; by phone or video on the 8th and 9th; one outreach visit on the 2nd.
    expect(counts(row!)).toEqual([3, 2, 1, 0]);
    const say = (code: string) => row!.problems.find((p: { code: string }) => p.code === code)?.message as string | undefined;
    expect(say('outreach_not_recorded')).toMatch(/1 note \(ZZN-\d+ on 02\/03\/2026\).*Record the attempt/); expect(say('uncounted')).toMatch(/^1 contact in the period used a method/); expect(codes(row!)).not.toContain('after_end');
  });

  it('gives a member with both ECM cases open one row, with the contacts of both', async () => {
    const [row, ...more] = await rowsOf(bo); expect(more).toEqual([]);
    expect(row!.row_key).toBe(`episode:${boRelease.id}`); expect(counts(row!)).toEqual([1, 1, 0, 1]);
    expect(row!.values).toMatchObject({ 'ECM_RTF.T5.26': '02/03/2026', 'ECM_RTF.T5.27': '3', 'ECM_RTF.T5.10': '1', 'ECM_RTF.T5.14': '1' });
    const two = row!.problems.find((p: { code: string }) => p.code === 'two_cases'); expect(two).toMatchObject({ level: 'warning', message: expect.stringContaining('2 open ECM cases'), fix: { object: 'episode', id: boEcm.id } });
  });

  it('keeps a row for a case that ended before the next began, and counts nothing after its end', async () => {
    const rows = await rowsOf(cy); expect(rows).toHaveLength(2);
    const ended = rows.find((r) => r.values['ECM_RTF.T5.26'] === '11/10/2025')!; expect(counts(ended)).toEqual([1, 1, 0, 0]); expect(codes(ended)).toContain('after_end'); expect(counts(rows.find((r) => r !== ended)!)).toEqual([0, 0, 0, 0]);
  });

  it('a case that was entered later than it began is in the file of the month it was in', async () => {
    const di = await person('Di'); const late = await kase(di, ecm, { stage: 'enrolled', enrolled_on: '2025-12-01', benefit_start: '2025-12-01' }); await db.query(`update o_episode set assigned_on = null where id = $1`, [late.id]); await notes(di, late, [['2026-01-15', 'phone']]);
    const { ecmCasesFor } = outbound; expect((await ecmCasesFor(ctx.agency.id, payer.id, '2026-01-01', '2026-01-31')).map((c) => c.episode.id)).toContain(late.id);
  });

  it('the required report says the same as the file', async () => {
    const { figuresFor } = await import('../../src/modules/reports/required-figures.js'); const f = await figuresFor(ctx, 'services', { from: '2026-02-01', to: '2026-02-28', payerId: payer.id });
    const file = [...await rowsOf(ana), ...await rowsOf(bo), ...await rowsOf(cy)].map(counts); const sum = (i: number) => file.reduce((n, r) => n + r[i]!, 0);
    // The text message to Ana is a contact, and the file has no column for it.
    expect(f).toMatchObject({ in_person: sum(0), contacts: sum(0) + sum(1) + 1, served: 3 }); expect(f.contacts).toBe(10);
  });

  it('compares the same contacts with billing', async () => {
    const { reconcile } = await import('../../src/modules/exchange/reconcile.js'); const r = await reconcile(ctx, fileId);
    // 3 + 2 + 1 outreach, and the text message that has no column; 3 for Bo; 2 for Cy.
    expect(r.members.map((m) => [m.member.split(', ')[1], m.reported]).sort()).toEqual([['Ana', 7], ['Bo', 3], ['Cy', 2]]);
    expect(r.members.find((m) => m.memberId === ana.id)!.differences.filter((d) => d.code === 'not_signed').map((d) => d.date)).toEqual(['2026-02-19']);
  });

  it('a month later the differences are tasks, asked for once, and close by themselves', async () => {
    const { compareReturnFiles, encountersByMember } = await import('../../src/modules/billing/plan-contacts.js'); type T = { source_key: string; status: string; assignee_id: string | null; member_id: string | null; description: string };
    const tasks = () => db.query<T>(`select source_key, status, assignee_id, member_id, description from o_task where agency_id = $1 and deleted_at is null and source_key like 'file_compare:%' order by source_key`, [ctx.agency.id]);
    // Not made yet, or too early: nothing is asked.
    expect(await compareReturnFiles(ctx, '2026-03-20')).toEqual({ files: 0, differences: 0 }); await db.query(`update o_exchange_file set status = 'sent', practice = false where id = $1`, [fileId]); expect(await compareReturnFiles(ctx, '2026-03-05')).toEqual({ files: 0, differences: 0 });
    const first = await compareReturnFiles(ctx, '2026-03-20'); expect(first).toMatchObject({ files: 1 }); expect(first.differences).toBeGreaterThan(5); const made = await tasks();
    expect(made.map((t) => t.member_id).sort()).toEqual([ana.id, bo.id, cy.id, null].sort()); const anas = made.find((t) => t.member_id === ana.id)!; expect(anas.assignee_id).toBe(careManagerId); expect(anas.description).toMatch(/1 note not signed, \d+ contacts without a charge/);
    // The same day nothing runs again; a task a person finished is not asked for again.
    expect((await compareReturnFiles(ctx, '2026-03-20')).files).toBe(0); await db.query(`update o_task set status = 'done' where agency_id = $1 and source_key = $2`, [ctx.agency.id, anas.source_key]); await compareReturnFiles(ctx, '2026-03-21'); expect(await tasks()).toHaveLength(made.length);
    // Encounters per member: contacts on file beside what the plan was told, with the program's number.
    const month = await encountersByMember(ctx, { month: '2026-02' }); const of = (m: RecordRow) => month.members.find((r) => r.member_id === m.id)!; expect(of(ana)).toMatchObject({ contacts: 6, charges: 0, reported: 0, target: 3, below: true }); expect(of(bo).contacts).toBe(2 + 0); expect(month.members.filter((r) => r.member_id === bo.id)).toHaveLength(1);
    const SYS = Symbol.for('supportsync.system_write'); const claim = await make('claim', { member_id: ana.id, payer_id: payer.id, status: 'submitted', submitted_at: '2026-03-02T10:00:00Z', [SYS]: true } as Record<string, unknown>); const line = (day: string, more: Record<string, unknown> = {}) => make('service_line', { member_id: ana.id, payer_id: payer.id, program_id: ecm.id, service_code: 'G9008', units: 1, status: 'on_claim', claim_id: claim.id, service_date: day, ...more, [SYS]: true } as Record<string, unknown>);
    for (const d of ['2026-02-05', '2026-02-08', '2026-02-09']) await line(d); await line('2026-02-02', { is_outreach: true }); await line('2026-02-14', { status: 'ready', claim_id: null }); expect((await encountersByMember(ctx, { month: '2026-02' })).members.find((r) => r.member_id === ana.id)).toMatchObject({ charges: 4, reported: 3, below: false });
    // A corrected file takes the place of this one: its open tasks close.
    await db.query(`update o_exchange_file set status = 'replaced' where id = $1`, [fileId]); await compareReturnFiles(ctx, '2026-03-22'); expect((await tasks()).every((t) => t.status === 'done')).toBe(true);
  });

  it('a member file finds the open case after a release from custody, and starts new ones in that program', async () => {
    await db.query(`update o_member set cin = '90000001A', cin__match = $2 where id = $1`, [bo.id, await cinKey(ctx.agency.id, '90000001A')]);
    const mine = mifRow(1, { 'Member First Name': 'Bo', 'Member Last Name': 'ZZTEST', 'Member Date of Birth (MM/DD/YYYY)': '05/05/1980' }); const fresh = { ...mifRow(2), 'MIF.T1.33': '1' }; const plain = mifRow(3);
    await db.query(`update o_episode set stage = 'closed', closed_on = '2026-02-28' where id = $1`, [boEcm.id]);
    const { file } = await inbound.receiveInbound(ctx, { kind: 'MIF', payerId: payer.id, fileName: 'MIF_ZZTEST.csv', data: await writeMif([mine, fresh, plain]), source: 'upload' }); await inbound.applyInbound(ctx, file.id, { acknowledgeNotConfirmed: true });
    const of = async (table: string, cin: string) => db.query<{ program_id: string }>(`select x.program_id from ${table} x join o_member m on m.id = x.member_id where x.agency_id = $1 and m.cin__match = $2 and x.deleted_at is null`, [ctx.agency.id, await cinKey(ctx.agency.id, cin)]);
    expect(await of('o_referral', '90000001A')).toEqual([]); expect(await of('o_authorization', '90000001A')).toEqual([{ program_id: release.id }]);
    expect(await of('o_referral', '90000002A')).toEqual([{ program_id: release.id }]); expect(await of('o_referral', '90000003A')).toEqual([{ program_id: ecm.id }]);
  });
});
