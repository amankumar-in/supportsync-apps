// Reads the member's Billing tab: the ABN and CHI/PIN initiation lists and their forms. Saves nothing.
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';

const live = process.argv.includes('--live');
const base = live ? process.env.LIVE_WEB_URL : 'http://localhost:5183';
const state = JSON.parse(readFileSync('/private/tmp/claude-501/s/963864299358/scratchpad/fresh/state-live.json', 'utf8'));
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1440, height: 950 } });
p.setDefaultTimeout(20000);
const errs = [];
p.on('pageerror', (e) => errs.push(String(e).slice(0, 200)));
p.on('response', (r) => { if (r.status() >= 500) errs.push(`${r.status()} ${new URL(r.url()).pathname.slice(0, 100)}`); });

await p.goto(`${base}/sign-in`);
await p.getByLabel('Work email').fill(live ? process.env.LIVE_ADMIN_EMAIL : process.env.SEED_ADMIN_EMAIL);
await p.getByLabel('Password').fill(live ? process.env.LIVE_ADMIN_PASSWORD : process.env.SEED_ADMIN_PASSWORD);
await p.getByRole('button', { name: 'Sign in' }).click();
await p.waitForURL((u) => !u.pathname.startsWith('/sign-in'));
await p.goto(`${base}/o/member/${state.memberId}`);
await p.waitForTimeout(3500);
await p.getByRole('tab', { name: /Billing/ }).first().click();
await p.waitForTimeout(3500);
for (const title of ['CHI/PIN initiations', 'Advance Beneficiary Notices (ABN)']) {
  const card = p.locator('.ant-card', { hasText: title }).first();
  console.log(`[${title}]`, (await card.innerText()).split('\n').filter(Boolean).join(' | ').slice(0, 200));
}
await p.getByRole('button', { name: 'Add ABN' }).click();
await p.waitForTimeout(1500);
console.log('[ABN form]', (await p.locator('.ant-modal:visible, .ant-drawer:visible').last().locator('.ant-form-item-label label').allInnerTexts()).join(' | '));
await p.screenshot({ path: '/private/tmp/claude-501/s/963864299358/scratchpad/member-billing-tab.png' });
console.log('errors', [...new Set(errs)].join(' | ') || 'none');
await b.close();
