// Admin › Video visits: the screen loads, a change saves by itself, and the consent wording needs an approval.
import { chromium } from 'playwright';
const live = process.argv.includes('--live'); const base = live ? process.env.LIVE_WEB_URL : 'http://localhost:5183';
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1440, height: 1000 } }); p.setDefaultTimeout(20000);
const errs = []; p.on('pageerror', (e) => errs.push(String(e))); p.on('response', (r) => { if (r.status() >= 400 && !/sign-in|session/.test(r.url())) errs.push(r.status() + ' ' + r.url().replace(/^https?:\/\/[^/]+/, '')); });
await p.goto(base + '/sign-in'); await p.getByLabel('Work email').fill(live ? process.env.LIVE_ADMIN_EMAIL : process.env.SEED_ADMIN_EMAIL); await p.getByLabel('Password').fill(live ? process.env.LIVE_ADMIN_PASSWORD : process.env.SEED_ADMIN_PASSWORD);
await p.getByRole('button', { name: 'Sign in' }).click(); await p.waitForURL((u) => !u.pathname.startsWith('/sign-in'));
await p.goto(base + '/admin/video-visits'); await p.getByRole('heading', { name: 'Video visits' }).waitFor();
await p.getByText('The join link').waitFor();
console.log('sections:', (await p.locator('.cals-section h2, .cals-section h3, .cals-section-title').allInnerTexts()).join(' | ').slice(0, 400));
console.log('consent state:', (await p.locator('.ant-alert', { hasText: /Not in use|Approved by/ }).innerText()).replace(/\n+/g, ' ').slice(0, 160));
const late = p.locator('#vs-late'); const was = await late.inputValue(); await late.fill(was === '10' ? '12' : '10'); await late.blur(); await p.waitForTimeout(1500);
await p.reload(); await p.getByText('The join link').waitFor(); console.log('late minutes saved:', was, '->', await p.locator('#vs-late').inputValue());
await p.locator('#vs-late').fill(was); await p.locator('#vs-late').blur(); await p.waitForTimeout(1200);
await p.screenshot({ path: 'shots/_visit_settings.png', fullPage: true });
console.log('errors:', [...new Set(errs)].slice(0, 5));
await Promise.race([b.close(), new Promise((r) => setTimeout(r, 3000))]); process.exit(0);
