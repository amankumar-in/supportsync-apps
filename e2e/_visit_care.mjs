// The care side of a video visit on the screens: the history list, an ended visit's outcome and note status,
// "Write note", and the note filled from the visit. Uses the newest ended visit that has a member.
import { chromium } from 'playwright';

const live = process.argv.includes('--live');
const base = live ? process.env.LIVE_WEB_URL : 'http://localhost:5183';
const shot = (n) => `/private/tmp/claude-501/s/963864299358/scratchpad/care-${n}.png`;
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1440, height: 950 } });
p.setDefaultTimeout(20000);
const errs = [];
p.on('pageerror', (e) => errs.push(String(e).slice(0, 200)));
p.on('response', (r) => { if (r.status() >= 500) errs.push(`${r.status()} ${new URL(r.url()).pathname.slice(0, 100)}`); });
const flat = (s, max) => s.split('\n').filter(Boolean).join(' | ').slice(0, max);

await p.goto(`${base}/sign-in`);
await p.getByLabel('Work email').fill(live ? process.env.LIVE_ADMIN_EMAIL : process.env.SEED_ADMIN_EMAIL);
await p.getByLabel('Password').fill(live ? process.env.LIVE_ADMIN_PASSWORD : process.env.SEED_ADMIN_PASSWORD);
await p.getByRole('button', { name: 'Sign in' }).click();
await p.waitForURL((u) => !u.pathname.startsWith('/sign-in'));

await p.goto(`${base}/visits/history`);
await p.waitForTimeout(4000);
console.log('[history]', flat(await p.locator('.ss-page').innerText(), 900));
await p.screenshot({ path: shot(1) });
const row = p.locator('tbody tr', { hasText: 'Completed' }).first();
if (!(await row.count())) { console.log('no completed session to open'); await b.close(); process.exit(0); }
await row.locator('a').first().click();
await p.waitForTimeout(4000);
console.log('[visit]', flat(await p.locator('.vv-card-wide').first().innerText(), 500));
await p.screenshot({ path: shot(2) });
const button = p.getByRole('button', { name: /Write note|Open note/ }).first();
console.log('[button]', await button.innerText());
await button.click();
await p.waitForURL(/\/notes\/[0-9a-f-]{36}/);
await p.waitForTimeout(4000);
console.log('[note]', flat(await p.locator('.ss-page, main').first().innerText(), 900));
await p.screenshot({ path: shot(3), fullPage: true });
await p.goBack();
await p.waitForTimeout(3500);
console.log('[visit after]', flat(await p.locator('.vv-card-wide').first().innerText(), 300));
console.log('errors', [...new Set(errs)].join(' | ') || 'none');
await b.close();
