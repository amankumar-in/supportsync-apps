import { describe, expect, it } from 'vitest';
import { endOfMonthAfter, filingStatus, filingTerms, parseTiers } from '../../src/modules/billing/deadlines.js';
import { computeUnits, priceLine, typedUnits, unitsDiffer } from '../../src/modules/billing/units.js';

describe('units from minutes', () => {
  it('counts one unit per encounter, day or month whatever the minutes', () => {
    for (const rule of ['encounter', 'per_day', 'per_month'] as const) {
      expect(computeUnits(rule, null).units).toBe(1);
      expect(computeUnits(rule, 240).units).toBe(1);
      expect(computeUnits(rule, null).needsMinutes).toBe(false);
    }
  });

  it('15-minute units where any part counts: 1 to 15 minutes is 1 unit', () => {
    const units = (m: number) => computeUnits('per_15_any', m).units;
    expect([1, 7, 15, 16, 30, 31, 38, 45, 46].map(units)).toEqual([1, 1, 1, 2, 2, 3, 3, 3, 4]);
    expect(computeUnits('per_15_any', 0)).toMatchObject({ units: 0, notReportable: true });
  });

  it('15-minute units under the 8-minute rule: 7 minutes is 0, 38 minutes is 3', () => {
    const units = (m: number) => computeUnits('per_15_rule_of_8', m).units;
    expect(units(7)).toBe(0);
    expect(computeUnits('per_15_rule_of_8', 7).notReportable).toBe(true);
    expect([8, 22, 23, 37, 38, 52, 53].map(units)).toEqual([1, 1, 2, 2, 3, 3, 4]);
    expect(computeUnits('per_15_rule_of_8', 38).explanation).toContain('38 minutes');
  });

  it('hourly units round at the half hour', () => {
    const units = (m: number) => computeUnits('per_hour', m).units;
    expect([29, 30, 60, 89, 90, 120].map(units)).toEqual([0, 1, 1, 1, 2, 2]);
  });

  it('asks for minutes when a time rule has none, instead of guessing', () => {
    for (const rule of ['per_15_any', 'per_15_rule_of_8', 'per_hour'] as const) expect(computeUnits(rule, null)).toMatchObject({ units: 0, needsMinutes: true });
  });
});

describe('pricing a line', () => {
  it('multiplies the rate by units and bills the charge rate when one is set', () => {
    expect(priceLine({ rate: 25, basis: 'per_unit', units: 3 })).toEqual({ charge: 75, expected: 75, rateSet: true, encounterOnly: false });
    expect(priceLine({ rate: 25, chargeRate: 40, basis: 'per_unit', units: 3 })).toMatchObject({ charge: 120, expected: 75 });
    // A one-time case rate per authorization: the first charge carries the money, later ones are reported as encounters.
    expect(priceLine({ rate: 150, basis: 'case_rate_authorization', units: 2 })).toEqual({ charge: 150, expected: 150, rateSet: true, encounterOnly: false });
    expect(priceLine({ rate: 150, basis: 'case_rate_authorization', units: 2, caseRateAlreadyCounted: true })).toEqual({ charge: 0, expected: 0, rateSet: true, encounterOnly: true });
    expect(priceLine({ rate: 300, basis: 'flat', units: 4 })).toMatchObject({ charge: 300, expected: 300 });
  });

  it('never invents a rate: zero or missing means no price', () => {
    for (const rate of [0, null, undefined]) expect(priceLine({ rate, basis: 'per_unit', units: 2 })).toEqual({ charge: null, expected: null, rateSet: false, encounterOnly: false });
  });

  it('pays a monthly case rate once; later services in the month are reported only', () => {
    expect(priceLine({ rate: 400, basis: 'case_rate_month', units: 2 })).toMatchObject({ expected: 400, encounterOnly: false });
    expect(priceLine({ rate: 400, basis: 'case_rate_month', units: 2, caseRateAlreadyCounted: true })).toMatchObject({ charge: 0, expected: 0, encounterOnly: true });
    expect(priceLine({ rate: 400, chargeRate: 30, basis: 'case_rate_month', units: 2, caseRateAlreadyCounted: true })).toMatchObject({ charge: 60, expected: 0 });
  });
});

