// Business-day arithmetic and deadline dates. No database. Dates are fictional.
import { describe, expect, it } from 'vitest';
import { addBusinessDays, addMonths, businessDaysBetween, isBusinessDay, makeCalendar, rollToBusinessDay, weekendsOnly } from '../../src/modules/workflow/calendar.js';
import { addDuration, computeDeadline, resolveClock, startOfDayInZone } from '../../src/modules/workflow/deadlines.js';
import type { ClockDef } from '../../src/modules/workflow/types.js';

const tz = 'America/Los_Angeles';
// Thanksgiving 2026 (Thu 26 Nov), the day after, Christmas (Fri 25 Dec) and New Year's Day 2027 (Fri).
const holidays = makeCalendar({ holidays: [{ date: '2026-11-26' }, { date: '2026-11-27' }, '2026-12-25', '2027-01-01'] });

describe('business days', () => {
  it('never counts the starting day and skips weekends', () => {
    expect(addBusinessDays('2026-12-18', 1, weekendsOnly())).toBe('2026-12-21'); // Friday → Monday
    expect(addBusinessDays('2026-12-18', 2, weekendsOnly())).toBe('2026-12-22');
    expect(addBusinessDays('2026-12-19', 1, weekendsOnly())).toBe('2026-12-21'); // Saturday → Monday
    expect(addBusinessDays('2026-12-16', 0, weekendsOnly())).toBe('2026-12-16');
  });

  it('skips the agency holidays', () => {
    expect(addBusinessDays('2026-11-25', 1, holidays)).toBe('2026-11-30'); // Wed → Mon, over Thanksgiving, the day after and the weekend
    expect(addBusinessDays('2026-12-23', 2, holidays)).toBe('2026-12-28'); // Wed → Thu 24 → Mon 28 (Fri 25 is a holiday)
    expect(addBusinessDays('2026-12-23', 2, weekendsOnly())).toBe('2026-12-25'); // with no holiday list only weekends are skipped
    expect(addBusinessDays('2026-12-30', 5, holidays)).toBe('2027-01-07');
  });

  it('counts backward for "before" deadlines', () => {
    expect(addBusinessDays('2026-11-30', -1, holidays)).toBe('2026-11-25');
    expect(addBusinessDays('2026-12-21', -1, weekendsOnly())).toBe('2026-12-18');
  });

  it('knows which days are business days, and rolls to the nearest one', () => {
    expect(isBusinessDay('2026-12-25', holidays)).toBe(false);
    expect(isBusinessDay('2026-12-25', weekendsOnly())).toBe(true);
    expect(isBusinessDay('2026-12-26', weekendsOnly())).toBe(false);
    expect(rollToBusinessDay('2026-12-25', holidays, 'next')).toBe('2026-12-28');
    expect(rollToBusinessDay('2026-12-25', holidays, 'previous')).toBe('2026-12-24');
  });

  it('counts the business days between two dates', () => {
    expect(businessDaysBetween('2026-12-18', '2026-12-22', weekendsOnly())).toBe(2);
    expect(businessDaysBetween('2026-11-25', '2026-11-30', holidays)).toBe(1);
    expect(businessDaysBetween('2026-12-22', '2026-12-18', weekendsOnly())).toBe(-2);
    expect(addBusinessDays('2026-11-25', businessDaysBetween('2026-11-25', '2026-12-09', holidays), holidays)).toBe('2026-12-09');
  });

  it('honours a working week that is not Monday to Friday', () => {
    const sundayToThursday = makeCalendar({ workweek: [0, 1, 2, 3, 4] });
    expect(addBusinessDays('2026-12-17', 1, sundayToThursday)).toBe('2026-12-20'); // Thursday → Sunday
  });

  it('adds months without running past the end of a short month', () => {
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2026-11-01', 12)).toBe('2027-11-01');
    expect(addMonths('2028-02-29', 12)).toBe('2029-02-28');
  });
});

