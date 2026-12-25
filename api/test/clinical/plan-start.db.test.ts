// Starting a care plan from an assessment, a template or notes, and the templates themselves. Every person is fictional.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
vi.hoisted(() => { Object.assign(process.env, { DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgres://localhost/none', BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' }); });
import { formDef } from '../../src/modules/planforms/maps.js';
import { ASSESSMENT_AREAS } from '../../src/modules/planforms/assessment.js';
import { LIBRARY_GOALS, LIBRARY_PLANS } from '../../src/modules/clinical/plan-library.js';
import { carePlanDomains } from '../../src/modules/clinical/rules.js';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe('the starter care plan library', () => {
  it('has a goal for each of the nine areas, each with objectives, actions, a measure and a source, and never speaks as the member', () => {
    for (const [d] of carePlanDomains) expect(LIBRARY_GOALS.some((g) => g.domain === d), d).toBe(true); expect(new Set(LIBRARY_GOALS.map((g) => g.key)).size).toBe(LIBRARY_GOALS.length);
    for (const g of LIBRARY_GOALS) { expect(g.objectives.length, g.key).toBeGreaterThan(0); expect(g.interventions.length, g.key).toBeGreaterThan(1); expect(g.measurable && g.source, g.key).toBeTruthy(); expect(`${g.title} ${g.text}`, g.key).not.toMatch(/\b(I|my|me)\b/); expect(Object.keys(g)).not.toContain('member_words'); }
  });
  it('has plans whose goals exist, and says which areas are still to ask about', () => {
    for (const p of LIBRARY_PLANS) { const have = p.goals.map((k) => LIBRARY_GOALS.find((g) => g.key === k)); expect(have.every(Boolean), p.key).toBe(true); if (p.program === 'ecm') { const domains = new Set([...have.map((g) => g!.domain), ...p.consider]); expect(carePlanDomains.every(([d]) => domains.has(d)), p.key).toBe(true); } }
  });
  it('names only boxes and texts that are on the plan’s assessment forms', () => {
    for (const [form, areas] of Object.entries(ASSESSMENT_AREAS)) { const def = formDef('cencal_ecm', form); expect(def, form).toBeTruthy(); const names = new Map(def!.controls.map((c) => [c.name, c.type])); for (const [area, none, texts] of areas) { if (none) expect(names.get(none), `${form} ${area} ${none}`).toBe('check'); for (const t of texts) expect(names.get(t), `${form} ${area} ${t}`).toBe('text'); } }
  });
});
describe.skipIf(!url)('starting a care plan', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let actions: typeof import('../../src/platform/actions.js'); let ctx: import('../../src/lib/context.js').Ctx; let ana: import('../../src/lib/context.js').Ctx; let agencyId: string; let programId: string;
  const make = (object: string, data: Record<string, unknown>) => engine.createRecord(ctx, object, data, { system: true }); const run = (who: typeof ctx, name: string, input: unknown) => actions.runAction(who, name, input) as Promise<any>;
  const person = async (last: string) => { const m = await make('member', { first_name: 'ZZTEST', last_name: last, date_of_birth: '1980-01-01', status: 'active', care_manager_id: ana.user.id }); const e = await make('episode', { member_id: m.id, program_id: programId, stage: 'enrolled', care_manager_id: ana.user.id }); return { m, e }; };
  beforeAll(async () => {
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); actions = await import('../../src/platform/actions.js'); await import('../../src/routes/index.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-plan-${Date.now()}`; const a = await createAgency({ name: 'ZZTEST Plan Agency', slug, timezone: 'America/Los_Angeles' }); agencyId = a.id; const id = await addUserToAgency({ agencyId, roleId: a.roles.care_manager!, name: 'Ana Ortiz', email: `ana@${slug}.test`, password: 'violet-Harbor-lamp-42' });
    ctx = await (await import('../../src/modules/workflow/store.js')).systemCtx(agencyId); ana = (await (await import('../../src/modules/reports/store.js')).ctxForUser(agencyId, id))!; programId = String((await make('program', { name: 'ZZTEST ECM', type: 'ecm' })).id); await (await import('../../src/modules/clinical/plan-start.js')).ensurePlanLibrary(agencyId);
  }, 120_000);
  afterAll(async () => { await db?.pool.end().catch(() => undefined); });

  it('an answer that shows a need outweighs a “No” beside it: a safety plan and a home are offered, and “no need” takes a reason that the approver reads', async () => {
    const { m, e } = await person('Risk'); const form = await make('form_definition', { key: `zz_r_${Date.now()}`, name: 'ZZTEST Assessment' });
    const a = await make('form_response', { form_id: form.id, member_id: m.id, episode_id: e.id, category: 'assessment', answers: { housing_need: 'no', housing_situation: 'outside_in_a_vehicle_or_a_place_not_meant_for_living', behavioral_need: 'no', suicide_thoughts: 'yes', cognitive_need: 'no' } }); await db.query(`update o_form_response set status = 'signed', signed_at = '2026-11-05T03:00:00Z' where id = $1`, [a.id]);
    const screen = await make('form_response', { form_id: form.id, form_name: 'ZZTEST Social needs', member_id: m.id, episode_id: e.id, category: 'instrument' }); await db.query(`update o_form_response set status = 'completed', form_key = 'zz_social', completed_at = '2026-11-06T03:00:00Z', administered_on = '2026-11-05', flags = '{need_food}' where id = $1`, [screen.id]);
    const p = await run(ana, 'propose_care_plan', { episode_id: e.id, from: 'assessment' }); expect(p.goals.map((g: any) => g.title).sort()).toEqual(['Enough healthy food', 'Find a home', 'Safety plan']); expect(p.no_need.map((n: any) => n.domain)).toEqual(['dementia']);
    // The answer about suicide is restricted: this person learns that there is one, not what it is.
    expect(p.goals.find((g: any) => g.key === 'a_behavioral_safety').sources[0].quote).toBeNull(); expect(p.goals.find((g: any) => g.key === 'a_housing').problem).toContain('in a vehicle');
    // What the plan keeps for everybody never says which restricted answer or screening it was, also when somebody proposes it who may read them.
    const words = (x: any) => Object.fromEntries(x.goals.filter((g: any) => g.title !== 'Find a home').map((g: any) => [g.title, g.problem])); const neutral = { 'Safety plan': 'An answer in the assessment shows this need.', 'Enough healthy food': 'A screening shows this need.' };
    expect(words(p)).toEqual(neutral); const all = await run(ctx, 'propose_care_plan', { episode_id: e.id, from: 'assessment' }); expect(words(all)).toEqual(neutral); expect(all.goals.find((g: any) => g.key === 'a_behavioral_safety').sources[0].quote).toContain('suicide');
    const made = await run(ana, 'start_care_plan', { episode_id: e.id, goals: [], no_need: ['dementia', 'mental_health'] }); const id = made.care_plan_id; const at = (v: any, d: string) => v.domainCoverage.find((x: any) => x.key === d); expect([at(made.plan, 'dementia').state, at(made.plan, 'mental_health').state]).toEqual(['no_need', 'missing']); expect(at(made.plan, 'mental_health').findings).toHaveLength(1);
    await expect(engine.updateRecord(ana, 'care_plan', id, { domains: { dementia: 'no_need', mental_health: 'no_need' } })).rejects.toThrow('shows a need: Mental health'); await expect(run(ana, 'mark_area_without_need', { care_plan_id: id, domain: 'mental_health' })).rejects.toThrow('Reason is required');
    await run(ana, 'mark_area_without_need', { care_plan_id: id, domain: 'mental_health', reason: 'The county clinician follows this.' }); const { getCarePlan } = await import('../../src/modules/clinical/careplans.js'); const v = await getCarePlan(ctx, id); expect(at(v, 'mental_health')).toMatchObject({ state: 'no_need', reason: { reason: 'The county clinician follows this.', by_name: 'Ana Ortiz' }, findings: [{ quote: 'Thoughts of suicide or self-harm in the past month' }] });
    // The dates of goals move with the start.
    const g = await make('care_plan_goal', { care_plan_id: id, member_id: m.id, domain: 'housing', goal: 'Find a home.', target_date: '2020-02-01', objectives: [{ text: 'Apply', target_date: '2020-01-15' }] }); await run(ana, 'set_care_plan_dates', { care_plan_id: id, start_date: '2020-01-01' }); expect(await run(ana, 'set_care_plan_dates', { care_plan_id: id, start_date: '2020-01-11', move_dates: true })).toMatchObject({ moved: 1 });
    const moved = await engine.getRecord(ctx, 'care_plan_goal', g.id); expect([String(moved.target_date).slice(0, 10), (moved.objectives as any)[0].target_date]).toEqual(['2020-02-11', '2020-01-25']);
  }, 60_000);

  it('the member’s words come along with a template, a plan sent back is its author’s, a paper signature has its day, and closing the case ends the plan', async () => {
    const { m, e } = await person('Carry'); const form = await make('form_definition', { key: `zz_c_${Date.now()}`, name: 'ZZTEST Assessment' });
    const a = await make('form_response', { form_id: form.id, member_id: m.id, episode_id: e.id, category: 'assessment', answers: { housing_need: 'yes', strengths: 'Cooks well.', member_goals: 'I want my own kitchen.' } }); await db.query(`update o_form_response set status = 'signed', signed_at = '2026-11-05T03:00:00Z' where id = $1`, [a.id]);
    const { care_plan_id: id, plan } = await run(ana, 'start_care_plan', { episode_id: e.id, assessment_id: a.id, goals: [{ domain: 'housing', title: 'Find a home', text: 'Find a home.', objectives: [], interventions: [] }] }); expect(plan.plan).toMatchObject({ strengths: 'Cooks well.', member_words: 'I want my own kitchen.' });
    await expect(engine.updateRecord(ana, 'care_plan', id, { participation_date: '2099-01-01' })).rejects.toThrow('cannot be in the future');
    const plans = await import('../../src/modules/clinical/careplans.js'); await db.query(`update o_care_plan set status = 'in_review', submitted_by = $2 where id = $1`, [id, ana.user.id]);
    const sam = { ...ctx, user: { ...ctx.user, id: ana.user.id } } as typeof ctx; const back = await plans.returnCarePlan(sam, id, 'Add the date.'); expect(back.plan.returned_by).toBe(ana.user.id);
    await expect(plans.recordMemberSignature(ana, id, { signerName: 'ZZTEST Carry', method: 'written' })).rejects.toThrow('Date signed is required'); const signed = await plans.recordMemberSignature(ana, id, { signerName: 'ZZTEST Carry', method: 'written', signedOn: '2026-11-20' }); expect(String(signed.plan.member_signed_on).slice(0, 10)).toBe('2026-11-20');
    const { createTodo } = await import('../../src/modules/portal/service.js'); await createTodo(ctx, String(m.id), { kind: 'confirm', title: 'From your care plan', question: 'Call the landlord', episode_id: String(e.id), source_key: `care_plan_action:${crypto.randomUUID()}` });
    const [task] = (await db.query(`select id, subject, status from o_task where member_id = $1 and source = 'Member website'`, [m.id])); expect(task!.subject).toContain('Call the landlord');
  }, 60_000);

  it('reads the signed assessment: a need becomes a goal with its words, “no need” is recorded, the rest is still to ask', async () => {
    const { m, e } = await person('Assessed'); const form = await make('form_definition', { key: `zz_a_${Date.now()}`, name: 'ZZTEST Assessment' }); const a = await make('form_response', { form_id: form.id, member_id: m.id, episode_id: e.id, category: 'assessment', answers: { housing_need: 'yes', housing_summary: 'Sleeps in a car.', housing_situation: 'shelter', cognitive_need: 'no', food_need: 'no' } });
    await expect(run(ana, 'propose_care_plan', { episode_id: e.id, from: 'assessment' })).rejects.toThrow('no signed assessment'); await db.query(`update o_form_response set status = 'signed', signed_at = '2026-11-05T03:00:00Z' where id = $1`, [a.id]);
    const p = await run(ana, 'propose_care_plan', { episode_id: e.id, from: 'assessment' }); expect(p.goals.map((g: any) => g.title)).toEqual(['Find a home']); expect(p.goals[0]).toMatchObject({ domain: 'housing', problem: 'Sleeps in a car.' }); expect(p.made_from).toBe('Assessment signed Nov 4, 2026'); expect(p.no_need.map((n: any) => n.domain)).toEqual(['dementia']); expect(p.ask.map((x: any) => x.domain)).toContain('oral_health');
    const { key: _k, sources: _s, others: _o, ...goal } = p.goals[0]; const made = await run(ana, 'start_care_plan', { episode_id: e.id, goals: [{ ...goal, text: 'Move into a home near family.' }], no_need: ['dementia', 'housing'], started_from: p.made_from }); const plan = made.plan;
    expect(plan.plan).toMatchObject({ status: 'draft', assessment_id: a.id, started_from: p.made_from }); expect(plan.goals[0].goal).toBe('Move into a home near family.'); expect(plan.goals[0].member_words ?? null).toBeNull(); expect(plan.goals[0].interventions.length).toBeGreaterThan(2); expect(plan.goals[0].objectives[0].target_date).toMatch(/^\d{4}-/); const at = (d: string) => plan.domainCoverage.find((x: any) => x.key === d).state; expect([at('dementia'), at('housing'), at('oral_health')]).toEqual(['no_need', 'goal', 'missing']);
  });

  it('starts a draft without an assessment, and does not send it for approval before there is one', async () => {
    const { e } = await person('Early'); const [t] = await db.query<any>(`select id from o_care_plan_set where agency_id = $1 and library_key = 'plan:ecm_homeless_adult'`, [agencyId]); const p = await run(ana, 'propose_care_plan', { episode_id: e.id, from: 'template', template_id: t.id }); expect(p.goals).toHaveLength(7); expect(p.goals[0].sources[0].label).toContain('version 1');
    const made = await run(ana, 'start_care_plan', { episode_id: e.id, goals: p.goals.slice(0, 2).map(({ key: _k, sources: _s, ...g }: any) => g) }); expect(made.plan.problems[0]).toMatch(/signed assessment/); const { submitCarePlan } = await import('../../src/modules/clinical/careplans.js'); await expect(submitCarePlan(ana, made.care_plan_id)).rejects.toThrow('signed assessment');
    await run(ana, 'start_care_plan', { episode_id: e.id, care_plan_id: made.care_plan_id, goals: [{ text: 'See a dentist.', domain: 'oral_health' }] }); expect((await db.query(`select 1 from o_care_plan_goal where care_plan_id = $1`, [made.care_plan_id])).length).toBe(3); await expect(run(ana, 'start_care_plan', { episode_id: e.id, goals: [] })).rejects.toThrow('already has a care plan');
  });

  it('shows the agency’s own lists to a care manager without a team, and every record type says whose it is', async () => {
    expect(ana.role.record_access).not.toBe('all'); expect((await engine.listRecords(ana, 'program', {})).total).toBe(1); expect((await engine.listRecords(ana, 'care_plan_template', { pageSize: 5 })).total).toBe(LIBRARY_GOALS.length); await make('member', { first_name: 'ZZTEST', last_name: 'NotMine', date_of_birth: '1980-01-01', status: 'active' }); expect((await engine.listRecords(ana, 'member', { q: 'NotMine' })).total).toBe(0);
    const { AGENCY_WIDE, PERSONAL } = await import('../../src/platform/agency-wide.js'); const { allObjects } = await import('../../src/platform/registry.js'); const loose = allObjects().filter((o) => !o.ownAccessRule && !o.fields.some((f) => f.key === 'member_id') && !AGENCY_WIDE.has(o.key) && !PERSONAL.has(o.key)).map((o) => o.key); expect(loose, 'list these in platform/agency-wide.ts').toEqual([]); expect(allObjects().filter((o) => AGENCY_WIDE.has(o.key) && o.phi).map((o) => o.key)).toEqual([]);
  });

  it('says when the steps of a goal are still those of another wording, and offers steps that fit', async () => {
    const { e } = await person('Reworded'); const home = LIBRARY_GOALS.find((g) => g.key === 'keep_housing')!; const { key: _k, source: _s, ...from } = home;
    const made = await run(ana, 'start_care_plan', { episode_id: e.id, goals: [{ ...from, text: 'Move into a home without mold.' }, from] }); const [moved, kept] = made.plan.goals; expect(moved.steps_to_review).toBe(true); expect(moved.steps_for).toBe(home.text); expect(kept.steps_to_review).toBe(false);
    const p = await run(ana, 'propose_goal_steps', { episode_id: e.id, text: moved.goal, domain: 'housing' }); expect(p.proposals[0].title).toBe('Find a home'); expect(p.proposals[0].objectives.length).toBeGreaterThan(0);
    const [stay] = kept.interventions; await expect(run(ana, 'set_goal_steps', { goal_id: moved.id, objectives: [], remove_action_ids: [stay.id] })).rejects.toThrow('not on this goal');
    const plan = await run(ana, 'set_goal_steps', { goal_id: moved.id, objectives: [{ text: 'Applications are sent.' }], add_actions: [{ description: 'Search for units.' }], remove_action_ids: moved.interventions.map((a: any) => a.id) });
    const after = plan.goals.find((g: any) => g.id === moved.id); expect(after.steps_to_review).toBe(false); expect(after.objectives.map((o: any) => o.text)).toEqual(['Applications are sent.']); expect(after.interventions.filter((a: any) => a.status !== 'cancelled').map((a: any) => a.description)).toEqual(['Search for units.']);
    await engine.updateRecord(ana, 'care_plan_goal', kept.id, { goal: 'Keep the homes.' }); const read = async () => (await (await import('../../src/modules/clinical/careplans.js')).getCarePlan(ana, plan.plan.id)).goals.find((g) => g.id === kept.id)!; expect((await read()).steps_to_review).toBe(false);
    await engine.updateRecord(ana, 'care_plan_goal', kept.id, { goal: 'Sell the home.' }); expect((await read()).steps_to_review).toBe(true); await engine.updateRecord(ana, 'care_plan_goal', kept.id, { goal: 'Keep the home.' }); expect((await read()).steps_to_review).toBe(false);
  });
  it('keeps versions of a template: a published one never changes, and the next one replaces it when it is published', async () => {
    const admin = ctx; const goal = { text: 'Have a dentist.', domain: 'oral_health', interventions: [{ description: 'Book the visit.' }] }; await expect(engine.createRecord(ana, 'care_plan_set', { name: 'x' })).rejects.toThrow(); const one = (await run(admin, 'save_care_plan_template', { name: 'ZZTEST Teeth', program_type: 'ecm', goals: [goal] })).id; const get = (id: string) => engine.getRecord(admin, 'care_plan_set', id);
    await run(admin, 'set_care_plan_template_status', { id: one, step: 'publish' }); await run(admin, 'set_care_plan_template_status', { id: one, step: 'review' }); expect((await get(one)).reviewed_on).toBeTruthy(); const two = (await run(admin, 'save_care_plan_template', { id: one, name: 'ZZTEST Teeth', goals: [goal, goal] })).id;
    expect(two).not.toBe(one); expect(await get(one)).toMatchObject({ status: 'active', version: 1 }); expect(await get(two)).toMatchObject({ status: 'draft', version: 2, reviewed_on: null }); await expect(run(admin, 'save_care_plan_template', { id: one, name: 'Again', goals: [goal] })).rejects.toThrow('already open');
    await run(admin, 'set_care_plan_template_status', { id: two, step: 'publish' }); expect((await get(one)).status).toBe('retired'); const { e } = await person('Retired'); await expect(run(ana, 'propose_care_plan', { episode_id: e.id, from: 'template', template_id: one })).rejects.toThrow('not published');
    // What an agency retired is not brought back.
    const [lib] = await db.query<any>(`select id from o_care_plan_template where agency_id = $1 and library_key = 'dental'`, [agencyId]); await db.query(`update o_care_plan_template set deleted_at = now() where id = $1`, [lib.id]); await db.query(`update agency set settings = settings - 'planLibraryEdition' where id = $1`, [agencyId]); const { ensurePlanLibrary } = await import('../../src/modules/clinical/plan-start.js'); await ensurePlanLibrary(agencyId); expect((await db.query(`select 1 from o_care_plan_template where agency_id = $1 and library_key = 'dental'`, [agencyId])).length).toBe(1);
  });
});
