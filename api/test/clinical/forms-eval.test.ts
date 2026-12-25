// Form engine: scoring for each standard instrument (known totals and bands), conditional logic,
// formulas, validation, prefill and write-back. All people and answers are fictional.
import { describe, expect, it } from 'vitest';
import {
  buildPrintPayload, checkDefinition, diffDefinitions, evalFormula, evaluateForm, missingTranslations, pendingWording, planWriteback, resolvePrefill, tr,
  type Answers, type FormDefinition,
} from '../../src/modules/clinical/forms-eval.js';
import { ahcHrsn, auditC, cageAid, cssrsScreener, dast10, dhcs8765Adult, dhcs8765YouthBehalf, dhcs8765YouthSelf, epds, gad7, phq2, phq9, standardInstruments } from '../../src/modules/clinical/instruments.js';
import { ecmAssessment, noteTemplates } from '../../src/modules/clinical/standard-forms.js';

const fill = (keys: string[], value: unknown): Answers => Object.fromEntries(keys.map((k) => [k, value]));
const q = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => `q${from + i}`);
const adult = { ctx: { member: { age: 40, sex_at_birth: 'F' } }, today: '2026-12-20' };
const youth = { ctx: { member: { age: 15 } }, today: '2026-12-20' };

describe('standard forms are valid definitions', () => {
  it('names a long question whole words at a time, and without its own colon', () => {
    const named = (label: string) => evaluateForm({ schema: 1, key: 'zz', title: 'ZZTEST', languages: ['en'], pages: [{ key: 'p', title: 'P', sections: [{ key: 's', title: 'S', fields: [{ key: 'a', type: 'short_text', label, required: true }] }] }] } as unknown as FormDefinition, {}).errors[0]!.message;
    expect(named('Reason for the visit:')).not.toContain('::'); expect(named('Reason for the visit:')).toMatch(/^Reason for the visit/);
    expect(named('Describe everything the member said about the housing they had before the hospital stay and after it')).toMatch(/^Describe everything the member said about the housing they had before the…/);
  });

  it('every shipped form passes the definition check', () => {
    for (const form of [...standardInstruments, ...noteTemplates, { definition: ecmAssessment }]) {
      expect(checkDefinition(form.definition), form.definition.key).toEqual([]);
    }
  });
  it('ships the nine note templates the scope names, and the medical and psychiatric visit notes', () => {
    expect(noteTemplates.map((t) => t.definition.key).sort()).toEqual(['note_birp', 'note_care_coordination', 'note_collateral', 'note_crisis', 'note_dap', 'note_discharge', 'note_girp', 'note_group', 'note_intake', 'note_medical_visit', 'note_medication', 'note_missed', 'note_outreach', 'note_pie', 'note_progress', 'note_psychiatric_evaluation', 'note_psychiatric_visit', 'note_soap', 'note_supervision']);
  });
  it('only the two instruments that need permission ship without wording', () => {
    const pending = standardInstruments.filter((f) => pendingWording(f.definition).length && f.definition.license?.status !== 'not_recorded').map((f) => f.definition.key);
    expect(pending.sort()).toEqual(['dast10', 'epds']);
    expect(standardInstruments.filter((f) => f.definition.license?.status === 'not_recorded').map((f) => f.definition.key)).toEqual(expect.arrayContaining(['phq_a', 'pcl5', 'ace', 'mdq', 'vanderbilt', 'psc17', 'whodas2', 'cans', 'ansa', 'locus', 'prapare', 'hunger_vital_sign']));
    expect(dast10.license?.status).toBe('permission_needed');
    expect(epds.license?.status).toBe('permission_needed');
  });
  it('the assessment covers every domain in the scope', () => {
    const keys = ecmAssessment.pages.flatMap((p) => p.sections.map((s) => s.key));
    for (const domain of ['physical', 'behavioral', 'substance', 'housing', 'food', 'transportation', 'income', 'legal', 'social', 'functional', 'medications', 'cognitive', 'safety', 'caregiver', 'palliative', 'wrap']) expect(keys).toContain(domain);
  });
});

describe('the state’s questions on long-term services in the assessment', () => {
  const page = ecmAssessment.pages.find((p) => p.key === 'ltss')!; const all = page.sections.flatMap((s) => s.fields); const base = { ltss_before: 'no' };
  it('asks every one of them, and none when the member already answered them elsewhere', () => {
    const ask = evaluateForm(ecmAssessment, base); for (const k of ['ltss_1', 'ltss_2', 'ltss_3', 'ltss_4', 'ltss_5', 'ltss_6a', 'ltss_6b', 'ltss_7', 'ltss_8a', 'ltss_8b', 'ltss_9', 'ltss_10']) { expect(ask.visible[k], k).toBe(true); expect(ask.errors.some((e) => e.field === k), k).toBe(true); }
    expect(all.find((f) => f.key === 'ltss_1')!.rows).toHaveLength(17); expect(all.find((f) => f.key === 'ltss_2_home')!.rows).toHaveLength(11); expect(new Set(all.find((f) => f.key === 'ltss_1')!.rows!.map((r) => r.key)).size).toBe(17);
    const before = evaluateForm(ecmAssessment, { ltss_before: 'yes' }); expect(before.visible.ltss_1).toBe(false); expect(before.errors.map((e) => e.field)).toEqual(expect.arrayContaining(['ltss_before_on', 'ltss_before_where']));
  });
  it('asks for a follow-up assessment when a Tier 1 answer points to a need, and not for a declined answer', () => {
    const fired = (a: object) => evaluateForm(ecmAssessment, { ...base, ...a }).alerts.map((x) => x.key);
    for (const a of [{ ltss_1: { walking: 'yes' } }, { ltss_2: 'no' }, { ltss_4: 'no' }, { ltss_7: 'yes' }]) expect(fired(a), JSON.stringify(a)).toContain('ltss'); expect(fired({ ltss_2: 'yes', ltss_7: 'declined', ltss_9: 'yes' })).not.toContain('ltss'); expect(fired({ ltss_6a: 'yes' })).toEqual(expect.arrayContaining(['ltss', 'safety']));
  });
  it('asks whether there is a need in oral health, one of the state’s care plan areas', () => { const e = evaluateForm(ecmAssessment, {}); expect(e.visible.oral_need).toBe(true); expect(e.errors.some((x) => x.field === 'oral_need')).toBe(true); });
});

