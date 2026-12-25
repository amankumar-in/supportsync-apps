// Opens everything that opens on a page: dialogs, side panels, menus, drop-downs, popovers and confirmations, up to three deep, takes a picture of each and closes
// it again. Nothing is saved: every request that could change something is stopped before it leaves the browser.
//   node --env-file=api/.env e2e/open-all.mjs <out folder> <path> [<path> …]      env: BASE, SIZES=web,phone  THEMES=light,dark  N=1  SHELL_TOO=1  STATE=<storage state>
// Writes <out>/opened.json: per page and size what was opened, how, its picture and what looks wrong; prints the counts.
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import fs from 'node:fs';

const [out, ...paths] = process.argv.slice(2); const base = process.env.BASE ?? 'http://localhost:5195'; const sizes = (process.env.SIZES ?? 'web,phone').split(','); const themes = (process.env.THEMES ?? 'light').split(',');
const VIEW = { web: [1440, 900], tablet: [1194, 834], upright: [834, 1194], phone: [390, 844] }; const LIMIT = Number(process.env.LIMIT ?? 120); const DEPTH = Number(process.env.DEPTH ?? 3);
fs.mkdirSync(out, { recursive: true }); const b = await chromium.launch(); const state = process.env.STATE ?? `${out}/state.json`;
if (!process.env.STATE) {
  const c = await b.newContext(); const p = await c.newPage(); await p.goto(`${base}/sign-in`); await p.getByLabel('Email', { exact: true }).fill(process.env.SEED_ADMIN_EMAIL); await p.getByLabel('Password', { exact: true }).fill(process.env.SEED_ADMIN_PASSWORD);
  await p.getByRole('button', { name: 'Sign in' }).click(); await p.waitForURL((u) => !u.pathname.startsWith('/sign-in'), { timeout: 20000 }); await p.waitForTimeout(1200); await c.storageState({ path: state }); await c.close();
}
/** Questions that are asked with POST. Everything else that is not a GET is stopped. */
const READS = /\/api\/actions\/(hold_pen|release_pen|list_|count_|was_|get_|find_|search|check_|preview|open_|read_)|\/(search|preview|query|lookup)$/;
const OVER = '.ant-modal, .ant-drawer-open .ant-drawer-content-wrapper, .ant-dropdown, .ant-select-dropdown, .ant-popover, .ant-picker-dropdown, .ant-image-preview, .dc-sheet';

