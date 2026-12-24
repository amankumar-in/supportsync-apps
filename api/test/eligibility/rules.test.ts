import { describe, expect, it } from 'vitest';
import { intervalFor, readRules, ruleDue } from '../../src/modules/eligibility/schedules.js';

const rule = (extra: Record<string, unknown>) => readRules([{ id: 'a', payerId: 'p', every: 'daily', hour: 6, on: true, ...extra }])[0]!;

describe('re-check rules per payer and program', () => {
  it('runs on its day, from its hour, and never when off', () => {
    expect(ruleDue(rule({}), '2027-03-01', 5)).toBe(false);
    expect(ruleDue(rule({}), '2027-03-01', 6)).toBe(true);
    expect(ruleDue(rule({ on: false }), '2027-03-01', 9)).toBe(false);
    expect(ruleDue(rule({ every: 'none' }), '2027-03-01', 9)).toBe(false);
    // 1 March 2027 is a Monday.
    expect([1, 2].map((day) => ruleDue(rule({ every: 'weekly', day }), '2027-03-01', 9))).toEqual([true, false]);
    expect([1, 2].map((day) => ruleDue(rule({ every: 'monthly', day }), '2027-03-01', 9))).toEqual([true, false]);
  });

  it('takes the program’s interval before the payer’s, and ignores a rule that cannot be read', () => {
    const rules = readRules([{ id: 'a', payerId: 'p', every: 'none', intervalDays: 30 }, { id: 'b', payerId: 'p', programId: 'ecm', every: 'none', intervalDays: 7 }, { id: 'c', every: 'daily' }]);
    expect(rules).toHaveLength(2);
    expect(intervalFor(rules, 'p', ['ecm'])).toBe(7);
    expect(intervalFor(rules, 'p', ['other'])).toBe(30);
    expect(intervalFor(rules, 'q', ['ecm'])).toBeNull();
  });
});
