import { describe, expect, it } from 'vitest';
import { DEFAULTS, amountText, chartWarnings, directions, dosesADay, doseState, dueTimes, monitoringDue, nextOrderDate, nextPrn, numericResult, planProblem, prnProblem, settingsProblem, type Plan } from '../../src/modules/meds/rules.js';

const tz = 'America/Los_Angeles';
const plan = (p: Partial<Plan> = {}): Plan => ({ schedule: 'scheduled', times: ['08:00', '20:00'], repeat: 'daily', weekdays: null, every_days: null, month_day: null, start_at: '2026-10-05T19:00:00Z', end_at: null, holds: [], ...p });
const times = (p: Partial<Plan>, from: string, to = from) => dueTimes(plan(p), from, to, tz).map((d) => d.at.toISOString());

describe('doses that are due', () => {
  it('starts and stops at the hour, not the day', () => {
    // The order starts at noon, so the morning dose of the first day is not due.
    expect(times({}, '2026-10-05')).toEqual(['2026-10-06T03:00:00.000Z']);
    expect(times({}, '2026-10-06')).toEqual(['2026-10-06T15:00:00.000Z', '2026-10-07T03:00:00.000Z']);
    expect(times({ stopped_at: '2026-10-06T20:00:00Z' }, '2026-10-06')).toEqual(['2026-10-06T15:00:00.000Z']);
    expect(times({ end_at: '2026-10-06T15:00:00Z' }, '2026-10-05', '2026-10-09')).toHaveLength(2);
  });
  it('keeps the clock time when daylight saving ends', () => {
    expect(times({ times: ['08:00'] }, '2026-10-31', '2026-11-01')).toEqual(['2026-10-31T15:00:00.000Z', '2026-11-01T16:00:00.000Z']);
  });
  it('follows chosen weekdays, every number of days and the day of the month', () => {
    expect(times({ times: ['08:00'], repeat: 'weekdays', weekdays: [1, 4] }, '2026-10-06', '2026-10-12')).toHaveLength(2);
    expect(times({ times: ['20:00'], repeat: 'interval', every_days: 14 }, '2026-10-05', '2026-11-05').map((t) => t.slice(0, 10))).toEqual(['2026-10-06', '2026-10-20', '2026-11-03']);
    expect(times({ times: ['08:00'], repeat: 'monthly', month_day: 31 }, '2026-11-01', '2027-02-28').map((t) => t.slice(0, 10))).toEqual(['2026-11-30', '2026-12-31', '2027-01-31', '2027-02-28']);
  });
  it('lists a held dose and marks it', () => {
    expect(dueTimes(plan({ holds: [{ from: '2026-10-06T14:00:00Z', until: '2026-10-06T16:00:00Z' }] }), '2026-10-06', '2026-10-06', tz).map((d) => d.held)).toEqual([true, false]);
  });
  it('has no due times for an as-needed order and one for a one-time order', () => {
    expect(times({ schedule: 'prn' }, '2026-10-06')).toEqual([]); expect(times({ schedule: 'once', times: null }, '2026-10-05')).toEqual(['2026-10-05T19:00:00.000Z']); expect(times({ schedule: 'once', times: null }, '2026-10-06')).toEqual([]);
  });
  it('is on time inside the agency’s window only', () => {
    const due = new Date('2026-10-06T15:00:00Z'); const s = { before_minutes: 60, after_minutes: 30 }; const at = (t: string) => doseState(due, new Date(t), s);
    expect(at('2026-10-06T13:59:00Z')).toBe('later'); expect(at('2026-10-06T14:00:00Z')).toBe('due'); expect(at('2026-10-06T15:30:00Z')).toBe('due'); expect(at('2026-10-06T15:31:00Z')).toBe('overdue');
  });
  it('refuses a schedule that cannot work', () => {
    expect(planProblem(plan({ times: [] }))).toMatch(/time/); expect(planProblem(plan({ times: ['08:00', '08:00'] }))).toMatch(/must be unique/); expect(planProblem(plan({ repeat: 'weekdays', weekdays: [] }))).toMatch(/day of the week/); expect(planProblem(plan({ end_at: '2026-10-01T00:00:00Z' }))).toMatch(/after Start/); expect(planProblem(plan())).toBeNull();
  });
});