describe('PHQ-9', () => {
  it.each([[0, 0, 'Minimal depression'], [1, 9, 'Mild depression'], [2, 18, 'Moderately severe depression'], [3, 27, 'Severe depression']])('all items %i gives %i (%s)', (value, total, band) => {
    const r = evaluateForm(phq9, fill(q(1, 9), value));
    expect(r.scores.total).toMatchObject({ value: total, max: 27, band });
    expect(r.complete).toBe(true);
  });
  it('band edges: 4 minimal, 5 mild, 10 moderate, 14 moderate, 15 moderately severe, 20 severe', () => {
    const total = (n: number) => { const a = fill(q(1, 9), 0); let left = n; for (const k of q(1, 8)) { const v = Math.min(3, left); a[k] = v; left -= v; } return evaluateForm(phq9, a).scores.total!; };
    expect(total(4).band).toBe('Minimal depression'); expect(total(5).band).toBe('Mild depression'); expect(total(10).band).toBe('Moderate depression');
    expect(total(14).band).toBe('Moderate depression'); expect(total(15).band).toBe('Moderately severe depression'); expect(total(20).band).toBe('Severe depression');
  });
  it('item 9 above zero raises a suicide risk alert with an urgent task, whatever the total', () => {
    const r = evaluateForm(phq9, { ...fill(q(1, 8), 0), q9: 1 });
    expect(r.scores.total!.value).toBe(1);
    const alert = r.alerts.find((a) => a.key === 'item9')!;
    expect(alert).toMatchObject({ severity: 'critical', flag: 'suicide_risk', notifySupervisor: true });
    expect(alert.task?.priority).toBe('urgent');
    expect(evaluateForm(phq9, fill(q(1, 9), 0)).alerts).toEqual([]);
  });
  it('a total of 10 or more is a positive screen', () => {
    expect(evaluateForm(phq9, { ...fill(q(1, 9), 0), q1: 3, q2: 3, q3: 3, q4: 1 }).alerts.map((a) => a.key)).toEqual(['positive']);
  });
  it('a missing item is reported and blocks completion', () => {
    const r = evaluateForm(phq9, fill(q(1, 8), 1));
    expect(r.complete).toBe(false);
    expect(r.scores.total!.missing).toEqual(['q9']);
    expect(r.errors[0]!.field).toBe('q9');
  });
  it('gives no score when nothing was answered, and no range that an open question could change', () => {
    expect(evaluateForm(phq9, {}).scores.total).toMatchObject({ value: null, band: null });
    expect(evaluateForm(phq9, fill(q(1, 8), 0)).scores.total).toMatchObject({ value: 0, band: 'Minimal depression' });
    expect(evaluateForm(phq9, fill(q(1, 4), 0)).scores.total).toMatchObject({ value: 0, band: null });
  });
  it('rejects an answer that is not one of the choices', () => {
    expect(evaluateForm(phq9, { ...fill(q(1, 9), 0), q1: 7 }).errors.some((e) => e.field === 'q1')).toBe(true);
  });
});

describe('PHQ-2, GAD-7, CAGE-AID', () => {
  it('PHQ-2: 2 is negative, 3 is positive', () => {
    expect(evaluateForm(phq2, { q1: 1, q2: 1 }).scores.total).toMatchObject({ value: 2, result: 'negative' });
    const r = evaluateForm(phq2, { q1: 2, q2: 1 });
    expect(r.scores.total).toMatchObject({ value: 3, result: 'positive', max: 6 });
    expect(r.alerts[0]!.flag).toBe('depression_screen_positive');
  });
  it.each([[0, 0, 'Minimal anxiety'], [1, 7, 'Mild anxiety'], [2, 14, 'Moderate anxiety'], [3, 21, 'Severe anxiety']])('GAD-7 all items %i gives %i (%s)', (value, total, band) => {
    expect(evaluateForm(gad7, fill(q(1, 7), value)).scores.total).toMatchObject({ value: total, max: 21, band });
  });
  it('GAD-7 band edges 4/5, 9/10, 14/15', () => {
    const total = (n: number) => { const a = fill(q(1, 7), 0); let left = n; for (const k of q(1, 7)) { const v = Math.min(3, left); a[k] = v; left -= v; } return evaluateForm(gad7, a).scores.total!.band; };
    expect([total(4), total(5), total(9), total(10), total(14), total(15)]).toEqual(['Minimal anxiety', 'Mild anxiety', 'Mild anxiety', 'Moderate anxiety', 'Moderate anxiety', 'Severe anxiety']);
  });
  it('CAGE-AID: one Yes is a positive screen, two or more clinically significant', () => {
    const score = (yes: number) => evaluateForm(cageAid, Object.fromEntries(q(1, 4).map((k, i) => [k, i < yes ? 'yes' : 'no']))).scores.total!;
    expect(score(0)).toMatchObject({ value: 0, result: 'negative' });
    expect(score(1)).toMatchObject({ value: 1, band: 'Positive screen' });
    expect(score(2)).toMatchObject({ value: 2, band: 'Positive screen, clinically significant' });
    expect(score(4).value).toBe(4);
  });
});

