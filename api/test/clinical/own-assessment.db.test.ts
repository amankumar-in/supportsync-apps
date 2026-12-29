// Our own assessment from the choice to the care plan: which form a member gets, the questions as a new version, known answers, warnings, private answers, the contact tier, the clinician who signs,
// and the goals that come out of it. Every person is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import type { Answers, FormDefinition } from '../../src/modules/clinical/forms-eval.js';
import type { RecordRow } from '../../src/platform/types.js';
import { answeredByIdeas, checkDefinition, displayValue, evaluateForm, openQuestions, conditionFields, planNotes, splitNext, suggestTier, testCondition } from '../../src/modules/clinical/forms-eval.js';
import { stepGoals } from '../../src/modules/clinical/plan-start.js';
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
  it('say what an abbreviation stands for, and leave the answers as they were', () => {
    const options = ownAssessment.pages.flatMap((p) => p.sections.flatMap((s) => s.fields)).find((f) => f.key === 'services_connected')!.options!;
    expect(options.find((o) => o.label === 'PACE')).toMatchObject({ value: 'pace', hint: 'Program of All-Inclusive Care for the Elderly' }); expect(options.find((o) => o.label === 'Hospice')!.hint).toBeUndefined();
    // Staff know CalAIM by its name.
    for (const o of options.filter((x) => /[A-Z]{2,}/.test(String(x.label)) && !String(x.label).startsWith('CalAIM'))) expect(o.hint, String(o.label)).toBeTruthy();
  });
  it('ask for another name only when the first name is not the one they use', () => {
    expect(ask({ visit_version: 'adult' }).visible.member_preferred_name).toBe(false); expect(ask({ visit_version: 'adult', member_name_right: 'yes' }).visible.member_preferred_name).toBe(false);
    expect(ask({ visit_version: 'adult', member_name_right: 'another' }).visible.member_preferred_name).toBe(true); expect(ask({ visit_version: 'under_21' }, { age: 8, sex_at_birth: 'M' }).wording.member_name_right!.label).toContain('your child');
  });
  it('ask about the people, the stay and the place only where they fit', () => {
    const shown = (a: Answers) => { const v = ask({ visit_version: 'adult', ...a }).visible; return Object.keys(v).filter((k) => v[k] && /^home_(people|settled|here|must|leave|facility)/.test(k)); };
    expect(shown({ home_living: 'alone' })).toEqual([]); expect(shown({ home_living: 'homeless', home_eviction_risk: 'yes' })).toEqual([]); expect(shown({ home_living: 'alone', home_eviction_risk: 'yes' })).toEqual(['home_leave_soon']);
    expect(shown({ home_living: 'with_others' })).toEqual(['home_people', 'home_people_about', 'home_settled']); expect(shown({ home_living: 'with_others', home_settled: 'regular' })).toHaveLength(3);
    expect(shown({ home_living: 'with_others', home_settled: 'for_now', home_eviction_risk: 'yes' })).toEqual(['home_people', 'home_people_about', 'home_settled', 'home_here_why', 'home_must_leave']);
    for (const home_living of ['residential_treatment', 'board_and_care', 'assisted_living_or_nursing_home']) { expect(shown({ home_living })).toEqual(['home_facility_name', 'home_facility_since', 'home_facility_plan']); expect(shown({ home_living, home_facility_plan: 'yes' })).toContain('home_facility_planner'); }
    expect(ask({ visit_version: 'under_21', home_living: 'with_others' }, { age: 8, sex_at_birth: 'M' }).wording.home_settled!.label).toContain('your child');
  });
  it('point out what may count as homelessness, and never call such a stay stable housing', () => {
    const look = (a: Answers) => { const e = ask({ visit_version: 'adult', ...a }); return { flagged: e.findings.some((f) => f.key === 'may_be_homeless'), reasons: suggestTier(ownAssessment, e, 'CenCal Health', { today: '2026-12-27' })!.reasons.map((x) => x.key) }; };
    const stay = { home_living: 'with_others', home_settled: 'for_now', home_eviction_risk: 'no' };
    for (const more of [{ home_here_why: 'lost_housing' }, { home_here_why: 'money' }, { home_here_why: 'another_reason', home_must_leave: 'yes' }]) { const r = look({ ...stay, ...more }); expect(r.flagged).toBe(true); expect(r.reasons).toContain('housing_risk'); expect(r.reasons).not.toContain('stable_housing'); }
    const visit = look({ ...stay, home_here_why: 'another_reason', home_must_leave: 'no' }); expect(visit.flagged).toBe(false); expect(visit.reasons).not.toContain('stable_housing');
    const settled = look({ ...stay, home_settled: 'regular' }); expect(settled.flagged).toBe(false); expect(settled.reasons).toContain('stable_housing'); expect(look({ home_living: 'with_others', home_eviction_risk: 'no' }).reasons).not.toContain('stable_housing');
    expect(look({ ...stay, home_settled: 'regular', home_here_why: 'lost_housing', home_must_leave: 'yes' }).flagged).toBe(false);
    expect(look({ home_living: 'alone', home_eviction_risk: 'yes', home_leave_soon: 'yes' }).flagged).toBe(true); expect(look({ home_living: 'alone', home_eviction_risk: 'yes', home_leave_soon: 'no' }).flagged).toBe(false); expect(look({ home_living: 'homeless', home_eviction_risk: 'yes', home_leave_soon: 'yes' }).flagged).toBe(false);
  });
  it('take own words or an idea as the answer, and turn both into strengths and small steps', () => {
    const adult = { visit_version: 'adult' }; const fields = ownAssessment.pages.flatMap((p) => p.sections.flatMap((x) => x.fields)); expect(openQuestions(ownAssessment, ask(adult)).map((q) => q.field)).not.toContain('strengths_good_at_ideas');
    expect(answeredByIdeas(fields, { strengths_good_at_ideas: ['my_faith'] }).has('strengths_good_at')).toBe(true); expect(answeredByIdeas(fields, { strengths_good_at_ideas: [] }).size).toBe(0); expect(fields.filter((f) => f.ideasFor).every((f) => fields.some((x) => x.key === f.ideasFor && x.type === 'long_text'))).toBe(true);
    const notes = (a: Answers) => { const n = planNotes(ownAssessment, ask({ ...adult, ...a })); return Object.fromEntries(Object.entries(n).map(([k, v]) => [k, v.map((x) => x.text)])); };
    const fun = { strengths_good_at: 'My garden', strengths_fun_ideas: ['parks_or_gardening'] };
    expect(notes(fun)).toMatchObject({ strength: ['My garden', 'Enjoys parks or gardening'], step: [] }); expect(notes({ ...fun, strengths_fun_next: 'more' }).step).toEqual(['Visit a park or garden once a week']); expect(notes({ ...fun, strengths_fun_next: 'keep' }).step).toEqual(['Keep up: visit a park or garden once a week']);
    // What was asked further goes with the answer that led to it.
    expect(notes({ strengths_fun_next: 'new', strengths_fun_help_ideas: ['a_ride'] })).toMatchObject({ step: [], staff: [] }); expect(ask({ ...adult, strengths_improve_ideas: ['sleep_better'] }).visible.strengths_improve_why).toBe(true);
    expect(ask({ ...adult, strengths_ready: 'ready' }).visible.strengths_ready_help).toBe(false); expect(ask({ ...adult, strengths_ready: 'not_ready' }).visible.strengths_ready_help).toBe(true); expect(notes({ strengths_ready: 'thinking', strengths_ready_help_ideas: ['help_with_cost'] })).toMatchObject({ barrier: ['Cost'], staff: ['Look for free or low-cost choices'] }); expect(notes({ strengths_coping_ideas: ['nothing_helps_right_now'] })).toMatchObject({ strength: [], step: [] });
  });
  it('take an office for a dentist nobody knows by name, and about when for the last visit', () => {
    const e = (a: Answers) => ask({ visit_version: 'adult', ...a }).visible; const field = (k: string) => ownAssessment.pages.flatMap((p) => p.sections.flatMap((x) => x.fields)).find((f) => f.key === k)!;
    for (const k of ['pcp', 'health_dentist', 'baby_doctor']) expect(field(k).contact, k).toEqual({ parts: ['name', 'phone'], office: true });
    expect(e({ health_dentist_about: 'months_3_to_6' })).toMatchObject({ health_dentist: true, health_dentist_visit: true }); expect(e({ health_dentist_about: 'not_sure' })).toMatchObject({ health_dentist: true, health_dentist_visit: false }); expect(e({ health_dentist_about: 'no_dentist' })).toMatchObject({ health_dentist: false, health_dentist_visit: false });
    expect(field('checkups_done').rows![0]).toEqual({ key: 'physical_with_your_pcp', label: 'Physical with your PCP (primary care physician)' });
  });
  it('let a thing at home be used and needed at once', () => {
    const child = (walker: string) => ask({ visit_version: 'under_21', equipment_child: { wheelchair: walker, oxygen: walker } }); const adult = (v: string) => ask({ visit_version: 'adult', equipment_everyday: { glasses: v } }).findings.some((f) => f.key === 'equipment');
    expect(child('both').visible).toMatchObject({ equipment_wheelchair_type: true, care_private_duty_nursing: true }); expect(child('neither').visible).toMatchObject({ equipment_wheelchair_type: false });
    expect(adult('both')).toBe(true); expect(adult('need')).toBe(true); expect(adult('use')).toBe(false);
  });
  it('fill in the help that was asked for on the way, and offer the first step', () => {
    const said = (a: Answers) => { const e = ask({ visit_version: 'adult', ...a }); return ownAssessment.saidHelp!.filter((x) => testCondition(x.when, { answers: e.values, scores: {}, ctx: {}, today: '2026-12-27' })).map((x) => `${x.area}:${x.help}`); };
    expect(said({ mind_hard_happened: 'yes', mind_hard_past: 'yes' })).toEqual(['behavioral:now']); expect(said({ mind_hard_happened: 'yes', mind_hard_past: 'no' })).toEqual([]); expect(said({ mind_hard_happened: 'no', mind_hard_past: 'yes' })).toEqual([]); expect(said({ use_any: 'yes', use_wants_to_talk: 'no' })).toEqual(['substance:no']); expect(said({ use_any: 'yes', use_wants_to_talk: 'not_sure' })).toEqual([]);
    expect(ask({ visit_version: 'adult', mind_hard_happened: 'yes', mind_hard_past: 'yes' }).findings).toMatchObject([{ key: 'hard_past', step: 'Refer to a counselor or a support group' }]); expect(ownAssessment.findings!.filter((f) => !f.step).map((f) => f.key)).toEqual([]);
  });
  it('give a summary with every need in it, and leave private answers out', async () => {
    const { summaryLines, summaryOf } = await import('../../src/modules/clinical/own-assessment-work.js'); const a = { visit_version: 'adult', food_hungry: 'often', food_help: 'now', food_next: 'Apply for CalFresh; Ask her son', money_rides: 'yes', use_tobacco: 'yes', use_any: 'yes', substance_help: 'now', substance_next: 'MARKERPRIVATE', safety_afraid: 'yes', goals_top: [{ goal: 'Walk to the park' }], goals_one_thing_ideas: ['sleep_better'], strengths_good_at_ideas: ['cooking_art_or_music'] };
    const e = ask(a); expect(e.findings.some((f) => f.restricted)).toBe(true); const told = summaryOf(ownAssessment, e); expect(told.needs.map((n) => n.area)).toEqual(expect.arrayContaining(['Food', 'Rides'])); expect(told.goals).toEqual(['Sleep better', 'Walk to the park']); const text = summaryLines(told);
    expect(text).toContain('Food: Often hungry. Wants help now. Next: Apply for CalFresh. Ask her son.'); expect(text).toContain('Rides: Missed care for lack of a ride. Not asked yet.'); expect(text).toContain('Goals: Sleep better. Walk to the park.'); expect(text).not.toMatch(/MARKERPRIVATE|tobacco|alcohol|afraid/i);
  });
  it('offer next steps for every need, and carry the picked ones to the goal they belong to', async () => {
    const { FIRST, MORE, stepsOf } = await import('../../src/modules/clinical/own-goals.js'); const { goalsFromFindings } = await import('../../src/modules/clinical/plan-start.js');
    for (const f of ownAssessment.findings!) { expect(stepsOf(f.key).length, f.key).toBeGreaterThanOrEqual(2); expect(new Set(stepsOf(f.key).map((x) => x.do)).size).toBe(stepsOf(f.key).length); } expect(Object.keys(MORE).filter((k) => !FIRST[k])).toEqual([]); expect(Object.values(MORE).flat().filter((x) => x.do.includes(';'))).toEqual([]);
    const known = stepsOf('money').map((x) => x.do); expect(splitNext(`${known[0]}; ${known[2]}; Ask her son; then call`, known)).toEqual({ picked: [known[0], known[2]], own: 'Ask her son; then call' }); expect(splitNext('Ask her son', known)).toEqual({ picked: [], own: 'Ask her son' }); expect(splitNext('', known)).toEqual({ picked: [], own: '' });
    const plan = (a: Answers) => { const e = ask({ visit_version: 'adult', ...a }); return goalsFromFindings(e.values, { label: 'A', path: '/a', mayRead: true, reads: true, found: { list: e.findings, clear: new Set(), minor: false, notes: planNotes(ownAssessment, e) } } as any).goals; }; const todo = (g: any) => g.interventions.filter((x: any) => x.responsible_type === 'staff').map((x: any) => [x.description, x.days]);
    const [money] = plan({ money_runs_out: 'yes', income_help: 'now', income_next: `${known[0]}; ${known[1]}; ${known[2]}; Ask her son` }); expect(todo(money)).toEqual([['Ask her son', 7], [known[0], 14], [known[1], 7], [known[2], 14]]); expect(money!.ideas).toContain(known[3]);
    // Two needs in one area: the pick for pain stays off the goal for the doctor.
    const both = plan({ health_pain: 'yes', health_last_doctor_about: 'no_doctor', physical_help: 'now', physical_next: 'Ask the doctor about physical therapy' }); expect(todo(both.find((g) => g.key === 'f_own_pain'))[0]).toEqual(['Ask the doctor about physical therapy', 21]); expect(todo(both.find((g) => g.key === 'f_primary_care')).map((x: any) => x[0])).not.toContain('Ask the doctor about physical therapy');
    // A private topic: the ready-made steps go along, what somebody typed does not, and the goal does not say what the answer was.
    const picks = ['Do a longer alcohol or drug screen', 'Talk about the risks and agree on a next step', 'Refer to treatment the member chooses']; expect(ask({ visit_version: 'adult', use_stopped_before: 'yes', use_cut_down: 'yes' }).findings.map((f) => f.key)).toEqual(['use_screen']); expect(ask({ visit_version: 'adult', use_any: 'no' }).findings).toEqual([]);
    const use = plan({ use_any: 'yes', substance_help: 'now', substance_next: `${picks.join('; ')}; MARKERPRIVATE` }).find((g) => g.key === 'f_sud_treatment')!; expect(todo(use)).toEqual(picks.map((x) => [x, 7])); expect(JSON.stringify({ ...use, next: null })).not.toContain('MARKERPRIVATE'); expect(use.problem).toBe('An answer in the assessment shows this need.');
  });
  it('let somebody say that they don’t know who gives their mental health care, and help to find out', () => {
    const f = ownAssessment.pages.flatMap((p) => p.sections).flatMap((x) => x.fields).find((x) => x.key === 'mind_care_counseling')!; const keys = (who: unknown) => ask({ visit_version: 'adult', mind_care_now: ['counseling'], mind_care_counseling: who }).findings.map((x) => x.key);
    expect(keys({ unknown: true })).toEqual(['mind_who']); expect(keys({ name: 'The clinic on Main' })).toEqual([]); expect(keys(undefined)).toEqual([]); expect(displayValue(f, { unknown: true })).toBe('Don’t know'); expect(ownAssessment.pages.flatMap((p) => p.sections).flatMap((x) => x.fields).filter((x) => x.contact?.unknown).every((x) => x.key.startsWith('mind_care_'))).toBe(true);
  });
  it('offer goals from what was said, and tie the one that is picked to its need', async () => {
    const offered = (a: Answers) => ask({ visit_version: 'adult', ...a }).options.goals_one_thing_ideas ?? []; const usual = ['sleep_better', 'move_more', 'eat_healthier', 'have_less_stress', 'smoke_or_vape_less'];
    expect(offered({})).toEqual(usual); expect(offered({ health_pain: 'yes', money_rides: 'yes' })).toEqual(['get_to_my_appointments', 'have_less_pain', ...usual]); expect(offered({ strengths_improve_ideas: ['have_less_pain'] })).toEqual(['have_less_pain', ...usual]);
    // A choice that shows up must not give a restricted answer away, and each one names a goal that exists.
    const { LIBRARY_GOALS } = await import('../../src/modules/clinical/plan-library.js'); const { OWN_GOALS } = await import('../../src/modules/clinical/own-goals.js'); const all = ownAssessment.pages.flatMap((p) => p.sections).flatMap((x) => x.fields); const ideas = all.find((f) => f.key === 'goals_one_thing_ideas')!.options!; const known = new Set([...LIBRARY_GOALS, ...OWN_GOALS].map((g) => g.key));
    for (const o of ideas) { for (const k of o.showIf ? conditionFields(o.showIf) : []) { const f = all.find((x) => x.key === k.split('.')[0])!; expect(Boolean(f.sensitive || f.private), `${o.value}: ${k}`).toBe(false); } expect((o.goal ?? []).filter((k) => !known.has(k)), String(o.value)).toEqual([]); expect(o.plan?.step && o.plan.staff).toBeTruthy(); }
    // An idea tapped into the top goals keeps its step and joins the goal of its need; one with other words stays the member's own.
    { const { goalsFromFindings: from } = await import('../../src/modules/clinical/plan-start.js'); const top = (goals_top: object[], more: Answers = {}) => { const e = ask({ visit_version: 'adult', health_pain: 'yes', goals_top, ...more } as Answers); return from(e.values, { label: 'A', path: '/a', mayRead: true, reads: true, found: { list: e.findings, clear: new Set(), minor: false, notes: planNotes(ownAssessment, e) } } as any).goals; };
      const g = top([{ goal: 'Have less pain' }, { goal: 'Move more' }, { goal: 'Move more with my sister' }]); expect(g.filter((x) => x.text === 'Have less pain')).toHaveLength(0); expect(g.find((x) => x.key === 'f_own_pain')).toMatchObject({ mine: true, wants: 'now', objectives: expect.arrayContaining([{ text: 'See the doctor about pain this month', days: 30 }]) });
      expect(g.filter((x) => x.text === 'Move more')).toMatchObject([{ objectives: [{ text: 'Walk for 10 minutes, 3 days a week', days: 30 }], interventions: [{ description: 'Find a safe place to walk or a free class' }] }]); expect(g.find((x) => x.text === 'Move more with my sister')).toMatchObject({ key: 'm_1', objectives: [] });
      expect(top([{ goal: 'Move more' }], { goals_one_thing_ideas: ['move_more'] }).filter((x) => /Move more|Walk for/.test(x.text))).toHaveLength(1); }
    const { goalsFromFindings, firstGoals } = await import('../../src/modules/clinical/plan-start.js'); const a = { health_pain: 'yes', money_rides: 'yes', goals_one_thing_ideas: ['have_less_pain', 'sleep_better'] }; const e = ask({ visit_version: 'adult', ...a }); const made = goalsFromFindings(e.values, { label: 'A', path: '/a', mayRead: true, reads: true, found: { list: e.findings, clear: new Set(), minor: false, notes: planNotes(ownAssessment, e) } } as any).goals;
    expect(made.filter((g) => /pain/i.test(`${g.title} ${g.text}`))).toHaveLength(1); const pain = made.find((g) => g.key === 'f_own_pain')!; expect(pain).toMatchObject({ mine: true, wants: 'now', problem: 'Pain gets in the way of the day. Would like to: Have less pain.' }); expect(pain.objectives[0]!.text).toBe('See the doctor about pain this month'); expect(pain.interventions[0]!.description).toBe('Book the visit about pain');
    expect(made.find((g) => g.text === 'Go to bed at the same time 5 nights a week')).toMatchObject({ key: 'm_i2', problem: 'Would like to: Sleep better.' }); expect(firstGoals(made).filter((g) => g.first).map((g) => g.key)).toEqual(expect.arrayContaining(['f_own_pain', 'm_i2']));
  });
  it('name one thing once, offer a step toward another goal as its first task, and start with goals from different areas', async () => {
    const { goalsFromFindings, firstGoals } = await import('../../src/modules/clinical/plan-start.js'); const from = (given: Answers, minor = false) => { const e = ask({ visit_version: 'adult', ...given }); return firstGoals(goalsFromFindings(e.values, { label: 'A', path: '/a', mayRead: true, reads: true, found: { list: e.findings, clear: new Set(), minor, notes: planNotes(ownAssessment, e) } } as any).goals); };
    const named = { goals_one_thing: 'Get my blood sugar under control so I can work full days again.', goals_top: [{ goal: 'Check blood sugar every morning' }, { goal: 'See Dr. Ruiz every month' }, { goal: 'Have enough food at home' }] };
    const g = from({ ...named, food_ate_less: 'yes', food_help: 'now', money_rides: 'yes', transportation_help: 'now', health_pain: 'yes' }); const texts = g.map((x) => x.text);
    expect(texts).not.toContain('Check blood sugar every morning'); expect(texts).not.toContain('Have enough healthy food every week.'); expect(texts.filter((t) => /food/.test(t))).toEqual(['Have enough food at home']);
    const sugar = g.find((x) => x.text.startsWith('Get my blood sugar'))!; expect(sugar).toMatchObject({ first: true, domain: 'physical_developmental' }); expect(sugar.interventions[0]).toEqual({ description: 'Check blood sugar every morning', responsible_type: 'member', frequency: null, days: 7 }); expect(sugar.interventions[1]).toMatchObject({ description: 'See Dr. Ruiz every month', responsible_type: 'member' });
    const food = g.find((x) => x.text === 'Have enough food at home')!; expect(food).toMatchObject({ key: 'f_food', first: true, mine: true, domain: 'food' }); expect(food.interventions.find((a) => a.responsible_type === 'staff')).toMatchObject({ days: 7 });
    expect(g.filter((x) => x.first).map((x) => x.domain).sort()).toEqual(['food', 'physical_developmental', 'transportation']);
    // Nothing to join: each stays a goal of its own. What is restricted is never joined.
    const alone = from({ goals_top: [{ goal: 'Check blood sugar every morning' }, { goal: 'Stop smoking' }], use_tobacco: 'yes' }); expect(alone.map((x) => x.text)).toEqual(expect.arrayContaining(['Check blood sugar every morning', 'Stop smoking'])); expect(alone.find((x) => x.key === 'f_tobacco')?.mine).toBeUndefined();
  });
  it('ask the short hospital questions only after a yes, and never offer words that sound like a date to skip one', () => {
    const v = (a: string) => ask({ visit_version: 'adult', hospital_last_30: a }).visible; const more = ['hospital_kind', 'hospital_when', 'hospital_name', 'hospital_reason'];
    for (const k of more) { expect(v('yes')[k], k).toBe(true); expect(v('declined')[k], k).toBe(false); expect(v('not_sure')[k], k).toBe(false); }
    expect(JSON.stringify(ownAssessment)).not.toMatch(/not today/i);
    const all = ownAssessment.pages.flatMap((p) => p.sections).flatMap((x) => x.fields); const declined = (k: string) => all.find((f) => f.key === k)!.options!.find((o) => o.value === 'declined');
    for (const k of ['hospital_er_6_months', 'culture_has', 'pregnancy_now', 'after_outcome']) expect(declined(k), k).toEqual({ value: 'declined', label: 'Declined to answer' });
    for (const k of ['conditions_new', 'medicine_list', 'medicine_missed', 'falls_last_month', 'youth_private_time', 'pregnancy_warning_signs']) expect(declined(k), k).toBeUndefined();
    expect(declined('safety_afraid')!.showIf).toEqual({ field: 'visit_version', op: 'eq', value: 'under_21' }); expect(declined('food_skipped')!.showIf).toEqual({ field: 'visit_version', op: 'eq', value: 'adult' });
    expect(all.find((f) => f.key === 'conditions_brain_nerves')!.options!.find((o) => o.value === 'als')!.hint).toBe('Amyotrophic lateral sclerosis, or Lou Gehrig’s disease');
    const found = (a: Answers) => ask({ visit_version: 'adult', ...a }).findings.map((x) => x.key).filter((x) => x.startsWith('hospital'));
    expect(found({ hospital_last_30: 'no', hospital_er_6_months: '1_time' })).toEqual(['hospital_6']); expect(found({ hospital_last_30: 'yes', hospital_er_6_months: '1_time' })).toEqual(['hospital_30']); expect(found({ hospital_last_30: 'yes', hospital_stays_6_months: '3_or_more_times' })).toEqual(['hospital_30', 'hospital_6']); expect(found({ hospital_last_30: 'declined', hospital_er_6_months: 'declined', hospital_stays_6_months: 'not_sure' })).toEqual([]);
    expect(ownAssessment.pages.flatMap((p) => p.sections).flatMap((x) => x.fields).find((f) => f.key === 'hospital_last_30')!.options!.map((o) => o.label)).toEqual(['Yes', 'No', 'Declined to answer']);
    // "Not sure" only where Health Net offers it on the same question.
    const unsure = (version: string) => all.filter((f) => ask({ visit_version: version }).options?.[f.key]?.includes('not_sure') ?? (f.options ?? []).some((o) => o.value === 'not_sure' && !o.showIf)).map((f) => f.key).sort();
    expect(unsure('adult')).toEqual(['baby_feeding', 'baby_special_care', 'health_dentist_about', 'health_last_doctor_about', 'hospital_er_6_months', 'hospital_stays_6_months', 'learning_told', 'mind_hospital_6_months', 'pregnancy_now', 'use_wants_to_talk']); expect(unsure('under_21')).toEqual(['baby_feeding', 'pregnancy_now']);
  });
  it('ask what only one group needs of that group, or where an answer says the same', () => {
    const v = (a: Answers, young = false) => ask({ visit_version: young ? 'under_21' : 'adult', ...a }, young ? { age: 15, sex_at_birth: 'M' } : undefined).visible; const none = v({}); const kid = v({}, true);
    for (const k of ['homeless_how_long', 'homeless_papers', 'living_wish', 'hospital_leads_to', 'reentry_date', 'mind_crisis_12_months', 'use_injected', 'use_treatment', 'legal_officer', 'checkups_diabetic_eye', 'rep_supporter_who']) expect(none[k], k).toBe(false);
    for (const k of ['ccs_at_21', 'understand_communicate', 'foster_case_goals', 'reentry_date', 'work_situation', 'learning_told', 'member_relationship', 'home_children_elsewhere', 'health_womens']) expect(kid[k], k).toBe(false);
    expect(v({ home_living: 'homeless' })).toMatchObject({ homeless_how_long: true, homeless_times: true, homeless_papers: true, homeless_county_system: true, homeless_supports: true, safety_uninvited: false });
    expect(v({ eligibility_populations: ['homeless_adult'] })).toMatchObject({ homeless_papers: true, homeless_how_long: false }); expect(v({ home_living: 'with_others', home_settled: 'for_now', home_here_why: 'lost_housing' }).homeless_how_long).toBe(true); expect(v({ home_living: 'alone', home_eviction_risk: 'yes', home_leave_soon: 'yes' })).toMatchObject({ homeless_how_long: false, homeless_papers: true }); expect(v({ eligibility_populations: ['ltc_risk'] })).toMatchObject({ living_wish: true, living_referrals: true });
    for (const a of [{ legal_jail: 'yes' }, { eligibility_populations: ['justice_adult'] }, { legal_involved: ['re_entry_program'] }]) expect(v(a)).toMatchObject({ reentry_date: true, reentry_restored: true, legal_officer_has: true, legal_officer: false }); expect(v({ legal_involved: ['parole'] })).toMatchObject({ legal_officer_has: false, legal_officer: true });
    expect(v({ hospital_er_6_months: '3_or_more_times' }).hospital_leads_to).toBe(true); expect(v({ mind_ever_hospital: 'yes' })).toMatchObject({ mind_crisis_12_months: true, mind_safety_plan: true }); expect(v({ use_any: 'yes' })).toMatchObject({ use_injected: true, use_treatment: true });
    expect(v({ eligibility_populations: ['ccs'] }, true)).toMatchObject({ ccs_therapy_school: true, ccs_at_21: true, ccs_social_factor: true }); expect(v({ foster_status: 'now' }, true)).toMatchObject({ foster_case_goals: true, foster_moves: true, foster_nurse: true, foster_wraparound: true });
    // Told once is enough.
    expect(v({ mind_diagnoses: ['autism'] })).toMatchObject({ learning_told: false, understand_communicate: true });
  });
  it('keep what is private private, and follow up at once on a home that is not safe', () => {
    const all = ownAssessment.pages.flatMap((p) => p.sections).flatMap((x) => x.fields); const f = (k: string) => all.find((x) => x.key === k)!;
    for (const k of ['use_injected', 'use_treatment', 'use_treatment_where', 'use_at_home', 'use_detox_12_months', 'safety_home', 'safety_uninvited', 'reentry_mat_now', 'legal_gang', 'legal_gang_now', 'reentry_mat']) expect(f(k), k).toMatchObject({ sensitive: true, private: true });
    for (const x of all.filter((y) => /^(legal|reentry)_/.test(y.key))) expect(x.sensitive, x.key).toBe(true);
    const unsafe = ask({ visit_version: 'adult', safety_home: 'no', safety_uninvited: 'yes' }); expect(unsafe.alerts.map((a) => a.key)).toEqual(expect.arrayContaining(['place_unsafe', 'uninvited'])); expect(ask({ visit_version: 'adult', safety_home: 'yes', safety_uninvited: 'no' }).alerts).toEqual([]);
    expect(ask({ visit_version: 'adult', services_other_programs: ['county_tcm'] }).alerts.map((a) => a.key)).toEqual(['other_program']); for (const x of ['none', 'not_checked']) expect(ask({ visit_version: 'adult', services_other_programs: [x] }).alerts).toEqual([]); expect(ask({ visit_version: 'adult', services_other_programs: ['icf_dd', 'other_ecm'] }).alerts.map((a) => a.key).sort()).toEqual(['icf_home', 'other_ecm']);
    // A yes in private opens and fills in nothing that everybody reads.
    for (const a of [{ pregnancy_now: 'yes', pregnancy_mood_support: 'yes' }, { use_any: 'yes', use_detox_12_months: 'yes' }]) { const e = ask({ visit_version: 'under_21', ...a }, { age: 16, sex_at_birth: 'F' }); expect(e.visible.behavioral_help).toBe(false); expect(e.findings.filter((x) => !x.restricted)).toEqual([]); }
  });
  it('turn the new answers into needs, and none of them from a blank or a "none"', () => {
    const found = (a: Answers) => ask({ visit_version: 'adult', ...a }).findings.map((x) => x.key);
    expect(found({ money_benefits_help: ['none'], house_problems: ['none_of_these'], work_situation: ['retired'], health_general: 'good', legal_jail: 'no' })).toEqual([]);
    expect(found({ money_benefits_help: ['calfresh'], house_problems: ['mold'], work_situation: ['looking'], health_general: 'poor', falls_6_months: '2_times', medicine_trouble: 'yes', member_phone_works: 'no' })).toEqual(expect.arrayContaining(['benefits_wanted', 'home_problems', 'looking_for_work', 'health_poor', 'falls_often', 'medicine_access', 'no_phone']));
    expect(found({ home_living: 'homeless', homeless_papers: ['id'] })).toContain('papers'); expect(found({ home_living: 'homeless', homeless_papers: ['id', 'social_security', 'birth_certificate'] })).not.toContain('papers'); expect(found({ legal_jail: 'yes', reentry_restored: ['none'] })).toEqual(['reentry']); expect(found({ legal_jail: 'yes', reentry_medicines: 'no' })).toEqual(['reentry', 'reentry_medicines']);
    expect(found({ memory_yearly_check: 'medicare' })).toEqual([]); expect(found({ home_living: 'homeless', safety_uninvited: 'yes' })).not.toContain('uninvited'); const kid = (papers: string[]) => ask({ visit_version: 'under_21', home_living: 'homeless', homeless_papers: papers }, { age: 3, sex_at_birth: 'M' }).findings.map((x) => x.key); expect(kid(['social_security', 'birth_certificate'])).not.toContain('papers'); expect(kid(['birth_certificate'])).toContain('papers');
  });
  it('let a doctor visit be remembered roughly or not at all, and keep what to respect for the plan', () => {
    const e = (a: Answers) => ask({ visit_version: 'adult', ...a }); const found = (v: string) => e({ health_last_doctor_about: v }).findings.map((f) => f.key);
    expect(found('no_doctor')).toEqual(['no_doctor']); expect(found('over_a_year')).toEqual(['checkup']); expect(found('not_sure')).toEqual([]); expect(e({ health_last_doctor_about: 'not_sure' }).visible.health_last_doctor_visit).toBe(false); expect(e({ health_last_doctor_about: 'under_3_months' }).visible.health_last_doctor_visit).toBe(true);
    expect(planNotes(ownAssessment, e({ culture_has: 'yes', culture_detail_ideas: ['food_rules_or_fasting'] })).culture.map((n) => n.text)).toEqual(['Follows food rules or fasting']); expect(planNotes(ownAssessment, e({ culture_has: 'no', culture_detail_ideas: ['food_rules_or_fasting'] })).culture).toEqual([]);
  });
  it('offer the small steps as goals that a person chooses', () => {
    const e = ask({ visit_version: 'adult', strengths_improve_ideas: ['take_medicines_on_time'], strengths_improve_why: 'Keep up with my grandkids', strengths_coping_ideas: ['music'], strengths_fun_ideas: ['cooking_or_baking'], strengths_fun_next: 'more', strengths_fun_help_ideas: ['a_ride'] }); const about = { label: 'Assessment', path: '/x', mayRead: true };
    const [health, joy] = stepGoals(planNotes(ownAssessment, e), about); expect(health).toMatchObject({ text: 'Use a pill box or phone reminder every day', problem: 'Would like to change: Take medicines on time. Why it matters: Keep up with my grandkids', interventions: [{ description: 'Get the pill box or set the reminder together' }] });
    expect(joy!.objectives.map((o) => o.text)).toEqual(['Play music for 10 minutes a day', 'Cook one favorite meal a week']); expect(joy!.interventions).toMatchObject([{ description: 'Set up a ride' }]); expect(stepGoals(planNotes(ownAssessment, e), { ...about, mayRead: false })).toEqual([]);
  });
  it('keep a warning about safety when its question disappears', () => {
    const e = ask({ visit_version: 'adult', use_pressured: 'yes', safety_afraid: 'yes' }); expect(e.visible.use_pressured).toBe(false); expect(e.alerts.map((a) => a.key)).toEqual(expect.arrayContaining(['pressured', 'hurt']));
  });
  it('suggest a contact tier from reasons and never from blanks', () => {
    const tier = (a: Answers) => suggestTier(ownAssessment, ask({ visit_version: 'adult', ...a }), 'CenCal Health', { today: '2026-12-27' })!;
    expect(tier({}).tier).toBeNull(); expect(tier({}).open).toHaveLength(5); expect(tier({ hospital_last_30: 'yes' }).tier).toBe('high'); expect(tier({ hospital_er_6_months: '1_time' }).tier).toBeNull();
    const calm = { hospital_last_30: 'no', hospital_er_6_months: 'none', hospital_stays_6_months: 'none', conditions_new: 'no', medicine_keeping_up: 'doing_well', connect_support_strength: 'strong', home_living: 'alone', home_eviction_risk: 'no' };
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
    // Ours can be started beside the plan's form; the plan's stays the one that counts.
    expect((await forms.startResponse(cm, { formKey: 'ecm_comprehensive_assessment', memberId: member.id, episodeId: episode.id })).response.id).toBeTruthy(); expect(await source(admin.agency.id, { episodeId: episode.id })).toMatchObject({ source: 'plan' });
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

  it('writes the name they use and their pronouns on the member’s record, and starts from them next time', async () => {
    const { id } = await start(); const [before] = await db.query<{ member_id: string }>('select member_id from o_form_response where id = $1', [id]); const member = before!.member_id;
    await forms.saveResponse(cm, id, { member_name_right: 'another', member_preferred_name: 'ZZTEST Mimi', member_pronouns: 'She/her' }, { merge: true });
    for (const field of ['member_preferred_name', 'member_pronouns']) await actions.runAction(cm, 'update_record_from_answer', { response_id: id, field });
    const [m] = await db.query<{ preferred_name: string; pronouns: string }>('select preferred_name, pronouns from o_member where id = $1', [member]); expect(m!.preferred_name).toBe('ZZTEST Mimi'); expect(m!.pronouns).toBeTruthy();
    const next = await start({ preferred_name: m!.preferred_name, pronouns: m!.pronouns }); expect(next.r.response.answers).toMatchObject({ member_name_right: 'another', member_preferred_name: 'ZZTEST Mimi', member_pronouns: 'She/her' });
    await db.query('update o_member set preferred_name = null, pronouns = null where id = $1', [member]);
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

  it('says which license is missing before a screening is used, and opens it once an administrator confirmed it', async () => {
    const { id } = await start(); const ask = () => act(cm, 'start_assessment_tool', { response_id: id, field: 'mind_suicide_screen', form_key: 'cssrs_screener' }); const [form] = await db.query<{ id: string }>(`select id from o_form_definition where agency_id = $1 and key = 'cssrs_screener' and deleted_at is null`, [admin.agency.id]);
    await db.query(`update o_form_definition set license_confirmed_at = null where id = $1`, [form!.id]); const no = await ask().catch((e: any) => e); expect(no.message).toMatch(/administrator has to confirm its license/); expect(no.details).toEqual({ license: form!.id });
    await expect(forms.confirmLicense(cm, form!.id, 'ZZTEST terms page')).rejects.toThrow(); await forms.confirmLicense(admin, form!.id, 'ZZTEST terms page'); expect((await ask()).id).toBeTruthy();
  });

  it('goes on from a positive PHQ-2 to the PHQ-9, keeps both results, and lets a screening be done again', async () => {
    const { id } = await start(); const at = async () => ((await forms.getResponse(supervisor, id)).response.answers as any).mind_mood_screen; const isOpen = async () => openQuestions(ownAssessment, (await forms.getResponse(supervisor, id)).evaluation!).some((q) => q.field === 'mind_mood_screen');
    const give = async (form: string, n: number) => { const { id: tool } = await act(cm, 'start_assessment_tool', { response_id: id, field: 'mind_mood_screen', form_key: form }); const def = (await forms.getResponse(cm, tool)).definition; const keys = def.pages.flatMap((p) => p.sections.flatMap((s) => s.fields)).filter((f) => ['single_choice', 'scale'].includes(f.type)); await forms.completeResponse(cm, tool, Object.fromEntries(keys.map((f) => [f.key, f.options![n]!.value]))); return String(tool); };
    const first = await give('phq2', 0); expect((await at()).next).toBeUndefined(); expect(await isOpen()).toBe(false);
    const again = await give('phq2', 3); expect(again).not.toBe(first); expect(await at()).toMatchObject({ response_id: again, next: 'phq9', earlier: [{ response_id: first }] }); expect(await isOpen()).toBe(true);
    const task = () => db.query<any>(`select status from o_task where agency_id = $1 and source_key = $2`, [admin.agency.id, `form_response:${again}:positive`]); expect(await task()).toMatchObject([{ status: 'open' }]);
    const full = await give('phq9', 1); const now = await at(); expect(now).toMatchObject({ response_id: full, done: true, form_key: 'phq9' }); expect(now.next).toBeUndefined(); expect(now.earlier.map((x: any) => x.response_id)).toEqual([first, again]); expect(await isOpen()).toBe(false); expect(await task()).toMatchObject([{ status: 'done' }]);
  });

  it('needs a reason for another tier and a licensed clinician, and then the care plan starts from it', async () => {
    const { id, episode, member } = await start(); const answers: Answers = { hospital_last_30: 'yes', hospital_reason: 'ZZTEST fall', money_rides: 'yes', transportation_help: 'now', transportation_next: 'Set up rides', food_hungry: 'often', food_help: 'later', use_tobacco: 'yes', substance_help: 'no', goals_top: [{ goal: 'Walk to the park again' }], strengths_good_at: 'ZZTEST My garden', strengths_fun_ideas: ['cooking_or_baking'], strengths_ready: 'thinking', strengths_ready_help_ideas: ['help_with_cost'], strengths_improve_ideas: ['sleep_better'], pcp: { name: 'ZZTEST Dr. Rivera', phone: '8055550111' } };
    await expect(finish(id, answers)).rejects.toThrow(/different tier/); await finish(id, { ...answers, acuity_tier: 'high' });
    expect((await db.query(`select 1 from o_care_team_member where member_id = $1 and name = 'ZZTEST Dr. Rivera'`, [member.id])).length).toBe(1);
    await expect(act(cm, 'propose_care_plan', { episode_id: episode.id, from: 'assessment' })).rejects.toThrow(/no signed assessment/); await expect(forms.reviewResponse(supervisor, id, 'approved')).rejects.toThrow(/licensed clinician/);
    await license(supervisor, 'lcsw'); await forms.reviewResponse(supervisor, id, 'approved');
    const [row] = await db.query<any>(`select clinician_name, clinician_license from o_form_response where id = $1`, [id]); expect(row.clinician_name).toBe('Sam Reed'); expect(row.clinician_license).toContain('ZZ12345');
    const [e] = await db.query<any>(`select acuity, acuity_reason from o_episode where id = $1`, [episode.id]); expect(e.acuity).toBe('high'); expect(e.acuity_reason).toContain('Tier 1');
    const p = await act(supervisor, 'propose_care_plan', { episode_id: episode.id, from: 'assessment' }); const goal = (k: string) => p.goals.find((g: any) => g.key === k);
    expect(p.goals[0].text).toBe('Walk to the park again');
    // A step the app only offered is not one that was agreed: the goal starts with what fits it, on its own day.
    const { goalsFromFindings } = await import('../../src/modules/clinical/plan-start.js'); const fired = ask({ visit_version: 'adult', mind_hard_happened: 'yes', mind_hard_past: 'yes' }).findings; const from = (next: string) => goalsFromFindings({ behavioral_help: 'now', behavioral_next: next }, { label: 'A', path: '/a', mayRead: true, reads: true, found: { list: fired, clear: new Set(), minor: false } } as any).goals[0]!;
    expect(from('Refer to a counselor or a support group')).toMatchObject({ wants: 'now', next: null, interventions: expect.arrayContaining([expect.objectContaining({ description: 'Refer to a counselor or a support group', days: 14 })]) }); expect(from('Call her old counselor')).toMatchObject({ next: 'Call her old counselor', interventions: expect.arrayContaining([expect.objectContaining({ description: 'Call her old counselor', days: 7 })]) });
    expect(goal('s_health_1')).toMatchObject({ text: 'Go to bed at the same time 5 nights a week', first: false });
    // Three to start with, one of them about health; the others stay on offer.
    expect(p.goals.filter((g: any) => g.first).map((g: any) => g.key).sort()).toEqual(['f_primary_care', 'f_transport', 'm_1']); expect(goal('f_transport')).toMatchObject({ wants: 'now', next: 'Set up rides' }); expect(goal('f_food').wants).toBe('later'); expect(goal('f_tobacco').wants).toBe('no'); expect(goal('f_tobacco').problem).not.toMatch(/tobacco/i); expect(goal('f_after_discharge')).toBeTruthy(); expect(p.no_need.map((x: any) => x.domain)).not.toContain('community_social');
    // The tier says how often to be in contact, on the case and for the next date.
    expect((await db.query<any>(`select contact_days, next_contact_due::text as due, acuity_set_on::text as set_on from o_episode where id = $1`, [episode.id]))[0]).toMatchObject({ contact_days: 7 });
    const mine = async (who: Ctx) => ((await (await import('../../src/modules/casework/my-work.js')).myWork(who)).sections as any).contacts as any[] | undefined; const line = (await mine(cm))!.find((r) => r.episode_id === episode.id); expect(line).toMatchObject({ member_id: member.id, every_days: 7, goal: null }); expect(line.why).toContain('High tier: every 7 days');
    // Each goal brings its first tasks with a day, and nothing is on anybody's list before a person agreed and the plan is approved.
    const rides = goal('f_transport'); expect(rides.interventions.filter((a: any) => a.responsible_type === 'staff')).toMatchObject([{ description: 'Set up rides', days: 7 }]); expect(rides.ideas).toContain('Book the next ride together through the health plan'); expect(JSON.stringify(goal('f_tobacco').interventions)).not.toMatch(/tobacco/i);
    const [first] = rides.interventions; const { sources, next, wants, ideas, key, first: begins, private: told, ...plain } = rides; const made = await act(cm, 'start_care_plan', { episode_id: episode.id, assessment_id: id, goals: [{ ...plain, interventions: [{ ...first, description: 'ZZTEST Set up rides', days: 3 }] }], later: [goal('f_tobacco').domain] });
    expect((await db.query<any>(`select strengths, barriers from o_care_plan where id = $1`, [made.care_plan_id]))[0]).toEqual({ strengths: 'ZZTEST My garden\nEnjoys cooking', barriers: 'Cost' });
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

  it('fills the plan’s form from the signed assessment, leaves what staff entered, and says when the assessment changed', async () => {
    const { id, episode, member } = await start(); await finish(id, { hospital_last_30: 'yes', hospital_reason: 'ZZTEST fall', falls_afraid: 'no', falls_last_month: 'no', home_living: 'homeless', acuity_tier: 'high', acuity_override_reason: 'ZZTEST' });
    const own = await import('../../src/modules/planforms/own-fill.js'); const { builtInSets } = await import('../../src/modules/planforms/maps.js'); const { loadSubject } = await import('../../src/modules/planforms/facts.js'); const { sha256 } = await import('../../src/modules/planforms/own-to-form-c.js');
    const form = builtInSets().flatMap((x) => x.forms).find((f) => f.sha256 === sha256)!; const subject = await loadSubject(cm, { memberId: member.id, episodeId: episode.id }); const empty = { text: {}, checks: {}, attested: {} } as any;
    // Before the clinician signed there is nothing to copy.
    expect((await own.assessmentBehind(cm, form, subject, empty, true)).ready).toBeNull(); await expect(own.fillFromOwn(cm, form, subject, empty, {})).rejects.toThrow(/no signed assessment/);
    await forms.reviewResponse(supervisor, id, 'approved'); expect((await own.assessmentBehind(cm, form, subject, empty, true)).ready!.id).toBe(id);
    const first = await own.fillFromOwn(cm, form, subject, { ...empty, text: { Text636: 'ZZTEST by hand' } }, {}); expect(first.filled).toBeGreaterThan(5); expect(first.next.text.Text636).toBe('ZZTEST by hand'); expect(first.kept).toContain('Text636'); expect(first.next.checks['Check Box614']).toBeUndefined();
    // Yes and No for each line: open until every line has its answer. Boxes to check: answered with the first. Left empty on purpose: gone.
    const line = { key: 'zz', boxes: ['A|1', 'A|2', 'B|1', 'B|2'], ask: 'x', said: null, why: null }; const box = { ...line, key: 'yy', boxes: ['C|1', 'D|1'] }; const e = { ...empty, assessment: { ...first.next.assessment!, open: [line, box], aside: [] as string[] } }; const left = (checks: Record<string, string>, aside: string[] = []) => own.openBoxes({ ...e, checks, assessment: { ...e.assessment, aside } }).map((o) => o.key);
    expect(left({})).toEqual(['zz', 'yy']); expect(left({ A: '1' })).toEqual(['zz', 'yy']); expect(left({ A: '1', B: '2', C: '1' })).toEqual([]); expect(left({}, ['zz'])).toEqual(['yy']);
    // Offered, not entered; and a changed assessment changes no form by itself.
    const offer = own.ownOffers(form, first.next).find((x) => x.label === 'Homeless')!; expect(offer).toMatchObject({ from: 'the assessment', check: true }); expect(first.next.checks.Group600).toBeUndefined(); expect(own.ownOffers(form, own.setAside(first.next, 'Group600')).some((x) => x.label === 'Homeless')).toBe(false);
    expect((await own.assessmentBehind(cm, form, subject, first.next, true)).behind).toMatchObject({ id, changed: false }); await db.query(`update o_form_response set content_hash = 'zz' where id = $1`, [id]); expect((await own.assessmentBehind(cm, form, subject, first.next, true)).behind!.changed).toBe(true);
  });
  it('keeps what a young person said in private off every copy, and marks its goal', async () => {
    const { id, episode, def } = await start({ date_of_birth: '2011-05-01' }); await license(clinician, 'lmft');
    await finish(id, { visit_version: 'under_21', use_any: 'yes', use_which: 'ZZTEST secret words', pregnancy_now: 'no', conditions_new: 'yes', acuity_why: 'ZZTEST Seen every week at school' }); await forms.reviewResponse(supervisor, id, 'approved');
    const paper = JSON.stringify(await forms.printResponse(supervisor, id)); expect(paper).not.toContain('secret words'); expect(paper).not.toContain('street drugs'); expect(paper).toContain('never on a copy'); expect(def.settings?.clinicianSigns).toBe(true);
    const { KINDS } = await import('../../src/modules/documents/record-copies.js'); expect(JSON.stringify(await KINDS.form_response!.make(admin, id))).not.toContain('secret words');
    const p = await act(supervisor, 'propose_care_plan', { episode_id: episode.id, from: 'assessment' }); expect(p.goals.find((g: any) => g.key === 'f_sud_treatment')).toMatchObject({ private: true });
  });

  it('keeps the medicines on the health record, a copy in the finished assessment, and one task for the rest', async () => {
    const { id, member } = await start(); const task = () => db.query<any>(`select status, due_date::text as due, assignee_id from o_task where agency_id = $1 and source_key = $2 and deleted_at is null order by created_at`, [admin.agency.id, `form_response:${id}:medicines`]);
    const today = (await import('../../src/modules/clinical/common.js')).todayOf(cm); const med = (v: Record<string, unknown>) => engine.createRecord(cm, 'medication', { member_id: member.id, source: 'member', status: 'active', last_verified_on: today, ...v });
    await med({ name: 'ZZTEST Metformin', dose: '500 mg', frequency: 'Twice a day', prescriber: 'ZZTEST Dr. Rivera' }); await forms.saveResponse(cm, id, { medicine_list: 'done', medicine_more: 'later' }, { merge: true }); await forms.saveResponse(cm, id, { medicine_keeping_up: 'new' }, { merge: true });
    const { addDays } = await import('../../src/modules/clinical/rules.js'); expect(await task()).toMatchObject([{ status: 'open', due: addDays(today, 7), assignee_id: cm.user.id }]);
    await med({ name: 'ZZTEST Blood pressure pill' }); await forms.saveResponse(cm, id, { medicine_more: 'no' }, { merge: true }); expect(await task()).toMatchObject([{ status: 'done' }]);
    await engine.createRecord(admin, 'medication', { member_id: member.id, name: 'ZZTEST Restricted pill', source: 'member', status: 'active', last_verified_on: today, sensitive: true });
    await finish(id, { acuity_tier: 'moderate', acuity_why: 'ZZTEST Settling in' }); const [r] = await db.query<any>(`select answers from o_form_response where id = $1`, [id]);
    expect(r.answers.medicine_items).toEqual([{ name: 'ZZTEST Blood pressure pill', dose: '', often: '', taken: '', prescriber: '' }, { name: 'ZZTEST Metformin', dose: '500 mg', often: 'Twice a day', taken: '', prescriber: 'ZZTEST Dr. Rivera' }]);
    const [review] = await db.query<any>(`select completed_at, performed_on::text as day, items::text as items from o_medication_reconciliation where member_id = $1 and deleted_at is null`, [member.id]); expect(review.completed_at).toBeTruthy(); expect(review.day).toBe(today); expect(review.items).not.toContain('Restricted pill');
  });

  it('records no medicines only when the list is empty, and no review of a list that is not finished', async () => {
    const reviews = (m: string) => db.query<any>(`select no_medications from o_medication_reconciliation where member_id = $1 and deleted_at is null`, [m]); const tier = { acuity_tier: 'low' };
    const none = await start(); await finish(none.id, { ...tier, medicine_list: 'none' }); expect(await reviews(none.member.id)).toEqual([{ no_medications: true }]);
    const has = await start(); await engine.createRecord(cm, 'medication', { member_id: has.member.id, name: 'ZZTEST Lisinopril', source: 'member', status: 'active' }); await finish(has.id, { ...tier, medicine_list: 'none' }); expect(await reviews(has.member.id)).toEqual([]);
    const some = await start(); await engine.createRecord(cm, 'medication', { member_id: some.member.id, name: 'ZZTEST Lisinopril', source: 'member', status: 'active' }); await finish(some.id, { ...tier, medicine_list: 'done', medicine_more: 'no' }); expect(await reviews(some.member.id)).toEqual([]);
  });

  it('opens again when the clinician sends it back', async () => {
    const { id } = await start(); await finish(id, {}); await forms.reviewResponse(supervisor, id, 'returned', 'ZZTEST add the medicines'); const [row] = await db.query<any>(`select status, signed_at, review_status from o_form_response where id = $1`, [id]); expect(row).toMatchObject({ status: 'draft', signed_at: null, review_status: 'returned' });
  });
});
