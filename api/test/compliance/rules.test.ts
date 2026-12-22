import { describe, expect, it } from 'vitest';
import { addWorkingHours, breachDue, DEFAULTS, grievanceClock, nextDuty, protectedInfoIn, recordsClock, settingsProblem } from '../../src/modules/compliance/rules.js';

const calendar = { workweek: [1, 2, 3, 4, 5], holidays: new Set(['2026-12-25', '2027-01-01']) };
describe('compliance clocks', () => {
  it('counts inspection in working days and copies in calendar days', () => {
    expect(recordsClock('inspect', '2026-12-22', DEFAULTS, calendar)).toMatchObject({ due: '2026-12-30', outer: '2027-01-21' });
    expect(recordsClock('copies', '2026-12-22', DEFAULTS, calendar)).toMatchObject({ due: '2027-01-06' });
    expect(recordsClock('amendment', '2026-12-22', DEFAULTS, calendar)).toMatchObject({ due: '2027-02-20', outer: '2027-02-20' });
  });
  it('lets an agency shorten a legal limit but not lengthen it', () => {
    expect(settingsProblem({ ...DEFAULTS, copies_days: 10 })).toBeNull();
    expect(settingsProblem({ ...DEFAULTS, copies_days: 16 })).toMatch(/Copies within 15 days is a legal limit/);
    expect(settingsProblem({ ...DEFAULTS, breach_days: 61 })).toMatch(/60/);
    expect(settingsProblem({ ...DEFAULTS, fee_per_page: 0.25 })).toMatch(/cap/);
  });
  it('gives a grievance no due date until the agency enters its periods', () => {
    expect(grievanceClock('2026-12-22', 'standard', DEFAULTS)).toEqual({ ack: null, resolution: null });
    expect(grievanceClock('2026-12-22', 'standard', { ...DEFAULTS, ack_days: 5, resolution_days: 30 })).toEqual({ ack: '2026-12-27', resolution: '2027-01-21' });
    expect(grievanceClock('2026-12-22', 'expedited', { ...DEFAULTS, expedited_hours: 72 }).resolution).toBe('2026-12-25');
  });
  it('moves a breach notice only for a delay that outlasts the deadline', () => {
    expect(breachDue('2026-12-01', DEFAULTS, null)).toBe('2027-01-30');
    expect(breachDue('2026-12-01', DEFAULTS, '2027-01-10')).toBe('2027-01-30');
    expect(breachDue('2026-12-01', DEFAULTS, '2027-02-15')).toBe('2027-02-15');
    expect(breachDue(null, DEFAULTS, null)).toBeNull();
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
