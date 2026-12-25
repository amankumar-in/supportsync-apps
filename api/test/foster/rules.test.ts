import { describe, expect, it } from 'vitest';
import { ageOn, amountFor, appliesTo, capacityProblem, DEFAULTS, dueDate, matchHome, monthOf, pickRate, placementDays, RULES, settingsProblem, updateWindow, type ChildFacts, type HomeFacts, type RateRow } from '../../src/modules/foster/rules.js';

const home: HomeFacts = { id: 'h', name: 'ZZTEST Home', status: 'approved', home_type: 'resource_family', capacity: 2, placed: 0, held: 0, placed_member_ids: [], blockers: [], county: 'santa_barbara', school_district: null, min_age: 5, max_age: 12, genders: ['female'], languages: ['es'], needs_accepted: [], siblings_max: null, emergency: false, pets: true, smokers: false, other_children: 0, on_hold_until: null, hold_reason: null, specific_child: false, approval_closes: null, declined: false, sibling_here: false, is_current: false, last_ended: null };
const child: ChildFacts = { age: 9, gender: 'female', language: 'es', needs: [], county: 'santa_barbara', school_district: null, no_pets: false, no_smoking: false, no_other_children: false, urgency: 'planned', needed_by: '2026-12-22', keep_with: 0 };
const match = (h: Partial<HomeFacts> = {}, c: Partial<ChildFacts> = {}) => matchHome({ ...home, ...h }, { ...child, ...c }, (_l, v) => v);

