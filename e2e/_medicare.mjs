// Billing setup, Medicare: the three lists, and adding an agency enrollment through the form (fictional values).
import { chromium } from 'playwright';

const live = process.argv.includes('--live');
const base = live ? process.env.LIVE_WEB_URL : 'http://localhost:5183';
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1440, height: 950 } });
p.setDefaultTimeout(20000);
const errs = [];
p.on('pageerror', (e) => errs.push(String(e).slice(0, 200)));
p.on('response', (r) => { if (r.status() >= 500) errs.push(`${r.status()} ${new URL(r.url()).pathname.slice(0, 100)}`); });
const flat = (s, max) => s.split('\n').filter(Boolean).join(' | ').slice(0, max);
const said = async () => (await p.locator('.ant-message-notice, .ant-alert-error, .ant-form-item-explain-error').allInnerTexts()).join(' | ').slice(0, 300);

await p.goto(`${base}/sign-in`);
await p.getByLabel('Work email').fill(live ? process.env.LIVE_ADMIN_EMAIL : process.env.SEED_ADMIN_EMAIL);
await p.getByLabel('Password').fill(live ? process.env.LIVE_ADMIN_PASSWORD : process.env.SEED_ADMIN_PASSWORD);
await p.getByRole('button', { name: 'Sign in' }).click();
await p.waitForURL((u) => !u.pathname.startsWith('/sign-in'));
await p.goto(`${base}/billing/setup?tab=medicare`);
await p.waitForTimeout(4000);
console.log('[tab]', flat(await p.locator('.bl-stack').first().innerText(), 900));
if (!(await p.getByText('ZZTEST MAC').count())) {
  await p.getByRole('button', { name: 'Add enrollment' }).click();
  await p.waitForTimeout(1500);
  const m = p.locator('.ant-modal:visible, .ant-drawer:visible').last();
  console.log('[form labels]', (await m.locator('.ant-form-item-label label').allInnerTexts()).join(' | '));
  await m.getByLabel('Enrollment type').click();
  await p.locator('.ant-select-dropdown:visible .ant-select-item-option', { hasText: 'Group' }).click();
  await m.getByLabel('Medicare-enrolled NPI').fill('1234567893');
  await m.getByLabel('PTAN').fill('ZZ0001');
  await m.getByLabel('MAC', { exact: true }).fill('ZZTEST MAC');
  await m.getByLabel('Effective date').click();
  await p.keyboard.type('01012026', { delay: 50 });
  await p.keyboard.press('Enter');
  await m.getByRole('button', { name: /Save|Create/ }).first().click();
  await p.waitForTimeout(3000);
  console.log('[saved]', await said());
}
console.log('[after]', flat(await p.locator('.ant-card', { hasText: 'Medicare enrollments' }).first().innerText(), 400));
await p.screenshot({ path: '/private/tmp/claude-501/s/963864299358/scratchpad/medicare-1.png', fullPage: true });
console.log('errors', [...new Set(errs)].join(' | ') || 'none');
await b.close();
