// The main journeys at phone, tablet and computer size (NFR-220): staff sign in and go through the day's screens; a member opens
// the member website in English and in Spanish. Fails on a screen that never loads, is wider than the window or raises an error.
//   node --env-file=../api/.env journeys.mjs        env: BASE (default http://localhost:5183), BROWSER=chromium|firefox|webkit, BROWSER_PATH
// The member part signs in as the member of member-data.mjs when shots/member.json is there, else it checks the sign-in page.
import { existsSync, readFileSync } from 'node:fs';
import * as playwright from 'playwright';

const base = process.env.BASE ?? 'http://localhost:5183';
const SIZES = [[375, 812], [820, 1180], [1440, 900]];
const member = existsSync('shots/member.json') ? JSON.parse(readFileSync('shots/member.json', 'utf8')) : null;
const browser = await playwright[process.env.BROWSER ?? 'chromium'].launch(process.env.BROWSER_PATH ? { executablePath: process.env.BROWSER_PATH } : {});
const problems = []; let looked = 0;

async function open(width, height) {
  const context = await browser.newContext({ baseURL: base, viewport: { width, height }, reducedMotion: 'reduce' });
  const page = await context.newPage(); page.setDefaultTimeout(60000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message.slice(0, 200)));
  page.on('response', (r) => { if (r.status() >= 500) errors.push(`${r.status()} ${new URL(r.url()).pathname}`); });
  return { context, page, errors };
}

async function step(page, errors, name, go) {
  errors.length = 0; looked += 1;
  try {
    await go();
    await page.waitForFunction(() => document.querySelector('h1, .cal-title') && !document.querySelector('.ant-skeleton-active, .ant-spin-spinning'), null, { timeout: 60000 });
    if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)) problems.push(`${name}: wider than the screen`);
  } catch (error) { problems.push(`${name}: ${String(error.message).split('\n')[0]}`); }
  if (errors.length) problems.push(`${name}: ${[...new Set(errors)].join(', ')}`);
}

for (const [width, height] of SIZES) {
  const staff = await open(width, height);
  await step(staff.page, staff.errors, `${width} staff sign-in`, async () => {
    await staff.page.goto('/sign-in');
    await staff.page.getByLabel('Email', { exact: true }).fill(process.env.SEED_ADMIN_EMAIL);
    await staff.page.getByLabel('Password', { exact: true }).fill(process.env.SEED_ADMIN_PASSWORD);
    await staff.page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await staff.page.waitForURL((u) => !u.pathname.startsWith('/sign-in'));
  });
  for (const path of ['/', '/o/member', '/tasks', '/calendar']) await step(staff.page, staff.errors, `${width} ${path}`, () => staff.page.goto(path));
  await step(staff.page, staff.errors, `${width} open a member`, async () => {
    await staff.page.goto('/o/member');
    // The whole row opens. Its name is pressed, because a value beside it can be changed in place.
    await staff.page.locator('.ant-table-tbody tr.ant-table-row b').first().click();
    await staff.page.waitForURL((u) => /\/o\/member\/[0-9a-f-]{36}/.test(u.pathname));
  });
  await staff.context.close();

  for (const lang of ['en', 'es']) {
    const m = await open(width, height);
    await m.context.addInitScript((l) => localStorage.setItem('ss-portal-lang', l), lang);
    await step(m.page, m.errors, `${width} ${lang} member sign-in`, () => m.page.goto('/my/sign-in'));
    if (member) {
      await m.context.request.post('/api/auth/sign-in/email', { data: { email: member.email, password: member.password }, headers: { origin: base } });
      for (const path of ['/my', '/my/messages', '/my/appointments', '/my/documents']) await step(m.page, m.errors, `${width} ${lang} ${path}`, () => m.page.goto(path));
    }
    await m.context.close();
  }
}
await browser.close();
console.log(`${looked} screens looked at${member ? '' : ' (member sign-in only: run member-data.mjs first for the signed-in pages)'}`);
console.log(problems.join('\n') || 'nothing found');
process.exit(problems.length ? 1 : 0);
