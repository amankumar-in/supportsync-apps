// Billing setup, Routes: the register, a route's drawer, and the readiness check.
import { chromium } from 'playwright';
const live = process.argv.includes('--live'); const base = live ? process.env.LIVE_WEB_URL : 'http://localhost:5183';
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1440, height: 950 } }); p.setDefaultTimeout(20000);
const errs = []; p.on('pageerror', (e) => errs.push(String(e).slice(0, 200))); p.on('response', (r) => { if (r.status() >= 400 && !/sign-in|session/.test(r.url())) errs.push(r.status() + ' ' + r.url().replace(/^https?:\/\/[^/]+/, '').slice(0, 100)); });
await p.goto(base + '/sign-in'); await p.getByLabel('Work email').fill(live ? process.env.LIVE_ADMIN_EMAIL : process.env.SEED_ADMIN_EMAIL); await p.getByLabel('Password').fill(live ? process.env.LIVE_ADMIN_PASSWORD : process.env.SEED_ADMIN_PASSWORD);
await p.getByRole('button', { name: 'Sign in' }).click(); await p.waitForURL((u) => !u.pathname.startsWith('/sign-in'));
await p.goto(base + '/billing/setup?tab=routes'); await p.waitForTimeout(5000); await p.screenshot({ path: '/private/tmp/claude-501/s/963864299358/scratchpad/routes-0.png' });
console.log('[register]', (await p.locator('.ant-card', { hasText: 'Route register' }).first().innerText()).replace(/\n+/g, ' | ').slice(0, 900));
console.log('[ready]', (await p.locator('.ant-card', { hasText: 'Ready to bill?' }).innerText()).replace(/\n+/g, ' | ').slice(0, 900));
await p.screenshot({ path: '/private/tmp/claude-501/s/963864299358/scratchpad/routes-1.png' });
await p.locator('tr.bl-row-click', { hasText: 'Claims out' }).first().click(); await p.waitForTimeout(1500);
console.log('[drawer]', (await p.locator('.ant-drawer:visible').innerText()).replace(/\n+/g, ' | ').slice(0, 1300));
await p.screenshot({ path: '/private/tmp/claude-501/s/963864299358/scratchpad/routes-2.png' });
console.log('errors', [...new Set(errs)].join(' | ') || 'none'); await b.close();
