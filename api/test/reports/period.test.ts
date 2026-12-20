// Fiscal years, quarters and named periods.
import { describe, expect, it } from 'vitest';
import { bucketEnd, bucketLabel, bucketStart, fiscalQuarterOf, fiscalYearOf, namedRange, previousRange } from '../../src/modules/reports/period.js';

describe('date grouping with a fiscal year', () => {
  it('uses calendar quarters and years when the fiscal year starts in January', () => {
    expect(bucketStart('2026-05-17', 'quarter', 1)).toBe('2026-04-01');
    expect(bucketStart('2026-05-17', 'year', 1)).toBe('2026-01-01');
    expect(bucketLabel('2026-04-01', 'quarter', 1)).toBe('Q2 2026');
    expect(bucketLabel('2026-01-01', 'year', 1)).toBe('2026');
  });
  it('starts the year in July for a July fiscal year and names it after the year it ends in', () => {
    expect(bucketStart('2026-06-30', 'year', 7)).toBe('2025-07-01');
    expect(bucketStart('2026-07-01', 'year', 7)).toBe('2026-07-01');
    expect(fiscalYearOf('2026-06-30', 7)).toBe(2026);
    expect(fiscalYearOf('2026-07-01', 7)).toBe(2027);
    expect(bucketLabel('2026-07-01', 'year', 7)).toBe('FY2027');
  });
  it('counts fiscal quarters from the first fiscal month', () => {
    expect(bucketStart('2026-08-15', 'quarter', 7)).toBe('2026-07-01');
    expect(bucketStart('2026-12-31', 'quarter', 7)).toBe('2026-10-01');
    expect(bucketStart('2027-01-01', 'quarter', 7)).toBe('2027-01-01');
    expect(fiscalQuarterOf('2026-08-15', 7)).toBe(1);
    expect(fiscalQuarterOf('2027-06-30', 7)).toBe(4);
    expect(bucketLabel('2026-10-01', 'quarter', 7)).toBe('FY2027 Q2');
  });
  it('handles a fiscal year that starts in October, across a calendar year end', () => {
    expect(bucketStart('2027-01-15', 'year', 10)).toBe('2026-10-01');
    expect(bucketStart('2027-01-15', 'quarter', 10)).toBe('2027-01-01');
    expect(bucketStart('2026-12-31', 'quarter', 10)).toBe('2026-10-01');
    expect(bucketLabel('2027-01-01', 'quarter', 10)).toBe('FY2027 Q2');
  });
  it('groups days, weeks (from Sunday) and months', () => {
    expect(bucketStart('2026-12-20', 'week')).toBe('2026-12-20');
    expect(bucketStart('2026-12-23', 'week')).toBe('2026-12-20');
    expect(bucketStart('2027-01-01', 'week')).toBe('2026-12-27');
    expect(bucketStart('2026-02-28', 'month')).toBe('2026-02-01');
    expect(bucketLabel('2026-02-01', 'month')).toBe('Feb 2026');
    expect(bucketEnd('2028-02-01', 'month')).toBe('2028-02-29');
    expect(bucketEnd('2026-10-01', 'quarter')).toBe('2026-12-31');
    expect(bucketEnd('2026-07-01', 'year')).toBe('2027-06-30');
  });
  it('falls back to January for a fiscal month that is not 1 to 12', () => {
    expect(bucketStart('2026-05-17', 'year', 13)).toBe('2026-01-01');
    expect(bucketStart('2026-05-17', 'year', Number.NaN)).toBe('2026-01-01');
  });
});

describe('named periods', () => {
  it('follows the fiscal year for quarters and years', () => {
    expect(namedRange('this_quarter', '2026-12-20', 7)).toEqual(['2026-10-01', '2026-12-31']);
    expect(namedRange('last_quarter', '2026-12-20', 7)).toEqual(['2026-07-01', '2026-09-30']);
    expect(namedRange('this_year', '2026-12-20', 7)).toEqual(['2026-07-01', '2027-06-30']);
    expect(namedRange('last_year', '2026-12-20', 7)).toEqual(['2025-07-01', '2026-06-30']);
    expect(namedRange('year_to_date', '2026-12-20', 1)).toEqual(['2026-01-01', '2026-12-20']);
  });
  it('gives months and rolling days', () => {
    expect(namedRange('last_month', '2027-01-10')).toEqual(['2026-12-01', '2026-12-31']);
    expect(namedRange('this_month', '2028-02-10')).toEqual(['2028-02-01', '2028-02-29']);
    expect(namedRange('last_30_days', '2026-12-20')).toEqual(['2026-11-21', '2026-12-20']);
    expect(namedRange('last_12_months', '2026-12-20')).toEqual(['2026-01-01', '2026-12-20']);
    expect(namedRange('not_a_period', '2026-12-20')).toBeNull();
  });
  it('compares a period with the one before it', () => {
    expect(previousRange('2026-12-01', '2026-12-31')).toEqual(['2026-11-01', '2026-11-30']);
    expect(previousRange('2026-10-01', '2026-12-31')).toEqual(['2026-07-01', '2026-09-30']);
    expect(previousRange('2026-12-14', '2026-12-20')).toEqual(['2026-12-07', '2026-12-13']);
  });
});
