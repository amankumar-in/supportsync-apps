import { chromium } from 'playwright';
const live = process.argv.includes('--live'); const base = live ? process.env.LIVE_WEB_URL : 'http://localhost:5183';
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1440, height: 1000 } }); p.setDefaultTimeout(20000);
const errs = []; p.on('pageerror', (e) => errs.push(String(e))); p.on('response', (r) => { if (r.status() >= 400 && !/sign-in|session/.test(r.url())) errs.push(r.status() + ' ' + r.url().replace(/^https?:\/\/[^/]+/, '')); });
await p.goto(base + '/sign-in'); await p.getByLabel('Work email').fill(live ? process.env.LIVE_ADMIN_EMAIL : process.env.SEED_ADMIN_EMAIL); await p.getByLabel('Password').fill(live ? process.env.LIVE_ADMIN_PASSWORD : process.env.SEED_ADMIN_PASSWORD);
await p.getByRole('button', { name: 'Sign in' }).click(); await p.waitForURL((u) => !u.pathname.startsWith('/sign-in'));
let path = process.argv.slice(2).find((x) => x.startsWith('/'));
if (!path) { await p.goto(base + '/referrals'); const first = p.locator('a[href^="/referrals/"], a[href^="/o/referral/"]').first(); await first.waitFor(); path = await first.getAttribute('href'); }
await p.goto(base + path); const sec = p.locator('section[aria-label="Activity"]'); await sec.waitFor(); await sec.scrollIntoViewIfNeeded(); await p.waitForTimeout(1200);
await sec.getByText('Every change to this referral').click(); await p.waitForTimeout(1500);
console.log('history rows:', await sec.locator('.ant-table-row').count());
console.log('activity section:', (await sec.innerText()).replace(/\n+/g, ' | ').slice(0, 300));
await p.screenshot({ path: 'shots/_ref_activity.png' });
console.log('errors:', [...new Set(errs)].slice(0, 5));
await Promise.race([b.close(), new Promise((r) => setTimeout(r, 3000))]); process.exit(0);
