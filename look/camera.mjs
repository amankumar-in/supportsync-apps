// Takes a picture of every page in two versions of the app, the one that is online and the new one, with the same data and at the same moment, and keeps those that a person can tell apart.
// Nobody hands a picture in: what is judged is always what this camera saw of the very code that goes online.
//   node look/camera.mjs <folder of the pages online> <folder of the new pages> <out>     env: LOOK_PASSWORD, MEMBER_PASSWORD, ONLY=/tasks,/  (a few pages, for a try)  ALL=1  (every page counts as changed)
import { createRequire } from 'node:module';
import fs from 'node:fs'; import http from 'node:http'; import path from 'node:path';
import { PAGES, FOUND } from './pages.mjs';
import { compare } from './compare.mjs';
const { chromium } = createRequire(process.env.PLAYWRIGHT_FROM ?? import.meta.url)('playwright');

const [was, now, out] = process.argv.slice(2); const { LOOK_PASSWORD, MEMBER_PASSWORD, ONLY, ALL } = process.env;
const SIZES = { computer: { viewport: { width: 1440, height: 900 } }, phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } };
const FRAMES = 3; // how many screens far down a long page is looked at
/** Less than this share of a picture is a word or a number that was put right, not another look. */
const SAME = 0.0005;
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json', '.wasm': 'application/wasm', '.woff2': 'font/woff2' };

const serve = (folder, port) => new Promise((ready) => { const root = path.resolve(folder); http.createServer((q, r) => {
  const at = path.join(root, path.normalize(decodeURIComponent(q.url.split('?')[0]))); const file = at.startsWith(root + path.sep) && fs.existsSync(at) && fs.statSync(at).isFile() ? at : path.join(root, 'index.html');
  r.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' }); fs.createReadStream(file).pipe(r);
}).listen(port, '127.0.0.1', ready); });
await Promise.all([serve(was, 5301), serve(now, 5302)]);
const SIDES = { was: 'http://localhost:5301', now: 'http://localhost:5302' };
fs.mkdirSync(out, { recursive: true }); const browser = await chromium.launch(); const blank = await browser.newPage();

const EMAIL = { admin: 'admin@demo.supportsync.test', care_manager: 'care_manager@demo.supportsync.test', member: 'rosa.delgado@example.test' };
const states = {};
for (const [side, base] of Object.entries(SIDES)) for (const who of Object.keys(EMAIL)) {
  const c = await browser.newContext(); const p = await c.newPage(); const member = who === 'member'; await p.goto(base + (member ? '/my/sign-in' : '/sign-in'));
  await p.getByLabel('Email', { exact: true }).fill(EMAIL[who]); await p.getByLabel('Password', { exact: true }).fill(member ? MEMBER_PASSWORD : LOOK_PASSWORD); await p.getByRole('button', { name: 'Sign in', exact: true }).click();
  await p.getByLabel('Password', { exact: true }).waitFor({ state: 'hidden', timeout: 15000 }).catch(async () => { throw new Error(`Signing in as ${who} did not work (${side}): ${(await p.innerText('body')).slice(0, 200)}`); }); await p.waitForTimeout(800); states[side + who] = await c.storageState(); await c.close();
}
const open = async (side, who, size) => { const c = await browser.newContext({ ...SIZES[size], reducedMotion: 'reduce', colorScheme: 'light', storageState: states[side + who] }); const p = await c.newPage(); p.setDefaultTimeout(20000);
  // A care plan has one writer at a time, and here two windows open it at once: each hears that it is the writer. (A request that is cut off instead makes the app say that the server is being updated.)
  await p.route('**/api/actions/hold_pen', (r) => r.fulfill({ json: { mine: true, holder: null }, headers: { 'access-control-allow-origin': SIDES[side], 'access-control-allow-credentials': 'true', 'access-control-allow-headers': r.request().headers()['access-control-request-headers'] ?? '*', 'access-control-allow-methods': 'POST' } })); return p; };
const settle = async (p) => {
  await p.waitForSelector('h1, [role=heading]', { timeout: 15000 }).catch(() => {}); await p.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
  await p.waitForFunction(() => !document.querySelector('.ant-spin-spinning, .ant-skeleton-active'), null, { timeout: 8000 }).catch(() => {}); await p.evaluate(() => document.fonts.ready); await p.waitForTimeout(400);
};
const shoot = async (p, address) => {
  await p.goto(address, { waitUntil: 'commit' }); await settle(p); const shots = [await p.screenshot()];
  for (let i = 1; i < FRAMES; i++) { const moved = await p.evaluate(() => { const a = scrollY; scrollBy(0, innerHeight - 90); return scrollY - a; }); if (moved < 150) break; await p.waitForTimeout(700); await settle(p); shots.push(await p.screenshot()); }
  return shots;
};

