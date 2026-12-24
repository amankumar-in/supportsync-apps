// Click-through of billing setup change control: one person asks to change a rate from a date with its source,
// the change waits under Billing setup > Changes, the asker cannot approve it, and a second person approves it.
// PHASE=approve runs only the approval step.
// Usage: CONTRACT=<payer contract id> BASE_URL=http://localhost:5184 node --env-file=../api/.env billing-changes-check.mjs
import { chromium } from 'playwright';
const base = process.env.BASE_URL ?? 'http://localhost:5183';
const contract = process.env.CONTRACT;
const password = process.env.SEED_ADMIN_PASSWORD;
if (!contract) throw new Error('Set CONTRACT to a payer contract id');
const browser = await chromium.launch();
const errors = [];
const signIn = async (email) => {
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  page.on('pageerror', (e) => errors.push('PAGEERROR ' + String(e.message).slice(0, 300)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 300)); });
  await page.goto(base + '/sign-in');
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/sign-in'), { timeout: 30000 });
  return page;
};
const step = (s) => console.log('·', s);

const onlyApprove = process.env.PHASE === 'approve';
if (!onlyApprove) {
// 1. The billing specialist edits a G0022 rate: a new amount from the first of next month, with the amendment as its source.
const admin = await signIn('billing_specialist@demo.supportsync.test');
await admin.goto(`${base}/billing/setup?tab=contracts&contract=${contract}`);
await admin.waitForLoadState('networkidle');
await admin.getByRole('tab', { name: /Rates/ }).click().catch(() => {});
const edit = admin.getByRole('button', { name: /^Edit the rate for G0022/ }).first();
await edit.click();
const amount = admin.getByRole('spinbutton', { name: 'Rate', exact: true }).first();
const newAmount = `${100 + Math.floor(Math.random() * 900)}.25`;
await amount.fill(newAmount);
// Starts on the first of the current month, inside the rate's period, so the old amount ends the day before.
const now = new Date();
const fromInput = admin.locator('.bl-set-cell .ant-picker input').first();
// The date box is masked: clicking selects the year, so step back to the month before typing.
await fromInput.click(); await fromInput.press('ArrowLeft'); await fromInput.press('ArrowLeft');
for (const part of [String(now.getMonth() + 1).padStart(2, '0'), '01', String(now.getFullYear())]) await fromInput.pressSequentially(part, { delay: 60 });
await fromInput.press('Enter');
await admin.getByLabel('Contract document and page').fill('ZZTEST amendment 1, page 2');
await admin.screenshot({ path: 'shots/changes_rate_before_save.png' });
await admin.getByRole('button', { name: 'Save this rate' }).click();
await admin.getByText(/Sent for approval as change BC-/).waitFor({ timeout: 15000 }).catch(async (e) => { await admin.screenshot({ path: 'shots/changes_rate_failed.png' }); throw e; });
step('the rate edit was sent for approval');
await admin.screenshot({ path: 'shots/changes_rate_sent.png' });

// 2. The asker sees it under Changes and cannot approve it.
await admin.goto(`${base}/billing/setup?tab=changes`);
await admin.waitForLoadState('networkidle');
const row = admin.locator('tr', { hasText: 'ZZTEST amendment 1, page 2' }).first();
await row.waitFor();
if (await row.getByRole('button', { name: 'Approve' }).count()) throw new Error('The asker can approve their own change');
step('the asker sees the change and has no Approve button');
await admin.screenshot({ path: 'shots/changes_tab_asker.png', fullPage: true });

}

// 3. A second person (the agency admin) approves it.
const second = await signIn(process.env.SEED_ADMIN_EMAIL);
await second.goto(`${base}/billing/setup?tab=changes`);
await second.waitForLoadState('networkidle');
const theirRow = second.locator('tr', { hasText: 'ZZTEST amendment 1, page 2' }).first();
await theirRow.getByRole('button', { name: 'Approve' }).click();
await second.getByText('Approved and applied.').waitFor({ timeout: 15000 });
step('a second person approved it');
await second.getByText('All changes').click(); await second.waitForTimeout(500);
await second.waitForLoadState('networkidle');
await second.screenshot({ path: 'shots/changes_tab_approved.png', fullPage: true });

if (errors.length) console.log('CONSOLE ERRORS:\n' + [...new Set(errors)].join('\n'));
await browser.close();
