// Our signed assessment on the plan's assessment form: every box of the form is accounted for, only real answers are copied, what the app worked out waits for a person, and what means
// something else stays open with our answer beside it. Every person is fictional.
import { describe, expect, it } from 'vitest';
import { allFields, evaluateForm, HIDDEN_ANSWER, type Answers } from '../../src/modules/clinical/forms-eval.js';
import { ownAssessment } from '../../src/modules/clinical/own-assessment.js';
import { fromOwnAssessment, tableFor } from '../../src/modules/planforms/from-own-assessment.js';
import { builtInSets } from '../../src/modules/planforms/maps.js';
import type { Table } from '../../src/modules/planforms/own-table.js';
import { holdsPrivate } from '../../src/modules/planforms/given-alone.js';
import * as t from '../../src/modules/planforms/own-to-form-c.js';
import * as h from '../../src/modules/planforms/own-to-form-h.js';

const form = builtInSets().flatMap((s) => s.forms).find((f) => f.sha256 === t.sha256)!; const fields = new Map(allFields(ownAssessment).map((f) => [f.key, f]));
const key = (c: { name: string; on?: string }) => (c.on ? `${c.name}|${c.on}` : c.name); const boxesOf = (x: Table) => new Map(builtInSets().flatMap((s) => s.forms).find((f) => f.sha256 === x.sha256)!.controls.map((c) => [key(c), c])); const boxes = boxesOf(t);
const fill = (answers: Answers, seen: Answers = answers) => fromOwnAssessment(form, fields, seen, evaluateForm(ownAssessment, { visit_version: 'adult', ...answers }, { ctx: { member: { age: 44, sex_at_birth: 'F' } }, today: '2026-12-27' }), { fits: (_n, text) => (text.length > 300 ? 'Too long for the form.' : null), day: (_n, day) => day.split('-').reverse().join('/'), assessor: 'ZZTEST Clinician, LCSW', label: (c) => c.asks ?? c.label });
const on = (r: ReturnType<typeof fill>, box: string) => r.checks[box.split('|')[0]!] === box.split('|')[1];

