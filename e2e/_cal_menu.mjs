// The calendar's right-click menu, hover text and layout after the change.
import { chromium } from 'playwright';
const live = process.argv.includes('--live'); const base = live ? process.env.LIVE_WEB_URL : 'http://localhost:5183';
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1440, height: 1000 } }); p.setDefaultTimeout(20000);
const errs = []; p.on('pageerror', (e) => errs.push(String(e))); p.on('response', (r) => { if (r.status() >= 400 && !/sign-in|session/.test(r.url())) errs.push(r.status() + ' ' + r.url().replace(/^https?:\/\/[^/]+/, '')); });
await p.goto(base + '/sign-in'); await p.getByLabel('Work email').fill(live ? process.env.LIVE_ADMIN_EMAIL : process.env.SEED_ADMIN_EMAIL); await p.getByLabel('Password').fill(live ? process.env.LIVE_ADMIN_PASSWORD : process.env.SEED_ADMIN_PASSWORD);
await p.getByRole('button', { name: 'Sign in' }).click(); await p.waitForURL((u) => !u.pathname.startsWith('/sign-in'));
for (const view of ['week', 'month', 'schedule']) {
  await p.goto(`${base}/calendar/${view}`); await p.locator('.cal-page').waitFor(); await p.locator('[data-entry]').first().waitFor();
  const entry = p.locator('[data-entry]:not([data-entry^="task_"])').first();
  if (!(await entry.count())) { console.log(view, '| only tasks and holidays are drawn in this view right now; nothing to right-click'); continue; }
  const box = await p.locator('.cal-view-body').boundingBox();
  const hover = (await entry.getAttribute('title')) ?? '';
  await entry.click({ button: 'right' }); await p.locator('.ant-dropdown-menu').last().waitFor(); await p.waitForTimeout(1200);
  const items = (await p.locator('.ant-dropdown:not(.ant-dropdown-hidden) .ant-dropdown-menu-title-content').allInnerTexts()).join(' | ');
  console.log(view, '| body height:', Math.round(box.height), '| hover:', hover.replace(/\n/g, ' / ').slice(0, 110), '| menu:', items.slice(0, 200));
  if (view === 'week') { await p.screenshot({ path: 'shots/_cal_menu.png' }); }
  await p.keyboard.press('Escape');
}
console.log('errors:', [...new Set(errs)].slice(0, 5));
await Promise.race([b.close(), new Promise((r) => setTimeout(r, 3000))]); process.exit(0);
