// Rules an agency writes, holds on groups of charges, shared time and diagnosis codes that do not fit. Plain calculation; everything is fictional.
import { describe, expect, it } from 'vitest';
import { ageOn, conditionMet, conditionProblem, groupHoldFindings, homelessFinding, memberFitFindings, overlapKind, ruleFinding, ruleFindings, ruleMet, type AgencyRule, type GroupHold, type RuleCondition, type RuleFacts } from '../../src/modules/billing/check-extras.js';

const facts: RuleFacts = { payer: 'p1', program: 'ecm', staff: 'u1', code: 'G9008', modifier: ['U1', 'GQ'], diagnosis: ['F11.20', 'Z59.00'], place_of_service: '12', staff_classification: 'clinical', contact_method: 'phone', units: 9, minutes: 130, charge: 225, days_since_service: 40 };
const c = (field: RuleCondition['field'], op: RuleCondition['op'], ...values: string[]): RuleCondition => ({ field, op, values });

describe('agency rules', () => {
  it.each([
    [c('code', 'is', 'G9008', 'G9012'), true], [c('code', 'is_not', 'G9008'), false], [c('modifier', 'is', 'gq'), true], [c('modifier', 'is_not', '95'), true], [c('diagnosis', 'is', 'F1*'), true], [c('diagnosis', 'is', 'F1120'), true], [c('diagnosis', 'is', 'F2*'), false],
    [c('units', 'more_than', '8'), true], [c('units', 'more_than', '9'), false], [c('units', 'less_than', '10'), true], [c('charge', 'is', '225'), true], [c('charge', 'is_not', '225'), false], [c('place_of_service', 'is_empty'), false], [c('place_of_service', 'is_not_empty'), true],
  ])('%j is %s', (rule, met) => { expect(conditionMet(rule, facts)).toBe(met); });
  it('never reads a missing number as zero', () => { expect(conditionMet(c('units', 'less_than', '5'), { ...facts, units: null })).toBe(false); expect(conditionMet(c('units', 'is_empty'), { ...facts, units: null })).toBe(true); expect(conditionMet(c('units', 'is_empty'), { ...facts, units: 0 })).toBe(false); });
  it('refuses a condition that makes no sense', () => {
    expect(conditionProblem(c('code', 'is'))).toBe('Enter a value.'); expect(conditionProblem(c('code', 'more_than', '5'))).toContain('only with numbers'); expect(conditionProblem(c('units', 'more_than', 'many'))).toBe('Enter one number.'); expect(conditionProblem(c('units', 'more_than', '8'))).toBeNull(); expect(conditionProblem(c('diagnosis', 'is_empty'))).toBeNull();
  });
  it('speaks only when every condition is met, and never without one', () => {
    const rule = (conditions: RuleCondition[]): AgencyRule => ({ id: 'r1', name: 'Long calls', conditions, level: 'hold', message: 'Check the call log.', owner: 'supervisor', version: 2, applies: ['charge'] });
    expect(ruleFindings([rule([c('contact_method', 'is', 'phone'), c('minutes', 'more_than', '120')])], facts, '2026-06-01')).toEqual([{ code: 'agency_rule:r1', level: 'hold', reason: 'agency_rule', message: 'Long calls, version 2: Check the call log.', owner: 'Supervisor' }]);
    expect(ruleFindings([rule([c('contact_method', 'is', 'phone'), c('minutes', 'more_than', '200')]), rule([])], facts, '2026-06-01')).toEqual([]);
    const dated = { ...rule([c('minutes', 'more_than', '120')]), effective_from: '2026-07-01', effective_to: '2026-07-31' }; expect(['2026-06-30', '2026-07-01', '2026-07-31', '2026-08-01'].map((d) => ruleFindings([dated], facts, d).length)).toEqual([0, 1, 1, 0]);
  });
  it('asks for a field only while it is empty, and never lets go of the modifier it added', () => {
    const base = { id: 'r2', name: 'Referral', version: 1, applies: ['charge'] as const, conditions: [c('code', 'is', 'G9008')], message: 'Add it.', owner: 'billing' as const };
    const ask = { ...base, applies: ['charge'], level: 'require', field: 'referring_provider' } as AgencyRule; expect(ruleFinding(ask, facts)).toMatchObject({ level: 'hold' }); expect(ruleFinding(ask, { ...facts, referring_provider: 'c1' })).toBeNull();
    const set = { ...base, applies: ['charge'], conditions: [c('modifier', 'is_empty')], level: 'set', field: 'modifier', value: 'U4' } as AgencyRule; expect(ruleMet(set, { ...facts, modifier: [] })).toBe(true); expect(ruleMet(set, { ...facts, modifier: ['U4'] })).toBe(true); expect(ruleMet(set, { ...facts, modifier: ['U1', 'U4'] })).toBe(false); expect(ruleFinding(set, facts)).toBeNull();
    expect(conditionMet(c('member_age', 'less_than', '21'), { ...facts, member_age: 20 })).toBe(true); expect(conditionMet(c('member_age', 'less_than', '21'), facts)).toBe(false);
  });
});

