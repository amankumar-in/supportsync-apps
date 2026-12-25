// Plan data files end to end against a real database: receive, check, match, apply, receive again,
// compare with the last file, authorizations, and the outgoing files from seeded records.
// Runs only when TEST_DATABASE_URL points at a throwaway Postgres database:
//   createdb supportsync_test_exchange && TEST_DATABASE_URL=postgres://localhost:5432/supportsync_test_exchange npx vitest run test/exchange
// Every person, organization and ID here is fictional.
import { cinKey } from '../cin.js';
import { pastTheRules } from '../past-the-rules.js';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import type { RecordRow } from '../../src/platform/types.js';
import { col } from '../../src/modules/exchange/schema.js';
import { csAuthRow, mifRow } from './samples.js';

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('plan data files with a database', () => {
  let engine: typeof import('../../src/platform/engine.js');
  let db: typeof import('../../src/db/client.js');
  let inbound: typeof import('../../src/modules/exchange/inbound.js');
  let outbound: typeof import('../../src/modules/exchange/outbound.js');
  let profiles: typeof import('../../src/modules/exchange/profiles.js');
  let packaging: typeof import('../../src/modules/exchange/packaging.js');
  let settings: typeof import('../../src/modules/exchange/settings.js');
  let sftp: typeof import('../../src/modules/exchange/sftp.js');
  let store: typeof import('../../src/modules/exchange/store.js');
  let validate: typeof import('../../src/modules/exchange/validate.js');
  let ctx: Ctx;
  let other: Ctx;
  let careManagerId: string;
  let payer: RecordRow;
  let ecm: RecordRow;
  let profile: RecordRow;

  const make = (object: string, data: Record<string, unknown>) => engine.createRecord(ctx, object, data, { system: true });
  const count = async (table: string, where = '') => Number((await db.query<{ n: number }>(`select count(*)::int as n from ${table} where agency_id = $1 and deleted_at is null ${where}`, [ctx.agency.id]))[0]!.n);
  const mifFile = async (rows: ReturnType<typeof mifRow>[]) => (await packaging.writePlanFile(profiles.toProfile(profile), 'MIF', rows)).buffer;
  const receive = async (rows: ReturnType<typeof mifRow>[], name = 'MIF_ZZTEST.csv', scope?: 'full' | 'additions') => inbound.receiveInbound(ctx, { kind: 'MIF', payerId: payer.id, fileName: name, data: await mifFile(rows), source: 'upload', scope });
  /** Sends for approval with a reason for each kind of warning. */
  const accept = async (id: string) => { const { warningGroups } = await import('../../src/modules/exchange/report.js'); return outbound.submitOutbound(ctx, id, { reasons: Object.fromEntries((await warningGroups(ctx.agency.id, id)).map((g) => [g.key, 'ZZTEST checked'])) }); };
  const fileRows = (fileId: string) => db.query<Record<string, any>>(`select * from exchange_file_row where file_id = $1 order by row_index`, [fileId]);

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true', UPLOAD_DIR: mkdtempSync(path.join(tmpdir(), 'zztest-exchange-')), EXCHANGE_SFTP_ZZTEST: 'zztest-not-a-real-password' });
    await import('../../src/objects/index.js');
    db = await import('../../src/db/client.js');
    engine = await import('../../src/platform/engine.js');
    inbound = await import('../../src/modules/exchange/inbound.js');
    outbound = await import('../../src/modules/exchange/outbound.js');
    profiles = await import('../../src/modules/exchange/profiles.js');
    packaging = await import('../../src/modules/exchange/packaging.js');
    settings = await import('../../src/modules/exchange/settings.js');
    sftp = await import('../../src/modules/exchange/sftp.js');
    store = await import('../../src/modules/exchange/store.js');
    validate = await import('../../src/modules/exchange/validate.js');
    const { runMigrations } = await import('../../src/db/migrate.js');
    const { syncObjectTables } = await import('../../src/platform/ddl.js');
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js');
    await runMigrations();
    await syncObjectTables();
    const slug = `zztest-exchange-${Date.now()}`;
    const agency = await createAgency({ name: 'ZZTEST Exchange Agency', slug, legalName: 'ZZTEST Community Care', npi: '1234567893' });
    await db.query(`update agency set phone = '8055550199' where id = $1`, [agency.id]);
    const adminId = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles.agency_admin!, name: 'Avery Admin', email: `admin@${slug}.test`, password: 'violet-Harbor-lamp-1!' });
    const supervisorId = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles.supervisor!, name: 'Sam Supervisor', email: `sup@${slug}.test`, password: 'violet-Harbor-lamp-1!' });
    careManagerId = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles.care_manager!, name: 'Casey Caremanager', email: `cm@${slug}.test`, password: 'violet-Harbor-lamp-1!' });
    const [row] = await db.query<Ctx['agency']>(`select * from agency where id = $1`, [agency.id]);
    const base = { agency: row!, membership: { id: '', role_id: agency.roles.agency_admin!, team_id: null, title: null, credentials: null, preferences: {} }, role: { id: agency.roles.agency_admin!, key: 'agency_admin', name: 'Agency Admin', record_access: 'all' as const }, permissions: new Set<string>(), can: () => true, ip: 'test', userAgent: 'test' };
    ctx = { ...base, user: { id: adminId, name: 'Avery Admin', email: `admin@${slug}.test` } };
    other = { ...base, user: { id: supervisorId, name: 'Sam Supervisor', email: `sup@${slug}.test` } };
    payer = await make('payer', { name: 'CenCal Health', short_name: 'CenCal', type: 'medi_cal_mcp', status: 'active', ack_window_days: 3 });
    ecm = await make('program', { name: 'Enhanced Care Management', code: 'ECM', type: 'ecm', status: 'active' });
    await make('program', { name: 'Housing Deposits', code: 'CSHD', type: 'cs', status: 'active' });
    await profiles.ensureDefaults(ctx);
    profile = (await profiles.profileForPayer(ctx, payer.id))!;
  }, 120_000);

  afterAll(async () => { await db?.pool.end(); });

  it('starts every agency with the DHCS reference layout and a CenCal setup that is not confirmed', async () => {
    expect(profile.status).toBe('not_confirmed');
    expect(await count('o_exchange_profile', 'and is_reference = true')).toBe(1);
    await profiles.ensureDefaults(ctx);
    expect(await count('o_exchange_profile')).toBe(2);
    await expect(profiles.updateProfile(ctx, (await db.query<{ id: string }>(`select id from o_exchange_profile where is_reference = true and agency_id = $1`, [ctx.agency.id]))[0]!.id, { name: 'x' })).rejects.toThrow(/cannot be changed/);
    await expect(profiles.createProfile(ctx, { name: 'Again', payerId: payer.id })).rejects.toThrow(/already has/);
  });

  let firstFileId = '';
  it('receives a member file, keeps it with its fingerprint, checks every row and changes no member', async () => {
    const { file, duplicate } = await receive([mifRow(1), mifRow(2), mifRow(3, { 'Member Date of Birth (MM/DD/YYYY)': '1975-13-40' })]);
    firstFileId = file.id;
    expect(duplicate).toBe(false);
    expect(file).toMatchObject({ kind: 'MIF', direction: 'inbound', status: 'checked', row_count: 3, practice: true, source: 'upload' });
    expect(String(file.sha256)).toMatch(/^[0-9a-f]{64}$/);
    expect((await store.readKept(ctx.agency.id, String(file.sha256))).equals(await mifFile([mifRow(1), mifRow(2), mifRow(3, { 'Member Date of Birth (MM/DD/YYYY)': '1975-13-40' })]))).toBe(true);
    const rows = await fileRows(file.id);
    expect(rows.map((r) => r.match_status)).toEqual(['new', 'new', 'invalid']);
    expect(rows[2]!.problems).toMatchObject([{ column: 'MIF.T1.20', level: 'error', code: 'format' }]);
    expect(rows[0]!.raw['Member First Name']).toBe('ZztestB');
    expect(await count('o_member')).toBe(0);
  });

  it('receiving the same file again creates nothing', async () => {
    const again = await receive([mifRow(1), mifRow(2), mifRow(3, { 'Member Date of Birth (MM/DD/YYYY)': '1975-13-40' })], 'renamed.csv');
    expect(again.duplicate).toBe(true);
    expect(again.file.id).toBe(firstFileId);
    expect(await count('o_exchange_file')).toBe(1);
  });

  it('will not apply a file in an unconfirmed layout until a person says they understand', async () => {
    await expect(inbound.applyInbound(ctx, firstFileId)).rejects.toThrow(/has not confirmed/);
  });

  it('applies: members, coverage, a referral kept as plan assignment, the authorization and a task with the deadline', async () => {
    const outcome = await inbound.applyInbound(ctx, firstFileId, { acknowledgeNotConfirmed: true });
    expect(outcome.appliedNow).toBe(2);
    expect(outcome.summary).toMatchObject({ membersCreated: 2, coveragesProposed: 2, referralsCreated: 2, authorizationsCreated: 2, tasksCreated: 2, notUsable: 1, waitingForReview: 0 });
    expect(outcome.file.status).toBe('applied');
    const [member] = await db.query<Record<string, any>>(`select * from o_member where agency_id = $1 and cin__match = '${await cinKey(ctx.agency.id, '90000001A')}'`, [ctx.agency.id]);
    expect(member).toMatchObject({ first_name: 'ZztestB', status: 'prospect', phone: '+18055551001', street: '1 ZZTEST Way', city: 'Santa Maria', zip: '93454' });
    const [referral] = await db.query<Record<string, any>>(`select r.*, to_char(r.acknowledge_by, 'YYYY-MM-DD') as ack from o_referral r where r.agency_id = $1 and r.member_id = $2`, [ctx.agency.id, member!.id]);
    expect(referral).toMatchObject({ direction: 'in', status: 'new', origin: 'plan_assignment_file', program_id: ecm.id, payer_id: payer.id, plan_reference: 'W1000001', populations: ['avoidable_utilization'] });
    expect(referral!.ack).toBe(new Date(new Date(`${settings.todayIn(ctx.agency.timezone)}T00:00:00Z`).getTime() + 3 * 86_400_000).toISOString().slice(0, 10));
    const [task] = await db.query<Record<string, any>>(`select t.*, to_char(t.due_date, 'YYYY-MM-DD') as due from o_task t where t.agency_id = $1 and t.referral_id = $2`, [ctx.agency.id, referral!.id]);
    expect(task!.subject).toMatch(/^Confirm the plan’s new assignment of /);
    expect(task!.due).toBe(referral!.ack);
    const [auth] = await db.query<Record<string, any>>(`select status, plan_reference, to_char(start_date, 'YYYY-MM-DD') as start_date, to_char(end_date, 'YYYY-MM-DD') as end_date from o_authorization where agency_id = $1 and member_id = $2`, [ctx.agency.id, member!.id]);
    // What the file says is evidence: it covers nothing until a named person confirms it.
    expect(auth).toEqual({ status: 'proposed', plan_reference: 'W1000001', start_date: '2026-01-05', end_date: '2027-01-04' });
    // The file never adds coverage: it waits as one list for a person, with the day it would start and why.
    expect(await count('o_coverage')).toBe(0); expect(await count('o_task', `and source_key = 'exchange_file:${firstFileId}:coverage'`)).toBe(1); expect(await count('o_task', `and source_key like 'exchange_file:${firstFileId}:rows:%'`)).toBe(1);
  });

  it('coverage listed in the file is added by a person, all at once, and the task closes', async () => {
    const { runAction } = await import('../../src/platform/actions.js'); const act = (name: string, input: Record<string, unknown>) => runAction(ctx, name, input) as Promise<any>;
    const list = await act('list_plan_file_coverage', { file_id: firstFileId }); expect(list).toMatchObject({ hidden: 0, may_add: true }); expect(list.rows.map((r: any) => [r.plan_name, r.member_number, r.medicare]).sort()).toEqual([['ZZTEST Plan', '90000001A', false], ['ZZTEST Plan', '90000002A', false]]);
    expect(list.rows[0]).toMatchObject({ file_id: firstFileId, from_why: expect.stringContaining('does not say when coverage began') });
    const ids = list.rows.map((r: any) => r.id); expect(await act('add_plan_file_coverage', { change_ids: ids })).toEqual({ added: 2, failed: [] });
    const [coverage] = await db.query<Record<string, any>>(`select plan_name, member_number_text, medicare_dual, last_verified_on, notes from o_coverage where agency_id = $1 and member_id = $2`, [ctx.agency.id, await memberId('90000001A')]);
    expect(coverage).toMatchObject({ plan_name: 'ZZTEST Plan', medicare_dual: false, last_verified_on: null, notes: expect.stringContaining('confirmed by Avery Admin') });
    expect(await count('o_task', `and source_key = 'exchange_file:${firstFileId}:coverage' and status = 'done'`)).toBe(1);
    expect(await act('add_plan_file_coverage', { change_ids: ids })).toMatchObject({ added: 0, failed: [{ why: expect.stringContaining('already settled') }, {}] }); expect(await count('o_coverage')).toBe(2);
  });

  it('a row that cannot be read has an owner: it is assigned, asked about, and entered by hand with a reason kept', async () => {
    const { runAction } = await import('../../src/platform/actions.js'); const act = (name: string, input: Record<string, unknown>) => runAction(ctx, name, input) as Promise<any>;
    const row = (await fileRows(firstFileId)).find((r) => r.match_status === 'invalid')!; expect(row.owner_id).toBeTruthy(); const task = (who: string) => count('o_task', `and source_key = 'exchange_file:${firstFileId}:rows:${who}' and status not in ('done', 'cancelled')`);
    await expect(act('assign_plan_file_rows', { row_ids: [row.id], user_id: 'nobody' })).rejects.toThrow(/works on plan files/); await act('assign_plan_file_rows', { row_ids: [row.id], user_id: other.user.id });
    expect(await task(other.user.id)).toBe(1); if (row.owner_id !== other.user.id) expect(await task(row.owner_id)).toBe(0);
    await expect(inbound.resolveRow(ctx, row.id, { decision: 'create_new' })).rejects.toThrow(/cannot be read/); await expect(act('take_in_plan_file_rows', { row_ids: [row.id] })).resolves.toMatchObject({ taken: 0, failed: [{ row: 3 }] });
    await inbound.resolveRow(ctx, row.id, { decision: 'ask_plan', note: 'ZZTEST: asked the plan by phone' }); const asked = (await fileRows(firstFileId)).find((r) => r.id === row.id)!; expect(asked).toMatchObject({ match_status: 'invalid', asked_note: 'ZZTEST: asked the plan by phone' }); expect(asked.asked_on).toBeTruthy();
    await inbound.resolveRow(ctx, row.id, { decision: 'skip', reason: 'ZZTEST: the plan sent it by mistake' }); expect(await task(other.user.id)).toBe(0);
  });

  it('a person confirms what the file says, and a later file that differs changes nothing by itself', async () => {
    const proposals = await import('../../src/modules/exchange/proposals.js'); const { runAction } = await import('../../src/platform/actions.js'); const act = (name: string, input: Record<string, unknown>) => runAction(ctx, name, input) as Promise<any>;
    const { rows } = await proposals.openProposals(ctx); expect(rows.length).toBeGreaterThan(0); const one = rows.find((r) => r.proposal.plan_reference === 'W1000001')!; expect(one).toMatchObject({ fresh: true, changed: [] });
    await expect(act('confirm_plan_file_authorizations', { authorization_ids: [one.id], decision_on: '2999-01-01' })).resolves.toMatchObject({ confirmed: 0, failed: [{ why: expect.stringContaining('future') }] });
    expect(await act('confirm_plan_file_authorizations', { authorization_ids: rows.map((r) => r.id), decision_on: '2026-01-04' })).toEqual({ confirmed: rows.length, failed: [] }); const read = () => engine.getRecord(ctx, 'authorization', one.id, { system: true }); expect(await read()).toMatchObject({ status: 'approved', evidence_source: 'plan_file', decision_on: '2026-01-04', proposal: null });
    // A new end date from the plan is shown beside ours. Dismissed, it is kept out and ours stays.
    await engine.updateRecord(ctx, 'authorization', one.id, { proposal: { ...one.proposal, end_date: '2026-12-31' } }, { system: true }); expect((await proposals.openProposals(ctx)).rows).toMatchObject([{ id: one.id, fresh: false, changed: ['end_date'] }]);
    await act('dismiss_plan_file_authorization', { authorization_id: one.id, reason: 'ZZTEST: the plan said the file is wrong' }); expect(await read()).toMatchObject({ status: 'approved', end_date: '2027-01-04', proposal: null }); expect((await proposals.openProposals(ctx)).rows).toEqual([]);
  });

  it('applying again, or receiving and applying the same file again, is a no-op', async () => {
    const again = await inbound.applyInbound(ctx, firstFileId, { acknowledgeNotConfirmed: true });
    expect(again).toMatchObject({ appliedNow: 0, nothingToDo: true });
    expect(await count('o_member')).toBe(2);
    expect(await count('o_referral')).toBe(2);
    expect(await count('o_task', `and source_key not like 'exchange_file:%'`)).toBe(2);
    expect(await count('o_authorization')).toBe(2);
  });

  let secondFileId = '';
  it('compares the next file with the last: new, changed and dropped members; an uncertain match waits for a person', async () => {
    // A person already on file under no Medi-Cal ID, with the same name and date of birth as a row in the next file.
    const lookalike = mifRow(5);
    await make('member', { first_name: lookalike[col('MIF', 'Member First Name')], last_name: lookalike[col('MIF', 'Member Last Name')], date_of_birth: packaging.statewideToIso(lookalike[col('MIF', 'Member Date of Birth (MM/DD/YYYY)')]), status: 'active' });
    const { file } = await receive([mifRow(1, { 'Member Primary Phone Number': '8055559999', 'ECM Member Record: New/Continuing/Returned/Termed (final report)': 'Continuing' }), mifRow(4), lookalike], 'MIF_ZZTEST_2.csv', 'full');
    secondFileId = file.id;
    const rows = await fileRows(file.id);
    expect(rows.map((r) => [r.match_status, r.change])).toEqual([['matched', 'changed'], ['new', 'new'], ['review', 'new']]);
    expect(rows[0]!.change_cells.map((c: { column: string }) => c.column)).toEqual(['MIF.T1.12', 'MIF.T4.10']);
    expect(rows[2]!.candidates[0].reasons.join(' ')).toMatch(/date of birth/i);
    // The first file's unreadable row (90000003A) was never a usable member, so it is not reported as having left.
    expect(file.changes).toMatchObject({ new: 2, changed: 1, dropped: [{ key: await cinKey(ctx.agency.id, '90000002A') }] });

    const outcome = await inbound.applyInbound(ctx, file.id, { acknowledgeNotConfirmed: true });
    expect(outcome.summary).toMatchObject({ membersCreated: 1, waitingForReview: 1, referralsCreated: 1 });
    // Nothing on the record is overwritten, also not a value that an earlier file gave: both stand beside each other until a person decides.
    const phone = async () => (await db.query<{ id: string; phone: string }>(`select id, phone from o_member where agency_id = $1 and cin__match = '${await cinKey(ctx.agency.id, '90000001A')}'`, [ctx.agency.id]))[0]!; const one = await phone(); expect(one.phone).toBe('+18055551001');
    expect((await fileRows(file.id))[0]!.result.differences).toMatchObject([{ field: 'phone', ours: '+18055551001', plan: '+18055559999' }]);
    const { runAction } = await import('../../src/platform/actions.js'); const act = (name: string, input: Record<string, unknown>) => runAction(ctx, name, input) as Promise<any>; const openTask = () => count('o_task', `and source_key = 'plan-values:${one.id}' and status not in ('done', 'cancelled')`); expect(await openTask()).toBe(1);
    const listed = await act('list_plan_file_values', { member_id: one.id }); expect(listed.members).toHaveLength(1); const [value] = listed.members[0].values; expect(value).toMatchObject({ part: 'phone', row: 1, file: file.number }); expect(value.ours_source).toBeTruthy();
    await act('decide_plan_file_values', { take: [value.id] }); expect((await phone()).phone).toBe('+18055559999'); expect(await openTask()).toBe(0);
    const { sources } = { sources: await act('show_plan_file_sources', { member_id: one.id }) }; expect(sources.values.find((v: any) => v.field === 'phone')).toMatchObject({ file: file.number, row: 1 });
    expect(await count('o_member')).toBe(4);
    expect(await count('o_task', `and subject like '%no longer in the plan%'`)).toBe(1);
  });

  it('a person decides the uncertain row; choosing the existing member adds the referral without a second member', async () => {
    const [row] = (await fileRows(secondFileId)).filter((r) => r.match_status === 'review');
    const decided = await inbound.resolveRow(ctx, row!.id, { decision: 'use_existing', memberId: row!.candidates[0].id });
    expect(decided.row.match_status).toBe('matched');
    expect(decided.result).toMatchObject({ referralCreated: true, memberId: row!.candidates[0].id });
    expect(await count('o_member')).toBe(4);
    const [member] = await db.query<Record<string, any>>(`select cin from o_member where id = $1`, [row!.candidates[0].id]);
    expect(member!.cin).toBe('90000005A');
    await expect(inbound.resolveRow(ctx, row!.id, { decision: 'create_new' })).rejects.toThrow(/already been decided/);
  });

  it('a file that is not this kind of file is kept and logged, and cannot be applied', async () => {
    const { file } = await inbound.receiveInbound(ctx, { kind: 'MIF', payerId: payer.id, fileName: 'wrong.csv', data: Buffer.from('Name,Amount\r\nZZTEST,1\r\n'), source: 'upload' });
    expect(file.status).toBe('blocked');
    await expect(inbound.applyInbound(ctx, file.id, { acknowledgeNotConfirmed: true })).rejects.toThrow(/could not be read/);
  });

  it('turns the Community Supports authorization status file into authorizations and tasks, once', async () => {
    const rows = [csAuthRow(1, 'Housing Deposits', '1'), csAuthRow(4, 'Respite Services', '4'), csAuthRow(6, 'Day Habilitation Programs', '2')];
    const data = (await packaging.writePlanFile(packaging.statewideDefault(), 'CS_AUTH', rows)).buffer;
    const { file } = await inbound.receiveInbound(ctx, { kind: 'CS_AUTH', payerId: payer.id, fileName: 'CSAUTH_ZZTEST.xlsx', data, source: 'upload' });
    expect(file).toMatchObject({ status: 'checked', error_count: 0 });
    expect((await fileRows(file.id)).map((r) => r.match_status)).toEqual(['matched', 'matched', 'new']);
    const outcome = await inbound.applyInbound(ctx, file.id, { acknowledgeNotConfirmed: true });
    expect(outcome.summary).toMatchObject({ authorizationsCreated: 3, membersCreated: 1, tasksCreated: 2 });
    const auths = await db.query<Record<string, any>>(`select status, type, denial_reason, notes, plan_reference from o_authorization where agency_id = $1 and submitted_via = 'Plan authorization status file' order by plan_reference`, [ctx.agency.id]);
    expect(auths.map((a) => a.status)).toEqual(['proposed', 'proposed', 'proposed']);
    const { openProposals } = await import('../../src/modules/exchange/proposals.js'); const { runAction } = await import('../../src/platform/actions.js'); const open = (await openProposals(ctx)).rows.filter((p) => auths.some((x) => x.plan_reference === p.proposal.plan_reference && x.notes)).filter((p) => p.proposal.file === String(file.number)); expect(open.map((p) => p.proposal.status).sort()).toEqual(['approved', 'denied', 'submitted']);
    expect(await runAction(ctx, 'confirm_plan_file_authorizations', { authorization_ids: open.map((p) => p.id) })).toMatchObject({ confirmed: 3 });
    expect(auths[1]!.denial_reason).toBe('3: Clinical supporting information or documentation missing');
    expect(auths[0]!.notes).toContain('Housing Deposits');
    const before = await count('o_authorization');
    expect((await inbound.applyInbound(ctx, file.id, { acknowledgeNotConfirmed: true })).nothingToDo).toBe(true);
    expect(await count('o_authorization')).toBe(before);
  });

  // ---------- outgoing ----------
  let rtfId = '';
  const memberId = async (cin: string) => (await db.query<{ id: string }>(`select id from o_member where agency_id = $1 and cin__match = $2`, [ctx.agency.id, await cinKey(ctx.agency.id, cin)]))[0]!.id;
  it('builds the ECM return file from episodes, outreach and notes, and lists every row that would fail and why', async () => {
    const m1 = await memberId('90000001A');
    const m4 = await memberId('90000004A');
    const [ref1] = await db.query<{ id: string }>(`select id from o_referral where agency_id = $1 and member_id = $2`, [ctx.agency.id, m1]);
    await engine.updateRecord(ctx, 'member', m1, { phone: '8055557777' }, { system: true });
    await pastTheRules(`update audit_log set at = '2026-02-11T18:00:00Z' where agency_id = $1 and record_id = $2 and changes ? 'phone' and action = 'update'`, [ctx.agency.id, m1]);
    const enrolled = await make('episode', { member_id: m1, program_id: ecm.id, payer_id: payer.id, referral_id: ref1!.id, stage: 'enrolled', care_manager_id: careManagerId, assigned_on: '2026-01-05', enrolled_on: '2026-01-20', benefit_start: '2026-01-20', populations: ['avoidable_utilization', 'smi_sud_adult'], populations_confirmed: ['avoidable_utilization', 'smi_sud_adult'], populations_evidence: 'Test evidence' });
    // What enrollment needs is on file for the enrolled member (the return file refuses to report unsupported enrollments).
    await engine.updateRecord(ctx, 'episode', enrolled.id, { engagement_status: 'accepted' }, { system: true });
    await make('consent', { member_id: m1, type: 'ascmi_ab133', declined: true, declined_on: '2026-01-15' });
    await make('eligibility_check', { member_id: m1, payer_id: payer.id, service_date: '2026-01-15', active: true, run_at: '2026-01-15T18:00:00Z' });
    await make('authorization', { member_id: m1, episode_id: enrolled.id, payer_id: payer.id, type: 'initial', status: 'approved', decision_on: '2026-01-18', start_date: '2026-01-18', end_date: '2027-01-17' });
    const pending = await make('episode', { member_id: m4, program_id: ecm.id, payer_id: payer.id, stage: 'outreach', assigned_on: '2026-02-03' });
    await make('outreach_attempt', { member_id: m1, episode_id: enrolled.id, attempted_at: '2026-01-10T18:00:00Z', method: 'phone', outcome: 'no_answer', staff_id: careManagerId });
    await make('outreach_attempt', { member_id: m4, episode_id: pending.id, attempted_at: '2026-02-10T18:00:00Z', method: 'in_person', outcome: 'not_home', staff_id: careManagerId });
    await make('outreach_attempt', { member_id: m4, episode_id: pending.id, attempted_at: '2026-02-12T18:00:00Z', method: 'mail', outcome: 'left_message', staff_id: careManagerId });
    await db.query(`insert into o_note (agency_id, member_id, episode_id, type, status, service_date, contact_method) values ($1, $2, $3, 'care_coordination', 'signed', '2026-02-15', 'in_person'), ($1, $2, $3, 'care_coordination', 'signed', '2026-02-16', 'phone'), ($1, $2, $3, 'care_coordination', 'draft', '2026-02-17', 'phone'), ($1, $2, $3, 'care_coordination', 'signed', '2026-03-01', 'phone')`, [ctx.agency.id, m1, enrolled.id]);

    const file = await outbound.startOutbound(ctx, { kind: 'ECM_RTF', payerId: payer.id, periodStart: '2026-02-01', periodEnd: '2026-02-28' });
    rtfId = file.id;
    expect(file).toMatchObject({ status: 'draft', direction: 'outbound', practice: true, version: 1 });
    const rows = await fileRows(file.id);
    // Every member on the plan's current list has a row: the two with episodes, and 90000005A, assigned but not yet
    // reached (Pending Outreach). 90000002A left the plan's list, so it has none.
    const m5 = await memberId('90000005A');
    expect(rows.map((r) => r.member_id).sort()).toEqual([m1, m4, m5].sort());
    const first = rows.find((r) => r.member_id === m1)!;
    const second = rows.find((r) => r.member_id === m4)!;
    const waiting = rows.find((r) => r.member_id === m5)!;
    // The five state values each have their own code, whatever stage the case is in.
    for (const [status, stage, code] of [['pending', 'referral', '1'], ['outreach_initiated', 'outreach', '2'], ['accepted', 'enrolled', '3'], ['declined', 'closing', '4'], ['excluded', 'outreach', '5']] as const) {
      await db.query('update o_episode set engagement_status = $2, stage = $3 where id = $1', [pending.id, status, stage]);
      await outbound.refreshOutbound(ctx, file.id);
      expect((await fileRows(file.id)).find((r) => r.member_id === m4)!.values['ECM_RTF.T5.27'], status).toBe(code);
    }
    await db.query("update o_episode set engagement_status = 'pending', stage = 'outreach' where id = $1", [pending.id]); await outbound.refreshOutbound(ctx, file.id);
    // Nobody recorded a status for the referral that waits, and the file does not assume one.
    expect(waiting.values).toMatchObject({ 'ECM_RTF.T5.27': '1' }); expect(waiting.values['ECM_RTF.T7.06'] ?? '').toBe('');
    expect(first.values).toMatchObject({
      'ECM_RTF.T5.06': '1', 'ECM_RTF.T5.07': '8055557777', 'ECM_RTF.T5.02': '0', 'ECM_RTF.T5.12': '0', 'ECM_RTF.T5.13': '1', 'ECM_RTF.T5.26': '01/20/2026', 'ECM_RTF.T5.27': '3',
      'ECM_RTF.T6.01': '1', 'ECM_RTF.T6.02': '1', 'ECM_RTF.T6.03': '0', 'ECM_RTF.T6.04': '0', 'ECM_RTF.T5.29': 'Casey Caremanager', 'ECM_RTF.T5.30': '8055550199', 'ECM_RTF.T7.02': '02/01/2026.02/28/2026', 'ECM_RTF.T7.03': 'ZZTEST Community Care', 'ECM_RTF.T7.04': '1234567893',
    });
    expect(second.values).toMatchObject({ 'ECM_RTF.T5.27': '2', 'ECM_RTF.T5.10': 'NA', 'ECM_RTF.T6.03': '1', 'ECM_RTF.T6.04': '0' });
    const problems = (r: Record<string, any>, level: string) => r.problems.filter((p: { level: string }) => p.level === level).map((p: { column: string }) => p.column);
    // The first member's referral has no status recorded: engagement is not read as one. Populations nobody answered are not sent as No.
    expect(problems(first, 'error').sort()).toEqual(['ECM_RTF.T5.10', 'ECM_RTF.T7.06', 'ECM_RTF.T7.07']); expect([first.values['ECM_RTF.T5.10'], first.values['ECM_RTF.T5.18']]).toEqual(['', '0']);
    // Rows are counted, never errors: one with three errors is one row to fix, on the file page and wherever else the file is named.
    const { rowsToFixSql } = await import('../../src/modules/exchange/keys.js'); const toFix = async () => (await db.query<{ n: number }>(`select ${rowsToFixSql('f')} as n from o_exchange_file f where f.id = $1`, [file.id]))[0]!.n; const said = await outbound.outboundSummary(file.id);
    expect(await toFix()).toBe(said.rowsWithErrors); expect(said.errors).toBeGreaterThan(said.rowsWithErrors); const left = await toFix(); await db.query(`update exchange_file_row set excluded = true where file_id = $1 and member_id = $2`, [file.id, m1]); expect(await toFix()).toBe(left - 1); await db.query(`update exchange_file_row set excluded = false where file_id = $1 and member_id = $2`, [file.id, m1]);
    const flags = async (name: string, input: Record<string, unknown>) => (await import('../../src/platform/actions.js')).runAction(ctx, name, input) as Promise<any>;
    expect(await flags('decide_unknown_flags', { file_id: file.id, send_as: 'NA', reason: 'ZZTEST the plan accepts it' })).toEqual({ rows: 1 }); expect(problems((await fileRows(file.id)).find((r) => r.member_id === m1)!, 'error').sort()).toEqual(['ECM_RTF.T7.06', 'ECM_RTF.T7.07']);
    const asked = await flags('show_population_flags', { episode_id: enrolled.id }); expect(asked.flags.find((f: any) => f.key === 'ECM_RTF.T5.13')).toMatchObject({ answer: 'yes', confirmed: true });
    await flags('set_population_flags', { episode_id: enrolled.id, flags: Object.fromEntries(asked.flags.filter((f: any) => !f.answer).map((f: any) => [f.key, f.key === 'ECM_RTF.T5.11' ? 'yes' : 'no'])), evidence: 'ZZTEST assessment' });
    await outbound.refreshOutbound(ctx, file.id); expect((await fileRows(file.id)).find((r) => r.member_id === m1)!).toMatchObject({ overrides: {}, values: { 'ECM_RTF.T5.10': '0', 'ECM_RTF.T5.11': '1' } });
    expect(problems(second, 'error').sort()).toEqual(['ECM_RTF.T5.29', 'ECM_RTF.T7.06', 'ECM_RTF.T7.07']);
    expect(problems(second, 'warning')).toEqual(expect.arrayContaining(['ECM_RTF.T5.26']));
    expect(second.problems.some((p: { code: string }) => p.code === 'uncounted')).toBe(true);
    await expect(accept(file.id)).rejects.toThrow(/must be fixed first/);
    await expect(outbound.startOutbound(ctx, { kind: 'ECM_RTF', payerId: payer.id, periodStart: '2026-02-01', periodEnd: '2026-02-28' })).rejects.toThrow(/already being prepared/);

    // A person records the statuses, each on its own date. Both are in the period, so the file has a row for each.
    const { act } = { act: async (name: string, input: Record<string, unknown>) => (await import('../../src/platform/actions.js')).runAction(ctx, name, input) };
    const waitingRef = (await db.query<{ id: string }>(`select id from o_referral where agency_id = $1 and member_id = $2 and deleted_at is null`, [ctx.agency.id, m5]))[0]!.id;
    const ref4 = (await db.query<{ id: string }>(`select id from o_referral where agency_id = $1 and member_id = $2 and deleted_at is null`, [ctx.agency.id, m4]))[0]!.id;
    for (const id of [ref1!.id, waitingRef, ref4]) await engine.updateRecord(ctx, 'referral', id, { needs_authorization: false }, { system: true });
    await act('record_referral_status', { referral_id: ref1!.id, status: 'accepted', on: '2026-02-03' });
    await act('record_referral_status', { referral_id: ref1!.id, status: 'loop_closed', on: '2026-02-15', closure_reason: '1' });
    await act('record_referral_status', { referral_id: waitingRef, status: 'pending', on: '2026-02-10' });
    await act('record_referral_status', { referral_id: ref4, status: 'outreach_initiated', on: '2026-02-10' });
    await engine.updateRecord(ctx, 'episode', pending.id, { care_manager_id: careManagerId, engagement_status: 'outreach_initiated', engagement_status_date: '2026-02-10' }, { system: true });
    await engine.updateRecord(ctx, 'member', m5, { care_manager_id: careManagerId }, { system: true });
    await outbound.refreshOutbound(ctx, file.id);
    const after = await fileRows(file.id);
    const both = after.filter((r) => r.member_id === m1);
    expect(both.map((r) => [r.values['ECM_RTF.T7.06'], r.values['ECM_RTF.T7.07'], r.values['ECM_RTF.T7.08'] ?? '', r.values['ECM_RTF.T6.01']])).toEqual([['1', '02/03/2026', '', '1'], ['5', '02/15/2026', '1', '0']]);
    expect(after.flatMap((r) => problems(r, 'error'))).toEqual([]);
    expect((await outbound.outboundSummary(file.id))).toMatchObject({ rows: 4, errors: 0, changedByHand: 0 });
    // Declined without a reason is a warning on its own row, never an error.
    await act('record_referral_status', { referral_id: waitingRef, status: 'declined', on: '2026-02-12' }); await outbound.refreshOutbound(ctx, file.id);
    const bare = (await fileRows(file.id)).filter((r) => r.member_id === m5); expect(bare.flatMap((r) => r.problems.map((p: { code: string; level: string }) => `${p.code}:${p.level}`)).filter((x) => x.startsWith('declined'))).toEqual(['declined_without_reason:warning']); expect(bare.flatMap((r) => r.problems.filter((p: { level: string }) => p.level === 'error'))).toEqual([]);
  });

  it('compares the return file with billing: reported with no charge, held, not sent, and billed without being reported', async () => {
    const { reconcile } = await import('../../src/modules/exchange/reconcile.js');
    const SYS = Symbol.for('supportsync.system_write');
    const sys = (object: string, data: Record<string, unknown>) => engine.createRecord(ctx, object, { ...data, [SYS]: true }, { system: true });
    const m1 = await memberId('90000001A'); const m2 = await memberId('90000002A'); const m4 = await memberId('90000004A');
    const notes = await db.query<{ id: string; day: string; status: string }>(`select id, to_char(service_date, 'YYYY-MM-DD') as day, status from o_note where agency_id = $1 and member_id = $2 and service_date between '2026-02-01' and '2026-02-28' order by service_date`, [ctx.agency.id, m1]);
    const on = (day: string) => notes.find((n) => n.day === day)!.id;
    // Before anything is billed: every reported contact that should have a charge is a difference.
    const before = await reconcile(ctx, rtfId);
    expect(before.canCompare).toBe(true);
    expect(before.totals.billedAndSent).toBe(0);
    expect(before.members.find((m) => m.memberId === m1)!.differences.filter((d) => d.code === 'no_charge').map((d) => d.date)).toEqual(expect.arrayContaining(['2026-02-15', '2026-02-16']));
    // One contact billed and sent, one on hold, one charge entered by hand, and one for a member the file does not carry.
    const claim = await sys('claim', { member_id: m1, payer_id: payer.id, status: 'submitted', service_from: '2026-02-15', service_to: '2026-02-15' });
    const line = (data: Record<string, unknown>) => sys('service_line', { payer_id: payer.id, program_id: ecm.id, units: 1, service_code: 'G9008', ...data });
    await line({ member_id: m1, note_id: on('2026-02-15'), service_date: '2026-02-15', status: 'on_claim', claim_id: claim.id });
    await line({ member_id: m1, note_id: on('2026-02-16'), service_date: '2026-02-16', status: 'held', hold_detail: 'ZZTEST no authorization covers this date' });
    const byHand = await line({ member_id: m1, service_date: '2026-02-20', status: 'ready' });
    const stray = await line({ member_id: m2, service_date: '2026-02-05', status: 'ready' });
    const r = await reconcile(ctx, rtfId);
    const first = r.members.find((m) => m.memberId === m1)!;
    expect(first.billedAndSent).toBe(1);
    expect(first.differences.find((d) => d.date === '2026-02-16')).toMatchObject({ code: 'held', message: expect.stringContaining('ZZTEST no authorization covers this date') });
    expect(first.differences.find((d) => d.code === 'billed_not_reported')).toMatchObject({ date: '2026-02-20', what: expect.stringContaining(String(byHand.number)), message: expect.stringContaining('entered manually') });
    expect(first.differences.some((d) => d.date === '2026-02-15')).toBe(false);
    expect(r.members.find((m) => m.memberId === m2)).toMatchObject({ inFile: false, differences: [expect.objectContaining({ code: 'billed_member_not_in_file', what: expect.stringContaining(String(stray.number)) })] });
    // The outreach attempts the file counts for the member still in outreach have no charge.
    expect(r.members.find((m) => m.memberId === m4)!.differences.every((d) => d.code === 'no_charge')).toBe(true);
    expect(r.byCode.map((c) => c.code)).toEqual(expect.arrayContaining(['no_charge', 'held', 'billed_not_reported', 'billed_member_not_in_file']));
    expect(r.totals.differences).toBe(r.members.reduce((n, m) => n + m.differences.length, 0));
    // A claim that is drafted and not sent is its own difference, and a file that is not a return file cannot be compared.
    await db.query(`update o_claim set status = 'approved' where id = $1`, [claim.id]);
    expect((await reconcile(ctx, rtfId)).members.find((m) => m.memberId === m1)!.differences.find((d) => d.date === '2026-02-15')).toMatchObject({ code: 'claim_not_sent' });
    const [mif] = await db.query<{ id: string }>(`select id from o_exchange_file where agency_id = $1 and kind = 'MIF' limit 1`, [ctx.agency.id]);
    await expect(reconcile(ctx, mif!.id)).rejects.toThrow('Only a return file or an outreach tracker');
    // Leave billing as it was for the tests that follow.
    await db.query(`update o_service_line set deleted_at = now() where agency_id = $1`, [ctx.agency.id]);
    await db.query(`update o_claim set deleted_at = now() where agency_id = $1`, [ctx.agency.id]);
  });

  it('makes one task for each file the agency owes a plan and nobody has started, and not a second one', async () => {
    const { makeReportingTasks } = await import('../../src/routes/exchange.js');
    // Nothing is owed for periods before the plan's files were set up, so a new agency starts with no tasks.
    expect(await makeReportingTasks(ctx)).toBe(0);
    // Forty days on, the files for the period that has ended are owed.
    const later = new Date(Date.now() + 40 * 86400000).toISOString().slice(0, 10);
    const made = await makeReportingTasks(ctx, later);
    expect(made).toBeGreaterThan(0);
    const tasks = await db.query<{ subject: string; assignee_id: string; source: string; description: string }>(`select subject, assignee_id, source, description from o_task where agency_id = $1 and source_key like 'exchange-report:%' and deleted_at is null`, [ctx.agency.id]);
    // A member file that never came is a task too, and says that its day is not confirmed with the plan.
    const late = await db.query<{ subject: string; description: string }>(`select subject, description from o_task where agency_id = $1 and source_key like 'exchange-late:%' and deleted_at is null`, [ctx.agency.id]); expect(late.length).toBeGreaterThan(0); expect(late[0]!.subject).toMatch(/^Find the missing .*CenCal Health, expected /); expect(late[0]!.description).toContain('not confirmed with the plan');
    expect(tasks.length + late.length).toBe(made);
    expect(tasks.every((t) => t.subject.startsWith('Prepare the ') && t.assignee_id && t.source === 'Plan data files')).toBe(true);
    expect(tasks.some((t) => /ECM|Outreach/i.test(t.subject))).toBe(true);
    expect(await makeReportingTasks(ctx, later)).toBe(0);
  });

  it('needs the warnings acknowledged, a second person to approve, and makes a practice file that cannot be sent', async () => {
    // Work recorded after the draft was built belongs in the file: the rows are brought up to date and nobody is asked to approve the old ones.
    const m4 = await memberId('90000004A');
    const m4Episode = (await db.query<{ id: string }>(`select id from o_episode where agency_id = $1 and member_id = $2`, [ctx.agency.id, m4]))[0]!.id;
    const attempt = (day: string) => make('outreach_attempt', { member_id: m4, episode_id: m4Episode, attempted_at: `${day}T18:00:00Z`, method: 'in_person', outcome: 'not_home', staff_id: careManagerId });
    const inPerson = async () => (await fileRows(rtfId)).find((r) => r.member_id === m4)!.values['ECM_RTF.T6.03'];
    expect(await outbound.changesSinceBuilt(ctx, await engine.getRecord(ctx, 'exchange_file', rtfId))).toEqual({ added: [], removed: [], changed: [] });
    expect(await inPerson()).toBe('1');
    await attempt('2026-02-20');
    await expect(accept(rtfId)).rejects.toThrow(/Records changed, so the rows were updated: 1 row changed/);
    expect(await inPerson()).toBe('2');
    await expect(outbound.submitOutbound(ctx, rtfId, {})).rejects.toThrow(/Give a reason for this warning/);
    expect((await accept(rtfId)).status).toBe('awaiting_approval');
    await expect(outbound.decideOutbound(ctx, rtfId, { approve: true })).rejects.toThrow(/Your agency requires a second approver/);
    // The same after it was sent for approval: the approver cannot approve rows that no longer match the records.
    await attempt('2026-02-21');
    await expect(outbound.decideOutbound(other, rtfId, { approve: true })).rejects.toThrow(/Records changed after this file was submitted: 1 row changed/);
    await outbound.decideOutbound(other, rtfId, { approve: false, note: 'Update the rows' });
    await outbound.refreshOutbound(ctx, rtfId);
    await accept(rtfId);
    await db.query(`update o_outreach_attempt set deleted_at = now() where agency_id = $1 and attempted_at in ('2026-02-20T18:00:00Z', '2026-02-21T18:00:00Z')`, [ctx.agency.id]);
    // Records removed since are caught the same way.
    await expect(outbound.decideOutbound(other, rtfId, { approve: true })).rejects.toThrow(/1 row changed/);
    await outbound.decideOutbound(other, rtfId, { approve: false, note: 'Update the rows' });
    await outbound.refreshOutbound(ctx, rtfId);
    await accept(rtfId);
    await expect(outbound.editRow(ctx, (await fileRows(rtfId))[0]!.id, { excluded: true, reason: 'x' })).rejects.toThrow(/This file is “waiting for approval”, so it can’t be changed/);
    expect((await outbound.decideOutbound(other, rtfId, { approve: true })).status).toBe('approved');
    const made = await outbound.generateOutbound(ctx, rtfId);
    expect(made).toMatchObject({ status: 'generated', practice: true });
    expect(String(made.file_name)).toMatch(/^PRACTICE_PRTF_1234567893_ZZTESTCOMMUNITYCARE_022026_\d{8}\.csv$/);
    await expect(outbound.deliverOutbound(ctx, rtfId, { route: 'portal' })).rejects.toThrow(/practice file/);
    // Until the layout is confirmed the plan still gets its data: a person fills the plan's own template and records that.
    await expect(outbound.recordEnteredByHand(ctx, rtfId, { route: 'portal', note: 'short' })).rejects.toThrow(/which template/);
    const byHand = await outbound.recordEnteredByHand(ctx, rtfId, { route: 'portal', reference: 'ZZ-PORTAL-9', note: 'ZZTEST: filled the plan’s February template and uploaded it.' });
    expect(byHand).toMatchObject({ status: 'sent', entered_by_hand: true, practice: true, delivery_route: 'portal', delivery_reference: 'ZZ-PORTAL-9' });
    await expect(outbound.recordEnteredByHand(ctx, rtfId, { route: 'portal', note: 'ZZTEST: a second time for the same period' })).rejects.toThrow(/already recorded as sent/);
    expect((await db.query<{ summary: string }>(`select summary from exchange_event where file_id = $1 and action = 'entered_by_hand'`, [rtfId]))[0]!.summary).toContain('entered by hand into the plan’s own template');
    // Put the file back as a practice file for the steps that follow.
    await db.query(`update o_exchange_file set status = 'generated', entered_by_hand = false, delivered_by = null, delivered_at = null, delivery_route = null, delivery_reference = null where id = $1`, [rtfId]);
  });

  it('after the plan confirms its layout the file is made again, round-trips cleanly, and is sent exactly once', async () => {
    await expect(profiles.confirmProfile(ctx, profile.id, { confirmationRef: '', cites: 'ZZTEST' })).rejects.toThrow();
    await expect(profiles.confirmProfile(ctx, profile.id, { confirmationRef: 'ZZTEST: email' })).rejects.toThrow(/Attach what the plan sent/);
    // The proposed member identity columns must be agreed with the plan before its setup can be confirmed.
    await expect(profiles.confirmProfile(ctx, profile.id, { confirmationRef: 'ZZTEST: email', cites: 'ZZTEST letter' })).rejects.toThrow(/not marked as agreed/);
    const rtfSpec = profiles.toProfile(profile).files.ECM_RTF!;
    profile = await profiles.updateProfile(ctx, profile.id, { files: { ECM_RTF: { ...rtfSpec, route: 'portal', extraColumns: (rtfSpec.extraColumns ?? []).map((x) => ({ ...x, mutuallyAgreed: true, agreementRef: 'ZZTEST: agreed by email 02/20/2026' })) } }, reason: 'ZZTEST: agreed columns' });
    profile = await profiles.confirmProfile(ctx, profile.id, { confirmationRef: 'ZZTEST: email from the plan’s ECM data team, 02/20/2026', cites: 'ZZTEST template of 02/20/2026' });
    const made = await outbound.generateOutbound(ctx, rtfId);
    expect(made.practice).toBe(false);
    expect(String(made.file_name)).toMatch(/^PRTF_/);
    const bytes = await store.readKept(ctx.agency.id, String(made.sha256));
    expect(store.sha256Of(bytes)).toBe(made.sha256);
    const back = await packaging.readPlanFile(profiles.toProfile(profile), 'ECM_RTF', bytes, String(made.file_name));
    expect(back.rows).toHaveLength(5);
    expect(back.missingHeaders).toEqual([]);
    expect(validate.validateRows('ECM_RTF', back.rows).filter((p) => p.level === 'error' && !['ECM_RTF.T5.26', 'ECM_RTF.T7.06', 'ECM_RTF.T7.07'].includes(String(p.column)))).toEqual([]);
    expect(back.rows.find((r) => r['ECM_RTF.T7.06'] === '5')!['ECM_RTF.T7.08']).toBe('1');
    await expect(outbound.generateOutbound(ctx, rtfId)).rejects.toThrow(/already generated/);

    await expect(outbound.deliverOutbound(ctx, rtfId, { route: 'sftp' })).rejects.toThrow(/No file connection/);
    const sent = await outbound.deliverOutbound(ctx, rtfId, { route: 'portal', reference: 'ZZTEST upload 1' });
    expect(sent).toMatchObject({ status: 'sent', delivery_route: 'portal', delivery_reference: 'ZZTEST upload 1', delivered_by: ctx.user.id });
    await expect(outbound.deliverOutbound(ctx, rtfId, { route: 'portal' })).rejects.toThrow(/never sent twice/);
    await expect(outbound.startOutbound(ctx, { kind: 'ECM_RTF', payerId: payer.id, periodStart: '2026-02-01', periodEnd: '2026-02-28' })).rejects.toThrow(/already sent/);
    // Nobody recorded how long the plan takes: that is asked first. With a window, a late answer comes back to the sender.
    const delivery = await import('../../src/modules/exchange/delivery.js'); const { runAction } = await import('../../src/platform/actions.js'); const act = (input: Record<string, unknown>) => runAction(ctx, 'record_plan_file_answer', { file_id: rtfId, on: '2026-03-02', ...input }) as Promise<any>;
    const asked = async (like: string) => (await db.query<{ subject: string; status: string }>(`select subject, status from o_task where agency_id = $1 and source_key like $2 and deleted_at is null`, [ctx.agency.id, like])); expect((await asked(`exchange_file:${rtfId}:diff:%`)).length).toBeGreaterThan(0);
    await delivery.followUpSentFiles(ctx); expect(await asked('payer:%:ack_window')).toHaveLength(1); await settings.saveSettings(ctx, { ackDays: { [payer.id]: 2 } }); await db.query(`update o_exchange_file set delivered_at = delivered_at - interval '9 days' where id = $1`, [rtfId]); await delivery.followUpSentFiles(ctx); await delivery.followUpSentFiles(ctx); expect(await asked(`exchange_file:${rtfId}:ack%`)).toHaveLength(2);
    expect((await outbound.acknowledgeOutbound(ctx, rtfId, { reference: 'ZZTEST-ACK-1' })).status).toBe('acknowledged'); expect((await asked(`exchange_file:${rtfId}:ack%`)).map((t) => t.status)).toEqual(['done', 'done']);
    await expect(act({ answer: 'rejected', note: 'ZZTEST two rows' })).rejects.toThrow('Due date'); await expect(act({ answer: 'rejected', due_on: '2026-03-10' })).rejects.toThrow('Describe the problem'); expect(await act({ answer: 'rejected', due_on: '2026-03-10', note: 'ZZTEST two rows', reference: 'R-1' })).toEqual({ status: 'rejected' }); expect(await asked(`exchange_file:${rtfId}:correct`)).toMatchObject([{ status: 'open' }]);
    const events = await db.query<{ action: string }>(`select action from exchange_event where file_id = $1 order by at`, [rtfId]);
    expect(events.map((e) => e.action)).toEqual(expect.arrayContaining(['started', 'rebuilt', 'sent_for_approval', 'approved', 'made', 'sent', 'plan_confirmed']));
  });

  it('a corrected file is a new version linked to the one it replaces', async () => {
    const v2 = await outbound.startOutbound(ctx, { kind: 'ECM_RTF', payerId: payer.id, periodStart: '2026-02-01', periodEnd: '2026-02-28', correctsFileId: rtfId });
    expect(v2).toMatchObject({ version: 2, previous_file_id: rtfId, status: 'draft' });
    // The statuses the first version reported belong to this period, so its correction carries them again. They can no longer be corrected themselves.
    expect((await fileRows(v2.id)).filter((r) => r.values['ECM_RTF.T7.06']).map((r) => r.values['ECM_RTF.T7.06']).sort()).toEqual(['1', '2', '3', '4', '5']);
    const { runAction } = await import('../../src/platform/actions.js'); const [told] = await db.query<{ id: string }>(`select id from referral_status_entry where agency_id = $1 and status = 'loop_closed'`, [ctx.agency.id]);
    await expect(runAction(ctx, 'correct_referral_status', { entry_id: told!.id, status: 'loop_closed', on: '2026-02-16', closure_reason: '1', reason: 'ZZTEST wrong day' })).rejects.toThrow(/already reported/);
    // The plan rejected the first version, so the same rows again are refused.
    await expect(accept(v2.id)).rejects.toThrow(/Nothing changed since the version that was sent/);
    await engine.updateRecord(ctx, 'member', await memberId('90000001A'), { phone: '8055557778' }, { system: true }); await pastTheRules(`update audit_log set at = '2026-02-12T18:00:00Z' where agency_id = $1 and object = 'member' and changes ? 'phone' and action = 'update'`, [ctx.agency.id]); await outbound.refreshOutbound(ctx, v2.id);
    const { comparePeriods } = await import('../../src/modules/exchange/report.js'); expect(await comparePeriods(ctx, await engine.getRecord(ctx, 'exchange_file', v2.id, { system: true }))).toMatchObject({ added: [], removed: [], changed: [{ cells: [{ before: '8055557777', after: '8055557778' }] }] });
    await accept(v2.id);
    await outbound.decideOutbound(other, v2.id, { approve: true });
    await outbound.generateOutbound(ctx, v2.id);
    await outbound.deliverOutbound(ctx, v2.id, { route: 'portal' });
    expect((await engine.getRecord(ctx, 'exchange_file', rtfId, { system: true })).status).toBe('replaced');
  });

  it('builds the outreach tracker one row per attempt, and asks for what it cannot know', async () => {
    const file = await outbound.startOutbound(ctx, { kind: 'OUTREACH', payerId: payer.id, periodStart: '2026-01-01', periodEnd: '2026-02-28' });
    let rows = await fileRows(file.id);
    expect(rows.map((r) => [r.values['OUTREACH.T8.03'], r.values['OUTREACH.T8.04']])).toEqual([['01/10/2026', 'Telephonic/electronic'], ['02/10/2026', 'In-Person'], ['02/12/2026', '']]);
    expect(rows[0]!.problems.map((p: { column: string }) => p.column)).toEqual(['OUTREACH.T8.02']);
    expect(rows[0]!.problems[0].message).toContain('clinical or non-clinical');
    const [sp] = await db.query<{ id: string }>(`select id from o_staff_profile where agency_id = $1 and user_id = $2 and deleted_at is null`, [ctx.agency.id, careManagerId]); await (sp ? engine.updateRecord(ctx, 'staff_profile', sp.id, { staff_classification: 'non_clinical' }, { system: true }) : make('staff_profile', { user_id: careManagerId, staff_classification: 'non_clinical' }));
    await outbound.refreshOutbound(ctx, file.id);
    rows = await fileRows(file.id);
    expect(rows[0]!.problems).toEqual([]);
    expect(rows[0]!.values['OUTREACH.T8.02']).toBe('2');
    await outbound.editRow(ctx, rows[2]!.id, { excluded: true, reason: 'Mailed letter: the file has no choice for mail' });
    expect(await outbound.outboundSummary(file.id)).toMatchObject({ rows: 3, included: 2, errors: 0 });
    await outbound.cancelOutbound(ctx, file.id, 'ZZTEST only');
  });

  it('collects and sends by SFTP through the saved connection, never overwriting a file', async () => {
    // A real agency on record for this test: a demo one never opens a connection to a plan (outside.db.test.ts).
    const { patchPlatformInfo } = await import('../../src/modules/platform-console/tenant-info.js'); await patchPlatformInfo(ctx.agency.id, { kind: 'production', baaReference: 'ZZTEST BAA', goAhead: { reference: 'ZZTEST', by: 'ZZTEST', at: '2026-01-01T00:00:00Z' } });
    const remote = new Map<string, Buffer>([['/in/MIF_ZZTEST_3.csv', await mifFile([mifRow(7)])], ['/in/readme.pdf', Buffer.from('x')]]);
    sftp.setSftpConnector(async (s) => {
      if (s.secret !== 'zztest-not-a-real-password') throw new Error('All configured authentication methods failed');
      return {
        list: async (folder) => [...remote.keys()].filter((k) => k.startsWith(`${folder}/`)).map((k) => ({ name: k.slice(folder.length + 1), size: remote.get(k)!.length, modifiedAt: 1 })),
        get: async (p) => remote.get(p)!, put: async (data, p) => { remote.set(p, data); }, exists: async (p) => remote.has(p), close: async () => undefined,
      };
    });
    await expect(make('exchange_connection', { name: 'Bad', payer_id: payer.id, host: 'sftp.example.invalid', username: 'zztest', secret_name: 'hunter2' })).rejects.toThrow(/EXCHANGE_SFTP_/);
    const connection = await make('exchange_connection', { name: 'ZZTEST plan SFTP', payer_id: payer.id, host: 'sftp.example.invalid', username: 'zztest', secret_name: 'EXCHANGE_SFTP_ZZTEST', inbound_folder: '/in', outbound_folder: '/out' });
    expect(JSON.stringify(connection)).not.toContain('zztest-not-a-real-password');
    expect(await sftp.testConnection(ctx, connection.id)).toMatchObject({ ok: true, inboundFiles: 2 });
    const pulled = await sftp.pullFiles(ctx, connection);
    expect(pulled.map((f) => f.name)).toEqual(['MIF_ZZTEST_3.csv']);
    const { file } = await inbound.receiveInbound(ctx, { kind: 'MIF', payerId: payer.id, fileName: pulled[0]!.name, data: pulled[0]!.data, source: 'sftp', remotePath: pulled[0]!.remotePath });
    expect(file).toMatchObject({ source: 'sftp', status: 'checked' });
    expect(await sftp.pullFiles(ctx, connection)).toEqual([]);
    // Two runs at once: one of them takes the new file, and the same bytes arriving twice at the same moment make one file.
    remote.set('/in/MIF_ZZTEST_4.csv', await mifFile([mifRow(8)])); const both = await Promise.all([sftp.pullFiles(ctx, connection), sftp.pullFiles(ctx, connection)]); expect(both.flat().map((f) => f.name)).toEqual(['MIF_ZZTEST_4.csv']); const taken = both.flat()[0]!;
    const twice = await Promise.all([0, 1].map(() => inbound.receiveInbound(ctx, { kind: 'MIF', payerId: payer.id, fileName: taken.name, data: taken.data, source: 'sftp', remotePath: taken.remotePath }))); expect(twice[0]!.file.id).toBe(twice[1]!.file.id); expect(twice.filter((t) => t.duplicate)).toHaveLength(1);
    // When the list of files already taken cannot be read, nothing is collected.
    await expect(sftp.pullFiles(ctx, { ...connection, payer_id: 'not-an-id' } as never)).rejects.toThrow();
    expect(await sftp.pushFile(connection, 'PRTF_ZZTEST.csv', Buffer.from('a'))).toBe('/out/PRTF_ZZTEST.csv');
    await expect(sftp.pushFile(connection, 'PRTF_ZZTEST.csv', Buffer.from('b'))).rejects.toThrow(/not overwritten/);
    expect(remote.get('/out/PRTF_ZZTEST.csv')!.toString()).toBe('a');
    const missing = await make('exchange_connection', { name: 'ZZTEST no secret', payer_id: payer.id, host: 'sftp.example.invalid', username: 'zztest', secret_name: 'EXCHANGE_SFTP_NOT_SET' });
    expect(await sftp.testConnection(ctx, missing.id)).toMatchObject({ ok: false });
    sftp.setSftpConnector(null);
    await patchPlatformInfo(ctx.agency.id, { kind: 'demo', baaReference: null, goAhead: null });
  });

  it('changing a confirmed setup marks it not confirmed again', async () => {
    const files = profiles.toProfile(profile).files;
    const saved = await profiles.updateProfile(ctx, profile.id, { files: { ECM_RTF: { ...files.ECM_RTF, dateFormat: 'YYYYMMDD' } }, reason: 'ZZTEST: new date style' });
    expect(saved).toMatchObject({ status: 'not_confirmed', confirmation_ref: null });
    await expect(profiles.updateProfile(ctx, profile.id, { files: { ECM_RTF: { ...files.ECM_RTF, order: ['ECM_RTF.T5.01'] } } })).rejects.toThrow(/may not drop/);
  });
});
