import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { didYouMean, ingredients, knownDrug, meetsAllergy, sameMedication } from '../../src/modules/meds/drug-families.js';
import { byHand } from '../../src/modules/meds/safety.js';
import { planProblem } from '../../src/modules/meds/rules.js';
import { supplyProblem } from '../../src/modules/rx/rules.js';

describe('drug families', () => {
  it('meets an allergy by name, by family and by brand', () => {
    expect(meetsAllergy('Amoxicillin 500 mg capsule', 'Penicillin')).toBeTruthy();
    expect(meetsAllergy('Augmentin', 'penicillin')).toBeTruthy();
    expect(meetsAllergy('Cephalexin', 'Penicillin')).toBeTruthy();
    expect(meetsAllergy('Ibuprofen', 'NSAIDs')).toBeTruthy();
    expect(meetsAllergy('Lisinopril', 'lisinopril')).toBeTruthy();
    expect(meetsAllergy('Metformin', 'Penicillin')).toBeNull();
    expect(meetsAllergy('Amoxicillin', 'Latex')).toBeNull();
  });
  it('knows a medication entered twice', () => {
    expect(sameMedication('Metformin', 'metformin 500 mg tablet')).toBe(true);
    expect(sameMedication('Metformin', 'Metoprolol')).toBe(false);
    expect(ingredients('Metformin HCl 500 mg')).toEqual(ingredients('metformin'));
  });
});

describe('what cannot be compared, and amounts', () => {
  it('says what to compare by hand', () => {
    expect(knownDrug('Metformin')).toBe(true);
    expect(byHand([{ allergen: 'Penicillin' }], 'Metformin')).toBeNull();
    expect(byHand([{ allergen: 'Zzcaine' }, { allergen: 'Peanuts', type: 'food' }], 'Zzmab')).toBe('Not in the drug list, compare by hand: Zzcaine, Zzmab');
    expect(byHand([], 'Zzmab')).toBeNull();
  });
  it('refuses more doses than the hours between them leave room for', () => {
    const prn = { schedule: 'prn', times: null, repeat: null, weekdays: null, every_days: null, month_day: null, start_at: '2026-10-05T14:00:00Z', end_at: null };
    expect(planProblem({ ...prn, prn_min_hours: 6, prn_max_doses: 12 })).toContain('no more than 4');
    expect(planProblem({ ...prn, prn_min_hours: 6, prn_max_doses: 4 })).toBeNull();
    expect(planProblem({ ...prn, prn_min_hours: 5, prn_max_doses: 5 })).toBeNull();
  });
  it('tells a quantity that does not last the days written', () => {
    const rx = { dose_amount: 1, dose_unit: 'tablet', quantity_unit: 'tablet', frequency: 'bid', quantity: 30, days_supply: 30 };
    const words = { unit: 'tablet', frequency: () => 'twice a day' };
    expect(supplyProblem(rx, words)).toBe('At 1 tablet twice a day, 30 tablets last 15 days, not 30.');
    expect(supplyProblem({ ...rx, quantity: 60 }, words)).toBeNull();
    expect(supplyProblem({ ...rx, as_needed: true }, words)).toBeNull();
  });
});

describe('spelling, brands and general words', () => {
  it('reads a misspelled or short name, and says so', () => {
    for (const said of ['Penicilin', 'Pennicillin', 'Penicilina']) expect(meetsAllergy('Amoxicillin', said)?.why).toContain('is read as penicillin');
    expect(meetsAllergy('Ibuprofen', 'Aspirina')).toBeTruthy();
    for (const [med, allergy] of [['Amoxicillin', 'PCNs'], ['Amoxicillin', 'Pen VK'], ['Bactrim', 'SMZ-TMP'], ['Tylenol #3', 'Codeine'], ['Haldol', 'haloperidol'], ['Lantus', 'Insulin'], ['Fish oil', 'Fish']]) expect(meetsAllergy(med!, allergy!), `${med} ${allergy}`).toBeTruthy();
    expect(didYouMean('Penicilin')).toBe('Penicillin');
  });
  it('does not take words like "acid" or "gel" for the medication', () => {
    for (const [a, b] of [['Vitamin B12', 'Vitamin D3'], ['Insulin lispro', 'Insulin glargine'], ['Folic acid', 'Valproic acid'], ['Calcium carbonate', 'Lithium carbonate'], ['Fish oil', 'Castor oil'], ['Low dose aspirin', 'Low dose naltrexone'], ['Diclofenac gel', 'Testosterone gel'], ['Albuterol nebulizer', 'Budesonide nebulizer']]) expect(sameMedication(a!, b!), `${a} ${b}`).toBe(false);
    for (const [a, b] of [['Lasix', 'Furosemide'], ['HCTZ', 'hydrochlorothiazide'], ['Lithium', 'Lithium carbonate'], ['Cleocin', 'clindamycin']]) expect(sameMedication(a!, b!), `${a} ${b}`).toBe(true);
    expect(meetsAllergy('Amoxicillin', 'Not penicillin, tolerated')).toBeNull();
    expect(meetsAllergy('Milk of magnesia', 'Milk')).toBeNull();
    expect(byHand([{ allergen: 'Not penicillin, tolerated' }])).toContain('compare by hand');
  });
});

it('the screen compares names with the same list as the server', () => {
  expect(readFileSync(new URL('../../../web/src/lib/drug-families.ts', import.meta.url), 'utf8')).toBe(readFileSync(new URL('../../src/modules/meds/drug-families.ts', import.meta.url), 'utf8'));
});
