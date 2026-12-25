// Runs open-all.mjs over every page that shoot.mjs took, each as the role that uses it, and files the pictures beside the page
// pictures with a line each in index.csv. Run against the demonstration copy, after shoot.mjs.
//   node e2e/open-every.mjs <pictures folder>      env: BASE, PASSWORD, N (pages at once), ONLY=<regex of addresses>
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const { chromium } = createRequire(import.meta.url)('playwright');
const out = process.argv[2]; const base = process.env.BASE ?? 'http://localhost:5183'; const password = process.env.PASSWORD ?? 'Harbor-demo-lamp-2026';
const work = fs.mkdtempSync('/tmp/open-every-'); const here = path.dirname(fileURLToPath(import.meta.url)); const ZONE = 'America/Los_Angeles';
const only = process.env.ONLY ? new RegExp(process.env.ONLY) : null;
const csv = (text) => { const rows = []; let row = [], cell = '', q = false; for (let i = 0; i < text.length; i++) { const c = text[i]; if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; } else if (c === '"') q = true; else if (c === ',') { row.push(cell); cell = ''; } else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; } else cell += c; } return rows.slice(1); };
const quote = (v) => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
const slug = (s) => s.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase().slice(0, 70) || 'home';

// index.csv: screen_ids, address, role, what is open, size, theme, file. One page of each address, as its own role.
const index = csv(fs.readFileSync(`${out}/index.csv`, 'utf8')).filter((r) => r[3] === 'page' && r[4] === 'desktop' && r[5] === 'light');
const pages = new Map(); for (const r of index) if (!pages.has(r[1]) && (!only || only.test(r[1]))) pages.set(r[1], { ids: r[0], role: r[2], folder: r[6].split('/')[0] });
const browser = await chromium.launch(); const states = {};
let signing = Promise.resolve();
async function signIn(role) {
  for (let tries = 0; ; tries++) {
    const c = await browser.newContext({ timezoneId: ZONE }); const p = await c.newPage();
    try {
      await p.goto(`${base}/sign-in`); await p.getByLabel('Email', { exact: true }).fill(`${role}@harbor.example.test`); await p.getByLabel('Password', { exact: true }).fill(password); await p.getByRole('button', { name: 'Sign in' }).click();
      await p.waitForURL((u) => !u.pathname.startsWith('/sign-in'), { timeout: 15000 }); await p.waitForTimeout(1500);
      const file = `${work}/${role}-${Date.now()}.json`; await c.storageState({ path: file }); return { file, at: Date.now() };
    } catch (e) { if (tries >= 8) throw e; await new Promise((r) => setTimeout(r, 20000)); } finally { await c.close(); }
  }
}
// A screen left alone locks, so a sign-in is used for a few minutes only.
const state = async (role) => {
  if (!states[role] || states[role].at && Date.now() - states[role].at > 4 * 60_000) { const next = (signing = signing.catch(() => {}).then(() => signIn(role))); states[role] = next; next.then((v) => { states[role] = Object.assign(next, { at: v.at }); }, () => { delete states[role]; }); }
  return (await states[role]).file;
};

