// A case follows its own program's rules: ECM's agreement, ASCMI choice, first service, outreach minimum, state areas and closing codes are asked of ECM cases only.
// Every person is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('rules by program', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let ctx: import('../../src/lib/context.js').Ctx; let gates: typeof import('../../src/modules/casework/gates.js'); let closing: typeof import('../../src/modules/casework/closing.js');
  const day = '2026-12-10'; const payers: Record<string, string> = {}; let n = 0;
  const make = async (object: string, data: Record<string, unknown>, hooks = false) => engine.createRecord(ctx, object, data, { system: true, skipHooks: !hooks, incomplete: true });
  const caseIn = async (type: string, payer: string | null, more: Record<string, unknown> = {}) => { n += 1; const member = await make('member', { first_name: 'ZZTEST', last_name: `Program${n}`, date_of_birth: '1980-01-01' }); const program = await make('program', { name: `ZZTEST ${type}`, type }); return make('episode', { member_id: member.id, program_id: program.id, payer_id: payer, stage: 'outreach', care_manager_id: ctx.user.id, ...more }); };
  const gaps = (e: any) => gates.enrollmentGaps(db.query as any, ctx.agency.id, e, day);

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); await (await (await import('../../src/app.js')).buildApp()).close(); // loads every module, so that an empty database gets every table
    db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    gates = await import('../../src/modules/casework/gates.js'); closing = await import('../../src/modules/casework/closing.js'); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-prog-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Programs', slug, timezone: 'America/Los_Angeles' });
    const id = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles.agency_admin!, name: 'Avery Admin', email: `avery@${slug}.test`, password: 'violet-Harbor-lamp-1!' }); ctx = (await (await import('../../src/modules/reports/store.js')).ctxForUser(agency.id, id))!;
    for (const type of ['medi_cal_mcp', 'self_pay', 'commercial']) payers[type] = String((await make('payer', { name: `ZZTEST ${type}`, type })).id);
  }, 120_000);
  afterAll(async () => { await db?.pool.end(); });

  it('asks an ECM case for the agreement, the ASCMI choice, coverage and the first service', async () => {
    const all = (await gaps(await caseIn('ecm', payers.medi_cal_mcp!))).join(' | '); for (const x of ['agreement to take part in ECM', 'coverage has not been checked', 'no ECM service is signed']) expect(all).toContain(x); expect(all).not.toMatch(/authorization|engagement status/);
  });
  it('asks private counseling for none of them, and enrolls from the day a person chooses', async () => {
    const e = await caseIn('other', payers.self_pay!); expect(await gaps(e)).toEqual([]); expect(await gaps(await caseIn('other', null))).toEqual([]);
    const saved = await engine.updateRecord(ctx, 'episode', String(e.id), { stage: 'enrolled' }, { system: true }); expect(saved.stage).toBe('enrolled'); expect(saved.enrolled_on).toBeTruthy(); expect(saved.benefit_start ?? null).toBeNull();
    // An insurer that pays for the case is still checked.
    expect(await gaps(await caseIn('other', payers.commercial!))).toEqual(['coverage has not been checked']);
  });
  it('asks Community Supports for the plan’s approval, not for ECM’s steps', async () => {
    const e = await caseIn('cs', payers.medi_cal_mcp!, { engagement_status: 'accepted' }); const all = (await gaps(e)).join(' | '); expect(all).toContain('no approved Community Supports authorization'); expect(all).not.toMatch(/ASCMI|ECM/);
    await make('authorization', { member_id: e.member_id, episode_id: e.id, program_id: e.program_id, payer_id: payers.medi_cal_mcp, type: 'initial', status: 'approved', start_date: '2026-12-01', end_date: '2027-05-31' }); expect((await gaps(e)).join(' | ')).not.toContain('authorization');
    // An approval that ended before the day does not count.
    await db.query(`update o_authorization set end_date = '2026-12-05' where episode_id = $1`, [e.id]); expect((await gaps(e)).join(' | ')).toContain('no approved');
  });
  it('a signed note in another program sets no benefit start and asks for nothing of ECM', async () => {
    const e = await caseIn('chw', payers.medi_cal_mcp!, { engagement_status: 'accepted' }); const { onOutreach } = await import('../../src/modules/casework/engine.js');
    await onOutreach(ctx, await make('outreach_attempt', { member_id: e.member_id, episode_id: e.id, attempted_at: '2026-12-09T18:00:00Z', method: 'phone', outcome: 'no_answer' }) as any); const after = await engine.getRecord(ctx, 'episode', String(e.id), { system: true }); expect(after).toMatchObject({ outreach_attempts: 1 }); expect(after.outreach_attempts_required ?? null).toBeNull();
    expect(await db.query(`select 1 from o_task where episode_id = $1 and subject like 'Enrollment is waiting%'`, [e.id])).toHaveLength(0);
  });
  it('closes with the program’s own reasons, and a death gets the code of the program', async () => {
    const { codeFor } = await import('../../src/modules/casework/closing-reasons.js'); expect([codeFor('ecm', 'deceased'), codeFor('cs', 'deceased'), codeFor('other', 'deceased')]).toEqual(['14', 'cs3', 'deceased']);
    // The state's own words for each list are what the return files are checked against.
    const { codesOf } = await import('../../src/modules/exchange/schema.js'); const { CS_REASONS, ECM_REASONS } = await import('../../src/modules/casework/closing-reasons.js'); expect(CS_REASONS.map((r) => r.code.slice(2))).toEqual(codesOf('cs_discontinue').map((x) => x.code)); expect(ECM_REASONS.map((r) => r.code)).toEqual(codesOf('ecm_discontinue').map((x) => x.code));
    const e = await caseIn('other', null, { stage: 'enrolled', enrolled_on: '2026-10-01' }); const row = await closing.startReview(ctx, String(e.id)); await closing.decide(ctx, row.id, { decision: 'discontinue', reason: 'ZZTEST: the sessions are finished.' }); const view = await closing.closingView(ctx, String(e.id));
    expect(view.reasons.dhcs.map((r) => r.code)).toContain('completed'); expect(view.reasons.dhcsSource).toBeNull(); expect(view.form.required).toBe(false); await expect(closing.saveReasons(ctx, row.id, { dhcsReason: '1' })).rejects.toThrow(/from the list/); await closing.saveReasons(ctx, row.id, { dhcsReason: 'completed' });
    expect((await engine.getRecord(ctx, 'episode', String(e.id), { system: true })).closure_reason).toBe('completed');
  });
  it('asks for the state’s nine areas in an ECM care plan only', async () => {
    const plans = await import('../../src/modules/clinical/careplans.js'); const planOf = async (type: string) => { const e = await caseIn(type, null, { stage: 'enrolled' }); const p = await make('care_plan', { member_id: e.member_id, episode_id: e.id, status: 'draft' }); return plans.getCarePlan(ctx, String(p.id)); };
    expect((await planOf('ecm')).problems.join(' ')).toContain('For each area'); const other = await planOf('other'); expect(other.problems.join(' ')).not.toContain('For each area'); expect(other.domainCoverage).toEqual([]);
  });
  it('corrects cases that already carry ECM’s requirements, and leaves ECM cases alone', async () => {
    const wrong = await caseIn('other', null, { outreach_attempts_required: 3, outreach_minimum_met: false }); const right = await caseIn('ecm', payers.medi_cal_mcp!, { outreach_attempts_required: 3 }); const ask = (e: any) => make('task', { subject: 'Enrollment on hold: record the missing items', status: 'open', member_id: e.member_id, episode_id: e.id }); const a = await ask(wrong); const b = await ask(right);
    await (await import('../../src/modules/casework/program-repair.js')).repairProgramRequirements(); const read = (o: string, id: unknown) => engine.getRecord(ctx, o, String(id), { system: true });
    expect(await read('task', a.id)).toMatchObject({ status: 'cancelled' }); expect((await read('task', a.id)).cancel_reason).toContain('another program'); expect((await read('episode', wrong.id)).outreach_attempts_required ?? null).toBeNull(); expect((await read('task', b.id)).status).toBe('open'); expect((await read('episode', right.id)).outreach_attempts_required).toBe(3);
  });

  it('holds the agency’s case statuses to the moves set for the program, and counts each as its state value (MEMB-145)', async () => {
    const { runAction } = await import('../../src/platform/actions.js');
    const e = await caseIn('ecm', payers.medi_cal_mcp!); const set = (status: string, next: string[], engagement: string | null = null) => runAction(ctx, 'set_case_status', { program_id: e.program_id, status, engagement, next });
    await set('waiting_records', ['waiting_plan']); await set('waiting_plan', [], 'outreach_initiated');
    await engine.updateRecord(ctx, 'episode', String(e.id), { sub_status: 'waiting_records' });
    await expect(engine.updateRecord(ctx, 'episode', String(e.id), { sub_status: 'paused' })).rejects.toThrow(/doesn’t allow that status change/);
    expect(await engine.updateRecord(ctx, 'episode', String(e.id), { sub_status: 'waiting_plan' })).toMatchObject({ sub_status: 'waiting_plan', engagement_status: 'outreach_initiated' });
  });
});
