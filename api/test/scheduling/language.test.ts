import { describe, expect, it } from 'vitest';
import { formatWhen, messageLanguage, tidyStops } from '../../src/modules/scheduling/message-language.js';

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

describe('times in messages', () => {
  const start = new Date('2027-03-02T22:00:00Z');
  it('names the zone: short for US zones, long where the short one is only an offset', () => {
    expect(formatWhen(start, 'America/Los_Angeles', false, 'en', true).time).toBe('2:00 PM PST');
    expect(formatWhen(start, 'Asia/Kolkata', false, 'en', true).time).toBe('3:30 AM India Standard Time');
    expect(formatWhen(start, 'America/Los_Angeles').time).toBe('2:00 PM');
  });
  it('keeps one full stop after a Spanish p.m.', () => {
    expect(tidyStops('su cita el mar, 2 mar a las 2:00 p.m.. Para confirmar')).toBe('su cita el mar, 2 mar a las 2:00 p.m. Para confirmar');
    expect(tidyStops('Ends at 2:00 PM. Thanks.')).toBe('Ends at 2:00 PM. Thanks.');
  });
});