describe('AUDIT-C', () => {
  const answers = { q1: 2, q2: 1, q3: 0 }; // total 3
  it('3 is positive for women and negative for men', () => {
    expect(evaluateForm(auditC, answers, { ctx: { member: { sex_at_birth: 'F' } } }).scores.total).toMatchObject({ value: 3, result: 'positive' });
    expect(evaluateForm(auditC, answers, { ctx: { member: { sex_at_birth: 'M' } } }).scores.total).toMatchObject({ value: 3, result: 'negative' });
  });
  it('4 is positive for men; the maximum is 12', () => {
    expect(evaluateForm(auditC, { q1: 2, q2: 1, q3: 1 }, { ctx: { member: { sex_at_birth: 'M' } } }).scores.total).toMatchObject({ value: 4, result: 'positive' });
    expect(evaluateForm(auditC, { q1: 4, q2: 4, q3: 4 }).scores.total).toMatchObject({ value: 12, max: 12 });
  });
  it('uses the lower threshold when sex is not recorded', () => {
    expect(evaluateForm(auditC, answers).scores.total!.result).toBe('positive');
    expect(evaluateForm(auditC, { q1: 2, q2: 0, q3: 0 }).scores.total!.result).toBe('negative');
  });
  it('someone who never drinks need not answer questions 2 and 3', () => {
    const r = evaluateForm(auditC, { q1: 0 });
    expect(r.complete).toBe(true);
    expect(r.scores.total!.value).toBe(0);
    expect(evaluateForm(auditC, { q1: 1 }).complete).toBe(false);
  });
});

describe('C-SSRS screener', () => {
  const risk = (a: Answers) => evaluateForm(cssrsScreener, a).scores.risk!;
  it('all No is no risk and questions 3 to 5 are skipped', () => {
    const r = evaluateForm(cssrsScreener, { q1: 'no', q2: 'no', q6: 'no' });
    expect(r.scores.risk).toMatchObject({ value: 0, result: 'none' });
    expect(r.visible).toMatchObject({ q3: false, q4: false, q5: false, q6_recent: false });
    expect(r.complete).toBe(true); expect(r.alerts).toEqual([]);
  });
  it('wish to be dead only is low risk', () => expect(risk({ q1: 'yes', q2: 'no', q6: 'no' }).result).toBe('low'));
  it('thoughts with a method is moderate', () => expect(risk({ q1: 'yes', q2: 'yes', q3: 'yes', q4: 'no', q5: 'no', q6: 'no' }).result).toBe('moderate'));
  it('intent or a plan is high', () => {
    expect(risk({ q1: 'yes', q2: 'yes', q3: 'no', q4: 'yes', q5: 'no', q6: 'no' }).result).toBe('high');
    expect(risk({ q1: 'yes', q2: 'yes', q3: 'no', q4: 'no', q5: 'yes', q6: 'no' }).result).toBe('high');
  });
  it('behavior in a lifetime is moderate; within 3 months is high', () => {
    expect(risk({ q1: 'no', q2: 'no', q6: 'yes', q6_recent: 'no' }).result).toBe('moderate');
    expect(risk({ q1: 'no', q2: 'no', q6: 'yes', q6_recent: 'yes' }).result).toBe('high');
  });
  it('an answer to a hidden question does not count', () => {
    expect(risk({ q1: 'no', q2: 'no', q4: 'yes', q6: 'no' }).value).toBe(0);
  });
  it('high risk raises a critical alert and tells the supervisor', () => {
    const r = evaluateForm(cssrsScreener, { q1: 'yes', q2: 'yes', q3: 'yes', q4: 'yes', q5: 'yes', q6: 'no' });
    expect(r.alerts.map((a) => a.key)).toEqual(['high']);
    expect(r.alerts[0]).toMatchObject({ severity: 'critical', notifySupervisor: true });
  });
});

