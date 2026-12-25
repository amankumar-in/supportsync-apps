// Old and new values leave the audit trail through one gate, so that what a record hides is hidden in its history too.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const src = join(import.meta.dirname, '../../src');
const files = readdirSync(src, { recursive: true, withFileTypes: true }).filter((f) => f.isFile() && f.name.endsWith('.ts')).map((f) => join(f.parentPath, f.name));
/** These read the changes and show none of a record's values to a person. */
const NONE: Record<string, string> = {
  'modules/casework/activity.ts': 'reads who a case was given to, by name',
  'modules/programs/rules.ts': 'settings of a program, no record about a member',
};

describe('what changed', () => {
  it('passes the gate wherever it is read', () => {
    const past = files.filter((file) => {
      const text = readFileSync(file, 'utf8');
      const reads = [...text.matchAll(/select ([^`]*?)\bfrom audit_log\b/g)].some((m) => /\bchanges\b(?!\s*(\?|->))/.test(m[1]!.slice(m[1]!.lastIndexOf('select ') + 1)) || /^\s*\*/.test(m[1]!));
      return reads && !/\b(readableChanges|changeLines)\b/.test(text);
    }).map((f) => relative(src, f)).filter((f) => !NONE[f]);
    expect(past, 'These read old or new values past readableChanges (platform/change-gate.ts)').toEqual([]);
  });
});
