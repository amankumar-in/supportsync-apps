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
    const adminId = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles.agency_admin!, name: 'Avery Admin', email: `admin@${slug}.test`, password: 'violet-Harbor-lamp-1!' });
    careManagerId = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles.care_manager!, name: 'Casey Caremanager', email: `cm@${slug}.test`, password: 'violet-Harbor-lamp-1!' });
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
    expect(result.check).toMatchObject({ status: 'active', active: true, method: 'simulator', plan_name: 'CenCal Health Medi-Cal', aid_code: 'M1', county_code: '42', pcp: 'PAT ZZTESTPCP', run_by: ctx.user.id, attempts: 1, subscriber_id_sent: m.cin, has_changes: false });
    expect(String(result.check.number)).toMatch(/^ELG-\d{6}$/);
    expect(String(result.check.request_x12)).toMatch(/^ISA\*/);
    expect(String(result.check.request_x12)).toContain(`NM1*IL*1*${String(m.member.last_name).toUpperCase()}*ALEX****MI*${m.cin}~`);
    expect(String(result.check.request_x12)).toContain('NM1*PR*2*CENCAL HEALTH*****PI*95386~');
    expect(String(result.check.request_x12)).toContain('DTP*291*D8*20261220~');
    expect(String(result.check.response_x12)).toContain('ST*271*');
    expect(String(result.check.trace_number)).toBe(String(result.check.number));
    expect(result.summary).toMatchObject({ status: 'active', managedCarePlan: 'CenCal Health' });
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
    // The same question within the agency's window shows the answer that is there...
    const again = await service.runCheck(ctx, { memberId: m.member.id }, noSleep);
    expect(again.check.id).toBe(first.check.id);
    expect(again.duplicate).toBe(true);
    // ...unless the person asked to check again.
    const forced = await service.runCheck(ctx, { memberId: m.member.id, force: true }, noSleep);
    expect(forced.duplicate).toBe(false);
    const rows = await db.query(`select id from o_eligibility_check where member_id = $1`, [m.member.id]);
    expect(rows).toHaveLength(2);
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
    const notes = await db.query<{ user_id: string; kind: string; link: string }>(`select user_id, kind, link from notification where agency_id = $1 and user_id = $2 and link like '/eligibility/changes/%'`, [ctx.agency.id, careManagerId]);
    expect(notes).toMatchObject([{ user_id: careManagerId, kind: 'eligibility' }]);
    expect((await coverageNow(m.coverage.id)).last_verified_result).toBe('Inactive');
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
    await expect(service.runCheck(ctx, { memberId: noCoverage.id }, noSleep)).rejects.toThrow('Add the member’s coverage');
    await expect(service.runCheck(ctx, { memberId: '00000000-0000-4000-8000-000000000000' }, noSleep)).rejects.toMatchObject({ statusCode: 404 });
    await expect(service.runCheck(ctx, { memberId: noCoverage.id, payerId: payer.id, serviceDate: '2026-02-31' }, noSleep)).rejects.toMatchObject({ statusCode: 400 });
  });

  it('sends manual payers to the portal and records what staff saw there', async () => {
    const m = await member('05', { payerId: manualPayer.id });
    await expect(service.runCheck(ctx, { memberId: m.member.id }, noSleep)).rejects.toMatchObject({ statusCode: 409, code: 'manual_check' });
    const recorded = await service.recordManualCheck(ctx, { memberId: m.member.id, result: 'active', planName: 'ZZTEST County Plan', shareOfCost: 0, evidenceNote: 'Portal showed active through the end of the month.', evidenceReference: 'DOC-000001' });
    expect(recorded.check).toMatchObject({ status: 'active', method: 'manual_portal', evidence_note: 'Portal showed active through the end of the month.', evidence_reference: 'DOC-000001', run_by: ctx.user.id, request_x12: null });
    expect((await coverageNow(m.coverage.id)).last_verified_result).toBe('Active (manual)');
    const later = await service.recordManualCheck(ctx, { memberId: m.member.id, result: 'inactive', evidenceNote: 'Portal showed coverage ended.' });
    expect(later.changes.map((c) => c.type)).toEqual(['lost_coverage']);
    expect(later.taskId).toBeTruthy();
  });

  it('takes what is true today from the check with the newest date of service, not from the newest run', async () => {
    const { agencyToday, addDays } = await import('../../src/lib/agency-date.js'); const { coverageStandings } = await import('../../src/modules/eligibility/questions.js'); const { runAction } = await import('../../src/platform/actions.js'); await import('../../src/modules/eligibility/coverage.js');
    const today = agencyToday(ctx); const m = await member('05', { payerId: manualPayer.id });
    const say = async (result: 'active' | 'inactive', serviceDate: string) => (await service.recordManualCheck(ctx, { memberId: m.member.id, result, serviceDate, evidenceNote: 'ZZTEST portal' })).check;
    const standing = async () => (await coverageStandings(ctx, m.member.id))[0];
    const now = await say('active', today);
    // Run afterwards, about a month long past and about a month still to come: neither speaks for today.
    await say('inactive', addDays(today, -60));
    await say('inactive', addDays(today, 45));
    expect(await coverageNow(m.coverage.id)).toMatchObject({ last_check_id: now.id, last_verified_result: 'Active (manual)' });
    expect(await standing()).toMatchObject({ state: 'eligible', check_id: now.id });
    await runAction(ctx, 'mark_coverage_verified', { coverage_id: m.coverage.id, check_id: now.id });
    const lost = await say('inactive', today);
    expect(await coverageNow(m.coverage.id)).toMatchObject({ last_check_id: lost.id, last_verified_result: 'Inactive (manual)' });
    await expect(runAction(ctx, 'mark_coverage_verified', { coverage_id: m.coverage.id, check_id: now.id })).rejects.toThrow('says that this coverage is not active');
  });

  it('compares a check only with answers for the same or an earlier date, so an old date never reports coverage lost', async () => {
    const { agencyToday, addDays } = await import('../../src/lib/agency-date.js'); const today = agencyToday(ctx); const m = await member('05', { payerId: manualPayer.id });
    const say = async (result: 'active' | 'inactive', serviceDate: string) => (await service.recordManualCheck(ctx, { memberId: m.member.id, result, serviceDate, evidenceNote: 'ZZTEST portal' })).check;
    const kinds = (check: RecordRow) => ((check.changes ?? []) as Array<{ type: string }>).map((c) => c.type);
    const now = await say('active', today);
    const old = await say('inactive', addDays(today, -60));
    expect(old.previous_check_id ?? null).toBeNull(); expect(kinds(old)).not.toContain('lost_coverage');
    const later = await say('inactive', today);
    expect(later.previous_check_id).toBe(now.id); expect(kinds(later)).toContain('lost_coverage');
  });

  it('keeps every check, and corrects a wrong one beside it with a reason', async () => {
    const m = await member('05', { payerId: manualPayer.id }); const wrong = (await service.recordManualCheck(ctx, { memberId: m.member.id, result: 'active', evidenceNote: 'ZZTEST wrong person looked up' })).check;
    await expect(engine.updateRecord(ctx, 'eligibility_check', wrong.id, { service_date: '2026-01-01' })).rejects.toThrow('cannot be changed'); await expect(engine.deleteRecord(ctx, 'eligibility_check', wrong.id)).rejects.toThrow('cannot be deleted');
    const fix = (more: object) => service.recordManualCheck(ctx, { memberId: m.member.id, result: 'inactive', evidenceNote: 'ZZTEST right person', correctsId: wrong.id, ...more }); await expect(fix({})).rejects.toThrow('Reason for the correction'); await expect(fix({ correctionReason: 'Wrong person', checkedOn: '2999-01-01' })).rejects.toThrow('future');
    const right = (await fix({ correctionReason: 'Wrong person', checkedOn: '2026-12-01', source: 'state_line' })).check; expect(right).toMatchObject({ corrects_id: wrong.id, correction_reason: 'Wrong person', method: 'manual_state_line', status: 'inactive' }); expect(new Date(String(right.run_at)).toISOString()).toContain('2026-12-01');
    // The first one keeps its result and its words, and proves nothing any more.
    expect(await engine.getRecord(ctx, 'eligibility_check', wrong.id, { system: true })).toMatchObject({ status: 'active', evidence_note: 'ZZTEST wrong person looked up', active: null, replaced_by_id: right.id }); await expect(fix({ correctionReason: 'Again' })).rejects.toThrow('already corrected');
  });

  it('takes back what a check entered by mistake started: the coverage change and its tasks', async () => {
    const m = await member('05', { payerId: manualPayer.id }); await service.recordManualCheck(ctx, { memberId: m.member.id, result: 'active', evidenceNote: 'ZZTEST first look' });
    const open = async () => (await (await import('../../src/db/client.js')).query<{ status: string; tasks: number }>(`select c.status, (select count(*)::int from o_task t where t.agency_id = c.agency_id and t.source_key like 'coverage_change:' || c.id || ':%' and t.status not in ('done', 'cancelled')) as tasks from o_coverage_change c where c.agency_id = $1 and c.member_id = $2`, [ctx.agency.id, m.member.id]));
    const wrong = (await service.recordManualCheck(ctx, { memberId: m.member.id, result: 'inactive', evidenceNote: 'ZZTEST wrong person looked up' })).check; const before = await open(); expect(before).toMatchObject([{ status: 'open' }]); expect(before[0]!.tasks).toBeGreaterThan(0);
    await service.recordManualCheck(ctx, { memberId: m.member.id, result: 'active', evidenceNote: 'ZZTEST right person', correctsId: wrong.id, correctionReason: 'Wrong person' }); expect(await open()).toEqual([{ status: 'resolved', tasks: 0 }]);
  });

  it('stops using a coverage and takes it back, confirms it only with proof, names who typed a value, and keeps one that was used', async () => {
    const act = async (name: string, input: unknown) => (await (await import('../../src/platform/actions.js')).runAction(ctx, name, input)) as any; await import('../../src/modules/eligibility/coverage.js'); await import('../../src/modules/eligibility/questions.js'); const m = await member('05'); const id = m.coverage.id;
    await act('deactivate_coverage', { coverage_id: id, reason: 'ZZTEST entered twice' }); expect((await coverageNow(id)).status).toBe('inactive'); await expect(act('deactivate_coverage', { coverage_id: id, reason: 'again' })).rejects.toThrow('already inactive'); await act('reactivate_coverage', { coverage_id: id });
    await engine.updateRecord(ctx, 'coverage', id, { copay: 10 }); expect((await coverageNow(id)).payer_facts).toMatchObject({ copay: { value: '10', source: 'Entered by Avery Admin' } });
    const yes = (await service.runCheck(ctx, { memberId: m.member.id }, noSleep)).check; await db.query(`update o_coverage set last_verified_on = null, last_verified_result = null where id = $1`, [id]); const other = await member('00'); const no = (await service.runCheck(ctx, { memberId: other.member.id }, noSleep)).check;
    await expect(act('mark_coverage_verified', { coverage_id: id, check_id: no.id })).rejects.toThrow('this member'); await expect(act('mark_coverage_verified', { coverage_id: other.coverage.id, check_id: no.id })).rejects.toThrow('Only a check that says'); await act('mark_coverage_verified', { coverage_id: id, check_id: yes.id }); expect((await coverageNow(id)).last_verified_result).toBe('Active');
    await expect(engine.deleteRecord(ctx, 'coverage', id)).rejects.toThrow('This coverage is used by an eligibility check and can’t be deleted'); const day = String(yes.service_date instanceof Date ? yes.service_date.toISOString() : yes.service_date).slice(0, 10); expect((await act('was_member_covered_on', { member_id: m.member.id, on: day })).answers).toMatchObject([{ covered: true, check_id: yes.id }]); expect((await act('was_member_covered_on', { member_id: m.member.id, on: '2020-01-01' })).answers).toEqual([]);
    const medicare = await make('payer', { name: 'ZZTEST Medicare', type: 'medicare_b', status: 'active' }); const mc = await make('coverage', { member_id: m.member.id, payer_id: medicare.id, member_number_text: '1EG4TE5MK73', effective_date: '2026-01-01', rank: 2, status: 'active' }); const answers = { work: 'no', accident: 'no', black_lung: 'no', government: 'no', own_job: 'yes', family_job: 'no', kidney: 'unknown' };
    await expect(act('save_medicare_secondary_questions', { coverage_id: id, answered_by: 'ZZTEST Alex', answered_on: '2026-12-01', answers })).rejects.toThrow('Medicare coverage'); expect(await act('save_medicare_secondary_questions', { coverage_id: mc.id, answered_by: 'ZZTEST Alex', answered_on: '2026-12-01', answers })).toMatchObject({ another_payer_first: true }); expect(await coverageNow(mc.id)).toMatchObject({ medicare_secondary: true });
  });

  it('keeps to what a payer accepts, changes the connection on its day, and names a broken one once', async () => {
    const act = async (name: string, input: unknown) => (await (await import('../../src/platform/actions.js')).runAction(ctx, name, input)) as any; const strict = await make('payer', { name: 'CenCal Health ZZTEST', type: 'medi_cal_mcp', status: 'active', eligibility_payer_id: '95386', eligibility_transport: 'manual', eligibility_search: 'id_name_dob', eligibility_days_ahead: 0 });
    expect(await act('use_published_eligibility_rules', { payer_id: strict.id })).toMatchObject({ filled: 2, receiver_id_to_request: '953865941' }); await db.query(`update o_payer set edi_receiver_id = '953865941' where id = $1`, [strict.id]); const p = await engine.getRecord(ctx, 'payer', strict.id, { system: true }); expect(p).toMatchObject({ eligibility_no_dependents: true, eligibility_days_back: 365 }); expect(String(p.eligibility_rules_source)).toContain('not confirmed');
    const m = await member('05', { payerId: strict.id }); await expect(service.runCheck(ctx, { memberId: m.member.id }, noSleep)).rejects.toMatchObject({ code: 'manual_check' }); await engine.updateRecord(ctx, 'payer', strict.id, { eligibility_transport_next: 'simulator', eligibility_transport_from: '2026-01-01' }, { system: true });
    await expect(service.runCheck(ctx, { memberId: m.member.id, serviceDate: '2999-01-01' }, noSleep)).rejects.toThrow('can’t check eligibility for future dates'); await expect(service.runCheck(ctx, { memberId: m.member.id, serviceDate: '2020-01-01' }, noSleep)).rejects.toThrow('CenCal Health ZZTEST can check eligibility only for the past 365 days');
    const [d] = await db.query<{ a: string; b: string }>(`select to_char(agency_day($1::uuid, now()) - 10, 'YYYY-MM-DD') as a, to_char(agency_day($1::uuid, now()), 'YYYY-MM-DD') as b`, [ctx.agency.id]); const range = await service.runCheck(ctx, { memberId: m.member.id, serviceDate: d!.a, serviceDateTo: d!.b }, noSleep); expect(String(range.check.request_x12)).toContain(`DTP*291*RD8*${d!.a.replace(/-/g, '')}-${d!.b.replace(/-/g, '')}`);
    await engine.updateRecord(ctx, 'payer', strict.id, { eligibility_alert_after: 2 }, { system: true }); const quiet = await member('95', { payerId: strict.id }); await service.runCheck(ctx, { memberId: quiet.member.id, force: true }, noSleep); await service.runCheck(ctx, { memberId: quiet.member.id, force: true }, noSleep); await service.runCheck(ctx, { memberId: quiet.member.id, force: true }, noSleep);
    const open = () => db.query(`select subject from o_task where agency_id = $1 and source_key = $2 and status not in ('done', 'cancelled')`, [ctx.agency.id, `eligibility_connection:${strict.id}`]); expect(await open()).toMatchObject([{ subject: 'Fix the eligibility connection to CenCal Health ZZTEST' }]); expect(await act('get_payer_eligibility_health', { payer_id: strict.id })).toMatchObject({ failed_in_a_row: 3 }); await service.runCheck(ctx, { memberId: m.member.id, force: true }, noSleep); expect(await open()).toEqual([]);
  });

  it('asks in production only when neither the server, the payer nor its connection says test', async () => {
    const p = await make('payer', { name: 'ZZTEST Direct Plan', type: 'medi_cal_mcp', status: 'active' }); const live = { ELIGIBILITY_USAGE: 'P' }; const usage = (env: Record<string, string>, more: object = {}) => service.eligibilityUsage(ctx, { ...p, ...more }, 'caqh_core', env);
    expect(await usage(live)).toBe('P'); expect(await usage({ ELIGIBILITY_USAGE: 'T' })).toBe('T'); expect(await usage({ NODE_ENV: 'test' })).toBe('T'); expect(await usage({ NODE_ENV: 'production' })).toBe('P'); expect(await usage(live, { eligibility_test_mode: true })).toBe('T');
    const c = await make('exchange_connection', { name: 'ZZTEST 270', payer_id: p.id, route: 'sftp', transactions: ['270'], usage: 'T', host: 'sftp.zztest.example', username: 'zztest', auth: 'password', secret_name: 'EXCHANGE_SFTP_ZZTEST', inbound_folder: '/out', outbound_folder: '/in' }); expect(await usage(live)).toBe('T'); await db.query(`update o_exchange_connection set usage = 'P' where id = $1`, [c.id]); expect(await usage(live)).toBe('T'); await db.query(`update o_exchange_connection set certified = array['270'] where id = $1`, [c.id]); expect(await usage(live)).toBe('P');
  });

  it('asks payers only in the hours the agency chose, and lists members without coverage', async () => {
    const m = await member('05'); const none = await make('member', { first_name: 'Alex', last_name: 'ZztestNocover', date_of_birth: '1980-01-15', status: 'active' }); const program = await make('program', { name: 'ZZTEST ECM', type: 'ecm' }); await make('episode', { member_id: none.id, program_id: program.id, stage: 'enrolled' });
    const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone: ctx.agency.timezone ?? 'America/Los_Angeles', hour: 'numeric', hourCycle: 'h23' }).format(new Date())); const closed = { ...ctx, agency: { ...ctx.agency, settings: { ...ctx.agency.settings, eligibility: { askFrom: (hour + 2) % 24, askTo: ((hour + 3) % 24) || 24 } } } } as Ctx; const read = (id: string) => engine.getRecord(ctx, 'eligibility_batch', id, { system: true });
    const batch = await service.createBatch(closed, { kind: 'unverified', days: 30 }, { start: false }, noSleep); expect((batch.items as any[]).find((i) => i.member_id === none.id)).toMatchObject({ state: 'skipped', message: 'No coverage on file' }); await service.processBatch(closed, batch.id, noSleep); const waiting = await read(batch.id); expect(waiting.status).toBe('running'); expect(waiting.done).toBe((batch.items as any[]).filter((i) => i.state === 'skipped').length);
    await service.processBatch(ctx, batch.id, noSleep); const done = await read(batch.id); expect(done.done).toBe(done.total); expect((done.items as any[]).find((i) => i.member_id === m.member.id).state).toBe('done');
  }, 60_000);

  it('holds new checks while a payer’s system is down, runs them in order when it answers, and never over a record made by hand', async () => {
    const down = await make('payer', { name: 'ZZTEST Down Plan', type: 'medi_cal_mcp', status: 'active', payer_id: 'ZZDOWN', eligibility_payer_id: 'ZZDOWN', edi_receiver_id: 'ZZDOWN', eligibility_alert_after: 2 });
    const quiet = await member('95', { payerId: down.id });
    for (let i = 0; i < 2; i += 1) await service.runCheck(ctx, { memberId: quiet.member.id, force: true }, noSleep);
    const first = await member('05', { payerId: down.id }); const second = await member('00', { payerId: down.id });
    const a = (await service.runCheck(ctx, { memberId: first.member.id }, noSleep)).check; const b = (await service.runCheck(ctx, { memberId: second.member.id }, noSleep)).check;
    expect([a.status, b.status]).toEqual(['queued', 'queued']); expect(a.request_x12 ?? null).toBeNull();
    await service.recordManualCheck(ctx, { memberId: second.member.id, payerId: down.id, result: 'active', source: 'phone', evidenceNote: 'ZZTEST called the plan' });
    expect(await service.runQueuedChecks(noSleep, { agencyIds: [ctx.agency.id] })).toBe(2);
    const read = (id: string) => engine.getRecord(ctx, 'eligibility_check', id, { system: true });
    expect(await read(a.id)).toMatchObject({ status: 'active', method: 'simulator' });
    expect(await read(b.id)).toMatchObject({ status: 'inactive' });
    expect((await coverageNow(second.coverage.id)).last_check_id).not.toBe(b.id);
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
    expect(of(4)).toMatchObject({ state: 'skipped', result: null, message: 'No electronic check for this payer.' });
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
    expect([...new Set(ids)].sort()).toEqual([...new Set(never.map((r) => r.member_id))].sort());
    expect(ids.length).toBeGreaterThan(0);
    await service.cancelBatch(ctx, batch.id);
    await service.processBatch(ctx, batch.id, noSleep);
    expect((await engine.getRecord(ctx, 'eligibility_batch', batch.id, { system: true })).done).toBe(0);
  });

  it('starts the monthly re-check once, at the start of the month only', async () => {
    const mine = async () => db.query<{ id: string; criteria: { month: string }; requested_by: string | null }>(`select id, criteria, requested_by from o_eligibility_batch where agency_id = $1 and kind = 'monthly'`, [ctx.agency.id]);
    // Only this test's agency, and the batch is processed here and awaited, so the result never depends on timing.
    const only = { agencyIds: [ctx.agency.id], start: false };
    await service.runMonthlyRecheck(new Date('2027-01-20T20:00:00Z'), noSleep, only);
    expect(await mine()).toHaveLength(0);
    await service.runMonthlyRecheck(new Date('2027-02-01T20:00:00Z'), noSleep, only);
    await service.runMonthlyRecheck(new Date('2027-02-02T20:00:00Z'), noSleep, only);
    const batches = await mine();
    expect(batches).toHaveLength(1);
    expect(batches[0]).toMatchObject({ criteria: { month: '2027-02' }, requested_by: null });
    await service.processBatch(ctx, batches[0]!.id, noSleep);
    const finished = await engine.getRecord(ctx, 'eligibility_batch', batches[0]!.id, { system: true });
    expect(Number(finished.done)).toBe(Number(finished.total));
    const automatic = await db.query<{ run_by: string | null; run_reason: string }>(`select run_by, run_reason from o_eligibility_check where batch_id = $1 limit 1`, [batches[0]!.id]);
    expect(automatic[0]).toEqual({ run_by: null, run_reason: 'monthly' });
  }, 120_000);

  it('runs a payer rule once on its day, for that payer’s members only, and not before its hour', async () => {
    const rules = [{ id: 'rule-1', payerId: payer.id, programId: null, every: 'weekly', day: 1, hour: 6, on: true }];
    await db.query(`update agency set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{eligibility}', $2::jsonb) where id = $1`, [ctx.agency.id, JSON.stringify({ recheckRules: rules })]);
    const only = { agencyIds: [ctx.agency.id], start: false };
    engine.invalidateAgencySetup(ctx.agency.id);
    // 1 March 2027 is a Monday; 09:00 UTC is before 6 in the morning anywhere in the country, 20:00 UTC is after it.
    expect(await service.runRecheckRules(new Date('2027-03-01T09:00:00Z'), noSleep, only)).toHaveLength(0);
    const [id] = await service.runRecheckRules(new Date('2027-03-01T20:00:00Z'), noSleep, only);
    expect(await service.runRecheckRules(new Date('2027-03-01T21:00:00Z'), noSleep, only)).toHaveLength(0);
    const items = (await engine.getRecord(ctx, 'eligibility_batch', id!, { system: true })).items as Array<{ member_id: string }>;
    const theirs = await db.query<{ member_id: string }>(`select distinct member_id from o_coverage where agency_id = $1 and payer_id = $2`, [ctx.agency.id, payer.id]);
    expect(items.length).toBeGreaterThan(0);
    expect(items.every((i) => theirs.some((t) => t.member_id === i.member_id))).toBe(true);
  }, 120_000);
});
