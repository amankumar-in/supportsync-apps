// Calendar: searching keeps the text out of the address, and the agency's outside-detail switch needs an agreement.
import { chromium } from 'playwright';
const live = process.argv.includes('--live'); const base = live ? process.env.LIVE_WEB_URL : 'http://localhost:5183';
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1440, height: 1000 } }); p.setDefaultTimeout(20000);
const errs = []; const asked = []; p.on('pageerror', (e) => errs.push(String(e))); p.on('request', (r) => { if (/calendar\/search/.test(r.url())) asked.push(`${r.method()} ${new URL(r.url()).search || '(no query)'}`); });
p.on('response', (r) => { if (r.status() >= 400 && !/sign-in|session/.test(r.url())) errs.push(r.status() + ' ' + r.url().replace(/^https?:\/\/[^/]+/, '')); });
await p.goto(base + '/sign-in'); await p.getByLabel('Work email').fill(live ? process.env.LIVE_ADMIN_EMAIL : process.env.SEED_ADMIN_EMAIL); await p.getByLabel('Password').fill(live ? process.env.LIVE_ADMIN_PASSWORD : process.env.SEED_ADMIN_PASSWORD);
await p.getByRole('button', { name: 'Sign in' }).click(); await p.waitForURL((u) => !u.pathname.startsWith('/sign-in'));
await p.goto(base + '/calendar'); await p.locator('.cal-page').waitFor();
await p.getByRole('button', { name: /search/i }).first().click(); const box = p.getByPlaceholder(/search/i).last(); await box.fill('ZZTEST'); await box.press('Enter'); await p.waitForTimeout(2500);
console.log('address after search:', new URL(p.url()).pathname + new URL(p.url()).search, '| requests:', asked.join(', '));
console.log('results shown:', await p.locator('.cal-search-result, .cal-search-row, .cal-search-list li, .cal-search *[role="listitem"]').count(), '| body mentions video check-in:', /video check-in/i.test(await p.locator('body').innerText()));
await p.goto(base + '/admin/scheduling'); await p.getByText('Outside calendars, published links and invitations').waitFor();
const sw = p.getByRole('switch', { name: /Allow staff to send titles and details outside/ }); console.log('switch disabled without an agreement:', await sw.isDisabled(), '| on:', await sw.isChecked());
await p.getByText('Outside calendars, published links and invitations').scrollIntoViewIfNeeded(); await p.screenshot({ path: 'shots/_cal_outside.png' });
console.log('errors:', [...new Set(errs)].slice(0, 5));
await Promise.race([b.close(), new Promise((r) => setTimeout(r, 3000))]); process.exit(0);
