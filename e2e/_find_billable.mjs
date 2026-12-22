// Read only: which fictional cases on this site have a charge that got past coverage, authorization and share of cost.
import { chromium } from 'playwright';
const live = process.argv.includes('--live');
const base = live ? process.env.LIVE_WEB_URL : 'http://localhost:5183'; const apiBase = live ? process.env.LIVE_API_URL : '';
const b = await chromium.launch(); const p = await b.newPage(); p.setDefaultTimeout(20000);
await p.goto(`${base}/sign-in`);
await p.getByLabel('Work email').fill(live ? process.env.LIVE_ADMIN_EMAIL : process.env.SEED_ADMIN_EMAIL);
await p.getByLabel('Password').fill(live ? process.env.LIVE_ADMIN_PASSWORD : process.env.SEED_ADMIN_PASSWORD);
await p.getByRole('button', { name: 'Sign in' }).click(); await p.waitForURL((u) => !u.pathname.startsWith('/sign-in')); await p.waitForTimeout(1500);
const q = (object, body) => p.evaluate(async ({ apiBase, object, body }) => { const a = localStorage.getItem('supportsync.agencyId'); const r = await fetch(`${apiBase}/api/o/${object}/query`, { credentials: 'include', method: 'POST', headers: { 'content-type': 'application/json', ...(a ? { 'x-agency-id': a } : {}) }, body: JSON.stringify(body) }); return r.json(); }, { apiBase, object, body });
const lines = (await q('service_line', { pageSize: 100, sort: [{ field: 'service_date', dir: 'desc' }] })).records ?? [];
for (const l of lines) console.log([l.number, String(l.service_date).slice(0, 10), l.service_code, l.status, l.hold_reason ?? '', l._labels?.member_id, l._labels?.episode_id ?? '', l.claim_id ? 'claimed' : '', (l.check_results?.findings ?? []).filter((f) => f.level === 'hold' || f.level === 'refuse').map((f) => f.code).join(',')].join(' | '));
await b.close();