// A tab changes the page and a download leaves no window: neither is a control that does nothing.
const tabs = new Set(csv(fs.readFileSync(`${out}/index.csv`, 'utf8')).filter((r) => r[3].startsWith('tab ')).map((r) => `${r[1]} ${r[3].slice(4).replace(/\d+/g, '').trim()}`));
const quiet = (at, name) => tabs.has(`${at} ${name.replace(/\d+/g, '').trim()}`) || /\b(export|download|print)\b/i.test(name);
const kept = fs.existsSync(`${out}/opened-done.json`) ? JSON.parse(fs.readFileSync(`${out}/opened-done.json`, 'utf8')) : { jobs: [], added: [], found: [] };
const added = kept.added; const found = kept.found; const finished = new Set(kept.jobs); let done = 0;
// The order they are looked at in: the member record, visits and notes, care plans, calendar, billing, inbox and tasks, then the rest.
const order = [/^\/o\/member/, /^\/(visits|notes|o\/note|o\/visit)/, /^\/(care-plans|o\/care_plan)/, /^\/calendar/, /^\/billing/, /^\/(inbox|tasks|o\/task|chat)/];
const rank = (at) => { const i = order.findIndex((re) => re.test(at)); return i < 0 ? order.length : i; };
const sorted = [...pages].sort(([a], [b]) => rank(a) - rank(b));
const jobs = ['web', 'phone'].flatMap((size) => sorted.map(([at, p]) => ({ at, size, ...p }))).filter((j) => !finished.has(`${j.at} ${j.size}`));
const one = async (j, i) => { const signed = await state(j.role); await new Promise((resolve) => {
  const dir = `${work}/${i}`;
  execFile('node', [`${here}/open-all.mjs`, dir, j.at], { env: { ...process.env, TZ: ZONE, BASE: base, SIZES: j.size, STATE: signed, LIMIT: process.env.LIMIT ?? '25', DEPTH: process.env.DEPTH ?? '2', N: '1', SKIP_LABELS: '^(page \\d+|move .*(left|right)|(increase|decrease) value|previous|next|refresh|sort.*)$' }, timeout: 420000, maxBuffer: 1e7 }, (error) => {
    let rec; try { rec = Object.values(JSON.parse(fs.readFileSync(`${dir}/opened.json`, 'utf8')))[0]; } catch { found.push([j.ids.split(' ')[0], j.at, j.role, j.size, 'opening things', 'did not finish', String(error).split('\n')[0].slice(0, 200), '']); resolve(); return; }
    const size = j.size === 'web' ? 'desktop' : 'phone';
    for (const x of rec.opened) {
      const file = `${j.folder}/${slug(j.at)}--${j.role}--${size}--${slug(`${x.kind} ${x.name}`)}.jpg`;
      fs.copyFileSync(`${dir}/${x.pic}-light.jpg`, `${out}/${file}`); added.push([j.ids, j.at, j.role, `${x.kind}: ${x.name}`, size, 'light', file]);
      for (const w of x.wrong) found.push([j.ids.split(' ')[0], j.at, j.role, size, `${x.kind}: ${x.name}`, 'in what opened', w, file]);
    }
    for (const name of rec.dead) if (!quiet(j.at, name)) found.push([j.ids.split(' ')[0], j.at, j.role, size, name, 'does nothing', 'Pressing it opens nothing and goes nowhere.', '']);
    for (const e of rec.errors) found.push([j.ids.split(' ')[0], j.at, j.role, size, 'page', 'script error', e, '']);
    if (rec.fail) found.push([j.ids.split(' ')[0], j.at, j.role, size, 'page', 'did not finish', rec.fail, '']);
    fs.rmSync(dir, { recursive: true, force: true }); finished.add(`${j.at} ${j.size}`); resolve();
  });
}); };
const write = () => {
  fs.writeFileSync(`${out}/opened-done.json`, JSON.stringify({ jobs: [...finished], added, found }));
  const lines = (rows) => rows.map((r) => r.map(quote).join(',')).join('\n') + '\n';
  fs.writeFileSync(`${out}/opened.csv`, lines([['screen_ids', 'address', 'role', 'what is open', 'size', 'theme', 'file'], ...added]));
  fs.writeFileSync(`${out}/opened-found.csv`, lines([['screen_id', 'address', 'role', 'size', 'what', 'kind', 'says', 'file'], ...found]));
};
let next = 0;
await Promise.all(Array.from({ length: Number(process.env.N ?? 3) }, async () => { while (next < jobs.length) { const i = next++; await one(jobs[i], i); if (++done % 10 === 0) { console.log(`${done} of ${jobs.length}, ${added.length} pictures`); write(); } } }));
write(); await browser.close(); console.log(`${added.length} pictures, ${found.length} things found`);
