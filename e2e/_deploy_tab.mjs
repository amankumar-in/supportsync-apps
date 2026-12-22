// The proof for "no blank page after a release": a tab is opened on the live site BEFORE a deploy, this script waits
// until the site serves a new build, then opens screens in that same tab (never reloading it itself) and records
// what happened on each: files that were not found, whether the page reloaded, and whether the screen has content.
import { chromium } from 'playwright';

const base = process.env.LIVE_WEB_URL;
const entryOf = async () => ((await (await fetch(`${base}/index.html`, { cache: 'no-store' })).text()).match(/assets\/index-[\w-]+\.js/) ?? ['?'])[0];
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1440, height: 950 } });
p.setDefaultTimeout(20000);
await p.goto(`${base}/sign-in`);
await p.getByLabel('Work email').fill(process.env.LIVE_ADMIN_EMAIL);
await p.getByLabel('Password').fill(process.env.LIVE_ADMIN_PASSWORD);
await p.getByRole('button', { name: 'Sign in' }).click();
await p.waitForURL((u) => !u.pathname.startsWith('/sign-in'));
await p.waitForTimeout(3000);
const before = await entryOf();
const release = () => p.evaluate(() => document.documentElement.dataset.release);
console.log('tab opened on build', before, 'release', await release());

const deadline = Date.now() + 40 * 60_000;
let after = before;
while (after === before && Date.now() < deadline) { await new Promise((r) => setTimeout(r, 15_000)); after = await entryOf().catch(() => before); }
if (after === before) { console.log('no new build appeared in 40 minutes'); await b.close(); process.exit(1); }
console.log('site now serves build', after, '; the tab still runs', await release());
await new Promise((r) => setTimeout(r, 20_000)); // let the new container settle

let loads = 0; const missing = []; const pageErrors = [];
p.on('framenavigated', (f) => { if (f === p.mainFrame() && !f.url().includes('#')) loads += 1; });
p.on('response', (r) => { if (r.status() >= 400 && /\/assets\//.test(r.url())) missing.push(`${r.status()} ${new URL(r.url()).pathname}`); });
p.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)));
const reloadsBefore = await p.evaluate(() => performance.getEntriesByType('navigation').length);

for (const name of ['Tasks', 'Calendar', 'Members', 'Referrals', 'Clinical', 'Billing', 'Documents', 'Reports', 'Partners', 'Inbox', 'Home']) {
  const marker = await p.evaluate(() => (window.__tab ??= Math.random().toString(36).slice(2)));
  await p.locator('.ant-layout-sider, nav').getByText(name, { exact: true }).first().click();
  await p.waitForTimeout(4000);
  const sameTab = (await p.evaluate(() => window.__tab)) === marker; // false when the page was reloaded
  const text = (await p.locator('#ss-main').innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
  console.log(`${name}: ${text.length > 40 ? 'content' : 'BLANK'} (${text.length} chars)${sameTab ? '' : ' · page reloaded'}${/Something went wrong|Update available/.test(text) ? ' · ERROR SCREEN' : ''}`);
}
console.log('files not found:', missing.length ? missing : 'none');
console.log('page errors:', pageErrors.length ? pageErrors : 'none');
console.log('tab release at the end:', await release(), '(navigation entries before the walk:', reloadsBefore, ')');
await b.close();
