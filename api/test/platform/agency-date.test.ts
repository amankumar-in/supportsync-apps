// One agency date everywhere (src/lib/agency-date.ts), and no code that takes the day another way.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { addDays, agencyDay, agencyToday, dayIn } from '../../src/lib/agency-date.js';
import { setClockOffset } from '../../src/lib/clock.js';

const at = (iso: string) => setClockOffset(new Date(iso).getTime() - Date.now());
const pacific = { agency: { timezone: 'America/Los_Angeles' } };

describe('the agency’s date', () => {
  afterEach(() => setClockOffset(0));

  it('is still today at 5 PM Pacific, when it is already tomorrow in UTC', () => {
    at('2026-12-23T01:00:00Z');
    expect(agencyToday(pacific)).toBe('2026-12-22');
  });
  it('stays in the month and the year until the agency’s own midnight, in winter and in summer time', () => {
    at('2027-01-01T01:00:00Z'); expect(agencyToday(pacific)).toBe('2026-12-31');
    at('2027-01-01T08:00:05Z'); expect(agencyToday(pacific)).toBe('2027-01-01');
    at('2026-07-01T06:59:55Z'); expect(agencyToday(pacific)).toBe('2026-06-30');
    at('2026-07-01T07:00:05Z'); expect(agencyToday(pacific)).toBe('2026-07-01');
  });
  it('converts a moment and leaves a plain date alone', () => {
    expect(agencyDay(pacific, '2026-12-01T01:00:00Z')).toBe('2026-11-30');
    expect(agencyDay(pacific, '2026-12-01')).toBe('2026-12-01');
    expect(agencyDay(pacific, null)).toBeNull();
    expect(dayIn('not a zone', new Date('2026-12-01T01:00:00Z'))).toBe('2026-11-30');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  });

  it('is the only way the code takes a day from a moment', () => {
    const src = path.resolve(import.meta.dirname, '../../src');
    // Each of these is a UTC day, or the database's own day, wearing the name of today.
    const refused: Array<[RegExp, string]> = [
      [/(?:now\(\)|new Date\(\))\.toISOString\(\)\.(?:slice|substring)\(0, ?(?:10|7)\)/, 'a UTC day taken from now'],
      [/\bcurrent_date\b/i, 'the database’s own today'],
      [/\bnow\(\)::date\b/i, 'the database’s own today'],
      [/(?<!at time zone [^)]{1,80}\))(?<![a-z_])[a-z]+\.?[a-z_]*_at::date/i, 'a UTC day taken from a stored moment'],
    ];
    const found: string[] = [];
    for (const file of readdirSync(src, { recursive: true, encoding: 'utf8' })) {
      if (!file.endsWith('.ts') || file.startsWith('scripts')) continue;
      readFileSync(path.join(src, file), 'utf8').split('\n').forEach((line, i) => {
        if (/^\s*(\/\/|\*)/.test(line)) return;
        for (const [pattern, what] of refused) if (pattern.test(line)) found.push(`${file}:${i + 1} ${what}`);
      });
    }
    expect(found).toEqual([]);
  });
});