describe('timely filing', () => {
  const cencal = { filing_rule: 'months_after_service_month', filing_months: 6, reduction_tiers: [{ through: 9, reduce_percent: 25 }, { through: 12, reduce_percent: 50 }] };

  it('six months following the month of service ends on the last day of the sixth month', () => {
    expect(endOfMonthAfter('2026-03-03', 6)).toBe('2026-09-30');
    expect(endOfMonthAfter('2026-08-31', 6)).toBe('2027-02-28');
    const terms = filingTerms(cencal, null);
    expect(filingStatus('2026-03-03', terms, '2026-09-30')).toMatchObject({ deadline: '2026-09-30', state: 'due_soon', reducePercent: 0, daysLeft: 0 });
    expect(filingStatus('2026-03-03', terms, '2026-05-01').state).toBe('on_time');
  });

  it('applies the contract reduction steps, then expects a denial', () => {
    const terms = filingTerms(cencal, null);
    expect(filingStatus('2026-03-03', terms, '2026-10-01')).toMatchObject({ state: 'reduced', reducePercent: 25 });
    expect(filingStatus('2026-03-03', terms, '2026-12-31')).toMatchObject({ state: 'reduced', reducePercent: 25 });
    expect(filingStatus('2026-03-03', terms, '2027-01-01')).toMatchObject({ state: 'reduced', reducePercent: 50 });
    expect(filingStatus('2026-03-03', terms, '2027-03-31')).toMatchObject({ state: 'reduced', reducePercent: 50, finalDeadline: '2027-03-31' });
    expect(filingStatus('2026-03-03', terms, '2027-04-01')).toMatchObject({ state: 'past', reducePercent: 100 });
  });

  it('uses a day limit from the contract, then the payer, and says so when there is none', () => {
    expect(filingTerms({ timely_filing_days: 180 }, { timely_filing_days: 365 })).toMatchObject({ rule: 'days_from_service', days: 180, source: 'contract' });
    expect(filingTerms({}, { timely_filing_days: 365 })).toMatchObject({ days: 365, source: 'payer' });
    expect(filingStatus('2026-01-01', filingTerms({ timely_filing_days: 180 }, null), '2026-07-01')).toMatchObject({ deadline: '2026-06-30', state: 'past' });
    expect(filingStatus('2026-01-01', filingTerms(null, null), '2026-07-01')).toMatchObject({ deadline: null, state: 'no_rule' });
  });

  it('ignores reduction steps that are not usable', () => {
    expect(parseTiers([{ through: 12, reduce_percent: 50 }, { through: 0, reduce_percent: 10 }, { through: 9, reduce_percent: 25 }, 'x'])).toEqual([{ through: 9, reduce_percent: 25 }, { through: 12, reduce_percent: 50 }]);
  });

  it('compares typed units with the rule', () => {
    expect(unitsDiffer('per_15_any', 38, 3)).toBeNull(); expect(unitsDiffer('per_15_any', 38, 4)).toContain('gives 3'); expect(unitsDiffer('per_15_any', null, 2)).toContain('no minutes');
    expect(unitsDiffer('per_day', null, 2)).toContain('gives 1'); expect(unitsDiffer('per_day', null, 3, 3)).toBeNull();
    const by = (reason: string) => [{ code: 'manual_units', reason }];
    expect(typedUnits({ overrides: by('Second visit') })).toBe(true); expect(typedUnits({ overrides: by('Combined with CHG-1') })).toBe(false); expect(typedUnits({ overrides: by('x'), monthly_key: 'chi:2026-11' })).toBe(false); expect(typedUnits({ overrides: [] })).toBe(false);
  });
});
