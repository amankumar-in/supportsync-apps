// A task whose date has passed keeps that date and shows as overdue. Moving it to today would make late work look on time.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const src = join(import.meta.dirname, '..', '..', 'src');
const TODAY = String.raw`(?:today|a\.today|todayOf\(ctx\)|agencyToday\(ctx\)|dayIn\([^()]*now\(\)\))`;
// "due_date: x < today ? today : x" and "due_date: x > today ? x : today".
const CLAMPED = new RegExp(String.raw`\b(?:due_date|due):[^,;\n]*[<>]=?\s*${TODAY}\s*\?(?:\s*${TODAY}\s*:|[^,;\n]*:\s*${TODAY}\s*[,}])`);
// Fixed on the programs branch (7f5b39b7). Take this line out once that is joined.
const ELSEWHERE = ['modules/programs/reentry.ts'];

describe('task dates', () => {
  it('are never moved up to today when the true date has passed', () => {
    for (const bad of ['due_date: due < today ? today : due,', 'due_date: due && due > today ? due : today, source_key']) expect(CLAMPED.test(bad)).toBe(true);
    expect(CLAMPED.test('due_date: days === 0 ? today : addBusinessDays(today, days),')).toBe(false);
    const found: string[] = [];
    for (const file of readdirSync(src, { recursive: true, encoding: 'utf8' })) {
      if (!file.endsWith('.ts') || ELSEWHERE.includes(file)) continue;
      readFileSync(join(src, file), 'utf8').split('\n').forEach((line, i) => { if (CLAMPED.test(line)) found.push(`${file}:${i + 1}`); });
    }
    expect(found).toEqual([]);
  });
});
