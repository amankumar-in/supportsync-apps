import { describe, expect, it } from 'vitest';
import { agreementProblem, RX_DEFAULTS } from '../../src/modules/rx/settings.js';
import { chartChecks, credentialsFor, directionsOf, refillProblem, seriesProblem, weightDose, type Credential } from '../../src/modules/rx/rules.js';

const labels = { unit: 'tablet', route: 'By mouth', frequency: (v: string) => ({ bid: 'twice a day', daily: 'once a day' })[v] ?? v };

describe('directions', () => {
  it('builds a sentence from the parts', () => {
    expect(directionsOf({ dose_amount: 2, frequency: 'bid', duration_days: 10 }, labels)).toBe('2 tablets, by mouth, twice a day for 10 days');
    expect(directionsOf({ dose_amount: 1, frequency: 'daily', as_needed: true, prn_reason: 'pain' }, labels)).toBe('1 tablet, by mouth, once a day as needed for pain');
    expect(directionsOf({ steps_schedule: [{ dose_amount: 4, frequency: 'daily', days: 3 }, { dose_amount: 2, frequency: 'daily', days: 3 }] }, labels)).toBe('4 tablets once a day for 3 days, then 2 tablets once a day for 3 days, by mouth');
  });
  it('keeps typed words as they are, and says nothing when parts are missing', () => {
    expect(directionsOf({ sig_text: ' Apply a thin layer at night ', dose_amount: 1 }, labels)).toBe('Apply a thin layer at night');
    expect(directionsOf({ dose_amount: 1 }, labels)).toBeNull();
  });
});

describe('refills and series', () => {
  it('limits refills by schedule', () => {
    expect(refillProblem(12, null)).toBeNull(); expect(refillProblem(13, null)).toMatch(/0 to 12/);
    expect(refillProblem(1, '2')).toMatch(/Schedule II/); expect(refillProblem(0, '2')).toBeNull();
    expect(refillProblem(6, '4')).toMatch(/more than 5/); expect(refillProblem(5, '3')).toBeNull(); expect(refillProblem(11, '5')).toBeNull();
  });
  it('spaces several Schedule II prescriptions and stops at 90 days', () => {
    const three = (days: number) => [{ days_supply: days, earliest_fill_on: null }, { days_supply: days, earliest_fill_on: '2026-11-01' }, { days_supply: days, earliest_fill_on: '2026-12-01' }];
    expect(seriesProblem(three(30), '2026-10-05')).toBeNull();
    expect(seriesProblem(three(31), '2026-10-05')).toMatch(/90 days/);
    expect(seriesProblem([{ days_supply: 30, earliest_fill_on: null }, { days_supply: 30, earliest_fill_on: null }], '2026-10-05')).toMatch(/earliest fill date/);
    expect(seriesProblem([{ days_supply: 30, earliest_fill_on: null }, { days_supply: 30, earliest_fill_on: '2026-10-05' }], '2026-10-05')).toMatch(/after the previous one/);
  });
});

describe('chart checks', () => {
  it('names an allergy with its severity, a duplicate, and an old weight', () => {
    const out = chartChecks('Amoxicillin 500', { allergies: [{ allergen: 'Amoxicillin', reaction: 'rash', severity: 'severe', severityLabel: 'Severe' }], taking: [{ name: 'amoxicillin', number: 'RX-1' }], weight: { on: '2026-01-01', today: '2026-10-05', limit: 30 } });
    expect(out.map((w) => w.kind)).toEqual(['allergy', 'duplicate', 'weight']); expect(out[0]!.severity).toBe('Severe');
    expect(chartChecks('Zztestolol', { allergies: [], taking: [], weight: { on: '2026-10-01', today: '2026-10-05', limit: 30 } })).toEqual([]);
  });
  it('doses by weight in kilograms', () => { expect(weightDose(10, 100)).toBe(453.59); });
});

describe('DEA registration and license by location', () => {
  const site = { id: 's1', name: 'North office', state: 'CA' };
  const row = (over: Partial<Credential>): Credential => ({ id: 'c', type: 'dea', verification_status: 'verified', identifier: 'ZZ0000001', state: null, site_id: 's1', expiry_date: '2027-01-01', ...over });
  const license = row({ type: 'professional_license', verification_status: 'verified', identifier: 'A1', state: 'CA', site_id: null });
  it('picks the pair that matches the location', () => {
    const found = credentialsFor([row({ identifier: 'OTHER', site_id: 's2' }), row({}), license], site, '2026-10-05');
    expect('dea' in found && found.dea.identifier).toBe('ZZ0000001');
  });
  it('refuses a missing or expired one', () => {
    expect(credentialsFor([license], site, '2026-10-05')).toEqual({ problem: 'No DEA registration is recorded for North office.' });
    expect(credentialsFor([row({ expiry_date: '2026-10-04' }), license], site, '2026-10-05')).toEqual({ problem: 'The DEA registration for North office has expired.' });
    expect(credentialsFor([row({ expiry_date: null }), license], site, '2026-10-05')).toMatchObject({ problem: expect.stringContaining('no expiration date') });
    expect(credentialsFor([row({})], site, '2026-10-05')).toEqual({ problem: 'No state license is recorded for North office.' });
    expect(credentialsFor([row({}), { ...license, name: 'ZZTEST license', verification_status: 'pending' }], site, '2026-10-05')).toEqual({ problem: 'ZZTEST license has not been verified.' });
    expect(credentialsFor([row({ name: 'ZZTEST DEA', verification_status: null }), license], site, '2026-10-05')).toEqual({ problem: 'ZZTEST DEA has not been verified.' }); expect(credentialsFor([row({ name: 'ZZTEST DEA', issue_date: '2026-11-01' }), license], site, '2026-10-05')).toMatchObject({ problem: expect.stringMatching(/^ZZTEST DEA starts on/) });
  });
});

describe('the agreements prescribing needs', () => {
  const full = { ...RX_DEFAULTS, vendor_name: 'ZZTEST vendor', vendor_certification: 'Certified', contract_signed_on: '2026-01-01', baa_signed_on: '2026-01-01' };
  it('wants both, in force', () => {
    expect(agreementProblem(RX_DEFAULTS, '2026-10-05')).toMatch(/Vendor/);
    expect(agreementProblem({ ...full, baa_signed_on: null }, '2026-10-05')).toMatch(/Business associate/);
    expect(agreementProblem({ ...full, contract_ends_on: '2026-09-30' }, '2026-10-05')).toMatch(/contract has ended/);
    expect(agreementProblem(full, '2026-10-05')).toBeNull();
  });
});
