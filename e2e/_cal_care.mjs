// The appointment's details show coverage as last checked, "Check now", and the telehealth consent warning.
import { chromium } from 'playwright';
const live = process.argv.includes('--live'); const base = live ? process.env.LIVE_WEB_URL : 'http://localhost:5183';
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1440, height: 1000 } }); p.setDefaultTimeout(20000);
const errs = []; p.on('pageerror', (e) => errs.push(String(e))); p.on('response', (r) => { if (r.status() >= 400 && !/sign-in|session/.test(r.url())) errs.push(r.status() + ' ' + r.url().replace(/^https?:\/\/[^/]+/, '')); });
await p.goto(base + '/sign-in'); await p.getByLabel('Work email').fill(live ? process.env.LIVE_ADMIN_EMAIL : process.env.SEED_ADMIN_EMAIL); await p.getByLabel('Password').fill(live ? process.env.LIVE_ADMIN_PASSWORD : process.env.SEED_ADMIN_PASSWORD);
await p.getByRole('button', { name: 'Sign in' }).click(); await p.waitForURL((u) => !u.pathname.startsWith('/sign-in'));
await p.goto(base + '/calendar/schedule'); await p.locator('.cal-page').waitFor();
const entry = p.getByText('ZZTEST video check-in').first(); await entry.waitFor(); await entry.click();
const panel = p.locator('.cal-details, .ant-popover, .ant-drawer').filter({ hasText: 'ZZTEST video check-in' }).last(); await panel.waitFor();
await p.getByText(/Coverage/).first().waitFor();
const text = (await panel.innerText()).replace(/\n+/g, ' | ');
console.log('coverage line:', (/Coverage[^|]*/.exec(text) ?? ['none'])[0].slice(0, 140));
console.log('consent warning:', /No telehealth consent for video visits is on file/.test(text), '| check now button:', await panel.getByRole('button', { name: 'Check now' }).count());
await p.screenshot({ path: 'shots/_cal_care.png' });
console.log('errors:', [...new Set(errs)].slice(0, 5));
await Promise.race([b.close(), new Promise((r) => setTimeout(r, 3000))]); process.exit(0);
