// The next step shown first on a member's page, at every stage of a case. It must never ask for work that is on file. Everyone is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import type { RecordRow } from '../../src/platform/types.js';

const url = process.env.TEST_DATABASE_URL; const SYS = { system: true, skipHooks: true } as const;
describe.skipIf(!url)('the next step of a case', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let ctx: Ctx; let member: RecordRow; let episode: RecordRow; let n = 0;
  const lead = async () => (await (await import('../../src/modules/casework/overview.js')).caseOverview(ctx, String(member.id)));
  const fresh = async (stage: string, extra: Record<string, unknown> = {}) => {
    n += 1; member = await engine.createRecord(ctx, 'member', { first_name: 'ZZTEST Next', last_name: `Step${n}`, date_of_birth: '1980-01-01', status: 'active' }, { system: true });
    episode = await engine.createRecord(ctx, 'episode', { member_id: member.id, program_id: program.id, care_manager_id: ctx.user.id, stage, ...extra }, SYS);
  };
  const plan = (status: string, extra: Record<string, unknown> = {}) => engine.createRecord(ctx, 'care_plan', { member_id: member.id, episode_id: episode.id, title: 'ZZTEST plan', status, version: 1, ...extra }, SYS);
  /** Until somebody reached the member the step is to reach them; after that, to record what they decided. */
  const reached = async () => { expect((await lead()).lead).toMatchObject({ key: 'reach', title: 'Contact the member', link: `/o/member/${member.id}?contact=1` }); await engine.createRecord(ctx, 'outreach_attempt', { member_id: member.id, episode_id: episode.id, method: 'phone', outcome: 'reached', attempted_at: new Date().toISOString() }, SYS); };
  const assessment = (status: string, review: string | null) => engine.createRecord(ctx, 'form_response', { member_id: member.id, episode_id: episode.id, form_id: form.id, form_name: 'Comprehensive assessment', category: 'assessment', status, review_status: review, administered_on: '2026-12-01' }, SYS);
  const note = (extra: Record<string, unknown>) => engine.createRecord(ctx, 'note', { member_id: member.id, episode_id: episode.id, type: 'care_coordination', status: 'signed', member_present: true, contact_method: 'in_person', ...extra }, SYS);
  let program: RecordRow; let payer: RecordRow; let form: RecordRow;
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const { ctxForUser } = await import('../../src/modules/reports/store.js'); const slug = `zztest-next-${Date.now()}`;
    const agency = await createAgency({ name: 'ZZTEST Next Step', slug }); const user = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles.agency_admin!, name: 'ZZTEST Ada Admin', email: `ada@${slug}.test`, password: 'violet-Harbor-lamp-1!' });
    ctx = (await ctxForUser(agency.id, user))!; program = await engine.createRecord(ctx, 'program', { name: 'ZZTEST ECM', type: 'ecm' }, { system: true });
    payer = await engine.createRecord(ctx, 'payer', { name: 'ZZTEST Plan', type: 'medi_cal_mcp' }, SYS); form = await engine.createRecord(ctx, 'form_definition', { name: 'Comprehensive assessment', key: 'zztest_assessment', category: 'assessment' }, SYS);
  }, 180_000);
  afterAll(async () => { await db?.pool.end().catch(() => undefined); });

  it('asks before enrollment for what is missing, the coverage first', async () => {
    await fresh('referral', { care_manager_id: null }); expect((await lead()).lead).toMatchObject({ key: 'care_manager' });
    await fresh('outreach'); expect((await lead()).lead).toMatchObject({ key: 'coverage', detail: 'Coverage has not been checked. 2 more before enrollment.' });
    await engine.createRecord(ctx, 'eligibility_check', { member_id: member.id, payer_id: payer.id, service_date: new Date().toISOString().slice(0, 10), active: true, run_at: new Date().toISOString() }, SYS); await reached(); expect((await lead()).lead).toMatchObject({ key: 'agreement' });
    await db.query(`update o_episode set engagement_status = 'accepted' where id = $1`, [episode.id]); expect((await lead()).lead).toMatchObject({ key: 'service' });
    await db.query(`update o_episode set benefit_start = current_date where id = $1`, [episode.id]); expect((await lead()).lead).toMatchObject({ key: 'enroll', tone: 'good' });
  });

  it('follows the assessment and the care plan through review, and never asks for a finished one', async () => {
    await fresh('enrolled'); expect((await lead()).lead).toMatchObject({ key: 'assessment_none', title: 'Complete the assessment' });
    const a = await assessment('draft', null); expect((await lead()).lead).toMatchObject({ key: 'assessment_draft', link: `/forms/responses/${a.id}` });
    // Signed: the care plan may start while the assessment waits for its review.
    await db.query(`update o_form_response set status = 'signed', review_status = 'pending' where id = $1`, [a.id]); expect((await lead()).lead).toMatchObject({ key: 'plan_none', link: `/care-plans/start?member=${member.id}&episode=${episode.id}` });
    const p = await plan('draft'); expect((await lead()).lead).toMatchObject({ key: 'plan_draft', link: `/care-plans/${p.id}` });
    for (const [status, key] of [['in_review', 'plan_review'], ['returned', 'plan_returned']] as const) { await db.query(`update o_care_plan set status = $2 where id = $1`, [p.id, status]); expect((await lead()).lead).toMatchObject({ key }); }
    await db.query(`update o_care_plan set status = 'active' where id = $1`, [p.id]); expect((await lead()).lead).toMatchObject({ key: 'assessment_review' });
    await db.query(`update o_form_response set review_status = 'returned' where id = $1`, [a.id]); expect((await lead()).lead).toMatchObject({ key: 'assessment_returned' });
    await db.query(`update o_form_response set review_status = 'approved' where id = $1`, [a.id]); const done = await lead(); // Nothing holds the case up: the next open task leads.
    expect(done.lead).toMatchObject({ key: 'task', title: expect.stringMatching(/^Offer /) }); expect(done.next).toBeNull(); expect(done.episode).toMatchObject({ assessment_done: '2026-12-01', care_plan_state: 'done' });
  });

  it('takes the last contact from signed notes and attempts that reached the member, and speaks up when the next one is late', async () => {
    await fresh('enrolled', { assessment_done: '2026-12-01', care_plan_done: '2026-12-05', next_contact_due: '2026-12-10' }); expect((await lead()).lead).toMatchObject({ key: 'contact', tone: 'bad' });
    await note({ service_date: '2026-12-08', member_present: false }); await note({ service_date: '2026-12-09', encounter_status: 'no_show' }); expect((await lead()).episode!.last_contact_on).toBeNull();
    await note({ service_date: '2026-12-11' }); const d = await lead(); expect(d.episode!.last_contact_on).toBe('2026-12-11'); expect(d.lead).toMatchObject({ key: 'task', title: expect.stringMatching(/^Offer /) });
  });

  it('follows the program of the case: each kind asks only for what its own rules ask', async () => {
    const of = async (type: string, extra: Record<string, unknown> = {}) => { const p = await engine.createRecord(ctx, 'program', { name: `ZZTEST ${type}`, type }, { system: true }); await fresh('outreach', { program_id: p.id, ...extra }); };
    const covered = () => engine.createRecord(ctx, 'eligibility_check', { member_id: member.id, payer_id: payer.id, service_date: new Date().toISOString().slice(0, 10), active: true, run_at: new Date().toISOString() }, SYS);
    // Community Supports: coverage, agreement, then the plan's authorization. Never the sharing form or a first ECM service.
    // A contracted service first needs the contract that names it, for this plan and the member's county.
    const contract = await engine.createRecord(ctx, 'payer_contract', { name: 'ZZTEST contract', payer_id: payer.id, effective_from: '2026-01-01', status: 'active' }, SYS); await engine.createRecord(ctx, 'program_service', { service: 'housing_navigation', payer_id: payer.id, mode: 'direct', contract_id: contract.id, contract_evidence: 'Exhibit A', approval_reference: 'ZZTEST 1', effective_from: '2026-01-01' }, SYS);
    await of('cs', { payer_id: payer.id }); expect((await lead()).lead).toMatchObject({ key: 'contract', detail: expect.stringContaining('No service is chosen') });
    await of('cs', { payer_id: payer.id, service_key: 'housing_navigation', qualification: 'ZZTEST Homeless, confirmed by the shelter' }); expect((await lead()).lead).toMatchObject({ key: 'coverage' }); await covered(); await reached(); expect((await lead()).lead).toMatchObject({ key: 'agreement', title: 'Ask whether the member wants Community Supports, and record the answer' });
    await db.query(`update o_episode set engagement_status = 'accepted' where id = $1`, [episode.id]); expect((await lead()).lead).toMatchObject({ key: 'authorization', title: 'Get the plan’s authorization' });
    await engine.createRecord(ctx, 'authorization', { member_id: member.id, episode_id: episode.id, payer_id: payer.id, status: 'approved', type: 'initial' }, SYS); expect((await lead()).lead).toMatchObject({ key: 'enroll' });
    await db.query(`update o_episode set stage = 'enrolled' where id = $1`, [episode.id]); const on = await lead(); expect(on.lead).toBeNull(); expect(on.next).toBeNull();
    await of('ccm', { exclusion_screened_on: '2026-12-01' }); await covered(); await db.query(`update o_episode set engagement_status = 'accepted' where id = $1`, [episode.id]); expect((await lead()).lead).toMatchObject({ key: 'enroll' });
    // A program the member or a grant pays for never asks about coverage; one an insurer pays does.
    const cash = await engine.createRecord(ctx, 'payer', { name: 'ZZTEST Self-pay', type: 'self_pay' }, SYS); await of('bh', { payer_id: cash.id }); expect((await lead()).lead).toMatchObject({ key: 'enroll' }); await engine.createRecord(ctx, 'program_service', { service: 'bh_plan', payer_id: payer.id, mode: 'direct', contract_id: contract.id, contract_evidence: 'Exhibit B', approval_reference: 'ZZTEST 2', effective_from: '2026-01-01' }, SYS); await of('bh', { payer_id: payer.id, service_key: 'bh_plan' }); expect((await lead()).lead).toMatchObject({ key: 'coverage' });
    await of('grant'); const g = await lead(); expect(g.lead).toMatchObject({ key: 'enroll' }); expect(g.holds).toEqual([]); await of('foster'); expect((await lead()).lead).toMatchObject({ key: 'placement' });
  });

  it('names what is late, else what is due first, and says how much more is late', async () => {
    const soon = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10); const task = (subject: string, due_date: string, priority = 'normal', more: Record<string, unknown> = {}) => engine.createRecord(ctx, 'task', { subject, member_id: member.id, status: 'open', priority, due_date, assignee_id: ctx.user.id, ...more }, SYS); const { leadOf } = await import('../../src/modules/casework/overview.js');
    // The care plan is due in two days, but a call is late: late work never hides behind a later step.
    await fresh('enrolled', { assessment_done: '2026-12-01', care_plan_due: soon(2) }); const later = await task('ZZTEST Order the walker', soon(9)); expect((await lead()).lead).toMatchObject({ key: 'plan_none', due: soon(2), late: 0 }); expect(await leadOf(ctx, String(member.id))).toMatchObject({ key: 'plan_none' });
    await task('ZZTEST Call the clinic', '2020-01-02'); expect((await lead()).lead).toMatchObject({ key: 'late_task', title: 'ZZTEST Call the clinic', detail: 'Due Jan 2, 2020, ZZTEST Ada Admin.', due: '2020-01-02', who: null, late: 0 });
    const urgent = await task('ZZTEST Refill the insulin', '2020-03-01', 'urgent'); expect((await lead()).lead).toMatchObject({ key: 'late_task', title: 'ZZTEST Refill the insulin', link: `/tasks?task=${urgent.id}`, task_id: urgent.id, late: 1 });
    // Nothing is late: a task that is due before the step of the case comes first.
    await fresh('enrolled', { assessment_done: '2026-12-01', care_plan_due: soon(30) }); await task('ZZTEST Send the housing application', soon(5)); expect((await lead()).lead).toMatchObject({ key: 'task', title: 'ZZTEST Send the housing application', due: soon(5) }); expect(later.id).toBeTruthy();
    // A step without a day is work for now.
    await fresh('enrolled', { assessment_done: '2026-12-01' }); await task('ZZTEST Send the housing application', soon(5)); expect((await lead()).lead).toMatchObject({ key: 'plan_none', due: null });
    // A charge on hold waits in billing: also late it does not lead a case that has work of its own, but it is counted.
    await fresh('enrolled', { assessment_done: '2026-12-01', care_plan_due: soon(1) }); await task('ZZTEST 1 charge on hold', '2020-01-02', 'normal', { source: 'Billing', source_key: 'blocker:zztest' }); expect((await lead()).lead).toMatchObject({ key: 'plan_none', late: 1 });
    await fresh('closing'); expect((await lead()).lead).toMatchObject({ key: 'closing' }); await task('ZZTEST Call the clinic', '2020-01-02'); expect((await lead()).lead).toMatchObject({ key: 'late_task' });
  });
  it('shows the day and the person of the task that is the same work, in every place', async () => {
    const soon = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10); const { compareDays } = await import('../../src/scripts/compare-days.js'); const { addUserToAgency } = await import('../../src/lib/agencies.js');
    const [role] = await db.query<{ id: string }>(`select id from role where agency_id = $1 and key = 'care_manager'`, [ctx.agency.id]); const ben = await addUserToAgency({ agencyId: ctx.agency.id, roleId: role!.id, name: 'ZZTEST Ben Care', email: `ben@zztest-days-${Date.now()}.test`, password: 'violet-Harbor-lamp-1!' });
    await fresh('enrolled', { assessment_due: soon(30) }); const { usDays } = await import('../../src/lib/words.js');
    const task = await engine.createRecord(ctx, 'task', { subject: 'ZZTEST Complete the assessment', member_id: member.id, episode_id: episode.id, status: 'open', due_date: soon(10), assignee_id: ben, source: 'Assessment', source_key: `assessment:${episode.id}:due` }, SYS);
    const first = (await lead()).lead; expect(first).toMatchObject({ key: 'assessment_none', due: soon(10), who: 'ZZTEST Ben Care', task_id: task.id }); expect(first!.detail).toContain(`Due ${usDays(soon(10))}. The assessment is due by ${usDays(soon(30))}`);
    // Somebody moves the day of the task by hand: that day counts everywhere.
    await engine.updateRecord(ctx, 'task', String(task.id), { due_date: soon(4) }); expect((await lead()).lead).toMatchObject({ due: soon(4) });
    // A day after the plan's last day is refused with the sentence of the limit, so that no place hides a missed deadline. A case whose day moves closer takes its task along, and the history says why.
    const dueOf = async () => (await db.query<{ due: string }>(`select to_char(due_date, 'YYYY-MM-DD') as due from o_task where id = $1`, [task.id]))[0]!.due; const { runAction } = await import('../../src/platform/actions.js'); const { limitsOnFile } = await import('../../src/modules/tasks/limit-keeping.js');
    const words = `ZZTEST Plan’s limit is ${usDays(soon(30))}`; await engine.updateRecord(ctx, 'episode', String(episode.id), { payer_id: payer.id }, SYS); await db.query(`update o_payer set short_name = 'ZZTEST Plan' where id = $1`, [payer.id]);
    await expect(engine.updateRecord(ctx, 'task', String(task.id), { due_date: soon(45) })).rejects.toMatchObject({ statusCode: 400, message: `${words}.`, fields: [{ path: 'due_date' }] }); expect(await dueOf()).toBe(soon(4)); await engine.updateRecord(ctx, 'task', String(task.id), { due_date: soon(30) }); expect(await dueOf()).toBe(soon(30)); expect(await runAction(ctx, 'show_task_limit', { task_id: task.id })).toMatchObject({ date: soon(30), words });
    await engine.updateRecord(ctx, 'episode', String(episode.id), { assessment_due: soon(20) }, SYS); await expect.poll(dueOf).toBe(soon(20)); expect(await db.query(`select 1 from audit_log where record_id = $1 and reason = $2`, [task.id, `The last day of the case is now ${usDays(soon(20))}`])).toHaveLength(1);
    await engine.updateRecord(ctx, 'task', String(task.id), { priority: 'high' });
    const free = await engine.createRecord(ctx, 'task', { subject: 'ZZTEST Call the landlord', member_id: member.id, episode_id: episode.id, status: 'open', due_date: soon(60) }); expect(free.due_date).toBe(soon(60)); expect(await runAction(ctx, 'show_task_limit', { task_id: free.id })).toMatchObject({ date: null, words: null });
    await db.query(`update o_task set due_date = $2 where id = $1`, [task.id, soon(50)]); await limitsOnFile(); expect(await dueOf()).toBe(soon(20));
    await db.query(`update o_task set due_date = $2 where id = $1`, [task.id, '2020-01-02']); expect((await lead()).lead).toMatchObject({ key: 'assessment_none', due: '2020-01-02', tone: 'bad' });
    const all = await compareDays(ctx); expect(all.differences).toEqual([]); expect(all.seen).toBeGreaterThan(5);
  });
  it('finishes a closing, and says nothing about a closed case', async () => {
    await fresh('closing'); expect((await lead()).lead).toMatchObject({ key: 'closing', link: `/closing/${episode.id}` });
    await fresh('closed'); expect((await lead()).lead).toBeNull();
  });
});
