// End-to-end checks against a real database, with the simulator standing in for the payer.
// Runs only when TEST_DATABASE_URL points at an empty, throwaway Postgres database:
//   createdb supportsync_test && TEST_DATABASE_URL=postgres://localhost:5432/supportsync_test npm test
// Every person and ID here is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import type { RecordRow } from '../../src/platform/types.js';

const url = process.env.TEST_DATABASE_URL;
const noSleep = { sleep: async () => undefined };

describe.skipIf(!url)('eligibility checks with a database', () => {
  let service: typeof import('../../src/modules/eligibility/service.js');
  let engine: typeof import('../../src/platform/engine.js');
  let db: typeof import('../../src/db/client.js');
  let ctx: Ctx;
  let careManagerId: string;
  let payer: RecordRow;
  let manualPayer: RecordRow;
  let serial = 0;

  const make = (object: string, data: Record<string, unknown>) => engine.createRecord(ctx, object, data, { system: true });
  /** A member with coverage whose member ID ends the way the simulator needs. */
  const member = async (idEnding: string, options: { payerId?: string; lastName?: string; memberId?: string | null } = {}) => {
    serial += 1;
    const cin = `9${String(serial).padStart(5, '0')}${idEnding.padStart(2, '7')}A`;
    const record = await make('member', { first_name: 'Alex', last_name: options.lastName ?? `Zztest${serial}`, date_of_birth: '1980-01-15', status: 'active', cin, care_manager_id: careManagerId });
    const coverage = await make('coverage', { member_id: record.id, payer_id: options.payerId ?? payer.id, member_number_text: options.memberId === null ? null : options.memberId ?? cin, effective_date: '2026-01-01', rank: 1, status: 'active' });
    return { member: record, coverage, cin };
  };
  const coverageNow = (id: string) => engine.getRecord(ctx, 'coverage', id, { system: true });

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', ELIGIBILITY_TRANSPORT: 'simulator', ELIGIBILITY_RETRY_MS: '1', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js');
    db = await import('../../src/db/client.js');
    engine = await import('../../src/platform/engine.js');
    service = await import('../../src/modules/eligibility/service.js');
    const { runMigrations } = await import('../../src/db/migrate.js');
    const { syncObjectTables } = await import('../../src/platform/ddl.js');
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js');
    await runMigrations();
    await syncObjectTables();
    const slug = `zztest-elig-${Date.now()}`;
    const agency = await createAgency({ name: 'ZZTEST Eligibility Agency', slug, legalName: 'ZZTEST Community Care', npi: '1234567893' });
    const adminId = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles.agency_admin!, name: 'Avery Admin', email: `admin@${slug}.test`, password: 'zztest-Password-1!' });
    careManagerId = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles.care_manager!, name: 'Casey Caremanager', email: `cm@${slug}.test`, password: 'zztest-Password-1!' });
    const [row] = await db.query<Ctx['agency']>(`select * from agency where id = $1`, [agency.id]);
    ctx = {
      user: { id: adminId, name: 'Avery Admin', email: `admin@${slug}.test` }, agency: row!, membership: { id: '', role_id: agency.roles.agency_admin!, team_id: null, title: null, credentials: null, preferences: {} },
      role: { id: agency.roles.agency_admin!, key: 'agency_admin', name: 'Agency Admin', record_access: 'all' }, permissions: new Set(), can: () => true, ip: 'test', userAgent: 'test',
    };
    payer = await make('payer', { name: 'CenCal Health', short_name: 'CenCal', type: 'medi_cal_mcp', status: 'active', payer_id: '95386', eligibility_payer_id: '95386', edi_receiver_id: '953865941' });
    manualPayer = await make('payer', { name: 'ZZTEST County Plan', type: 'county', status: 'active', eligibility_transport: 'manual', provider_portal_url: 'https://portal.example.test' });
    await make('billing_provider', { legal_name: 'ZZTEST Community Care', npi: '1234567893', is_default: true });
  }, 120_000);

  afterAll(async () => { await db?.pool.end(); });

  it('stores the 270, the 271, the parsed answer and who ran it, and marks the coverage verified', async () => {
    const m = await member('05');
    const result = await service.runCheck(ctx, { memberId: m.member.id, serviceDate: '2026-12-20' }, noSleep);
    expect(result.duplicate).toBe(false);
    expect(result.check).toMatchObject({ status: 'active', active: true, method: 'simulator', plan_name: 'CENCAL HEALTH MEDI-CAL', aid_code: 'M1', county_code: '42', pcp: 'PAT ZZTESTPCP', run_by: ctx.user.id, attempts: 1, subscriber_id_sent: m.cin, has_changes: false });
    expect(String(result.check.number)).toMatch(/^ELG-\d{6}$/);
    expect(String(result.check.request_x12)).toMatch(/^ISA\*/);
    expect(String(result.check.request_x12)).toContain(`NM1*IL*1*${String(m.member.last_name).toUpperCase()}*ALEX****MI*${m.cin}~`);
    expect(String(result.check.request_x12)).toContain('NM1*PR*2*CENCAL HEALTH*****PI*95386~');
    expect(String(result.check.request_x12)).toContain('DTP*291*D8*20261220~');
    expect(String(result.check.response_x12)).toContain('ST*271*');
    expect(String(result.check.trace_number)).toBe(String(result.check.number));
    expect(result.summary).toMatchObject({ status: 'active', managedCarePlan: 'CENCAL HEALTH' });
    expect((result.check.parsed as { kind: string }).kind).toBe('271');
    expect(result.taskId).toBeNull();
    const coverage = await coverageNow(m.coverage.id);
    expect(coverage).toMatchObject({ last_verified_result: 'Active', last_check_id: result.check.id, aid_code: 'M1' });
    expect(coverage.last_verified_on).toBeTruthy();
  });

  it('gives each interchange its own control number', async () => {
    const a = await service.runCheck(ctx, { memberId: (await member('06')).member.id }, noSleep);
    const b = await service.runCheck(ctx, { memberId: (await member('07')).member.id }, noSleep);
    const control = (check: RecordRow) => Number(String(check.request_x12).split('*')[13]);
    expect(control(b.check)).toBe(control(a.check) + 1);
  });

  it('makes one check from a double click', async () => {
    const m = await member('08');
    const [first, second] = await Promise.all([
      service.runCheck(ctx, { memberId: m.member.id, idempotencyKey: 'click-0001-abcdef' }, noSleep),
      service.runCheck(ctx, { memberId: m.member.id, idempotencyKey: 'click-0001-abcdef' }, noSleep),
    ]);
    expect(first.check.id).toBe(second.check.id);
    expect([first.duplicate, second.duplicate].sort()).toEqual([false, true]);
    // The same question seconds later, without a key, is also treated as a double click...
    const again = await service.runCheck(ctx, { memberId: m.member.id }, noSleep);
    const repeat = await service.runCheck(ctx, { memberId: m.member.id }, noSleep);
    expect(repeat.check.id).toBe(again.check.id);
    expect(repeat.duplicate).toBe(true);
    // ...unless the person asked to check again.
    const forced = await service.runCheck(ctx, { memberId: m.member.id, force: true }, noSleep);
    expect(forced.duplicate).toBe(false);
    const rows = await db.query(`select id from o_eligibility_check where member_id = $1`, [m.member.id]);
    expect(rows).toHaveLength(3);
  });

  it('raises a task and a notification for the care manager when coverage is lost, once', async () => {
    const m = await member('09');
    await service.runCheck(ctx, { memberId: m.member.id, serviceDate: '2026-12-20' }, noSleep);
    await engine.updateRecord(ctx, 'coverage', m.coverage.id, { member_number_text: '90000000A' }, { system: true });
    const lost = await service.runCheck(ctx, { memberId: m.member.id, serviceDate: '2026-12-20', force: true }, noSleep);
    expect(lost.check).toMatchObject({ status: 'inactive', active: false, has_changes: true });
    expect(lost.changes).toEqual([expect.objectContaining({ type: 'lost_coverage', importance: 'important' })]);
    expect(lost.taskId).toBeTruthy();
    const task = await engine.getRecord(ctx, 'task', lost.taskId!, { system: true });
    expect(task).toMatchObject({ assignee_id: careManagerId, member_id: m.member.id, priority: 'high', status: 'open', source: 'eligibility' });
    expect(String(task.description)).toContain('Coverage was active at the last check and is not active now');
    const notes = await db.query<{ user_id: string; kind: string; link: string }>(`select user_id, kind, link from notification where agency_id = $1 and link = $2`, [ctx.agency.id, `/eligibility?check=${lost.check.id}`]);
    expect(notes).toEqual([{ user_id: careManagerId, kind: 'eligibility', link: `/eligibility?check=${lost.check.id}` }]);
    expect((await coverageNow(m.coverage.id)).last_verified_result).toBe('Not active');
    // Checking again with the same answer changes nothing and does not add a second task.
    const same = await service.runCheck(ctx, { memberId: m.member.id, serviceDate: '2026-12-20', force: true }, noSleep);
    expect(same.changes).toEqual([]);
    expect(same.taskId).toBeNull();
    expect(same.check.previous_check_id).toBe(lost.check.id);
  });

  it('retries when the payer is unavailable, and never calls that a coverage answer', async () => {
    const recovered = await service.runCheck(ctx, { memberId: (await member('96')).member.id }, noSleep);
    expect(recovered.check).toMatchObject({ status: 'active', attempts: 2 });

    const down = await member('95');
    const result = await service.runCheck(ctx, { memberId: down.member.id }, noSleep);
    expect(result.check).toMatchObject({ status: 'payer_unavailable', active: null, attempts: 3, reject_code: '42' });
    expect(String(result.check.reject_fix)).toContain('Try again');
    expect(result.changes).toEqual([]);
    expect((await coverageNow(down.coverage.id)).last_verified_on).toBeNull();

    const silent = await service.runCheck(ctx, { memberId: (await member('98')).member.id }, noSleep);
    expect(silent.check).toMatchObject({ status: 'payer_unavailable', attempts: 3, reject_code: 'timeout', response_x12: null });
    expect(String(silent.check.headline)).toContain('did not answer in time');
    expect(String(silent.check.request_x12)).toMatch(/^ISA\*/);
  });

  it('explains "not found" and a 999 rejection', async () => {
    const missing = await service.runCheck(ctx, { memberId: (await member('04')).member.id }, noSleep);
    expect(missing.check).toMatchObject({ status: 'not_found', reject_code: '75', reject_reason: 'The payer could not find this member.' });
    expect(missing.changes.map((c) => c.type)).toEqual(['not_found']);
    const bad = await service.runCheck(ctx, { memberId: (await member('99')).member.id }, noSleep);
    expect(bad.check).toMatchObject({ status: 'rejected', reject_code: '999' });
    expect(String(bad.check.reject_reason)).toContain('NM1');
  });

  it('stops with a plain message when the member ID or coverage is missing', async () => {
    const noCoverage = await make('member', { first_name: 'Pat', last_name: 'Zztestnocoverage', date_of_birth: '1990-05-05', status: 'active' });
    await expect(service.runCheck(ctx, { memberId: noCoverage.id }, noSleep)).rejects.toThrow('Add this member’s coverage');
    await expect(service.runCheck(ctx, { memberId: '00000000-0000-4000-8000-000000000000' }, noSleep)).rejects.toMatchObject({ statusCode: 404 });
    await expect(service.runCheck(ctx, { memberId: noCoverage.id, payerId: payer.id, serviceDate: '2026-02-31' }, noSleep)).rejects.toMatchObject({ statusCode: 400 });
  });

  it('sends manual payers to the portal and records what staff saw there', async () => {
    const m = await member('05', { payerId: manualPayer.id });
    await expect(service.runCheck(ctx, { memberId: m.member.id }, noSleep)).rejects.toMatchObject({ statusCode: 409, code: 'manual_check' });
    const recorded = await service.recordManualCheck(ctx, { memberId: m.member.id, result: 'active', planName: 'ZZTEST County Plan', shareOfCost: 0, evidenceNote: 'Portal showed active through the end of the month.', evidenceReference: 'DOC-000001' });
    expect(recorded.check).toMatchObject({ status: 'active', method: 'manual_portal', evidence_note: 'Portal showed active through the end of the month.', evidence_reference: 'DOC-000001', run_by: ctx.user.id, request_x12: null });
    expect((await coverageNow(m.coverage.id)).last_verified_result).toBe('Active (by hand)');
    const later = await service.recordManualCheck(ctx, { memberId: m.member.id, result: 'inactive', evidenceNote: 'Portal showed coverage ended.' });
    expect(later.changes.map((c) => c.type)).toEqual(['lost_coverage']);
    expect(later.taskId).toBeTruthy();
  });

  it('runs a batch with a result for every member', async () => {
    const members = [await member('05'), await member('00'), await member('04'), await member('95'), await member('06', { payerId: manualPayer.id })];
    const batch = await service.createBatch(ctx, { kind: 'members', memberIds: members.map((m) => m.member.id), serviceDate: '2026-12-20' }, { start: false }, noSleep);
    expect(batch).toMatchObject({ status: 'queued', total: 5, done: 0 });
    await service.processBatch(ctx, batch.id, noSleep);
    const done = await engine.getRecord(ctx, 'eligibility_batch', batch.id, { system: true });
    expect(done).toMatchObject({ status: 'completed_with_problems', total: 5, done: 5, active_count: 1, inactive_count: 1, not_found_count: 1, failed_count: 1, skipped_count: 1 });
    const items = done.items as Array<{ member_id: string; state: string; result: string | null; message: string | null; check_id: string | null }>;
    const of = (i: number) => items.find((item) => item.member_id === members[i]!.member.id)!;
    expect(of(0)).toMatchObject({ state: 'done', result: 'active' });
    expect(of(1)).toMatchObject({ state: 'done', result: 'inactive' });
    expect(of(2)).toMatchObject({ state: 'done', result: 'not_found' });
    expect(of(3)).toMatchObject({ state: 'failed', result: 'payer_unavailable' });
    expect(of(4)).toMatchObject({ state: 'skipped', result: null, message: 'This payer is checked by hand.' });
    expect(Number(done.changed_count)).toBe(2);
    const checks = await db.query(`select id from o_eligibility_check where batch_id = $1`, [batch.id]);
    expect(checks).toHaveLength(4);
    // Running it again does nothing: every member already has a result.
    await service.processBatch(ctx, batch.id, noSleep);
    expect(await db.query(`select id from o_eligibility_check where batch_id = $1`, [batch.id])).toHaveLength(4);

    const retried = await service.retryBatch(ctx, batch.id, noSleep);
    expect(retried.status).toBe('running');
    await new Promise((resolve) => setTimeout(resolve, 50));
    await service.processBatch(ctx, batch.id, noSleep);
    for (let i = 0; i < 100; i += 1) {
      const state = await engine.getRecord(ctx, 'eligibility_batch', batch.id, { system: true });
      if (state.status !== 'running') break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const after = await engine.getRecord(ctx, 'eligibility_batch', batch.id, { system: true });
    expect(after).toMatchObject({ status: 'completed_with_problems', done: 5, failed_count: 1 });
    expect(await db.query(`select id from o_eligibility_check where batch_id = $1`, [batch.id])).toHaveLength(5);
  }, 60_000);

  it('finds members not verified recently', async () => {
    const batch = await service.createBatch(ctx, { kind: 'unverified', days: 30, payerId: payer.id }, { start: false }, noSleep);
    const ids = (batch.items as Array<{ member_id: string }>).map((i) => i.member_id);
    const never = await db.query<{ member_id: string }>(`select member_id from o_coverage where agency_id = $1 and payer_id = $2 and last_verified_on is null`, [ctx.agency.id, payer.id]);
    expect(ids.sort()).toEqual(never.map((r) => r.member_id).sort());
    expect(ids.length).toBeGreaterThan(0);
    await service.cancelBatch(ctx, batch.id);
    await service.processBatch(ctx, batch.id, noSleep);
    expect((await engine.getRecord(ctx, 'eligibility_batch', batch.id, { system: true })).done).toBe(0);
  });

  it('starts the monthly re-check once, at the start of the month only', async () => {
    const mine = async () => db.query<{ id: string; criteria: { month: string }; requested_by: string | null }>(`select id, criteria, requested_by from o_eligibility_batch where agency_id = $1 and kind = 'monthly'`, [ctx.agency.id]);
    await service.runMonthlyRecheck(new Date('2027-01-20T20:00:00Z'), noSleep);
    expect(await mine()).toHaveLength(0);
    await service.runMonthlyRecheck(new Date('2027-02-01T20:00:00Z'), noSleep);
    await service.runMonthlyRecheck(new Date('2027-02-02T20:00:00Z'), noSleep);
    const batches = await mine();
    expect(batches).toHaveLength(1);
    expect(batches[0]).toMatchObject({ criteria: { month: '2027-02' }, requested_by: null });
    for (let i = 0; i < 200; i += 1) {
      const state = await engine.getRecord(ctx, 'eligibility_batch', batches[0]!.id, { system: true });
      if (!['queued', 'running'].includes(String(state.status))) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    const finished = await engine.getRecord(ctx, 'eligibility_batch', batches[0]!.id, { system: true });
    expect(Number(finished.done)).toBe(Number(finished.total));
    const automatic = await db.query<{ run_by: string | null; run_reason: string }>(`select run_by, run_reason from o_eligibility_check where batch_id = $1 limit 1`, [batches[0]!.id]);
    expect(automatic[0]).toEqual({ run_by: null, run_reason: 'monthly' });
  }, 120_000);
});
