// The approve dialog's words for one claim and for several, and the link to the staff member's credentials.
import { chromium } from 'playwright';
const live = process.argv.includes('--live'); const base = live ? process.env.LIVE_WEB_URL : 'http://localhost:5183';
const b = await chromium.launch(); const c = await b.newContext({ viewport: { width: 1440, height: 950 } }); const p = await c.newPage(); p.setDefaultTimeout(15000);
await p.goto(`${base}/sign-in`); await p.getByLabel('Work email').fill(live ? process.env.LIVE_ADMIN_EMAIL : process.env.SEED_ADMIN_EMAIL); await p.getByLabel('Password').fill(live ? process.env.LIVE_ADMIN_PASSWORD : process.env.SEED_ADMIN_PASSWORD);
await p.getByRole('button', { name: 'Sign in' }).click(); await p.waitForURL((u) => !u.pathname.startsWith('/sign-in'));
const flat = (s) => s.split('\n').map((l) => l.trim()).filter(Boolean).join(' | ');
await p.goto(`${base}/billing/claims`); await p.waitForTimeout(3500);
const row = p.locator('tr.ant-table-row').filter({ hasText: 'warning' }).first(); await row.locator('.ant-checkbox-input').check(); await p.waitForTimeout(500);
console.log('buttons for the selection:', (await p.getByRole('button').allInnerTexts()).filter((t) => /pprove|crub/.test(t)).join(' / '));
await p.getByRole('button', { name: /[Ss]crub/ }).first().click().catch(() => null); await p.waitForTimeout(3500);
const again = p.locator('tr.ant-table-row').filter({ hasText: 'warning' }).first().locator('.ant-checkbox-input'); if (!(await again.isChecked())) await again.check(); await p.waitForTimeout(500);
await p.getByRole('button', { name: /Approve$/ }).first().click(); await p.waitForTimeout(1200); const one = p.getByRole('dialog').last(); console.log('one claim:', flat(await one.innerText()).slice(0, 640)); await p.screenshot({ path: '/private/tmp/claude-501/s/963864299358/scratchpad/staff/approve-one.png' });
const link = one.getByRole('link', { name: 'Open credentials' }).first();
if (await link.count()) { const [tab] = await Promise.all([c.waitForEvent('page'), link.click()]); await tab.waitForTimeout(3000); console.log('credentials link opens:', new URL(tab.url()).pathname.replace(/staff\/.+/, 'staff/ID') + new URL(tab.url()).search, '| tab shown:', flat(await tab.locator('.ant-tabs-tab-active').last().innerText())); }
else console.log('no credentials link on this claim');
await p.keyboard.press('Escape'); await p.goto(`${base}/billing/claims`); await p.waitForTimeout(3000); const boxes = p.locator('tr.ant-table-row .ant-checkbox-input'); for (let i = 0; i < 2 && i < (await boxes.count()); i++) await boxes.nth(i).check();
await p.getByRole('button', { name: /Approve$/ }).first().click(); await p.waitForTimeout(1200); console.log('two claims:', flat(await p.getByRole('dialog').last().innerText()).slice(0, 520));
await b.close();
