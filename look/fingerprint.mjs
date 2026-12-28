// The fingerprint of what a change does to the pages (web/). The judge thread says yes to a fingerprint, and check.mjs lets a change through only with the yes to its own.
//   node look/fingerprint.mjs                    of the commit that is checked out
//   node look/fingerprint.mjs <branch or commit>
//   node look/fingerprint.mjs <file.bundle>      of a bundle with one branch; with several: node look/fingerprint.mjs <file.bundle> <branch in it>
// It is the same on every computer, and it stays the same when the change is put on a newer main, as long as main did not change the lines right beside it. One changed letter in web/ makes another one.
// This file uses no other file of the project, so that a branch that does not have it yet can use main's:   git fetch -q origin main && git show origin/main:look/fingerprint.mjs > /tmp/fingerprint.mjs && node /tmp/fingerprint.mjs
import { createHash } from 'node:crypto'; import { execFileSync } from 'node:child_process'; import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';

const git = (repo, ...a) => execFileSync('git', a, { cwd: repo, encoding: 'latin1', maxBuffer: 1 << 30, stdio: ['ignore', 'pipe', 'pipe'] });
/** The change to web/ since it left main: every file with its name, its mode and its changed lines with three lines around them. Left out is only what moves by itself on a newer main: line numbers and the numbers of the whole files. Null when nothing in web/ changed. */
export const fingerprint = (repo, change, main = 'origin/main') => {
  const from = git(repo, 'merge-base', main, change).trim();
  // Every setting that could make two computers write the same change differently is named here.
  const text = git(repo, '-c', 'core.quotepath=true', '-c', 'diff.noprefix=false', '-c', 'diff.mnemonicPrefix=false', '-c', 'diff.orderFile=/dev/null', '-c', 'diff.suppressBlankEmpty=false', 'diff', '--no-color', '--no-ext-diff', '--no-textconv', '--no-renames', '--no-relative', '--text', '--full-index', '--unified=3', '--inter-hunk-context=0', '--diff-algorithm=myers', '--no-indent-heuristic', '--src-prefix=a/', '--dst-prefix=b/', from, change, '--', ':(top)web');
  if (!text) return null; const same = text.split('\n').map((l) => (l.startsWith('@@ ') ? '@@' : l)).filter((l) => !l.startsWith('index ')).join('\n');
  return createHash('sha256').update(same, 'latin1').digest('hex').slice(0, 24);
};

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [what = 'HEAD', branch] = process.argv.slice(2); const here = process.cwd(); const end = (t) => { console.error(t); process.exit(1); };
  try {
    git(here, 'fetch', '-q', 'origin', '+refs/heads/main:refs/remotes/origin/main'); let change = what;
    if (fs.existsSync(what) && fs.statSync(what).isFile()) {
      const heads = git(here, 'bundle', 'list-heads', path.resolve(what)).trim().split('\n').map((l) => l.split(' ')).filter(([, name]) => !branch || name === branch || name === `refs/heads/${branch}`); const commits = [...new Set(heads.map(([c]) => c))];
      if (commits.length !== 1) end(commits.length ? `Several branches are in this bundle. Name one: ${heads.map(([, n]) => n).join(', ')}` : 'This branch is not in the bundle.');
      git(here, 'fetch', '-q', path.resolve(what), heads[0][1]); change = commits[0];
    }
    console.log(fingerprint(here, git(here, 'rev-parse', '--verify', `${change}^{commit}`).trim()) ?? 'Nothing in web/ changed: no yes is needed.');
  } catch (e) { end(`No fingerprint: ${String(e.stderr || e.message).trim()}`); }
}
