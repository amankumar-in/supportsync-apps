// The four screens the wider check could not settle on live: is there anything to click, and does a charge's row open that charge?
import { chromium } from 'playwright';
const live = process.argv.includes('--live'); const base = live ? process.env.LIVE_WEB_URL : 'http://localhost:5183'; const apiBase = live ? process.env.LIVE_API_URL : '';
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1440, height: 950 } }); p.setDefaultTimeout(15000);
await p.goto(`${base}/sign-in`); await p.getByLabel('Work email').fill(live ? process.env.LIVE_ADMIN_EMAIL : process.env.SEED_ADMIN_EMAIL); await p.getByLabel('Password').fill(live ? process.env.LIVE_ADMIN_PASSWORD : process.env.SEED_ADMIN_PASSWORD);
await p.getByRole('button', { name: 'Sign in' }).click(); await p.waitForURL((u) => !u.pathname.startsWith('/sign-in')); await p.waitForTimeout(1500);
const call = (method, path, json) => p.evaluate(async ({ apiBase, method, path, json }) => { const a = localStorage.getItem('supportsync.agencyId'); const r = await fetch(apiBase + path, { method, credentials: 'include', headers: { 'content-type': 'application/json', ...(a ? { 'x-agency-id': a } : {}) }, ...(json ? { body: JSON.stringify(json) } : {}) }); return { status: r.status, body: await r.json().catch(() => null) }; }, { apiBase, method, path, json });
for (const o of ['form_response', 'grant', 'marketing_post']) console.log(`${o}: ${(await call('POST', `/api/o/${o}/query`, { pageSize: 1 })).body?.total ?? '?'} records on this site`);
const total = (await call('POST', '/api/o/marketing_post/query', { pageSize: 1 })).body?.total ?? 0;
if (!total) { const made = await call('POST', '/api/o/marketing_post', { title: 'ZZTEST row check', audience: 'community', content: 'ZZTEST fictional post for a click check.', channels: ['facebook'] }); console.log('made one fictional draft post:', made.status, made.status > 299 ? JSON.stringify(made.body).slice(0, 200) : ''); }
const spot = (row) => row.evaluate((tr) => { for (const td of [...tr.children].reverse()) { const r = td.getBoundingClientRect(); const x = r.right - 5, y = r.top + 4; if (x > innerWidth - 4 || x < 0) continue; const el = document.elementFromPoint(x, y); if (el && tr.contains(el) && !el.closest('a,button,input,label')) return { x, y }; } return null; });
await p.goto(`${base}/marketing`); await p.waitForTimeout(3500); let row = p.locator('tr.ss-opens').first();
if (await row.count()) { const s = await spot(row); await p.mouse.click(s.x, s.y); await p.waitForTimeout(1800); console.log('Marketing posts: click on the row ->', new URL(p.url()).pathname.replace(/[0-9a-f-]{36}/, 'ID')); }
await p.goto(`${base}/billing/charges?show=all`); await p.waitForTimeout(3500); row = p.locator('tr.ss-opens').first(); const number = (await row.innerText()).match(/CHG-\d+/)?.[0]; const s = await spot(row); await p.mouse.click(s.x, s.y); await p.waitForTimeout(2000);
const drawer = await p.locator('.ant-drawer-open').first().innerText().catch(() => ''); console.log(`Charges: click on ${number} -> panel shows ${drawer.match(/CHG-\d+/)?.[0] ?? 'nothing'}`);
await b.close();
