// What hangs on a care plan: actions, tasks and to-dos finished together, ratings with history, review reminders, the member's summary, flexible funds.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
const url = process.env.TEST_DATABASE_URL;
let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let plans: typeof import('../../src/modules/clinical/careplans.js'); let work: typeof import('../../src/modules/clinical/plan-work.js'); let portal: typeof import('../../src/modules/portal/service.js');
type Ctx = import('../../src/lib/context.js').Ctx;
let ana: Ctx; let sup: Ctx; let agencyId: string; let member: { id: string }; let episode: { id: string }; let planId: string; let goalId: string; let staffAction: string; let memberAction: string;
const q = async <T = any>(sql: string, p: unknown[] = []) => (await db.query(sql, p)) as T[];
const run = async (ctx: Ctx, name: string, input: Record<string, unknown>): Promise<any> => (await import('../../src/platform/actions.js')).runAction(ctx, name, input);

describe.skipIf(!url)('the work of a care plan', () => {
  beforeAll(async () => {
    db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); await import('../../src/app.js'); plans = await import('../../src/modules/clinical/careplans.js'); work = await import('../../src/modules/clinical/plan-work.js'); portal = await import('../../src/modules/portal/service.js');
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const { ctxForUser } = await import('../../src/modules/reports/store.js'); const slug = `zztest-plan-work-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Plan work', slug }); agencyId = agency.id;
    await q(`update agency set phone = '(805) 555-0100', settings = jsonb_set(coalesce(settings, '{}'), '{clinical}', '{"carePlanRequiresAssessment": false}') where id = $1`, [agencyId]);
    const person = async (name: string, role: string) => (await ctxForUser(agencyId, await addUserToAgency({ agencyId, roleId: agency.roles[role]!, name, email: `${name.replace(/\W/g, '')}@${slug}.test`, password: 'violet-Harbor-lamp-1!' })))!;
    ana = await person('ZZTEST Ana', 'care_manager'); sup = await person('ZZTEST Sue', 'supervisor');
    const program = await engine.createRecord(ana, 'program', { name: 'ZZTEST ECM', code: 'ZW', type: 'ecm', active: true }, { system: true }); member = await engine.createRecord(ana, 'member', { first_name: 'ZZTEST', last_name: 'Work', date_of_birth: '1980-02-03', care_manager_id: ana.user.id }, { system: true });
    episode = await engine.createRecord(ana, 'episode', { member_id: member.id, program_id: program.id, stage: 'enrolled', care_manager_id: ana.user.id, supervisor_id: sup.user.id, opened_on: '2026-10-01' }, { system: true, skipHooks: true });
    planId = String((await plans.createCarePlan(ana, { episodeId: episode.id })).plan.id); const goal = await engine.createRecord(ana, 'care_plan_goal', { care_plan_id: planId, member_id: member.id, domain: 'housing', goal: 'Sign a lease', member_words: 'My own place.', objectives: [{ text: 'See two rooms', target: '2 rooms', status: 'not_started' }] }); goalId = goal.id;
    const add = async (v: Record<string, unknown>) => (await engine.createRecord(ana, 'care_plan_intervention', { care_plan_id: planId, goal_id: goalId, member_id: member.id, ...v })).id;
    staffAction = await add({ description: 'Call the housing office', responsible_type: 'staff', responsible_user_id: ana.user.id, due_date: '2027-01-10' }); memberAction = await add({ description: 'Collect pay stubs', responsible_type: 'member', frequency: 'Once', due_date: '2027-01-05' });
    const none = Object.fromEntries((await import('../../src/modules/clinical/rules.js')).carePlanDomains.map(([k]) => [k, 'no_need'])); await engine.updateRecord(ana, 'care_plan', planId, { domains: none, member_participated: true });
  }, 180_000);
  afterAll(async () => { await db?.pool.end().catch(() => undefined); });

  it('asks for a core service on every goal of an ECM plan', async () => {
    await expect(plans.submitCarePlan(ana, planId)).rejects.toThrow(/choose at least one ECM core service/); await engine.updateRecord(ana, 'care_plan_goal', goalId, { core_services: ['coordination'], member_words: 'I want my own place.' });
    expect((await plans.getCarePlan(ana, planId)).problems).toEqual([]);
  });
  it('takes no goal that says there is no need, and repairs drafts that have one', async () => {
    await expect(engine.createRecord(ana, 'care_plan_goal', { care_plan_id: planId, member_id: member.id, domain: 'dementia', goal: 'No need identified.' })).rejects.toThrow(/An area without a need has no goal/); await expect(engine.updateRecord(ana, 'care_plan', planId, { domains: { dementia: 'She forgets names' } })).rejects.toThrow(/You can only mark an area as having no need/);
    expect((await engine.updateRecord(ana, 'care_plan', planId, { domains: { ...(await plans.getCarePlan(ana, planId)).plan.domains as object, dementia: 'No need identified' } })).domains).toMatchObject({ dementia: 'no_need' });
    const [g] = await q(`insert into o_care_plan_goal (id, agency_id, care_plan_id, member_id, domain, goal, status, custom, created_at, updated_at) select gen_random_uuid(), agency_id, id, member_id, 'dementia', 'No need identified.', 'not_started', '{}', now(), now() from o_care_plan where id = $1 returning id`, [planId]); await q(`update o_care_plan set domains = domains || '{"dementia": "No need identified"}' where id = $1`, [planId]);
    expect(await plans.markAreasWithoutNeed()).toBeGreaterThan(0); const v = await plans.getCarePlan(ana, planId); expect(v.goals.map((x) => x.id)).not.toContain(g.id); expect(v.domainCoverage.find((d) => d.key === 'dementia')!.state).toBe('no_need'); expect(v.problems).toEqual([]);
  });
  it('sends the plan to the person the agency named for the program, else to the supervisor', async () => {
    (ana.agency.settings as any).clinical.reviewers = [{ type: 'care_plan', program_id: null, user_id: ana.user.id }]; // the author never reviews their own work
    await plans.submitCarePlan(ana, planId); expect((await q(`select reviewer_id from o_care_plan where id = $1`, [planId]))[0].reviewer_id).toBe(sup.user.id); (ana.agency.settings as any).clinical.reviewers = [];
  });
  it('makes a task of a staff action and a to-do of a member action at approval, once', async () => {
    await plans.approveCarePlan(sup, planId); const v = await plans.getCarePlan(ana, planId); expect(v.goals[0]!.tasks).toMatchObject([{ subject: 'Call the housing office', status: 'open' }]);
    expect(await q(`select title, question, status, due_on::text as due_on from portal_todo where agency_id = $1`, [agencyId])).toEqual([{ title: 'From your care plan', question: 'Collect pay stubs (once)', status: 'open', due_on: '2027-01-05' }]);
  });
  it('finishes the action with its task, opens it again with it, and keeps it when the task is only canceled', async () => {
    const task = async () => (await q(`select task_id from o_care_plan_intervention where id = $1`, [staffAction]))[0].task_id as string | null; const state = async () => (await q(`select status, completed_on is not null as dated from o_care_plan_intervention where id = $1`, [staffAction]))[0]; const id = (await task())!;
    await engine.updateRecord(ana, 'task', id, { status: 'done' }); await expect.poll(state).toEqual({ status: 'done', dated: true }); await engine.updateRecord(ana, 'task', id, { status: 'open' }); await expect.poll(state).toEqual({ status: 'in_progress', dated: false });
    await engine.updateRecord(ana, 'task', id, { status: 'cancelled', cancel_reason: 'Made twice' }); await expect.poll(task).toBe(null); expect((await state()).status).toBe('in_progress');
    await plans.taskForAction(ana, staffAction); const again = (await task())!; await engine.updateRecord(ana, 'care_plan_intervention', staffAction, { status: 'done' }); await expect.poll(async () => (await q(`select status from o_task where id = $1`, [again]))[0].status).toBe('done');
  });
  it('finishes a member action when staff have checked the answer', async () => {
    const [todo] = await q(`select id from portal_todo where agency_id = $1`, [agencyId]); await portal.staffAnswerTodo(ana, todo.id, { choice: 'correct', method: 'phone', present: 'ZZTEST member' }); expect((await q(`select status from o_care_plan_intervention where id = $1`, [memberAction]))[0].status).toBe('planned');
    await portal.staffTodoAction(ana, todo.id, 'verify'); expect((await q(`select status from o_care_plan_intervention where id = $1`, [memberAction]))[0].status).toBe('done');
  });
  it('keeps every rating of an objective', async () => {
    await run(ana, 'rate_objective', { goal_id: goalId, objective: 0, status: 'in_progress', value: '1 room' }); await run(ana, 'rate_objective', { goal_id: goalId, objective: 0, status: 'met', value: '2 rooms' });
    const [o] = (await q(`select objectives from o_care_plan_goal where id = $1`, [goalId]))[0].objectives; expect(o).toMatchObject({ status: 'met', target: '2 rooms', ratings: [{ status: 'in_progress', value: '1 room', by_name: 'ZZTEST Ana' }, { status: 'met', value: '2 rooms' }] }); await expect(run(ana, 'rate_objective', { goal_id: goalId, objective: 4, status: 'met' })).rejects.toThrow();
  });
  it('reminds once per review and makes it urgent at the last reminder day', async () => {
    const { addDays } = await import('../../src/modules/clinical/rules.js'); const { todayOf } = await import('../../src/modules/clinical/common.js'); const at = async (days: number) => { await q(`update o_care_plan set review_due = $2 where id = $1`, [planId, addDays(todayOf(ana), days)]); await work.remindPlanReviews(ana); return q(`select priority from o_task where agency_id = $1 and source_key = $2 and status = 'open' order by due_date`, [agencyId, `care_plan_review:${planId}`]); };
    expect(await at(60)).toEqual([]); expect(await at(20)).toEqual([{ priority: 'normal' }]); await work.remindPlanReviews(ana); expect(await at(20)).toHaveLength(1);
    await q(`update o_task set due_date = $2 where source_key = $1`, [`care_plan_review:${planId}`, addDays(todayOf(ana), 5)]); expect(await at(5)).toEqual([{ priority: 'high' }]); await plans.markReviewed(ana, planId); expect(await q(`select 1 from o_task where agency_id = $1 and source_key = $2 and status = 'open'`, [agencyId, `care_plan_review:${planId}`])).toEqual([]);
  });
  it('asks for the updated plan before the authorization ends, once, and not again when the renewal is approved', async () => {
    const { addDays } = await import('../../src/modules/clinical/rules.js'); const { todayOf } = await import('../../src/modules/clinical/common.js'); const { addBusinessDays } = await import('../../src/modules/workflow/calendar.js'); const { agencySetup } = await import('../../src/modules/workflow/store.js'); const today = todayOf(ana);
    const payer = await engine.createRecord(ana, 'payer', { name: 'CenCal Health', type: 'medi_cal_mcp' }, { system: true, skipHooks: true, incomplete: true }); const authorize = (v: Record<string, unknown>) => engine.createRecord(ana, 'authorization', { payer_id: payer.id, member_id: member.id, episode_id: episode.id, status: 'approved', ...v }, { system: true, skipHooks: true });
    await q(`update o_episode set payer_id = $2 where id = $1`, [episode.id, payer.id]); const tasks = () => q(`select subject, due_date::text as due, status from o_task where agency_id = $1 and (source_key like 'care_plan_update:%' or source_key like 'care_plan_reauth:%') order by created_at`, [agencyId]); const { calendar } = await agencySetup(agencyId);
    const first = await authorize({ type: 'initial', start_date: addDays(today, -100), end_date: addDays(today, 90) }); await q(`update o_care_plan set approved_at = approved_at - interval '90 days' where id = $1`, [planId]);
    await work.remindPlanUpdates(ana); expect(await tasks()).toEqual([]); // The agency doesn't have the release yet, and the day is still far.
    await q(`insert into pc_flag (key, name, type, owner_name, created_at, created_by_name) values ('own_assessment', 'Our own assessment', 'release', 'ZZTEST', now(), 'ZZTEST') on conflict (key) do nothing`); await q(`insert into pc_flag_rule (flag, scope, value, is_on) values ('own_assessment', 'agency', $1, true) on conflict (flag, scope, value) do update set is_on = true`, [agencyId]); (await import('../../src/modules/platform-console/switches.js')).forgetSwitches();
    await work.remindPlanUpdates(ana); expect(await tasks()).toEqual([]);
    const ends = addDays(today, 40); await q(`update o_authorization set end_date = $2 where id = $1`, [first.id, ends]); await work.remindPlanUpdates(ana); await work.remindPlanUpdates(ana); const due = (end: string) => addBusinessDays(end, -15, calendar);
    expect(await tasks()).toEqual([{ subject: 'Update the care plan before the authorization ends', due: due(ends), status: 'open' }]);
    const moved = addDays(today, 45); await q(`update o_authorization set end_date = $2 where id = $1`, [first.id, moved]); await work.remindPlanUpdates(ana); expect(await tasks()).toMatchObject([{ due: due(moved), status: 'open' }]);
    // The renewal comes: the same work stays one task.
    await authorize({ type: 'reauthorization', start_date: addDays(moved, 1), end_date: addDays(moved, 180) }); await new Promise((r) => setTimeout(r, 400)); expect(await tasks()).toHaveLength(1);
    await q(`update o_task set status = 'cancelled' where agency_id = $1 and source_key like 'care_plan_update:%'`, [agencyId]);
  });
  it('asks for a new version when a reauthorization is approved', async () => {
    const payer = await engine.createRecord(ana, 'payer', { name: 'ZZTEST Plan' }, { system: true, skipHooks: true, incomplete: true }); await engine.createRecord(ana, 'authorization', { payer_id: payer.id, member_id: member.id, episode_id: episode.id, type: 'reauthorization', status: 'approved', start_date: '2027-01-01', end_date: '2027-06-30' }, { system: true, skipHooks: true });
    await expect.poll(async () => (await q(`select subject from o_task where agency_id = $1 and source_key like 'care_plan_reauth:%'`, [agencyId])).map((t) => t.subject)).toEqual(['Update the care plan for the new authorization period']);
  });
  it('writes a summary without goals that are left out, and sends it for the member to read', async () => {
    const es = await run(ana, 'propose_plan_summary', { care_plan_id: planId, language: 'es' }); expect(es.title).toBe('Su plan de atención'); expect(es.text).toContain('- Sign a lease'); expect(es.text).toContain('(805) 555-0100');
    await q(`update o_care_plan_goal set withheld = true where id = $1`, [goalId]); const none = await run(ana, 'propose_plan_summary', { care_plan_id: planId }); expect(none.left_out).toBe(1); expect(none.text).not.toContain('lease'); await expect(run(ana, 'send_plan_summary', { care_plan_id: planId, language: 'en', text: 'Your plan in short words.' })).rejects.toThrow(/left out/);
    await q(`update o_care_plan_goal set withheld = false where id = $1`, [goalId]); await run(ana, 'send_plan_summary', { care_plan_id: planId, language: 'es', text: 'Lo que queremos lograr: firmar un contrato.' });
    expect((await q(`select kind, spanish ->> 'title' as es from portal_todo where source_key = $1`, [`care_plan_summary:${planId}`]))[0]).toEqual({ kind: 'review', es: 'Su plan de atención' }); expect((await q(`select summary_shared_how from o_care_plan where id = $1`, [planId]))[0].summary_shared_how).toMatch(/Spanish/);
  });
  it('pays flexible funds only after another person approved them', async () => {
    const f = await run(ana, 'request_flex_funds', { care_plan_id: planId, goal_id: goalId, category: 'housing', amount: 350, vendor: 'ZZTEST Rentals', purpose: 'Deposit' }); await expect(run(ana, 'pay_flex_funds', { id: f.id, paid_on: '2026-12-01' })).rejects.toThrow(/Only an approved entry/);
    expect(ana.can('notes.approve_funds')).toBe(false); await expect(run(ana, 'decide_flex_funds', { id: f.id, decision: 'approved' })).rejects.toThrow(/role does not allow/); const own = await run(sup, 'request_flex_funds', { care_plan_id: planId, category: 'food', amount: 40, vendor: 'ZZTEST Market' }); await expect(run(sup, 'decide_flex_funds', { id: own.id, decision: 'approved' })).rejects.toThrow(/Someone else must decide your own request/); await expect(engine.updateRecord(ana, 'flex_fund', f.id, { status: 'paid' })).resolves.toMatchObject({ status: 'requested' });
    await expect(run(sup, 'decide_flex_funds', { id: f.id, decision: 'declined' })).rejects.toThrow(/Reason for declining is required/); await run(sup, 'decide_flex_funds', { id: f.id, decision: 'approved' }); await expect(engine.updateRecord(ana, 'flex_fund', f.id, { amount: 900 })).rejects.toThrow(/has been decided/); await run(ana, 'pay_flex_funds', { id: f.id, paid_on: '2026-12-01' });
    expect((await plans.getCarePlan(ana, planId)).funds).toMatchObject([{ amount: 40, status: 'requested' }, { amount: 350, status: 'paid', approver_name: 'ZZTEST Sue' }]); await expect(engine.deleteRecord(ana, 'flex_fund', f.id)).rejects.toThrow();
  });
  it('follows a need to its notes and carries the new sections into the next version', async () => {
    const t = await run(ana, 'care_plan_thread', { care_plan_id: planId }); expect(t.rows).toMatchObject([{ goal: 'Sign a lease', notes: [] }]);
    await q(`update o_care_plan set preferences = 'Mornings', graduation = 'Keeps the lease for 3 months' where id = $1`, [planId]); const v = await plans.newVersion(ana, planId, 'Reauthorization'); expect(v.plan).toMatchObject({ preferences: 'Mornings', graduation: 'Keeps the lease for 3 months' });
  });
});