describe('holds on groups of charges', () => {
  const hold: GroupHold = { id: 'h1', scope: 'payer', target: 'p1', target_label: 'ZZTEST Plan', reason: 'payer_problem', reason_label: 'Payer problem', note: 'New address from the plan', until: '2026-12-20', by_name: 'Blake Biller' };
  const line = { payer: 'p1', program: null, staff: null, member: 'm1', code: 'G9008' };
  it('stops the charges of its target through its last day', () => {
    expect(groupHoldFindings([hold], line, '2026-12-20')[0]).toMatchObject({ code: 'group_hold:h1', level: 'hold', reason: 'payer_problem' }); expect(groupHoldFindings([hold], line, '2026-12-21')).toEqual([]); expect(groupHoldFindings([hold], { ...line, payer: 'p2' }, '2026-12-01')).toEqual([]);
    expect(groupHoldFindings([{ ...hold, scope: 'member', target: 'm1', target_label: 'MBR-1' }], line, '2026-12-01')[0]!.message).toMatch(/^All charges of this member are on hold/);
  });
});

describe('shared time', () => {
  it.each([['09:00', '10:00', '09:15', '09:45', 'full'], ['09:00', '10:00', '09:00', '10:00', 'full'], ['09:00', '10:00', '09:30', '10:30', 'part'], ['09:00', '10:00', '10:00', '11:00', 'back_to_back'], ['09:00', '10:00', '11:00', '12:00', null], ['09:00', null, '09:00', '10:00', null]] as const)('%s to %s against %s to %s: %s', (a, b, d, e, kind) => { expect(overlapKind(a, b, d, e)).toBe(kind); });
});

describe('diagnosis codes and the member', () => {
  it('asks for a homeless code only when the member has no home and none is there', () => { expect(homelessFinding(true, ['F11.20'])[0]).toMatchObject({ code: 'homeless_code_missing', level: 'warning' }); expect(homelessFinding(true, ['Z59.01'])).toEqual([]); expect(homelessFinding(false, [])).toEqual([]); expect(homelessFinding(true, ['Z59.1'])).toHaveLength(1); });
  it('warns, never holds, when a code belongs to another sex or age', () => {
    expect(memberFitFindings(['O09.90'], 'M', 30).map((f) => [f.code, f.level])).toEqual([['diagnosis_sex', 'warning']]); expect(memberFitFindings(['N40.0'], 'F', 60)[0]!.code).toBe('diagnosis_sex'); expect(memberFitFindings(['G30.9'], 'F', 9)[0]!.code).toBe('diagnosis_age');
    expect(memberFitFindings(['Z59.00', 'F32.9'], 'F', 40)).toEqual([]); expect(memberFitFindings(['O09.90'], null, null)).toEqual([]); expect(memberFitFindings(['O09.90'], 'F', 25)).toEqual([]);
  });
  it('counts full years', () => { expect(ageOn('2000-06-15', '2026-06-14')).toBe(25); expect(ageOn('2000-06-15', '2026-06-15')).toBe(26); expect(ageOn(null, '2026-01-01')).toBeNull(); });
});
