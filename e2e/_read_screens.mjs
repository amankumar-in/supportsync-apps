// Reads the main screens as text and pictures, to judge labels as the person using each screen.
import { chromium } from 'playwright';

const live = process.argv.includes('--live');
const base = live ? process.env.LIVE_WEB_URL : 'http://localhost:5183';
const dir = '/private/tmp/claude-501/s/963864299358/scratchpad/read';
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1440, height: 950 } });
p.setDefaultTimeout(20000);
const errs = [];
p.on('pageerror', (e) => errs.push(String(e).slice(0, 200)));
p.on('response', (r) => { if (r.status() >= 500) errs.push(`${r.status()} ${new URL(r.url()).pathname.slice(0, 100)}`); });
await p.goto(`${base}/sign-in`);
await p.getByLabel('Work email').fill(live ? process.env.LIVE_ADMIN_EMAIL : process.env.SEED_ADMIN_EMAIL);
await p.getByLabel('Password').fill(live ? process.env.LIVE_ADMIN_PASSWORD : process.env.SEED_ADMIN_PASSWORD);
await p.getByRole('button', { name: 'Sign in' }).click();
await p.waitForURL((u) => !u.pathname.startsWith('/sign-in'));

const pages = process.argv.filter((a) => a.startsWith('/'));
for (const path of pages) {
  await p.goto(base + path); await p.waitForTimeout(3500);
  const name = path.replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '') || 'home';
  await p.screenshot({ path: `${dir}/${name}.png` });
  const text = await p.locator('main, .ss-page, #root').first().innerText().catch(() => '');
  console.log(`\n== ${path}\n` + text.split('\n').map((l) => l.trim()).filter(Boolean).join(' | ').slice(0, 1800));
}
console.log('\nerrors', errs.length ? errs : 'none');
await b.close();