describe('AHC health-related social needs', () => {
  const none = { q1: 'steady', q2: ['none'], q3: 'never', q4: 'never', q5: 'no', q6: 'no', q7: 1, q8: 1, q9: 1, q10: 1 };
  it('no needs: safety score 4, no alerts', () => {
    const r = evaluateForm(ahcHrsn, none);
    expect(r.scores.safety).toMatchObject({ value: 4, result: 'negative' });
    expect(r.scores.needs!.value).toBe(0);
    expect(r.alerts).toEqual([]);
  });
  it('safety score 11 or more is a need (10 is not)', () => {
    expect(evaluateForm(ahcHrsn, { ...none, q7: 2, q8: 3, q9: 2, q10: 3 }).scores.safety).toMatchObject({ value: 10, result: 'negative' });
    const r = evaluateForm(ahcHrsn, { ...none, q7: 3, q8: 3, q9: 2, q10: 3 });
    expect(r.scores.safety).toMatchObject({ value: 11, result: 'positive' });
    expect(r.alerts.map((a) => a.flag)).toEqual(['need_safety']);
  });
  it('each domain raises its own need', () => {
    const r = evaluateForm(ahcHrsn, { q1: 'none', q2: ['mold', 'leaks'], q3: 'sometimes', q4: 'never', q5: 'yes', q6: 'shut_off', q7: 5, q8: 5, q9: 5, q10: 5 });
    expect(r.alerts.map((a) => a.flag).sort()).toEqual(['need_food', 'need_housing', 'need_safety', 'need_transportation', 'need_utilities']);
    expect(r.scores.needs!.value).toBe(5);
    expect(r.scores.safety!.value).toBe(20);
  });
  it('a housing problem alone counts as a housing need; "None of the above" cannot be combined', () => {
    expect(evaluateForm(ahcHrsn, { ...none, q2: ['pests'] }).alerts.map((a) => a.flag)).toEqual(['need_housing']);
    expect(evaluateForm(ahcHrsn, { ...none, q2: ['pests', 'none'] }).errors[0]!.field).toBe('q2');
  });
});

describe('DAST-10 and EPDS (structure and scoring; wording needs a licence)', () => {
  it('DAST-10: item 3 is reverse scored', () => {
    const allNo = fill(q(1, 10), 'no');
    expect(evaluateForm(dast10, allNo).scores.total!.value).toBe(1); // "No" to item 3 scores 1
    expect(evaluateForm(dast10, { ...allNo, q3: 'yes' }).scores.total).toMatchObject({ value: 0, band: 'No problems reported' });
    expect(evaluateForm(dast10, { ...fill(q(1, 10), 'yes'), q3: 'no' }).scores.total).toMatchObject({ value: 10, band: 'Severe level' });
  });
  it('DAST-10 bands: 1-2 low, 3-5 moderate, 6-8 substantial, 9-10 severe', () => {
    const band = (yes: number) => evaluateForm(dast10, { ...fill(q(1, 10), 'no'), q3: 'yes', ...fill(['q1', 'q2', 'q4', 'q5', 'q6', 'q7', 'q8', 'q9', 'q10'].slice(0, yes), 'yes') }).scores.total!.band;
    expect([band(1), band(2), band(3), band(5), band(6), band(8), band(9)]).toEqual(['Low level', 'Low level', 'Moderate level', 'Moderate level', 'Substantial level', 'Substantial level', 'Severe level']);
  });
  it('EPDS: items 3 and 5 to 10 are reverse scored; range 0 to 30', () => {
    // First printed answer everywhere: items 1, 2, 4 score 0, the seven reversed items score 3 each.
    expect(evaluateForm(epds, fill(q(1, 10), 0)).scores.total).toMatchObject({ value: 21, band: 'Probable depression' });
    const lowest = { ...fill(q(1, 10), 3), q1: 0, q2: 0, q4: 0 };
    expect(evaluateForm(epds, lowest).scores.total).toMatchObject({ value: 0, band: 'Depression not likely' });
    const highest = { ...fill(q(1, 10), 0), q1: 3, q2: 3, q4: 3 };
    expect(evaluateForm(epds, highest).scores.total!.value).toBe(30);
  });
  it('EPDS cut-offs 10 and 13, and item 10 raises the self-harm alert', () => {
    const base = { ...fill(q(1, 10), 3), q1: 0, q2: 0, q4: 0 }; // total 0
    expect(evaluateForm(epds, { ...base, q1: 3, q2: 3, q4: 3 }).scores.total).toMatchObject({ value: 9, band: 'Depression not likely' });
    expect(evaluateForm(epds, { ...base, q1: 3, q2: 3, q4: 3, q3: 2 }).scores.total).toMatchObject({ value: 10, band: 'Possible depression' });
    expect(evaluateForm(epds, { ...base, q1: 3, q2: 3, q4: 3, q3: 0, q5: 2 }).scores.total).toMatchObject({ value: 13, band: 'Probable depression' });
    expect(evaluateForm(epds, base).alerts).toEqual([]);
    expect(evaluateForm(epds, { ...base, q10: 2 }).alerts.map((a) => a.key)).toContain('item10');
  });
});

