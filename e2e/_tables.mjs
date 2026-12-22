// Billing setup, Code tables: the list, a table's drawer with lookup, and loading an edition (check, then load).
import { chromium } from 'playwright';
const live = process.argv.includes('--live'); const base = live ? process.env.LIVE_WEB_URL : 'http://localhost:5183';
const shot = (n) => `/private/tmp/claude-501/s/963864299358/scratchpad/tables-${n}.png`;
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1440, height: 950 } }); p.setDefaultTimeout(20000);
const errs = []; p.on('pageerror', (e) => errs.push(String(e).slice(0, 200))); p.on('response', (r) => { if (r.status() >= 400 && !/sign-in|session/.test(r.url())) errs.push(r.status() + ' ' + r.url().replace(/^https?:\/\/[^/]+/, '').slice(0, 100)); });
await p.goto(base + '/sign-in'); await p.getByLabel('Work email').fill(live ? process.env.LIVE_ADMIN_EMAIL : process.env.SEED_ADMIN_EMAIL); await p.getByLabel('Password').fill(live ? process.env.LIVE_ADMIN_PASSWORD : process.env.SEED_ADMIN_PASSWORD);
await p.getByRole('button', { name: 'Sign in' }).click(); await p.waitForURL((u) => !u.pathname.startsWith('/sign-in'));
await p.goto(base + '/billing/setup?tab=tables'); await p.waitForTimeout(4000);
console.log('[list]', (await p.locator('.ant-card', { hasText: 'Code tables' }).first().innerText()).replace(/\n+/g, ' | ').slice(0, 900));
await p.screenshot({ path: shot(1) });
await p.locator('tr.bl-row-click', { hasText: 'Place of service' }).click(); await p.waitForTimeout(2500);
await p.getByLabel('Search codes').fill('home'); await p.waitForTimeout(1800);
console.log('[drawer]', (await p.locator('.ant-drawer:visible').innerText()).replace(/\n+/g, ' | ').slice(0, 700));
await p.getByRole('button', { name: 'Load a new edition' }).click(); await p.waitForTimeout(800);
const m = p.locator('.ant-modal:visible');
await m.getByLabel('Edition name').fill('ZZTEST ' + Date.now().toString().slice(-6));
await m.getByLabel('In effect from').click(); await p.keyboard.type('01012030', { delay: 60 }); await p.keyboard.press('Enter'); await p.waitForTimeout(400);
await m.locator('textarea').fill('Code,Description\n12,ZZTEST Home (wording of a later edition)\n1X,bad line');
await m.getByRole('button', { name: 'Check the file' }).click(); await p.waitForTimeout(2000);
await p.screenshot({ path: shot(9) });
console.log('[bad]', (await m.locator('.ant-alert').last().innerText()).replace(/\n+/g, ' | ').slice(0, 300));
await m.locator('textarea').fill('Code,Description\n12,ZZTEST Home (wording of a later edition)');
await m.getByRole('button', { name: 'Check the file' }).click(); await p.waitForTimeout(2000);
console.log('[good]', (await m.locator('.ant-alert').last().innerText()).replace(/\n+/g, ' | ').slice(0, 300));
await p.screenshot({ path: shot(2) });
// On live the file is only checked: a one-code edition would make every other code unusable from its date.
if (!live) { await m.getByRole('button', { name: 'Load this edition' }).click(); await p.waitForTimeout(3000); } else { await m.getByRole('button', { name: 'Cancel' }).click(); await p.waitForTimeout(500); }
console.log('[after]', (await p.locator('.ant-drawer:visible').innerText()).replace(/\n+/g, ' | ').slice(0, 500));
await p.screenshot({ path: shot(3) });
console.log('errors', [...new Set(errs)].join(' | ') || 'none'); await b.close();