/** What can be pressed in the page or in the top layer, each kind of row control once. Marks them with data-oa. */
const collect = ({ over, shell }) => {
  const seen = (e) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.pointerEvents !== 'none'; };
  const shown = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'; }; const tops = [...document.querySelectorAll(over)].filter((e) => shown(e) && !e.closest('.ant-dropdown-hidden,.ant-select-dropdown-hidden,.ant-popover-hidden')); const root = tops.at(-1) ?? (shell ? document.body : document.querySelector('#ss-main') ?? document.body);
  document.querySelectorAll('[data-oa]').forEach((e) => e.removeAttribute('data-oa')); const had = {}; const list = [];
  for (const e of root.querySelectorAll('button, [role=button], .ant-select, .ant-picker, [aria-haspopup], .ant-dropdown-trigger, [role=menuitem], summary, [role=tab]')) {
    if (!seen(e) || e.matches('[disabled],[aria-disabled=true],.ant-select-disabled,.ant-picker-disabled') || e.closest('a[href]') || e.querySelector('a[href]') || (e.closest('.ant-select, .ant-picker') && !e.matches('.ant-select, .ant-picker')) || e.closest('.ant-picker-dropdown')) continue;
    const kind = e.matches('.ant-select') ? 'drop-down' : e.matches('.ant-picker') ? 'date' : e.matches('[role=menuitem]') ? 'menu item' : e.matches('[role=tab]') ? 'tab' : 'button';
    const field = e.closest('.ant-form-item')?.querySelector('label')?.innerText; const label = (e.getAttribute('aria-label') || field || (kind === 'drop-down' ? e.querySelector('input')?.getAttribute('aria-label') : '') || e.innerText || e.title || '').trim().replace(/\s+/g, ' ').slice(0, 70);
    const row = e.closest('tr, li, [data-row-key], .ant-card-grid, .react-renderer, .ant-picker-calendar-date, [role=option], [role=row]'); const sig = row && kind !== 'menu item' ? `${kind}|${row.className.toString().replace(/\S*\d\S*/g, '')}|${e.className.toString().replace(/\S*\d\S*|css-\S+/g, '')}|${/^(more|edit|remove|open)/i.exec(label)?.[0] ?? (label.length < 18 ? label : '')}` : `${kind}|${label}`;
    if (had[sig]) continue; had[sig] = 1; e.setAttribute('data-oa', sig); list.push({ sig, kind, label: label || e.className.toString().slice(0, 40) });
  }
  return list;
};
/** The top layer, and what can be measured about it. */
const look = (over) => {
  const seen = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'; };
  const tops = [...document.querySelectorAll(over)].filter((e) => seen(e) && !e.closest('.ant-dropdown-hidden,.ant-select-dropdown-hidden,.ant-popover-hidden')); const e = tops.at(-1); if (!e) return { n: 0 };
  const kind = e.matches('.ant-modal') ? (e.matches('.ant-modal-confirm') ? 'confirmation' : 'dialog') : e.closest('.ant-drawer') ? 'side panel' : e.matches('.ant-dropdown') ? 'menu' : e.matches('.ant-select-dropdown') ? 'drop-down' : e.matches('.ant-picker-dropdown') ? 'calendar' : 'popover';
  const r = e.getBoundingClientRect(); const wrong = []; if (r.left < -1 || r.right > innerWidth + 1) wrong.push('runs off the side'); if (kind !== 'side panel' && kind !== 'dialog' && (r.bottom > innerHeight + 1 || r.top < -1)) wrong.push('runs off the bottom');
  const box = e.querySelector('.ant-modal-body, .ant-drawer-body') ?? e; if (box.scrollWidth > box.clientWidth + 2) wrong.push('scrolls sideways');
  const main = [...e.querySelectorAll('.ant-btn-primary')].filter(seen); if (main.length > 1) wrong.push(`${main.length} solid buttons`);
  const cut = [...e.querySelectorAll('button, label, .ant-select-item-option-content, .ant-dropdown-menu-title-content')].filter((x) => seen(x) && x.scrollWidth > x.clientWidth + 2 && getComputedStyle(x).overflow !== 'visible').map((x) => x.innerText.slice(0, 30)); if (cut.length) wrong.push(`cut: ${cut.slice(0, 3).join(', ')}`);
  if (innerWidth <= 600) { const small = [...e.querySelectorAll('button, .ant-select, .ant-dropdown-menu-item')].filter((x) => seen(x) && !x.matches('.ant-switch, [aria-label=Clear], .ant-picker-dropdown *') && x.getBoundingClientRect().height < 32); if (small.length) wrong.push(`small to press: ${small.slice(0, 3).map((x) => (x.innerText || x.getAttribute('aria-label') || '').slice(0, 24)).join(', ')}`); }
  if (kind === 'drop-down') { const n = e.querySelectorAll('.ant-select-item-option').length; const s = document.querySelector('.ant-select-open'); if (n > 0 && n <= 7 && s?.matches('.ant-select-show-search')) wrong.push(`search box for ${n} choices`); if (!n) wrong.push(`empty: ${e.innerText.trim().slice(0, 40)}`); }
  const copy = e.cloneNode(true); copy.querySelectorAll('[role=listbox]:not(.ant-select-item)').forEach((x) => { if (!x.querySelector('.ant-select-item')) x.remove(); }); const text = kind === 'drop-down' ? copy.textContent : e.innerText; if (/\b(undefined|null|NaN|\[object)\b/.test(text)) wrong.push('raw value in the text'); if (/[a-z]+_[a-z]+/.test(text)) wrong.push(`stored value: ${/[a-z]+_[a-z_]+/.exec(text)[0]}`);
  const title = e.querySelector('.ant-modal-title, .ant-modal-confirm-title, .ant-drawer-title, .ant-popover-title')?.innerText?.trim() ?? ''; if (['dialog', 'side panel', 'confirmation'].includes(kind) && !title) wrong.push('no title');
  const foot = [...e.querySelectorAll('.ant-modal-footer button, .ant-drawer-footer button, .ant-modal-confirm-btns button')].filter(seen).map((x) => x.innerText.trim()); return { n: tops.length, kind, title, foot, wrong, sum: `${kind}|${title}|${text.replace(/\d+/g, '#').slice(0, 160)}` };
};

const res = {}; const jobs = sizes.flatMap((size) => paths.map((path) => ({ path, size })));
const work = async () => {
  for (let j; (j = jobs.shift());) {
    const rec = { path: j.path, size: j.size, pressed: 0, opened: [], goes: [], saves: [], dead: [], errors: [] }; res[`${j.path} ${j.size}`] = rec; const key = `${j.path.replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '').slice(0, 60) || 'home'}--${j.size}`;
    const c = await b.newContext({ storageState: state, viewport: { width: VIEW[j.size][0], height: VIEW[j.size][1] }, reducedMotion: 'reduce', colorScheme: themes[0] }); await c.addInitScript((reads) => {
      localStorage.setItem('supportsync.appearance', 'system');
      // A page that is left saves in the background, past the block below: such a request is stopped before it is made.
      const ask = window.fetch.bind(window); const re = new RegExp(reads); window.fetch = (input, init) => { const url = typeof input === 'string' ? input : input.url ?? String(input); const method = (init?.method ?? input.method ?? 'GET').toUpperCase(); return init?.keepalive && method !== 'GET' && !re.test(new URL(url, location.href).pathname) ? Promise.reject(new Error('Not saved: this is a check.')) : ask(input, init); };
      navigator.sendBeacon = () => true;
    }, READS.source); const p = await c.newPage(); let stopped = 0;
    await p.route('**/api/**', (r) => { const q = r.request(); if (q.method() === 'GET' || READS.test(new URL(q.url()).pathname)) return r.continue(); stopped++; return r.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Not saved: this is a check.' }) }); });
    let cur = 'loading'; p.on('pageerror', (e) => /localStorage/.test(String(e)) || rec.errors.push(`${cur}: ${String(e).slice(0, 200)}`)); p.on('response', (r) => { if (r.status() >= 400 && r.url().includes('/api/') && r.status() !== 503) r.text().then((t) => (rec.refused ??= []).push(`${cur}: ${r.status()} ${new URL(r.url()).pathname} ${t.slice(0, 160)}`)).catch(() => {}); }); p.on('dialog', (d) => void d.accept().catch(() => {})); p.on('popup', (w) => void w.close());
    const load = async () => { await p.goto(base + j.path, { timeout: 25000 }); await p.waitForSelector('h1, [role=heading]', { timeout: 25000 }).catch(() => { rec.fail = 'The page did not come up.'; }); await p.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {}); await p.waitForFunction(() => !document.querySelector('.ant-spin-spinning,.ant-skeleton-active'), null, { timeout: 5000 }).catch(() => {}); await p.waitForTimeout(200); };
    const args = { over: OVER, shell: process.env.SHELL_TOO === '1' }; const here = () => new URL(p.url()).pathname; const seen = new Set(); let clean = true;
    const want = process.env.WANT ? JSON.parse(fs.readFileSync(process.env.WANT, 'utf8')) : null;
    // What a press did beside opening something over the page: a request, a file chooser, a download, a copy, or any change to what is on screen.
    let events = []; p.on('request', (q) => q.url().includes('/api/') && !/presence|notifications|session|heartbeat|events/.test(q.url()) && events.push('request')); p.on('filechooser', () => events.push('file chooser')); p.on('download', () => events.push('download')); p.on('popup', () => events.push('new window'));
    await p.exposeFunction('__did', (what) => events.push(what));
    await p.addInitScript(() => { window.print = () => window.__did('print'); if (navigator.clipboard) { navigator.clipboard.writeText = async () => window.__did('copy'); navigator.clipboard.write = async () => window.__did('copy'); } Element.prototype.requestFullscreen = async () => window.__did('full screen'); });
    const shot = () => p.evaluate(() => { const parts = [location.href, document.documentElement.className, document.body.className, String(scrollX), String(scrollY)];
      for (const e of document.querySelectorAll('body *')) { if (e.closest('.ant-tooltip,.ant-wave,script,style,[aria-live]')) continue; const r = e.getBoundingClientRect(); if (!r.width || !r.height || getComputedStyle(e).visibility === 'hidden') continue;
        parts.push(`${e.tagName}|${String(e.getAttribute('class') ?? '').replace(/\S*(focus|wave|hover|motion|appear|enter|leave)\S*/g, '').trim()}|${e.getAttribute('aria-expanded')}${e.getAttribute('aria-selected')}${e.getAttribute('aria-checked')}${e.getAttribute('aria-pressed')}${e.getAttribute('aria-sort')}|${e.checked ?? ''}|${e.value ?? ''}|${e.childElementCount ? '' : e.textContent}|${e.scrollTop},${e.scrollLeft}|${e.tagName === 'INPUT' && e === document.activeElement ? 'typing here' : ''}|${e.getAttribute('style') ?? ''}`); }
      return parts.join('\n'); });
    const still = async () => { for (let i = 0, was = ''; i < 12; i++) { const at = await p.evaluate((o) => JSON.stringify([...document.querySelectorAll(o)].map((e) => { const r = e.getBoundingClientRect(); return [r.x | 0, r.y | 0, r.width | 0, r.height | 0]; })), OVER); if (at === was) return; was = at; await p.waitForTimeout(120); } };
    const press = async (sig, kind) => { await p.evaluate(collect, args); const el = p.locator(`[data-oa=${JSON.stringify(sig)}]`).first(); if (!(await el.count())) return false; await el.click({ timeout: 2500, force: kind === 'drop-down' }).catch(() => el.dispatchEvent('click').catch(() => {})); await p.waitForTimeout(kind === 'menu item' ? 420 : 200); await still(); return true; };
    const reach = async (path) => { for (const s of path) if (!(await press(s.sig, s.kind)) || (await p.evaluate(look, OVER)).sum !== s.sum) return false; return true; };
    /** The page with exactly this path open. A layer that does not close, or another one than expected, starts again from a fresh page. */
    const back = async (path) => {
      if (clean) for (let i = 0; i < 4 && (await p.evaluate(look, OVER)).n; i++) { await p.keyboard.press('Escape'); await p.waitForTimeout(150); await still(); }
      if (clean && !(await p.evaluate(look, OVER)).n && (await reach(path))) return true; await load(); clean = true; return reach(path);
    };
    const walk = async (path) => {
      if (path.length >= DEPTH) return; if (!(await back(path))) return; const list = await p.evaluate(collect, args);
      let straight = 0;
      for (const t of list) {
        // A menu of values that are set at once: three of them say enough.
        if (t.kind === 'menu item' && straight >= 3 && straight === list.indexOf(t)) break;
        if (rec.pressed >= LIMIT) { rec.more = true; return; } if (/^(cancel|close|done|sign out|take over|undo|redo|bold|italic)$/i.test(t.label) || (path.length && t.kind === 'tab')) continue;
        // Set SKIP_LABELS to leave out what opens nothing: paging, column moves, number arrows, and tabs that are pictured as pages.
        if (process.env.SKIP_LABELS && (t.kind === 'tab' || new RegExp(process.env.SKIP_LABELS, 'i').test(t.label))) continue;
        const name = [...path, t].map((x) => x.label).join(' > '); if (want && !want.some((w) => w === name || w.startsWith(`${name} > `))) continue;
        if (!(await back(path))) continue; cur = name; const was = here(); const before = await p.evaluate(look, OVER); let old = ''; if (want) { await p.mouse.move(0, 0); old = await shot(); events = []; } stopped = 0; rec.pressed++; if (!(await press(t.sig, t.kind))) continue; const now = await p.evaluate(look, OVER);
        if (want && want.includes(name)) { await p.waitForTimeout(900); const changed = (await shot()) !== old; (rec.effects ??= {})[name] = here() !== was ? 'goes elsewhere' : stopped ? 'saves' : now.n && now.sum !== before.sum ? 'opens' : events.length ? [...new Set(events)].join(', ') : changed ? 'changes the page' : 'nothing'; if (rec.effects[name] === 'nothing') (rec.html ??= {})[name] = await p.locator(`[data-oa=${JSON.stringify(t.sig)}]`).first().evaluate((e) => `${e.closest('[class]')?.parentElement?.className ?? ''} :: ${e.outerHTML.slice(0, 260)}`).catch(() => '');
        if (want && want.includes(name) && rec.effects[name] === 'nothing') await p.screenshot({ path: `${out}/dead-${key}-${Object.keys(rec.effects).length}.jpg`, type: 'jpeg', quality: 60 }); }
        if (here() !== was) { rec.goes.push(`${name} -> ${here()}`); clean = false; continue; } if (stopped) { rec.saves.push(name); if (t.kind === 'menu item') straight++; if (now.kind !== 'confirmation' && now.sum === before.sum) continue; }
        if (!now.n || now.sum === before.sum) { if (!stopped) rec.dead.push(name); continue; } if (seen.has(now.sum)) continue; seen.add(now.sum);
        const pic = `${key}--${rec.opened.length + 1}`; await p.waitForTimeout(150); if (!want) for (const th of themes) { if (themes.length > 1) { await p.emulateMedia({ colorScheme: th }); await p.waitForTimeout(250); } await p.screenshot({ path: `${out}/${pic}-${th}.jpg`, type: 'jpeg', quality: 70 }); } if (themes.length > 1) await p.emulateMedia({ colorScheme: themes[0] });
        rec.opened.push({ name, kind: now.kind, title: now.title, foot: now.foot, wrong: now.wrong, pic }); if (now.kind !== 'drop-down' && now.kind !== 'calendar') { await walk([...path, { ...t, sum: now.sum }]); }
      }
    };
    try { await load(); await walk([]); } catch (e) { rec.fail = String(e).slice(0, 200); } rec.errors = [...new Set(rec.errors)]; await p.goto('about:blank').catch(() => {}); await p.waitForTimeout(300); await c.close();
    const kinds = Object.entries(rec.opened.reduce((a, x) => ({ ...a, [x.kind]: (a[x.kind] ?? 0) + 1 }), {})).map(([k, n]) => `${n} ${k}`).join(', '); console.log(`${j.path} ${j.size}: pressed ${rec.pressed}${rec.more ? '+' : ''}, opened ${rec.opened.length} (${kinds}), leaves ${rec.goes.length}, saves at once ${rec.saves.length}${rec.fail ? ` FAILED ${rec.fail}` : ''}${rec.errors.length ? ` errors ${rec.errors.length}` : ''}`); for (const x of rec.opened) if (x.wrong.length) console.log(`   ${x.pic} ${x.name}: ${x.wrong.join('; ')}`);
  }
};
await Promise.all(Array.from({ length: Number(process.env.N ?? 1) }, work)); await b.close();
const f = `${out}/opened.json`; fs.writeFileSync(f, JSON.stringify({ ...(fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : {}), ...res }, null, 1));