describe('DHCS 8765 A (adult screening tool)', () => {
  const allNo = { q1: 'no', q2: 'Feeling low', q3: 'no', ...fill(['q4', 'q5', 'q6', 'q7', 'q8', 'q9', 'q10', 'q11', 'q12', 'q13', 'q14'], 'no') };
  it('keeps the printed wording and points', () => {
    const fields = dhcs8765Adult.pages[0]!.sections[0]!.fields;
    expect(tr(fields.find((f) => f.key === 'q1')!.label)).toBe('Is this an emergency or crisis situation?');
    expect(tr(fields.find((f) => f.key === 'q11')!.label)).toBe('In the past month, have you had thoughts about ending your life, wished you were dead, or wished you could go to sleep and not wake up?');
    expect(fields.filter((f) => f.scoreMap).map((f) => [f.number, f.scoreMap!.yes])).toEqual([['4', 1], ['5', 1], ['6', 1], ['7', 1], ['8', 1], ['9', 1], ['10', 1], ['10a', 1], ['10b', 1], ['11', 2], ['12', 2]]);
    expect(dhcs8765Adult.scoring![0]!.max).toBe(13);
  });
  it('all No scores 0 and refers to the managed care plan', () => {
    const r = evaluateForm(dhcs8765Adult, allNo, adult);
    expect(r.scores.total).toMatchObject({ value: 0, result: 'refer_mcp' });
    expect(r.stop).toBeNull(); expect(r.complete).toBe(true);
  });
  it('5 refers to the managed care plan, 6 to the county mental health plan', () => {
    const five = { ...allNo, q4: 'yes', q5: 'yes', q6: 'yes', q7: 'yes', q8: 'yes' };
    expect(evaluateForm(dhcs8765Adult, five, adult).scores.total).toMatchObject({ value: 5, result: 'refer_mcp' });
    expect(evaluateForm(dhcs8765Adult, { ...five, q9: 'yes' }, adult).scores.total).toMatchObject({ value: 6, result: 'refer_mhp' });
  });
  it('every Yes gives the maximum of 13', () => {
    const all = { ...fill(['q4', 'q5', 'q6', 'q7', 'q8', 'q9', 'q10', 'q10a', 'q10b', 'q11', 'q12'], 'yes'), q1: 'no', q3: 'no', q13: 'no', q14: 'no' };
    expect(evaluateForm(dhcs8765Adult, all, adult).scores.total!.value).toBe(13);
  });
  it('10a and 10b are asked only after Yes to 10, and score 0 otherwise', () => {
    const r = evaluateForm(dhcs8765Adult, { ...allNo, q10a: 'yes', q10b: 'yes' }, adult);
    expect(r.visible.q10a).toBe(false);
    expect(r.scores.total!.value).toBe(0);
    expect(evaluateForm(dhcs8765Adult, { ...allNo, q10: 'yes', q10a: 'yes', q10b: 'yes' }, adult).scores.total!.value).toBe(3);
  });
  it('unanswered questions score 0 and do not block completion', () => {
    const r = evaluateForm(dhcs8765Adult, { q1: 'no', q4: 'yes', q11: 'yes' }, adult);
    expect(r.scores.total!.value).toBe(3);
    expect(r.complete).toBe(true);
  });
  it('crisis stops the screening with no score', () => {
    const r = evaluateForm(dhcs8765Adult, { q1: 'yes', q4: 'yes' }, adult);
    expect(r.stop).toMatchObject({ key: 'crisis', outcome: 'crisis', severity: 'critical' });
    expect(r.scores).toEqual({});
  });
  it('already receiving services from the plan stops it; treatment elsewhere continues with a flag', () => {
    expect(evaluateForm(dhcs8765Adult, { ...allNo, q3: 'yes', q3_where: 'mhp' }, adult).stop).toMatchObject({ outcome: 'already_receiving' });
    const r = evaluateForm(dhcs8765Adult, { ...allNo, q3: 'yes', q3_where: 'other' }, adult);
    expect(r.stop).toBeNull();
    expect(r.alerts.map((a) => a.flag)).toEqual(['mh_treatment_outside_plan']);
  });
  it('question 11 Yes continues, scores 2 and raises the clinician referral', () => {
    const r = evaluateForm(dhcs8765Adult, { ...allNo, q11: 'yes' }, adult);
    expect(r.scores.total!.value).toBe(2);
    expect(r.alerts.find((a) => a.key === 'suicidality')).toMatchObject({ severity: 'critical', flag: 'suicide_risk' });
  });
  it('substance questions are not scored and offer one referral', () => {
    const r = evaluateForm(dhcs8765Adult, { ...allNo, q13: 'yes', q14: 'yes' }, adult);
    expect(r.scores.total!.value).toBe(0);
    expect(r.alerts.filter((a) => a.flag === 'substance_use_referral_offer')).toHaveLength(1);
  });
  it('refuses a member under 21 and an unknown age', () => {
    expect(evaluateForm(dhcs8765Adult, allNo, { ctx: { member: { age: 20 } } }).errors.map((e) => e.message)).toContain('This member is age 20 or younger. Switch to the Youth Screening Tool.');
    expect(evaluateForm(dhcs8765Adult, allNo, { ctx: { member: {} } }).complete).toBe(false);
  });
});

