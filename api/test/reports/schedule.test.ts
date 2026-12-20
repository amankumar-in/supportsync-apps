// When scheduled reports run, in local time, through daylight saving changes.
// US clocks: forward on March 8 2026 and March 14 2027, back on November 1 2026.
import { describe, expect, it } from 'vitest';
import { describeSchedule, nextRun, zonedTimeToUtc, type ScheduleSpec } from '../../src/modules/reports/schedule.js';

const LA = 'America/Los_Angeles';
const run = (spec: ScheduleSpec, after: string, timezone = LA) => nextRun(spec, new Date(after), timezone).toISOString();

describe('local time to an exact moment', () => {
  it('uses the right offset in winter and summer', () => {
    expect(zonedTimeToUtc(2026, 1, 15, 7, 0, LA).toISOString()).toBe('2026-01-15T15:00:00.000Z');
    expect(zonedTimeToUtc(2026, 7, 15, 7, 0, LA).toISOString()).toBe('2026-07-15T14:00:00.000Z');
  });
  it('runs a time skipped by the spring change as soon as the clocks have moved', () => {
    expect(zonedTimeToUtc(2026, 3, 8, 2, 30, LA).toISOString()).toBe('2026-03-08T10:30:00.000Z');
  });
  it('runs a time repeated by the autumn change once, the first time', () => {
    expect(zonedTimeToUtc(2026, 11, 1, 1, 30, LA).toISOString()).toBe('2026-11-01T08:30:00.000Z');
  });
  it('handles a zone with no clock changes and one with a half-hour offset', () => {
    expect(zonedTimeToUtc(2026, 3, 8, 7, 0, 'America/Phoenix').toISOString()).toBe('2026-03-08T14:00:00.000Z');
    expect(zonedTimeToUtc(2026, 3, 8, 7, 0, 'Asia/Kolkata').toISOString()).toBe('2026-03-08T01:30:00.000Z');
  });
});

describe('next run', () => {
  it('keeps a daily 7:00 AM report at 7:00 AM local across the spring change', () => {
    const daily: ScheduleSpec = { frequency: 'daily', time: '07:00' };
    expect(run(daily, '2026-03-07T15:00:00.000Z')).toBe('2026-03-08T14:00:00.000Z');
    expect(run(daily, '2026-03-06T15:00:00.000Z')).toBe('2026-03-07T15:00:00.000Z');
  });
  it('keeps a daily 7:00 AM report at 7:00 AM local across the autumn change', () => {
    const daily: ScheduleSpec = { frequency: 'daily', time: '07:00' };
    expect(run(daily, '2026-10-31T14:00:00.000Z')).toBe('2026-11-01T15:00:00.000Z');
    expect(run(daily, '2026-11-01T15:00:00.000Z')).toBe('2026-11-02T15:00:00.000Z');
  });
  it('does not run twice in the repeated hour, and does not skip the missing hour', () => {
    const early: ScheduleSpec = { frequency: 'daily', time: '01:30' };
    expect(run(early, '2026-11-01T08:30:00.000Z')).toBe('2026-11-02T09:30:00.000Z');
    const skipped: ScheduleSpec = { frequency: 'daily', time: '02:30' };
    expect(run(skipped, '2026-03-07T10:30:00.000Z')).toBe('2026-03-08T10:30:00.000Z');
    expect(run(skipped, '2026-03-08T10:30:00.000Z')).toBe('2026-03-09T09:30:00.000Z');
  });
  it('runs later the same day when the time has not passed yet, otherwise the next day', () => {
    const daily: ScheduleSpec = { frequency: 'daily', time: '17:00' };
    expect(run(daily, '2026-12-20T18:00:00.000Z')).toBe('2026-12-21T01:00:00.000Z');
    expect(run(daily, '2026-12-21T01:00:00.000Z')).toBe('2026-12-22T01:00:00.000Z');
  });
  it('skips weekends for weekday schedules', () => {
    expect(run({ frequency: 'daily', time: '08:00', weekdaysOnly: true }, '2026-12-18T17:00:00.000Z')).toBe('2026-12-21T16:00:00.000Z');
  });
  it('runs weekly on the chosen days', () => {
    const weekly: ScheduleSpec = { frequency: 'weekly', time: '07:00', weekdays: [1, 4] };
    expect(run(weekly, '2026-12-20T18:00:00.000Z')).toBe('2026-12-21T15:00:00.000Z');
    expect(run(weekly, '2026-12-21T15:00:00.000Z')).toBe('2026-12-24T15:00:00.000Z');
  });
  it('runs monthly, using the last day in a short month', () => {
    expect(run({ frequency: 'monthly', time: '06:00', dayOfMonth: 1 }, '2026-12-20T18:00:00.000Z')).toBe('2027-01-01T14:00:00.000Z');
    expect(run({ frequency: 'monthly', time: '06:00', dayOfMonth: 31 }, '2027-02-01T18:00:00.000Z')).toBe('2027-02-28T14:00:00.000Z');
    expect(run({ frequency: 'monthly', time: '06:00', dayOfMonth: 'last' }, '2028-02-01T18:00:00.000Z')).toBe('2028-02-29T14:00:00.000Z');
  });
  it('runs quarterly from the fiscal year start', () => {
    const calendar: ScheduleSpec = { frequency: 'quarterly', time: '06:00', dayOfMonth: 5, monthOfQuarter: 1 };
    expect(run(calendar, '2026-12-20T18:00:00.000Z')).toBe('2027-01-05T14:00:00.000Z');
    expect(run(calendar, '2027-01-05T14:00:00.000Z')).toBe('2027-04-05T13:00:00.000Z');
    const fiscalFebruary: ScheduleSpec = { ...calendar, fiscalStart: 2 };
    expect(run(fiscalFebruary, '2026-12-20T18:00:00.000Z')).toBe('2027-02-05T14:00:00.000Z');
    expect(run({ ...calendar, monthOfQuarter: 3, dayOfMonth: 'last' }, '2026-12-20T18:00:00.000Z')).toBe('2026-12-31T14:00:00.000Z');
  });
  it('runs annually, including on February 29 in years without one', () => {
    expect(run({ frequency: 'annually', time: '09:00', month: 7, dayOfMonth: 1 }, '2026-12-20T18:00:00.000Z')).toBe('2027-07-01T16:00:00.000Z');
    expect(run({ frequency: 'annually', time: '09:00', month: 2, dayOfMonth: 29 }, '2026-12-20T18:00:00.000Z')).toBe('2027-02-28T17:00:00.000Z');
  });
  it('follows the schedule’s own time zone, not the server’s', () => {
    expect(run({ frequency: 'daily', time: '07:00' }, '2026-12-20T00:00:00.000Z', 'America/New_York')).toBe('2026-12-20T12:00:00.000Z');
  });
  it('describes a schedule in words', () => {
    expect(describeSchedule({ frequency: 'weekly', time: '07:00', weekdays: [1] })).toBe('Every Monday at 7:00 AM');
    expect(describeSchedule({ frequency: 'monthly', time: '13:30', dayOfMonth: 'last' })).toBe('Every month on the last day at 1:30 PM');
    expect(describeSchedule({ frequency: 'annually', time: '09:00', month: 7, dayOfMonth: 1 })).toBe('Every year on the 1st of July at 9:00 AM');
  });
});
