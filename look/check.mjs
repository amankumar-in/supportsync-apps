// The look check, on this computer and before anything is pushed. Run it in the repository, on the branch with the finished commit:
//   node look/check.mjs            photographs the pages of main and of this version, asks the judges, and when the pages look good seals exactly this version, pushes it and has GitHub put it online
//   node look/check.mjs <branch>   the same for a branch that a cloud workspace pushed to GitHub
//   TRY=/,/tasks node look/check.mjs     only says what is seen of these pages as they stand in this version: nothing is sealed or pushed
// The camera, the judge, the question and the real apps are always main's own (~/.look/lock), never those of the branch. Everything it needs stands in ~/.look; the first run fetches it, later ones take only what changed.
// It needs git, node, PostgreSQL 15 or newer, the claude command signed in, gh signed in, and in ~/.look: real.key (opens the real screens) and seal (signs a passed version; `signers` holds its public half).
import { createHash, createHmac } from 'node:crypto'; import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs'; import net from 'node:net'; import os from 'node:os'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
import { HOME, visible, words, guard } from './passed.mjs';

const REPO = 'amankumar-in/supportsync-apps'; const began = Date.now(); const { TRY } = process.env; const FROM = process.argv[2]; const LOOK_FROM = TRY && process.env.LOOK_FROM; const here = process.cwd(); // LOOK_FROM: a branch's own copy of the check, only ever for a try
const say = (t) => console.log(`${String(Math.round((Date.now() - began) / 1000)).padStart(4)} s  ${t}`); const end = (code, t) => { if (t) console.log(`\n${t}`); process.exit(code); };
const run = (cmd, args, o = {}) => execFileSync(cmd, args, { encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'pipe'], ...o }); const git = (dir, ...a) => run('git', a, { cwd: dir }).trim();
const quiet = (cmd, args, o = {}) => new Promise((done, fail) => { const p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], ...o }); let out = ''; for (const s of [p.stdout, p.stderr]) s.on('data', (d) => { out = (out + d).slice(-6000); }); p.on('error', fail); p.on('close', (c) => (c ? fail(new Error(`${cmd} ${args.join(' ')}\n${out}`)) : done(out))); });
const at = (...p) => path.join(HOME, ...p); fs.mkdirSync(HOME, { recursive: true, mode: 0o700 });

// Main's own copy of the check does the work.
const lock = at('lock', 'look');
if (fileURLToPath(import.meta.url) !== path.join(fs.realpathSync(HOME), 'lock', 'look', 'check.mjs')) {
  git(here, 'fetch', '-q', 'origin', 'main', ...(LOOK_FROM ? [LOOK_FROM] : [])); fs.rmSync(at('lock'), { recursive: true, force: true }); fs.mkdirSync(at('lock')); run('tar', ['x', '-C', at('lock')], { stdio: ['pipe', 'pipe', 'inherit'], encoding: undefined, input: execFileSync('git', ['archive', LOOK_FROM ? `origin/${LOOK_FROM}` : 'origin/main', 'look'], { cwd: here, maxBuffer: 1 << 28 }) });
  spawn(process.execPath, [path.join(lock, 'check.mjs'), ...process.argv.slice(2)], { stdio: 'inherit' }).on('close', (c) => process.exit(c ?? 1));
} else await main();

