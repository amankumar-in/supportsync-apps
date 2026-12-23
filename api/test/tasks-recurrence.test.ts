import { makeCalendar, rollToBusinessDay } from '../src/modules/workflow/calendar.js';
import { describe, expect, it } from 'vitest';
import { describeRule, formatRule, nextDue, parseRule } from '../src/modules/tasks/recurrence.js';

describe('repeating tasks', () => {
  it('reads and writes rules', () => {
    const r = parseRule('FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE')!;
    expect(r).toMatchObject({ freq: 'WEEKLY', interval: 2, byDay: [1, 3], from: 'DUE' });
    expect(formatRule(r)).toBe('FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE');
    expect(describeRule(r)).toBe('Every 2 weeks on Monday and Wednesday');
    expect(describeRule(parseRule('FREQ=MONTHLY;INTERVAL=1;BYMONTHDAY=22'))).toBe('Every month on the 22nd');
    expect(describeRule(parseRule('FREQ=DAILY;INTERVAL=3;FROM=DONE'))).toBe('3 days after it is completed');
    expect(parseRule('nonsense')).toBeNull();
  });
  it('finds the next due date', () => {
    // 2027-03-01 is a Monday.
    expect(nextDue(parseRule('FREQ=WEEKLY;BYDAY=MO,WE')!, '2027-03-01', '2027-03-01')).toBe('2027-03-03');
    expect(nextDue(parseRule('FREQ=WEEKLY;BYDAY=MO,WE')!, '2027-03-03', '2027-03-03')).toBe('2027-03-08');
    expect(nextDue(parseRule('FREQ=WEEKLY;INTERVAL=2;BYDAY=MO')!, '2027-03-01', '2027-03-01')).toBe('2027-03-15');
    expect(nextDue(parseRule('FREQ=WEEKDAYS')!, '2027-03-05', '2027-03-05')).toBe('2027-03-08');
    expect(nextDue(parseRule('FREQ=MONTHLY;BYMONTHDAY=31')!, '2027-01-31', '2027-01-31')).toBe('2027-02-28');
    expect(nextDue(parseRule('FREQ=DAILY;INTERVAL=3;FROM=DONE')!, '2027-03-01', '2027-03-04')).toBe('2027-03-07');
    // Completed three days late: a daily task comes back tomorrow, not overdue.
    expect(nextDue(parseRule('FREQ=DAILY')!, '2027-03-01', '2027-03-04')).toBe('2027-03-05');
    expect(nextDue(parseRule('FREQ=DAILY;UNTIL=2027-03-02')!, '2027-03-02', '2027-03-02')).toBeNull();
  });

  it('keeps the choice to move a day the agency is closed to the next business day', () => {
    const r = parseRule('FREQ=WEEKLY;INTERVAL=1;BYDAY=SA;SKIP=1')!;
    expect(r.workdays).toBe(true);
    expect(formatRule(r)).toContain('SKIP=1');
    // The rule keeps Saturday; the calendar decides where that occurrence lands.
    const due = nextDue(r, '2027-01-02', '2027-01-02')!;
    expect(due).toBe('2027-01-09');
    expect(rollToBusinessDay(due, makeCalendar({ workweek: [1, 2, 3, 4, 5], holidays: [{ date: '2027-01-11' }] }))).toBe('2027-01-12');
  });
});
