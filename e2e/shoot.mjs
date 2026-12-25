// Takes a picture of every page and tab of the app as the role that uses it, at desktop and phone width, and lists what did not
// open, showed an error, ran off the side or was empty. Run against the demo copy (scripts/demo.sh).
//   node e2e/shoot.mjs <screens.csv> <out folder>      env: BASE, PASSWORD, N (tabs at once), ONLY=<regex of addresses>
import fs from 'node:fs';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const [screens, out] = process.argv.slice(2);
const base = process.env.BASE ?? 'http://localhost:5183'; const password = process.env.PASSWORD ?? 'Harbor-demo-lamp-2026';
const N = Number(process.env.N ?? 3); const only = process.env.ONLY ? new RegExp(process.env.ONLY) : null; const skip = process.env.SKIP ? new RegExp(process.env.SKIP) : null;
// The agency's own zone: a browser elsewhere gets a time zone bar that nobody working there would see.
const ZONE = 'America/Los_Angeles';
const SIZES = { desktop: [1440, 900], phone: [390, 844] };
const DARK = /^\/(|inbox|tasks|calendar|o\/member(\/:id)?|referrals|billing|billing\/claims|reports|admin)$/;

const csv = (text) => { const rows = []; let row = [], cell = '', q = false; for (let i = 0; i < text.length; i++) { const c = text[i]; if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; } else if (c === '"') q = true; else if (c === ',') { row.push(cell); cell = ''; } else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; } else if (c !== '\r') cell += c; } if (cell || row.length) { row.push(cell); rows.push(row); } const [head, ...rest] = rows; return rest.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? '']))); };
const quote = (v) => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
const slug = (s) => s.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase().slice(0, 70) || 'home';

const places = csv(fs.readFileSync(screens, 'utf8')).filter((r) => ['page', 'page of one record or step', 'tab', 'record type: list', 'record type: record'].includes(r.kind) && r.where_now.startsWith('/'));
const ROLES = [[/^admin|^operator|^hr|^everybody|^staff/, 'admin'], [/^biller/, 'billing'], [/^care manager/, 'care_manager'], [/^nurse/, 'nurse'], [/^clinician/, 'clinician'], [/^prescriber/, 'prescriber'], [/^grants/, 'grants'], [/^supervisor/, 'supervisor'], [/^privacy|^compliance/, 'privacy'], [/^community/, 'outreach'], [/^intake|^front desk/, 'intake'], [/^director/, 'director']];
const pages = new Map();
for (const p of places) { const at = p.where_now.split(/[?\s]/)[0]; if ((only && !only.test(at)) || skip?.test(at)) continue; const had = pages.get(at) ?? { ids: [], role: ROLES.find(([re]) => re.test(p.who.toLowerCase()))?.[1] ?? 'admin', name: p.name, outside: /^\/(my|shared|secure|sign|upload|book|appointment|visit|check-in|referral-status|rsvp|feedback|offer|class|referral|partner|pay|onboarding|questionnaire|f|form|web-form|invite|connect)(\/|$)/.test(at) }; had.ids.push(p.id); pages.set(at, had); }

