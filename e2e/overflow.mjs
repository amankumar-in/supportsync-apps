// Finds pages that scroll sideways and tables wider than their frame, at the widths people use.
// Local: node --env-file=api/.env e2e/overflow.mjs   Live: node --env-file=.env e2e/overflow.mjs --live   One page: PAGES=/billing
import { chromium } from 'playwright';
const live = process.argv.includes('--live'); const base = live ? process.env.LIVE_WEB_URL : 'http://localhost:5183';
const widths = (process.env.WIDTHS ?? '1440,1280,1024,768,375,320').split(',').map(Number);
const PAGES = process.env.PAGES?.split(',') ?? ['/', '/inbox', '/tasks', '/calendar', '/o/member', '/referrals', '/referrals-out', '/o/episode', '/o/authorization', '/notes', '/o/note', '/visits', '/visits/history', '/billing', '/billing/charges', '/billing/claims', '/billing/remittances', '/billing/denials', '/billing/batches', '/billing/eligibility', '/billing/statements', '/documents', '/documents/signing', '/reports', '/reports/new', '/staff', '/staff/assignment', '/staff/credentials', '/partners', '/notifications', '/settings', '/admin', '/admin/forms', '/admin/todo', '/admin/exchange', '/o/coverage', '/o/service_line', '/o/claim', '/o/task', '/o/program', '/o/payer'];
const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 1440, height: 950 } }); const p = await ctx.newPage();
await p.goto(`${base}/sign-in`); await p.getByLabel('Email', { exact: true }).fill(live ? process.env.LIVE_ADMIN_EMAIL : process.env.SEED_ADMIN_EMAIL); await p.getByLabel('Password').fill(live ? process.env.LIVE_ADMIN_PASSWORD : process.env.SEED_ADMIN_PASSWORD);
await p.getByRole('button', { name: 'Sign in' }).click(); await p.waitForURL((u) => !u.pathname.startsWith('/sign-in'));
// Ready means that nothing is loading any more, at most 8 seconds.
const ready = async (p) => { await p.waitForTimeout(500); await p.waitForFunction(() => document.querySelector('main') && !document.querySelector('main .ant-skeleton, main .ant-spin-spinning, .ss-center-screen'), null, { timeout: 8000, polling: 200 }).catch(() => {}); await p.waitForTimeout(300); };
// Several tabs share the pages, or the run takes half an hour.
const TABS = Number(process.env.TABS ?? 4); const tabs = [p, ...await Promise.all(Array.from({ length: TABS - 1 }, () => ctx.newPage()))];
const share = async (list, work) => { const left = [...list]; await Promise.all(tabs.map(async (tab) => { for (let at = left.shift(); at !== undefined; at = left.shift()) await work(tab, at); })); };
// The sidebar's own links and the section tabs are added, so a page is not missed because it is not on the list above.
const seen = new Set(PAGES);
if (!process.env.PAGES) {
  await share(['/', '/billing', '/admin', '/clinical', '/reports', '/documents', '/staff', '/referrals', '/partners', '/calendar', '/members'], async (tab, start) => { await tab.goto(`${base}${start}`); await ready(tab); for (const h of await tab.$$eval('a[href^="/"]', (as) => as.map((a) => a.getAttribute('href')))) if (!/[0-9a-f]{8}-|sign/.test(h)) seen.add(h.split('#')[0]); });
  // One record of every type, because a record page holds more than its list.
  const types = await p.evaluate(async () => { const meta = await (await fetch('/api/meta', { credentials: 'include' }).catch(() => null))?.json().catch(() => null); return (meta?.objects ?? []).map((o) => o.key); });
  await share(types, async (tab, at) => { await tab.goto(`${base}/o/${at}`).catch(() => {}); await ready(tab); const to = await tab.evaluate(() => document.querySelector('.ss-row-link')?.getAttribute('href') ?? null); if (to) seen.add(to); });
  console.log(`${seen.size} pages found`);
}
let bad = 0;
await share(seen, async (p, path) => {
  const out = [];
  for (const w of widths) {
    await p.setViewportSize({ width: w, height: 950 }); if (w === widths[0]) { await p.goto(`${base}${path}`).catch(() => {}); await ready(p); } else await p.waitForTimeout(900);
    const r = await p.evaluate(() => {
      const main = document.querySelector('main') ?? document.body; const pageOver = Math.max(document.documentElement.scrollWidth - innerWidth, main.scrollWidth - main.clientWidth);
      const tables = [...document.querySelectorAll('.ant-table-content, .ant-table-body, .ant-table-container')].map((t) => Math.round(t.scrollWidth - t.clientWidth)).filter((x) => x > 2);
      const cut = [...document.querySelectorAll('.ant-table table')].map((t) => { const f = t.closest('.ant-table-wrapper').parentElement.getBoundingClientRect(); return Math.round(t.getBoundingClientRect().right - f.right); }).filter((x) => x > 2);
      return { pageOver, inside: Math.max(0, ...tables), cut: Math.max(0, ...cut), missing: /Page not found/.test(document.body.innerText) };
    });
    if (r.missing) { out.length = 0; out.push('not a page'); break; }
    if (r.pageOver > 2) out.push(`${w}: page +${r.pageOver}`); else if (r.inside || r.cut) out.push(`${w}: table +${Math.max(r.inside, r.cut)}`);
  }
  if (out.length && out[0] !== 'not a page') { bad += 1; console.log(path, '|', out.join(' · ')); } else if (out[0]) console.log(path, '| not a page');
});
console.log(`${seen.size} pages, ${bad} with overflow`); await b.close(); process.exitCode = bad ? 1 : 0;
