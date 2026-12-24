// Quick visual check script: signs in with the seeded demo admin and saves screenshots.
// Usage: node --env-file=../api/.env look.mjs /path1 /path2 ...   (optional WIDTH=390 for a phone)
//        node --env-file=../.env look.mjs --live /path ...         (the live site, with LIVE_ADMIN_* from product/.env)
import { chromium } from 'playwright';
const live = process.argv.includes('--live');
const full = process.argv.includes('--full');
const base = live ? process.env.LIVE_WEB_URL : process.env.BASE_URL ?? 'http://localhost:5183';
const email = live ? process.env.LIVE_ADMIN_EMAIL : process.env.SEED_ADMIN_EMAIL;
const password = live ? process.env.LIVE_ADMIN_PASSWORD : process.env.SEED_ADMIN_PASSWORD;
const width = Number(process.env.WIDTH ?? 1440);
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width, height: width < 600 ? 844 : 900 } });
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 300)); });
page.on('pageerror', (e) => errors.push('PAGEERROR ' + String(e.stack).slice(0, 900)));
await page.goto(base + '/sign-in');
await page.getByLabel('Email', { exact: true }).fill(email);
await page.getByLabel('Password').fill(password);
await page.getByRole('button', { name: 'Sign in' }).click();
await page.waitForURL((u) => !u.pathname.startsWith('/sign-in'), { timeout: 15000 });
for (const path of process.argv.slice(2).filter((a) => !a.startsWith('--'))) {
  await page.goto(base + path);
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(500);
  const name = (path.replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '') || 'home') + (width < 600 ? '_m' : '');
  await page.screenshot({ path: `shots/${name}.png`, fullPage: full });
  console.log('shot', name, await page.title());
}
if (errors.length) console.log('CONSOLE ERRORS:\n' + [...new Set(errors)].join('\n'));
await browser.close();
