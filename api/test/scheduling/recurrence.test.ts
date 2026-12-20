// Repeating events: expansion in local time across daylight saving changes, edge rules, ends,
// removed dates and splitting a series. All dates are in 2027 (US daylight saving starts
// Sunday March 14 and ends Sunday November 7).
import { describe, expect, it } from 'vitest';
import { capRule, describeRRule, expand, formatRRule, lastStart, parseRRule, RecurrenceError, splitRule } from '../../src/modules/scheduling/rrule.js';
import { fromLocal, localKey, toLocal, type Local } from '../../src/modules/scheduling/tz.js';

const LA = 'America/Los_Angeles';
const at = (y: number, m: number, d: number, h = 0, mi = 0): Local => ({ y, m, d, h, mi, s: 0 });
const utc = (iso: string) => new Date(iso);
const days = (list: Array<{ local: Local }>) => list.map((o) => `${o.local.m}/${o.local.d}`);

describe('time zones', () => {
  it('turns local time into the right instant on both sides of a daylight saving change', () => {
    expect(fromLocal(at(2027, 3, 13, 9), LA).toISOString()).toBe('2027-03-13T17:00:00.000Z');
    expect(fromLocal(at(2027, 3, 15, 9), LA).toISOString()).toBe('2027-03-15T16:00:00.000Z');
    expect(toLocal(utc('2027-11-08T17:00:00Z'), LA)).toMatchObject({ m: 11, d: 8, h: 9, mi: 0 });
  });
  it('moves a time that does not exist forward, and takes the first of a time that happens twice', () => {
    expect(fromLocal(at(2027, 3, 14, 2, 30), LA).toISOString()).toBe('2027-03-14T10:30:00.000Z'); // 3:30 PDT
    expect(fromLocal(at(2027, 11, 7, 1, 30), LA).toISOString()).toBe('2027-11-07T08:30:00.000Z'); // the first 1:30 (PDT)
  });
});

describe('weekly on Monday and Wednesday across a daylight saving change', () => {
  const rule = 'FREQ=WEEKLY;BYDAY=MO,WE';
  it('stays at 9:00 local when clocks go forward in March', () => {
    const list = expand({ rrule: rule, dtstart: at(2027, 3, 1, 9), tz: LA, to: utc('2027-03-25T00:00:00Z') });
    expect(days(list)).toEqual(['3/1', '3/3', '3/8', '3/10', '3/15', '3/17', '3/22', '3/24']);
    expect(list.every((o) => toLocal(o.start, LA).h === 9 && toLocal(o.start, LA).mi === 0)).toBe(true);
    expect(list[3]!.start.toISOString()).toBe('2027-03-10T17:00:00.000Z'); // PST, UTC-8
    expect(list[4]!.start.toISOString()).toBe('2027-03-15T16:00:00.000Z'); // PDT, UTC-7
  });
  it('stays at 9:00 local when clocks go back in November', () => {
    const list = expand({ rrule: rule, dtstart: at(2027, 3, 1, 9), tz: LA, from: utc('2027-11-01T00:00:00Z'), to: utc('2027-11-11T00:00:00Z') });
    expect(days(list)).toEqual(['11/1', '11/3', '11/8', '11/10']);
    expect(list[1]!.start.toISOString()).toBe('2027-11-03T16:00:00.000Z');
    expect(list[2]!.start.toISOString()).toBe('2027-11-08T17:00:00.000Z');
  });
  it('gives the same occurrences whether it starts from the beginning or jumps to a later window', () => {
    const all = expand({ rrule: rule, dtstart: at(2027, 3, 1, 9), tz: LA, to: utc('2028-03-01T00:00:00Z') });
    const windowed = expand({ rrule: rule, dtstart: at(2027, 3, 1, 9), tz: LA, from: utc('2027-09-01T00:00:00Z'), to: utc('2027-10-01T00:00:00Z') });
    expect(windowed.map((o) => o.key)).toEqual(all.filter((o) => o.start >= utc('2027-09-01T00:00:00Z') && o.start < utc('2027-10-01T00:00:00Z')).map((o) => o.key));
  });
  it('honours "every 2 weeks" and the week start', () => {
    const list = expand({ rrule: 'FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE', dtstart: at(2027, 3, 1, 9), tz: LA, limit: 6 });
    expect(days(list)).toEqual(['3/1', '3/3', '3/15', '3/17', '3/29', '3/31']);
  });
});

describe('monthly edge cases', () => {
  it('"the fifth Friday" only happens in months that have five', () => {
    const list = expand({ rrule: 'FREQ=MONTHLY;BYDAY=5FR;COUNT=5', dtstart: at(2027, 1, 29, 10), tz: LA });
    expect(days(list)).toEqual(['1/29', '4/30', '7/30', '10/29', '12/31']);
  });
  it('"the 31st" skips shorter months', () => {
    const list = expand({ rrule: 'FREQ=MONTHLY;COUNT=4', dtstart: at(2027, 1, 31, 8), tz: LA });
    expect(days(list)).toEqual(['1/31', '3/31', '5/31', '7/31']);
  });
  it('supports the last Friday, the last weekday and the last day of the month', () => {
    expect(days(expand({ rrule: 'FREQ=MONTHLY;BYDAY=-1FR;COUNT=3', dtstart: at(2027, 1, 29, 10), tz: LA }))).toEqual(['1/29', '2/26', '3/26']);
    expect(days(expand({ rrule: 'FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1;COUNT=3', dtstart: at(2027, 1, 29, 10), tz: LA }))).toEqual(['1/29', '2/26', '3/31']);
    expect(days(expand({ rrule: 'FREQ=MONTHLY;BYMONTHDAY=-1;COUNT=3', dtstart: at(2027, 1, 31, 10), tz: LA }))).toEqual(['1/31', '2/28', '3/31']);
  });
  it('a yearly event on February 29 happens only in leap years', () => {
    const list = expand({ rrule: 'FREQ=YEARLY;COUNT=2', dtstart: at(2028, 2, 29, 12), tz: LA });
    expect(list.map((o) => `${o.local.y}-${o.local.m}-${o.local.d}`)).toEqual(['2028-2-29', '2032-2-29']);
  });
});

