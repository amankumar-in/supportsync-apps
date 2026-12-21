// The rebill dialog from the claims list: choose sent claims, see each row's options.
import { chromium } from 'playwright';
const live = process.argv.includes('--live'); const base = live ? process.env.LIVE_WEB_URL : 'http://localhost:5183';
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1440, height: 1000 } }); p.setDefaultTimeout(25000);
const errs = []; p.on('pageerror', (e) => errs.push(String(e))); p.on('response', (r) => { if (r.status() >= 400 && !/sign-in|session/.test(r.url())) errs.push(r.status() + ' ' + r.url().replace(/^https?:\/\/[^/]+/, '')); });
await p.goto(base + '/sign-in'); await p.getByLabel('Work email').fill(live ? process.env.LIVE_ADMIN_EMAIL : process.env.SEED_ADMIN_EMAIL); await p.getByLabel('Password').fill(live ? process.env.LIVE_ADMIN_PASSWORD : process.env.SEED_ADMIN_PASSWORD);
await p.getByRole('button', { name: 'Sign in' }).click(); await p.waitForURL((u) => !u.pathname.startsWith('/sign-in'));
await p.goto(base + '/billing/claims'); await p.locator('.ant-table-row').first().waitFor(); await p.getByRole('tab', { name: 'All' }).click(); await p.waitForTimeout(1200); await p.locator('.ant-table-row').nth(2).waitFor();
const boxes = p.locator('.ant-table-row .ant-checkbox-input'); const n = Math.min(await boxes.count(), 6); for (let i = 0; i < n; i += 1) await boxes.nth(i).check();
await p.waitForTimeout(800); await p.screenshot({ path: 'shots/_rebill0.png' }); console.log('bar:', (await p.locator('.bl-bulkbar').innerText().catch(() => 'none')).replace(/\n+/g, ' | ')); await p.getByRole('button', { name: /Rebill/ }).first().click();
const m = p.locator('.ant-modal').last(); await m.getByText('Why are these rebilled?').waitFor();
console.log('title:', await m.locator('.ant-modal-title').innerText());
console.log('rows:', (await m.locator('.ant-table-row').evaluateAll((els) => els.map((e) => e.innerText.replace(/\s+/g, ' ').slice(0, 150)))).join(' || '));
console.log('button:', await m.getByRole('button', { name: /^Rebill/ }).innerText(), 'disabled:', await m.getByRole('button', { name: /^Rebill/ }).isDisabled());
await p.waitForTimeout(700); await p.screenshot({ path: 'shots/_rebill_dialog.png' });
console.log('errors:', [...new Set(errs)].slice(0, 5));
await Promise.race([b.close(), new Promise((r) => setTimeout(r, 3000))]); process.exit(0);