const browser = await chromium.launch(); const states = {};
let signing = Promise.resolve();
async function signIn(role) {
  // One at a time, and again after a pause when the app says too many sign-ins came from one place.
  for (let tries = 0; ; tries++) {
    const c = await browser.newContext({ timezoneId: ZONE }); const p = await c.newPage();
    try { await p.goto(`${base}/sign-in`); await p.getByLabel('Email', { exact: true }).fill(`${role}@harbor.example.test`); await p.getByLabel('Password', { exact: true }).fill(password); await p.getByRole('button', { name: 'Sign in' }).click(); await p.waitForURL((u) => !u.pathname.startsWith('/sign-in'), { timeout: 15000 }); await p.waitForTimeout(1500); return await c.storageState(); }
    catch (e) { if (tries >= 8) throw e; await new Promise((r) => setTimeout(r, 20000)); }
    finally { await c.close(); }
  }
}
const state = (role) => (states[role] ??= (signing = signing.catch(() => {}).then(() => signIn(role))));
const rows = []; const faults = []; const links = new Set(); const skipped = [];
const ready = async (p) => { await p.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {}); await p.waitForFunction(() => !document.querySelector('.ant-spin-spinning,.ant-skeleton-active'), null, { timeout: 8000 }).catch(() => {}); await p.waitForFunction(() => document.querySelector('#ss-main, main')?.innerText.trim(), null, { timeout: 8000 }).catch(() => {}); await p.waitForTimeout(350); };
const read = (p) => p.evaluate(() => {
  const main = document.querySelector('#ss-main, main') ?? document.body; const text = main.innerText.trim();
  const none = [...main.querySelectorAll('.ant-empty-description, .ant-table-placeholder, .ss-empty')].find((e) => e.offsetParent && /^No /.test(e.innerText.trim()));
  return { none: none?.innerText.trim().split('\n')[0] ?? '', text: text.slice(0, 4000), tall: Math.max(document.documentElement.scrollHeight, main.scrollHeight + (main.getBoundingClientRect().top | 0)), wide: Math.max(document.documentElement.scrollWidth - innerWidth, main.scrollWidth - main.clientWidth), links: [...document.querySelectorAll('a[href^="/"]')].map((a) => a.getAttribute('href').split(/[?#]/)[0]), tabs: [...main.querySelectorAll('[role=tab]')].filter((t) => t.offsetParent).map((t) => ({ name: t.innerText.trim().replace(/\s+/g, ' '), on: t.getAttribute('aria-selected') === 'true' })), title: document.title };
});
async function picture(p, job, what, size, theme, refused) {
  const seen = await read(p); seen.links.forEach((l) => links.add(l));
  const [w, h] = SIZES[size]; const tall = Math.min(Math.max(seen.tall, h), 6000);
  if (tall > h) { await p.setViewportSize({ width: w, height: tall }); await p.waitForTimeout(250); }
  const folder = slug(job.path.split('/')[1] === 'o' ? job.path.split('/')[2] ?? 'records' : job.path.split('/')[1] || 'home');
  const file = `${folder}/${slug(`${job.template}-${what === 'page' ? '' : what}`)}--${job.role}--${size}${theme === 'dark' ? '-dark' : ''}.jpg`;
  fs.mkdirSync(`${out}/${folder}`, { recursive: true }); await p.screenshot({ path: `${out}/${file}`, type: 'jpeg', quality: 65 });
  if (tall > h) await p.setViewportSize({ width: w, height: h });
  rows.push([job.ids.join(' '), job.path, job.role, what, size, theme, file]);
  const fault = (kind, says) => faults.push([job.ids[0], job.path, job.role, size, what, kind, says, file]);
  const bad = /Page not found|This page was not found|Something went wrong|could not be loaded|did not load|You do not have access|Not allowed/i.exec(seen.text); if (bad) fault('error on the page', bad[0]);
  if (!seen.text) fault('empty', 'Nothing shows in the page.');
  if (seen.wide > 3) fault('cut off', `Scrolls sideways by ${seen.wide} px.`);
  const raw = /\b(undefined|NaN|\[object Object\]|Invalid Date)\b/.exec(seen.text); if (raw) fault('raw value', raw[0]);
  if (seen.none && theme === 'light' && size === 'desktop') fault('empty list', seen.none);
  for (const r of refused.splice(0)) fault('request refused', r);
  return seen;
}
async function shoot(job, size, theme) {
  const [w, h] = SIZES[size]; const c = await browser.newContext({ timezoneId: ZONE, storageState: await state(job.role), viewport: { width: w, height: h }, colorScheme: theme, reducedMotion: 'reduce', ...(size === 'phone' ? { hasTouch: true, isMobile: true } : {}) });
  const p = await c.newPage(); const refused = [];
  p.on('pageerror', (e) => refused.push(`page error: ${String(e).slice(0, 200)}`));
  p.on('response', (r) => { if (r.status() >= 400 && r.url().includes('/api/')) refused.push(`${r.status()} ${r.request().method()} ${new URL(r.url()).pathname.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, ':id')}`); });
  try {
    await p.goto(base + job.path, { timeout: 30000 }); await ready(p);
    const seen = await picture(p, job, 'page', size, theme, refused);
    if (theme === 'light') for (let i = 0; i < seen.tabs.length && i < 20; i++) {
      if (seen.tabs[i].on || !seen.tabs[i].name) continue;
      const tab = p.locator('#ss-main [role=tab]:visible, main [role=tab]:visible').filter({ hasText: seen.tabs[i].name }).first();
      if (!(await tab.count())) continue; await tab.click({ timeout: 3000 }).catch(() => {}); await ready(p);
      await picture(p, job, `tab ${seen.tabs[i].name}`, size, theme, refused);
    }
  } catch (e) { faults.push([job.ids[0], job.path, job.role, size, 'page', 'does not open', String(e).split('\n')[0].slice(0, 200), '']); }
  await c.close();
}
async function run(jobs) {
  const list = jobs.flatMap((j) => [[j, 'desktop', 'light'], [j, 'phone', 'light'], ...(DARK.test(j.template) ? [[j, 'desktop', 'dark']] : [])]);
  let done = 0;
  await Promise.all(Array.from({ length: N }, async () => { for (let x; (x = list.shift());) { await shoot(...x); if (++done % 50 === 0) { console.log(`${done} done, ${list.length} left`); write(); } } }));
}
function write() {
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(`${out}/index.csv`, [['screen_ids', 'address', 'role', 'what is open', 'size', 'theme', 'file'], ...rows].map((r) => r.map(quote).join(',')).join('\n') + '\n');
  fs.writeFileSync(`${out}/found.csv`, [['screen_id', 'address', 'role', 'size', 'what', 'kind', 'says', 'file'], ...faults].map((r) => r.map(quote).join(',')).join('\n') + '\n');
  fs.writeFileSync(`${out}/not-taken.csv`, [['screen_ids', 'address', 'why'], ...skipped].map((r) => r.map(quote).join(',')).join('\n') + '\n');
}

// Pages with a fixed address first: what they link to gives the records for the addresses that name one.
const fixed = [...pages].filter(([at, x]) => !at.includes(':') && !(x.outside && /^\/my\//.test(at)));
// Home, tasks and calendar are each person's own day, so every role has its picture of them.
const own = ['care_manager', 'supervisor', 'intake', 'clinician', 'nurse', 'prescriber', 'billing', 'privacy', 'safety', 'director', 'grants', 'outreach', 'trainee', 'auditor'].flatMap((role) => ['/', '/tasks', '/calendar'].map((at) => ({ ...pages.get(at), ids: pages.get(at)?.ids ?? [''], role, template: at, path: at })));
// Money and time first: they are looked at before the rest.
const early = (job) => (/^\/(billing|calendar)(\/|$)/.test(job.template) ? 0 : 1);
await run([...fixed.map(([at, x]) => ({ ...x, template: at, path: at })), ...own.filter((j) => !only || only.test(j.template))].sort((a, b) => early(a) - early(b)));
const opened = {};
/** A tab signed in as the role, to ask which record it can open. */
const tabOf = (role) => (opened[role] ??= (async () => { const c = await browser.newContext({ storageState: await state(role), timezoneId: ZONE }); const t = await c.newPage(); await t.goto(`${base}/`); await ready(t); return t; })());
const api = (process.env.API ?? base.replace('5183', '4310'));
const first = async (key, tab) => tab.evaluate(async ([api, key]) => { const me = await (await fetch(`${api}/api/session`, { credentials: 'include' })).json().catch(() => ({})); const agency = me.agency?.id ?? me.memberships?.[0]?.agency_id ?? localStorage.getItem('supportsync.agency'); const r = await fetch(`${api}/api/o/${key}/query`, { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json', ...(agency ? { 'x-agency-id': agency } : {}) }, body: JSON.stringify(key === 'member' ? { filters: [{ field: 'status', op: 'eq', value: 'active' }] } : {}) }); const b = await r.json().catch(() => ({})); return b.records?.[0]?.id ?? null; }, [api, key]).catch(() => null);
const ids = [];
for (const [at, x] of pages) {
  if (!at.includes(':')) continue;
  const re = new RegExp(`^${at.replace(/:\w+\??/g, '[^/]+')}$`);
  let path = [...links].find((l) => re.test(l) && !/\/(new|library|templates)$/.test(l));
  const rec = /^\/o\/(\w+)\/:id$/.exec(at); if (rec) { const id = await first(rec[1], await tabOf(x.role)); if (id) path = `/o/${rec[1]}/${id}`; }
  if (!path && at.startsWith('/settings/')) path = '/settings/profile';
  if (path) ids.push({ ...x, template: at, path }); else skipped.push([x.ids.join(' '), at, x.outside ? 'opened by a private link sent to someone' : 'no record of this kind, or nothing links to one']);
}
await run(ids.sort((a, b) => early(a) - early(b)));
write(); await browser.close();
console.log(`${rows.length} pictures, ${faults.length} things found, ${skipped.length} addresses not taken`);
