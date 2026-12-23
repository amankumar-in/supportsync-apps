// Two parts of the product must not both make a table with the same name: whichever comes first wins, and on a database that already exists the server then does not start.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => { const p = join(dir, n); return statSync(p).isDirectory() ? files(p) : p.endsWith('.ts') ? [p] : []; });
/** The delivery queue is made by each module that writes to it, with the same columns. */
const SHARED = ['outbox_message'];
it('every table is made in one file', () => {
  const made = new Map<string, Set<string>>();
  for (const f of files(join(import.meta.dirname, '../../src'))) for (const m of readFileSync(f, 'utf8').matchAll(/create table if not exists (\w+)/g)) made.set(m[1]!, (made.get(m[1]!) ?? new Set()).add(f));
  expect([...made].filter(([name, by]) => by.size > 1 && !SHARED.includes(name)).map(([name, by]) => `${name}: ${[...by].join(', ')}`)).toEqual([]);
});