describe.each<[string, Table, string[]]>([['Form C', t, ['Check Box624|Yes', 'Date877_af_date', 'Signature876', 'Text625']], ['Form H', h, ['Date1427_af_date', 'Signature1426']]])('the table for %s', (_name, t, left) => {
  const boxes = boxesOf(t);
  it('names only boxes of the form and answers of the assessment, each box once', () => {
    const used = new Map<string, string>(); const use = (box: string, by: string) => { expect(boxes.has(box), `${box} (${by})`).toBe(true); expect(boxes.get(box)!.fill, box).not.toBe('record'); expect(used.has(box), `${box}: ${used.get(box)} and ${by}`).toBe(false); used.set(box, by); };
    const choice = (path: string, value: string) => { const [q, row] = path.split('.') as [string, string?]; const f = fields.get(q); expect(f, q).toBeTruthy(); if (row) expect(f!.rows!.some((r) => r.key === row), path).toBe(true); const known = f!.type === 'yes_no' ? ['yes', 'no'] : f!.options!.map((o) => String(o.value)); expect(known, `${path} = ${value}`).toContain(value); };
    const split = (t.SPLIT?.list ?? []).flatMap((s) => [{ q: s.q, ...s.member }, { q: s.q, ...s.rep }]); for (const s of t.SPLIT?.list ?? []) for (const b of s.asked ?? []) use(b, s.q);
    for (const f of [...t.COPY, ...t.CONFIRM, ...split]) {
      if (!f.boxes) expect(fields.has(f.q), f.q).toBe(true); for (const [v, list] of Object.entries(f.boxes ?? {})) choice(f.q, v); for (const w of f.words ?? []) choice(f.q, w);
      for (const b of new Set(Object.values(f.boxes ?? {}).flat())) use(b, f.q); if (f.text) use(f.text, f.q); for (const b of f.asked ?? []) use(b, f.q);
    }
    for (const n of t.NOTHING) { use(n.box, 'nothing'); for (const [q, fine] of n.asked) for (const v of fine) choice(q, v); for (const [q, v] of n.or ?? []) choice(q, v); for (const k of n.found ?? []) expect(ownAssessment.findings!.some((f) => f.key === k || f.area === k), k).toBe(true); for (const q of n.blank ?? []) expect(fields.has(q), q).toBe(true); }
    for (const [q, list] of Object.entries(t.ONLY_IF)) { expect(fields.has(q)).toBe(true); for (const [k, v] of list) choice(k, v); }
    for (const o of t.OPEN) { o.boxes.forEach((b) => use(b, `open ${o.q}`)); for (const v of [...(o.only ?? []), ...(o.unless ?? [])]) choice(o.q, v); }
    for (const p of t.POPULATIONS) { use(p.box, 'population'); for (const k of p.found) expect(ownAssessment.findings!.some((f) => f.key === k), k).toBe(true); for (const v of p.picked) choice('eligibility_populations', v); }
    for (const d of t.DRAFTS) { use(d.box, 'draft'); for (const k of d.found ?? []) expect(ownAssessment.findings!.some((f) => f.key === k), k).toBe(true); for (const a of [...(d.areas ?? []), ...(d.rest ? [d.rest] : [])]) expect(fields.has(`${a}_next`), a).toBe(true); }
    for (const a of t.BY_AGE ?? []) { choice(a.q, 'yes'); for (const x of a.rows) for (const b of [x.yes, x.no]) use(b, a.q); } for (const a of t.ANY ?? []) { expect(fields.get(a.q)!.rows!.length).toBeGreaterThan(0); for (const b of [...a.yes, ...a.no]) use(b, a.q); } for (const u of t.UNPICKED ?? []) { choice(u.q, u.has); choice(u.q, u.without); use(u.box, u.q); }
    for (const name of t.ALONE ?? []) expect([...boxes.values()].some((c) => c.name === name), name).toBe(true);
    for (const b of [t.HOMELESS.yes, t.HOMELESS.no, t.OTHER_SERVICES.box, t.OTHER_SERVICES.text, ...(t.OTHER_EQUIPMENT.box ? [t.OTHER_EQUIPMENT.box] : []), t.OTHER_EQUIPMENT.text, t.EMERGENCY.who, t.EMERGENCY.relationship, ...t.GOALS.rows, t.ASSESSOR]) use(b, 'its own');
    // What is left on the form: the record's own boxes, the question we do not ask, and the signature with its date.
    expect([...boxes].filter(([k, c]) => !used.has(k) && c.fill !== 'record').map(([k]) => k).sort()).toEqual(left);
  });
});
describe('which form has a table', () => {
  it('belongs to one edition: another file is filled in by hand', () => { expect(tableFor(form)).toBe(t); expect(tableFor({ sha256: 'x' })).toBeNull(); });
});

