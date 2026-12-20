import { describe, expect, it } from 'vitest';
import { bookingLanguage, bookingLanguages } from '../../src/lib/booking-language.js';

describe('booking page languages', () => {
  it('reads codes, names and browser tags', () => {
    expect(bookingLanguage('en')).toBe('en');
    expect(bookingLanguage('en-GB')).toBe('en');
    expect(bookingLanguage('English')).toBe('en');
    expect(bookingLanguage('Spanish')).toBe('es');
    expect(bookingLanguage('Español')).toBe('es');
    expect(bookingLanguage('es-MX')).toBe('es');
    expect(bookingLanguage('Mixteco')).toBeNull();
    expect(bookingLanguage(3)).toBeNull();
  });
  it('turns a stored list into codes, English first, no repeats', () => {
    expect(bookingLanguages(['Spanish', 'English'])).toEqual(['en', 'es']);
    expect(bookingLanguages(['es', 'Español'])).toEqual(['es']);
    expect(bookingLanguages('English, Spanish')).toEqual(['en', 'es']);
    expect(bookingLanguages(null)).toEqual([]);
  });
});
