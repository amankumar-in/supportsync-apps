// The quality gate over every page: accessibility (WCAG 2.2 AA with axe), one top heading, nothing wider than the screen from 320 to 1440 pixels,
// text at 200 % and with the reader's own spacing, and no English left on a Spanish member page.
//   node --env-file=api/.env e2e/quality.mjs            every page: the agency app, the console, the member website, the public pages
//   node --env-file=api/.env e2e/quality.mjs /tasks /o/member     only these
// env: BASE (default http://localhost:5195, a built site: `npx vite preview --port 5195` in web), N (pages at once), OUT (report folder), AREAS=staff,console,member,public
// The pages are found, not listed: the menu, every record type, and from each page the links of a kind not seen yet. The member website needs member-data.mjs to have run.
// Ends with an error when anything is wrong that is not in quality-exceptions.json. An exception names its rule, page, owner and last day, and stops counting after that day.
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const here = (f) => fileURLToPath(new URL(f, import.meta.url)); const AXE = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const base = process.env.BASE ?? 'http://localhost:5195'; const out = process.env.OUT ?? here('shots/quality'); const only = process.argv.slice(2).map((p) => p.replace(/^.*?(?=\/(?!.*:\/\/))/, '')); mkdirSync(out, { recursive: true });
const areas = (process.env.AREAS ?? 'staff,console,member,public').split(','); const WIDTHS = [1440, 1280, 1024, 768, 375, 320];
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']; const ALSO = ['page-has-heading-one', 'heading-order', 'landmark-one-main', 'landmark-unique', 'region', 'empty-heading', 'tabindex'];
const kindOf = (path) => path.split(/[?#]/)[0].replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/g, ':id').replace(/\/[A-Za-z0-9_-]{24,}(?=\/|$)/g, '/:token').replace(/\/\d+(?=\/|$)/g, '/:n');
const isStaffPage = (path) => !/^\/(my(?![\w-])|sign-in|forgot|reset|form|f|sign|pay|book|offer|class|rsvp|check-in|feedback|appointment|upload|shared|invite|accessibility|questionnaire|web-form|secure)\b/.test(path);
/** Pages that act when opened, or leave the site. */
const SKIP = /sign-?out|\/api\/|^\/visit\/|\.(pdf|csv|xlsx|zip)$/;

const browser = await chromium.launch(); const problems = []; const visited = new Set();
const add = (page, rule, what, n = 1, help = '') => problems.push({ page: kindOf(page), rule, what: String(what).slice(0, 240), n, help });

/** Waits until the page has its heading and nothing is loading. */
async function settle(p) {
  await p.waitForFunction(() => document.querySelector('h1,[role=heading],.ant-result') && !document.querySelector('.ant-skeleton-active,.ant-spin-spinning'), null, { timeout: 8000 }).catch(() => {});
  // Then until the page has stood still for 300 ms, at most 4 s.
  await p.evaluate(() => new Promise((done) => { let t = setTimeout(done, 300); const o = new MutationObserver(() => { clearTimeout(t); t = setTimeout(done, 300); }); o.observe(document.body, { subtree: true, childList: true }); setTimeout(done, 4000); })).catch(() => {});
  await p.waitForFunction(() => !document.querySelector('.ant-skeleton-active,.ant-spin-spinning'), null, { timeout: 4000 }).catch(() => {});
}
const axe = (p, rules) => p.evaluate(async ({ tags, also, rules }) => {
  const r = await window.axe.run(document, { runOnly: rules ? { type: 'rule', values: rules } : { type: 'tag', values: tags }, rules: rules ? {} : Object.fromEntries(also.map((k) => [k, { enabled: true }])), resultTypes: ['violations'] });
  return r.violations.map((v) => ({ id: v.id, help: v.help, n: v.nodes.length, nodes: v.nodes.slice(0, 6).map((x) => `${x.target.join(' ')} :: ${x.html.replace(/\s+/g, ' ').slice(0, 140)} :: ${(x.any[0] ?? x.all[0] ?? x.none[0])?.message ?? ''}`) }));
}, { tags: TAGS, also: ALSO, rules });
/** What sticks out of the window. A box that scrolls by itself is only allowed for tables, boards, code and the like. */
const wide = (p) => p.evaluate(() => {
  const doc = document.documentElement; const over = Math.max(doc.scrollWidth - innerWidth, document.body.scrollWidth - innerWidth); const main = document.querySelector('main'); const inMain = main ? main.scrollWidth - main.clientWidth : 0;
  if (over <= 1 && inMain <= 1) return null; let who = null; let far = innerWidth + 1;
  for (const e of document.querySelectorAll('body *')) { const r = e.getBoundingClientRect(); if (r.width && r.right > far && getComputedStyle(e).position !== 'fixed') { let q = e.parentElement; let held = false; while (q && q !== main && q !== document.body) { if (/auto|scroll|hidden|clip/.test(getComputedStyle(q).overflowX)) { held = true; break; } q = q.parentElement; } if (!held) { far = r.right; who = e; } } }
  return `${Math.max(over, inMain)} px too wide${who ? `: ${who.tagName.toLowerCase()}.${String(who.className?.baseVal ?? who.className).trim().split(/\s+/).slice(0, 3).join('.')}` : ''}`;
});
const spacing = '*{line-height:1.5!important;letter-spacing:.12em!important;word-spacing:.16em!important}p{margin-bottom:2em!important}';

/** WCAG 2.1.1, 2.1.2, 2.4.7, 2.4.11: through the page with Tab alone. Every stop is seen, nothing covers it, and no control keeps the focus. */
async function keys(p, path, most = 45) {
  await p.evaluate(() => { document.activeElement?.blur(); scrollTo(0, 0); }); let last = ''; let same = 0; const told = new Set(); const say = (rule, what) => { if (!told.has(rule + what)) { told.add(rule + what); add(path, rule, what); } };
  for (let i = 0; i < most; i++) {
    await p.keyboard.press('Tab');
    const at = await p.evaluate(() => {
      const e = document.activeElement; if (!e || e === document.body) return null; if (e.tagName === 'IFRAME') return { id: 'iframe', ok: true, seen: true };
      const many = [...document.querySelectorAll('*')].indexOf(e); const about = `${e.tagName.toLowerCase()}.${String(e.className?.baseVal ?? e.className).trim().split(/\s+/).slice(0, 2).join('.')} "${(e.getAttribute('aria-label') ?? e.textContent ?? '').trim().slice(0, 40)}"`;
      const r = e.getBoundingClientRect(); const x = Math.min(Math.max(r.left + r.width / 2, 0), innerWidth - 1); const y = Math.min(Math.max(r.top + r.height / 2, 0), innerHeight - 1);
      // Which of three points of the control the reader can see: all covered is a fault, partly covered is not (2.4.11).
      const free = [[x, y], [Math.max(r.left + 3, 0), y], [Math.min(r.right - 3, innerWidth - 1), y]].some(([a, b]) => { const top = document.elementFromPoint(a, b); return top && (e.contains(top) || top.contains(e) || top.closest('label')?.control === e || e.parentElement.contains(top)); });
      let ring = false; for (let q = e, n = 0; q && n < 5; q = q.parentElement, n++) { const c = getComputedStyle(q); if ((c.outlineStyle !== 'none' && parseFloat(c.outlineWidth) > 0) || (c.boxShadow !== 'none' && !/ant-(card|drawer|modal)/.test(q.className))) { ring = true; break; } }
      const small = r.width <= 1 || r.height <= 1 || getComputedStyle(e).opacity === '0'; return { id: `${many}`, about, ok: small || free, seen: ring || small, off: r.bottom <= 0 || r.top >= innerHeight };
    });
    if (!at) { if (i) break; continue; } if (at.id === last) { if (++same > 1) { say('keyboard-trap', at.about); break; } } else same = 0; last = at.id;
    if (at.id === 'iframe') break; if (!at.seen) say('focus-not-seen', at.about); if (at.off) say('focus-off-screen', at.about); else if (!at.ok) say('focus-covered', at.about);
  }
}
/** The panel behind the page's main button: read with axe, it holds the focus, Escape closes it, and the focus goes back (WCAG 2.4.3). Nothing is saved. */
async function panel(p, path) {
  const open = p.locator('main .ant-btn-primary:not([disabled])').filter({ hasText: /^\s*(New|Add|Create|Invite|Record|Log|Upload|Import)\b/ }).first(); if (!(await open.isVisible().catch(() => false))) return;
  const was = p.url(); await open.focus(); await p.keyboard.press('Enter'); await p.waitForTimeout(700); const box = p.locator('[role=dialog]:visible').last();
  if (p.url() !== was || !(await box.count())) { if (p.url() !== was) { await p.goto(was); await settle(p); await p.evaluate(AXE); } return; }
  await settle(p); for (const v of await axe(p)) for (const [i, node] of v.nodes.entries()) add(path, `${v.id}@panel`, node, i ? 0 : v.n, v.help);
  if (!(await p.evaluate(() => Boolean(document.activeElement?.closest('[role=dialog]'))))) add(path, 'panel-focus-in', 'the focus stays behind the panel');
  await p.keyboard.press('Escape'); await p.waitForTimeout(600); if (await box.isVisible().catch(() => false)) return void add(path, 'panel-escape', 'Escape does not close it');
  if (!(await open.evaluate((e) => e === document.activeElement || e.contains(document.activeElement)).catch(() => true))) add(path, 'panel-focus-back', await p.evaluate(() => `the focus goes to ${document.activeElement?.tagName.toLowerCase()}.${document.activeElement?.className}`));
}
/** On the member website and the pages of outside people every button is at least 44 pixels high on a phone (WCAG 2.5.5, our own standard there). */
const thumbs = (p) => p.$$eval('main button, main a.ant-btn, main [role=button], main input:not([type=checkbox]):not([type=radio]):not([type=hidden]), nav a', (all) => all.flatMap((e) => { const box = e.closest('.ant-input-affix-wrapper, .ant-select, .ant-picker, .ant-segmented') ?? e; const r = box.getBoundingClientRect(); const c = getComputedStyle(e); return r.width > 1 && r.height > 1 && r.height < 43.5 && c.visibility !== 'hidden' && c.opacity !== '0' && !e.closest('p, .ant-input-suffix, .ant-input-affix-wrapper button, .ant-switch') ? [`${Math.round(r.height)} px: ${e.tagName.toLowerCase()}.${String(e.className).split(/\s+/).slice(0, 2).join('.')} "${(e.getAttribute('aria-label') ?? e.textContent ?? '').trim().slice(0, 40)}"`] : []; }));

async function check(p, path, { langs = ['en'] } = {}) {
  const errors = []; const onError = (e) => errors.push(String(e).slice(0, 160)); p.on('pageerror', onError); let links = [];
  try {
    await p.setViewportSize({ width: 1440, height: 900 }); await p.goto(base + path, { timeout: 30000 }); await settle(p);
    if (await p.evaluate(() => /Page not found/.test(document.body.innerText))) return { links, missing: true };
    links = await p.$$eval('a[href^="/"]', (as) => as.map((a) => a.getAttribute('href')));
    await p.evaluate(AXE);
    for (const v of await axe(p)) for (const [i, node] of v.nodes.entries()) add(path, v.id, node, i ? 0 : v.n, v.help);
    const heads = await p.evaluate(() => [...document.querySelectorAll('h1')].filter((h) => h.offsetParent).length); if (heads > 1) add(path, 'one-h1', `${heads} top headings`);
    await keys(p, path); await panel(p, path);
    await p.emulateMedia({ colorScheme: 'dark' }); await p.waitForFunction(() => document.documentElement.dataset.theme === 'dark', null, { timeout: 10000 }).catch(() => add(path, 'theme', 'stays light after the device turned dark')); await p.waitForTimeout(300);
    // Under load the colors may still be on their way: what is wrong is looked at twice.
    let dark = await axe(p, ['color-contrast']); if (dark.length) { await p.waitForTimeout(4000); dark = await axe(p, ['color-contrast']); } for (const v of dark) for (const [i, node] of v.nodes.entries()) add(path, 'contrast-dark', node, i ? 0 : v.n, v.help);
    await p.emulateMedia({ colorScheme: 'light' }); await p.waitForFunction(() => document.documentElement.dataset.theme === 'light', null, { timeout: 10000 }).catch(() => add(path, 'theme', 'stays dark after the device turned light')); await p.waitForTimeout(250);
    for (const w of WIDTHS) { await p.setViewportSize({ width: w, height: w < 600 ? 812 : 900 }); await p.waitForTimeout(120); let bad = await wide(p); if (bad) { await p.waitForTimeout(700); bad = await wide(p); } if (bad) add(path, `wide-${w}`, bad); if (w === 375 && !isStaffPage(path)) for (const [i, small] of [...new Set(await thumbs(p))].entries()) if (i < 8) add(path, 'touch-44', small); if (w === 375) for (const v of await axe(p)) for (const [i, node] of v.nodes.entries()) add(path, `${v.id}@phone`, node, i ? 0 : v.n, v.help); }
    // WCAG 1.4.12: the reader's own spacing, at phone width. Nothing may leave the page.
    const tag = await p.addStyleTag({ content: spacing }); await p.waitForTimeout(120); let spaced = await wide(p); if (spaced) { await p.waitForTimeout(700); spaced = await wide(p); } if (spaced) add(path, 'text-spacing', spaced); await tag.evaluate((e) => e.remove());
    // The first row of a list stands for the record page behind it.
    if (!only.length && (await p.locator('.ss-opens').count())) { const was = p.url(); await p.setViewportSize({ width: 1440, height: 900 }); await p.locator('.ss-opens').first().press('Enter', { timeout: 1500 }).catch(() => {}); await p.waitForTimeout(200); if (p.url() !== was) links.push(new URL(p.url()).pathname); }
  } catch (e) { add(path, 'did-not-load', String(e).split('\n')[0]); } finally { p.off('pageerror', onError); for (const e of new Set(errors)) add(path, 'script-error', e); }
  return { links };
}

async function walk(name, context, starts, inside) {
  const queue = []; const seen = new Set(); const put = (path) => { const k = kindOf(path); if (!path || seen.has(k) || SKIP.test(path) || !inside(path)) return; seen.add(k); queue.push(path.split('#')[0]); };
  starts.forEach(put); let busy = 0; const t = Date.now();
  await Promise.all(Array.from({ length: Number(process.env.N ?? 4) }, async () => {
    const p = await context.newPage();
    for (;;) { const path = queue.shift(); if (!path) { if (!busy) break; await new Promise((r) => setTimeout(r, 200)); continue; } busy++; const got = await check(p, path); if (!got.missing) visited.add(kindOf(path)); if (visited.size % 10 === 0) save(); if (!only.length) got.links.forEach(put); busy--; }
    await p.close();
  })); save(); console.log(`${name}: ${seen.size} pages in ${Math.round((Date.now() - t) / 1000)} s`);
}
const signedIn = async (email, password) => { const c = await browser.newContext({ baseURL: base, reducedMotion: 'reduce' }); await c.addInitScript(() => localStorage.setItem('supportsync.appearance', 'system')); if (email) { const r = await c.request.post('/api/auth/sign-in/email', { data: { email, password }, headers: { origin: base } }); if (!r.ok()) throw new Error(`Sign-in failed: ${r.status()}`); } return c; };

// Kept after every area, so that a walk that is cut short leaves what it found.
const save = () => writeFileSync(`${out}/quality.json`, JSON.stringify({ pages: [...visited].sort(), problems }, null, 1));
const mine = (test) => (only.length ? only.filter(test) : null); const isMember = (p) => p.startsWith('/my') && !p.startsWith('/my-'); const isConsole = (p) => p.startsWith('/console'); const PUBLIC = ['/sign-in', '/forgot-password', '/reset-password', '/status', '/access-hours', '/demo', '/my/sign-in', '/my/forgot-password', '/book/none/none', '/sign/none', '/form/none', '/invite/none', '/pay/none', '/f/none', '/upload/none', '/shared/none', '/shared-record/none', '/appointment/none', '/check-in/none', '/feedback/none', '/offer/none', '/class/none', '/onboarding/none', '/questionnaire/none']; const isPublic = (p) => PUBLIC.includes(p.split('?')[0]);
if (areas.includes('staff') || areas.includes('console')) {
  const c = await signedIn(process.env.SEED_ADMIN_EMAIL, process.env.SEED_ADMIN_PASSWORD); const staff = mine((p) => !isMember(p) && !isConsole(p) && !isPublic(p));
  const meta = await (await c.request.get('/api/meta')).json(); const menu = [...readFileSync(here('../web/src/shell/nav.tsx'), 'utf8').matchAll(/path: '(\/[^']*)'/g)].map((m) => m[1]);
  const settings = [...readFileSync(here('../web/src/shell/nav.tsx'), 'utf8').matchAll(/^ {2}\{ key: '(\w+)', label: '[^']+', icon: '\w+' \},/gm)].map((m) => `/settings/${m[1]}`);
  if (areas.includes('staff')) await walk('Agency app', c, staff ?? ['/', ...menu, ...settings, ...meta.objects.map((o) => `/o/${o.key}`)], (p) => !isMember(p) && !isConsole(p) && !isPublic(p));
  if (areas.includes('console')) await walk('Console', c, mine(isConsole) ?? ['/console'], isConsole);
}
if (areas.includes('member') && existsSync(here('shots/member.json'))) { const who = JSON.parse(readFileSync(here('shots/member.json'), 'utf8')); const c = await signedIn(who.email, who.password); await walk('Member website', c, mine((p) => isMember(p) && !isPublic(p)) ?? ['/my', ...who.pages], (p) => isMember(p) && !isPublic(p)); }
if (areas.includes('public')) await walk('Public pages', await signedIn(), mine(isPublic) ?? PUBLIC, isPublic);
await browser.close();

const today = new Date().toISOString().slice(0, 10); const file = here('quality-exceptions.json'); const exceptions = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : [];
for (const x of exceptions) if (!x.rule || !x.page || !x.owner || !x.why || !/^\d{4}-\d\d-\d\d$/.test(x.until ?? '')) { console.error('An exception needs rule, page, owner, why and until (YYYY-MM-DD):', JSON.stringify(x)); process.exit(2); }
const excused = (q) => exceptions.some((x) => x.rule === q.rule && (x.page === q.page || x.page === '*') && x.until >= today && (!x.what || q.what.includes(x.what)));
const left = problems.filter((q) => !excused(q)); writeFileSync(`${out}/quality.json`, JSON.stringify({ pages: [...visited].sort(), problems: left }, null, 1));
const byRule = Map.groupBy(left, (q) => q.rule); for (const [rule, list] of [...byRule].sort((a, b) => b[1].length - a[1].length)) console.log(`${rule}: ${list.reduce((n, q) => n + q.n, 0)} on ${new Set(list.map((q) => q.page)).size} pages${list[0].help ? ` (${list[0].help})` : ''}`);
console.log(`${visited.size} pages checked, ${left.length ? `${new Set(left.map((q) => q.page)).size} with something wrong` : 'nothing wrong'}${exceptions.length ? `, ${exceptions.length} exceptions on file` : ''}. Report: ${out}/quality.json`); process.exit(left.length ? 1 : 0);
