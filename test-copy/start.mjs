// The test copy (README.md): starts the server, fills the empty database once with made-up people, and serves the pages and the server under one address.
// It holds no key of an outside service, so no email, text, AI or eligibility request can leave it.
import { spawn } from 'node:child_process';
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { createGzip, gunzipSync } from 'node:zlib';
import { fillConsole } from './fill-console.mjs';

const root = path.resolve(import.meta.dirname, '..'); const api = path.join(root, 'api'); const dist = path.join(root, 'web/dist');
const INNER = Number(process.env.INNER_PORT ?? 4310); const PORT = Number(process.env.PORT ?? 10000); const here = process.env.RENDER_EXTERNAL_URL ?? `http://localhost:${PORT}`;
const env = { ...process.env, PORT: String(INNER), HOST: '127.0.0.1', BETTER_AUTH_URL: here, WEB_ORIGINS: here, PUBLIC_WEB_URL: here, UPLOAD_DIR: '/tmp/uploads', ANCHOR_DIR: '/tmp/anchors', SEED_ADMIN_EMAIL: 'admin@demo.supportsync.test', SEED_AGENCY_NAME: 'Harbor Community Care (test copy)', OPERATOR_TWO_STEP: 'off', ENVIRONMENT: 'test' };
const server = spawn('node', ['dist/index.js'], { cwd: api, env, stdio: 'inherit' }); server.on('exit', (code) => process.exit(code ?? 1));

const up = () => new Promise((done) => { http.get({ host: '127.0.0.1', port: INNER, path: '/health' }, (r) => { r.resume(); done(r.statusCode === 200); }).on('error', () => done(false)); });
const run = (file) => new Promise((done) => { console.log(`test copy: ${file}`); spawn('node', [file], { cwd: api, env, stdio: 'inherit' }).on('exit', (code) => { console.log(`test copy: ${file} ended with ${code}`); done(code); }); });
let filled = false;
const consoleOnce = async (db) => { if ((await db.query(`select 1 from pc_flag where key = 'hiring_checks' and on_for_all`)).rowCount) return; await fillConsole(db, `http://127.0.0.1:${INNER}`, here, env.SEED_ADMIN_PASSWORD).catch((e) => console.error('test copy: console not filled', e)); };
(async () => {
  while (!(await up())) await new Promise((r) => setTimeout(r, 2000));
  // Once: the database is small, and the scripts beside a starting server would run it out of memory. The flag of the assessment is set last, so it says that all is filled.
  const pg = createRequire(path.join(api, 'package.json'))('pg'); const db = new pg.Client({ connectionString: env.DATABASE_URL }); await db.connect();
  const done = await db.query(`select 1 from pc_flag where key = 'own_assessment'`).then((r) => r.rowCount > 0, () => false); if (done) { await consoleOnce(db); await db.end(); filled = true; console.log('test copy: ready, filled before'); return; }
  for (const f of ['seed', 'seed-workflows', 'seed-demo-setup', 'seed-billing-demo', 'seed-care-plan-demo']) await run(`dist/scripts/${f}.js`);
  await db.query(`insert into pc_flag (key, name, type, owner_name, on_for_all, percent, created_at, created_by_name) values ('own_assessment', 'Our own assessment', 'release', 'Test copy', true, 100, now(), 'Test copy') on conflict (key) do update set on_for_all = true, percent = 100`); await consoleOnce(db); await db.end();
  filled = true; console.log('test copy: ready');
})().catch((e) => console.error('test copy: not filled', e));

