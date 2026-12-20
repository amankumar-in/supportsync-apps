// The repository is public. The first customer's name, its legal name and competitor product names must not
// appear in source, templates or docs. Names are checked by hash so this file does not contain them either.
import { createHash } from 'node:crypto';
import { execSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const BANNED = new Set(['c0946106b732f9f6', '245ad23478ad327b', 'b092ed0e6ee8fb98', '620134babdd4a13f', '9362ffc82c74b021']);
const hash = (w: string) => createHash('sha256').update(w.toLowerCase()).digest('hex').slice(0, 16);
const root = path.resolve(__dirname, '../..');
const DIRS = ['api/src', 'api/test', 'web/src', 'docs'];
const TEXT = /\.(ts|tsx|js|mjs|json|md|css|html|sql)$/;

function files(dir: string): string[] {
  let out: string[] = [];
  let entries: string[] = [];
  try { entries = readdirSync(dir); } catch { return out; }
  for (const name of entries) {
    if (name === 'node_modules' || name.startsWith('.')) continue;
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) out = out.concat(files(full));
    else if (TEXT.test(name)) out.push(full);
  }
  return out;
}

const isIgnored = (file: string) => { try { execSync(`git check-ignore -q "${file}"`, { cwd: root }); return true; } catch { return false; } };

describe('public repository hygiene', () => {
  it('contains no customer or competitor names', () => {
    const hits: string[] = [];
    // Only what git would publish: ignored folders (private research digests) stay out of the check.
    let tracked: Set<string> | null = null;
    try { tracked = new Set(execSync('git ls-files', { cwd: root, encoding: 'utf8' }).split('\n').map((f) => path.join(root, f))); } catch { tracked = null; }
    for (const dir of DIRS) for (const file of files(path.join(root, dir)).filter((f) => !tracked || tracked.has(f) || !isIgnored(f))) {
      const words = new Set(readFileSync(file, 'utf8').match(/[A-Za-z]{3,12}/g) ?? []);
      for (const w of words) if (BANNED.has(hash(w))) hits.push(`${path.relative(root, file)}: ${w.slice(0, 1)}…`);
    }
    expect(hits).toEqual([]);
  });
});
