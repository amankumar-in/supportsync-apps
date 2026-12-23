import { describe, expect, it } from 'vitest';
import { readProblems } from '../../src/modules/intake/read-text.js';

describe('values proposed from referral text', () => {
  const text = 'Please see ZZTEST Alma Rivera, born March 14 1961. Phone (805) 555-0123.';
  it('keeps only what stands in the text, once, with dates written one way', () => {
    expect(readProblems([{ field: 'person_dob', value: '1961-03-14', quote: 'born March 14 1961' }], text)).toEqual([]);
    expect(readProblems([{ field: 'person_cin', value: '91234567A', quote: 'CIN 91234567A' }], text)).toHaveLength(1);
    expect(readProblems([{ field: 'person_dob', value: 'March 14 1961', quote: 'born March 14 1961' }, { field: 'person_dob', value: '1961-03-14', quote: 'born March 14 1961' }], text)).toHaveLength(2);
  });
});
