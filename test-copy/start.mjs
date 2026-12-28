// The test copy (README.md): starts the server, fills the empty database once with made-up people, and serves the pages and the server under one address.
// It holds no key of an outside service, so no email, text, AI or eligibility request can leave it.
import { spawn } from 'node:child_process';
import { createReadStream, existsSync, statSync } from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { createGzip } from 'node:zlib';

const root = path.resolve(import.meta.dirname, '..'); const api = path.join(root, 'api'); const dist = path.join(root, 'web/dist');
const INNER = Number(process.env.INNER_PORT ?? 4310); const PORT = Number(process.env.PORT ?? 10000); const here = process.env.RENDER_EXTERNAL_URL ?? `http://localhost:${PORT}`;
const env = { ...process.env, PORT: String(INNER), HOST: '127.0.0.1', BETTER_AUTH_URL: here, WEB_ORIGINS: here, PUBLIC_WEB_URL: here, UPLOAD_DIR: '/tmp/uploads', ANCHOR_DIR: '/tmp/anchors', SEED_ADMIN_EMAIL: 'admin@demo.supportsync.test', SEED_AGENCY_NAME: 'Harbor Community Care (test copy)' };
const server = spawn('node', ['dist/index.js'], { cwd: api, env, stdio: 'inherit' }); server.on('exit', (code) => process.exit(code ?? 1));

const up = () => new Promise((done) => { http.get({ host: '127.0.0.1', port: INNER, path: '/health' }, (r) => { r.resume(); done(r.statusCode === 200); }).on('error', () => done(false)); });
const run = (file) => new Promise((done) => { console.log(`test copy: ${file}`); spawn('node', [file], { cwd: api, env, stdio: 'inherit' }).on('exit', (code) => { console.log(`test copy: ${file} ended with ${code}`); done(code); }); });
let filled = false;
(async () => {
  while (!(await up())) await new Promise((r) => setTimeout(r, 2000));
  // Once: the database is small, and the scripts beside a starting server would run it out of memory. The flag of the assessment is set last, so it says that all is filled.
  const pg = createRequire(path.join(api, 'package.json'))('pg'); const db = new pg.Client({ connectionString: env.DATABASE_URL }); await db.connect();
  const done = await db.query(`select 1 from pc_flag where key = 'own_assessment'`).then((r) => r.rowCount > 0, () => false); if (done) { await db.end(); filled = true; console.log('test copy: ready, filled before'); return; }
  for (const f of ['seed', 'seed-workflows', 'seed-demo-setup', 'seed-billing-demo', 'seed-care-plan-demo']) await run(`dist/scripts/${f}.js`);
  await db.query(`insert into pc_flag (key, name, type, owner_name, on_for_all, percent, created_at, created_by_name) values ('own_assessment', 'Our own assessment', 'release', 'Test copy', true, 100, now(), 'Test copy') on conflict (key) do update set on_for_all = true, percent = 100`); await db.end();
  filled = true; console.log('test copy: ready');
})().catch((e) => console.error('test copy: not filled', e));

// The pages of the version that is online, built here beside the new ones to compare the two: any address with ?web=was opens in that version.
const WAS = '/tmp/was/web/dist';
(async () => {
  while (!filled) await new Promise((r) => setTimeout(r, 2000));
  const sh = (cmd) => new Promise((done) => { spawn('sh', ['-c', cmd], { stdio: 'inherit', env: { ...process.env, NODE_ENV: 'production' } }).on('exit', (code) => done(code === 0)); });
  const ok = await sh(`rm -rf /tmp/was && mkdir -p /tmp/was && curl -fsSL https://codeload.github.com/amankumar-in/supportsync-apps/tar.gz/refs/heads/main | tar xz --strip-components=1 -C /tmp/was && ln -s ${root}/web/node_modules /tmp/was/web/node_modules && cd /tmp/was/web && node node_modules/vite/bin/vite.js build --logLevel warn`);
  console.log(`test copy: the version online is ${ok ? 'built' : 'not built'}`);
})();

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
  if (pathname.startsWith('/test/as/') && req.method === 'GET') { as(req, res, pathname.slice(9)).catch(() => { res.writeHead(502, QUIET); res.end(); }); return; }
  if (pathname.startsWith('/api/')) forward(req, res); else page(req, res);
}).on('upgrade', (req, socket, head) => {
  const on = http.request(inner(req)); on.on('upgrade', (r, s, h) => { socket.write(`HTTP/1.1 101 Switching Protocols\r\n${Object.entries(r.headers).map(([k, v]) => `${k}: ${v}`).join('\r\n')}\r\n\r\n`); if (h.length) socket.write(h); if (head.length) s.write(head); s.pipe(socket).pipe(s); s.on('error', () => socket.destroy()); socket.on('error', () => s.destroy()); });
  on.on('error', () => socket.destroy()); on.on('response', () => socket.destroy()); on.end();
}).listen(PORT, '0.0.0.0', () => console.log(`test copy: pages on ${PORT}`));
