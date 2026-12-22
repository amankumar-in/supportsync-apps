import { describe, expect, it } from 'vitest';
import { count } from '../../src/lib/words.js';

describe('a number with its word', () => {
  it('is singular only for one', () => {
    expect([0, 1, 2, 1200].map((n) => count(n, 'charge'))).toEqual(['0 charges', '1 charge', '2 charges', '1,200 charges']);
    expect(count(1, 'entry', 'entries')).toBe('1 entry');
    expect(count(3, 'entry', 'entries')).toBe('3 entries');
    expect([count('1', 'unit'), count('1.0', 'unit'), count(0.5, 'hour')]).toEqual(['1 unit', '1.0 unit', '0.5 hours']);
    expect(count(null, 'day')).toBe('0 days');
  });
});