describe('foster care rules', () => {
  it('stops a home with no bed, no approval or an open requirement', () => {
    expect(match().stops).toEqual([]);
    expect(match({ placed: 2 }).stops).toHaveLength(1); expect(match({ placed: 1, held: 1 }).stops).toHaveLength(1);
    expect(match({ status: 'inactive' }).stops).not.toEqual([]); expect(match({ status: 'applicant' }).stops).not.toEqual([]);
    expect(match({ blockers: ['CPR and first aid certificates needed'] }).stops).toHaveLength(1);
    expect(match({ is_current: true }).stops).not.toEqual([]);
  });
  it('shows a mismatch as a conflict, never as a stop', () => {
    const m = match({}, { age: 15, no_pets: true }); expect(m.stops).toEqual([]); expect(m.conflicts).toHaveLength(2); expect(match().score).toBeGreaterThan(m.score);
  });
  it('counts six children with the family’s own, unless the state approved more', () => {
    expect(capacityProblem({ capacity: 6, own_children: 0 })).toBeNull(); expect(capacityProblem({ capacity: 5, own_children: 2 })).toMatch(/more than 6/);
    expect(capacityProblem({ capacity: 5, own_children: 2, dap: 'DAP-1' })).toBeNull();
  });
  it('knows who each requirement is for', () => {
    const rule = (key: string) => RULES.find((r) => r.key === key)!; const today = '2026-12-22';
    expect(appliesTo(rule('criminal_record'), { role: 'adult', date_of_birth: '1990-01-01' }, today)).toBe(true);
    expect(appliesTo(rule('criminal_record'), { role: 'child', date_of_birth: '2015-01-01' }, today)).toBe(false);
    expect(appliesTo(rule('criminal_record'), { role: 'child', date_of_birth: '2008-12-22' }, today)).toBe(true);
    expect(appliesTo(rule('driving_record'), { role: 'adult', date_of_birth: '1990-01-01', drives: false }, today)).toBe(false);
    expect(appliesTo(rule('interview'), { role: 'applicant', date_of_birth: '1990-01-01', left_on: '2026-12-01' }, today)).toBe(false);
    expect(dueDate(rule('first_aid'), DEFAULTS, '2026-11-01', '2026-12-01')).toBe('2027-03-01'); expect(dueDate(rule('needs_plan'), DEFAULTS, '2026-12-01', null)).toBe('2026-12-31');
  });
  it('lets an agency shorten a limit and never lengthen it', () => {
    expect(settingsProblem({ ...DEFAULTS, intake_days: 10 })).toBeNull(); expect(settingsProblem({ ...DEFAULTS, children_per_worker: 19 })).toMatch(/18/); expect(settingsProblem({ ...DEFAULTS, annual_hours: 4 })).toMatch(/8/); expect(settingsProblem({ ...DEFAULTS, child_visit_days: 30 })).toMatch(/Source/);
  });
  it('counts placement days once when a child moves', () => {
    const { from, to } = monthOf('2026-11-10'); expect([from, to]).toEqual(['2026-11-01', '2026-11-30']);
    const a = placementDays({ start_on: '2026-10-05', end_on: '2026-11-11' }, [], from, to); const b = placementDays({ start_on: '2026-11-11', end_on: null }, [], from, to);
    expect(a.days + b.days).toBe(30);
    expect(placementDays({ start_on: '2026-11-01', end_on: null }, [{ from_on: '2026-11-03', to_on: '2026-11-06', paid: 'no' }, { from_on: '2026-11-10', to_on: '2026-11-11', paid: 'undecided' }, { from_on: '2026-11-20', to_on: '2026-11-22', paid: 'yes' }], from, to)).toEqual({ days: 26, unpaid: 3, undecided: 1 });
    expect(amountFor({ unit: 'month', amount: 3000 }, 26, 30)).toBe(2600); expect(amountFor({ unit: 'day', amount: 33.33 }, 3, 30)).toBe(99.99);
  });
  it('never guesses between two rates', () => {
    const rate = (id: string, x: Partial<RateRow> = {}): RateRow => ({ id, home_type: null, placing_agency_id: null, level_of_care: null, effective_from: '2026-01-01', effective_to: null, confirmed_on: null, ...x }); const p = { rate_id: null, home_type: 'resource_family', placing_agency_id: 'org', level_of_care: 'Basic' };
    expect(pickRate([rate('a'), rate('b')], p, '2026-12-01')).toBe('several'); expect(pickRate([rate('a'), rate('b', { level_of_care: 'basic' })], p, '2026-12-01')).toMatchObject({ id: 'b' });
    expect(pickRate([rate('a', { effective_to: '2026-06-30' })], p, '2026-12-01')).toBeNull(); expect(pickRate([rate('a'), rate('b')], { ...p, rate_id: 'b' }, '2026-12-01')).toMatchObject({ id: 'b' });
  });
  it('bills a chosen rate only on the days it is in effect', () => {
    const rate = (id: string, x: Partial<RateRow> = {}): RateRow => ({ id, home_type: null, placing_agency_id: null, level_of_care: null, effective_from: '2026-01-01', effective_to: null, confirmed_on: null, unit: 'day', ...x }); const p = { home_type: 'resource_family', placing_agency_id: 'org', level_of_care: 'high' };
    const old = rate('old', { name: 'Specialized', level_of_care: 'high', effective_to: '2026-06-30' }); const on = { ...p, rate_id: 'old' };
    expect(pickRate([old], on, '2026-06-30')).toBe(old); expect(pickRate([old], on, '2026-07-01')).toBe('outside');
    // A rate for another level never stands in by itself; the one that took its place does, both ways.
    expect(pickRate([old, rate('plain')], on, '2026-07-01')).toBe('outside');
    const next = rate('new', { name: 'Specialized 2027', level_of_care: 'High', effective_from: '2026-07-01' });
    expect(pickRate([old, next], on, '2026-07-01')).toBe(next); expect(pickRate([old, next], { ...p, rate_id: 'new' }, '2026-06-01')).toBe(old);
    expect(pickRate([rate('a', { name: 'Emergency', effective_to: '2026-06-30' }), rate('b', { name: 'Standard' })], { ...p, rate_id: 'a' }, '2026-07-01')).toBe('outside');
  });
  it('opens the update 60 days before and closes it 30 days after', () => { expect(updateWindow('2026-12-31')).toEqual({ opens: '2026-11-01', closes: '2027-01-30' }); expect(ageOn('2017-12-23', '2026-12-22')).toBe(8); });
});
