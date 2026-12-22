// Read only: what the claim's own record and history say about its approval.
import { chromium } from 'playwright';
const live = process.argv.includes('--live'); const number = process.argv.find((a) => a.startsWith('--claim='))?.slice(8);
const base = live ? process.env.LIVE_WEB_URL : 'http://localhost:5183'; const apiBase = live ? process.env.LIVE_API_URL : '';
const b = await chromium.launch(); const p = await b.newPage(); p.setDefaultTimeout(20000);
await p.goto(`${base}/sign-in`); await p.getByLabel('Work email').fill(live ? process.env.LIVE_ADMIN_EMAIL : process.env.SEED_ADMIN_EMAIL); await p.getByLabel('Password').fill(live ? process.env.LIVE_ADMIN_PASSWORD : process.env.SEED_ADMIN_PASSWORD);
await p.getByRole('button', { name: 'Sign in' }).click(); await p.waitForURL((u) => !u.pathname.startsWith('/sign-in')); await p.waitForTimeout(1500);
const call = (method, path, json) => p.evaluate(async ({ apiBase, method, path, json }) => { const a = localStorage.getItem('supportsync.agencyId'); const r = await fetch(apiBase + path, { credentials: 'include', method, headers: { 'content-type': 'application/json', ...(a ? { 'x-agency-id': a } : {}) }, ...(json ? { body: JSON.stringify(json) } : {}) }); return r.json().catch(() => null); }, { apiBase, method, path, json });
const claim = (await call('POST', '/api/o/claim/query', { pageSize: 1, filters: [{ field: 'number', op: 'eq', value: number }] })).records[0];
const detail = await call('GET', `/api/billing/claims/${claim.id}`);
console.log('fields:', Object.entries(detail.claim).filter(([k, v]) => /approv|warn|reason|acknow/.test(k) && v !== null).map(([k, v]) => `${k}=${JSON.stringify(v).slice(0, 260)}`).join('\n        '));
await p.goto(`${base}/billing/claims/${claim.id}`); await p.waitForTimeout(3500);
const text = (await p.locator('#ss-main').innerText()).split('\n').map((l) => l.trim()).filter(Boolean); console.log('page mentions approval:', text.filter((l) => /pprov|verrid|reason/i.test(l)).slice(0, 8).join(' | '));
await b.close();
