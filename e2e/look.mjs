// Quick visual check script: signs in with the seeded demo admin and saves screenshots.
// Usage: node --env-file=../api/.env look.mjs /path1 /path2 ...   (optional WIDTH=390 for a phone)
import { chromium } from 'playwright';
const base = process.env.BASE_URL ?? 'http://localhost:5183';
const width = Number(process.env.WIDTH ?? 1440);
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width, height: width < 600 ? 844 : 900 } });
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 300)); });
page.on('pageerror', (e) => errors.push('PAGEERROR ' + String(e.stack).slice(0, 900)));
await page.goto(base + '/sign-in');
await page.getByLabel('Work email').fill(process.env.SEED_ADMIN_EMAIL);
await page.getByLabel('Password').fill(process.env.SEED_ADMIN_PASSWORD);
await page.getByRole('button', { name: 'Sign in' }).click();
await page.waitForURL((u) => !u.pathname.startsWith('/sign-in'), { timeout: 15000 });
for (const path of process.argv.slice(2)) {
  await page.goto(base + path);
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(500);
  const name = (path.replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '') || 'home') + (width < 600 ? '_m' : '');
  await page.screenshot({ path: `shots/${name}.png` });
  console.log('shot', name, await page.title());
}
if (errors.length) console.log('CONSOLE ERRORS:\n' + [...new Set(errors)].join('\n'));
await browser.close();