describe('DHCS 8765 C (youth screening tool)', () => {
  const scored = ['q8', 'q10', 'q11', 'q12', 'q13', 'q14', 'q15', 'q16', 'q18', 'q19', 'q20', 'q21', 'q22', 'q23'];
  const allNo = { q1: 'no', q2: 'self', q3: 'Worried', q4: 'no', q5: 'Last spring', q5_months: 8, q6: 'no', q7: 'no', q9: 'no', q17: 'no', ...fill(scored, 'no') };
  it('the maximum is 19 and the wording differs between the two versions', () => {
    expect(evaluateForm(dhcs8765YouthSelf, { ...allNo, ...fill(scored, 'yes') }, youth).scores.total!.value).toBe(19);
    const label = (def: FormDefinition, key: string) => tr(def.pages[0]!.sections[0]!.fields.find((f) => f.key === key)!.label);
    expect(label(dhcs8765YouthSelf, 'q19')).toBe('Do you hurt yourself on purpose?');
    expect(label(dhcs8765YouthBehalf, 'q19')).toBe('Does the child/youth self-harm or behave in a manner that may cause harm to themselves?');
    expect(label(dhcs8765YouthBehalf, 'q14')).toBe('Is the primary caretaker for the child/youth often not around or unable to take care of the child/youth?');
  });
  it('5 goes to the managed care plan, 6 to the county mental health plan', () => {
    const five = { ...allNo, q8: 'yes', q10: 'yes', q11: 'yes', q22: 'yes' };
    expect(evaluateForm(dhcs8765YouthSelf, five, youth).scores.total).toMatchObject({ value: 5, result: 'refer_mcp' });
    expect(evaluateForm(dhcs8765YouthSelf, { ...five, q12: 'yes' }, youth).scores.total).toMatchObject({ value: 6, result: 'refer_mhp' });
  });
  it.each(['q6', 'q7', 'q9'])('Yes to %s stops the screening and refers to the county plan with no score', (key) => {
    const r = evaluateForm(dhcs8765YouthSelf, { ...allNo, [key]: 'yes' }, youth);
    expect(r.stop).toMatchObject({ key: 'mhp_criteria', outcome: 'refer_mhp' });
    expect(r.scores).toEqual({});
  });
  it('crisis is checked before anything else', () => {
    expect(evaluateForm(dhcs8765YouthSelf, { ...allNo, q1: 'yes', q6: 'yes' }, youth).stop!.key).toBe('crisis');
  });
  it('question 2 decides the version', () => {
    expect(evaluateForm(dhcs8765YouthSelf, { ...allNo, q2: 'someone_else' }, youth).errors.map((e) => e.message)).toContain('The caller is asking about someone else. Switch to the “Respondent on Behalf of Youth” version of the tool.');
    expect(evaluateForm(dhcs8765YouthBehalf, { ...allNo, q2: 'someone_else' }, youth).complete).toBe(true);
    expect(evaluateForm(dhcs8765YouthBehalf, { ...allNo, q2: 'self' }, youth).complete).toBe(false);
  });
  it('questions 19, 20 and 21 raise clinician referrals; 21 is harm to others', () => {
    const r = evaluateForm(dhcs8765YouthSelf, { ...allNo, q20: 'yes', q21: 'yes' }, youth);
    expect(r.scores.total!.value).toBe(4);
    expect(r.alerts.filter((a) => a.severity === 'critical').map((a) => a.flag).sort()).toEqual(['harm_to_others_risk', 'suicide_risk']);
  });
  it('primary care gap: over 6 months at age 3 or younger, over 12 months at age 4 and older; exactly 6 or 12 does not count', () => {
    const gap = (age: number, months: number) => evaluateForm(dhcs8765YouthBehalf, { ...allNo, q2: 'someone_else', q5_months: months }, { ctx: { member: { age } } }).alerts.some((a) => a.key === 'pcp_gap');
    expect([gap(3, 6), gap(3, 7), gap(4, 12), gap(4, 13), gap(15, 8)]).toEqual([false, true, false, true, false]);
  });
  it('ages 12 to 17 show the minor consent notice; 21 and older is refused', () => {
    expect(evaluateForm(dhcs8765YouthSelf, allNo, youth).alerts.map((a) => a.key)).toContain('minor_consent');
    expect(evaluateForm(dhcs8765YouthSelf, allNo, { ctx: { member: { age: 9 } } }).alerts.map((a) => a.key)).not.toContain('minor_consent');
    expect(evaluateForm(dhcs8765YouthSelf, allNo, { ctx: { member: { age: 21 } } }).complete).toBe(false);
  });
});

