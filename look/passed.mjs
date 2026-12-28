// Whether a version may leave this computer: a change that nobody can see may, one of the pages in web/ only with the seal it got when exactly this version passed the look check here.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { fileURLToPath } from 'node:url';

export const HOME = process.env.LOOK_HOME ?? path.join(os.homedir(), '.look');
const git = (repo, ...a) => execFileSync('git', a, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
/** What is sealed: the version of main it was looked at with, and the change. GitHub asks for the same words (gate.sh). */
export const words = (main, change) => `look ${main} ${change}\n`;
export const visible = (repo, change, main = 'origin/main') => git(repo, 'diff', '--name-only', git(repo, 'merge-base', main, change), change, '--', 'web') !== '';
export const seal = (change) => { const at = path.join(HOME, 'passed', `${change}.json`); return fs.existsSync(at) ? JSON.parse(fs.readFileSync(at, 'utf8')) : null; };
const holds = (change, s) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seal-')); try { fs.writeFileSync(path.join(dir, 's'), Buffer.from(s.seal, 'base64')); execFileSync('ssh-keygen', ['-Y', 'verify', '-f', path.join(path.dirname(fileURLToPath(import.meta.url)), 'signers'), '-I', 'look', '-n', 'look', '-s', path.join(dir, 's')], { input: words(s.main, change), stdio: ['pipe', 'ignore', 'ignore'] }); return true; } catch { return false; } finally { fs.rmSync(dir, { recursive: true }); } };

export const WAY = 'Commit, then run `node look/check.mjs` in the repository. It photographs the pages here, shows them to somebody who does not know the project beside real apps, and when they look good it pushes and puts the change online by itself. When it says no, make the page better and run it again. See look/README.md.';
/** Why this commit may not be pushed to that branch, or null. */
export const problem = (repo, change, branch) => {
  if (branch === 'main' || branch === 'look-record') return `${branch} takes no push. ${WAY}`;
  if (!fs.existsSync(path.join(HOME, 'seal'))) return null; // A computer without the judge, as in the cloud: its branch may go to GitHub, where `node look/check.mjs <branch>` on the owner's computer fetches it. It cannot get online without the seal.
  try { if (!visible(repo, change)) return null; } catch { return `It cannot be told whether this version changes a page (is origin/main fetched?). ${WAY}`; }
  const s = seal(change); return s && holds(change, s) ? null : `This version changes pages, and it has not passed the look check on this computer. ${WAY}`;
};
/** Puts git's own hook in place for a clone and all its worktrees. Every check does it, and every command of Claude Code in a new clone (warn.mjs). */
export const guard = (repo) => {
  const check = path.join(HOME, 'lock', 'look', 'pre-push.mjs'); if (!fs.existsSync(check)) return;
  const at = path.join(path.resolve(repo, git(repo, 'rev-parse', '--git-common-dir')), 'hooks', 'pre-push'); const hook = `#!/bin/sh\nexec "${process.execPath}" "${check}"\n`;
  if (fs.existsSync(at) && fs.readFileSync(at, 'utf8') === hook) return; fs.mkdirSync(path.dirname(at), { recursive: true }); fs.writeFileSync(at, hook, { mode: 0o755 });
};
