// Exercises the CRM flows end to end as the demo admin: duplicate warning, lead conversion, merge and undo, public lead form.
import { chromium } from 'playwright';
const base = 'http://localhost:5183';
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.setDefaultTimeout(8000);
const errors = [];
page.on('pageerror', (e) => errors.push('PAGEERROR ' + String(e).slice(0, 300)));
page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('element.ref')) errors.push(m.text().slice(0, 200)); });
const step = async (name, fn) => { try { await fn(); console.log('ok  ', name); } catch (e) { console.log('FAIL', name, String(e).split('\n')[0].slice(0, 200)); await page.screenshot({ path: `shots/fail_${name.replace(/\W+/g, '_')}.png` }); } };
await page.goto(base + '/sign-in');
await page.getByLabel('Email', { exact: true }).fill(process.env.SEED_ADMIN_EMAIL);
await page.getByLabel('Password').fill(process.env.SEED_ADMIN_PASSWORD);
await page.getByRole('button', { name: 'Sign in' }).click();
await page.waitForURL((u) => !u.pathname.startsWith('/sign-in'));

await step('new lead with duplicate warning', async () => {
  await page.goto(base + '/o/lead');
  await page.getByRole('button', { name: /New lead/ }).click();
  await page.getByRole('dialog').getByLabel('First name').fill('ZZTEST Gina');
  await page.getByRole('dialog').getByLabel('Last name').fill('Marsh');
  await page.getByText('This may already exist').waitFor({ timeout: 8000 });
  await page.screenshot({ path: 'shots/crm_dup_warning.png' });
  await page.getByRole('dialog').getByLabel('Phone', { exact: true }).fill('8055550142');
  await page.getByRole('button', { name: 'Add lead' }).first().click();
  await page.waitForURL(/\/o\/lead\/[0-9a-f-]{36}/, { timeout: 10000 });
});
await step('duplicate banner and merge', async () => {
  await page.getByText(/may be the same lead/).waitFor({ timeout: 8000 });
  await page.screenshot({ path: 'shots/crm_dup_banner.png' });
  await page.getByRole('button', { name: /^Merge$/ }).first().click();
  await page.getByRole('button', { name: 'Merge records' }).waitFor();
  await page.screenshot({ path: 'shots/crm_merge.png' });
  await page.getByRole('button', { name: 'Merge records' }).click();
  await page.getByText(/Another record was merged/).waitFor({ timeout: 8000 });
});
await step('undo merge', async () => {
  await page.getByRole('button', { name: 'Undo' }).click();
  await page.getByRole('button', { name: 'Undo merge' }).click();
  await page.getByText('Merge undone').waitFor({ timeout: 8000 });
});
await step('convert lead to member and referral', async () => {
  await page.getByRole('button', { name: 'Convert' }).click();
  await page.getByRole('dialog').getByLabel(/Date of birth/).click();
  await page.keyboard.type('04121980');
  await page.keyboard.press('Enter');
  await page.getByRole('dialog').getByLabel(/Program they are referred to/).click();
  await page.getByTitle('Enhanced Care Management').click();
  await page.screenshot({ path: 'shots/crm_convert.png' });
  await page.getByRole('button', { name: 'Convert', exact: true }).last().click();
  await page.waitForURL(/\/o\/referral\//, { timeout: 10000 });
  await page.waitForLoadState('networkidle');
  await page.screenshot({ path: 'shots/crm_converted_referral.png' });
});
await step('lead form create and public submit', async () => {
  await page.goto(base + '/crm/lead-forms');
  await page.getByRole('button', { name: /New form|Create the first form/ }).first().click();
  await page.getByRole('textbox', { name: /Form name/ }).fill('Website contact form');
  await page.getByRole('button', { name: 'Save' }).click();
  await page.getByText('Form saved').waitFor();
  const href = await page.getByRole('link', { name: 'Preview' }).first().getAttribute('href');
  const pub = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await pub.goto(href);
  await pub.getByLabel('First name').fill('ZZTEST Web');
  await pub.getByLabel('Phone').fill('8055550177');
  await pub.getByRole('checkbox', { name: /agree/ }).check();
  await pub.screenshot({ path: 'shots/crm_public_form_m.png', fullPage: true });
  await pub.getByRole('button', { name: 'Send' }).click();
  await pub.getByText(/Thank you/).waitFor({ timeout: 8000 });
  await pub.close();
});
await step('board view drag', async () => {
  await page.goto(base + '/o/opportunity');
  await page.getByText('Board').click();
  await page.waitForLoadState('networkidle');
  await page.screenshot({ path: 'shots/crm_board.png' });
});
if (errors.length) console.log('ERRORS:\n' + [...new Set(errors)].join('\n'));
await browser.close();