describe('conditional logic', () => {
  const def: FormDefinition = {
    schema: 1, key: 'logic_test', title: { en: 'Housing check', es: 'Revisión de vivienda' }, languages: ['en', 'es'],
    pages: [
      { key: 'one', sections: [{ key: 's1', fields: [
        { key: 'has_home', type: 'yes_no', label: { en: 'Do you have a place to stay?', es: '¿Tiene dónde quedarse?' }, required: true },
        { key: 'where', type: 'single_choice', label: 'Where?', showIf: { field: 'has_home', op: 'eq', value: 'yes' }, requiredIf: { field: 'has_home', op: 'eq', value: 'yes' }, options: [{ value: 'own', label: 'Own place' }, { value: 'family', label: 'With family' }] },
        { key: 'family_name', type: 'short_text', label: 'Family member', showIf: { all: [{ field: 'has_home', op: 'eq', value: 'yes' }, { field: 'where', op: 'eq', value: 'family' }] } },
        { key: 'nights_outside', type: 'number', label: 'Nights outside this month', showIf: { field: 'has_home', op: 'eq', value: 'no' }, validation: { min: 0, max: 31, integer: true } },
        { key: 'needs', type: 'multi_choice', label: 'Needs', options: [{ value: 'food', label: 'Food' }, { value: 'ride', label: 'Ride' }] },
        { key: 'household', type: 'table', label: 'Household', columns: [{ key: 'name', type: 'short_text', label: 'Name', required: true }, { key: 'age', type: 'number', label: 'Age', validation: { min: 0, max: 120 } }], validation: { maxRows: 3 } },
        { key: 'height_in', type: 'number', label: 'Height' }, { key: 'weight_lb', type: 'number', label: 'Weight' },
        { key: 'bmi', type: 'calculated', label: 'BMI', formula: 'bmi(weight_lb, height_in)' },
        { key: 'phone', type: 'phone', label: 'Phone' }, { key: 'email', type: 'email', label: 'Email' }, { key: 'moved_in', type: 'date', label: 'Moved in', validation: { notFuture: true } },
      ] }] },
      { key: 'two', title: 'Food', showIf: { field: 'needs', op: 'contains', value: 'food' }, sections: [{ key: 's2', fields: [{ key: 'pantry', type: 'yes_no', label: 'Used a pantry?', required: true }] }] },
      { key: 'three', sections: [{ key: 's3', fields: [{ key: 'notes', type: 'long_text', label: 'Notes' }] }] },
    ],
    skips: [{ key: 'no_home_ends', when: { field: 'nights_outside', op: 'gte', value: 20 }, action: 'end', fromPage: 'one' }],
    validations: [{ key: 'many_nights', when: { field: 'nights_outside', op: 'gt', value: 10 }, level: 'warning', message: 'More than 10 nights outside: offer shelter options.' }],
    prefill: [{ field: 'phone', source: 'member.phone' }], writeback: [{ field: 'phone', target: 'member.phone', mode: 'overwrite' }, { field: 'email', target: 'member.email', mode: 'if_empty' }],
  };
  it('the definition is valid', () => expect(checkDefinition(def)).toEqual([]));
  it('shows and hides fields, including nested AND conditions', () => {
    const r = evaluateForm(def, { has_home: 'yes', where: 'family' });
    expect(r.visible).toMatchObject({ where: true, family_name: true, nights_outside: false });
    expect(evaluateForm(def, { has_home: 'yes', where: 'own' }).visible.family_name).toBe(false);
    expect(evaluateForm(def, { has_home: 'no' }).visible).toMatchObject({ where: false, family_name: false, nights_outside: true });
  });
  it('accepts true/false for yes/no answers', () => expect(evaluateForm(def, { has_home: true, where: 'own' }).values.has_home).toBe('yes'));
  it('a field made required by a condition blocks completion only while it shows', () => {
    expect(evaluateForm(def, { has_home: 'yes' }).errors.map((e) => e.field)).toEqual(['where']);
    expect(evaluateForm(def, { has_home: 'no' }).complete).toBe(true);
  });
  it('answers in hidden fields are dropped, and fields that depended on them hide too', () => {
    const r = evaluateForm(def, { has_home: 'no', where: 'family', family_name: 'Aunt Zztest' });
    expect(r.values.where).toBeUndefined(); expect(r.values.family_name).toBeUndefined();
    expect(r.visible.family_name).toBe(false);
  });
  it('a page shows only when its condition holds, and its required question then counts', () => {
    expect(evaluateForm(def, { has_home: 'no' }).pages).toEqual([{ key: 'one', visible: true, reachable: true }, { key: 'two', visible: false, reachable: false }, { key: 'three', visible: true, reachable: true }]);
    expect(evaluateForm(def, { has_home: 'no', needs: ['food'] }).errors.map((e) => e.field)).toEqual(['pantry']);
  });
  it('skip logic can end the form: later pages are not reached or required', () => {
    const r = evaluateForm(def, { has_home: 'no', nights_outside: 25, needs: ['food'], notes: 'x' });
    expect(r.pages.map((p) => p.reachable)).toEqual([true, false, false]);
    expect(r.complete).toBe(true); expect(r.values.notes).toBeUndefined();
  });
  it('warnings do not block; errors do', () => {
    const r = evaluateForm(def, { has_home: 'no', nights_outside: 12 });
    expect(r.warnings.map((w) => w.message)).toEqual(['More than 10 nights outside: offer shelter options.']);
    expect(r.complete).toBe(true);
    expect(evaluateForm(def, { has_home: 'no', nights_outside: 40 }).complete).toBe(false);
    expect(evaluateForm(def, { has_home: 'no', nights_outside: 2.5 }).complete).toBe(false);
  });
  it('validates phone, email, future dates and table rows', () => {
    const r = evaluateForm(def, { has_home: 'no', phone: '555', email: 'not-an-email', moved_in: '2027-01-01', household: [{ name: 'Sam Zztest', age: 9 }, { age: 200 }] }, { today: '2026-12-20' });
    expect(r.errors.map((e) => e.field).sort()).toEqual(['email', 'household', 'household', 'moved_in', 'phone']);
    expect(evaluateForm(def, { has_home: 'no', phone: '(805) 555-0142', email: 'sam@example.test', moved_in: '2026-12-20', household: [{ name: 'Sam Zztest' }] }, { today: '2026-12-20' }).complete).toBe(true);
    expect(evaluateForm(def, { has_home: 'no', household: [{ name: 'A' }, { name: 'B' }, { name: 'C' }, { name: 'D' }] }).complete).toBe(false);
  });
  it('calculated fields update from other answers', () => {
    expect(evaluateForm(def, { has_home: 'no', height_in: 65, weight_lb: 150 }).values.bmi).toBe(25);
    expect(evaluateForm(def, { has_home: 'no', height_in: 65 }).values.bmi).toBeUndefined();
  });
  it('reports progress', () => expect(evaluateForm(def, { has_home: 'no', nights_outside: 1 }).progress).toMatchObject({ answered: 2 }));
  it('prefills only mapped fields and never guesses', () => {
    expect(resolvePrefill(def, { member: { phone: '8055550142', email: 'old@example.test' } })).toEqual({ phone: '8055550142' });
    expect(resolvePrefill(def, { member: {} })).toEqual({});
  });
  it('write-back applies only verified answers, and "only if empty" respects an existing value', () => {
    const values = { phone: '8055550199', email: 'new@example.test' };
    const current = { member: { phone: '8055550142', email: 'old@example.test' } };
    expect(planWriteback(def, values, current, false).every((c) => !c.apply)).toBe(true);
    const plan = planWriteback(def, values, current, true);
    expect(plan.find((c) => c.target === 'member.phone')).toMatchObject({ apply: true, value: '8055550199', current: '8055550142' });
    expect(plan.find((c) => c.target === 'member.email')).toMatchObject({ apply: false, reason: 'The record already has a value.' });
    expect(planWriteback(def, values, { member: { phone: '8055550199' } }, true).map((c) => c.target)).toEqual(['member.email']);
  });
  it('serves Spanish text where it exists and lists what is missing', () => {
    expect(tr(def.title, 'es')).toBe('Revisión de vivienda');
    expect(tr(def.pages[0]!.sections[0]!.fields[1]!.label, 'es')).toBe('Where?');
    expect(missingTranslations(def, 'es')).toContain('Question: “Where?”');
    expect(missingTranslations(def, 'es').join()).not.toContain('Do you have a place');
  });
  it('the print payload lists only what was shown, in order', () => {
    const r = evaluateForm(def, { has_home: 'yes', where: 'family', family_name: 'Aunt Zztest', needs: ['ride'] });
    const print = buildPrintPayload(def, r, { lang: 'en', version: 3, watermark: 'DRAFT' });
    expect(print).toMatchObject({ title: 'Housing check', version: 3, watermark: 'DRAFT' });
    expect(print.pages.map((p) => p.sections[0]!.rows.map((row) => row.key))[0]).not.toContain('nights_outside');
    expect(print.pages[0]!.sections[0]!.rows.find((row) => row.key === 'where')!.value).toBe('With family');
    expect(print.pages).toHaveLength(2);
  });
  it('compares versions', () => {
    const next: FormDefinition = structuredClone(def);
    next.pages[0]!.sections[0]!.fields = next.pages[0]!.sections[0]!.fields.filter((f) => f.key !== 'email');
    next.pages[0]!.sections[0]!.fields[0]!.label = 'Do you have a safe place to stay?';
    next.pages[2]!.sections[0]!.fields.push({ key: 'follow_up', type: 'date', label: 'Follow-up date' });
    const diff = diffDefinitions(def, next);
    expect(diff.added).toEqual(['follow_up']); expect(diff.removed).toEqual(['email']);
    expect(diff.changed).toEqual([{ key: 'has_home', what: ['label'] }]);
  });
  it('catches broken definitions', () => {
    const bad: FormDefinition = structuredClone(def);
    bad.pages[0]!.sections[0]!.fields[1]!.showIf = { field: 'no_such_field', op: 'eq', value: 1 };
    bad.pages[0]!.sections[0]!.fields[8]!.formula = 'bmi(weight_lb, ';
    bad.pages[0]!.sections[0]!.fields.push({ key: 'phone', type: 'short_text', label: 'Again' });
    const problems = checkDefinition(bad).join(' ');
    expect(problems).toContain('no_such_field'); expect(problems).toContain('Two fields share the key "phone"'); expect(problems).toContain('Field "bmi"');
  });
});

