// A screen whose file can't be loaded must never leave a blank page: the app reloads once, and if the file is still
// missing it shows an error screen with a way out. The failure is reported to the server.
import { chromium } from 'playwright';

const live = process.argv.includes('--live');
const base = live ? process.env.LIVE_WEB_URL : 'http://localhost:5183';
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1440, height: 950 } });
p.setDefaultTimeout(20000);
await p.goto(`${base}/sign-in`);
await p.getByLabel('Work email').fill(live ? process.env.LIVE_ADMIN_EMAIL : process.env.SEED_ADMIN_EMAIL);
await p.getByLabel('Password').fill(live ? process.env.LIVE_ADMIN_PASSWORD : process.env.SEED_ADMIN_PASSWORD);
await p.getByRole('button', { name: 'Sign in' }).click();
await p.waitForURL((u) => !u.pathname.startsWith('/sign-in'));
await p.waitForTimeout(2500);

let loads = 0; const reports = [];
p.on('framenavigated', (f) => { if (f === p.mainFrame()) loads += 1; });
p.on('request', (r) => { if (r.url().includes('/api/client-errors') && r.method() === 'POST') reports.push(JSON.parse(r.postData() ?? '{}').kind); });
// The reports screen's files are "gone", as after a release that did not keep the old build.
const pattern = live ? /assets\/ReportsHome[\w-]*\.js/ : /modules\/reports\/ReportsHome/;
await p.route(pattern, (route) => (route.request().resourceType() === 'script' ? route.abort() : route.continue()));
await p.getByText('Reports', { exact: true }).first().click();
await p.waitForTimeout(7000);
const text = (await p.locator('body').innerText()).split('\n').filter(Boolean).join(' | ');
console.log('reloads after the failure:', loads);
console.log('screen shows:', /Update available/.test(text) ? 'Update available + Reload/Home' : text.slice(0, 200));
console.log('menu still there:', await p.getByText('Tasks', { exact: true }).count() > 0);
console.log('reported to server:', reports);
// Going elsewhere clears the error.
await p.unroute(pattern);
await p.getByText('Tasks', { exact: true }).first().click(); await p.waitForTimeout(3000);
console.log('another screen works after it:', await p.getByRole('heading', { name: /Tasks|My tasks/ }).count() > 0 || /My tasks/.test(await p.locator('body').innerText()));
await b.close();
