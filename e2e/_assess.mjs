// The plan's form as the member's assessment: the chart shows it, the author sends it for review, and the screen
// shows the waiting state. Fictional demo data.
import { chromium } from 'playwright';
const live = process.argv.includes('--live'); const base = live ? process.env.LIVE_WEB_URL : 'http://localhost:5183';
const member = process.argv.slice(2).find((x) => /^[0-9a-f-]{36}$/.test(x));
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1440, height: 1000 } });
const errs = []; p.on('pageerror', (e) => errs.push(String(e))); p.on('response', (r) => { if (r.status() >= 400 && !/sign-in|session/.test(r.url())) errs.push(r.status() + ' ' + r.url().replace(/^https?:\/\/[^/]+/, '')); });
await p.goto(base + '/sign-in'); await p.getByLabel('Work email').fill(live ? process.env.LIVE_ADMIN_EMAIL : process.env.SEED_ADMIN_EMAIL); await p.getByLabel('Password').fill(live ? process.env.LIVE_ADMIN_PASSWORD : process.env.SEED_ADMIN_PASSWORD);
await p.getByRole('button', { name: 'Sign in' }).click(); await p.waitForURL((u) => !u.pathname.startsWith('/sign-in'), { timeout: 20000 });
await p.goto(`${base}/o/member/${member}?group=care&tab=chart-assessments`);
const box = p.locator('.cl-plan-assessment'); await box.waitFor({ timeout: 30000 });
console.log('banner:', (await box.locator('.ant-alert').innerText()).replace(/\n+/g, ' | ').slice(0, 260));
await p.screenshot({ path: 'shots/_assess_tab.png' });
// The product's own comprehensive assessment is not offered in "Start a form".
await p.getByRole('button', { name: 'Start a form' }).click(); await p.locator('.ant-modal .ant-select').first().click(); await p.waitForTimeout(600);
const offered = await p.locator('.ant-select-item-option').allInnerTexts(); console.log('comprehensive offered:', offered.some((t) => /comprehensive/i.test(t)), '| options:', offered.length);
await p.keyboard.press('Escape'); await p.keyboard.press('Escape'); await p.locator('.ant-modal-close').first().click().catch(() => {});
const row = box.locator('li', { hasText: /Form C\)/ }).filter({ hasNotText: 'Formulario' }).first();
console.log('row:', (await row.innerText()).replace(/\n+/g, ' | ').slice(0, 160));
await row.getByRole('button', { name: /^(Start|Open)$/ }).click(); await p.waitForURL(/plan-forms\/[0-9a-f-]{36}/, { timeout: 30000 }); await p.waitForSelector('.ss-pdf-canvas', { timeout: 60000 }); await p.waitForTimeout(800);
console.log('buttons:', (await p.locator('.ss-page-head button').allInnerTexts()).join(' | '));
const sendBtn = p.locator('.ss-page-head button', { hasText: 'Send for review' });
if (await sendBtn.count()) {
  await sendBtn.click(); await p.waitForTimeout(500); await p.locator('.ant-modal-footer button', { hasText: 'Send for review' }).click(); await p.waitForTimeout(2000);
  console.log('after send:', (await p.locator('.ant-modal .ant-alert, .pf-alert').allInnerTexts()).join(' | ').replace(/\n+/g, ' ').slice(0, 400));
}
console.log('buttons now:', (await p.locator('.ss-page-head button').allInnerTexts()).join(' | '));
console.log('steps:', (await p.locator('.pf-side .ant-steps').first().innerText()).replace(/\n+/g, ' | ').slice(0, 300));
await p.screenshot({ path: 'shots/_assess_form.png' });
console.log('errors:', [...new Set(errs)].slice(0, 6));
await b.close();
