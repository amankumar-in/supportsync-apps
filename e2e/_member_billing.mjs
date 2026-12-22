// Member billing end to end on the screens: switch it on, bill a charge to the member, take a payment, give the
// receipt, void one, count the till. Uses the fictional non-Medi-Cal member from seed-member-billing-demo.
import { chromium } from 'playwright';
const live = process.argv.includes('--live'); const base = live ? process.env.LIVE_WEB_URL : 'http://localhost:5183';
const shot = (n) => `/private/tmp/claude-501/s/963864299358/scratchpad/mb-${n}.png`;
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1440, height: 950 } }); p.setDefaultTimeout(20000);
const errs = []; p.on('pageerror', (e) => errs.push(String(e).slice(0, 200))); p.on('response', (r) => { if (r.status() >= 500) errs.push(r.status() + ' ' + r.url().replace(/^https?:\/\/[^/]+/, '').slice(0, 100)); });
const said = async () => (await p.locator('.ant-message-notice, .ant-alert-error').allInnerTexts()).join(' | ').slice(0, 300);
await p.goto(base + '/sign-in'); await p.getByLabel('Work email').fill(live ? process.env.LIVE_ADMIN_EMAIL : process.env.SEED_ADMIN_EMAIL); await p.getByLabel('Password').fill(live ? process.env.LIVE_ADMIN_PASSWORD : process.env.SEED_ADMIN_PASSWORD);
await p.getByRole('button', { name: 'Sign in' }).click(); await p.waitForURL((u) => !u.pathname.startsWith('/sign-in'));

// 1. Off: the page says so and the menu has no entry.
await p.goto(base + '/billing/member-accounts'); await p.waitForTimeout(3000);
const offNow = await p.getByText('Member billing is off').count();
console.log('[1 off]', offNow ? 'page says it is off' : 'already on', '| menu entry:', await p.locator('.ant-menu, nav').getByText('Member accounts', { exact: true }).count());
// 2. Switch it on in setup.
await p.goto(base + '/billing/setup?tab=member'); await p.waitForTimeout(3000);
if ((await p.locator('#mb-on').getAttribute('aria-checked')) !== 'true') await p.locator('#mb-on').click();
for (const name of ['Self-pay', 'Sliding fee', 'Commercial plan cost sharing (copay, coinsurance, deductible)']) { const box = p.getByLabel(name, { exact: true }); if (!(await box.isChecked())) await box.check(); }
await p.getByRole('button', { name: 'Save' }).click(); await p.waitForTimeout(2500); console.log('[2 on]', await said()); await p.screenshot({ path: shot(1), fullPage: true });
// 3. Charges: a Medi-Cal charge refuses; the private-plan member's charge goes to the member.
await p.goto(base + '/billing/charges'); await p.waitForTimeout(3500);
console.log('[3 menu]', await p.locator('.ant-menu, nav').getByText('Member accounts', { exact: true }).count());
await p.getByRole('tab', { name: /On hold/ }).click(); await p.waitForTimeout(1500); await p.getByPlaceholder(/Search number/).fill('H0004'); await p.keyboard.press('Enter'); await p.waitForTimeout(2500);
const rows = p.locator('.ant-table-tbody tr.ant-table-row');
console.log('[3 rows]', await rows.count(), (await rows.first().innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 160));
await rows.first().getByText(/CHG-/).first().click(); await p.waitForTimeout(2500);
const d = p.locator('.ant-drawer:visible');
console.log('[3 buttons]', (await d.getByRole('button').allInnerTexts()).join(' / ').slice(0, 300));
await d.getByRole('button', { name: 'Bill the member' }).click(); await p.waitForTimeout(800);
const m = p.locator('.ant-modal:visible');
await m.getByLabel('Why? (kept in the history)').fill('ZZTEST the plan does not cover this service; the member chose to pay');
await m.getByRole('button', { name: 'Bill the member' }).click(); await p.waitForTimeout(2500); console.log('[3 self-pay]', await said());
await p.screenshot({ path: shot(2) });
// 4. Member accounts: the balance, a payment by cash, the receipt.
await p.goto(base + '/billing/member-accounts'); await p.waitForTimeout(3500);
console.log('[4 balances]', (await p.locator('.ant-tabs-content-holder, .ant-tabs-content').first().innerText()).replace(/\n+/g, ' | ').slice(0, 400)); await p.screenshot({ path: shot(3) });
await p.locator('tr.bl-row-click', { hasText: 'Selfpay' }).click(); await p.waitForTimeout(2500);
console.log('[4 account]', (await p.locator('.ant-drawer:visible').innerText()).replace(/\n+/g, ' | ').slice(0, 600)); await p.screenshot({ path: shot(4) });
await p.locator('.ant-drawer:visible').getByRole('button', { name: 'Take a payment' }).click(); await p.waitForTimeout(1500);
const pay = p.locator('.ant-modal:visible');
await pay.getByLabel('Amount received').fill('100'); await p.waitForTimeout(800);
console.log('[4 split]', (await pay.locator('section').innerText().catch(() => 'no split')).replace(/\n+/g, ' | ').slice(0, 400)); await p.screenshot({ path: shot(5) });
await pay.getByRole('button', { name: 'Record the payment' }).click(); await p.waitForTimeout(3000); console.log('[4 paid]', await said());
console.log('[4 after]', (await p.locator('.ant-drawer:visible').first().innerText()).replace(/\n+/g, ' | ').slice(0, 500));
// 5. Receipts tab: open it, text it, then try to change it.
await p.goto(base + '/billing/member-accounts?tab=receipts'); await p.waitForTimeout(3500);
await p.locator('tr.bl-row-click').first().click(); await p.waitForTimeout(1500);
const rd = p.locator('.ant-drawer:visible');
await rd.getByRole('button', { name: 'Text it' }).click(); await p.waitForTimeout(2500); console.log('[5 text]', await said());
console.log('[5 receipt]', (await rd.innerText()).replace(/\n+/g, ' | ').slice(0, 600)); await p.screenshot({ path: shot(6) });
// 6. Till: count short, explain, close.
await p.goto(base + '/billing/member-accounts?tab=till'); await p.waitForTimeout(3500);
console.log('[6 till]', (await p.locator('.ant-tabs-content-holder, .ant-tabs-content').first().innerText()).replace(/\n+/g, ' | ').slice(0, 500));
if (await p.getByRole('button', { name: 'Close the till' }).count()) {
  await p.getByLabel('Cash counted').fill('98'); await p.waitForTimeout(600);
  await p.getByRole('button', { name: 'Close the till' }).click(); await p.waitForTimeout(1000);
  console.log('[6 needs why]', (await p.locator('.ant-form-item-explain-error').allInnerTexts()).join(' | '));
  await p.getByLabel('Explain the difference').fill('ZZTEST two dollars given as change in error'); await p.getByRole('button', { name: 'Close the till' }).click(); await p.waitForTimeout(3000);
  console.log('[6 closed]', await said(), '|', (await p.locator('.ant-tabs-content-holder, .ant-tabs-content').first().innerText()).replace(/\n+/g, ' | ').slice(-300));
}
await p.screenshot({ path: shot(7) });
console.log('errors', [...new Set(errs)].join(' | ') || 'none'); await b.close();
