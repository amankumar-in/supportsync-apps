// Card payments on the screens with the TEST processor: switch it on, pay through a link (declined, then approved),
// the log, a refund request, a card on file, a plan. No money moves anywhere in this script.
import { chromium } from 'playwright';

const live = process.argv.includes('--live');
const base = live ? process.env.LIVE_WEB_URL : 'http://localhost:5183';
const shot = (n) => `/private/tmp/claude-501/s/963864299358/scratchpad/card-${n}.png`;
const b = await chromium.launch();
const c = await b.newContext({ viewport: { width: 1440, height: 950 } });
const p = await c.newPage();
p.setDefaultTimeout(20000);
const errs = [];
const watch = (pg) => {
  pg.on('pageerror', (e) => errs.push(String(e).slice(0, 200)));
  pg.on('response', (r) => { if (r.status() >= 500) errs.push(`${r.status()} ${new URL(r.url()).pathname.slice(0, 100)}`); });
};
watch(p);
const flat = (s, max) => s.split('\n').filter(Boolean).join(' | ').slice(0, max);
const said = async () => (await p.locator('.ant-message-notice, .ant-alert-error').allInnerTexts()).join(' | ').slice(0, 300);

await p.goto(`${base}/sign-in`);
await p.getByLabel('Work email').fill(live ? process.env.LIVE_ADMIN_EMAIL : process.env.SEED_ADMIN_EMAIL);
await p.getByLabel('Password').fill(live ? process.env.LIVE_ADMIN_PASSWORD : process.env.SEED_ADMIN_PASSWORD);
await p.getByRole('button', { name: 'Sign in' }).click();
await p.waitForURL((u) => !u.pathname.startsWith('/sign-in'));

// 1. The test processor.
await p.goto(`${base}/billing/setup?tab=member`);
await p.waitForTimeout(3000);
await p.getByLabel('Until then').click();
await p.waitForTimeout(400);
await p.locator('.ant-select-dropdown:visible .ant-select-item-option', { hasText: 'Test processor' }).click();
await p.getByRole('button', { name: 'Save' }).click();
await p.waitForTimeout(2500);
console.log('[1 setup]', await said());

// 2. The member's account: a payment page, declined then approved.
await p.goto(`${base}/billing/member-accounts`);
await p.waitForTimeout(3500);
await p.locator('tr.bl-row-click', { hasText: 'Selfpay' }).click();
await p.waitForTimeout(3000);
const d = p.locator('.ant-drawer:visible').first();
console.log('[2 buttons]', flat(await d.locator('section[aria-label="Card payments"]').innerText(), 400));
// 3. A card on file and a plan.
if (await d.getByRole('button', { name: 'Keep a card on file' }).count()) {
  await d.getByRole('button', { name: 'Keep a card on file' }).click();
  await p.waitForTimeout(800);
  const m = p.locator('.ant-modal:visible');
  await m.getByLabel('The member agreed').check();
  await m.getByLabel('How they agreed').fill('ZZTEST in person at the front desk');
  await m.getByRole('button', { name: 'Keep the card on file' }).click();
  await p.waitForTimeout(2500);
  console.log('[3 card]', await said());
  const planBtn = d.getByRole('button', { name: 'Set up a payment plan' });
  if ((await planBtn.count()) && (await planBtn.isEnabled())) {
    await planBtn.click();
    await p.waitForTimeout(1000);
    const pm = p.locator('.ant-modal:visible');
    await pm.getByLabel('Each payment').fill('15');
    await p.waitForTimeout(1500);
    console.log('[3 plan words]', (await pm.locator('.bl-quote').innerText().catch(() => 'none')).slice(0, 300));
    await pm.getByLabel('The member agreed to this schedule').check();
    await p.screenshot({ path: shot(4) });
    await pm.getByRole('button', { name: 'Start the plan' }).click();
    await p.waitForTimeout(2500);
    console.log('[3 plan]', await said());
  }
  console.log('[3 section]', flat(await d.locator('section[aria-label="Card payments"]').innerText(), 600));
}

const payOnce = async (button) => {
  await d.getByRole('button', { name: /Open a payment page/ }).click();
  await p.waitForTimeout(2500);
  const url = await p.getByLabel('Link to the payment page').inputValue();
  const pg = await c.newPage();
  watch(pg);
  await pg.goto(url);
  await pg.waitForTimeout(2500);
  const before = flat(await pg.locator('.calp-card').innerText(), 300);
  await pg.getByRole('button', { name: button }).click();
  await pg.waitForTimeout(2500);
  const after = flat(await pg.locator('.calp-card').innerText(), 300);
  if (button.includes('approved')) await pg.screenshot({ path: shot(2) });
  await pg.close();
  await p.locator('.ant-modal:visible').getByRole('button', { name: 'Close' }).first().click();
  await p.waitForTimeout(600);
  return { before, after };
};
console.log('[2 declined]', JSON.stringify(await payOnce('Test: the card is declined')));
console.log('[2 approved]', JSON.stringify(await payOnce('Test: the payment is approved')));
await p.reload();
await p.waitForTimeout(3500);
console.log('[2 account]', flat(await p.locator('.ant-drawer:visible').first().innerText(), 420));
await p.screenshot({ path: shot(3) });

// 4. The log, and a refund request.
await p.goto(`${base}/billing/member-accounts?tab=cards`);
await p.waitForTimeout(3500);
console.log('[4 log]', flat(await p.locator('.ant-card', { hasText: 'Card and bank payments' }).first().innerText(), 900));
await p.screenshot({ path: shot(5) });
const refund = p.getByRole('button', { name: 'Refund', exact: true }).first();
if (await refund.count()) {
  await refund.click();
  await p.waitForTimeout(800);
  const rm = p.locator('.ant-modal:visible');
  await rm.getByLabel('Amount to give back').fill('5');
  await rm.getByLabel('Why? (kept in the history)').fill('ZZTEST charged too much by mistake');
  await rm.getByRole('button', { name: 'Ask for the refund' }).click();
  await p.waitForTimeout(2500);
  console.log('[4 refund]', await said());
  console.log('[4 who approves]', await p.getByText('Someone else approves').count());
}
console.log('errors', [...new Set(errs)].join(' | ') || 'none');
await b.close();
