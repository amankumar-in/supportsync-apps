// The arithmetic of a time card, with made-up shifts. Overtime and meal cases follow the published examples of thresholds.
import { describe, expect, it } from 'vitest';
import { DEFAULTS, daysOf, mealDueAt, mealFindings, minutesByDay, outsideHours, overtimeWeek, periodOf, rateOn, settingsProblem, type Segment } from '../../src/modules/time/rules.js';

const week = daysOf('2026-12-06', '2026-12-12'); const at = (iso: string) => Date.parse(iso); let n = 0;
const seg = (kind: 'work' | 'meal', day: string, start: string, end: string | null): Segment => ({ id: String(n += 1), kind, day, start: at(`${day}T${start}:00Z`), end: end ? at(`${day}T${end}:00Z`) : null });
const hours = (list: number[]) => new Map(list.map((h, i) => [week[i]!, h * 60] as const).filter(([, m]) => m > 0));
const sums = (m: ReturnType<typeof overtimeWeek>) => [...m.values()].reduce((a, h) => [a[0]! + h.regular / 60, a[1]! + h.overtime / 60, a[2]! + h.double / 60], [0, 0, 0]);

describe('pay periods', () => {
  it('finds the period a day falls in', () => {
    const s = { ...DEFAULTS, period_start: '2026-12-06' };
    expect(periodOf(s, '2026-12-19')).toEqual({ start: '2026-12-06', end: '2026-12-19' }); expect(periodOf(s, '2026-12-20')).toEqual({ start: '2026-12-20', end: '2027-01-02' }); expect(periodOf(s, '2026-12-05')).toEqual({ start: '2026-11-22', end: '2026-12-05' });
    expect(periodOf({ ...s, period: 'semimonthly' }, '2028-02-29')).toEqual({ start: '2028-02-16', end: '2028-02-29' }); expect(periodOf({ ...s, period: 'monthly' }, '2026-12-31')).toEqual({ start: '2026-12-01', end: '2026-12-31' });
    expect(settingsProblem({ ...DEFAULTS, on: true })).toMatch(/start date/); expect(settingsProblem({ ...s, on: true, period_start: '2026-12-07' })).toMatch(/workweek/); expect(settingsProblem({ ...s, on: true })).toBeNull();
  });
});
describe('overtime', () => {
  it('counts daily, weekly and seventh-day hours once', () => {
    expect(sums(overtimeWeek(week, hours([0, 8, 8, 8, 8, 8, 0]), 'california'))).toEqual([40, 0, 0]); expect(sums(overtimeWeek(week, hours([0, 10, 8, 8, 8, 8, 0]), 'california'))).toEqual([40, 2, 0]);
    expect(sums(overtimeWeek(week, hours([0, 13, 0, 0, 0, 0, 0]), 'california'))).toEqual([8, 4, 1]); expect(sums(overtimeWeek(week, hours([0, 8, 8, 8, 8, 8, 6]), 'california'))).toEqual([40, 6, 0]);
    expect(sums(overtimeWeek(week, hours([4, 4, 4, 4, 4, 4, 9]), 'california'))).toEqual([24, 8, 1]); // seventh day in a row
    expect(sums(overtimeWeek(week, hours([0, 13, 13, 13, 5, 0, 0]), 'federal'))).toEqual([40, 4, 0]); expect(sums(overtimeWeek(week, hours([0, 13, 13, 13, 5, 0, 0]), 'none'))).toEqual([44, 0, 0]);
  });
  it('splits a shift at midnight and follows the clock change', () => {
    const night: Segment = { id: 'n', kind: 'work', day: '2026-12-07', start: at('2026-12-08T06:00:00Z'), end: at('2026-12-08T14:00:00Z') }; // 10 PM to 6 AM in Los Angeles
    expect([...minutesByDay([night], 'America/Los_Angeles')]).toEqual([['2026-12-07', 120], ['2026-12-08', 360]]);
    const spring: Segment = { id: 's', kind: 'work', day: '2027-03-14', start: at('2027-03-14T08:00:00Z'), end: at('2027-03-14T15:00:00Z') }; // midnight to 8 AM on the day an hour is skipped
    expect([...minutesByDay([spring], 'America/Los_Angeles')]).toEqual([['2027-03-14', 420]]);
  });
});
describe('meal periods', () => {
  const d = '2026-12-07'; const none = { first: false, second: false };
  it('finds a missing, late or short meal', () => {
    expect(mealFindings([seg('work', d, '08:00', '13:00')], none)).toEqual([]); expect(mealFindings([seg('work', d, '08:00', '13:30')], none)).toEqual([{ meal: 1, problem: 'missing' }]);
    expect(mealFindings([seg('work', d, '08:00', '12:00'), seg('meal', d, '12:00', '12:30'), seg('work', d, '12:30', '16:30')], none)).toEqual([]);
    expect(mealFindings([seg('work', d, '08:00', '13:10'), seg('meal', d, '13:10', '13:40'), seg('work', d, '13:40', '16:30')], none)).toEqual([{ meal: 1, problem: 'late' }]);
    expect(mealFindings([seg('work', d, '08:00', '12:00'), seg('meal', d, '12:00', '12:20'), seg('work', d, '12:20', '16:30')], none)).toEqual([{ meal: 1, problem: 'short' }]);
  });
  it('does not round: a second short is short', () => {
    const cut = seg('meal', d, '12:00', '12:30'); cut.end! -= 1000; const back = seg('work', d, '12:30', '16:30'); back.start -= 1000;
    expect(mealFindings([seg('work', d, '08:00', '12:00'), cut, back], none)).toEqual([{ meal: 1, problem: 'short' }]);
  });
  it('applies the waivers only inside their limits', () => {
    const six = [seg('work', d, '08:00', '14:00')]; expect(mealFindings(six, { first: true, second: false })).toEqual([]); expect(mealFindings([seg('work', d, '08:00', '14:01')], { first: true, second: false })).toHaveLength(1);
    const long = (end: string) => [seg('work', d, '06:00', '10:00'), seg('work', d, '10:30', end)]; expect(mealFindings(long('17:00'), none)).toEqual([{ meal: 2, problem: 'missing' }]); expect(mealFindings(long('18:30'), { first: false, second: true })).toEqual([]); expect(mealFindings(long('18:31'), { first: false, second: true })).toHaveLength(1);
  });
  it('says when the next one has to start', () => {
    expect(mealDueAt([seg('work', d, '08:00', null)], at(`${d}T10:00:00Z`))).toEqual({ meal: 1, by: at(`${d}T13:00:00Z`) });
    expect(mealDueAt([seg('work', d, '08:00', '12:00'), seg('work', d, '12:30', null)], at(`${d}T13:00:00Z`))).toEqual({ meal: 2, by: at(`${d}T18:30:00Z`) }); expect(mealDueAt([seg('work', d, '08:00', '12:00')], at(`${d}T13:00:00Z`))).toBeNull();
  });
});
it('uses the mileage rate in force on the day', () => { const r = [{ from: '2026-01-01', rate: 0.5 }, { from: '2026-07-01', rate: 0.6 }]; expect(rateOn(r, '2026-06-30')).toBe(0.5); expect(rateOn(r, '2026-07-01')).toBe(0.6); expect(rateOn(r, '2025-12-31')).toBeNull(); });

describe('a visit without hours', () => {
  const at = (day: number, h: number, m = 0) => Date.UTC(2026, 11, day, h, m);
  it('is one that lies outside everything worked, also by a shift that began the day before', () => {
    const night = [{ start: at(21, 22), end: at(22, 9) }];
    expect(outsideHours({ start: at(22, 7), end: at(22, 8) }, night)).toBe(false);
    expect(outsideHours({ start: at(22, 8, 50), end: at(22, 9, 10) }, night)).toBe(false);
    expect(outsideHours({ start: at(22, 14), end: at(22, 15) }, night)).toBe(true);
    expect(outsideHours({ start: at(22, 9), end: at(22, 11) }, [{ start: at(22, 9), end: at(22, 10) }, { start: at(22, 10), end: at(22, 11) }])).toBe(false);
  });
});
