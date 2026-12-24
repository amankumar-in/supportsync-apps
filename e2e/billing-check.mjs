// Walks the billing screens end to end as the demo admin: charge drawer, build claims, approve, prepare a batch, mark it uploaded.
// Usage: BASE_URL=http://localhost:5184 node --env-file=../api/.env billing-check.mjs
import { chromium } from 'playwright';
const base = process.env.BASE_URL ?? 'http://localhost:5183';
const width = Number(process.env.WIDTH ?? 1440);
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width, height: width < 600 ? 844 : 900 } });
const errors = [];
page.on('console', (m) => { if (m.type() === 'error' && !/deprecated|element\.ref/.test(m.text())) errors.push(m.text().slice(0, 300)); });
page.on('pageerror', (e) => errors.push('PAGEERROR ' + String(e.stack).slice(0, 900)));
const shot = async (name) => { await page.waitForTimeout(400); await page.screenshot({ path: `shots/flow_${name}${width < 600 ? '_m' : ''}.png` }); console.log('shot', name); };
const toast = async () => (await page.locator('.ant-message-notice').allInnerTexts()).join(' | ');

await page.goto(base + '/sign-in');
await page.getByLabel('Email', { exact: true }).fill(process.env.AS ? `${process.env.AS}@demo.supportsync.test` : process.env.SEED_ADMIN_EMAIL);
await page.getByLabel('Password').fill(process.env.SEED_ADMIN_PASSWORD);
await page.getByRole('button', { name: 'Sign in' }).click();
await page.waitForURL((u) => !u.pathname.startsWith('/sign-in'), { timeout: 15000 });

const phase = process.env.PHASE ?? 'all';
if (phase === 'all') {
// 1. A held charge in the drawer
await page.goto(base + '/billing/charges?show=held');
await page.waitForLoadState('networkidle');
await page.locator('a.ss-row-link').first().click();
await page.waitForSelector('.ant-drawer-open');
await shot('charge_drawer');
await page.getByRole('tab', { name: /Scrub/ }).click();
await shot('charge_drawer_checks');
await page.getByRole('button', { name: 'Correct' }).click().catch(() => console.log('no correct button'));
await shot('charge_correct');
await page.keyboard.press('Escape');
await page.keyboard.press('Escape');

// 2. Enter a charge form
await page.goto(base + '/billing/charges?add=1');
await page.waitForLoadState('networkidle');
await shot('charge_new');
await page.keyboard.press('Escape');

// 3. Build claims from ready charges
await page.goto(base + '/billing/charges?show=ready');
await page.waitForLoadState('networkidle');
const boxes = page.locator('.ant-table-tbody tr[data-row-key]');
const n = await boxes.count();
console.log('ready rows', n);
if (n) {
  await page.locator('.ant-table-thead .ant-checkbox-input').check();
  await shot('charges_selected');
  await page.locator('.bl-bulkbar').getByRole('button', { name: /Create claims/ }).click();
  await page.waitForTimeout(2500);
  console.log('after build:', await toast());
  await shot('built_modal');
  const review = page.getByRole('button', { name: 'Review drafts' });
  if (await review.count()) await review.click();
}

}
// 4. Drafts and approval
await page.goto(base + '/billing/claims?show=draft');
await page.waitForLoadState('networkidle');
await shot('claims_drafts');
const draft = page.locator('a.ss-row-link').first();
if (await draft.count()) {
  await draft.click();
  await page.waitForLoadState('networkidle');
  await shot('claim_draft');
  await page.getByRole('tab', { name: 'Claim form' }).click();
  await page.waitForTimeout(1200);
  await shot('claim_form_837');
  await page.getByText('CMS-1500 paper form').click();
  await page.waitForTimeout(1200);
  await shot('claim_form_1500');
  await page.getByRole('button', { name: 'Approve' }).click();
  await page.getByRole('dialog').waitFor();
  await shot('approve_modal');
  for (const cb of await page.getByRole('dialog').locator('.ant-checkbox-input').all()) await cb.check();
  await page.getByRole('dialog').getByRole('button', { name: 'Approve' }).click();
  await page.waitForTimeout(2500);
  console.log('after approve:', await toast(), (await page.getByRole('dialog').locator('.ant-alert-error').allInnerTexts()).join(' '));
  await shot('after_approve');
  await page.keyboard.press('Escape');
  const prep = page.getByRole('button', { name: 'Create batch' });
  if (await prep.count()) {
    await prep.click();
    await page.waitForTimeout(3000);
    console.log('after batch:', page.url(), await toast());
    await shot('batch_prepared');
    const mark = page.getByRole('button', { name: 'Mark as uploaded' });
    if (await mark.count()) {
      await page.getByRole('button', { name: 'Show file' }).click();
      await page.waitForTimeout(800);
      await shot('batch_file');
      await mark.click();
      await page.getByPlaceholder(/Confirmation number/).fill('ZZTEST-UPLOAD-2');
      await page.getByRole('dialog').getByRole('button', { name: 'Mark as uploaded' }).click();
      await page.waitForTimeout(2500);
      console.log('after upload:', await toast());
      await shot('batch_sent');
    }
  }
}

// 5. Billing home
await page.goto(base + '/billing');
await page.waitForLoadState('networkidle');
await shot('home_after');

if (errors.length) console.log('CONSOLE ERRORS:\n' + [...new Set(errors)].join('\n'));
await browser.close();
