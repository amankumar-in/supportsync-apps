// The task of a workflow step says what a person does, workflows in use and open tasks get such names too, and the records answer what they can without taking silence for a no.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import type { StepRow } from '../../src/modules/workflow/runtime.js';
import type { WorkflowBody } from '../../src/modules/workflow/types.js';
import { templates } from '../../src/modules/workflow/templates/index.js';
import { askingLine, nameWorkflowTasks, taskSubject, withTaskNames } from '../../src/modules/workflow/task-names.js';

/** The first words of the names. A new one is a deliberate choice: does it say what to do? */
const names = templates.flatMap((t) => t.body.steps.filter((s) => s.role && s.task?.create !== false).map((s) => ({ at: `${t.key} ${s.key}`, step: s, name: taskSubject(s) })));

describe('the names of tasks in our workflows', () => {
  it('ask no chart question, and take the plan and the program from the case', () => {
    expect(names.length).toBeGreaterThan(80);
    expect(names.filter((n) => /\?|^(Decide|Answer): /.test(n.name)).map((n) => `${n.at}: ${n.name}`)).toEqual([]);
    expect(names.filter((n) => /CenCal|\bECM\b/.test(n.name)).map((n) => `${n.at}: ${n.name}`)).toEqual([]);
  });
  it('start with what to do, not with a label', () => { expect(names.filter((n) => /^\S+: /.test(n.name) || /^(Supervisor|Owner|Signer|Clinical|Member|Plan|Billing|Agency)\b(?! the\b)/.test(n.name)).map((n) => `${n.at}: ${n.name}`)).toEqual([]); });
  it('say how a question is answered', () => {
    for (const { step } of names.filter((n) => n.step.kind === 'decision')) expect(askingLine(step), step.key).toMatch(/Answer on the workflow: .+\.$|Answered |Completes /);
  });
  it('leave the words of an agency alone', () => {
    const t = templates.find((x) => x.key === 'cencal_ecm')!.body; const bare = t.steps.map((s) => ({ ...s, task: s.task ? { ...s.task, subject: undefined } : undefined }));
    const old = { ...t, steps: bare.map((s) => (s.key === 'g_rev' ? { ...s, title: 'ZZTEST our own question?' } : s.key === 'f_rev' ? { ...s, task: { create: true, subject: 'ZZTEST our own task' } } : s)) };
    const next = withTaskNames(old, t); const of = (key: string) => next.body.steps.find((s) => s.key === key)!;
    expect(of('g_rev').task?.subject).toBeUndefined(); expect(of('f_rev').task?.subject).toBe('ZZTEST our own task'); expect(of('l_rev').task?.subject).toBe(t.steps.find((s) => s.key === 'l_rev')!.task!.subject);
    expect(withTaskNames(next.body, t).named).toBe(0);
  });
});

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('names and answers in running cases', () => {
  let db: typeof import('../../src/db/client.js'); let common: typeof import('../../src/modules/clinical/common.js'); let clock: typeof import('../../src/lib/clock.js');
  let engine: typeof import('../../src/platform/engine.js'); let ctx: Ctx; let plan: string; let ecm: string; let n = 0; let definition: any; let sam: string; let cleo: string; let runtime: typeof import('../../src/modules/workflow/runtime.js');
  const make = async (object: string, v: Record<string, unknown>) => common.sysCreate(ctx, object, v);
  const person = async () => { n += 1; const m = await make('member', { first_name: 'Zztest', last_name: `Named${n}`, date_of_birth: '1980-01-02', status: 'active' }); const e = await make('episode', { member_id: m.id, payer_id: plan, program_id: ecm, stage: 'enrolled', care_manager_id: ctx.user.id }); return { member_id: String(m.id), episode_id: String(e.id) }; };
  const start = async (episode: string, atStep: string) => { const r = await runtime.startInstance(definition, episode, runtime.actorOf(ctx), { atStep }); expect(r.started).toBe(true); await runtime.idle(); return (await db.query<{ id: string }>(`select id from wf_instance where subject_id = $1`, [episode]))[0]!.id; };
  const step = async (instance: string, key: string) => (await db.query<StepRow>(`select * from wf_step where instance_id = $1 and step_key = $2`, [instance, key]))[0]!;
  const task = async (id: string) => engine.getRecord(ctx, 'task', id, { system: true });
  const answer = (instance: string, key: string, outcome: string) => runtime.withInstance(instance, runtime.actorOf(ctx), (run) => run.completeByPerson(ctx, key, { outcome }));
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); clock = await import('../../src/lib/clock.js'); common = await import('../../src/modules/clinical/common.js'); 
    runtime = await import('../../src/modules/workflow/runtime.js'); await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables(); clock.setClockOffset(new Date('2026-12-20T18:00:00Z').getTime() - Date.now());
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-wfnames-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Named Tasks Agency', slug }); const [a] = await db.query<Ctx['agency']>('select * from agency where id = $1', [agency.id]);
    const email = `avery@${slug}.test`; const id = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles.agency_admin!, name: 'Avery Quill', email, password: 'violet-Harbor-lamp-1!' }); const [m] = await db.query<{ id: string }>(`select id from membership where agency_id = $1 and user_id = $2`, [agency.id, id]);
    await (await import('../../src/modules/workflow/index.js')).initWorkflowModule();
    ctx = { user: { id, name: 'Avery Quill', email }, agency: a!, membership: { id: m!.id, role_id: agency.roles.agency_admin!, team_id: null, title: null, credentials: null, preferences: {} }, role: { id: agency.roles.agency_admin!, key: 'agency_admin', name: 'Administrator', record_access: 'all' }, permissions: new Set(['*']), can: () => true } as unknown as Ctx;
    plan = String((await make('payer', { name: 'CenCal Health', short_name: 'CenCal', type: 'medi_cal_mcp', status: 'active' })).id); ecm = String((await make('program', { name: 'ZZTEST ECM', type: 'ecm', status: 'active' })).id);
    // Sam leads the reviews and sees every case; Cleo is a clinician who sees only their own.
    const join = (name: string, role: string) => addUserToAgency({ agencyId: agency.id, roleId: agency.roles[role]!, name, email: `${name.split(' ')[0]!.toLowerCase()}@${slug}.test`, password: 'violet-Harbor-lamp-1!' }); sam = await join('Sam Okafor', 'supervisor'); cleo = await join('Cleo Marsh', 'clinician');
    await db.query(`update role set record_access = 'own' where agency_id = $1 and key = 'clinician'`, [agency.id]);
    // The workflow belongs to another program, so that each test starts it when it wants to.
    const other = String((await make('program', { name: 'ZZTEST Other program', type: 'other', status: 'active' })).id);
    definition = (await (await import('../../src/modules/workflow/definitions.js')).createDefinition(agency.id, runtime.actorOf(ctx), { name: 'ZZTEST ECM steps', subjectObject: 'episode', programId: other, templateKey: 'cencal_ecm', publish: true })).definition;
  }, 120_000);
  afterAll(async () => { clock?.setClockOffset(0); await db?.pool.end().catch(() => undefined); });

  const look = (instance: string) => runtime.withInstance(instance, runtime.actorOf(ctx), (run) => run.reevaluate(null));
  const atDay = async <T>(day: string, run: () => Promise<T>): Promise<T> => { clock.setClockOffset(new Date(`${day}T18:00:00Z`).getTime() - Date.now()); try { return await run(); } finally { clock.setClockOffset(new Date('2026-12-20T18:00:00Z').getTime() - Date.now()); } };

  it('the plan’s decision proves that the referral was sent: the step closes with the proof, and stays open once a person opens it again', async () => {
    const { member_id, episode_id } = await person(); const instance = await start(episode_id, 'b_refsend'); const open = await step(instance, 'b_refsend'); expect(open.status).toBe('available');
    // A request that is only with the plan proves nothing.
    const auth = await make('authorization', { member_id, episode_id, payer_id: plan, program_id: ecm, status: 'submitted', requested_on: '2026-12-03' }); await look(instance); expect((await step(instance, 'b_refsend')).status).toBe('available');
    await common.sysUpdate(ctx, 'authorization', String(auth.id), { status: 'approved', decision_on: '2026-12-10', start_date: '2026-12-10', end_date: '2027-12-09', plan_reference: 'ZZTEST1' }); await runtime.idle(); await look(instance);
    const done = await step(instance, 'b_refsend'); expect(done).toMatchObject({ status: 'done', note: expect.stringMatching(/^Authorization: Status, Approved/) }); expect(new Date(done.completed_at as unknown as string).toISOString().slice(0, 10)).toBe('2026-12-03'); expect((await task(open.task_id!)).status).toBe('done');
    await runtime.withInstance(instance, runtime.actorOf(ctx), (run) => run.reopen(ctx, 'b_refsend', 'ZZTEST the plan has the wrong form')); await look(instance); expect((await step(instance, 'b_refsend')).status).toBe('available');
  });

  it('what nothing proves is asked once: was it sent?', async () => {
    const say = (instance: string, given: { sent: boolean; on?: string }) => runtime.withInstance(instance, runtime.actorOf(ctx), (run) => run.answerSent(ctx, 'f_up', given)); const one = await person(); const two = await person(); const [a, b] = [await start(one.episode_id, 'f_up'), await start(two.episode_id, 'f_up')];
    const before = await step(a, 'f_up'); const told = String((await task(before.task_id!)).subject); expect(told).toMatch(/^(Send|Upload)/); await look(a); expect((await step(a, 'f_up')).work).toBeNull(); await expect(say(a, { sent: true, on: '2027-03-02' })).rejects.toThrow(/cannot be in the future/);
    await atDay('2027-03-01', async () => {
      for (const i of [a, b]) await look(i); expect(await step(a, 'f_up')).toMatchObject({ work: 'was_sent', status: 'available' }); expect((await task(before.task_id!)).subject).toBe('Was the assessment sent to CenCal?');
      await say(a, { sent: true, on: '2026-12-22' }); const done = await step(a, 'f_up'); expect(done).toMatchObject({ status: 'done', completed_by: ctx.user.id, note: 'Sent on Dec 22, 2026, as answered by Avery Quill. No confirmation number was given.' }); expect(new Date(done.completed_at as unknown as string).toISOString().slice(0, 10)).toBe('2026-12-22');
      // Not yet: it is work again under its own name, and nobody is asked a second time.
      await say(b, { sent: false }); await look(b); const still = await step(b, 'f_up'); expect(still).toMatchObject({ work: 'not_sent', status: 'available' }); expect((await task(still.task_id!)).subject).toBe(told);
    });
  });

  it('the task of the care plan never stands later than the case’s own due date, and follows it', async () => {
    const { episode_id } = await person(); await common.sysUpdate(ctx, 'episode', episode_id, { care_plan_due: '2026-12-22' }); const instance = await start(episode_id, 'g_draft'); const id = (await step(instance, 'g_draft')).task_id!; const due = async () => { const t = await task(id); return [String(t.due_date instanceof Date ? t.due_date.toISOString() : t.due_date).slice(0, 10), t.due_date_basis]; };
    await look(instance); expect(await due()).toEqual(['2026-12-22', 'Due date of the case']); await common.sysUpdate(ctx, 'episode', episode_id, { care_plan_due: '2026-12-21' }); await runtime.idle(); await look(instance); expect(await due()).toEqual(['2026-12-21', 'Due date of the case']);
    // A later day is held at the day of the case and follows it. An earlier day that a person set stays.
    await engine.updateRecord(ctx, 'task', id, { due_date: '2026-12-29' }); await runtime.idle(); await look(instance); expect((await due())[0]).toBe('2026-12-21');
    await common.sysUpdate(ctx, 'episode', episode_id, { care_plan_due: '2026-12-24' }); await runtime.idle(); await look(instance); expect((await due())[0]).toBe('2026-12-24');
    await engine.updateRecord(ctx, 'task', id, { due_date: '2026-12-19' }); await runtime.idle(); await look(instance); expect((await due())[0]).toBe('2026-12-19');
  });

  it('a returned plan is answered once, and sent again it waits for the next decision', async () => {
    const p = await person(); const i = await start(p.episode_id, 'g_rev'); const ask = (await step(i, 'g_rev')).task_id!; expect(await task(ask)).toMatchObject({ subject: 'Send the care plan for approval', assignee_id: ctx.user.id });
    clock.setClockOffset(new Date('2026-12-20T19:00:00Z').getTime() - Date.now());
    const review = await make('review_item', { ...p, type: 'care_plan', status: 'pending', summary: 'ZZTEST care plan', requested_by: ctx.user.id, reviewer_id: sam, requested_at: clock.now().toISOString() }); await runtime.idle(); const waits = await step(i, 'g_rev'); expect(waits.status).toBe('available'); expect(await task(ask)).toMatchObject({ status: 'done' }); expect(await task(waits.task_id!)).toMatchObject({ subject: 'Approve or return the care plan', status: 'open', assignee_id: sam });
    await engine.updateRecord(ctx, 'review_item', review.id, { status: 'returned' }, { system: true }); await runtime.idle();
    expect(await step(i, 'g_draft')).toMatchObject({ status: 'available' });
    clock.setClockOffset(new Date('2026-12-20T20:00:00Z').getTime() - Date.now());
    await engine.updateRecord(ctx, 'review_item', review.id, { status: 'pending', requested_at: clock.now().toISOString(), round: 2 }, { system: true }); await runtime.idle();
    expect((await step(i, 'g_draft')).status).toBe('done'); expect(await step(i, 'g_rev')).toMatchObject({ status: 'available', iteration: 2 });
    clock.setClockOffset(new Date('2026-12-20T21:00:00Z').getTime() - Date.now());
    await engine.updateRecord(ctx, 'review_item', review.id, { status: 'approved' }, { system: true }); await runtime.idle();
    expect(await step(i, 'g_rev')).toMatchObject({ status: 'done', outcome: 'Yes', note: expect.stringMatching(/^Review \(care plan\): Status, Approved/) });
  });

  it('an approval is asked of nobody who cannot open the case, and follows the review to another person', async () => {
    const p = await person(); const i = await start(p.episode_id, 'g_draft'); expect((await step(i, 'g_rev')).status).toBe('not_started');
    const { opensRecord } = await import('../../src/platform/opens.js'); expect(await opensRecord(ctx.agency.id, cleo, 'episode', p.episode_id)).toBe(false); expect(await opensRecord(ctx.agency.id, sam, 'episode', p.episode_id)).toBe(true);
    await expect(common.openReview(ctx, { type: 'care_plan', object: 'care_plan', record_id: p.episode_id, summary: 'ZZTEST', ...p, reviewer_id: cleo })).rejects.toThrow('cannot open this case');
    // On file from before: sent to somebody who cannot open the case.
    const review = await make('review_item', { ...p, type: 'care_plan', status: 'pending', summary: 'ZZTEST care plan', requested_by: ctx.user.id, reviewer_id: cleo, requested_at: clock.now().toISOString() }); await runtime.idle();
    const asked = await step(i, 'g_rev'); expect((await step(i, 'g_draft')).status).toBe('done'); expect(await task(asked.task_id!)).toMatchObject({ assignee_id: sam, status: 'open' });
    const { addUserToAgency } = await import('../../src/lib/agencies.js'); const [role] = await db.query<{ id: string }>(`select id from role where agency_id = $1 and key = 'supervisor'`, [ctx.agency.id]); const ravi = await addUserToAgency({ agencyId: ctx.agency.id, roleId: role!.id, name: 'Ravi Lund', email: `ravi@${ctx.agency.slug}.test`, password: 'violet-Harbor-lamp-1!' });
    await engine.updateRecord(ctx, 'review_item', review.id, { reviewer_id: ravi }, { system: true }); await runtime.idle(); expect((await step(i, 'g_rev')).task_id).toBe(asked.task_id); expect(await task(asked.task_id!)).toMatchObject({ assignee_id: ravi, status: 'open' });
  });

  it('a request the plan pended is one task with one owner, ended by the reply', async () => {
    const auth = await import('../../src/modules/casework/authorization.js'); const p = await person(); const i = await start(p.episode_id, 'e_d1');
    const a = await make('authorization', { ...p, payer_id: plan, program_id: ecm, type: 'initial', status: 'submitted', requested_on: '2026-12-15' }); await auth.recordInfoRequest(ctx, a.id, { what: 'ZZTEST the assessment', askedOn: '2026-12-18', dueOn: '2027-01-04' }); await runtime.idle();
    const open = () => db.query<{ id: string; due: string }>(`select id, to_char(due_date, 'YYYY-MM-DD') as due from o_task where agency_id = $1 and episode_id = $2 and deleted_at is null and status not in ('done', 'cancelled') and subject ilike '%asked for%'`, [ctx.agency.id, p.episode_id]);
    const [one, ...more] = await open(); expect(more).toEqual([]); expect(one!.id).toBe((await step(i, 'e_reply')).task_id); expect(one!.due <= '2027-01-04').toBe(true); expect(await task(one!.id)).toMatchObject({ assignee_id: ctx.user.id, description: expect.stringContaining('ZZTEST the assessment') });
    await auth.recordInfoReply(ctx, a.id, { repliedOn: '2026-12-20' }); await runtime.idle(); expect(await open()).toEqual([]); expect((await step(i, 'e_reply')).status).toBe('done');
    // Asked once more, and then decided without a reply on file.
    await auth.recordInfoRequest(ctx, a.id, { what: 'ZZTEST a signature', askedOn: '2026-12-20', dueOn: '2027-01-08' }); await runtime.idle(); expect(await open()).toHaveLength(1);
    await engine.updateRecord(ctx, 'authorization', a.id, { status: 'approved', decision_on: '2026-12-20', start_date: '2026-12-01', end_date: '2027-11-30' }, { system: true }); await runtime.idle(); expect((await step(i, 'e_d1')).iteration).toBe(3); expect(await open()).toEqual([]);
  });

  it('a signed assessment that needs no review finishes its step, one that needs a review does not', async () => {
    const formId = (await make('form_definition', { key: `zztest_${n}`, name: 'ZZTEST Assessment', category: 'assessment' })).id; const form = async (review?: string, by = ctx.user.id) => { const p = await person(); const i = await start(p.episode_id, 'f_assess'); const asked = (await step(i, 'f_assess')).task_id!; await make('form_response', { ...p, form_id: formId, category: 'assessment', form_name: 'ZZTEST Assessment', status: 'signed', signed_by: by, administered_on: '2026-12-19', ...(review ? { review_status: review } : {}) }); await runtime.idle(); return { i, p, done: (await step(i, 'f_assess')).status === 'done', task: (await task(asked)).status }; };
    const signed = await form(); expect(signed).toMatchObject({ done: true, task: 'done' }); expect(await form('returned')).toMatchObject({ done: false, task: 'open' });
    await answer(signed.i, 'f_scr', 'No'); expect(await step(signed.i, 'f_rev')).toMatchObject({ status: 'done', outcome: 'Yes', completed_via: 'record' });
    const { addUserToAgency } = await import('../../src/lib/agencies.js'); const [role] = await db.query<{ id: string }>(`select id from role where agency_id = $1 and key = 'trainee'`, [ctx.agency.id]); const tia = await addUserToAgency({ agencyId: ctx.agency.id, roleId: role!.id, name: 'Tia Wren', email: `tia@${ctx.agency.slug}.test`, password: 'violet-Harbor-lamp-1!' });
    expect(await form(undefined, tia)).toMatchObject({ done: false, task: 'open' });
  });

  it('a program with a tag is not named in what the workflow writes', async () => {
    const { caseNames } = await import('../../src/modules/workflow/task-names.js'); const [tagged] = await db.query<{ id: string }>(`insert into o_program (agency_id, name, type, status, record_tag) values ($1, 'ZZTEST Hidden Program', 'ecm', 'active', 'behavioral_health') returning id`, [ctx.agency.id]);
    expect(await caseNames({ payer_id: plan, program_id: tagged!.id })).toEqual({ plan: 'CenCal', program: 'the program' }); expect(await caseNames({ payer_id: plan, program_id: ecm })).toEqual({ plan: 'CenCal', program: 'ECM' });
  });

  it('a question without a record asks a person, and a record answers it with its name', async () => {
    const p = await person(); const i = await start(p.episode_id, 'm_type'); const asked = await step(i, 'm_type');
    expect(asked.status).toBe('available'); expect(await task(asked.task_id!)).toMatchObject({ subject: 'Decide whether ECM goes on after the hospital stay or care transition', status: 'open', description: expect.stringContaining('Answer on the workflow: Yes or No.') });
    await answer(i, 'm_type', 'No'); expect(await step(i, 'm_type')).toMatchObject({ status: 'done', outcome: 'No', completed_via: 'manual' });
    const q = await person(); await make('transition_event', { ...q, type: 'hospital_admission', source: 'staff', ends_service: false }); const j = await start(q.episode_id, 'm_type');
    expect(await step(j, 'm_type')).toMatchObject({ status: 'done', outcome: 'No', completed_via: 'record', note: 'Hospital stay or transition: Ends ECM services, No.' });
  });

  it('a record that says otherwise is not talked over', async () => {
    const p = await person(); const i = await start(p.episode_id, 'e_d1'); expect(await task((await step(i, 'e_d1')).task_id!)).toMatchObject({ subject: 'Check whether CenCal wants more documents' });
    await answer(i, 'e_d1', 'No'); expect(await step(i, 'e_d1')).toMatchObject({ status: 'done', outcome: 'No' });
  });

  it('a denial asks one question: a new request takes the case back, an approval after an appeal goes on, and nothing ends by itself', async () => {
    const p = await person(); const i = await start(p.episode_id, 'e_denrec'); const ask = (await step(i, 'e_denrec')).task_id!; expect(await task(ask)).toMatchObject({ subject: expect.stringMatching(/^Talk with .+ about the denied authorization and decide what comes next$/), status: 'open' });
    // The denial recorded on the authorization page asks for the same work: it joins the task that is there.
    const auth = await make('authorization', { ...p, payer_id: plan, program_id: ecm, type: 'initial', status: 'denied', decision_on: '2026-12-19' }); await runtime.idle();
    expect(await common.createTask(ctx, { subject: 'Talk with the member about the denied authorization and decide what comes next', assignee_id: ctx.user.id, due_date: '2026-12-21', ...p, source: 'Authorization', source_key: `authorization:${auth.id}:denied` })).toBeTruthy();
    expect(await db.query(`select 1 from o_task where agency_id = $1 and episode_id = $2 and subject like '%about the denied authorization%' and status = 'open'`, [ctx.agency.id, p.episode_id])).toHaveLength(1);
    expect((await step(i, 'e_denrec')).status).toBe('available'); expect((await step(i, 'n_reason')).status).toBe('not_started');
    await answer(i, 'e_denrec', 'Send a new request'); await runtime.idle();
    // The old denial does not finish the new request.
    expect(await step(i, 'e_req')).toMatchObject({ status: 'available', iteration: expect.any(Number) });
    const q = await person(); const j = await start(q.episode_id, 'e_denrec'); const denied = await make('authorization', { ...q, payer_id: plan, program_id: ecm, type: 'initial', status: 'denied', decision_on: '2026-12-19' }); await runtime.idle();
    await engine.updateRecord(ctx, 'authorization', denied.id, { status: 'approved', decision_on: '2026-12-20' }, { system: true }); await runtime.idle();
    expect(await step(j, 'e_denrec')).toMatchObject({ status: 'done', outcome: 'The plan approved after all' }); expect((await step(j, 'e_rec')).status).toBe('done'); expect((await step(j, 'n_reason')).status).toBe('not_started');
  });

  it('an approval opens what waits for it, has no buttons that would be refused, and offers only reviewers who can open the case', async () => {
    const { dateInZone } = await import('../../src/modules/workflow/calendar.js'); const view = (instance: string, key: string) => runtime.withInstance(instance, runtime.actorOf(ctx), async (run) => { await run.forView(); const s = run.step(key); return runtime.stepView(run, s.row, s.def, new Map(), dateInZone(clock.now(), 'America/Los_Angeles')); });
    const p = await person(); const i = await start(p.episode_id, 'g_rev'); const before = await view(i, 'g_rev');
    expect(before).toMatchObject({ byRecord: true, title: 'Send the care plan for approval' }); expect(before.open?.path).not.toContain('/care-plans/');
    const cp = await make('care_plan', { ...p, status: 'draft', version: 1 }); await make('review_item', { ...p, type: 'care_plan', status: 'pending', summary: 'ZZTEST care plan', object: 'care_plan', record_id: cp.id, requested_by: ctx.user.id, reviewer_id: sam, requested_at: clock.now().toISOString() }); await runtime.idle();
    const sent = await view(i, 'g_rev'); expect(sent.open).toEqual({ label: 'Open the care plan', path: `/care-plans/${cp.id}` }); expect(sent.title).toBe((await task((await step(i, 'g_rev')).task_id!)).subject);
    const { reviewersFor } = await import('../../src/modules/clinical/review-work.js'); // Cleo may co-sign, but sees only their own cases.
    await db.query(`update role set permissions = permissions || array['notes.cosign'] where agency_id = $1 and key = 'clinician'`, [ctx.agency.id]); const names = (list: Array<{ name: string }>) => list.map((r) => r.name);
    expect(names(await reviewersFor(ctx, null))).toEqual(expect.arrayContaining(['Cleo Marsh', 'Sam Okafor'])); const may = names(await reviewersFor(ctx, p.episode_id)); expect(may).toContain('Sam Okafor'); expect(may).not.toContain('Cleo Marsh'); expect(may).not.toContain('Avery Quill');
  });

  it('a case of another plan reads that plan, not the one the workflow was written for', async () => {
    const { planInWords, renamedNobody } = await import('../../src/modules/workflow/task-names.js');
    expect(planInWords('CenCal Health decides. CenCal’s portal', 'CenCal Health', 'the health plan')).toBe('The health plan decides. The health plan’s portal'); expect(planInWords('CenCal’s public guide says weekly. Ask CenCal.', 'CenCal Health', 'the plan')).toBe('CenCal’s public guide says weekly. Ask the plan.'); expect(planInWords('Ask CenCal', 'CenCal Health', 'CenCal')).toBe('Ask CenCal');
    expect(renamedNobody('No one is named as Signer yet, so this went to the supervisor.')).toBe('Nobody has the responsibility “Signer” yet, so this went to the supervisor.');
    const other = String((await make('payer', { name: 'ZZTEST Valley Health Plan', short_name: 'Valley', type: 'medi_cal_mcp', status: 'active' })).id); const p = await person(); await engine.updateRecord(ctx, 'episode', p.episode_id, { payer_id: other }, { system: true });
    const i = await start(p.episode_id, 'e_req'); const all = await runtime.withInstance(i, runtime.actorOf(ctx), (run) => runtime.progress(run, { name: 'ZZTEST', published_version: 1 }));
    const left = JSON.stringify([all.phases, all.current.map((s) => [s.title, s.waitingFor, s.next])]).match(/.{60}CenCal(?!(?: Health)?(?:['’]s)? public).{40}/g); expect(left).toBeNull();
    expect(JSON.stringify([all.phases, all.current.map((s) => [s.title, s.waitingFor, s.next])])).not.toMatch(/CenCal(?!(?: Health)?(?:['’]s)? public)/); const t = await task((await step(i, 'e_req')).task_id!); expect(`${t.subject} ${t.description}`).not.toMatch(/CenCal/);
  });

  it('workflows in use and open tasks get the names, and what the records now answer is closed with the reason, once', async () => {
    // As an earlier edition left it: no names, and answers that no record gave.
    const [version] = await db.query<{ id: string; body: WorkflowBody }>(`select id, body from wf_definition_version where definition_id = $1 and status = 'published'`, [definition.id]);
    const old: WorkflowBody = { ...version!.body, steps: version!.body.steps.map((s) => ({ ...s, task: s.task ? { ...s.task, subject: undefined } : undefined, asks: undefined, next: s.key === 'e_d1' ? s.next.map((b) => ({ ...b, when: undefined, fresh: undefined })) : s.next,
      // The step used to finish with the draft of a care plan, before anybody sent it.
      ...(s.key === 'g_draft' ? { completion: { mode: 'record_event', event: { object: 'care_plan', on: 'any' } } } : {}) } as typeof s)) };
    await db.query(`update wf_definition_version set body = $2 where id = $1`, [version!.id, JSON.stringify(old)]); await db.query(`update wf_definition set template_version = 'ZZTEST earlier' where id = $1`, [definition.id]); runtime.forgetVersions();
    const title = (key: string) => old.steps.find((s) => s.key === key)!.title;
    const p = await person(); const i = await start(p.episode_id, 'm_type'); const waits = (await step(i, 'm_type')).task_id!;
    const q = await person(); const j = await start(q.episode_id, 'e_d1'); await make('authorization', { ...q, payer_id: plan, program_id: ecm, type: 'initial', status: 'pended' }); await runtime.idle(); const known = (await step(j, 'e_d1')).task_id!;
    const r = await person(); const k = await start(r.episode_id, 'm_type'); const own = (await step(k, 'm_type')).task_id!;
    for (const id of [waits, known]) await db.query(`update o_task set subject = $2, description = $3 where id = $1`, [id, `Decide: ${title(id === waits ? 'm_type' : 'e_d1')}`, 'ZZTEST words\n\nSelect an outcome on the workflow: Yes or No.']);
    await db.query(`update o_task set subject = 'ZZTEST our own words' where id = $1`, [own]);
    const d = await person(); const draft = await start(d.episode_id, 'g_draft'); await make('care_plan', { ...d, status: 'draft', version: 1 }); await runtime.idle(); expect((await step(draft, 'g_draft')).status).toBe('done');
    // As it stood before: the approval was asked for although nothing was sent.
    const early = await make('task', { ...d, subject: 'Approve or return the care plan', status: 'open', source: 'workflow', source_key: `wf:${draft}:g_rev`, assignee_id: cleo }); await db.query(`update wf_step set task_id = $2, work = null, owner_id = $3 where instance_id = $1 and step_key = 'g_rev'`, [draft, early.id, cleo]);
    await nameWorkflowTasks(); await runtime.idle();
    const again = await step(draft, 'g_draft'); expect(again.status).toBe('available'); expect(await task(again.task_id!)).toMatchObject({ subject: expect.stringMatching(/^Write the care plan with .+ and send it for review$/), assignee_id: ctx.user.id, status: 'open' });
    expect((await step(draft, 'g_rev')).status).toBe('not_started'); expect(await task(early.id)).toMatchObject({ status: 'cancelled', cancel_reason: 'Nothing was sent for approval yet' });
    expect(await task(waits)).toMatchObject({ status: 'open', subject: 'Decide whether ECM goes on after the hospital stay or care transition', description: expect.stringMatching(/^ZZTEST words\n\n.*Answer on the workflow: Yes or No\.$/) }); expect((await task(own)).subject).toBe('ZZTEST our own words');
    expect((await task(known)).status).toBe('done'); expect(await step(j, 'e_d1')).toMatchObject({ status: 'done', outcome: 'Yes: Form F' });
    const [why] = await db.query<{ summary: string; reason: string | null }>(`select summary, reason from audit_log where record_id = $1 and object = 'task' order by id desc limit 1`, [known]); expect(`${why!.summary} ${why!.reason ?? ''}`).toContain('Authorization: Status, Pended by');
    const count = async () => (await db.query<{ n: number }>(`select count(*)::int as n from audit_log where agency_id = $1`, [ctx.agency.id]))[0]!.n; const before = await count(); await nameWorkflowTasks(); expect(await count()).toBe(before);
  });
});
