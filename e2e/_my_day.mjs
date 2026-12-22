// My day on the screens: the page, the card on Home and the appointments above the task list. Desktop and phone width.
import { chromium } from 'playwright';

const live = process.argv.includes('--live');
const base = live ? process.env.LIVE_WEB_URL : 'http://localhost:5183';
const shot = (n) => `/private/tmp/claude-501/s/963864299358/scratchpad/myday-${n}.png`;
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
await p.goto(`${base}/my-day`);
await p.waitForTimeout(4000);
console.log('[page]', flat(await p.locator('.ss-page').innerText(), 900));
await p.screenshot({ path: shot(1) });
await p.goto(`${base}/`);
await p.waitForTimeout(4000);
console.log('[home card]', flat(await p.locator('.md-card').first().innerText().catch(() => 'no card'), 400));
await p.goto(`${base}/tasks`);
await p.waitForTimeout(4000);
console.log('[tasks card]', flat(await p.locator('.md-card').first().innerText().catch(() => 'no card'), 300));
await p.screenshot({ path: shot(2) });
await p.setViewportSize({ width: 390, height: 844 });
await p.goto(`${base}/my-day`);
await p.waitForTimeout(3500);
console.log('[phone] page wider than the screen:', await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1));
await p.screenshot({ path: shot(3) });
console.log('errors', [...new Set(errs)].join(' | ') || 'none');
await b.close();
