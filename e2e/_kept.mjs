// Working hours: keep a block for one health plan, save, and read it back.
import { chromium } from 'playwright';
const live = process.argv.includes('--live'); const base = live ? process.env.LIVE_WEB_URL : 'http://localhost:5183';
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1440, height: 950 } }); p.setDefaultTimeout(20000);
const errs = []; p.on('pageerror', (e) => errs.push(String(e).slice(0, 200))); p.on('response', (r) => { if (r.status() >= 400 && !/sign-in|session/.test(r.url())) errs.push(r.status() + ' ' + r.url().replace(/^https?:\/\/[^/]+/, '').slice(0, 100)); });
await p.goto(base + '/sign-in'); await p.getByLabel('Work email').fill(live ? process.env.LIVE_ADMIN_EMAIL : process.env.SEED_ADMIN_EMAIL); await p.getByLabel('Password').fill(live ? process.env.LIVE_ADMIN_PASSWORD : process.env.SEED_ADMIN_PASSWORD);
await p.getByRole('button', { name: 'Sign in' }).click(); await p.waitForURL((u) => !u.pathname.startsWith('/sign-in'));
await p.goto(base + '/calendar/availability'); await p.waitForTimeout(3500);
console.log('[page]', (await p.locator('.ss-page').first().innerText()).replace(/\n+/g, ' | ').slice(0, 500));
const btn = p.getByRole('button', { name: 'What these hours are kept for' }).first();
if (!(await btn.count())) { const start = p.getByRole('button', { name: /Set my hours|Add working hours|Use standard hours|Edit/ }).first(); if (await start.count()) { await start.click(); await p.waitForTimeout(1200); } }
await p.getByRole('button', { name: 'What these hours are kept for' }).first().click(); await p.waitForTimeout(800);
await p.getByLabel('Members of these health plans').click(); await p.waitForTimeout(500); const opts = await p.locator('.ant-select-dropdown:visible .ant-select-item-option').allInnerTexts(); console.log('[plans]', opts.join(', '));
await p.locator('.ant-select-dropdown:visible .ant-select-item-option').first().click(); await p.keyboard.press('Escape'); await p.waitForTimeout(400);
await p.screenshot({ path: '/private/tmp/claude-501/s/963864299358/scratchpad/kept.png' });
console.log('[button]', await p.getByRole('button', { name: 'What these hours are kept for' }).first().innerText());
console.log('errors', [...new Set(errs)].join(' | ') || 'none'); await b.close();