describe('formulas', () => {
  const run = (f: string, answers: Answers = {}) => evalFormula(f, { answers, today: '2026-12-20' });
  it('does arithmetic with the usual precedence', () => { expect(run('1 + 2 * 3')).toBe(7); expect(run('(1 + 2) * 3')).toBe(9); expect(run('round(10 / 3, 2)')).toBe(3.33); expect(run('-a + 5', { a: 2 })).toBe(3); });
  it('handles conditions, text and missing values', () => {
    expect(run('a > 2 ? "high" : "low"', { a: 3 })).toBe('high');
    expect(run('if(x == "yes", 1, 0)', { x: 'yes' })).toBe(1);
    expect(run('a + b', { a: 1 })).toBeNull(); expect(run('sum(a, b, c)', { a: 1, c: 2 })).toBe(3); expect(run('count(a, b, c)', { a: 1, c: 2 })).toBe(2);
    expect(run('10 / zero', { zero: 0 })).toBeNull(); expect(run('coalesce(a, "none")')).toBe('none');
  });
  it('works with dates and ages', () => {
    expect(run('age(dob)', { dob: '2005-12-21' })).toBe(20); expect(run('age(dob)', { dob: '2005-12-20' })).toBe(21);
    expect(run('datediff(a, b)', { a: '2026-12-01', b: '2026-12-20' })).toBe(19); expect(run('datediff(a, today(), "months")', { a: '2025-11-20' })).toBe(13);
  });
  it('refuses anything that is not a formula', () => {
    expect(() => run('process.exit(1)')).toThrow(); expect(() => run('a; b')).toThrow(); expect(() => run('constructor("x")')).toThrow(); expect(() => run('1 +')).toThrow();
  });
});