const WAS = '/tmp/was/web/dist';
// Looking without a sign-in: the pages of the branch claude/members-redo with recorded answers (look/), and no server behind them. /look/refresh fetches that branch of this repository again.
const LOOK = '/tmp/look'; let looks = { sha: 'first', dist, at: path.join(root, 'test-copy/look') }; let last = 0; let state = 'ready';
async function refresh() {
  if (Date.now() - last < 60_000 || state === 'building') return state; last = Date.now(); state = 'building';
  const sh = (cmd) => new Promise((done) => { spawn('sh', ['-c', cmd], { stdio: 'inherit', env: { PATH: process.env.PATH, HOME: '/tmp', NODE_ENV: 'production', NODE_OPTIONS: '--max-old-space-size=1100' } }).on('exit', (code) => done(code === 0)); }); const to = `${LOOK}/${last}`;
  const ok = await sh(`mkdir -p ${to} && curl -fsSL https://codeload.github.com/amankumar-in/supportsync-apps/tar.gz/refs/heads/claude/members-redo | tar xz --strip-components=1 -C ${to} && ln -s ${root}/web/node_modules ${to}/web/node_modules && cd ${to}/web && node node_modules/vite/bin/vite.js build --logLevel warn`);
  if (ok) looks = { sha: String(last), dist: `${to}/web/dist`, at: `${to}/test-copy/look` }; state = ok ? `ready ${last}` : 'failed'; console.log(`test copy: look ${state}`); return state;
}
function look(req, res) {
  const to = new URL(req.url, here); const send = (code, type, body) => { res.writeHead(code, { ...QUIET, 'content-type': type, 'cache-control': 'no-store' }); res.end(body); }; const asked = to.pathname;
  if (asked === '/look/refresh') { void refresh(); return send(200, 'text/plain', state); }
  if (asked === '/look/phone') return send(200, TYPES['.html'], `<!doctype html><title>Phone</title><body style="margin:0;background:#888"><iframe title="Phone" src="${encodeURI(to.searchParams.get('to') ?? '/console/today').replace(/["<>]/g, '')}" style="width:390px;height:844px;border:0;background:#fff"></iframe>`);
  if (asked === '/look/on' || asked === '/look/off') { res.writeHead(302, { ...QUIET, location: to.searchParams.get('to')?.startsWith('/') ? to.searchParams.get('to') : '/workforce/my-file?as=care_manager', 'set-cookie': `look=${asked === '/look/on' ? 1 : 0}; Path=/; HttpOnly; Secure; SameSite=Lax` }); return res.end(); }
  if (asked === '/look/answers.json') return send(200, 'application/json', gunzipSync(readFileSync(path.join(looks.at, `answers-${/^[a-z_]+$/.exec(to.searchParams.get('as') ?? '')?.[0] ?? 'hr'}.json.gz`))));
  if (asked === '/look/stub.js') return send(200, 'text/javascript', readFileSync(path.join(looks.at, 'stub.js')));
  const file = path.join(looks.dist, path.normalize(decodeURIComponent(asked))); if (file.startsWith(looks.dist + path.sep) && existsSync(file) && statSync(file).isFile()) { res.writeHead(200, { ...QUIET, 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' }); return createReadStream(file).pipe(res); }
  if (asked.startsWith('/assets/')) return send(404, 'text/plain', '');
  return send(200, TYPES['.html'], readFileSync(path.join(looks.dist, 'index.html'), 'utf8').replace(/<head>/i, '<head><script src="/look/stub.js"></script>'));
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.wasm': 'application/wasm', '.txt': 'text/plain', '.webmanifest': 'application/manifest+json' };
/** Search engines are told to stay away on every answer. */
const QUIET = { 'x-robots-tag': 'noindex, nofollow, noarchive', 'x-content-type-options': 'nosniff', 'referrer-policy': 'strict-origin-when-cross-origin', 'x-frame-options': 'SAMEORIGIN' };
const inner = (req, headers = {}) => ({ host: '127.0.0.1', port: INNER, method: req.method, path: req.url, headers: { ...req.headers, ...headers } });
const forward = (req, res) => req.pipe(http.request(inner(req), (r) => { res.writeHead(r.statusCode ?? 502, { ...r.headers, ...QUIET }); r.pipe(res); }).on('error', () => { if (!res.headersSent) res.writeHead(502, QUIET); res.end(); }));
function page(req, res) {
  const to = new URL(req.url, here); const asked = path.normalize(decodeURIComponent(to.pathname)); const was = to.searchParams.get('web') === 'was' && existsSync(path.join(WAS, 'index.html'));
  const isFile = (at, base) => at.startsWith(base + path.sep) && existsSync(at) && statSync(at).isFile(); let file = path.join(dist, asked); let real = isFile(file, dist);
  if (!real && asked.startsWith('/assets/') && isFile(path.join(WAS, asked), WAS)) { file = path.join(WAS, asked); real = true; }
  if (!real && asked.startsWith('/assets/')) { res.writeHead(404, QUIET); res.end(); return; }
  const at = real ? file : path.join(was ? WAS : dist, 'index.html'); const type = TYPES[path.extname(at)] ?? 'application/octet-stream'; const zip = /text|json|svg|wasm/.test(type) && /gzip/.test(req.headers['accept-encoding'] ?? '');
  res.writeHead(200, { ...QUIET, 'content-type': type, 'cache-control': asked.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache', vary: 'accept-encoding', ...(zip ? { 'content-encoding': 'gzip' } : {}) });
  const read = createReadStream(at); if (zip) read.pipe(createGzip()).pipe(res); else read.pipe(res);
}

/** Somebody who is signed in here may look at the app as another made-up staff member: /test/as/supervisor. Without a sign-in it does nothing. */
const STAFF = { admin: 'admin', supervisor: 'supervisor', 'care-manager': 'care_manager', clinician: 'clinician', biller: 'billing_specialist', intake: 'intake_coordinator', privacy: 'privacy_officer' };
async function as(req, res, who) {
  const back = (to, cookies = []) => { res.writeHead(302, { ...QUIET, location: to, 'cache-control': 'no-store', ...(cookies.length ? { 'set-cookie': cookies } : {}) }); res.end(); };
  const inside = `http://127.0.0.1:${INNER}`; const mine = req.headers.cookie ? await fetch(`${inside}/api/meta`, { headers: { cookie: req.headers.cookie, origin: here } }) : null; if (!STAFF[who] || !mine?.ok) return back('/');
  const r = await fetch(`${inside}/api/auth/sign-in/email`, { method: 'POST', headers: { 'content-type': 'application/json', origin: here, 'x-forwarded-for': String(req.headers['x-forwarded-for'] ?? ''), 'user-agent': String(req.headers['user-agent'] ?? '') }, body: JSON.stringify({ email: `${STAFF[who]}@demo.supportsync.test`, password: env.SEED_ADMIN_PASSWORD }) });
  return back(r.ok ? '/o/member' : '/', r.ok ? r.headers.getSetCookie() : []);
}

http.createServer((req, res) => {
  const { pathname } = new URL(req.url, here);
  // The copy that is online stays until the server behind the new one answers.
  if (pathname === '/up') { up().then((ok) => { res.writeHead(ok ? 200 : 503, QUIET); res.end(!ok ? 'starting' : filled ? 'ready' : 'filling'); }); return; }
  if (pathname === '/robots.txt') { res.writeHead(200, { ...QUIET, 'content-type': 'text/plain' }); res.end('User-agent: *\nDisallow: /\n'); return; }
  if (pathname.startsWith('/look/') || (/(?:^|;\s*)look=1/.test(req.headers.cookie ?? '') && !pathname.startsWith('/api/'))) { try { look(req, res); } catch (e) { console.error('look', e); res.writeHead(500, QUIET); res.end(); } return; }
  if (pathname.startsWith('/test/as/') && req.method === 'GET') { as(req, res, pathname.slice(9)).catch(() => { res.writeHead(502, QUIET); res.end(); }); return; }
  if (pathname.startsWith('/api/')) forward(req, res); else page(req, res);
}).on('upgrade', (req, socket, head) => {
  const on = http.request(inner(req)); on.on('upgrade', (r, s, h) => { socket.write(`HTTP/1.1 101 Switching Protocols\r\n${Object.entries(r.headers).map(([k, v]) => `${k}: ${v}`).join('\r\n')}\r\n\r\n`); if (h.length) socket.write(h); if (head.length) s.write(head); s.pipe(socket).pipe(s); s.on('error', () => socket.destroy()); socket.on('error', () => s.destroy()); });
  on.on('error', () => socket.destroy()); on.on('response', () => socket.destroy()); on.end();
}).listen(PORT, '0.0.0.0', () => console.log(`test copy: pages on ${PORT}`));