describe('what goes on the form', () => {
  it('copies answers, words, rows and ideas', () => {
    const r = fill({ member_interpreter: 'no', daily_activities: { walking: 'yes', eating: 'no' }, equipment_everyday: { cane: 'both', glasses: 'use', walker: 'neither' }, conditions_brain_nerves: ['stroke', 'other'], conditions_brain_nerves__other: 'Migraine', strengths_good_at_ideas: ['my_family'], strengths_good_at: 'My garden', goals_top: [{ goal: 'Walk to church' }, { goal: 'Sleep better' }], money_income: 1250, money_source: ['none'], member_emergency_contact: { name: 'ZZTEST Rosa', phone: '8055550123', relationship: 'Sister' } });
    for (const b of ['Group599|Choice2', 'Group641|Choice3', 'Group644|Choice1', 'Check Box752|Yes', 'Check Box753|Yes', 'Check Box742|Yes', 'Check Box648|Yes', 'Check Box656|Yes', 'Check Box622|Yes']) expect(on(r, b), b).toBe(true);
    expect(r.checks['Check Box745']).toBeUndefined(); expect(r.text).toMatchObject({ Text657: 'Migraine', Text623: 'My family. My garden', Text857: 'Walk to church', Text858: 'Sleep better', Text790: '1,250', Text791: 'None', Text602: 'Sister' }); expect(r.text.Text601).toMatch(/^ZZTEST Rosa, .*555.0123/);
  });
  it('leaves a box empty when nobody answered, and says so', () => {
    const r = fill({ understand_forms: 'declined', use_any: 'declined' }); expect(r.checks.Group608).toBeUndefined(); expect(r.checks.Group627).toBeUndefined(); expect(r.open.find((o) => o.key === 'understand_forms')!.said).toBe('Declined to answer'); expect(r.open.find((o) => o.key === 'understand_visits')).toMatchObject({ said: null });
    // “This was asked” needs an answer behind it.
    expect(r.checks['Check Box621']).toBeUndefined(); expect(on(fill({ strengths_purpose: 'dont_know' }), 'Check Box621|Yes')).toBe(true); expect(fill({ hospital_last_30: 'declined' }).checks['Check Box635']).toBeUndefined();
    // One line for a question with rows, and nothing for words that were left out.
    expect(r.open.filter((o) => o.key.startsWith('daily_activities'))).toHaveLength(1); expect(r.open.some((o) => o.key === 'daily_other')).toBe(false); expect(new Set(r.open.map((o) => o.key)).size).toBe(r.open.length);
  });
  it('notes no concerns only when every question of the part was answered and nothing was found', () => {
    expect(on(fill({ falls_afraid: 'no', falls_last_month: 'no' }), 'Check Box739|Yes')).toBe(true); expect(on(fill({ falls_afraid: 'no' }), 'Check Box739|Yes')).toBe(false); expect(on(fill({ falls_afraid: 'no', falls_last_month: 'yes' }), 'Check Box739|Yes')).toBe(false);
    expect(on(fill({ falls_afraid: 'no', falls_last_month: 'no', falls_6_months: '2_times' }), 'Check Box739|Yes')).toBe(false); expect(on(fill({ conditions_heart_lungs: ['none_of_these'] }), 'Check Box658|Yes')).toBe(true); expect(on(fill({}), 'Check Box658|Yes')).toBe(false);
    const rows = Object.fromEntries(fields.get('equipment_everyday')!.rows!.map((r) => [r.key, 'neither'])); expect(on(fill({ equipment_everyday: rows }), 'Check Box741|Yes')).toBe(true); expect(on(fill({ equipment_everyday: { ...rows, cane: undefined } }), 'Check Box741|Yes')).toBe(false); expect(on(fill({ equipment_everyday: rows, equipment_other: 'Ramp' }), 'Check Box741|Yes')).toBe(false);
    expect(on(fill({ home_living: 'homeless', home_staying_at: 'unsheltered' }), 'Check Box737|Yes')).toBe(true); expect(on(fill({ home_living: 'homeless', home_staying_at: 'vehicle' }), 'Check Box737|Yes')).toBe(false);
  });
  it('offers what was worked out or drafted, and puts none of it on the form', () => {
    const r = fill({ home_living: 'homeless', hospital_last_30: 'yes', acuity_reasons: ['homeless'], summary_narrative: 'Needs a home first.', body_other: 'Itchy skin', services_connected: ['ihss', 'regional_center', 'other'], services_connected__other: 'Food bank', food_skipped: 'yes', food_help: 'now', food_next: 'Apply for CalFresh; Ask the church about meals' });
    const offered = Object.fromEntries(r.offers.map((o) => [o.kind === 'check' ? `${o.name}|${o.value}` : o.name, o.value])); expect(offered).toMatchObject({ 'Group600|Choice3': 'Choice3', 'Check Box864|Yes': 'Yes', Text874: 'Needs a home first.', Text644: 'Itchy skin', 'Check Box851|Yes': 'Yes', Text853: 'Food bank', Text875: 'ZZTEST Clinician, LCSW' });
    expect(offered.Text796).toContain('Wants help now.'); expect(offered.Text796).toContain('Ask the church about meals'); for (const o of r.offers) { expect(r.text[o.name]).toBeUndefined(); expect(r.checks[o.name]).toBeUndefined(); } expect(on(r, 'Check Box839|Yes')).toBe(true);
    const may = fill({ home_living: 'with_others', home_settled: 'for_now', home_here_why: 'lost_housing' }); expect(may.offers.some((o) => o.name === 'Group600')).toBe(false); expect(may.open.find((o) => o.key === 'homeless')!.why).toContain('may count as homeless');
  });
  it('keeps a question open where the form means something else, with our answer beside it', () => {
    const r = fill({ home_living: 'alone', home_eviction_risk: 'yes', conditions_wheelchair_bed: 'yes', conditions_brain_nerves: ['muscular_dystrophy_or_ms'], visit_method: 'video', food_hungry: 'never' });
    for (const n of ['Group672', 'Group623', 'Check Box652', 'Group603', 'Group678']) expect(r.checks[n], n).toBeUndefined(); expect(r.open.find((o) => o.key === 'other:home_eviction_risk')!.said).toBe('Yes'); expect(r.open.find((o) => o.key === 'other:conditions_brain_nerves')).toBeTruthy(); expect(r.open.find((o) => o.key === 'visit_method')).toMatchObject({ said: 'Video', why: 'The form has no box for this answer.' });
    const no = fill({ conditions_wheelchair_bed: 'no' }); expect(on(no, 'Group623|Choice1')).toBe(true); expect(no.open.some((o) => o.key === 'other:conditions_wheelchair_bed')).toBe(false);
    // Asked because of tobacco alone, it says nothing about alcohol or drugs.
    expect(fill({ use_any: 'no', use_tobacco: 'yes', use_wants_to_talk: 'yes' }).checks.Group632).toBeUndefined(); expect(on(fill({ use_any: 'yes', use_wants_to_talk: 'yes' }), 'Group632|Choice2')).toBe(true);
  });
  it('never ticks a population of focus, and shows what speaks for one', () => { const r = fill({ home_living: 'homeless', eligibility_populations: ['homeless_adult'] }); expect(r.checks['Check Box614']).toBeUndefined(); expect(r.open.find((o) => o.key.startsWith('population:Check Box614'))!.said).toBe('Picked in the assessment. Has no home of their own'); });
  it('does not copy an answer this person may not read, and says that it is restricted', () => { const a = { use_any: 'yes', use_which: 'Alcohol' }; const r = fill(a, { use_any: HIDDEN_ANSWER, use_which: HIDDEN_ANSWER }); expect(r.checks.Group627).toBeUndefined(); expect(r.text.Text727).toBeUndefined(); expect(r.open.find((o) => o.key === 'use_any')!.said).toBe('Restricted'); expect(JSON.stringify(r)).not.toContain('Alcohol'); });
  it('leaves words open that do not fit the box', () => { const r = fill({ hospital_last_30: 'yes', hospital_reason: 'x'.repeat(301) }); expect(r.text.Text636).toBeUndefined(); expect(r.open.find((o) => o.boxes.includes('Text636'))!.why).toContain('Too long'); });
});

