// Temporary walk of the billing setup screens (fictional data). Usage: node --env-file=../api/.env zz-setup-walk.mjs <contractId>
import { chromium } from 'playwright';
const base = 'http://localhost:5183';
const width = Number(process.env.WIDTH ?? 1440);
const id = process.argv[2];
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width, height: 900 } });
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 300)); });
page.on('pageerror', (e) => errors.push('PAGEERROR ' + String(e).slice(0, 300)));
await page.goto(base + '/sign-in');
await page.getByLabel('Email', { exact: true }).fill(process.env.SEED_ADMIN_EMAIL);
await page.getByLabel('Password').fill(process.env.SEED_ADMIN_PASSWORD);
await page.getByRole('button', { name: 'Sign in' }).click();
await page.waitForURL((u) => !u.pathname.startsWith('/sign-in'));
const shot = async (name, full = true) => { await page.waitForTimeout(500); await page.screenshot({ path: `shots/zz_${name}${width < 600 ? '_m' : ''}.png`, fullPage: full }); console.log('shot', name); };
const step = async (name, fn) => { try { await fn(); } catch (e) { console.log('STEP FAILED', name, String(e).split('\n')[0]); await shot('fail_' + name, false); } };

await page.goto(`${base}/billing/setup?tab=contracts&contract=${id}`);
await page.waitForLoadState('networkidle');
await shot('rates_empty');
if (width >= 768) {
  await step('add', async () => {
    await page.getByRole('button', { name: /Add (a|the first) rate/ }).first().click();
    await page.getByLabel('Service code').fill('g0019');
    await page.getByLabel('Modifier 1').fill('u1');
    await page.getByLabel('Description').fill('ZZTEST sample service');
    await page.getByLabel('Rate', { exact: true }).fill('12.5');
    await shot('rate_editing', false);
    await page.getByLabel('Rate', { exact: true }).press('Enter');
    await page.waitForTimeout(800);
    await shot('rate_needs_clause', false);
    await page.getByLabel('Contract document and page').fill('ZZTEST contract, page 3');
    await page.getByLabel('Contract document and page').press('Enter');
    await page.waitForTimeout(1500);
    await shot('rate_saved_next_row', false);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
  });
  await step('copy', async () => {
    await page.getByRole('button', { name: 'Copy to a new period' }).click();
    await page.getByLabel('The new rates start on').click(); await page.keyboard.type('01012027');
    await page.keyboard.press('Enter');
    await shot('copy_dialog', false);
    await page.getByRole('button', { name: /^Copy \d+ rate/ }).click();
    await page.waitForTimeout(2500);
    await page.getByText(/All \(\d+\)/).click();
    await shot('after_copy', false);
  });
  await step('import', async () => {
    await page.getByRole('button', { name: 'Import from CSV' }).click();
    await page.getByLabel('Or paste the rows here').fill('Code,Modifier 1,Paid,Rate,From,Contract reference\nG0022,U1,Per unit,15.00,2026-01-01,"ZZTEST contract, page 4"\nG0023,,per_encounter,,01/01/2026,\nBAD!,U11,weekly,abc,soon,ref');
    await shot('import_errors', false);
    await page.getByLabel('Or paste the rows here').fill('Code,Modifier 1,Paid,Rate,From,Contract reference\nG0022,U1,Per unit,15.00,2026-01-01,"ZZTEST contract, page 4"\nG0023,,per_encounter,$40,01/01/2026,"ZZTEST contract, page 5"');
    await shot('import_ready', false);
    await page.getByRole('button', { name: /^Load 2 rates/ }).click();
    await page.waitForTimeout(2500);
    await shot('after_import', false);
  });
}
await step('terms', async () => {
  await page.getByRole('tab', { name: 'Terms' }).click();
  await page.waitForTimeout(1200);
  await shot('terms');
  if (width >= 768) {
    await page.getByRole('button', { name: 'Add a reduction step' }).click();
    await page.getByLabel(/^Through/).fill('270');
    await page.getByLabel('Percent less').fill('25');
    await page.getByLabel('Days to file').fill('180');
    await page.getByLabel('Terms confirmed against the signed contract').click();
    await page.getByRole('button', { name: 'Save contract terms' }).click();
    await page.waitForTimeout(800);
    await shot('terms_needs_reference', false);
    await page.getByLabel('Where it was confirmed').fill('ZZTEST: checked by Avery Admin on 12/19/2026 against contract page 2');
    await page.getByRole('button', { name: 'Save contract terms' }).click();
    await page.waitForTimeout(1500);
    await shot('terms_saved');
  }
});
await step('claims', async () => {
  await page.goto(`${base}/billing/setup?tab=claims`);
  await page.waitForLoadState('networkidle');
  await shot('claims');
  if (width >= 768) {
    await page.locator('#s-sod').click();
    await shot('claims_confirm', false);
    await page.getByRole('button', { name: 'Keep two people' }).click();
  }
});
await step('connections', async () => { await page.goto(`${base}/billing/setup?tab=connections`); await page.waitForLoadState('networkidle'); await shot('connections'); });
await step('codes', async () => { await page.goto(`${base}/billing/setup?tab=codes`); await page.waitForLoadState('networkidle'); await shot('codes', false); });
await step('providers', async () => { await page.goto(`${base}/billing/setup?tab=providers`); await page.waitForLoadState('networkidle'); await shot('providers', false); });
await step('contracts', async () => { await page.goto(`${base}/billing/setup?tab=contracts`); await page.waitForLoadState('networkidle'); await shot('contracts', false); });
await step('lookup', async () => { await page.getByRole('button', { name: 'Look up a code' }).click(); await page.getByLabel('Search codes').fill('197'); await page.waitForTimeout(1200); await shot('lookup', false); });
if (errors.length) console.log('CONSOLE ERRORS:\n' + [...new Set(errors)].join('\n'));
await browser.close();
