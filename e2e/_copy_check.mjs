// Reads the activity panel and the outreach attempt dialog as they are worded on the site. Saves nothing.
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';

const live = process.argv.includes('--live');
const base = live ? process.env.LIVE_WEB_URL : 'http://localhost:5183';
const state = JSON.parse(readFileSync('/private/tmp/claude-501/s/963864299358/scratchpad/fresh/state-live.json', 'utf8'));
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1440, height: 950 } });
p.setDefaultTimeout(20000);
const errs = [];
p.on('pageerror', (e) => errs.push(String(e).slice(0, 200)));
const flat = (s, max) => s.split('\n').filter(Boolean).join(' | ').slice(0, max);

await p.goto(`${base}/sign-in`);
await p.getByLabel('Work email').fill(live ? process.env.LIVE_ADMIN_EMAIL : process.env.SEED_ADMIN_EMAIL);
await p.getByLabel('Password').fill(live ? process.env.LIVE_ADMIN_PASSWORD : process.env.SEED_ADMIN_PASSWORD);
await p.getByRole('button', { name: 'Sign in' }).click();
await p.waitForURL((u) => !u.pathname.startsWith('/sign-in'));
await p.goto(`${base}/o/member/${state.memberId}`);
await p.waitForTimeout(4000);
await p.locator('.ss-activity .ant-segmented-item').filter({ hasText: 'Call' }).click();
await p.waitForTimeout(600);
console.log('[panel]', flat(await p.locator('.ss-activity-composer').innerText(), 300));
await p.getByRole('button', { name: 'Log a call' }).click();
await p.waitForTimeout(2500);
const d = p.locator('.ant-modal:visible').last();
console.log('[title]', await d.locator('.ant-modal-title').innerText());
console.log('[labels]', (await d.locator('.ant-form-item-label label').allInnerTexts()).join(' | '));
await p.screenshot({ path: '/private/tmp/claude-501/s/963864299358/scratchpad/copy-1.png' });
console.log('errors', errs.join(' | ') || 'none');
await b.close();
