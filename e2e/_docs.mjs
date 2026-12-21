// Documents walk-through: the workspace (folder, upload, preview, details, search, star, trash) and a referral's files.
import { chromium } from 'playwright';
const live = process.argv.includes('--live');
const base = live ? process.env.LIVE_WEB_URL : 'http://localhost:5183';
const S = '/private/tmp/claude-501/s/963864299358/scratchpad';
const width = Number(process.env.WIDTH ?? 1440);
const sfx = width < 600 ? '_m' : '';
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width, height: width < 600 ? 844 : 900 } });
const errs = []; p.on('pageerror', (e) => errs.push(String(e))); p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text().slice(0, 300)); }); p.on('response', (r) => { if (r.status() >= 400 && !/sign-in|session/.test(r.url())) errs.push(r.status() + ' ' + r.request().method() + ' ' + r.url()); });
const shot = (name) => p.screenshot({ path: `shots/_docs_${name}${sfx}.png` });
const step = async (name, fn) => { try { await fn(); console.log('ok  ', name); } catch (e) { console.log('FAIL', name, '-', String(e.message).split('\n')[0].slice(0, 200)); await shot('fail_' + name.replace(/\W+/g, '_')); } };
await p.goto(base + '/sign-in'); await p.getByLabel('Work email').fill(live ? process.env.LIVE_ADMIN_EMAIL : process.env.SEED_ADMIN_EMAIL); await p.getByLabel('Password').fill(live ? process.env.LIVE_ADMIN_PASSWORD : process.env.SEED_ADMIN_PASSWORD);
await p.getByRole('button', { name: 'Sign in' }).click(); await p.waitForURL((u) => !u.pathname.startsWith('/sign-in'), { timeout: 20000 });
const folder = 'ZZTEST walk ' + Date.now().toString().slice(-5);
await p.goto(base + '/documents'); await p.waitForLoadState('networkidle'); await p.waitForTimeout(800); await shot('home');
await step('new folder', async () => { await p.getByRole('button', { name: 'New folder' }).click(); await p.getByRole('dialog').getByLabel('Name').fill(folder); await p.getByRole('dialog').getByRole('button', { name: 'Create folder' }).click(); await p.locator('.dx-table').getByText(folder).first().waitFor({ timeout: 8000 }); });
await step('open folder', async () => { await p.locator('.dx-table .dx-name', { hasText: folder }).click(); await p.locator('.dx-crumbs').getByText(folder).waitFor({ timeout: 8000 }); });
await step('upload three files', async () => { await p.locator('.dx-toolbar input[type=file]').first().setInputFiles([`${S}/zz fictional referral form.pdf`, `${S}/zz-referral-letter.txt`, `${S}/zz-scan.png`]); await p.locator('.dx-table').getByText('zz-scan.png').waitFor({ timeout: 30000 }); await p.locator('.dx-uploads').getByText(/3 uploads complete/).waitFor({ timeout: 15000 }); });
await shot('folder');
await step('preview the PDF, step to the next file', async () => { await p.locator('.dx-table .dx-name', { hasText: 'zz fictional referral form.pdf' }).click(); await p.locator('.dx-preview .ss-pdf-canvas').first().waitFor({ timeout: 30000 }); await p.waitForTimeout(800); await shot('preview_pdf'); await p.keyboard.press('ArrowRight'); await p.waitForTimeout(1200); await shot('preview_next'); await p.keyboard.press('Escape'); await p.locator('.dx-preview').waitFor({ state: 'detached', timeout: 5000 }); });
await step('details: edit, versions, activity', async () => {
  await p.getByRole('button', { name: 'Actions for zz-referral-letter.txt' }).click(); await p.getByRole('menuitem', { name: /Details, versions/ }).click(); await p.locator('.ant-drawer').getByLabel('Description').fill('Fictional letter for the walk-through.');
  await p.locator('.ant-drawer').getByLabel('Category').click(); await p.locator('.ant-select-item-option', { hasText: 'Referral' }).first().click(); await p.locator('.ant-drawer').getByRole('button', { name: 'Save' }).click(); await p.getByText('Saved.').waitFor({ timeout: 8000 }); await shot('details');
  await p.locator('.ant-drawer').getByRole('tab', { name: /Versions/ }).click(); await p.locator('.ant-drawer input[type=file]').setInputFiles(`${S}/zz-referral-letter.txt`); await p.locator('.ant-drawer').getByText(/exactly the same as the current version/).waitFor({ timeout: 15000 }); await p.locator('.ant-drawer input[type=file]').setInputFiles(`${S}/v2/zz-referral-letter.txt`); await p.locator('.ant-drawer').getByText('Version 2').waitFor({ timeout: 15000 });
  await p.locator('.ant-drawer').getByRole('tab', { name: 'Activity' }).click(); await p.locator('.ant-drawer .dx-activity').getByText(/version/i).first().waitFor({ timeout: 8000 }); await shot('activity'); await p.locator('.ant-drawer-close').click();
});
await step('search finds words inside a file', async () => { await p.getByLabel('Search files').fill('emergency visits'); await p.getByLabel('Search files').press('Enter'); await p.locator('.dx-table').getByText('zz-referral-letter.txt').first().waitFor({ timeout: 8000 }); await shot('search'); await p.getByLabel('Search files').fill(''); await p.waitForTimeout(600); });
await step('select two, star, then trash and restore', async () => {
  await p.getByLabel('Select zz-scan.png').check(); await p.getByLabel('Select zz-referral-letter.txt').check(); await shot('bulk');
  await p.locator('.dx-bulk').getByRole('button', { name: 'Star' }).click(); await p.locator('.dx-table .dx-star').first().waitFor({ timeout: 8000 });
  await p.getByLabel('Select zz-scan.png').check(); await p.locator('.dx-bulk').getByRole('button', { name: 'Move to trash' }).click(); await p.getByRole('dialog').getByRole('button', { name: 'Move to trash' }).click(); await p.locator('.dx-table').getByText('zz-scan.png').waitFor({ state: 'detached', timeout: 8000 });
  await p.locator('.dx-place', { hasText: 'Trash' }).click(); await p.locator('.dx-table').getByText('zz-scan.png').first().waitFor({ timeout: 8000 }); await shot('trash'); await p.getByLabel('Select zz-scan.png').first().check(); await p.locator('.dx-bulk').getByRole('button', { name: 'Restore' }).click(); await p.getByText(/Restored/).first().waitFor({ timeout: 8000 });
});
await step('all files and starred views load', async () => { await p.locator('.dx-place', { hasText: 'All files' }).click(); await p.waitForLoadState('networkidle'); await p.locator('.dx-table .ant-table-row').first().waitFor({ timeout: 8000 }); await shot('all'); await p.locator('.dx-place', { hasText: 'Starred' }).click(); await p.locator('.dx-table').getByText('zz-referral-letter.txt').first().waitFor({ timeout: 8000 }); });
const referral = process.argv.slice(2).find((x) => x.startsWith('/referrals/'));
if (referral) await step('referral: keep the original document', async () => {
  await p.goto(base + referral); await p.waitForLoadState('networkidle'); await p.locator('.ri-files').scrollIntoViewIfNeeded(); await p.locator('.ri-files input[type=file]').first().setInputFiles(`${S}/zz fictional referral form.pdf`);
  await p.locator('.ri-files .dx-table').getByText('zz fictional referral form.pdf').first().waitFor({ timeout: 30000 }); await p.waitForTimeout(500); await p.locator('.ri-files').scrollIntoViewIfNeeded(); await shot('referral');
});
console.log('errors:', [...new Set(errs)].filter((e) => !/deprecated|label` of `value|element.ref|Failed to load resource/.test(e)).slice(0, 10));
await b.close();