describe('as-needed doses', () => {
  const rule = { min_hours: 6, max_doses: 3 }; const t = (h: number) => new Date(Date.UTC(2026, 9, 6, h));
  it('waits the hours between doses', () => {
    expect(prnProblem(rule, [t(8)], t(13))).toEqual({ reason: 'too_soon', next: t(14) }); expect(prnProblem(rule, [t(8)], t(14))).toBeNull();
  });
  it('never allows more than the most in any 24 hours', () => {
    expect(prnProblem(rule, [t(0), t(6), t(12)], t(20))).toEqual({ reason: 'too_many', next: t(24) }); expect(prnProblem(rule, [t(0), t(6), t(12)], t(24))).toBeNull();
    // A dose written in later, between two others, counts against the doses after it as well.
    expect(prnProblem(rule, [t(7), t(20), t(27)], t(13))?.reason).toBe('too_many');
  });
  it('says when the next one can be given', () => { expect(nextPrn(rule, [t(0), t(6), t(12)], t(13))).toEqual(t(24)); expect(nextPrn(rule, [], t(13))).toBeNull(); });
});

describe('what the order says', () => {
  it('writes directions a person can follow', () => {
    const o = { ...plan({ times: ['20:00', '08:00'] }), dose_amount: 2 };
    expect(directions(o, 'tablet', 'By mouth')).toBe('2 tablets, by mouth, every day at 8:00 AM and 8:00 PM');
    expect(directions({ ...o, repeat: 'weekdays', weekdays: [4, 1], times: ['08:00'], dose_amount: 1 }, 'patch', 'On the skin')).toBe('1 patch, on the skin, every Monday and Thursday at 8:00 AM');
    expect(directions({ ...o, schedule: 'prn', prn_symptoms: 'headache', prn_min_hours: 6, prn_max_doses: 3 }, 'tablet', 'By mouth')).toBe('2 tablets, by mouth, as needed for headache. At least 6 hours between doses, no more than 3 in 24 hours');
    expect(amountText(2, 'patch')).toBe('2 patches'); expect(amountText(2, 'suppository')).toBe('2 suppositories'); expect(amountText(0.5, 'mL')).toBe('0.5 mL');
  });
  it('counts doses a day', () => { expect(dosesADay(plan())).toBe(2); expect(dosesADay(plan({ repeat: 'interval', every_days: 2, times: ['08:00'] }))).toBe(0.5); expect(dosesADay(plan({ schedule: 'prn' }))).toBe(0); });
  it('finds an allergy and a duplicate by name', () => {
    const w = chartWarnings('Amoxicillin 500 mg capsule', [{ allergen: 'Amoxicillin', reaction: 'Hives' }, { allergen: 'Latex', reaction: null }], [{ name: 'amoxicillin', number: 'MO-1' }, { name: 'Lisinopril', number: 'MO-2' }]);
    expect(w.map((x) => x.kind)).toEqual(['allergy', 'duplicate']); expect(w[0]!.text).toContain('Hives'); expect(chartWarnings('Lisinopril', [{ allergen: 'Penicillin', reaction: null }], [])).toEqual([]);
  });
});

describe('settings and dates', () => {
  it('cannot be turned on without the agency’s own times', () => {
    expect(settingsProblem(DEFAULTS)).toBeNull(); const on = { ...DEFAULTS, on: true, programs: ['p'] };
    expect(settingsProblem(on)).toMatch(/on-time window/); expect(settingsProblem({ ...on, before_minutes: 60, after_minutes: 60 })).toMatch(/effect/); expect(settingsProblem({ ...on, before_minutes: 60, after_minutes: 60, follow_up_minutes: 60 })).toBeNull();
  });
  it('counts monitoring from the start, then from the last time it was done', () => {
    const rule = { first_days: 30, repeat_days: 90 }; expect(monitoringDue(rule, '2026-10-01', null)).toBe('2026-10-31'); expect(monitoringDue(rule, '2026-10-01', '2026-10-20')).toBe('2027-01-18'); expect(monitoringDue({ ...rule, repeat_days: null }, '2026-10-01', '2026-10-20')).toBeNull();
    expect(monitoringDue(rule, '2026-10-01', '2026-09-01')).toBe('2026-10-31');
  });
  it('adds weeks and months for standing orders', () => { expect(nextOrderDate('2026-10-31', 1, 'month')).toBe('2026-11-30'); expect(nextOrderDate('2026-10-31', 2, 'week')).toBe('2026-11-14'); });
  it('draws only plain numbers', () => { expect(numericResult('5.4')).toBe(5.4); expect(numericResult('<0.5')).toBeNull(); expect(numericResult('Positive')).toBeNull(); });
});
