// The workflow, automation and approval engines against a real database.
// Runs only when TEST_DATABASE_URL points at a throwaway Postgres database:
//   createdb supportsync_test_wf && TEST_DATABASE_URL=postgres://localhost:5432/supportsync_test_wf npm test
// Every person and record here is fictional.
import { existsSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import type { Run } from '../../src/modules/workflow/runtime.js';
import type { RecordRow } from '../../src/platform/types.js';

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('workflows, automation and approvals with a database', () => {
  let engine: typeof import('../../src/platform/engine.js');
  let db: typeof import('../../src/db/client.js');
  let runtime: typeof import('../../src/modules/workflow/runtime.js');
  let definitions: typeof import('../../src/modules/workflow/definitions.js');
  let automation: typeof import('../../src/modules/workflow/automation.js');
  let approvals: typeof import('../../src/modules/workflow/approvals.js');
  let calendar: typeof import('../../src/modules/workflow/calendar.js');
  let store: typeof import('../../src/modules/workflow/store.js');
  let agencyId: string;
  let admin: Ctx; let supervisor: Ctx; let careManager: Ctx; let intakeA: Ctx; let intakeB: Ctx;
  let program: RecordRow; let payer: RecordRow;
  let definitionId: string;
  let serial = 0;

  const make = (object: string, data: Record<string, unknown>, ctx: Ctx = admin) => engine.createRecord(ctx, object, data, { system: true });
  const settle = () => runtime.idle();
  const steps = async (instanceId: string) => new Map((await db.query<{ step_key: string; status: string; owner_id: string | null; task_id: string | null; due_date: string | null; iteration: number; outcome: string | null; title: string; deadline: { confirmed?: boolean; label?: string; date?: string | null } | null }>(`select * from wf_step where instance_id = $1`, [instanceId])).map((r) => [r.step_key, r]));
  const instanceOf = async (subjectId: string) => (await db.query<{ id: string; status: string; version: number; data: { phases?: Record<string, { status: string }> } }>(`select * from wf_instance where subject_id = $1 order by started_at desc`, [subjectId]))[0];
  const act = <T>(instanceId: string, ctx: Ctx, fn: (run: Run) => Promise<T>) => runtime.withInstance(instanceId, runtime.actorOf(ctx), fn).then(async (value) => { await settle(); return value; });
  const finish = (instanceId: string, ctx: Ctx, key: string, input: { outcome?: string; evidence?: Record<string, unknown>; note?: string } = {}) => act(instanceId, ctx, (run) => run.completeByPerson(ctx, key, input));

  async function newCase(stage: string, extra: Record<string, unknown> = {}, origin = 'hospital') {
    serial += 1;
    const member = await make('member', { first_name: `ZZTEST Case${serial}`, last_name: 'Example', date_of_birth: '1970-02-03', status: 'active' });
    const referral = await make('referral', { program_id: program.id, payer_id: payer.id, member_id: member.id, person_first_name: 'ZZTEST', person_last_name: `Example${serial}`, origin, owner_id: intakeA.user.id });
    const episode = await make('episode', { member_id: member.id, program_id: program.id, payer_id: payer.id, referral_id: referral.id, stage, care_manager_id: careManager.user.id, supervisor_id: supervisor.user.id, owner_id: careManager.user.id, ...extra });
    await settle();
    return { member, referral, episode, instance: (await instanceOf(episode.id))! };
  }

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js');
    db = await import('../../src/db/client.js');
    engine = await import('../../src/platform/engine.js');
    const { runMigrations } = await import('../../src/db/migrate.js');
    const { syncObjectTables } = await import('../../src/platform/ddl.js');
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js');
    await runMigrations();
    await syncObjectTables();
    runtime = await import('../../src/modules/workflow/runtime.js');
    definitions = await import('../../src/modules/workflow/definitions.js');
    automation = await import('../../src/modules/workflow/automation.js');
    approvals = await import('../../src/modules/workflow/approvals.js');
    calendar = await import('../../src/modules/workflow/calendar.js');
    store = await import('../../src/modules/workflow/store.js');
    await (await import('../../src/modules/workflow/index.js')).initWorkflowModule();

    const stamp = Date.now();
    const agency = await createAgency({ name: 'ZZTEST Workflow Agency', slug: `zztest-wf-${stamp}` });
    agencyId = agency.id;
    const [agencyRow] = await db.query<Ctx['agency']>(`select * from agency where id = $1`, [agency.id]);
    const person = async (name: string, role: string): Promise<Ctx> => {
      const id = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles[role]!, name, email: `${name.toLowerCase().replace(/\s+/g, '.')}.${stamp}@example.test`, password: 'Zztest-only-password-1!' });
      return { user: { id, name, email: '' }, agency: agencyRow!, membership: { id: '', role_id: agency.roles[role]!, team_id: null, title: null, credentials: null, preferences: {} }, role: { id: agency.roles[role]!, key: role, name: role, record_access: 'all' }, permissions: new Set(), can: (p) => !(role === 'care_manager' && p === 'setup.customize'), ip: 'test', userAgent: 'test' };
    };
    admin = await person('Avery Admin', 'agency_admin');
    supervisor = await person('Sam Supervisor', 'supervisor');
    careManager = await person('Casey Caremanager', 'care_manager');
    intakeA = await person('Ira Intake', 'intake_coordinator');
    intakeB = await person('Jo Intake', 'intake_coordinator');
    program = await make('program', { name: 'Enhanced Care Management', code: `ECM${stamp}`.slice(0, 20), type: 'ecm', status: 'active' });
    payer = await make('payer', { name: 'CenCal Health (fictional test payer)', type: 'medi_cal_mcp', status: 'active' });
    const installed = await definitions.createDefinition(agencyId, runtime.actorOf(admin), { name: 'CenCal Health ECM', subjectObject: 'episode', programId: program.id, payerId: payer.id, templateKey: 'cencal_ecm', publish: true });
    definitionId = installed.definition.id;
  }, 120_000);

  afterAll(async () => {
    await runtime?.idle();
    await db?.pool.end();
  });

  it('installs the template once and publishes version 1', async () => {
    const again = await definitions.createDefinition(agencyId, runtime.actorOf(admin), { name: 'CenCal Health ECM', subjectObject: 'episode', programId: program.id, payerId: payer.id, templateKey: 'cencal_ecm', publish: true });
    expect(again.existing).toBe(true);
    expect(again.definition.id).toBe(definitionId);
    const list = await definitions.listDefinitions(agencyId) as Array<{ id: string; published_version: number }>;
    expect(list.find((d) => d.id === definitionId)?.published_version).toBe(1);
    const version = await definitions.getVersion(definitionId, 'published');
    expect(version.body.steps).toHaveLength(186);
  });

  it('starts by itself when an episode is created, and opens the first step with an owner and a task', async () => {
    const { episode, instance } = await newCase('referral');
    expect(instance.status).toBe('active');
    const rows = await steps(instance.id);
    expect(rows.size).toBe(186);
    expect(rows.get('a_inbox')!.status).toBe('done');
    expect(instance.data.phases?.p1?.status).toBe('done');
    // Phase 1 steps that happened before the record existed are not left hanging.
    expect(rows.get('a_recv')!.status).toBe('skipped');
    // Standards and side inputs are shown for context and never become work.
    expect(rows.get('a_std')!.status).toBe('not_started');
    // The episode already has its member, so "Search for an existing person record" completes from the record.
    expect(rows.get('b_ident')!.status).toBe('done');
    const first = rows.get('b_dup')!;
    expect(first.status).toBe('available');
    expect([intakeA.user.id, intakeB.user.id]).toContain(first.owner_id);
    const task = await engine.getRecord(admin, 'task', first.task_id!, { system: true });
    expect(task).toMatchObject({ status: 'open', source: 'workflow', source_key: `wf:${instance.id}:b_dup`, episode_id: episode.id, assignee_id: first.owner_id });
    // No second instance for the same episode.
    const definition = await definitions.getDefinition(agencyId, definitionId);
    expect((await runtime.startInstance(definition, episode.id, runtime.actorOf(admin))).started).toBe(false);
  });

  it('records the way in that the referral came by, and leaves no step of it open', async () => {
    for (const [origin, done, not] of [['plan_assignment_file', ['a_start', 'a_recv', 'a_conf', 'a_import'], ['a_manual', 'a_alt']], ['plan_portal', ['a_start', 'a_recv', 'a_conf', 'a_manual'], ['a_import', 'a_alt']], ['hospital', ['a_alt', 'a_refrec', 'a_altkey'], ['a_start', 'a_recv']]] as const) {
      const { instance } = await newCase('referral', {}, origin); const rows = await steps(instance.id);
      for (const key of [...done, 'a_inbox']) expect(rows.get(key)!.status, `${origin}: ${key}`).toBe('done');
      for (const key of not) expect(rows.get(key)!.status, `${origin}: ${key}`).toBe('skipped');
      expect(rows.get('b_dup')!.status).toBe('available');
    }
  });

  it('keeps a step and its task in step, both ways', async () => {
    const { instance, referral } = await newCase('referral');
    const referralId = referral.id;
    let rows = await steps(instance.id);
    const owner = rows.get('b_dup')!.owner_id === intakeA.user.id ? intakeA : intakeB;
    const decision = rows.get('b_dup')!;
    expect(decision.status).toBe('available');
    // Starting the task starts the step…
    await engine.updateRecord(owner, 'task', decision.task_id!, { status: 'in_progress' }, { system: true });
    await settle();
    expect((await steps(instance.id)).get('b_dup')!.status).toBe('in_progress');
    // …marking a decision's task done cannot answer it, so the step waits for an outcome…
    await engine.updateRecord(owner, 'task', decision.task_id!, { status: 'done' }, { system: true });
    await settle();
    expect((await steps(instance.id)).get('b_dup')).toMatchObject({ status: 'in_progress', outcome: null });
    await expect(finish(instance.id, owner, 'b_dup')).rejects.toThrow(/Choose an outcome/);
    // "Yes" must agree with the records: identity is certain only once the member was confirmed on the referral.
    await expect(finish(instance.id, owner, 'b_dup', { outcome: 'Yes' })).rejects.toThrow(/No record shows/);
    await engine.updateRecord(admin, 'referral', referralId, { identity_confirmed_at: '2026-11-01T18:00:00Z', identity_confirmed_how: 'Test: a person chose the member' }, { system: true });
    await finish(instance.id, owner, 'b_dup', { outcome: 'Yes' }).catch(() => undefined);
    await settle();
    rows = await steps(instance.id);
    expect(rows.get('b_dup')).toMatchObject({ status: 'done', outcome: 'Yes' });
    // …and finishing a step on the workflow closes its task.
    const next = rows.get('b_elem')!;
    // The referral elements step cannot be ticked: it completes when the referral carries them.
    await expect(finish(instance.id, owner, 'b_elem')).rejects.toThrow(/This step completes automatically when it’s on record/);
    await engine.updateRecord(owner, 'referral', referralId, { person_dob: '1970-02-03' }, { system: true });
    await settle();
    const task = await engine.getRecord(admin, 'task', next.task_id!, { system: true });
    expect(task.status).toBe('done');
    expect(task.completed_by).toBe(owner.user.id);
    // Reassigning the task reassigns the step.
    rows = await steps(instance.id);
    const pof = rows.get('b_pof')!;
    await engine.updateRecord(supervisor, 'task', pof.task_id!, { assignee_id: careManager.user.id }, { system: true });
    await settle();
    expect((await steps(instance.id)).get('b_pof')!.owner_id).toBe(careManager.user.id);
    // Cancelling a task skips its step with the reason on record, and the workflow moves on.
    await engine.updateRecord(careManager, 'task', pof.task_id!, { status: 'cancelled', cancel_reason: 'ZZTEST no longer needed' }, { system: true });
    await settle();
    rows = await steps(instance.id);
    expect(rows.get('b_pof')!.status).toBe('skipped');
    expect(rows.get('b_elig')!.status).toBe('available');
    const events = await db.query<{ type: string; actor_name: string }>(`select type, actor_name from wf_event where instance_id = $1 and step_key = 'b_pof' order by id`, [instance.id]);
    expect(events.map((e) => e.type)).toEqual(expect.arrayContaining(['step_available', 'step_reassigned', 'step_skipped']));
    expect(events.at(-1)!.actor_name).toBe('Casey Caremanager');
  });

  it('walks intake to assessment: records complete steps, deadlines come from their clocks', async () => {
    const { episode, member, instance, referral } = await newCase('referral');
    const done = (key: string, input: Parameters<typeof finish>[3] = {}) => finish(instance.id, supervisor, key, input);
    await engine.updateRecord(supervisor, 'referral', referral.id, { ...{ identity_confirmed_at: '2026-11-01T18:00:00Z', identity_confirmed_how: 'Test: a person chose the member' }, person_dob: '1970-02-03' }, { system: true });
    await settle();
    expect((await steps(instance.id)).get('b_dup')).toMatchObject({ status: 'done', outcome: 'Yes' });
    expect((await steps(instance.id)).get('b_elem')!.status).toBe('done');
    // Nobody is named as "Qualified reviewer" yet, so the step goes to the supervisor and says so.
    let rows = await steps(instance.id);
    expect(rows.get('b_pof')!.owner_id).toBe(supervisor.user.id);
    const pofTask = await engine.getRecord(admin, 'task', rows.get('b_pof')!.task_id!, { system: true });
    expect(String(pofTask.description)).toContain('Nobody has the responsibility “Qualified reviewer” yet');
    // No task text shows a missing value as "undefined" (review 21 Dec).
    const texts = await db.query<{ description: string | null }>(`select description from o_task where agency_id = $1 and description like '%undefined%'`, [admin.agency.id]);
    expect(texts).toEqual([]);
    // The populations the plan or the referral lists do not attest anything. A reviewer ticks what they have ascertained, with evidence.
    await engine.updateRecord(supervisor, 'episode', episode.id, { populations: ['avoidable_utilization'] }, { system: true });
    await settle();
    expect((await steps(instance.id)).get('b_pof')!.status).toBe('available');
    await expect(done('b_pof')).rejects.toThrow(/Add what is needed/);
    await expect(done('b_pof', { evidence: { populations: [], basis: 'x' } })).rejects.toThrow(/Add what is needed/);
    await done('b_pof', { evidence: { populations: ['avoidable_utilization'], basis: 'Fictional: hospital discharge papers' } });
    expect(await engine.getRecord(admin, 'episode', episode.id, { system: true })).toMatchObject({ populations_confirmed: ['avoidable_utilization'], populations_confirmed_by: supervisor.user.id });
    // The eligibility step cannot be ticked off by hand: it completes when an eligibility check is on the episode.
    await expect(done('b_elig')).rejects.toThrow(/This step completes automatically when it’s on record/);
    await engine.updateRecord(admin, 'episode', episode.id, { eligibility_verified_on: calendar.dateInZone(new Date(), 'America/Los_Angeles') }, { system: true });
    await settle();
    expect((await steps(instance.id)).get('b_elig')!.status).toBe('done');
    // With the check and the date of birth on record, "Eligible?" answers itself.
    expect((await steps(instance.id)).get('b_eligdec')).toMatchObject({ status: 'done', outcome: 'Yes' }); await done('b_excl', { evidence: { duplicative: false } });
    rows = await steps(instance.id);
    // A Lead Care Manager alone is not enough: the step asks for a backup too.
    expect(rows.get('b_assign')!.status).toBe('available');
    await engine.updateRecord(supervisor, 'episode', episode.id, { backup_care_manager_id: supervisor.user.id }, { system: true });
    await settle();
    rows = await steps(instance.id);
    // Both are on the episode, so "assign" completes from the record; the referral came from a hospital, so the plan did not assign it.
    expect(rows.get('b_assign')!.status).toBe('done');
    expect(rows.get('b_src')).toMatchObject({ status: 'done', outcome: 'No' });
    expect((await engine.getRecord(admin, 'episode', episode.id, { system: true })).assigned_on).toBeTruthy();
    // Sending the referral to the plan needs the confirmation.
    await expect(done('b_refsend')).rejects.toThrow(/Confirmation reference/);
    // The plan's own referral form, completed here and recorded as sent, completes the step from that record. (Where
    // the plan's blank PDFs are not on this machine, the person's confirmation completes it instead.)
    const blanks = process.env.PLANFORM_BLANK_DIR ?? path.resolve(process.cwd(), '../../research/SupportSync_Handoff_Addendum_A1/blanks');
    if (existsSync(path.join(blanks, 'REF-ADULT.pdf'))) {
      process.env.PLANFORM_BLANK_DIR = blanks;
      process.env.UPLOAD_DIR ??= await mkdtemp(path.join(os.tmpdir(), 'zztest-wf-'));
      const forms = await import('../../src/modules/planforms/forms.js');
      await engine.updateRecord(admin, 'payer', payer.id, { form_set: 'cencal_ecm' }, { system: true });
      const org = await make('organization', { name: 'ZZTEST Referring Clinic' });
      await engine.updateRecord(admin, 'referral', referral.id, { source_organization_id: org.id, referrer_name: 'Casey Planner', referrer_phone: '8055550140', referrer_email: 'casey@example.invalid', referral_date: '2026-11-01' }, { system: true });
      await engine.updateRecord(admin, 'member', member.id, { phone: '8055550170' }, { system: true });
      const form = await forms.start(supervisor, { formId: 'REF-ADULT', episodeId: episode.id });
      // The records answer everything but whom ECM is for: a person ticks that.
      const { todo } = await forms.view(supervisor, form.id); expect(todo.map((t) => t.label)).toEqual(['Population of focus']);
      const [name, on] = todo[0]!.control.split('|') as [string, string]; await forms.save(supervisor, form.id, { checks: { [name]: on } });
      await forms.finalize(supervisor, form.id, { statement: true });
      await settle();
      expect((await steps(instance.id)).get('b_refsend')!.status).not.toBe('done');
      await forms.send(supervisor, form.id, { via: 'portal', reference: 'Fictional portal reference 0001' });
      await settle();
      expect((await steps(instance.id)).get('b_refsend')).toMatchObject({ status: 'done' });
    } else await done('b_refsend', { evidence: { confirmation: 'Fictional portal reference 0001' } });
    await done('e_d1', { outcome: 'No' });
    rows = await steps(instance.id);
    expect(rows.get('e_d2')!.status).toBe('available');
    // The plan's approval is recorded on the authorization; the decision, the "record it" step and the clocks follow from it.
    await make('authorization', { member_id: member.id, episode_id: episode.id, payer_id: payer.id, program_id: program.id, status: 'approved', decision_on: '2026-12-01', start_date: '2026-12-01', end_date: '2027-11-30', plan_reference: 'W0000001' }, supervisor);
    await settle();
    rows = await steps(instance.id);
    expect(rows.get('e_d2')).toMatchObject({ status: 'done', outcome: 'Yes' });
    expect(rows.get('e_rec')!.status).toBe('done');
    expect(rows.get('e_clocks')!.status).toBe('done');
    const after = await engine.getRecord(admin, 'episode', episode.id, { system: true });
    expect(after.assessment_due).toBe('2026-12-31'); // 30 days after the decision (PLAN)
    expect(after.care_plan_due).toBe('2027-01-30'); // 60 days after the decision (PLAN)
    expect(rows.get('f_form')).toMatchObject({ status: 'done', outcome: 'Yes' });
    expect(rows.get('f_assess')!.status).toBe('available');
    expect(rows.get('f_assess')!.owner_id).toBe(careManager.user.id);
    // The assessment step completes from a completed assessment form, not a tick.
    await expect(done('f_assess')).rejects.toThrow(/This step completes automatically when it’s on record/);
    await done('f_assess', { override: true, reason: 'Test: assessment kept on paper' } as never); await done('f_scr', { outcome: 'No' });
    // "Approved?" answers itself from the review queue, and cannot be answered against it.
    await expect(done('f_rev', { outcome: 'Yes' })).rejects.toThrow(/No record shows/);
    await make('review_item', { type: 'assessment', member_id: member.id, episode_id: episode.id, status: 'approved', summary: 'ZZTEST assessment review' }, supervisor);
    await settle();
    expect((await steps(instance.id)).get('f_rev')).toMatchObject({ status: 'done', outcome: 'Yes' });
    await done('f_sign', { evidence: { signed_copy: 'Fictional: scanned to the chart' } });
    rows = await steps(instance.id);
    const upload = rows.get('f_up')!;
    expect(upload).toMatchObject({ status: 'available', due_date: '2026-12-31' });
    expect(upload.deadline).toMatchObject({ confirmed: true, label: 'PLAN', date: '2026-12-31' });
    expect((await engine.getRecord(admin, 'task', upload.task_id!, { system: true })).due_date).toBe('2026-12-31');
    // Each clock and its task name the version that made them and what the date is counted from. A corrected date replaces the open deadline and keeps the old one; finished steps stay as they were (PROG-005, PROG-006, PROG-033).
    expect(upload.deadline).toMatchObject({ version: expect.stringMatching(/, version \d+$/), anchor: { what: expect.any(String), on: '2026-12-01' } }); expect((await engine.getRecord(admin, 'task', upload.task_id!, { system: true })).rule_version).toBe((upload.deadline as any).version);
    const finished = JSON.stringify(rows.get('f_sign')); await engine.updateRecord(admin, 'episode', episode.id, { assessment_due: '2026-12-29' }, { system: true, reason: 'ZZTEST date corrected' }); await settle(); const moved = (await steps(instance.id)).get('f_up')!;
    expect(moved.deadline).toMatchObject({ date: '2026-12-29', version: (upload.deadline as any).version, was: [{ date: '2026-12-31', passed: expect.any(Boolean) }] }); expect(JSON.stringify((await steps(instance.id)).get('f_sign'))).toBe(finished);
    expect(await db.query(`select 1 from wf_event where instance_id = $1 and type = 'deadline_replaced' and step_key = 'f_up'`, [instance.id])).toHaveLength(1);
    await engine.updateRecord(admin, 'episode', episode.id, { assessment_due: '2026-12-31' }, { system: true }); await settle();
    // The care plan clock started when the assessment was signed.
    expect(rows.get('g_timer')!.status).toBe('done');
    expect(rows.get('g_draft')!.status).toBe('available');
    const fresh = (await instanceOf(episode.id))!;
    expect(fresh.data.phases?.p5?.status).toBe('done');
    expect(fresh.data.phases?.p2?.status).toBe('done');

    const view = await runtime.withInstance(instance.id, runtime.actorOf(supervisor), (run) => runtime.progress(run, { name: 'CenCal Health ECM', published_version: 1 }));
    expect(view.phases.find((p) => p.key === 'p5')!.status).toBe('done');
    expect(view.current.map((s) => s.key)).toEqual(expect.arrayContaining(['f_up', 'g_draft']));
    expect(view.upcoming.find((d) => d.stepKey === 'f_up')).toMatchObject({ date: '2026-12-31', confirmed: true });
    // Unconfirmed clocks are listed as "not confirmed" with no date; confirmed ones carry their date.
    expect(view.clocks.find((c) => c.key === 'reauthorization_alert')).toMatchObject({ display: 'not_confirmed', date: null });
    expect(view.clocks.find((c) => c.key === 'assessment_due')).toMatchObject({ display: 'rule', date: '2026-12-31' });
  });

  it('follows the records in whatever order the work was done, and never answers for a person', async () => {
    // Everything below is recorded before anyone opens the workflow: the review's Delia case.
    const { episode, member, instance } = await newCase('outreach', { exclusion_screened_on: '2026-11-01' });
    expect((await steps(instance.id)).get('c_plan')!.status).toBe('available');
    await make('authorization', { member_id: member.id, episode_id: episode.id, payer_id: payer.id, program_id: program.id, status: 'approved', decision_on: '2026-12-01', start_date: '2026-12-01', end_date: '2027-11-30', plan_reference: 'W0000002' }, supervisor);
    await settle();
    let rows = await steps(instance.id);
    // The plan's decision is on record, so its steps are done, but nobody has contacted the member yet.
    expect(rows.get('e_req')!.status).toBe('done');
    expect(rows.get('e_rec')!.status).toBe('done');
    // An approval answers "Pended for info?" too, and the step says which record told it.
    expect(rows.get('e_d1')).toMatchObject({ status: 'done', outcome: 'No', note: 'Authorization: Status, Approved (Dec 1, 2026).' });
    expect(rows.get('c_plan')!.status).toBe('available');
    expect(rows.get('d_choice')!.status).toBe('not_started');
    expect(rows.get('f_assess')!.status).toBe('available');
    // A later attempt that did not reach the member does not undo the agreement already recorded.
    await engine.updateRecord(careManager, 'episode', episode.id, { engagement_status: 'accepted' }, { system: true });
    await make('outreach_attempt', { member_id: member.id, episode_id: episode.id, method: 'phone', outcome: 'left_message', staff_id: careManager.user.id }, careManager);
    await settle();
    rows = await steps(instance.id);
    expect(rows.get('c_plan')).toMatchObject({ status: 'skipped' });
    expect(rows.get('c_eng')!.status).toBe('done');
    expect(['done', 'skipped']).toContain(rows.get('c_attempt')!.status);
    expect((await instanceOf(episode.id))!.data.phases?.p3?.status).toBe('done');
    // The consent choice was never recorded, so consent stays open however far the rest has gone.
    expect(rows.get('d_crit')!.status).toBe('available');
    const view = await runtime.withInstance(instance.id, runtime.actorOf(supervisor), (run) => runtime.progress(run, { name: 'CenCal Health ECM', published_version: 1 }));
    expect(view.current.map((s) => s.key)).toEqual(expect.arrayContaining(['d_crit', 'f_assess']));
    expect(view.current.map((s) => s.key)).not.toContain('c_plan');
    // Nobody is named for a step the software passed, and saving something else names nobody either.
    const [passed] = await db.query<{ completed_by: string }>(`select completed_by from wf_step where instance_id = $1 and step_key = 'c_plan'`, [instance.id]);
    expect(passed!.completed_by).toBe(store.SYSTEM_USER_ID);
    // Every step on record is finished once: looking again changes nothing.
    const before = JSON.stringify([...(await steps(instance.id)).entries()].map(([k, r]) => [k, r.status, r.iteration]));
    await runtime.withInstance(instance.id, runtime.actorOf(supervisor), (run) => run.reevaluate(null)); await settle();
    expect(JSON.stringify([...(await steps(instance.id)).entries()].map(([k, r]) => [k, r.status, r.iteration]))).toBe(before);
  });

  it('keeps attestation from software and trainees, and goes on past a step skipped ahead of time', async () => {
    const { episode, instance } = await newCase('referral');
    await expect(engine.updateRecord(await store.systemCtx(agencyId), 'episode', episode.id, { populations_confirmed: ['homeless_adult'], populations_evidence: 'x' }, { system: true })).rejects.toThrow(/qualified reviewer/);
    await expect(engine.updateRecord(supervisor, 'episode', episode.id, { populations_confirmed: ['homeless_adult'] })).rejects.toThrow(/evidence/);
    await act(instance.id, supervisor, (run) => run.skipByPerson(supervisor, 'b_dup', 'Test: identity settled by phone', 'Yes'));
    expect((await steps(instance.id)).get('b_elem')!.status).not.toBe('not_started');
  });

  it('starts part-way for a case already under way, and loops back for another outreach attempt', async () => {
    const { episode, member, instance } = await newCase('outreach', { exclusion_screened_on: '2026-11-01' });
    let rows = await steps(instance.id);
    expect(rows.get('b_ident')!.status).toBe('skipped');
    expect(rows.get('c_plan')).toMatchObject({ status: 'available', owner_id: careManager.user.id });
    await finish(instance.id, careManager, 'c_plan');
    // "Attempt contact" completes when an attempt is logged, not by ticking it.
    await expect(finish(instance.id, careManager, 'c_attempt')).rejects.toThrow(/This step completes automatically when it’s on record/);
    await make('outreach_attempt', { member_id: member.id, episode_id: episode.id, method: 'phone', outcome: 'left_message', staff_id: careManager.user.id }, careManager);
    await settle();
    rows = await steps(instance.id);
    expect(rows.get('c_d1')).toMatchObject({ status: 'done', outcome: 'No' });
    // One attempt of the four the policy asks for: "attempts used up?" answers itself and loops back.
    expect(rows.get('c_d3')).toMatchObject({ status: 'done', outcome: 'No: try again' });
    expect(rows.get('c_attempt')).toMatchObject({ status: 'available', iteration: 2 });
    expect(rows.get('c_d1')!.status).toBe('done'); // from the first pass, until the loop reaches it again
    await make('outreach_attempt', { member_id: member.id, episode_id: episode.id, method: 'in_person', outcome: 'reached', staff_id: careManager.user.id }, careManager);
    await settle();
    rows = await steps(instance.id);
    expect(rows.get('c_d1')).toMatchObject({ status: 'done', outcome: 'Yes', iteration: 2 });
    expect(rows.get('c_d2')!.status).toBe('available');
    expect(rows.get('c_d3')!.status).toBe('done'); // not reopened: the second pass did not go that way
    // Agreeing to take part moves to consent; declining would have gone to closure.
    await expect(finish(instance.id, careManager, 'c_d2', { outcome: 'Yes' })).rejects.toThrow(/No record shows/);
    await engine.updateRecord(careManager, 'episode', episode.id, { engagement_status: 'accepted' }, { system: true });
    await settle();
    rows = await steps(instance.id);
    expect(rows.get('d_crit')!.status).toBe('available');
    expect((await instanceOf(episode.id))!.data.phases?.p3?.status).toBe('done');
    // The three AB 133 questions are answered Yes or No (No is an answer), and the answers are kept on the episode.
    await expect(finish(instance.id, careManager, 'd_crit', { evidence: { managed_care: true } })).rejects.toThrow(/Add what is needed/);
    await finish(instance.id, careManager, 'd_crit', { evidence: { managed_care: true, bh_services: false, ji_prerelease: false } });
    const [answers] = await db.query<Record<string, unknown>>(`select ab133_managed_care, ab133_bh_services, ab133_ji_prerelease from o_episode where id = $1`, [episode.id]);
    expect(answers).toEqual({ ab133_managed_care: true, ab133_bh_services: false, ab133_ji_prerelease: false });
    expect((await steps(instance.id)).get('d_crit')!.status).toBe('done');
    expect(rows.get('c_utr')!.status).toBe('skipped');
  });

  it('lets only a supervisor override, with a reason, and writes who did what', async () => {
    const { instance } = await newCase('outreach', { exclusion_screened_on: '2026-11-01' });
    await expect(act(instance.id, careManager, (run) => run.skipByPerson(careManager, 'c_plan', 'Not needed'))).rejects.toThrow(/Only a supervisor/);
    await expect(act(instance.id, supervisor, (run) => run.skipByPerson(supervisor, 'c_plan', ' '))).rejects.toThrow(/reason/);
    await act(instance.id, supervisor, (run) => run.skipByPerson(supervisor, 'c_plan', 'Outreach plan agreed at intake'));
    let rows = await steps(instance.id);
    expect(rows.get('c_plan')!.status).toBe('skipped');
    expect(rows.get('c_attempt')!.status).toBe('available');
    await act(instance.id, supervisor, (run) => run.reopen(supervisor, 'c_plan', 'Plan needs redoing'));
    rows = await steps(instance.id);
    expect(rows.get('c_plan')).toMatchObject({ status: 'available', iteration: 2 });
    await act(instance.id, supervisor, (run) => run.reassign(supervisor, 'c_plan', intakeA.user.id, 'Covering'));
    await act(instance.id, supervisor, (run) => run.changeDueDate(supervisor, 'c_plan', '2026-01-05', 'Agreed with the care manager'));
    rows = await steps(instance.id);
    expect(rows.get('c_plan')).toMatchObject({ owner_id: intakeA.user.id, due_date: '2026-01-05' });
    const task = await engine.getRecord(admin, 'task', rows.get('c_plan')!.task_id!, { system: true });
    expect(task).toMatchObject({ assignee_id: intakeA.user.id, due_date: '2026-01-05' });
    const log = await db.query<{ type: string; actor_name: string; detail: Record<string, unknown> }>(`select type, actor_name, detail from wf_event where instance_id = $1 and step_key = 'c_plan' order by id`, [instance.id]);
    expect(log.map((e) => e.type)).toEqual(expect.arrayContaining(['step_skipped', 'step_reopened', 'step_reassigned', 'due_date_changed']));
    expect(log.find((e) => e.type === 'due_date_changed')).toMatchObject({ actor_name: 'Sam Supervisor', detail: { to: '2026-01-05', reason: 'Agreed with the care manager' } });
  });

  it('reminds and escalates once, however often the clock runs', async () => {
    const { instance } = await newCase('outreach', { exclusion_screened_on: '2026-11-01' });
    const today = calendar.dateInZone(new Date(), 'America/Los_Angeles');
    await act(instance.id, supervisor, (run) => run.changeDueDate(supervisor, 'c_plan', calendar.addCalendarDays(today, 1), 'Test: due tomorrow'));
    const count = async (userId: string, kind: string) => (await db.query<{ count: number }>(`select count(*)::int as count from notification where agency_id = $1 and user_id = $2 and kind = $3`, [agencyId, userId, kind]))[0]!.count;
    const before = await count(careManager.user.id, 'reminder');
    expect((await runtime.tickWorkflows(agencyId)).reminders).toBe(1);
    expect((await runtime.tickWorkflows(agencyId)).reminders).toBe(0);
    expect(await count(careManager.user.id, 'reminder')).toBe(before + 1);
    // Three days past due: the supervisor is told once. The notice names the step and the episode number, not the member.
    await act(instance.id, supervisor, (run) => run.changeDueDate(supervisor, 'c_plan', calendar.addCalendarDays(today, -3), 'Test: overdue'));
    const escalationsBefore = await count(supervisor.user.id, 'escalation');
    expect((await runtime.tickWorkflows(agencyId)).escalations).toBe(1);
    expect((await runtime.tickWorkflows(agencyId)).escalations).toBe(0);
    expect(await count(supervisor.user.id, 'escalation')).toBe(escalationsBefore + 1);
    const [notice] = await db.query<{ title: string }>(`select title from notification where agency_id = $1 and user_id = $2 and kind = 'escalation' order by created_at desc limit 1`, [agencyId, supervisor.user.id]);
    expect(notice!.title).toMatch(/^Overdue by 3 days: Plan the first con.*\(EP-\d+\)$/);
    expect(notice!.title).not.toContain('ZZTEST');
  });

  it('keeps running instances on their version until a new one is applied on purpose', async () => {
    const { episode, instance } = await newCase('outreach', { exclusion_screened_on: '2026-11-01' });
    const actor = runtime.actorOf(admin);
    await definitions.patchDraft(agencyId, definitionId, actor, (body) => {
      body.steps.find((s) => s.key === 'c_plan')!.title = 'Plan outreach with the member’s safe contact details';
      body.steps.find((s) => s.key === 'c_cc')!.title = 'Outreach reference from the plan';
    });
    const published = await definitions.publishDraft(agencyId, definitionId, actor, 'Reworded two steps');
    expect(published.version).toBe(2);
    expect(published.runningOnOlder).toBeGreaterThan(0);
    expect((await instanceOf(episode.id))!.version).toBe(1);
    expect((await steps(instance.id)).get('c_plan')!.title).toBe('Plan outreach: safe contact, language, best time');
    // A new episode starts on the new version.
    const later = await newCase('outreach', { exclusion_screened_on: '2026-11-01' });
    expect(later.instance.version).toBe(2);
    expect((await steps(later.instance.id)).get('c_plan')!.title).toContain('safe contact details');
    const diff = definitions.diffBodies((await definitions.getVersion(definitionId, 1)).body, (await definitions.getVersion(definitionId, 2)).body);
    expect(diff.changedSteps.map((s) => s.key).sort()).toEqual(['c_cc', 'c_plan']);
    const preview = await definitions.applyVersion(agencyId, definitionId, actor, { instanceIds: [instance.id], dryRun: true });
    expect(preview.instances[0]).toMatchObject({ fromVersion: 1, toVersion: 2, stepsRenamed: 2 });
    expect((await instanceOf(episode.id))!.version).toBe(1);
    await definitions.applyVersion(agencyId, definitionId, actor, { instanceIds: [instance.id] });
    expect((await instanceOf(episode.id))!.version).toBe(2);
    const rows = await steps(instance.id);
    expect(rows.get('c_plan')).toMatchObject({ status: 'available', title: 'Plan outreach with the member’s safe contact details' });
    // A stricter rule opens again what the software finished by itself under the old one, and leaves a person's own work alone.
    const early = await newCase('referral', { exclusion_screened_on: '2026-11-01' });
    expect((await steps(early.instance.id)).get('b_excl')!.status).toBe('done');
    await definitions.patchDraft(agencyId, definitionId, actor, (body) => {
      body.steps.find((s) => s.key === 'b_excl')!.completion.field!.conditions.push({ field: 'subject.duplicative_program_name', op: 'is_not_empty' });
    });
    await definitions.publishDraft(agencyId, definitionId, actor, 'Exclusion screening names the program');
    await definitions.applyVersion(agencyId, definitionId, actor, { instanceIds: [early.instance.id] });
    expect((await steps(early.instance.id)).get('b_excl')!.status).toBe('available');
  });

  it('shares new website leads out in turn and sets the call task for the next business day', async () => {
    await automation.installStarterRules(agencyId);
    expect((await automation.installStarterRules(agencyId)).created).toEqual([]);
    const leads: RecordRow[] = [];
    for (let i = 0; i < 6; i++) leads.push(await make('lead', { first_name: `ZZTEST Lead${i}`, last_name: 'Example', source: 'website_form', owner_id: null }));
    await settle();
    const owners = await Promise.all(leads.map(async (lead) => (await engine.getRecord(admin, 'lead', lead.id, { system: true })).owner_id as string));
    const counts = owners.reduce<Record<string, number>>((acc, id) => ({ ...acc, [id]: (acc[id] ?? 0) + 1 }), {});
    expect(counts).toEqual({ [intakeA.user.id]: 3, [intakeB.user.id]: 3 });
    // Strictly in turn: never the same person twice running.
    for (let i = 1; i < owners.length; i++) expect(owners[i]).not.toBe(owners[i - 1]);
    const tasks = await engine.listRecords(admin, 'task', { filters: [{ field: 'lead_id', op: 'eq', value: leads[0]!.id }], system: true });
    const setup = await store.agencySetup(agencyId);
    expect(tasks.records).toHaveLength(1);
    expect(tasks.records[0]).toMatchObject({ subject: 'Call lead LD-000001', assignee_id: owners[0], type: 'call', priority: 'high', due_date: calendar.addBusinessDays(calendar.dateInZone(new Date(), 'America/Los_Angeles'), 1, setup.calendar) });
    // A lead from somewhere else is left alone.
    const walkIn = await make('lead', { first_name: 'ZZTEST Walkin', source: 'walk_in', owner_id: null });
    expect((await engine.getRecord(admin, 'lead', walkIn.id, { system: true })).owner_id).toBeNull();
    const [rule] = await db.query<{ id: string; run_count: number; last_status: string }>(`select id, run_count, last_status from auto_rule where agency_id = $1 and seed_key = 'lead_website_round_robin'`, [agencyId]);
    expect(rule).toMatchObject({ run_count: 6, last_status: 'success' });
    const runs = await db.query<{ status: string; steps: Array<{ type: string; status: string }> }>(`select status, steps from auto_run where rule_id = $1`, [rule!.id]);
    expect(runs).toHaveLength(6);
    expect(runs.every((r) => r.status === 'success' && r.steps.map((s) => s.type).join() === 'assign_owner,create_task')).toBe(true);
  });

  it('tests a rule on a chosen record without changing anything', async () => {
    const lead = await make('lead', { first_name: 'ZZTEST Dry', last_name: 'Run', source: 'phone_call', owner_id: null });
    const [rule] = await db.query<{ id: string }>(`select id from auto_rule where agency_id = $1 and seed_key = 'lead_website_round_robin'`, [agencyId]);
    const stored = await automation.getRule(agencyId, rule!.id);
    const miss = await automation.testRule(admin, 'lead', stored.body, lead.id, stored);
    expect(miss).toMatchObject({ status: 'conditions_not_met', conditionsMet: false });
    expect(miss.conditions[0]).toMatchObject({ field: 'source', passed: false, actual: 'phone_call' });
    const hit = await automation.testRule(admin, 'lead', { ...stored.body, conditions: undefined }, lead.id);
    expect(hit.status).toBe('dry_run');
    expect(hit.results.map((r) => r.status)).toEqual(['would_do', 'would_do']);
    expect((await engine.getRecord(admin, 'lead', lead.id, { system: true })).owner_id).toBeNull();
    expect((await engine.listRecords(admin, 'task', { filters: [{ field: 'lead_id', op: 'eq', value: lead.id }], system: true })).total).toBe(0);
  });

  it('runs a rule from any of its triggers, and the Otherwise actions when the conditions are not met', async () => {
    const rule = await automation.saveRule(admin, null, {
      name: 'ZZTEST two triggers', object: 'lead', enabled: true,
      body: { trigger: { type: 'record_created' }, more: [{ type: 'record_updated' }], conditions: { match: 'all', conditions: [{ field: 'first_name', op: 'eq', value: 'ZZTEST Yes' }] },
        actions: [{ type: 'create_task', subject: 'Call the lead', assignee: { type: 'user', userId: intakeA.user.id } }], otherwise: [{ type: 'create_task', subject: 'Check the lead', assignee: { type: 'user', userId: intakeA.user.id } }] },
    });
    const subjects = async (id: string) => (await engine.listRecords(admin, 'task', { filters: [{ field: 'lead_id', op: 'eq', value: id }], system: true })).records.map((t) => t.subject).sort();
    const lead = await make('lead', { first_name: 'ZZTEST No', source: 'walk_in' }); await settle();
    expect(await subjects(lead.id)).toEqual(['Check the lead']);
    await engine.updateRecord(admin, 'lead', lead.id, { first_name: 'ZZTEST Yes' }, { system: true }); await settle();
    expect(await subjects(lead.id)).toEqual(['Call the lead', 'Check the lead']);
    await db.query(`update auto_rule set enabled = false where id = $1`, [rule.id]); automation.forgetRules(agencyId);
  });

  it('runs a rule of one program only on the cases of that program', async () => {
    const other = await make('program', { name: 'ZZTEST Other program', type: 'ccm' });
    const rule = await automation.saveRule(admin, null, {
      name: 'ZZTEST one program', object: 'episode', enabled: true,
      body: { trigger: { type: 'record_created' }, conditions: { match: 'all', conditions: [{ field: 'program_id', op: 'eq', value: other.id }] }, actions: [{ type: 'create_task', subject: 'Send the welcome papers', assignee: { type: 'user', userId: intakeA.user.id } }] },
    });
    const open = async (programId: string) => {
      const member = await make('member', { first_name: 'ZZTEST', last_name: `Program${(serial += 1)}`, date_of_birth: '1970-02-03', status: 'active' });
      const episode = await make('episode', { member_id: member.id, program_id: programId, stage: 'referral' }); await settle();
      return (await db.query<{ n: number }>(`select count(*)::int as n from auto_run where rule_id = $1 and record_id = $2 and status = 'success'`, [rule.id, episode.id]))[0]!.n;
    };
    expect(await open(other.id)).toBe(1); expect(await open(program.id)).toBe(0);
    await db.query(`update auto_rule set enabled = false where id = $1`, [rule.id]); automation.forgetRules(agencyId);
  });

  it('stops a rule that would set itself off again', async () => {
    const rule = await automation.saveRule(admin, null, {
      name: 'ZZTEST loop', object: 'lead', enabled: true,
      body: { trigger: { type: 'record_updated' }, conditions: { match: 'all', conditions: [{ field: 'first_name', op: 'eq', value: 'ZZTEST Loop' }] }, actions: [{ type: 'update_fields', values: { source_detail: 'Touched {{updated_at}} {{contact_attempts}}', best_time: '{{source_detail}}' } }] },
    });
    const lead = await make('lead', { first_name: 'ZZTEST Loop', source: 'phone_call' });
    await engine.updateRecord(admin, 'lead', lead.id, { last_name: 'Example' }, { system: true });
    await settle();
    const runs = await db.query<{ status: string; error: string | null }>(`select status, error from auto_run where rule_id = $1 order by started_at`, [rule.id]);
    // The rule's own change sets it off once more, and that second run is refused.
    expect(runs.map((r) => r.status).sort()).toEqual(['stopped_loop', 'success']);
    expect(runs.find((r) => r.status === 'stopped_loop')!.error).toMatch(/already ran on this record/);
    await db.query(`update auto_rule set enabled = false where id = $1`, [rule.id]);
    automation.forgetRules(agencyId);
  });

  it('runs a date-based rule once: referral not acknowledged in 2 business days', async () => {
    const setup = await store.agencySetup(agencyId);
    const today = calendar.dateInZone(new Date(), 'America/Los_Angeles');
    const threeBusinessDaysAgo = new Date(`${calendar.addBusinessDays(today, -3, setup.calendar)}T18:00:00Z`);
    const stale = await make('referral', { program_id: program.id, person_first_name: 'ZZTEST', person_last_name: 'Waiting', received_at: threeBusinessDaysAgo.toISOString(), owner_id: intakeA.user.id });
    const fresh = await make('referral', { program_id: program.id, person_first_name: 'ZZTEST', person_last_name: 'Fresh', owner_id: intakeA.user.id });
    const acknowledged = await make('referral', { program_id: program.id, person_first_name: 'ZZTEST', person_last_name: 'Acked', received_at: threeBusinessDaysAgo.toISOString(), acknowledged_at: new Date().toISOString(), owner_id: intakeA.user.id });
    const [rule] = await db.query<{ id: string }>(`select id from auto_rule where agency_id = $1 and seed_key = 'referral_not_acknowledged'`, [agencyId]);
    automation.resetTimedChecks();
    const first = await automation.tickAutomation(agencyId);
    expect(first.dateRuns).toBe(1);
    automation.resetTimedChecks();
    expect((await automation.tickAutomation(agencyId)).dateRuns).toBe(0);
    const runs = await db.query<{ record_id: string; status: string }>(`select record_id, status from auto_run where rule_id = $1`, [rule!.id]);
    expect(runs).toEqual([{ record_id: stale.id, status: 'success' }]);
    expect(runs.some((r) => r.record_id === fresh.id || r.record_id === acknowledged.id)).toBe(false);
    // Nobody has a supervisor on their profile here, so the notice goes to a supervisor by the rule's fallback. It names the referral number only.
    const [notice] = await db.query<{ title: string; user_id: string }>(`select title, user_id from notification where agency_id = $1 and kind = 'automation' order by created_at desc limit 1`, [agencyId]);
    expect(notice).toMatchObject({ user_id: supervisor.user.id });
    expect(notice!.title).toMatch(/^Referral REF-\d+ has not been acknowledged$/);
  });

  it('waits, then carries on from where it stopped', async () => {
    const rule = await automation.saveRule(admin, null, {
      name: 'ZZTEST wait', object: 'lead', enabled: true,
      body: { trigger: { type: 'field_changed', field: 'status', to: 'contacted' }, actions: [{ type: 'update_fields', values: { best_time: 'Before the wait' } }, { type: 'wait', duration: { amount: 2, unit: 'hours' } }, { type: 'notify', to: { type: 'triggering_user' }, title: 'Follow up with this lead' }] },
    });
    const lead = await make('lead', { first_name: 'ZZTEST Wait', source: 'phone_call' });
    await engine.updateRecord(intakeA, 'lead', lead.id, { status: 'contacted' }, { system: true });
    const [run] = await db.query<{ id: string; status: string; next_index: number; resume_at: Date }>(`select * from auto_run where rule_id = $1`, [rule.id]);
    expect(run).toMatchObject({ status: 'waiting', next_index: 2 });
    expect(run!.resume_at.getTime()).toBeGreaterThan(Date.now() + 110 * 60_000);
    expect((await automation.tickAutomation(agencyId)).resumed).toBe(0);
    await db.query(`update auto_run set resume_at = now() - interval '1 minute' where id = $1`, [run!.id]);
    expect((await automation.tickAutomation(agencyId)).resumed).toBe(1);
    const [after] = await db.query<{ status: string; steps: Array<{ type: string; status: string }> }>(`select status, steps from auto_run where id = $1`, [run!.id]);
    expect(after!.status).toBe('success');
    expect(after!.steps.map((s) => `${s.type}:${s.status}`)).toEqual(['update_fields:done', 'wait:waiting', 'notify:done']);
    const [notice] = await db.query<{ title: string }>(`select title from notification where agency_id = $1 and user_id = $2 and kind = 'automation' order by created_at desc limit 1`, [agencyId, intakeA.user.id]);
    expect(notice!.title).toBe('Follow up with this lead');
    await db.query(`update auto_rule set enabled = false where id = $1`, [rule.id]);
    automation.forgetRules(agencyId);
  });

  it('locks fields while an approval is pending and answers the workflow when it is decided', async () => {
    await approvals.installStarterApprovals(agencyId);
    const { episode, instance } = await newCase('enrolled', { care_plan_done: '2026-11-20', assessment_done: '2026-11-10', enrolled_on: '2026-11-01' });
    // An enrolled case with its care plan done starts in the ongoing phase: the routine is switched on, nothing is ticked off.
    let rows = await steps(instance.id);
    expect((await instanceOf(episode.id))!.data.phases?.p8?.status).toBe('active');
    expect(rows.get('h_contact')).toMatchObject({ status: 'available', task_id: null });
    // Closure is started by hand; the supervisor's decision step is reached after the reasons and the handoff plan.
    await act(instance.id, careManager, (run) => run.startPhase('p14', 'Member met their goals'));
    await finish(instance.id, careManager, 'n_rev');
    await finish(instance.id, careManager, 'n_dec', { outcome: 'Yes' });
    expect((await engine.getRecord(admin, 'episode', episode.id, { system: true })).stage).toBe('closing');
    await engine.updateRecord(careManager, 'episode', episode.id, { closure_reason: '1' }, { system: true });
    await settle();
    await finish(instance.id, careManager, 'n_hand');
    rows = await steps(instance.id);
    // Nobody approves what was not sent yet: until then the care manager is asked to send it.
    expect(rows.get('n_sup')).toMatchObject({ status: 'available', owner_id: careManager.user.id, task_name: 'Send the closing of the case for approval' });

    await engine.updateRecord(careManager, 'episode', episode.id, { closure_reason: '1' }, { system: true });
    const request = await approvals.submitForApproval(careManager, 'episode_closure', episode.id, 'Goals met');
    expect(request.steps[0]).toMatchObject({ status: 'pending', approverIds: [supervisor.user.id] });
    expect((await steps(instance.id)).get('n_sup')).toMatchObject({ status: 'available', owner_id: supervisor.user.id, task_name: 'Approve or return the closing of the case' });
    await expect(approvals.submitForApproval(careManager, 'episode_closure', episode.id)).rejects.toThrow(/already waiting/);
    // A new supervisor takes over what waits for the old one, and nothing of a request whose approver was chosen another way.
    const approver = async () => (await db.query<{ steps: any[] }>(`select steps from approval_request where id = $1`, [request.id]))[0]!.steps[0].approverIds;
    const rule = async (type: string, more = {}) => { await db.query(`update approval_process set body = jsonb_set(body, '{steps,0,approver}', $2::jsonb) where id = $1`, [request.process_id, JSON.stringify({ type, ...more })]); };
    const [was] = await db.query<{ approver: { type: string } }>(`select body->'steps'->0->'approver' as approver from approval_process where id = $1`, [request.process_id]); const { type, ...rest } = was!.approver;
    await rule('user', { userId: supervisor.user.id }); expect(await approvals.supervisorChanged(agencyId, careManager.user.id, supervisor.user.id, admin.user.id)).toBe(0); expect(await approver()).toEqual([supervisor.user.id]);
    await rule('supervisor_of_submitter'); expect(await approvals.supervisorChanged(agencyId, careManager.user.id, supervisor.user.id, admin.user.id)).toBe(1); expect(await approver()).toEqual([admin.user.id]);
    expect(await approvals.supervisorChanged(agencyId, careManager.user.id, admin.user.id, supervisor.user.id)).toBe(1); await rule(type, rest);
    // Locked fields cannot change while it waits; other fields can.
    await expect(engine.updateRecord(careManager, 'episode', episode.id, { closure_reason: '3' }, { system: true })).rejects.toThrow(/waiting for approval/);
    await engine.updateRecord(careManager, 'episode', episode.id, { summary: 'Fictional summary' }, { system: true });
    await expect(approvals.decide(careManager, request.id, 'approve')).rejects.toThrow(/not an approver/);
    await expect(approvals.decide(supervisor, request.id, 'reject', ' ')).rejects.toThrow(/Enter why you’re rejecting it, so the requester knows what to change/);
    // An approver hands the request on; an administrator moves somebody else's with a reason; nobody else can, and the person who asked never gets it (CUST-134).
    const { runAction } = await import('../../src/platform/actions.js'); const move = (ctx: Ctx, to: string, more = {}) => runAction(ctx, 'reassign_approval', { request_id: request.id, to, ...more });
    await expect(move(careManager, admin.user.id)).rejects.toThrow(/Only the approver or an administrator/);
    await expect(move(supervisor, careManager.user.id)).rejects.toThrow(/asked can’t approve/);
    await expect(move(supervisor, supervisor.user.id)).rejects.toThrow(/already an approver/);
    await move(supervisor, admin.user.id); expect(await approver()).toEqual([admin.user.id]);
    const [told] = await db.query<{ link: string }>(`select link from notification where agency_id = $1 and user_id = $2 and kind = 'approval' order by created_at desc limit 1`, [agencyId, admin.user.id]); expect(told!.link).toBe(`/tasks?kind=approve&request=${request.id}`);
    await move(admin, supervisor.user.id); await expect(move(admin, admin.user.id)).rejects.toThrow(/Reason is required/);
    await move(admin, admin.user.id, { reason: 'Away this week' }); await move(admin, supervisor.user.id); expect(await approver()).toEqual([supervisor.user.id]);
    // Approvals whose approver the rules name cannot be pointed at somebody else or turned off (CUST-138).
    const process = await approvals.getProcess(agencyId, request.process_id); approvals.fixApprover('episode_closure', ['supervisor']); const said = { name: process.name, object: process.object, body: process.body };
    await expect(approvals.saveProcess(admin, process.id, { ...said, enabled: false })).rejects.toThrow(/fixed rule/);
    await expect(approvals.saveProcess(admin, process.id, { ...said, enabled: true, body: { ...process.body, steps: [{ label: 'Anybody', approver: { type: 'user', userId: admin.user.id } }] } })).rejects.toThrow(/fixed rule/);
    await expect(move(supervisor, admin.user.id)).rejects.toThrow(/can’t decide/); await approvals.saveProcess(admin, process.id, { ...said, enabled: true });
    const decided = await approvals.decide(supervisor, request.id, 'approve', 'Agreed');
    await settle();
    expect(decided.status).toBe('approved');
    const after = await engine.getRecord(admin, 'episode', episode.id, { system: true });
    expect(after.closure_approved_by).toBe(supervisor.user.id);
    // The approval answered the workflow's decision, and the lock is lifted.
    rows = await steps(instance.id);
    expect(rows.get('n_sup')).toMatchObject({ status: 'done', outcome: 'Yes' });
    expect(rows.get('n_send')!.status).toBe('available');
    await engine.updateRecord(careManager, 'episode', episode.id, { closure_notes: 'Fictional note' }, { system: true });
    // Closing the episode completes the workflow.
    await finish(instance.id, supervisor, 'n_send', { evidence: { confirmation: 'Fictional reference' } });
    // The plan's response is read from the record: the step completes when a person records it.
    await engine.updateRecord(careManager, 'episode', episode.id, { closure_plan_response_on: '2026-12-01' }, { system: true });
    await settle();
    expect((await steps(instance.id)).get('n_rec')!.status).toBe('done');
    expect((await steps(instance.id)).get('n_close')!.status).toBe('available');
    await engine.updateRecord(careManager, 'episode', episode.id, { stage: 'closed' }, { system: true });
    await settle();
    const ended = (await instanceOf(episode.id))!;
    expect(ended.status).toBe('completed');
    rows = await steps(instance.id);
    expect(rows.get('n_end')!.status).toBe('done');
    expect([...rows.values()].filter((r) => ['available', 'in_progress', 'blocked'].includes(r.status))).toHaveLength(0);
  });

  it('counts running business-day deadlines again after the calendar changes, and keeps both dates', async () => {
    // Uses a case that the tests above left running. The template's business-day steps come late in a case; a running step is marked as one, with the date an older calendar gave.
    const [step] = await db.query<{ id: string; due: string; instance_id: string }>(`update wf_step set deadline = jsonb_set(jsonb_set(deadline, '{unit}', '"business_days"'), '{date}', to_jsonb(to_char(due_date - 3, 'YYYY-MM-DD'))), due_date = due_date - 3
      where id = (select s.id from wf_step s join wf_instance i on i.id = s.instance_id where s.agency_id = $1 and i.status = 'active' and s.status = 'available' and s.due_date is not null and s.deadline ? 'date' and not (s.deadline ? 'overridden') order by s.step_key limit 1) returning id, instance_id, to_char(due_date, 'YYYY-MM-DD') as due`, [agencyId]);
    expect(step).toBeTruthy();
    expect(await runtime.recountDeadlines(agencyId)).toBeGreaterThan(0);
    await settle();
    const [after] = await db.query<{ due: string }>(`select to_char(due_date, 'YYYY-MM-DD') as due from wf_step where id = $1`, [step!.id]);
    expect(after!.due > step!.due).toBe(true);
    const [event] = await db.query<{ detail: { from: string; to: string } }>(`select detail from wf_event where instance_id = $1 and type = 'deadline_moved'`, [step!.instance_id]);
    expect(event!.detail).toMatchObject({ from: step!.due, to: after!.due });
  });

  it('writes what a deadline rests on onto its task, names the backup, and says when a deadline is unverified', async () => {
    const tasks = await db.query<{ deadline_label: string | null; due_date_basis: string | null; description: string }>(`select deadline_label, due_date_basis, description from o_task where agency_id = $1 and source = 'workflow' and deadline_label is not null`, [agencyId]);
    expect(tasks.length).toBeGreaterThan(0);
    for (const t of tasks) expect(['Law or DHCS policy', 'Plan document', 'Agency setting', 'Not confirmed']).toContain(t.deadline_label);
    for (const t of tasks.filter((x) => x.deadline_label === 'Not confirmed')) expect(t.due_date_basis).toMatch(/^Deadline unverified/);
    // A step without a deadline says nothing about one, also when another step led to it.
    const free = await db.query<{ deadline_label: string | null; due_date_basis: string | null; description: string | null }>(`select t.deadline_label, t.due_date_basis, t.description from o_task t join wf_step s on s.task_id::text = t.id::text where t.agency_id = $1 and s.deadline ? 'from' and not (s.deadline ? 'label')`, [agencyId]);
    expect(free.length).toBeGreaterThan(0); for (const t of free) { expect(t.deadline_label).toBeNull(); expect(`${t.due_date_basis} ${t.description}`).not.toMatch(/unverified/i); }
    const member = await make('member', { first_name: 'ZZTEST Backup', last_name: 'Example', date_of_birth: '1970-02-03', status: 'active' });
    const episode = await make('episode', { member_id: member.id, program_id: program.id, payer_id: payer.id, stage: 'referral', care_manager_id: careManager.user.id, backup_care_manager_id: intakeB.user.id, supervisor_id: supervisor.user.id });
    await settle();
    const made = await db.query<{ assignee_id: string; backup_assignee_id: string | null }>(`select assignee_id, backup_assignee_id from o_task where agency_id = $1 and episode_id = $2 and source = 'workflow'`, [agencyId, episode.id]);
    expect(made.length).toBeGreaterThan(0);
    for (const t of made.filter((x) => x.assignee_id !== intakeB.user.id)) expect(t.backup_assignee_id).toBe(intakeB.user.id);
  });

  it('tells the supervisor once when a deadline is at risk, and follows up on a plan’s deadline without calling staff late', async () => {
    const [a, b] = await db.query<{ id: string; instance_id: string; step_key: string }>(
      `select s.id, s.instance_id, s.step_key from wf_step s join wf_instance i on i.id = s.instance_id where s.agency_id = $1 and i.status = 'active' and s.status = 'available' and not s.routine and s.owner_id = $2 and not exists (select 1 from wf_event e where e.instance_id = s.instance_id and e.step_key = s.step_key and e.type = 'step_escalated') order by s.id limit 2`, [agencyId, careManager.user.id]);
    const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
    const set = (id: string, due: string, party: string) => db.query(`update wf_step set due_date = $2::date, escalated_at = null, reminders_sent = '[]', deadline = $3 where id = $1`, [id, due, JSON.stringify({ confirmed: true, label: 'LAW', party, reminders: [], escalateAfterDays: 0, escalateTo: 'supervisor', text: 'ZZTEST rule', date: due })]);
    await set(a!.id, day(1), 'agency'); await set(b!.id, day(-3), 'plan');
    await runtime.tickWorkflows(agencyId); await runtime.tickWorkflows(agencyId);
    expect(await db.query(`select 1 from notification where agency_id = $1 and user_id = $2 and title like 'At risk%' and body = 'ZZTEST rule'`, [agencyId, supervisor.user.id])).toHaveLength(1);
    expect(await db.query(`select 1 from o_task where agency_id = $1 and source_key = $2`, [agencyId, `wfplan:${b!.instance_id}:${b!.step_key}`])).toHaveLength(1);
    expect(await db.query(`select 1 from wf_event where agency_id = $1 and instance_id = $2 and step_key = $3 and type = 'step_escalated' and at > now() - interval '1 minute'`, [agencyId, b!.instance_id, b!.step_key])).toHaveLength(0);
  });

  it('lets no rule sign, send a claim or move a date the law sets', async () => {
    const { lockedForRules } = await import('../../src/modules/workflow/actions.js');
    const [step] = await db.query<{ task_id: string }>(`select task_id from wf_step where agency_id = $1 and task_id is not null and deadline->>'label' = 'LAW' and (deadline->>'confirmed')::boolean limit 1`, [agencyId]);
    expect(await lockedForRules(agencyId, 'task', step!.task_id, { due_date: '2027-01-01' })).toMatch(/law or a health plan/);
    expect(await lockedForRules(agencyId, 'note', 'x', { signed_at: 'now' })).toMatch(/Rules can’t sign, attest or verify/);
    expect(await lockedForRules(agencyId, 'claim', 'x', { status: 'sent' })).toMatch(/claim/);
    expect(await lockedForRules(agencyId, 'task', step!.task_id, { priority: 'high' })).toBeNull();
  });
});
