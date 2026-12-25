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
  let engine: typeof import('../../src/platform/engine.js'); let ctx: Ctx; let plan: string; let ecm: string; let n = 0; let definition: any; let runtime: typeof import('../../src/modules/workflow/runtime.js');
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
    // The workflow belongs to another program, so that each test starts it when it wants to.
    const other = String((await make('program', { name: 'ZZTEST Other program', type: 'other', status: 'active' })).id);
    definition = (await (await import('../../src/modules/workflow/definitions.js')).createDefinition(agency.id, runtime.actorOf(ctx), { name: 'ZZTEST ECM steps', subjectObject: 'episode', programId: other, templateKey: 'cencal_ecm', publish: true })).definition;
  }, 120_000);
  afterAll(async () => { clock?.setClockOffset(0); await db?.pool.end().catch(() => undefined); });

  it('a returned plan is answered once, and sent again it waits for the next decision', async () => {
    const p = await person(); const i = await start(p.episode_id, 'g_rev'); expect(await task((await step(i, 'g_rev')).task_id!)).toMatchObject({ subject: expect.not.stringContaining('?') });
    clock.setClockOffset(new Date('2026-12-20T19:00:00Z').getTime() - Date.now());
    const review = await make('review_item', { ...p, type: 'care_plan', status: 'pending', subject: 'ZZTEST care plan', requested_at: clock.now().toISOString() }); await runtime.idle(); expect((await step(i, 'g_rev')).status).toBe('available');
    await engine.updateRecord(ctx, 'review_item', review.id, { status: 'returned' }, { system: true }); await runtime.idle();
    expect(await step(i, 'g_draft')).toMatchObject({ status: 'available' });
    clock.setClockOffset(new Date('2026-12-20T20:00:00Z').getTime() - Date.now());
    await engine.updateRecord(ctx, 'review_item', review.id, { status: 'pending', requested_at: clock.now().toISOString(), round: 2 }, { system: true }); await runtime.idle();
    expect((await step(i, 'g_draft')).status).toBe('done'); expect(await step(i, 'g_rev')).toMatchObject({ status: 'available', iteration: 2 });
    clock.setClockOffset(new Date('2026-12-20T21:00:00Z').getTime() - Date.now());
    await engine.updateRecord(ctx, 'review_item', review.id, { status: 'approved' }, { system: true }); await runtime.idle();
    expect(await step(i, 'g_rev')).toMatchObject({ status: 'done', outcome: 'Yes', note: expect.stringMatching(/^Answered from the records\. .*Approved/) });
  });

  it('a question without a record asks a person, and a record answers it with its name', async () => {
    const p = await person(); const i = await start(p.episode_id, 'm_type'); const asked = await step(i, 'm_type');
    expect(asked.status).toBe('available'); expect(await task(asked.task_id!)).toMatchObject({ subject: 'Decide whether the transition ends ECM', status: 'open', description: expect.stringContaining('Answer on the workflow: Yes or No.') });
    await answer(i, 'm_type', 'No'); expect(await step(i, 'm_type')).toMatchObject({ status: 'done', outcome: 'No', completed_via: 'manual' });
    const q = await person(); await make('transition_event', { ...q, type: 'hospital_admission', source: 'staff', ends_service: false }); const j = await start(q.episode_id, 'm_type');
    expect(await step(j, 'm_type')).toMatchObject({ status: 'done', outcome: 'No', completed_via: 'record', note: 'Answered from the records. Hospital stay or transition: Ends ECM services, No.' });
  });

  it('a record that says otherwise is not talked over', async () => {
    const p = await person(); const i = await start(p.episode_id, 'e_d1'); expect(await task((await step(i, 'e_d1')).task_id!)).toMatchObject({ subject: 'Record whether CenCal asks for more documents' });
    await answer(i, 'e_d1', 'No'); expect(await step(i, 'e_d1')).toMatchObject({ status: 'done', outcome: 'No' });
  });

  it('workflows in use and open tasks get the names, and what the records now answer is closed with the reason, once', async () => {
    // As an earlier edition left it: no names, and answers that no record gave.
    const [version] = await db.query<{ id: string; body: WorkflowBody }>(`select id, body from wf_definition_version where definition_id = $1 and status = 'published'`, [definition.id]);
    const old: WorkflowBody = { ...version!.body, steps: version!.body.steps.map((s) => ({ ...s, task: s.task ? { ...s.task, subject: undefined } : undefined, asks: undefined, next: s.key === 'e_d1' ? s.next.map((b) => ({ ...b, when: undefined, fresh: undefined })) : s.next })) };
    await db.query(`update wf_definition_version set body = $2 where id = $1`, [version!.id, JSON.stringify(old)]); await db.query(`update wf_definition set template_version = 'ZZTEST earlier' where id = $1`, [definition.id]); runtime.forgetVersions();
    const title = (key: string) => old.steps.find((s) => s.key === key)!.title;
    const p = await person(); const i = await start(p.episode_id, 'm_type'); const waits = (await step(i, 'm_type')).task_id!;
    const q = await person(); const j = await start(q.episode_id, 'e_d1'); await make('authorization', { ...q, payer_id: plan, program_id: ecm, type: 'initial', status: 'pended' }); await runtime.idle(); const known = (await step(j, 'e_d1')).task_id!;
    const r = await person(); const k = await start(r.episode_id, 'm_type'); const own = (await step(k, 'm_type')).task_id!;
    for (const id of [waits, known]) await db.query(`update o_task set subject = $2, description = $3 where id = $1`, [id, `Decide: ${title(id === waits ? 'm_type' : 'e_d1')}`, 'ZZTEST words\n\nSelect an outcome on the workflow: Yes or No.']);
    await db.query(`update o_task set subject = 'ZZTEST our own words' where id = $1`, [own]);
    await nameWorkflowTasks(); await runtime.idle();
    expect(await task(waits)).toMatchObject({ status: 'open', subject: 'Decide whether the transition ends ECM', description: expect.stringMatching(/^ZZTEST words\n\n.*Answer on the workflow: Yes or No\.$/) }); expect((await task(own)).subject).toBe('ZZTEST our own words');
    expect((await task(known)).status).toBe('done'); expect(await step(j, 'e_d1')).toMatchObject({ status: 'done', outcome: 'Yes: Form F' });
    const [why] = await db.query<{ summary: string; reason: string | null }>(`select summary, reason from audit_log where record_id = $1 and object = 'task' order by id desc limit 1`, [known]); expect(`${why!.summary} ${why!.reason ?? ''}`).toContain('Answered from the records');
    const count = async () => (await db.query<{ n: number }>(`select count(*)::int as n from audit_log where agency_id = $1`, [ctx.agency.id]))[0]!.n; const before = await count(); await nameWorkflowTasks(); expect(await count()).toBe(before);
  });
});
