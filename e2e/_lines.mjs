// The screens that had rows of counter tiles: each loads, has no tile row and shows its counts as text or on its filter.
import { chromium } from 'playwright';
const live = process.argv.includes('--live'); const base = live ? process.env.LIVE_WEB_URL : 'http://localhost:5183';
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1440, height: 1000 } }); p.setDefaultTimeout(20000);
const errs = []; p.on('pageerror', (e) => errs.push(String(e).slice(0, 200))); p.on('response', (r) => { if (r.status() >= 500) errs.push(r.status() + ' ' + r.url().replace(/^https?:\/\/[^/]+/, '')); });
await p.goto(base + '/sign-in'); await p.getByLabel('Work email').fill(live ? process.env.LIVE_ADMIN_EMAIL : process.env.SEED_ADMIN_EMAIL); await p.getByLabel('Password').fill(live ? process.env.LIVE_ADMIN_PASSWORD : process.env.SEED_ADMIN_PASSWORD);
await p.getByRole('button', { name: 'Sign in' }).click(); await p.waitForURL((u) => !u.pathname.startsWith('/sign-in'));
for (const path of ['/notes', '/supervision', '/forms', '/eligibility', '/care-plans/library', '/']) {
  await p.goto(base + path); await p.waitForTimeout(2500);
  const line = await p.locator('.cl-statline, .sv-tiles').first().innerText().catch(() => '');
  console.log(path, '| tiles:', await p.locator('.cl-tiles, .elig-tiles').count(), '| line:', line.replace(/\n+/g, ' ').slice(0, 170));
  await p.screenshot({ path: `shots/_lines${path.replace(/\//g, '_') || '_home'}.png` });
}
console.log('errors:', [...new Set(errs)].slice(0, 5));
await Promise.race([b.close(), new Promise((r) => setTimeout(r, 3000))]); process.exit(0);
