// Puts a change online. A change of the pages (web/) only with the yes of the judge thread, or the owner's own, to exactly this change. Run it in the repository, on the branch with the finished commit:
//   node look/check.mjs            looks for the yes, seals exactly this version, pushes it and has GitHub put it online
//   node look/check.mjs <branch>   the same for a branch that stands on GitHub
//   HOLD=1 node look/check.mjs     seals and pushes nothing
// Nothing is built, photographed or judged here. The judge thread looks at the pictures (judge.md), and its yes is a file with the fingerprint of the change (fingerprint.mjs, README.md). The owner's own yes is another file in another folder, and the check says which of the two it was.
// It is always main's own copy that decides (~/.look/lock), never the one of the branch. It needs git, node, gh signed in, and ~/.look/seal, which signs a version (`signers` holds its public half).
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
import { HOME, visible, words, guard, WAY } from './passed.mjs'; import { fingerprint } from './fingerprint.mjs';

const REPO = 'amankumar-in/supportsync-apps'; const FROM = process.argv[2]; const here = process.cwd();
const end = (code, t) => { if (t) console.log(t); process.exit(code); };
const run = (cmd, args, o = {}) => execFileSync(cmd, args, { encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'pipe'], ...o }); const git = (dir, ...a) => run('git', a, { cwd: dir }).trim();
const at = (...p) => path.join(HOME, ...p); fs.mkdirSync(HOME, { recursive: true, mode: 0o700 });

// Main's own copy of the check does the work.
const lock = at('lock', 'look');
if (fileURLToPath(import.meta.url) !== path.join(fs.realpathSync(HOME), 'lock', 'look', 'check.mjs')) {
  git(here, 'fetch', '-q', 'origin', '+refs/heads/main:refs/remotes/origin/main'); fs.rmSync(at('lock'), { recursive: true, force: true }); fs.mkdirSync(at('lock')); run('tar', ['x', '-C', at('lock')], { stdio: ['pipe', 'pipe', 'inherit'], encoding: undefined, input: execFileSync('git', ['archive', 'origin/main', 'look'], { cwd: here, maxBuffer: 1 << 28 }) });
  spawn(process.execPath, [path.join(lock, 'check.mjs'), ...process.argv.slice(2)], { stdio: 'inherit' }).on('close', (c) => process.exit(c ?? 1));
} else await main();

/** What is wrong with the yes to this fingerprint, or null. */
function missing(print) {
  const file = at('yes', `${print}.json`); if (!fs.existsSync(file)) return own(print);
  try { const y = JSON.parse(fs.readFileSync(file, 'utf8')); if (y.fingerprint === print && y.area && Array.isArray(y.pictures) && y.pictures.length && !Number.isNaN(Date.parse(y.time))) { console.log(`The judge thread said yes to ${y.area} on ${y.time}, after ${y.pictures.length} pictures.`); return null; } } catch { /* not a file of the judge thread */ }
  return `The yes to this version cannot be read: ${file}`;
}

/** Without the judge's yes the owner's own counts: a record of the message in which the owner said yes to this change. It is never the judge's, and never counts for another version. */
function own(print) {
  const file = at('owner-yes', `${print}.json`); if (!fs.existsSync(file)) return 'The judge thread has not said yes to this version, and there is no yes of the owner to it.';
  try { const y = JSON.parse(fs.readFileSync(file, 'utf8')); if (y.fingerprint === print && y.area && y.asked && y.words && /^cmsg_\w+$/.test(y.message) && !Number.isNaN(Date.parse(y.time))) { console.log(`The owner's own yes to ${y.area}, on ${y.time}: "${y.words}" (message ${y.message}). The judge thread did not say yes to this version.`); return null; } } catch { /* not a record of the owner's yes */ }
  return `The owner's yes to this version cannot be read: ${file}`;
}

async function main() {
  if (FROM) git(here, 'fetch', '-q', 'origin', `+refs/heads/${FROM}:refs/remotes/origin/${FROM}`); const change = git(here, 'rev-parse', FROM ? `origin/${FROM}` : 'HEAD'); const online = git(here, 'rev-parse', 'origin/main'); const branch = FROM ?? git(here, 'branch', '--show-current');
  guard(here);
  if (!FROM && git(here, 'status', '--porcelain', '--untracked-files=no')) end(1, 'Commit first: what goes online is exactly the commit.'); if (!branch || branch === 'main') end(1, 'Work on a branch of its own.');
  if (git(here, 'diff', '--name-only', git(here, 'merge-base', online, change), change).split('\n').some((f) => /^(look\/|\.github\/|\.claude\/settings)/.test(f))) end(1, 'This change touches the look check itself. Only the owner of the repository changes that, by hand.');
  try { git(here, 'merge-tree', '--write-tree', '--name-only', online, change); } catch { end(1, 'This change and main touch the same lines. Join main into the branch first.'); }
  const pages = visible(here, change); if (!pages) console.log('Nothing in web/ changed, so no yes is needed.');
  if (pages) { const print = fingerprint(here, change); const why = missing(print); if (why) end(1, `Rejected, nothing was pushed. ${why}\nFingerprint of this version: ${print}\n${WAY}`); }
  await send(change, online, branch, pages);
}

/** Seals exactly this version, pushes it, and tells GitHub to put it online. */
async function send(change, online, branch, passed) {
  let seal = ''; if (passed) { const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'seal-')), 'words'); fs.writeFileSync(f, words(online, change)); run('ssh-keygen', ['-q', '-Y', 'sign', '-f', at('seal'), '-n', 'look', f]); seal = fs.readFileSync(`${f}.sig`).toString('base64'); fs.rmSync(path.dirname(f), { recursive: true }); fs.mkdirSync(at('passed'), { recursive: true }); fs.writeFileSync(at('passed', `${change}.json`), JSON.stringify({ main: online, seal })); }
  if (process.env.HOLD) end(0, 'Passed and sealed. Nothing was pushed (HOLD).');
  run('git', ['-c', `url.git@github.com:${REPO}.pushInsteadOf=https://github.com/${REPO}`, 'push', '-q', 'origin', `${change}:refs/heads/${branch}`], { cwd: here, stdio: 'inherit' }); run('gh', ['api', '-X', 'POST', `repos/${REPO}/actions/workflows/look.yml/dispatches`, '-f', 'ref=main', '-f', `inputs[change]=${change}`, '-f', `inputs[main]=${online}`, '-f', `inputs[seal]=${seal}`]); console.log('Pushed. GitHub puts it on main.');
  for (let i = 0; i < 24; i++) { await new Promise((r) => setTimeout(r, 5000)); git(here, 'fetch', '-q', 'origin', 'main'); try { git(here, 'merge-base', '--is-ancestor', change, 'origin/main'); end(0, 'It is on main and live in a few minutes.'); } catch { /* not yet */ } }
  end(1, `It is not on main after two minutes. The reason stands at https://github.com/${REPO}/actions/workflows/look.yml`);
}