describe('deadlines from anchors', () => {
  const clock = (over: Partial<ClockDef>): ClockDef => ({ key: 'c', name: 'Test clock', amount: 30, unit: 'calendar_days', direction: 'after', anchor: { type: 'named', name: 'authorization_decision' }, label: 'PLAN', text: 'Fictional rule.', confirmed: true, ...over });
  const due = (over: Partial<ClockDef>, anchor: string | Date | null) => computeDeadline({ roll: 'none', ...clock(over) }, anchor, holidays, tz)?.date ?? null;

  it('counts calendar days from a date anchor, weekends and holidays included', () => {
    expect(due({}, '2026-11-01')).toBe('2026-12-01'); // 30 days after the authorization decision
    expect(due({ amount: 60 }, '2026-11-01')).toBe('2026-12-31');
  });

  it('counts business and working days with the holiday calendar', () => {
    expect(due({ amount: 5, unit: 'working_days' }, '2026-11-23')).toBe('2026-12-02'); // Mon → Tue, Wed, (Thu, Fri off), Mon, Tue, Wed
    expect(due({ amount: 2, unit: 'business_days' }, '2026-12-18')).toBe('2026-12-22');
  });

  it('counts backward from an end date for "before" clocks', () => {
    expect(due({ amount: 10, direction: 'before' }, '2027-10-31')).toBe('2027-10-21');
    expect(due({ amount: 30, direction: 'before' }, '2027-10-31')).toBe('2027-10-01');
  });

  it('uses the agency time zone for an anchor with a time of day', () => {
    // 05:30 UTC on 2 December is still the evening of 1 December in California.
    expect(due({ amount: 1 }, new Date('2026-12-02T05:30:00Z'))).toBe('2026-12-02');
    expect(due({ amount: 1, unit: 'business_days' }, new Date('2026-12-05T02:00:00Z'))).toBe('2026-12-07'); // Friday evening locally → Monday
  });

  it('gives an exact instant for hours', () => {
    const result = computeDeadline({ amount: 72, unit: 'hours', direction: 'after', roll: 'none' }, new Date('2026-12-14T18:00:00Z'), holidays, tz);
    expect(result?.at?.toISOString()).toBe('2026-12-17T18:00:00.000Z');
    expect(result?.date).toBe('2026-12-17');
  });

  it('handles weeks and months', () => {
    expect(due({ amount: 6, unit: 'weeks' }, '2026-11-02')).toBe('2026-12-14');
    expect(due({ amount: 12, unit: 'months' }, '2026-11-15')).toBe('2027-11-15');
  });

  it('gives no date without an anchor, without a length, or for a count of attempts', () => {
    expect(due({}, null)).toBeNull();
    expect(due({ amount: null }, '2026-11-01')).toBeNull();
    expect(due({ amount: 4, unit: 'attempts' }, '2026-11-01')).toBeNull();
  });

  it('can roll a calendar-day deadline off a closed day when the clock says so', () => {
    expect(computeDeadline({ amount: 1, unit: 'calendar_days', direction: 'after', roll: 'next_business_day' }, '2026-12-24', holidays, tz)?.date).toBe('2026-12-28');
    expect(computeDeadline({ amount: 1, unit: 'calendar_days', direction: 'after', roll: 'none' }, '2026-12-24', holidays, tz)?.date).toBe('2026-12-25');
  });

  it('picks the clock a step points at, switches on a variant, and keeps "not confirmed" clocks marked', () => {
    const clocks = [clock({ key: 'routine', amount: 5, unit: 'working_days', label: 'LAW' }), clock({ key: 'expedited', amount: 72, unit: 'hours', label: 'LAW' }), clock({ key: 'lead', amount: 10, direction: 'before', label: 'TV', confirmed: false })];
    const rule = { clock: 'routine', variants: [{ when: { match: 'all' as const, conditions: [{ field: 'referral.urgency', op: 'eq' as const, value: 'expedited' }] }, clock: 'expedited' }] };
    expect(resolveClock(rule, clocks, { record: {}, related: { referral: { urgency: 'routine' } } })?.clockKey).toBe('routine');
    expect(resolveClock(rule, clocks, { record: {}, related: { referral: { urgency: 'expedited' } } })?.unit).toBe('hours');
    expect(resolveClock({ clock: 'lead' }, clocks)?.confirmed).toBe(false);
    expect(resolveClock({ clock: 'gone' }, clocks)).toBeNull();
    expect(resolveClock({ amount: 3, unit: 'business_days' }, clocks)).toMatchObject({ confirmed: true, label: 'AGENCY', direction: 'after' });
    expect(resolveClock({ amount: 3, unit: 'business_days', label: 'TV' }, clocks)?.confirmed).toBe(false);
  });

  it('adds durations for task due dates and waits', () => {
    const friday3pm = new Date('2026-12-18T23:00:00Z'); // 3 pm Friday in California
    expect(addDuration(friday3pm, { amount: 1, unit: 'business_days' }, holidays, tz).date).toBe('2026-12-21');
    expect(addDuration(friday3pm, { amount: 2, unit: 'hours' }, holidays, tz).at.toISOString()).toBe('2026-12-19T01:00:00.000Z');
    expect(addDuration(friday3pm, { amount: 2, unit: 'calendar_days' }, holidays, tz).at.toISOString()).toBe('2026-12-20T23:00:00.000Z');
    expect(startOfDayInZone('2026-12-18', tz).toISOString()).toBe('2026-12-18T08:00:00.000Z');
    expect(startOfDayInZone('2026-07-01', tz).toISOString()).toBe('2026-07-01T07:00:00.000Z');
  });
});
