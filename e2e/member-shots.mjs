// Pictures of every page of the member website as the member of member-data.mjs, and the list of what is wrong on each:
// wider than the screen, too small to press, or an error. Look at the pictures; this cannot see the rest.
//   node member-shots.mjs [path …]      env: BASE, SIZES=phone,tablet,web  THEMES=light,dark  LANGS=en,es  OUT=shots/member
import { mkdirSync, readFileSync } from 'node:fs';
import { chromium } from 'playwright';

const base = process.env.BASE ?? 'http://localhost:5183';
const out = process.env.OUT ?? 'shots/member';
const list = (name, all) => (process.env[name] ?? all).split(',');
const VIEW = { phone: [390, 844], tablet: [834, 1194], web: [1440, 900] };
const who = JSON.parse(readFileSync('shots/member.json', 'utf8'));
const paths = process.argv.slice(2).length ? process.argv.slice(2).map((p) => p.replace(/^.*?\/my/, '/my'))
  : ['/my', '/my/messages', '/my/appointments', '/my/appointments/book', '/my/documents', '/my/consents', '/my/care-plan', '/my/health', '/my/insurance', '/my/bills', '/my/settings', '/my/profile', '/my/sign-in', '/my/forgot-password', ...(who.pages ?? [])];
mkdirSync(out, { recursive: true });
const browser = await chromium.launch();
const found = [];
for (const size of list('SIZES', 'phone,tablet,web')) for (const theme of list('THEMES', 'light')) for (const lang of list('LANGS', 'en')) {
  const context = await browser.newContext({ baseURL: base, viewport: { width: VIEW[size][0], height: VIEW[size][1] }, colorScheme: theme, reducedMotion: 'reduce', hasTouch: size !== 'web' });
  await context.addInitScript((l) => { localStorage.setItem('ss-portal-lang', l); localStorage.setItem('supportsync.appearance', 'system'); }, lang);
  await context.request.post('/api/auth/sign-in/email', { data: { email: who.email, password: who.password }, headers: { origin: base } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));
  page.on('response', (r) => { if (r.status() >= 400) errors.push(`${r.status()} ${new URL(r.url()).pathname}`); });
  for (const path of paths) {
    errors.length = 0;
    await page.goto(path);
    await page.waitForLoadState('networkidle').catch(() => {});
    await page.waitForFunction(() => document.querySelector('h1') && !document.querySelector('.ant-skeleton-active, .ant-spin-spinning'), null, { timeout: 30000 }).catch(() => errors.push('never finished loading'));
    await page.waitForTimeout(250);
    const wrong = await page.evaluate(() => {
      const seen = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'; };
      const wrong = [];
      if (document.documentElement.scrollWidth > innerWidth + 1) wrong.push('wider than the screen');
      if (innerWidth <= 900) {
        // What a finger presses: the control, or the label that wraps it. A link inside a sentence is exempt.
        const small = [...document.querySelectorAll('button, a[href], .ant-select, .ant-radio-wrapper, .ant-checkbox-wrapper, input:not([type=radio]):not([type=checkbox]):not([type=file])')]
          .filter((e) => seen(e) && !e.closest('p, .ant-select input') && !(e.tagName === 'INPUT' && e.closest('.ant-select')) && e.getBoundingClientRect().height < 43.5);
        if (small.length) wrong.push(`small to press: ${[...new Set(small.map((e) => `${(e.innerText || e.getAttribute('aria-label') || e.className).toString().trim().slice(0, 24)} ${Math.round(e.getBoundingClientRect().height)}px`))].slice(0, 6).join(', ')}`);
      }
      return wrong;
    });
    const name = `${path.replace(/^\/my\/?/, '').replace(/\W+/g, '-') || 'home'}--${size}-${theme}-${lang}`;
    await page.screenshot({ path: `${out}/${name}.png`, fullPage: true });
    if (errors.length) wrong.push(`errors: ${[...new Set(errors)].join(', ')}`);
    if (wrong.length) found.push(`${name}: ${wrong.join(' | ')}`);
  }
  await context.close();
}
console.log(found.join('\n') || 'nothing found');
await browser.close();
