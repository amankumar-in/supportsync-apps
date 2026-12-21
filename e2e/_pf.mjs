// Plan forms walk-through: the referral page's forms card, starting the plan's referral form, filling on the PDF.
import { chromium } from 'playwright';
const live = process.argv.includes('--live');
const base = live ? process.env.LIVE_WEB_URL : 'http://localhost:5183';
const width = Number(process.env.WIDTH ?? 1440);
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width, height: width < 600 ? 844 : 900 }, deviceScaleFactor: 1 });
const errs = []; p.on('pageerror', (e) => errs.push(String(e))); p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); }); p.on('response', (r) => { if (r.status() >= 400 && !/sign-in|session/.test(r.url())) errs.push(r.status() + ' ' + r.url()); });
const sfx = width < 600 ? '_m' : '';
await p.goto(base + '/sign-in'); await p.getByLabel('Work email').fill(live ? process.env.LIVE_ADMIN_EMAIL : process.env.SEED_ADMIN_EMAIL); await p.getByLabel('Password').fill(live ? process.env.LIVE_ADMIN_PASSWORD : process.env.SEED_ADMIN_PASSWORD);
await p.getByRole('button', { name: 'Sign in' }).click(); await p.waitForURL((u) => !u.pathname.startsWith('/sign-in'), { timeout: 20000 });
const target = process.argv.slice(2).find((x) => x.startsWith('/'));
if (target) await p.goto(base + target);
else { await p.goto(base + '/referrals?view=all'); await p.waitForLoadState('networkidle'); await p.waitForTimeout(800); await p.locator('.ant-table-row').first().click(); }
await p.waitForLoadState('networkidle'); await p.waitForTimeout(1500);
await p.screenshot({ path: `shots/_pf_referral${sfx}.png`, fullPage: true });
const card = p.locator('section[aria-label="Plan forms"]');
console.log('card:', (await card.innerText().catch(() => 'NO CARD')).replace(/\n+/g, ' | ').slice(0, 700));
const open = (process.env.FORM ? card.locator('li', { hasText: process.env.FORM }) : card).getByRole('button', { name: /^(Start|Open)$/ }).first();
if (await open.count()) {
  await open.click(); await p.waitForURL(/plan-forms\/[0-9a-f-]{36}/, { timeout: 30000 }).catch(() => {});
  await p.waitForSelector('.ss-pdf-canvas', { timeout: 60000 }).catch(() => {}); await p.waitForLoadState('networkidle'); await p.waitForTimeout(2500);
  console.log('url:', p.url());
  await p.screenshot({ path: `shots/_pf_form${sfx}.png` });
  console.log('controls on page 1:', await p.locator('.ss-pdf-page[data-page="1"] [data-control]').count(), 'inputs:', await p.locator('input.pf-input, textarea.pf-input').count(), 'checks:', await p.locator('button.pf-check').count());
  const input = p.locator('input.pf-input, textarea.pf-input').first();
  if (await input.count()) { await input.scrollIntoViewIfNeeded(); await input.fill('Fictional entry'); await input.blur(); await p.waitForTimeout(1800); console.log('save state:', await p.locator('.pf-save').innerText().catch(() => '')); }
  const check = p.locator('button.pf-check').first();
  if (await check.count()) { await check.scrollIntoViewIfNeeded(); await check.click(); await p.waitForTimeout(1800); console.log('check on:', await check.getAttribute('aria-checked'), 'save state:', await p.locator('.pf-save').innerText().catch(() => '')); await p.screenshot({ path: `shots/_pf_form_checked${sfx}.png` }); }
  await p.evaluate(() => document.querySelector('.pf-scroll')?.scrollTo(0, 0)); await p.evaluate(() => window.scrollTo(0, 0));
  await p.screenshot({ path: `shots/_pf_form_full${sfx}.png`, fullPage: true });
  console.log('side:', (await p.locator('.pf-side').innerText().catch(() => '')).replace(/\n+/g, ' | ').slice(0, 900));
  const fin = p.getByRole('button', { name: 'Finalize' });
  if (await fin.count() && await fin.isEnabled()) { await fin.click(); await p.waitForTimeout(800); await p.screenshot({ path: `shots/_pf_finalize${sfx}.png` }); }
}
console.log('errors:', [...new Set(errs)].filter((e) => !/deprecated|label` of `value/.test(e)).slice(0, 8));
await b.close();
