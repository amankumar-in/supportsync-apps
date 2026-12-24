// A workflow draft before it is used: what the law keeps in it, the test on made-up cases, the approval by a second person, and the history.
// Runs only with a throwaway Postgres database (TEST_DATABASE_URL). Every person and record here is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import type { WorkflowBody } from '../../src/modules/workflow/types.js';

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('a workflow draft', () => {
  let db: typeof import('../../src/db/client.js'); let defs: typeof import('../../src/modules/workflow/definitions.js'); let check: typeof import('../../src/modules/workflow/draft-check.js'); let runtime: typeof import('../../src/modules/workflow/runtime.js');
  let ann: Ctx; let ben: Ctx; let carl: Ctx; let agencyId: string; let id: string;
  const counts = async () => (await db.query(`select (select count(*)::int from o_member where agency_id = $1) as members, (select count(*)::int from o_episode where agency_id = $1) as episodes, (select count(*)::int from o_task where agency_id = $1) as tasks, (select count(*)::int from wf_instance where agency_id = $1) as cases, (select count(*)::int from notification where agency_id = $1) as notices, (select count(*)::int from outbox_message where agency_id = $1) as messages`, [agencyId]))[0];
  const change = (fn: (b: WorkflowBody) => void, by = ann) => defs.patchDraft(agencyId, id, runtime.actorOf(by), fn);
  const step = (b: WorkflowBody, key: string) => b.steps.find((s) => s.key === key)!; const clock = (b: WorkflowBody, key: string) => b.clocks.find((c) => c.key === key)!;

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); check = await import('../../src/modules/workflow/draft-check.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    runtime = await import('../../src/modules/workflow/runtime.js'); defs = await import('../../src/modules/workflow/definitions.js'); await (await import('../../src/modules/workflow/index.js')).initWorkflowModule();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const stamp = Date.now(); const agency = await createAgency({ name: 'ZZTEST Draft Agency', slug: `zztest-draft-${stamp}` }); agencyId = agency.id;
    const [row] = await db.query<Ctx['agency']>(`select * from agency where id = $1`, [agencyId]);
    const person = async (name: string, role: string): Promise<Ctx> => {
      const userId = await addUserToAgency({ agencyId, roleId: agency.roles[role]!, name, email: `${name.toLowerCase().replace(/\s+/g, '.')}.${stamp}@example.test`, password: 'Zztest-only-password-1!' });
      return { user: { id: userId, name, email: '' }, agency: row!, membership: { id: '', role_id: agency.roles[role]!, team_id: null, title: null, credentials: null, preferences: {} }, role: { id: agency.roles[role]!, key: role, name: role, record_access: 'all' }, permissions: new Set(['setup.customize']), can: () => true, ip: 'test', userAgent: 'test' } as unknown as Ctx;
    };
    ann = await person('Ann Author', 'agency_admin'); await person('Sam Supervisor', 'supervisor'); await person('Casey Manager', 'care_manager'); await person('Ira Intake', 'intake_coordinator');
    const engine = await import('../../src/platform/engine.js');
    // The first program of its kind brings its workflow by itself.
    const program = await engine.createRecord(ann, 'program', { name: 'ZZTEST ECM', code: `D${stamp}`.slice(0, 20), type: 'ecm', status: 'active' }, { system: true });
    id = (await defs.createDefinition(agencyId, runtime.actorOf(ann), { name: 'CenCal Health ECM', subjectObject: 'episode', programId: program.id, templateKey: 'cencal_ecm', publish: true })).definition.id;
    ben = await person('Ben Second', 'agency_admin'); carl = await person('Carl Third', 'agency_admin');
  }, 120_000);
  afterAll(async () => { await runtime?.idle(); await db?.pool.end(); });

  it('keeps the steps and the deadlines that the law requires, and says why', async () => {
    const { body } = await defs.getVersion(id, 'published'); const law = body.steps.find((s) => s.source.labels.includes('LAW') && s.source.confirmed && !s.informational && s.completion.mode !== 'auto')!;
    await expect(change((b) => { b.steps = b.steps.filter((s) => s.key !== law.key); for (const s of b.steps) s.next = s.next.filter((n) => n.to !== law.key); })).rejects.toThrow(new RegExp(`“${law.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}” is required by law, so it cannot be removed\\..*Source:`));
    await expect(change((b) => { step(b, law.key).informational = true; })).rejects.toThrow(/shown for information only/);
    await expect(change((b) => { step(b, law.key).source = { ...law.source, labels: ['AGENCY'] }; })).rejects.toThrow(/source cannot be changed/);
    const due = body.clocks.find((c) => c.label === 'LAW' && c.confirmed && c.amount && c.direction === 'after')!;
    await expect(change((b) => { clock(b, due.key).amount = due.amount! + 5; })).rejects.toThrow(/set by law: .*It can be stricter but not longer/);
    await expect(change((b) => { b.clocks = b.clocks.filter((c) => c.key !== due.key); })).rejects.toThrow(/set by law, so it cannot be removed/);
    await expect(change((b) => { clock(b, due.key).confirmed = false; })).rejects.toThrow(/it stays a deadline/);
    // Stricter is allowed, and so is a step of the agency's own.
    const saved = await change((b) => { clock(b, due.key).amount = due.amount! - 1; }); expect(clock(saved.body, due.key).amount).toBe(due.amount! - 1);
    await defs.discardDraft(agencyId, id);
  });

  it('does not turn a length nobody confirmed into a deadline without the place where it was confirmed', async () => {
    const { body } = await defs.getVersion(id, 'published'); const open = body.clocks.find((c) => !c.confirmed)!;
    await expect(change((b) => { Object.assign(clock(b, open.key), { confirmed: true, amount: 10 }); })).rejects.toThrow(/is not confirmed, so it cannot be a deadline yet/);
    await expect(change((b) => { Object.assign(clock(b, open.key), { confirmed: true, amount: 10, label: 'AGENCY' }); })).rejects.toThrow(/is not confirmed/);
    // Somebody else's rule also needs the edition that was read and the day.
    if (open.label !== 'AGENCY') await expect(change((b) => { Object.assign(clock(b, open.key), { confirmed: true, amount: 10, confirmationNote: 'Provider agreement, section 4.2' }); })).rejects.toThrow(/edition of its source and the day/);
    const saved = await change((b) => { Object.assign(clock(b, open.key), { confirmed: true, amount: 10, confirmationNote: 'Provider agreement, section 4.2', edition: '2026', confirmedOn: '2026-12-01' }); });
    expect(saved.problems).toEqual([]); await defs.discardDraft(agencyId, id);
  });

  it('knows an edited template from an untouched one, so that a new edition never replaces what the agency changed', async () => {
    const other = (await defs.createDefinition(agencyId, runtime.actorOf(ann), { name: 'Referral outline', subjectObject: 'referral', templateKey: 'referral_to_enrollment', publish: false })).definition.id;
    await defs.patchDraft(agencyId, other, runtime.actorOf(ann), (b) => { b.steps[0]!.title = 'Welcome the referral'; });
    await db.query(`update wf_definition set template_version = 'an older edition' where id = $1`, [other]);
    expect((await defs.upgradeFromTemplate(agencyId, other, runtime.actorOf(ann))).upgraded).toBe(false); expect((await defs.getVersion(other, 'draft')).body.steps[0]!.title).toBe('Welcome the referral');
  });

  it('walks every path on made-up cases and leaves nothing behind', async () => {
    await change((b) => { step(b, 'c_plan').title = 'Plan outreach with safe contact details'; });
    const before = await counts(); const done = await check.testDraft(ann, id); await runtime.idle();
    if (process.env.SHOW) console.log(done.test!.notes, done.test!.problems, done.test!.cases.map((c) => `${c.name}: ${c.steps.length}, ${c.end}`));
    expect(await counts()).toEqual(before);
    expect(done.test).toMatchObject({ passed: true, current: true, problems: [], by: 'Ann Author' });
    expect(done.test!.reached).toBe(done.test!.steps); const all = done.test!.cases.flatMap((c) => c.steps); expect(all.some((s) => s.owner === 'Casey Manager')).toBe(true); expect(all.some((s) => s.dueConfirmed && s.due)).toBe(true);
    expect(done.changes).toEqual([{ part: 'step', key: 'c_plan', name: 'Plan outreach with safe contact details', kind: 'changed', fields: [{ label: 'Title', before: 'Plan outreach: safe contact, language, best time', after: 'Plan outreach with safe contact details' }] }]);
    // Nothing a person reads holds a stored code.
    const { hasInternalWords } = await import('../../src/lib/words.js'); const said = [...done.test!.notes, ...done.test!.cases.flatMap((c) => [c.name, c.end, ...c.steps.flatMap((s) => [s.title, s.outcome ?? '', ...s.actions])])]; expect(said.filter(hasInternalWords)).toEqual([]);
  }, 180_000);

  it('is used only after a named second person approves exactly what was tested', async () => {
    await expect(check.publishAlone(ann, id)).rejects.toThrow(/Someone else must approve/); await expect(check.askApproval(ann, id, ann.user.id, null)).rejects.toThrow(/another person/);
    const asked = await check.askApproval(ann, id, ben.user.id, 'Clearer title'); expect(asked.approval).toMatchObject({ status: 'waiting', approver: { name: 'Ben Second' }, mine: true, forMe: false, current: true });
    const [task] = await db.query<{ subject: string; assignee_id: string }>(`select subject, assignee_id from o_task where agency_id = $1 and source = 'workflow_setup' and status = 'open'`, [agencyId]); expect(task).toEqual({ subject: 'Review the workflow “CenCal Health ECM”', assignee_id: ben.user.id });
    await expect(check.decideDraft(carl, id, true, null)).rejects.toThrow(/Ben Second was asked/); await expect(check.decideDraft(ann, id, true, null)).rejects.toThrow(/Ben Second was asked/);
    // Until then cases run on the version in use, and a change of the draft ends the question.
    expect((await defs.getDefinition(agencyId, id)).published_version).toBe(1);
    await change((b) => { step(b, 'c_plan').description = 'Ask which number is safe.'; }); await check.withdrawFor(ann, id, true); expect((await check.checkOf(ann, id)).approval?.status).toBe('withdrawn');
    await expect(check.askApproval(ann, id, ben.user.id, null)).rejects.toThrow(/changed after its last test/);
    await check.testDraft(ann, id); await check.askApproval(ann, id, ben.user.id, 'Clearer title');
    await expect(check.decideDraft(ben, id, false, null)).rejects.toThrow(/Describe what needs to change/); const back = await check.decideDraft(ben, id, false, 'Name the safe hours too'); expect(back.approval).toMatchObject({ status: 'returned', comment: 'Name the safe hours too' });
    await check.askApproval(ann, id, ben.user.id, 'Clearer title'); const done = await check.decideDraft(ben, id, true, null); expect(done.published?.version).toBe(2);
    expect((await db.query(`select 1 from o_task where agency_id = $1 and source = 'workflow_setup' and status = 'open'`, [agencyId])).length).toBe(0);
    const [line] = await db.query<{ before: Record<string, Record<string, string>>; after: Record<string, Record<string, string>>; user_name: string; source: string; note: string }>(`select * from setup_change where agency_id = $1 and kind = 'workflow' and item = $2 order by number desc limit 1`, [agencyId, id]);
    expect(line).toMatchObject({ source: 'publish', user_name: 'Ben Second' }); expect(line!.note).toContain('Changed by Ann Author, approved by Ben Second');
    expect(line!.before['Step: Plan outreach with safe contact details']!.Title).toBe('Plan outreach: safe contact, language, best time'); expect(line!.after['Step: Plan outreach with safe contact details']!.Title).toBe('Plan outreach with safe contact details');
  }, 180_000);

  it('keeps the old and the new details in the history, in words', async () => {
    await defs.updateDefinition(agencyId, id, runtime.actorOf(ann), { autoStart: false, programId: null });
    const [line] = await db.query<{ before: Record<string, string>; after: Record<string, string> }>(`select before, after from setup_change where agency_id = $1 and kind = 'workflow' and item = $2 order by number desc limit 1`, [agencyId, id]);
    expect(line!.before).toMatchObject({ Program: 'ZZTEST ECM', 'Starts automatically': 'Yes' }); expect(line!.after).toMatchObject({ Program: 'Every one', 'Starts automatically': 'No' });
  });

  it('writes each change of a rule with its old and new value, and nothing for a save that changed nothing', async () => {
    const auto = await import('../../src/modules/workflow/automation.js'); const { hasInternalWords } = await import('../../src/lib/words.js');
    const body = { trigger: { type: 'stage_changed', to: 'closing' }, conditions: { match: 'all', conditions: [] }, actions: [{ type: 'create_task', subject: 'Call {{member.first_name}} about closing', assignTo: { type: 'record_owner' }, dueIn: { amount: 2, unit: 'business_days' } }] };
    const rule = await auto.saveRule(ann, null, { name: 'Closing call', object: 'episode', body }); const lines = async (kind: string, item: string) => db.query<{ before: Record<string, string> | null; after: Record<string, string> | null }>(`select before, after from setup_change where agency_id = $1 and kind = $2 and item = $3 order by number`, [agencyId, kind, item]);
    const same = await auto.saveRule(ann, rule.id, { name: 'Closing call', object: 'episode', body }); expect(same.version).toBe(1); expect(await lines('automation', rule.id)).toHaveLength(1);
    await auto.saveRule(ann, rule.id, { name: 'Closing call', object: 'episode', body: { ...body, actions: [{ ...body.actions[0]!, dueIn: { amount: 1, unit: 'business_days' } }] } }); await auto.switchRule(ann, rule.id, true); await auto.deleteRule(ann, rule.id);
    const all = await lines('automation', rule.id); expect(all).toHaveLength(4);
    expect(all[1]!.before!['Step 1']).toBe('Create the task “Call … about closing” for the record’s owner, due in 2 business days'); expect(all[1]!.after!['Step 1']).toContain('due in 1 business day'); expect(all[2]).toMatchObject({ before: { On: 'No' }, after: { On: 'Yes' } }); expect(all[3]!.after).toBeNull();
    expect(Object.values(all[0]!.after!).filter(hasInternalWords)).toEqual([]);
  });
});
