// Day sheet: one button checks coverage for everyone booked that day, and each result shows on its appointment.
import { chromium } from 'playwright';
const live = process.argv.includes('--live'); const base = live ? process.env.LIVE_WEB_URL : 'http://localhost:5183'; const apiBase = live ? process.env.LIVE_API_URL : '';
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1500, height: 900 } }); p.setDefaultTimeout(20000);
const errs = []; p.on('pageerror', (e) => errs.push(String(e).slice(0, 200))); p.on('response', (r) => { if (r.status() >= 400 && !/sign-in|session/.test(r.url())) errs.push(r.status() + ' ' + r.url().replace(/^https?:\/\/[^/]+/, '').slice(0, 100)); });
await p.goto(base + '/sign-in'); await p.getByLabel('Work email').fill(live ? process.env.LIVE_ADMIN_EMAIL : process.env.SEED_ADMIN_EMAIL); await p.getByLabel('Password').fill(live ? process.env.LIVE_ADMIN_PASSWORD : process.env.SEED_ADMIN_PASSWORD);
await p.getByRole('button', { name: 'Sign in' }).click(); await p.waitForURL((u) => !u.pathname.startsWith('/sign-in'));
await p.goto(base + '/calendar/day-sheet?staff=all'); await p.waitForTimeout(3500);
console.log('[counts]', (await p.locator('.cl-statline').first().innerText()).replace(/\n+/g, ' '));
const col = async () => (await p.locator('.ant-table-tbody tr').evaluateAll((rows) => rows.slice(0, 8).map((r) => { const cells = [...r.querySelectorAll('td')].map((c) => c.innerText.replace(/\n+/g, ' ')); return `${cells[1]}: ${cells[cells.length - 3]}`; }))).join(' | ');
console.log('[before]', (await col()).slice(0, 500));
await p.getByRole('button', { name: 'Check coverage for the day' }).click(); await p.waitForTimeout(1500);
console.log('[button]', await p.locator('button', { hasText: /coverage/i }).first().innerText());
for (let i = 0; i < 20; i++) { await p.waitForTimeout(2500); if (await p.getByRole('button', { name: 'Check coverage for the day' }).count()) break; }
console.log('[after]', (await col()).slice(0, 700));
await p.screenshot({ path: '/private/tmp/claude-501/s/963864299358/scratchpad/day-cover.png' });
console.log('errors', [...new Set(errs)].join(' | ') || 'none'); await b.close();
