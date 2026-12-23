// "I could not find out" is never "there is none": a failed question to the database is passed on, so that nothing is sent, billed, matched or allowed because the
// database was busy. The first test reads the code; the second is the rule of the helpers that code uses instead.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { forbidden, HttpError, ifMissing, ifRefused, notFound, badRequest } from '../../src/lib/errors.js';

const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : e.name.endsWith('.ts') ? [path.join(dir, e.name)] : []));

describe('failed questions', () => {
  it('no question to the database falls back to an empty answer', () => {
    const found: string[] = [];
    for (const f of files(path.resolve('src'))) {
      if (f.includes(`${path.sep}scripts${path.sep}`)) continue;
      const text = readFileSync(f, 'utf8');
      for (const m of text.matchAll(/\.catch\(\((?:\w*)\) ?=> ?(?:\(?\[|null|false|true|0\b|\(\{)/g)) {
        // The call right before the catch, back to where its statement starts.
        const before = text.slice(Math.max(0, m.index - 1200), m.index); const call = before.slice(Math.max(before.lastIndexOf(';'), before.lastIndexOf('{ return '), before.lastIndexOf('await ')));
        if (/\b(query|getRecord|listRecords|resolveObject|loadPerson|createRecord|updateRecord|requireMember)\b[<(]/.test(call)) found.push(`${path.relative('.', f)}: …${call.slice(0, 90).replace(/\s+/g, ' ')}`);
      }
    }
    expect(found, 'Use ifMissing, ifRefused or logFailure from lib/errors.ts').toEqual([]);
  });

  it('a missing or closed record gives the empty answer; a fault does not', () => {
    const fault = new Error('Connection terminated'); const down = new HttpError(503, 'busy', 'Busy');
    expect(ifMissing(null)(notFound('Member'))).toBeNull(); expect(ifMissing([])(forbidden())).toEqual([]); expect(() => ifMissing(null)(fault)).toThrow(fault); expect(() => ifMissing(null)(down)).toThrow(down); expect(() => ifMissing(null)(badRequest('x'))).toThrow();
    expect(ifRefused(null)(badRequest('x'))).toBeNull(); expect(() => ifRefused(null)(down)).toThrow(down);
  });
});
