import { describe, expect, it } from 'vitest';
import { addWorkingHours, breachClocks, breachLines, delayProblem, memberNoticeDue, DEFAULTS, grievanceClock, nextDuty, protectedInfoIn, recordsClock, settingsProblem } from '../../src/modules/compliance/rules.js';

const calendar = { workweek: [1, 2, 3, 4, 5], holidays: new Set(['2026-12-25', '2027-01-01']) };

describe('compliance clocks', () => {
  it('counts inspection in working days and copies in calendar days', () => {
    expect(recordsClock('inspect', '2026-12-22', DEFAULTS, calendar)).toMatchObject({ due: '2026-12-30', outer: '2027-01-21' });
    expect(recordsClock('copies', '2026-12-22', DEFAULTS, calendar)).toMatchObject({ due: '2027-01-06' });
    expect(recordsClock('amendment', '2026-12-22', DEFAULTS, calendar)).toMatchObject({ due: '2027-02-20', outer: '2027-02-20' });
  });
  it('lets an agency shorten a legal limit but not lengthen it', () => {
    expect(settingsProblem({ ...DEFAULTS, copies_days: 10 })).toBeNull();
    expect(settingsProblem({ ...DEFAULTS, copies_days: 16 })).toMatch(/Copies within 15 days .*123110.* is a legal limit/);
    expect(settingsProblem({ ...DEFAULTS, breach_days: 61 })).toMatch(/60/);
    expect(settingsProblem({ ...DEFAULTS, fee_per_page: 0.25 })).toMatch(/cap/);
  });
  it('gives a grievance no due date until the agency enters its periods', () => {
    expect(grievanceClock('2026-12-22', 'standard', DEFAULTS)).toEqual({ ack: null, resolution: null });
    expect(grievanceClock('2026-12-22', 'standard', { ...DEFAULTS, ack_days: 5, resolution_days: 30 })).toEqual({ ack: '2026-12-27', resolution: '2027-01-21' });
    expect(grievanceClock('2026-12-22', 'expedited', { ...DEFAULTS, expedited_hours: 72 }).resolution).toBe('2026-12-25');
  });
  const facts = { discovered: '2026-12-01', delay: null, california: 'no', vendor: false, vendor_discovered: null, owner: false }; const due = (x: Partial<Parameters<typeof breachClocks>[0]>, s = DEFAULTS, today = '2026-12-02') => memberNoticeDue(breachClocks({ ...facts, ...x }, s, calendar, today));
  it('takes the earliest of the laws that apply to the member notice', () => {
    expect(due({})).toBe('2027-01-30'); expect(due({ california: 'yes' })).toBe('2026-12-31'); expect(due({ discovered: null })).toBeNull();
    // Not answered yet: the shorter limit counts and is marked.
    expect(breachClocks({ ...facts, california: 'undecided' }, DEFAULTS, calendar, '2026-12-02').find((c) => c.key === 'california')).toMatchObject({ due: '2026-12-31', confirmed: false });
    expect(due({}, { ...DEFAULTS, licensed_facility: true })).toBe('2026-12-22');
  });
  it('moves a breach notice only for a delay that outlasts the deadline, and a spoken request for 30 days at most', () => {
    const delay = (until: string, written = true) => ({ until, written, stated_on: '2026-12-02' });
    expect(due({ delay: delay('2027-01-10') })).toBe('2027-01-30'); expect(due({ delay: delay('2027-02-15') })).toBe('2027-02-15');
    expect(delayProblem({ ...delay('2027-01-01', false) })).toBeNull(); expect(delayProblem({ ...delay('2027-01-02', false) })).toMatch(/30 days/); expect(delayProblem({ ...delay('2027-06-01') })).toBeNull(); expect(delayProblem({ ...delay('2026-12-02') })).toMatch(/after/);
  });
  it('shows the vendor and data owner clocks as not confirmed until the agency confirms them', () => {
    const list = breachClocks({ ...facts, vendor: true, vendor_discovered: '2026-11-30', owner: true }, DEFAULTS, calendar, '2026-12-02');
    expect(list.find((c) => c.key === 'vendor')).toMatchObject({ due: '2026-12-07', confirmed: false }); expect(list.find((c) => c.key === 'owner')).toMatchObject({ due: '2026-12-01', confirmed: false });
  });
  it('adds regulator, media and attorney general notices at their thresholds', () => {
    const f = { discovered: '2026-12-01', notice_due: '2026-12-31', first_sent: null, california: true, licensed: null, substitutes: 0 }; const keys = (affected: number, more = {}) => breachLines({ ...f, affected, ...more }).map((l) => l.key);
    expect(keys(499)).toEqual(['hhs']); expect(breachLines({ ...f, affected: 499 })[0]!.due).toBe('2027-03-01'); expect(breachLines({ ...f, discovered: '2027-05-01', affected: 1 })[0]!.due).toBe('2028-02-29');
    expect(breachLines({ ...f, affected: 500 })[0]!.due).toBe('2026-12-31'); expect(keys(500)).toEqual(['hhs']); expect(keys(501)).toEqual(['hhs', 'media', 'ag']); expect(breachLines({ ...f, affected: 501, first_sent: '2026-12-10' }).at(-1)!.due).toBe('2026-12-25');
    expect(keys(12, { substitutes: 10 })).toEqual(['hhs', 'website']);
  });
  it('counts triage hours inside the working day and keeps a duty on its own cycle', () => {
    expect(addWorkingHours('2026-12-24', 16 * 60, 4, calendar)).toEqual({ day: '2026-12-28', minutes: 11 * 60 });
    expect(nextDuty('2026-01-31', 'monthly', '2026-02-10')).toBe('2026-02-28');
    expect(nextDuty('2026-01-15', 'yearly', '2027-03-01')).toBe('2028-01-15');
    expect(nextDuty('2026-01-15', 'once', '2026-01-15')).toBeNull();
  });
  it('finds member identifiers in text that must not hold them', () => {
    expect(protectedInfoIn('Fax sent to 12345678A by mistake')).toBe('Medi-Cal number');
    expect(protectedInfoIn('DOB 02/03/1980 was on the page')).toBe('date of birth');
    expect(protectedInfoIn('An envelope went to the wrong house on 3 December')).toBeNull();
  });
});
