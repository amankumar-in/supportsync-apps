import { describe, expect, it } from 'vitest';
import { formatWhen, messageLanguage } from '../../src/modules/scheduling/message-language.js';

describe('member message language', () => {
  it('sends Spanish to members who read Spanish, English otherwise', () => {
    expect(messageLanguage('spanish')).toBe('es');
    expect(messageLanguage('Spanish')).toBe('es');
    expect(messageLanguage('es')).toBe('es');
    expect(messageLanguage('english')).toBe('en');
    expect(messageLanguage('vietnamese')).toBe('en');
    expect(messageLanguage(null)).toBe('en');
  });
  it('writes the date and time in Spanish', () => {
    const when = formatWhen(new Date('2027-03-08T22:00:00Z'), 'America/Los_Angeles', false, 'es');
    expect(when.text).toContain('a las');
    expect(when.date.toLowerCase()).toContain('mar');
  });
});