describe('ends and removed dates', () => {
  it('stops after COUNT occurrences', () => {
    expect(expand({ rrule: 'FREQ=DAILY;COUNT=3', dtstart: at(2027, 3, 13, 9), tz: LA })).toHaveLength(3);
  });
  it('UNTIL includes an occurrence that starts exactly then, as a date or as an instant', () => {
    expect(days(expand({ rrule: 'FREQ=DAILY;UNTIL=20270315', dtstart: at(2027, 3, 13, 9), tz: LA }))).toEqual(['3/13', '3/14', '3/15']);
    expect(days(expand({ rrule: 'FREQ=DAILY;UNTIL=20270315T160000Z', dtstart: at(2027, 3, 13, 9), tz: LA }))).toEqual(['3/13', '3/14', '3/15']);
    expect(days(expand({ rrule: 'FREQ=DAILY;UNTIL=20270315T155959Z', dtstart: at(2027, 3, 13, 9), tz: LA }))).toEqual(['3/13', '3/14']);
  });
  it('removed dates disappear without shifting the count', () => {
    const list = expand({ rrule: 'FREQ=WEEKLY;BYDAY=MO,WE;COUNT=6', dtstart: at(2027, 3, 1, 9), tz: LA, exdates: ['20270308T090000'] });
    expect(days(list)).toEqual(['3/1', '3/3', '3/10', '3/15', '3/17']);
    expect(list.map((o) => o.index)).toEqual([0, 1, 3, 4, 5]);
  });
  it('knows when a series ends, and that an open series never does', () => {
    expect(lastStart('FREQ=WEEKLY;BYDAY=MO,WE;COUNT=6', at(2027, 3, 1, 9), LA)!.toISOString()).toBe('2027-03-17T16:00:00.000Z');
    expect(lastStart('FREQ=WEEKLY;BYDAY=MO', at(2027, 3, 1, 9), LA)).toBeNull();
  });
  it('caps a series at the last day of an authorization', () => {
    const capped = capRule('FREQ=WEEKLY;BYDAY=MO;COUNT=20', '2027-03-20');
    expect(days(expand({ rrule: capped, dtstart: at(2027, 3, 1, 9), tz: LA }))).toEqual(['3/1', '3/8', '3/15']);
  });
  it('rejects rules it cannot honour, in plain words', () => {
    expect(() => parseRRule('FREQ=HOURLY')).toThrow(RecurrenceError);
    expect(() => parseRRule('FREQ=DAILY;COUNT=2;UNTIL=20270101')).toThrow(/not both/);
    expect(formatRRule(parseRRule('rrule:freq=weekly;byday=mo,we;interval=2'))).toBe('FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE');
  });
});

describe('"this and following events" splits a series in two', () => {
  const dtstart = at(2027, 3, 1, 9);
  const rule = 'FREQ=WEEKLY;BYDAY=MO,WE;COUNT=10';
  it('the two halves together are exactly the original', () => {
    const original = expand({ rrule: rule, dtstart, tz: LA });
    const split = splitRule(rule, dtstart, LA, '20270315T090000');
    expect(split.headCount).toBe(4);
    const head = expand({ rrule: split.head, dtstart, tz: LA });
    const tail = expand({ rrule: split.tail, dtstart: at(2027, 3, 15, 9), tz: LA });
    expect(days(head)).toEqual(['3/1', '3/3', '3/8', '3/10']);
    expect(tail).toHaveLength(6);
    expect([...head, ...tail].map((o) => o.start.toISOString())).toEqual(original.map((o) => o.start.toISOString()));
  });
  it('a split at the first occurrence leaves nothing behind', () => {
    expect(splitRule(rule, dtstart, LA, localKey(dtstart)).headCount).toBe(0);
  });
  it('an open-ended series stays open-ended after the split', () => {
    const split = splitRule('FREQ=DAILY', dtstart, LA, '20270320T090000');
    expect(split.tail).toBe('FREQ=DAILY');
    expect(expand({ rrule: split.head, dtstart, tz: LA })).toHaveLength(19);
  });
});

describe('plain-language descriptions', () => {
  it('reads the way a person would say it', () => {
    expect(describeRRule('FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE;COUNT=10', at(2027, 3, 1, 9))).toBe('Every 2 weeks on Monday and Wednesday, 10 times');
    expect(describeRRule('FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR', at(2027, 3, 1, 9))).toBe('Every weekday (Monday to Friday)');
    expect(describeRRule('FREQ=MONTHLY;BYDAY=5FR', at(2027, 1, 29, 9))).toBe('Every month on the fifth Friday');
    expect(describeRRule('FREQ=YEARLY;UNTIL=20300301', at(2027, 3, 1, 9))).toBe('Every year on March 1, until March 1, 2030');
  });
});