describe('the form for members under 21', () => {
  const child = builtInSets().flatMap((s) => s.forms).find((f) => f.sha256 === h.sha256)!;
  const kid = (given: Answers, age = 14) => { const answers: Answers = { visit_version: 'under_21', ...given }; return fromOwnAssessment(child, fields, answers, evaluateForm(ownAssessment, answers, { ctx: { member: { age, sex_at_birth: 'F' } }, today: '2026-12-27' }), { age, fits: () => null, day: (_n, day) => day, assessor: null, label: (c) => c.asks ?? c.label }); };
  const offered = (r: ReturnType<typeof kid>) => r.offers.map((o) => (o.kind === 'check' ? `${o.name}|${o.value}` : o.name));
  it('puts an answer on the line of who gave it, and asks when nobody wrote down who', () => {
    const own = kid({ visit_answered_with: ['member'], strengths_good_at: 'Drawing' }); expect(own.text.Text1201).toBe('Drawing'); expect(own.text.Text1203).toBeUndefined(); for (const b of ['Check Box1199', 'Check Box1200']) expect(own.checks[b], b).toBe('Yes'); expect(own.checks['Check Box1202']).toBeUndefined();
    const parent = kid({ visit_answered_with: ['mother'], strengths_good_at: 'Drawing' }); expect(parent.text.Text1203).toBe('Drawing'); expect(parent.text.Text1201).toBeUndefined();
    for (const both of [kid({ visit_answered_with: ['member', 'mother'], strengths_good_at: 'Drawing' }), kid({ strengths_good_at: 'Drawing' })]) { expect(both.text.Text1201).toBeUndefined(); expect(both.text.Text1203).toBeUndefined(); expect(both.open.find((o) => o.key === 'strengths_good_at')).toMatchObject({ said: 'Drawing', any: true, boxes: ['Text1201', 'Text1203'] }); }
    expect(kid({ visit_answered_with: ['member', 'mother'] }).open.some((o) => o.key === 'strengths_good_at')).toBe(false);
    const chosen = kid({ visit_answered_with: ['member', 'mother'], strengths_good_at: 'Drawing', strengths_purpose: 'agree' }); const lines = (q: string) => chosen.open.find((o) => o.key === q)?.lines;
    expect(lines('strengths_good_at')).toEqual({ member: { text: { Text1201: 'Drawing' }, checks: { 'Check Box1200': 'Yes' } }, rep: { text: { Text1203: 'Drawing' }, checks: { 'Check Box1202': 'Yes' } } });
    expect(lines('strengths_purpose')).toEqual({ member: { text: {}, checks: { 'Check Box1197': 'Yes', Group6: 'Choice2' } }, rep: { text: {}, checks: { 'Check Box1198': 'Yes', Group7: 'Choice4' } } }); expect(kid({ visit_answered_with: ['member', 'mother'], strengths_purpose: 'not_sure' }).open.find((o) => o.key === 'strengths_purpose')?.lines).toBeUndefined();
  });
  it('has a box for a condition that the form prints on another line, and says when only some lines were answered', () => {
    expect(kid({ conditions_child: ['breathing_condition_like_asthma', 'on_dialysis'] }).open.some((o) => o.key === 'conditions_child')).toBe(false);
    expect(kid({ equipment_child: { nebulizer: 'use' } }).open.find((o) => o.key === 'equipment_child')).toMatchObject({ part: true }); expect(kid({}).open.find((o) => o.key === 'equipment_child')?.part).toBeUndefined();
  });
  it('offers the seat for the age, the summary of daily help and what was not picked, and puts none of it on the form', () => {
    for (const [age, box] of [[1, 'Group26|Choice2'], [5, 'Group27|Choice3']] as const) { const r = kid({ safety_car_seat: 'yes' }, age); expect(offered(r)).toContain(box); expect(r.checks[box.split('|')[0]!]).toBeUndefined(); }
    expect(offered(kid({ daily_activities: { walking: 'yes' } }))).toContain('Group30|Choice2'); const some = kid({ daily_activities: { walking: 'no' } }); expect(offered(some).some((x) => x.startsWith('Group30'))).toBe(false); expect(some.open.some((o) => o.key === 'any:daily_activities')).toBe(true);
    expect(offered(kid({ conditions_child: ['kidney_disease_or_failure'] }))).toContain('Group16|Choice1'); expect(offered(kid({ conditions_child: ['kidney_disease_or_failure', 'on_dialysis'] }))).not.toContain('Group16|Choice1');
  });
  it('knows which boxes hold what was said in private, also when they were filled in by hand', () => {
    const r = kid({ use_any: 'yes', use_cut_down: 'yes', safety_afraid: 'yes', safety_afraid_detail: 'ZZTEST words', culture_has: 'no' }); expect(r.alone).toEqual(expect.arrayContaining(['Group20', 'Group24', 'Text1279'])); expect(r.alone).not.toContain('Check Box1220');
    expect(kid({ culture_has: 'no', member_interpreter: 'no' }).alone).toEqual([]);
    expect(holdsPrivate(h.sha256, { text: {}, checks: { Group24: 'Choice2' } })).toBe(true); expect(holdsPrivate(h.sha256, { text: { Text1279: ' ' }, checks: { 'Check Box1220': 'Yes' } })).toBe(false); expect(holdsPrivate('another form', { checks: { X: 'Yes' }, assessment: { alone: ['X'] } })).toBe(true);
  });
});
