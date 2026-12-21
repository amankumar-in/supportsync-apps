// Plan forms, second half: finalize, record sending, record the plan's confirmation, start a correction.
import { chromium } from 'playwright';
const base = process.argv.includes('--live') ? process.env.LIVE_WEB_URL : 'http://localhost:5183';
const live = process.argv.includes('--live');
const width = Number(process.env.WIDTH ?? 1440);
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width, height: width < 600 ? 844 : 900 } });
const errs = []; p.on('pageerror', (e) => errs.push(String(e))); p.on('console', async (m) => { if (m.type() === 'error') errs.push(m.text() === 'Object' ? 'OBJ ' + (await Promise.all(m.args().map((a) => a.jsonValue().then((v) => JSON.stringify(v)).catch(() => '?')))).join(' ').slice(0, 400) : m.text()); }); p.on('response', (r) => { if (r.status() >= 400 && !/sign-in|session/.test(r.url())) errs.push(r.status() + ' ' + r.url()); });
const sfx = width < 600 ? '_m' : '';
await p.goto(base + '/sign-in'); await p.getByLabel('Work email').fill(live ? process.env.LIVE_ADMIN_EMAIL : process.env.SEED_ADMIN_EMAIL); await p.getByLabel('Password').fill(live ? process.env.LIVE_ADMIN_PASSWORD : process.env.SEED_ADMIN_PASSWORD);
await p.getByRole('button', { name: 'Sign in' }).click(); await p.waitForURL((u) => !u.pathname.startsWith('/sign-in'), { timeout: 20000 });
await p.goto(base + process.argv.slice(2).find((x) => x.startsWith('/'))); await p.waitForSelector('.ss-pdf-canvas', { timeout: 60000 }); await p.waitForLoadState('networkidle'); await p.waitForTimeout(1500);
const status = async () => (await p.locator('.ss-page-head .ant-tag').first().innerText());
const shot = (name) => p.screenshot({ path: `shots/_pf_${name}${sfx}.png` });
console.log('status', await status());
if (process.argv.includes('--shot-only')) { await shot('view'); await p.screenshot({ path: `shots/_pf_view_full${sfx}.png`, fullPage: true }); }
else {
  await p.getByRole('button', { name: 'Finalize' }).click(); await p.waitForTimeout(600); await shot('finalize');
  await p.getByRole('dialog').getByRole('button', { name: 'Finalize' }).click(); await p.waitForTimeout(600); await shot('finalize_unchecked');
  await p.getByRole('dialog').getByRole('checkbox').last().check(); await p.getByRole('dialog').getByRole('button', { name: 'Finalize' }).click(); await p.waitForTimeout(2500);
  console.log('after finalize', await status(), '| dialog problem:', await p.getByRole('dialog').locator('.ant-alert-error').innerText().catch(() => 'none'));
  await shot('final');
  if (await p.getByRole('button', { name: 'Record sending' }).count()) {
    await p.getByRole('button', { name: 'Record sending' }).click(); await p.waitForTimeout(600); await shot('send');
    await p.getByLabel('Confirmation or reference shown when sending').fill('Upload 4411'); await p.getByRole('dialog').getByRole('button', { name: 'Record sending' }).click(); await p.waitForTimeout(2000);
    console.log('after send', await status());
    await p.getByRole('button', { name: 'Record the plan’s confirmation' }).click(); await p.waitForTimeout(600);
    await p.getByRole('dialog').getByRole('button', { name: 'Record confirmation' }).click(); await p.waitForTimeout(500); await shot('confirm_empty');
    await p.getByLabel('The plan’s confirmation number, or how the plan confirmed it').fill('CCH-778'); await p.getByRole('dialog').getByRole('button', { name: 'Record confirmation' }).click(); await p.waitForTimeout(2000);
    console.log('after confirm', await status()); await shot('confirmed');
    await p.getByRole('button', { name: 'Make a correction' }).click(); await p.waitForTimeout(500);
    await p.getByLabel('What is being corrected, and why').fill('Fictional: the referrer’s phone number was wrong.'); await p.getByRole('dialog').getByRole('button', { name: 'Start the correction' }).click();
    await p.waitForTimeout(3000); console.log('correction url', p.url(), await status()); await shot('correction');
  }
}
console.log('side:', (await p.locator('.pf-side').innerText().catch(() => '')).replace(/\n+/g, ' | ').slice(0, 1200));
console.log('errors:', [...new Set(errs)].filter((e) => !/deprecated|label` of `value|element.ref/.test(e)).slice(0, 8));
await b.close();