async function main() {
  if (FROM) git(here, 'fetch', '-q', 'origin', `+refs/heads/${FROM}:refs/remotes/origin/${FROM}`); const change = git(here, 'rev-parse', FROM ? `origin/${FROM}` : 'HEAD'); const online = git(here, 'rev-parse', 'origin/main'); const branch = FROM ?? git(here, 'branch', '--show-current');
  guard(here);
  if (!TRY) {
    if (!FROM && git(here, 'status', '--porcelain', '--untracked-files=no')) end(1, 'Commit first: what is looked at is exactly what goes online.'); if (!branch || branch === 'main') end(1, 'Work on a branch of its own.');
    if (!visible(here, change)) { say('Nothing in web/ changed, so there is nothing to look at.'); return send(change, online, branch); }
  }
  const busy = at('busy'); if (fs.existsSync(busy)) { try { process.kill(Number(fs.readFileSync(busy, 'utf8')), 0); end(1, 'Another look check runs on this computer. Wait for it.'); } catch { /* it ended without tidying up */ } } fs.writeFileSync(busy, String(process.pid));
  process.on('exit', () => fs.rmSync(busy, { force: true })); for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => process.exit(1));
  const free = async (...ports) => { for (const port of ports) if (!(await new Promise((r) => { const s = net.createServer().once('error', () => r(false)).once('listening', () => s.close(() => r(true))).listen(port, '127.0.0.1'); }))) end(1, `Port ${port} is taken. Stop what runs there: the pictures have to come from this version and nothing else.`); };
  await free(5301, 5302);

  // The version online and the new one, each in a folder of its own that is kept: only what changed is fetched and built again.
  const repo = at('repo'); if (!fs.existsSync(repo)) run('git', ['clone', '-q', `https://github.com/${REPO}.git`, repo]);
  git(repo, 'fetch', '-q', here, `+${change}:refs/look/change`, `+${online}:refs/look/main`); const as = ['-c', 'user.name=SupportSync', '-c', 'user.email=contact@supportsync.co', '-c', 'core.hooksPath=/dev/null'];
  for (const side of ['was', 'now']) { if (!fs.existsSync(at(side))) git(repo, 'worktree', 'add', '-q', '--detach', at(side), online); git(at(side), 'reset', '-q', '--hard'); git(at(side), 'checkout', '-q', '--detach', online); }
  try { git(at('now'), ...as, 'merge', '-q', '--no-edit', change); } catch { end(1, 'This change and main touch the same lines. Join main into the branch first.'); }
  if (!TRY && git(at('now'), 'diff', '--name-only', online, 'HEAD').split('\n').some((f) => /^(look\/|\.github\/|\.claude\/settings)/.test(f))) end(1, 'This change touches the look check itself. Only the owner of the repository changes that, by hand.');
  fs.writeFileSync(at('changed.txt'), git(at('now'), 'diff', '--name-only', online, 'HEAD', '--', 'web'));
  const mark = (dir, name, value, work) => { const f = path.join(dir, `.look-${name}`); return fs.existsSync(f) && fs.readFileSync(f, 'utf8') === value ? null : (async () => { fs.rmSync(f, { force: true }); await work(); fs.writeFileSync(f, value); })(); };
  const hash = (...f) => createHash('sha256').update(f.map((x) => fs.readFileSync(x)).join('\0')).digest('hex').slice(0, 16); const tree = (side, dir) => git(at(side), 'rev-parse', `HEAD:${dir}`); const modules = (dir) => mark(dir, 'modules', hash(path.join(dir, 'package-lock.json')), () => quiet('npm', ['ci', '--include=dev', '--no-audit', '--no-fund'], { cwd: dir }));
  const tools = at('tools'); fs.mkdirSync(tools, { recursive: true }); for (const f of ['package.json', 'package-lock.json']) fs.copyFileSync(path.join(lock, f), path.join(tools, f));
  const web = async (side) => { const dir = at(side, 'web'); await modules(dir); await mark(dir, 'dist', tree(side, 'web'), () => quiet('npx', ['vite', 'build'], { cwd: dir, env: { ...process.env, VITE_API_URL: 'http://localhost:4310' } })); };
  const api = async () => { const dir = at('now', 'api'); await modules(dir); await mark(dir, 'dist', tree('now', 'api'), () => quiet('npm', ['run', 'build'], { cwd: dir })); };
  await Promise.all([modules(tools)?.then(() => quiet('npx', ['playwright', 'install', 'chromium'], { cwd: tools })), web('was'), web('now'), api()]); say('Both versions are built.');

  // One server with the demonstration agency. Filled once for a day, then copied for each run, so that every run begins with the same records. The server brings its copy up to date itself when it starts, as on any computer where somebody works.
  // It is filled again only when what makes its records changed: a file with seed or demo in its name, members.ts, or the migrations (one that is older than the newest in the copy would be passed over).
  const bins = [process.env.PG_BIN, ...['/opt/homebrew/opt', '/usr/local/opt', '/usr/lib/postgresql'].filter(fs.existsSync).flatMap((d) => fs.readdirSync(d).filter((x) => /^(postgresql@)?1[5-9]$/.test(x)).sort().reverse().map((x) => path.join(d, x, 'bin')))].filter((d) => d && fs.existsSync(path.join(d, 'initdb'))); if (!bins.length) end(2, 'PostgreSQL 15 or newer is missing here (brew install postgresql@17).');
  const pg = (name, ...a) => run(path.join(bins[0], name), a, { stdio: 'ignore', env: { ...process.env, LC_ALL: 'C' } }); const day = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' }); const makes = git(at('now'), 'ls-tree', '-r', 'HEAD', 'api/src', 'api/drizzle').split('\n').filter((l) => /\/drizzle\/|(seed|demo)[^/]*$/i.test(l) && !/\.test\.ts$/.test(l)).join('\n'); const filled = at('data', `${createHash('sha256').update(makes).digest('hex').slice(0, 12)}-${hash(path.join(lock, 'members.ts'))}-${day}`); const server = tree('now', 'api').slice(0, 12); const live = at('live'); const SECRET = 'only-for-pictures-0123456789-0123456789';
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: 'production', PORT: '4310', HOST: '127.0.0.1', DATABASE_URL: 'postgres://postgres@127.0.0.1:5439/postgres', UPLOAD_DIR: path.join(live, 'uploads'), ANCHOR_DIR: path.join(live, 'anchors'), BETTER_AUTH_SECRET: SECRET, SENSITIVE_RECORDS_KEY: 'only-for-pictures-9876543210-9876543210', CALENDAR_TOKEN_KEY: 'only-for-pictures-abcdefghij-abcdefghij', BETTER_AUTH_URL: 'http://localhost:4310', WEB_ORIGINS: 'http://localhost:5301,http://localhost:5302', ELIGIBILITY_TRANSPORT: 'simulator', OPERATOR_TWO_STEP: 'off', SEED_ADMIN_EMAIL: 'admin@demo.supportsync.test', SEED_ADMIN_PASSWORD: 'only-for-pictures-1' };
  // The server and its database stay on after a check (stay.mjs), and the next check with the same server and records uses them as they are.
  const on = at('on.json'); const alive = (pid) => { try { return run('ps', ['-p', String(pid), '-o', 'command=']).includes(path.join(lock, 'stay.mjs')); } catch { return false; } }; /* the number of a server that ended may belong to somebody else's program by now */ const answers = () => fetch('http://127.0.0.1:4310/health').then((r) => r.ok, () => false);
  const stop = async () => { if (!fs.existsSync(on)) return; const { pid } = JSON.parse(fs.readFileSync(on, 'utf8')); if (alive(pid)) process.kill(pid, 'SIGTERM'); for (let i = 0; alive(pid) && i < 100; i++) await new Promise((r) => setTimeout(r, 200)); fs.rmSync(on); };
  const start = async (ready) => {
    await free(4310, 5439); pg('pg_ctl', '-D', path.join(live, 'db'), '-w', '-l', at('db.log'), '-o', `-p 5439 -c listen_addresses=127.0.0.1 -c unix_socket_directories= -c fsync=off`, 'start'); 
    const log = fs.openSync(at('server.log'), 'w'); const p = spawn(process.execPath, [path.join(lock, 'stay.mjs'), at('used'), at('now', 'api'), path.join(bins[0], 'pg_ctl'), path.join(live, 'db')], { cwd: HOME, env, detached: true, stdio: ['ignore', log, log] }); p.unref(); fs.writeFileSync(on, JSON.stringify({ pid: p.pid, filled: ready, server }));
    for (let i = 0; !(await answers()); i++) { if (i > 900 || p.exitCode !== null) return false; await new Promise((r) => setTimeout(r, 200)); } return true;
  };
  /** Leaves only the newest folders, and of those the ones that can still be used. */
  const few = (dir, n, usable) => fs.readdirSync(dir).map((x) => [x, fs.statSync(path.join(dir, x)).mtimeMs]).sort((a, b) => b[1] - a[1]).filter(([x], i) => i >= n || !usable(x)).forEach(([x]) => fs.rmSync(path.join(dir, x), { recursive: true, force: true }));
  const copy = (from, to) => { fs.rmSync(to, { recursive: true, force: true }); run('cp', [process.platform === 'darwin' ? '-Rc' : '-R', from, to]); };
  fs.writeFileSync(at('used'), '');
  const cannot = () => end(2, `The server did not start: ${at('server.log')}`);
  const fill = async () => {
    await stop(); fs.rmSync(live, { recursive: true, force: true }); for (const d of ['db', 'uploads', 'anchors']) fs.mkdirSync(path.join(live, d), { recursive: true, mode: 0o700 }); pg('initdb', '-D', path.join(live, 'db'), '-U', 'postgres', '-A', 'trust', '-E', 'UTF8', '--no-locale'); if (!(await start(null))) cannot();
    for (const s of ['seed', 'seed-workflows', 'seed-demo-setup']) await quiet(process.execPath, [`dist/scripts/${s}.js`], { cwd: at('now', 'api'), env });
    const script = at('now', 'api', 'src', 'scripts', 'look-members.ts'); fs.copyFileSync(path.join(lock, 'members.ts'), script); await quiet('npx', ['tsx', 'src/scripts/look-members.ts'], { cwd: at('now', 'api'), env }); fs.rmSync(script);
    await stop(); fs.mkdirSync(at('data'), { recursive: true }); copy(live, `${filled}.new`); fs.rmSync(filled, { recursive: true, force: true }); fs.renameSync(`${filled}.new`, filled);
  };
  const ready = async () => { await stop(); copy(filled, live); return start(filled); };
  if (!fs.existsSync(filled)) await fill();
  fs.utimesSync(filled, new Date(), new Date()); few(at('data'), 2, (x) => x.endsWith(day));
  const runs = fs.existsSync(on) ? JSON.parse(fs.readFileSync(on, 'utf8')) : {};
  if (!(runs.filled === filled && runs.server === server && (await answers())) && !(await ready())) { say('The new server cannot use the records of the old one, so the agency is filled again.'); await fill(); if (!(await ready())) cannot(); } say('The demonstration agency runs.');

  // The pictures of the version online, kept for the same pages, data and camera.
  const kept = at('kept', `${server}-${tree('was', 'web').slice(0, 12)}-${hash(...['camera.mjs', 'pages.mjs', 'compare.mjs'].map((f) => path.join(lock, f)))}-${path.basename(filled)}`); if (!TRY) { fs.mkdirSync(kept, { recursive: true }); fs.utimesSync(kept, new Date(), new Date()); few(at('kept'), 4, (x) => x.endsWith(day)); }
  const shots = at('shots'); fs.rmSync(shots, { recursive: true, force: true }); const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDE|ANTHROPIC)/.test(k))); const all = { ...clean, PLAYWRIGHT_FROM: `${tools}/`, PATH: `${path.join(tools, 'node_modules', '.bin')}:${process.env.PATH}` };
  await quiet(process.execPath, [path.join(lock, 'camera.mjs'), at('was', 'web', 'dist'), at('now', 'web', 'dist'), shots], { env: { ...all, LOOK_PASSWORD: env.SEED_ADMIN_PASSWORD, MEMBER_PASSWORD: createHmac('sha256', SECRET).update('demo-member-sign-in').digest('base64url').slice(0, 18), ...(TRY ? { ONLY: TRY, ALL: '1' } : { CHANGED: at('changed.txt'), KEPT: kept }) } }); say('The pictures are taken.');
  const real = fs.mkdtempSync(path.join(os.tmpdir(), 'real-')); process.on('exit', () => fs.rmSync(real, { recursive: true, force: true })); execFileSync('tar', ['x', '-C', real], { input: execFileSync('openssl', ['enc', '-d', '-aes-256-cbc', '-pbkdf2', '-in', path.join(lock, 'real.enc'), '-pass', `file:${at('real.key')}`], { maxBuffer: 1 << 28 }) });
  const book = at(TRY ? 'record-try' : 'record'); if (TRY) fs.rmSync(book, { recursive: true, force: true }); fs.mkdirSync(book, { recursive: true });
  const said = await new Promise((r) => spawn(process.execPath, [path.join(lock, 'judge.mjs'), shots, real, book], { env: all, stdio: ['ignore', 'pipe', 'inherit'] }).on('close', r).stdout.pipe(process.stdout)); say(`The pictures of the pages: ${shots}`);
  if (said !== 0) end(said ?? 2, said === 1 ? 'Nothing was pushed. Make the pages better and run this again.' : 'Nothing was pushed.'); if (TRY) end(0);
  await send(change, online, branch, true);
}

