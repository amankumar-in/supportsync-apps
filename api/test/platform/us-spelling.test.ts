// Texts are in US spelling. Stored values ("cancelled") and names of organizations keep theirs.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';

const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : /\.ts$/.test(e.name) ? [path.join(dir, e.name)] : []));
it('no British spelling in a sentence people read', () => {
  const found: string[] = [];
  for (const f of files(path.resolve('src'))) {
    if (f.includes(`${path.sep}scripts${path.sep}`)) continue;
    // Quoted texts that hold a space, so stored values are left out.
    for (const m of readFileSync(f, 'utf8').matchAll(/'((?:[^'\\\n]|\\.)*\s(?:[^'\\\n]|\\.)*)'/g)) if (/\b(customis|organis|recognis|authoris|summaris|prioritis|finalis)(e|ed|es|ing|ation)\b|\bcolours?\b|\bbehaviours?\b|\bcancelled (online|before|this|and|or|by|because|appointment)\b/i.test(m[1]!)) found.push(`${path.relative('.', f)}: ${m[1]!.slice(0, 100)}`);
  }
  expect(found).toEqual([]);
});
