import { describe, expect, it } from 'vitest';
import { ingredients, meetsAllergy, sameMedication } from '../../src/modules/meds/drug-families.js';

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
