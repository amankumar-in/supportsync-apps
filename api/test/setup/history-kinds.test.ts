// Every kind of setup that writes to the history has a name there and the permission that reading it needs (platform/setup-history.ts).
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';

it('names every kind of setup that the history holds', () => {
  const src = path.resolve(import.meta.dirname, '../../src');
  const files = (readdirSync(src, { recursive: true }) as string[]).filter((f) => f.endsWith('.ts')).map((f) => readFileSync(path.join(src, f), 'utf8'));
  const written = new Set(files.flatMap((f) => [...f.matchAll(/recordSetupChange\([^;]*?\bkind: '([a-z_]+)'/g)].map((m) => m[1]!)));
  // A file that registers several kinds in a loop names them as text, so any mention beside registerSetupItem counts.
  const registering = files.filter((f) => /(?<!function )registerSetupItem\(/.test(f)).map((f) => f.split('\n').filter((l, i, all) => all.slice(Math.max(0, i - 2), i + 2).some((x) => x.includes('registerSetupItem('))).join('\n')).join('\n');
  expect(written.size).toBeGreaterThan(12); expect([...written].filter((kind) => !registering.includes(`'${kind}'`))).toEqual([]);
});
