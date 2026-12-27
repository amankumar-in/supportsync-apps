// Our own assessment from the choice to the care plan: which form a member gets, the questions as a new version, known answers, warnings, private answers, the contact tier, the clinician who signs,
// and the goals that come out of it. Every person is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import type { Answers, FormDefinition } from '../../src/modules/clinical/forms-eval.js';
import type { RecordRow } from '../../src/platform/types.js';
import { checkDefinition, evaluateForm, openQuestions, suggestTier } from '../../src/modules/clinical/forms-eval.js';
import { ownAssessment } from '../../src/modules/clinical/own-assessment.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
const ask = (answers: Answers, member: Record<string, unknown> = { age: 44, sex_at_birth: 'F' }) => evaluateForm(ownAssessment, answers, { ctx: { member }, today: '2026-12-27' });
describe('the questions', () => {
  it('ask each person only what applies, in the right words', () => {
    expect(checkDefinition(ownAssessment)).toEqual([]);
    const child = ask({ visit_version: 'under_21' }, { age: 8, sex_at_birth: 'M' }); const adult = ask({ visit_version: 'adult' });
    expect(child.pages.find((p) => p.key === 'school')!.visible).toBe(true); expect(adult.pages.find((p) => p.key === 'school')!.visible).toBe(false); expect(child.pages.find((p) => p.key === 'pregnancy')!.visible).toBe(false); expect(adult.pages.find((p) => p.key === 'pregnancy')!.visible).toBe(true);
    expect(child.wording.safety_afraid!.label).toContain('your child'); expect(adult.wording.safety_afraid).toBeUndefined(); expect(child.rows.daily_activities).toHaveLength(8); expect(adult.rows.daily_activities).toHaveLength(17);
  });
  it('keep a warning about safety when its question disappears', () => {
    const e = ask({ visit_version: 'adult', use_pressured: 'yes', safety_afraid: 'yes' }); expect(e.visible.use_pressured).toBe(false); expect(e.alerts.map((a) => a.key)).toEqual(expect.arrayContaining(['pressured', 'hurt']));
  });
  it('suggest a contact tier from reasons and never from blanks', () => {
    const tier = (a: Answers) => suggestTier(ownAssessment, ask({ visit_version: 'adult', ...a }), 'CenCal Health', { today: '2026-12-27' })!;
    expect(tier({}).tier).toBeNull(); expect(tier({}).open).toHaveLength(5); expect(tier({ hospital_last_30: 'yes' }).tier).toBe('high'); expect(tier({ hospital_last_6_months: '1_to_6' }).tier).toBeNull();
    const calm = { hospital_last_30: 'no', hospital_last_6_months: 'more_or_never', conditions_new: 'no', medicine_keeping_up: 'doing_well', connect_support_strength: 'strong', home_living: 'alone', home_eviction_risk: 'no' };
    expect(tier(calm).tier).toBe('low'); expect(tier({ ...calm, home_eviction_risk: 'yes' }).tier).toBe('moderate'); expect(tier({ ...calm, home_housed_since: '2026-11' }).tier).toBe('high'); expect(tier({ ...calm, medicine_missed: 'yes' }).tier).toBe('high'); expect(tier({ ...calm, conditions_new: 'not_sure' }).tier).toBeNull();
  });
});

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('our own assessment at an agency', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let forms: typeof import('../../src/modules/clinical/forms.js'); let actions: typeof import('../../src/platform/actions.js'); let source: typeof import('../../src/modules/planforms/assessment.js').assessmentSource; let switches: typeof import('../../src/modules/platform-console/switches.js');
  let admin: Ctx; let supervisor: Ctx; let cm: Ctx; let clinician: Ctx; let ecm: string; let cencal: string; let n = 0;
  const act = async (ctx: Ctx, name: string, input: unknown) => (await actions.runAction(ctx, name, input)) as any;
  const person = (more: Record<string, unknown> = {}): Promise<RecordRow> => engine.createRecord(admin, 'member', { first_name: 'ZZTEST', last_name: `Own${++n}`, date_of_birth: '1980-05-01', sex_at_birth: 'F', status: 'active', phone: '8055550142', spoken_language: 'spanish', ...more }, { system: true });
  const enrol = (member: string, more: Record<string, unknown> = {}) => engine.createRecord(admin, 'episode', { member_id: member, program_id: ecm, payer_id: cencal, stage: 'enrolled', care_manager_id: cm.user.id, supervisor_id: supervisor.user.id, ...more }, { system: true });
  const flag = async (on: boolean) => { await db.query(`insert into pc_flag (key, name, type, owner_name, created_at, created_by_name) values ('own_assessment','Our own assessment','release','ZZTEST',now(),'ZZTEST') on conflict (key) do nothing`); await db.query(`insert into pc_flag_rule (flag, scope, value, is_on) values ('own_assessment','agency',$1,$2) on conflict (flag, scope, value) do update set is_on = excluded.is_on`, [admin.agency.id, on]); switches.forgetSwitches(); };
  const license = (who: Ctx, type: string) => db.query(`insert into o_staff_credential (agency_id, user_id, type, name, license_type, license_standing, identifier, state, issue_date, expiry_date, verification_status, created_at, updated_at) values ($1,$2,'professional_license','ZZTEST license',$3,'licensed','ZZ12345','CA','2020-01-01','2099-01-01','verified',now(),now())`, [who.agency.id, who.user.id, type]);
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); actions = await import('../../src/platform/actions.js'); await import('../../src/modules/clinical/health.js'); await import('../../src/modules/clinical/transitions.js'); await import('../../src/modules/clinical/assessment-tasks.js'); forms = await import('../../src/modules/clinical/forms.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-own-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Own Agency', slug, timezone: 'America/Los_Angeles' }); const [a] = await db.query<Ctx['agency']>('select * from agency where id = $1', [agency.id]);
    const staff = async (name: string, key: string, credentials: string | null = null): Promise<Ctx> => {
      const email = `${name.split(' ')[0]!.toLowerCase()}@${slug}.test`; const id = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles[key]!, name, email, password: 'violet-Harbor-lamp-1!', ...(credentials ? { credentials } : {}) });
      const [role] = await db.query<{ permissions: string[] }>(`select permissions from role where id = $1`, [agency.roles[key]]); const [m] = await db.query<{ id: string }>(`select id from staff_account where agency_id = $1 and user_id = $2`, [agency.id, id]); const can = (p: string) => role!.permissions.includes('*') || role!.permissions.includes(p);
      return { user: { id, name, email }, agency: a!, membership: { id: m!.id, role_id: agency.roles[key]!, team_id: null, title: null, credentials, preferences: {} }, role: { id: agency.roles[key]!, key, name: key, record_access: 'all' }, permissions: new Set(role!.permissions), can } as unknown as Ctx;
    };
    await db.query(`update role set record_access = 'all' where agency_id = $1`, [agency.id]);
    admin = await staff('Avery Quill', 'agency_admin'); supervisor = await staff('Sam Reed', 'supervisor', 'LCSW'); cm = await staff('Ana Ortiz', 'care_manager'); clinician = await staff('Kim Lane', 'clinician', 'LMFT');
    ecm = (await engine.createRecord(admin, 'program', { name: 'ZZTEST ECM', type: 'ecm', status: 'active' }, { system: true })).id;
    cencal = (await engine.createRecord(admin, 'payer', { name: 'CenCal Health', payer_id: '95386', type: 'medi_cal_mcp' }, { system: true })).id;
    await forms.seedStandardForms(admin, true);
    source = (await import('../../src/modules/planforms/assessment.js')).assessmentSource; switches = await import('../../src/modules/platform-console/switches.js'); await import('../../src/modules/clinical/plan-start.js');
  }, 180_000);
  afterAll(async () => { await db?.pool.end().catch(() => undefined); });

  const start = async (more: Record<string, unknown> = {}) => { const member = await person(more); const episode = await enrol(member.id); const r = await forms.startResponse(cm, { formKey: 'ecm_comprehensive_assessment', memberId: member.id, episodeId: episode.id }); return { member, episode, id: String(r.response.id), def: r.definition as FormDefinition, r }; };
  /** Completes it with every open question marked as not asked, signs it and sends it to the clinician. */
  const finish = async (id: string, answers: Answers) => {
    await forms.saveResponse(cm, id, { visit_method: 'in_person', visit_type: 'initial', home_living: 'alone', safety_afraid: 'no', safety_money: 'no', acuity_tier: 'low', summary_narrative: 'ZZTEST summary', ...answers }, { merge: true });
    const now = await forms.getResponse(cm, id); const open = openQuestions(now.definition, now.evaluation!).map((q) => ({ field: q.field, state: 'not_asked' as const, reason: 'Second visit' }));
    await forms.completeResponse(cm, id, undefined, open); await forms.signResponse(cm, id); return forms.submitResponseForReview(cm, id);
  };

  it('changes nothing while the switch is off', async () => {
    const member = await person(); const episode = await enrol(member.id); expect(await source(admin.agency.id, { episodeId: episode.id })).toMatchObject({ source: 'plan' });
    await expect(forms.startResponse(cm, { formKey: 'ecm_comprehensive_assessment', memberId: member.id, episodeId: episode.id })).rejects.toThrow(/its own assessment form/);
    await expect(act(admin, 'show_assessment_setup', {})).rejects.toThrow(/not available/);
  });

  it('opens ours by default, and the plan’s form where the agency or the plan says so', async () => {
    await flag(true); const member = await person(); const episode = await enrol(member.id); const where = () => source(admin.agency.id, { episodeId: episode.id });
    expect(await where()).toMatchObject({ source: 'agency', choice: { use: 'own', open: false } });
    await act(admin, 'save_assessment_setup', { default: 'ask' }); expect(await where()).toMatchObject({ source: 'agency', choice: { use: 'ask', open: true } });
    await act(admin, 'save_assessment_setup', { plan: { payer_id: cencal, use: 'plan' } }); expect(await where()).toMatchObject({ source: 'plan' });
    await expect(act(admin, 'save_assessment_setup', { plan: { payer_id: cencal, says: 'required' } })).rejects.toThrow(/who confirmed/);
    await act(admin, 'save_assessment_setup', { plan: { payer_id: cencal, says: 'required', confirmed_by: 'ZZTEST Plan contact', confirmed_on: '2026-12-01' } }); await forms.startResponse(cm, { formKey: 'ecm_comprehensive_assessment', memberId: member.id, episodeId: episode.id });
    expect(await where()).toMatchObject({ source: 'plan', choice: { says: 'required', confirmed: { by: 'ZZTEST Plan contact' } } });
    await act(admin, 'save_assessment_setup', { default: 'own', plan: { payer_id: cencal } }); expect(await where()).toMatchObject({ source: 'agency', choice: { use: 'own' } });
    await expect(act(cm, 'save_assessment_setup', { default: 'plan' })).rejects.toThrow();
  });

  it('starts from what is on file with its source, and keeps older assessments on their version', async () => {
    const { r, id } = await start(); const a = r.response.answers as Answers; expect(a).toMatchObject({ visit_version: 'adult', member_first_name: 'ZZTEST' });
    const carried = () => forms.getResponse(cm, id).then((x) => x.response.carried as any); expect((await carried()).values.member_phone).toBeTruthy(); expect((await carried()).values.member_language).toBe('Spanish'); expect((await carried()).sources.member_phone).toBe('Member record');
    await forms.saveResponse(cm, id, {}, { merge: true, confirmed: ['member_phone', 'member_language'] }); expect((await carried()).values.member_phone).toBeUndefined(); expect((await carried()).sources.member_phone).toBe('Member record');
    await flag(false); await db.query(`update o_payer set assessment_source = 'agency_form' where id = $1`, [cencal]); engine.invalidateAgencySetup(admin.agency.id); const old = await start(); expect(old.def.settings?.layout).not.toBe('interview'); expect((await forms.getResponse(cm, id)).definition.settings?.layout).toBe('interview');
    await flag(true); expect((await forms.getResponse(cm, old.id)).definition.settings?.layout).not.toBe('interview'); await db.query(`update o_payer set assessment_source = null where id = $1`, [cencal]);
  });

  it('follows up a safety answer at once, in neutral words', async () => {
    const { id, member } = await start(); await forms.saveResponse(cm, id, { safety_money: 'yes' }, { merge: true });
    const tasks = await db.query<{ subject: string }>(`select subject from o_task where agency_id = $1 and member_id = $2 and deleted_at is null`, [admin.agency.id, member.id]); expect(tasks.some((t) => /safety/i.test(t.subject))).toBe(true); expect(tasks.some((t) => /money/i.test(t.subject))).toBe(false);
  });

  it('brings the result of a screening back into its question', async () => {
    const { id } = await start(); const { id: tool } = await act(cm, 'start_assessment_tool', { response_id: id, field: 'mind_mood_screen', form_key: 'phq2' }); expect((await act(cm, 'start_assessment_tool', { response_id: id, field: 'mind_mood_screen', form_key: 'phq2' })).id).toBe(tool);
    expect(openQuestions(ownAssessment, (await forms.getResponse(supervisor, id)).evaluation!).some((q) => q.field === 'mind_mood_screen')).toBe(true);
    const def = (await forms.getResponse(cm, tool)).definition; const keys = def.pages.flatMap((p) => p.sections.flatMap((s) => s.fields)).filter((f) => ['single_choice', 'scale'].includes(f.type)); await forms.completeResponse(cm, tool, Object.fromEntries(keys.map((f) => [f.key, f.options?.at(-1)?.value ?? 1])));
    const answer = ((await forms.getResponse(supervisor, id)).response.answers as any).mind_mood_screen; expect(answer).toMatchObject({ response_id: tool, done: true }); expect(answer.result).toMatch(/Score/);
  });

  it('needs a reason for another tier and a licensed clinician, and then the care plan starts from it', async () => {
    const { id, episode, member } = await start(); const answers: Answers = { hospital_last_30: 'yes', hospital_reason: 'ZZTEST fall', money_rides: 'yes', transportation_help: 'now', transportation_next: 'Set up rides', food_hungry: 'often', food_help: 'later', use_tobacco: 'yes', substance_help: 'no', goals_top: [{ goal: 'Walk to the park again' }], pcp: { name: 'ZZTEST Dr. Rivera', phone: '8055550111' } };
    await expect(finish(id, answers)).rejects.toThrow(/different contact tier/); await finish(id, { ...answers, acuity_tier: 'high' });
    expect((await db.query(`select 1 from o_care_team_member where member_id = $1 and name = 'ZZTEST Dr. Rivera'`, [member.id])).length).toBe(1);
    await expect(act(cm, 'propose_care_plan', { episode_id: episode.id, from: 'assessment' })).rejects.toThrow(/no signed assessment/); await expect(forms.reviewResponse(supervisor, id, 'approved')).rejects.toThrow(/licensed clinician/);
    await license(supervisor, 'lcsw'); await forms.reviewResponse(supervisor, id, 'approved');
    const [row] = await db.query<any>(`select clinician_name, clinician_license from o_form_response where id = $1`, [id]); expect(row.clinician_name).toBe('Sam Reed'); expect(row.clinician_license).toContain('ZZ12345');
    const [e] = await db.query<any>(`select acuity, acuity_reason from o_episode where id = $1`, [episode.id]); expect(e.acuity).toBe('high'); expect(e.acuity_reason).toContain('Tier 1');
    const p = await act(supervisor, 'propose_care_plan', { episode_id: episode.id, from: 'assessment' }); const goal = (k: string) => p.goals.find((g: any) => g.key === k);
    expect(p.goals[0].text).toBe('Walk to the park again');
    // Three to start with, one of them about health; the others stay on offer.
    expect(p.goals.filter((g: any) => g.first).map((g: any) => g.key).sort()).toEqual(['f_primary_care', 'f_transport', 'm_1']); expect(goal('f_transport')).toMatchObject({ wants: 'now', next: 'Set up rides' }); expect(goal('f_food').wants).toBe('later'); expect(goal('f_tobacco').wants).toBe('no'); expect(goal('f_tobacco').problem).not.toMatch(/tobacco/i); expect(goal('f_after_discharge')).toBeTruthy(); expect(p.no_need.map((x: any) => x.domain)).not.toContain('community_social');
    // The tier says how often to be in contact, on the case and for the next date.
    expect((await db.query<any>(`select contact_days, next_contact_due::text as due, acuity_set_on::text as set_on from o_episode where id = $1`, [episode.id]))[0]).toMatchObject({ contact_days: 7 });
    const mine = async (who: Ctx) => ((await (await import('../../src/modules/casework/my-work.js')).myWork(who)).sections as any).contacts as any[] | undefined; const line = (await mine(cm))!.find((r) => r.episode_id === episode.id); expect(line).toMatchObject({ member_id: member.id, every_days: 7, goal: null }); expect(line.why).toContain('High tier: every 7 days');
    // Each goal brings its first tasks with a day, and nothing is on anybody's list before a person agreed and the plan is approved.
    const rides = goal('f_transport'); expect(rides.interventions.filter((a: any) => a.responsible_type === 'staff')).toMatchObject([{ description: 'Set up rides', days: 7 }]); expect(rides.ideas).toContain('Book the next ride together through the health plan'); expect(JSON.stringify(goal('f_tobacco').interventions)).not.toMatch(/tobacco/i);
    const [first] = rides.interventions; const { sources, next, wants, ideas, key, first: begins, private: told, ...plain } = rides; const made = await act(cm, 'start_care_plan', { episode_id: episode.id, goals: [{ ...plain, interventions: [{ ...first, description: 'ZZTEST Set up rides', days: 3 }] }], later: [goal('f_tobacco').domain] });
    // A need that was left out stays on the plan for later, and approval doesn't ask for its goal.
    const area = made.plan.domainCoverage.find((d: any) => d.key === 'substance_use'); expect(area).toMatchObject({ state: 'later' }); expect(made.plan.problems.join(' ')).not.toContain('Substance use');
    const saved = await db.query<any>(`select i.description, i.due_date::text as due, p.start_date::text as start, i.goal_id from o_care_plan_intervention i join o_care_plan p on p.id = i.care_plan_id where p.id = $1`, [made.care_plan_id]); expect(saved).toHaveLength(1); expect(saved[0].description).toBe('ZZTEST Set up rides'); expect(saved[0].due).toBeTruthy();
    expect(await db.query(`select 1 from o_task where agency_id = $1 and subject like '%ZZTEST Set up rides%'`, [admin.agency.id])).toHaveLength(0);
    // A note opened from the goal starts with it, in the DIRT format beside the others.
    const { noteTemplatesFor, createNote } = await import('../../src/modules/clinical/notes.js'); const dirt = (await noteTemplatesFor(cm, 'phone_contact')).forms.find((f) => f.key === 'note_dirt')!; expect(dirt).toBeTruthy();
    const { note } = await createNote(cm, { member_id: member.id, episode_id: episode.id, type: 'phone_contact', template_form_id: dirt.id, goal_id: saved[0].goal_id }); expect((note.content as any).describe).toContain('Goal: '); expect((note.content as any).treatment_plan).toBe('Next: ZZTEST Set up rides.'); expect((note.goal_links as any[])[0].goal_id).toBe(saved[0].goal_id);
    // A priority set by hand goes back to the program's own rhythm.
    await engine.updateRecord(cm, 'episode', episode.id, { acuity: 'low', acuity_reason: 'ZZTEST Settled' }); expect((await db.query<any>(`select contact_days from o_episode where id = $1`, [episode.id]))[0].contact_days).toBeNull();
    await flag(false); expect(await mine(cm)).toBeUndefined(); await flag(true);
  });

  it('keeps what a young person said in private off every copy, and marks its goal', async () => {
    const { id, episode, def } = await start({ date_of_birth: '2011-05-01' }); await license(clinician, 'lmft');
    await finish(id, { visit_version: 'under_21', use_any: 'yes', use_which: 'ZZTEST secret words', pregnancy_now: 'no', conditions_new: 'yes', acuity_why: 'ZZTEST Seen every week at school' }); await forms.reviewResponse(supervisor, id, 'approved');
    const paper = JSON.stringify(await forms.printResponse(supervisor, id)); expect(paper).not.toContain('secret words'); expect(paper).not.toContain('street drugs'); expect(paper).toContain('never on a copy'); expect(def.settings?.clinicianSigns).toBe(true);
    const { KINDS } = await import('../../src/modules/documents/record-copies.js'); expect(JSON.stringify(await KINDS.form_response!.make(admin, id))).not.toContain('secret words');
    const p = await act(supervisor, 'propose_care_plan', { episode_id: episode.id, from: 'assessment' }); expect(p.goals.find((g: any) => g.key === 'f_sud_treatment')).toMatchObject({ private: true });
  });

  it('opens again when the clinician sends it back', async () => {
    const { id } = await start(); await finish(id, {}); await forms.reviewResponse(supervisor, id, 'returned', 'ZZTEST add the medicines'); const [row] = await db.query<any>(`select status, signed_at, review_status from o_form_response where id = $1`, [id]); expect(row).toMatchObject({ status: 'draft', signed_at: null, review_status: 'returned' });
  });
});
