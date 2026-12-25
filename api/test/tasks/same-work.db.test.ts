// One piece of work is one task: the workflow of a case and a rule of the product may both ask for it. Every person is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('one piece of work, one task', () => {
  let db: typeof import('../../src/db/client.js'); let same: typeof import('../../src/modules/tasks/same-work.js'); let common: typeof import('../../src/modules/clinical/common.js'); let clock: typeof import('../../src/lib/clock.js');
  let engine: typeof import('../../src/platform/engine.js'); let ctx: Ctx; let plan: string; let ecm: string; let n = 0; let definition: any; let runtime: typeof import('../../src/modules/workflow/runtime.js');
  const make = async (object: string, v: Record<string, unknown>) => common.sysCreate(ctx, object, v);
  const person = async () => { n += 1; const m = await make('member', { first_name: 'Zztest', last_name: `Same${n}`, date_of_birth: '1980-01-02', status: 'active' }); const e = await make('episode', { member_id: m.id, payer_id: plan, program_id: ecm, stage: 'enrolled', care_manager_id: ctx.user.id }); return { member: String(m.id), episode: String(e.id) }; };
  const open = (episode: string) => db.query<{ id: string; subject: string; due: string | null; source_key: string }>(`select id, subject, to_char(due_date, 'YYYY-MM-DD') as due, source_key from o_task where agency_id = $1 and episode_id = $2 and deleted_at is null and status not in ('done', 'cancelled') and (source_key like 'authorization:%' or source_key like 'wf:%:e_req') order by created_at, id`, [ctx.agency.id, episode]);
  const ask = (p: { member: string; episode: string }, due: string) => common.createTask(ctx, { subject: 'Send the ECM request to CenCal', member_id: p.member, episode_id: p.episode, due_date: due, source: 'Authorization', source_key: `authorization:episode:${p.episode}:request` });
  const start = async (episode: string) => { const r = await runtime.startInstance(definition, episode, runtime.actorOf(ctx), { atStep: 'e_req' }); expect(r.started).toBe(true); await runtime.idle(); };
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); await import('../../src/modules/casework/auth-actions.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); clock = await import('../../src/lib/clock.js'); common = await import('../../src/modules/clinical/common.js'); same = await import('../../src/modules/tasks/same-work.js');
    runtime = await import('../../src/modules/workflow/runtime.js'); await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables(); clock.setClockOffset(new Date('2026-12-20T18:00:00Z').getTime() - Date.now());
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-samework-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST One Task Agency', slug }); const [a] = await db.query<Ctx['agency']>('select * from agency where id = $1', [agency.id]);
    const email = `avery@${slug}.test`; const id = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles.agency_admin!, name: 'Avery Quill', email, password: 'violet-Harbor-lamp-1!' }); const [m] = await db.query<{ id: string }>(`select id from membership where agency_id = $1 and user_id = $2`, [agency.id, id]);
    await (await import('../../src/modules/workflow/index.js')).initWorkflowModule();
    ctx = { user: { id, name: 'Avery Quill', email }, agency: a!, membership: { id: m!.id, role_id: agency.roles.agency_admin!, team_id: null, title: null, credentials: null, preferences: {} }, role: { id: agency.roles.agency_admin!, key: 'agency_admin', name: 'Administrator', record_access: 'all' }, permissions: new Set(['*']), can: () => true } as unknown as Ctx;
    plan = String((await make('payer', { name: 'CenCal Health', short_name: 'CenCal', type: 'medi_cal_mcp', status: 'active' })).id); ecm = String((await make('program', { name: 'ZZTEST ECM', type: 'ecm', status: 'active' })).id);
    // The workflow belongs to another program, so that each test starts it when it wants to.
    const other = String((await make('program', { name: 'ZZTEST Other program', type: 'other', status: 'active' })).id);
    definition = (await (await import('../../src/modules/workflow/definitions.js')).createDefinition(agency.id, runtime.actorOf(ctx), { name: 'ZZTEST ECM steps', subjectObject: 'episode', programId: other, templateKey: 'cencal_ecm', publish: true })).definition;
  }, 120_000);
  afterAll(async () => { clock?.setClockOffset(0); await db?.pool.end().catch(() => undefined); });
  const wf = expect.stringMatching(/^wf:.*:e_req$/);

  it('the workflow takes over the task a rule made, with the earlier date', async () => {
    const p = await person(); await ask(p, '2026-12-22'); await start(p.episode); const [one, ...more] = await open(p.episode); expect(more).toEqual([]); expect(one).toMatchObject({ source_key: wf, due: '2026-12-22', subject: 'Request the authorization from CenCal' });
  });

  it('a rule that comes second joins the task of the workflow, and the decision ends it', async () => {
    const p = await person(); await start(p.episode); const [step] = await open(p.episode); const joined = await ask(p, '2026-12-21'); expect(joined.id).toBe(step!.id); expect(await open(p.episode)).toMatchObject([{ id: step!.id, due: '2026-12-21' }]);
    // Asked for later, the date stays.
    await ask(p, '2027-02-01'); expect((await open(p.episode))[0]!.due).toBe('2026-12-21');
    const a = await make('authorization', { member_id: p.member, episode_id: p.episode, payer_id: plan, program_id: ecm, type: 'initial', status: 'draft' }); await engine.updateRecord(ctx, 'authorization', String(a.id), { status: 'submitted', requested_on: '2026-12-20' }, { system: true }); await runtime.idle();
    await expect.poll(() => open(p.episode), { timeout: 15_000 }).toEqual([]);
    // The request is taken back: the work is there again, with the date it had.
    await (await import('../../src/platform/actions.js')).runAction(ctx, 'withdraw_authorization', { authorization_id: a.id, reason: 'ZZTEST entered twice' }); expect(await open(p.episode)).toMatchObject([{ source_key: `authorization:episode:${p.episode}:request`, due: '2026-12-21' }]);
  });

  it('puts two tasks that are on file together, once', async () => {
    const p = await person(); await start(p.episode); const [step] = await open(p.episode); await db.query(`update wf_step set work = null where task_id = $1`, [step!.id]);
    const twin = await engine.createRecord(ctx, 'task', { subject: 'Send the ECM request to CenCal', member_id: p.member, episode_id: p.episode, due_date: '2026-12-23', status: 'open', source_key: `authorization:episode:${p.episode}:request` }, { system: true });
    await same.joinSameWork(); expect(await open(p.episode)).toMatchObject([{ id: step!.id, due: '2026-12-23' }]); expect(await engine.getRecord(ctx, 'task', twin.id, { system: true })).toMatchObject({ status: 'cancelled', cancel_reason: 'The same work is on the task “Request the authorization from CenCal”' });
    const count = async () => (await db.query<{ n: number }>(`select count(*)::int as n from audit_log where agency_id = $1`, [ctx.agency.id]))[0]!.n; const before = await count(); await same.joinSameWork(); expect(await count()).toBe(before);
  });

  it('work that a reviewer returned is the task of its step, with the reviewer’s words, and a form of another kind stays its own', async () => {
    const p = await person(); const r = await runtime.startInstance(definition, p.episode, runtime.actorOf(ctx), { atStep: 'f_assess' }); expect(r.started).toBe(true); await runtime.idle();
    const [step] = await db.query<{ id: string }>(`select s.task_id as id from wf_step s join wf_instance i on i.id = s.instance_id where i.subject_id = $1 and s.step_key = 'f_assess'`, [p.episode]);
    const back = (source_key: string) => common.createTask(ctx, { subject: 'Assessment returned for changes', description: 'ZZTEST say more', member_id: p.member, episode_id: p.episode, source: 'Review', source_key });
    expect((await back(`review_return:form_response:${p.episode}:assessment`)).id).toBe(step!.id); expect(String((await engine.getRecord(ctx, 'task', step!.id, { system: true })).description)).toContain('ZZTEST say more');
    expect((await back(`review_return:form_response:${p.episode}`)).id).not.toBe(step!.id);
  });

  it('the offer of the sharing form keeps the earlier date of the task it replaces', async () => {
    const p = await person(); await db.query(`update o_task set deleted_at = now() where agency_id = $1 and source_key = $2`, [ctx.agency.id, `consent_offer:${p.member}`]);
    const add = (source_key: string, due_date: string) => engine.createRecord(ctx, 'task', { subject: 'Ask about the sharing form', member_id: p.member, episode_id: p.episode, due_date, status: 'open', source_key }, { system: true });
    const offer = await add(`consent_offer:${p.member}`, '2027-01-04'); const old = await add(`episode:${p.episode}:ascmi`, '2026-12-24'); await same.joinSameWork();
    const left = await db.query<{ id: string; status: string; due: string }>(`select id, status, to_char(due_date, 'YYYY-MM-DD') as due from o_task where id = any($1::uuid[])`, [[offer.id, old.id]]);
    expect(left.find((t) => t.id === offer.id)).toMatchObject({ status: 'open', due: '2026-12-24' }); expect(left.find((t) => t.id === old.id)).toMatchObject({ status: 'cancelled' });
  });

  it('says a decision and the assessment once, with one date', async () => {
    const p = await person(); const started = await runtime.startInstance(definition, p.episode, runtime.actorOf(ctx), { atStep: 'f_assess' }); expect(started.started).toBe(true); await runtime.idle();
    // Example data asked for it by hand as well, a day earlier.
    await engine.createRecord(ctx, 'task', { subject: `Complete assessment for Zztest Same${n}`, member_id: p.member, episode_id: p.episode, due_date: '2026-12-19', status: 'open' }, { system: true }); await same.joinSameWork();
    const assessments = await db.query<{ due: string; source_key: string }>(`select to_char(due_date, 'YYYY-MM-DD') as due, source_key from o_task where agency_id = $1 and episode_id = $2 and subject ilike '%assessment%' and deleted_at is null and status not in ('done', 'cancelled')`, [ctx.agency.id, p.episode]); expect(assessments).toEqual([{ due: '2026-12-19', source_key: expect.stringMatching(/^wf:.*:f_assess$/) }]);
    // A step whose task is open is that task. The page does not list it a second time, whatever words the task carries.
    const { caseOverview } = await import('../../src/modules/casework/overview.js'); const seen = await caseOverview(ctx, p.member); const steps = await db.query<{ title: string }>(`select s.title from wf_step s join o_task t on t.id = s.task_id and t.status = 'open' where s.agency_id = $1 and t.episode_id = $2`, [ctx.agency.id, p.episode]);
    expect(steps.length).toBeGreaterThan(0); expect(seen.steps.filter((s) => steps.some((x) => x.title === s.title))).toEqual([]);
  });
});