/** Seals exactly this version, pushes it, and tells GitHub to put it online. */
async function send(change, online, branch, passed) {
  let seal = ''; if (passed) { const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'seal-')), 'words'); fs.writeFileSync(f, words(online, change)); run('ssh-keygen', ['-q', '-Y', 'sign', '-f', at('seal'), '-n', 'look', f]); seal = fs.readFileSync(`${f}.sig`).toString('base64'); fs.rmSync(path.dirname(f), { recursive: true }); fs.mkdirSync(at('passed'), { recursive: true }); fs.writeFileSync(at('passed', `${change}.json`), JSON.stringify({ main: online, seal })); }
  if (process.env.HOLD) end(0, 'Passed and sealed. Nothing was pushed (HOLD).');
  run('git', ['-c', `url.git@github.com:${REPO}.pushInsteadOf=https://github.com/${REPO}`, 'push', '-q', 'origin', `${change}:refs/heads/${branch}`], { cwd: here, stdio: 'inherit' }); run('gh', ['api', '-X', 'POST', `repos/${REPO}/actions/workflows/look.yml/dispatches`, '-f', 'ref=main', '-f', `inputs[change]=${change}`, '-f', `inputs[main]=${online}`, '-f', `inputs[seal]=${seal}`]); say('Pushed. GitHub puts it on main.');
  for (let i = 0; i < 24; i++) { await new Promise((r) => setTimeout(r, 5000)); git(here, 'fetch', '-q', 'origin', 'main'); try { git(here, 'merge-base', '--is-ancestor', change, 'origin/main'); end(0, 'It is on main and live in a few minutes.'); } catch { /* not yet */ } }
  end(1, `It is not on main after two minutes. The reason stands at https://github.com/${REPO}/actions/workflows/look.yml`);
}