// The pages of the menu that the list does not know, and the record behind the first line of a list.
const pages = PAGES.filter((x) => !ONLY || ONLY.split(',').includes(x.path)); const scout = await open('now', 'admin', 'computer');
if (!ONLY) for (const from of ['/', '/admin', '/billing', '/o/member']) {
  await scout.goto(SIDES.now + from); await settle(scout); for (const more of await scout.getByRole('button', { name: 'More', exact: true }).all()) await more.click({ timeout: 1500 }).catch(() => {});
  for (const to of await scout.evaluate(() => [...document.querySelectorAll('nav a[href^="/"], #ss-main a[href^="/admin"], #ss-main a[href^="/setup"], .ant-dropdown a[href^="/"]')].map((a) => a.getAttribute('href').split('#')[0]))) if (!/\/[0-9a-f]{8}-/.test(to) && !pages.some((x) => x.path === to)) pages.push({ path: to, ...FOUND, kind: /^\/(admin|setup)/.test(to) ? 'settings-page' : FOUND.kind, who: 'admin' });
}
for (const x of pages.filter((y) => y.path.startsWith('first:'))) {
  const list = x.path.slice(6); await scout.goto(SIDES.now + list); await settle(scout); await scout.locator('tbody tr[data-row-key], tbody tr.ant-table-row').first().click({ position: { x: 180, y: 12 }, timeout: 8000 }).catch(() => {});
  await scout.waitForURL((u) => u.pathname !== list, { timeout: 8000 }).catch(() => {}); const u = new URL(scout.url()); x.address = u.pathname === list ? null : u.pathname + u.search;
}
await scout.close();

const seen = []; const jobs = pages.flatMap((x) => Object.keys(SIZES).map((size) => ({ ...x, size }))).filter((x) => x.address !== null); fs.mkdirSync(path.join(out, 'was'), { recursive: true });
/** One page in both versions at the same moment, each in a window of its own that remembers nothing. */
const pair = async (j) => {
  const at = j.address ?? j.path; const tabs = await Promise.all(['was', 'now'].map((side) => open(side, j.who, j.size)));
  try { const [old, neu] = await Promise.all([shoot(tabs[0], SIDES.was + at), shoot(tabs[1], SIDES.now + at)]); return { old, neu }; } finally { await Promise.allSettled(tabs.map((t) => t.context().close())); }
};
/** How much every view of a page differs. What differs once may only have been still loading, or a page that sometimes opens in another state. So a page that differs is taken again, up to three times,
    and a view is unchanged when one of its pictures of the version online is the same as one of the new version. A page that really changed has no such two. */
const look = async (j) => {
  const takes = []; let best = [], broken = null;
  for (let n = 0; n < 4; n++) {
    let take; try { take = await pair(j); } catch (e) { broken = String(e.message).slice(0, 200); continue; }
    takes.push(take); take.parts = [];
    for (let i = 0; i < Math.max(best.length, take.neu.length); i++) for (const t of takes) for (const [o, w] of t === take ? [[t.old[i], t.neu[i]]] : [[t.old[i], take.neu[i]], [take.old[i], t.neu[i]]]) {
      if (!w) continue; const part = o && !ALL ? (await compare(blank, o, w)).part : 1; if (t === take) take.parts[i] = part; if (!best[i] || part < best[i].part) best[i] = { old: o, neu: w, part };
    }
    if (ALL || best.every((v) => v.part <= SAME)) break;
    // Three times by as much, or twice when much of the page differs: a fourth picture would show nothing new.
    const steady = (times, by) => { const last = takes.slice(-times); return last.length === times && last.every((t) => t.parts.length === take.parts.length && t.parts.every((x, i) => Math.abs(x - take.parts[i]) < by)); };
    if (steady(3, SAME) || (take.parts.every((x) => x > 0.1) && steady(2, 0.01))) break;
  }
  return { best, broken: takes.length ? null : broken };
};
const work = async () => { for (let j; (j = jobs.shift());) {
  const { best, broken } = await look(j);
  if (broken) { seen.push({ page: j.path, who: j.who, size: j.size, view: 1, what: j.what, kind: j.kind, changed: true, broken }); continue; }
  for (const [i, v] of best.entries()) {
    const file = `${j.who}${j.path.replace(/[^a-z0-9]+/gi, '_')}_${j.size}_${i + 1}.png`; if (v.part > 0) { fs.writeFileSync(path.join(out, file), v.neu); if (v.old) fs.writeFileSync(path.join(out, 'was', file), v.old); }
    seen.push({ page: j.path, who: j.who, size: j.size, view: i + 1, what: j.what, kind: j.kind, file, changed: v.part > SAME, part: +v.part.toFixed(5) });
  }
} };
await Promise.all(Array.from({ length: 4 }, work)); await browser.close();
seen.sort((a, b) => b.part - a.part); fs.writeFileSync(path.join(out, 'seen.json'), JSON.stringify(seen, null, 1));
console.log(`${seen.length} views of ${pages.length} pages, ${seen.filter((x) => x.changed).length} look different`); for (const x of seen.filter((y) => y.part > 0 || y.broken)) console.log(`  ${x.page} ${x.who} ${x.size} ${x.view}: ${x.broken ?? x.part}`);
process.exit(0);
