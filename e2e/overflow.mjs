// Finds pages that scroll sideways and tables wider than their frame, at the widths people use, and a pill (the tab or the choice you are on)
// that stands closer to the edge of its sheet, dialog or panel than its rule allows: 8 px at least, and near a top corner as much room above as to the side.
// It also measures the room of a page inside its sheet: the first thing (a face, a title, tabs, a field, a table), the thing nearest the left edge and the last thing
// stand at least 12 px from the sheet's edge, 8 px on a phone. A band that fills the sheet from edge to edge on purpose, and a row of tabs (it scrolls, and its pill is measured above), is named in BANDS.
// Local: node --env-file=api/.env e2e/overflow.mjs   Live: node --env-file=.env e2e/overflow.mjs --live   One page: PAGES=/billing
import { chromium } from 'playwright';
const live = process.argv.includes('--live'); const base = live ? process.env.LIVE_WEB_URL : 'http://localhost:5183';
const widths = (process.env.WIDTHS ?? '1440,1280,1024,768,375,320').split(',').map(Number);
const PAGES = process.env.PAGES?.split(',') ?? ['/', '/inbox', '/tasks', '/calendar', '/o/member', '/referrals', '/referrals-out', '/o/episode', '/o/authorization', '/notes', '/o/note', '/visits', '/visits/history', '/billing', '/billing/charges', '/billing/claims', '/billing/remittances', '/billing/batches', '/documents', '/documents/signing', '/reports', '/reports/new', '/notifications', '/settings', '/admin', '/admin/todo', '/o/coverage', '/o/service_line', '/o/claim', '/o/task', '/o/program', '/o/payer'];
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
      const pills = []; const FRAME = '.ss-content, .ant-modal-content, .ant-drawer-content, .ant-popover-inner, .ant-card';
      for (const pill of document.querySelectorAll('.fr-tabs a[aria-current="page"], .rc-tabs > .ant-tabs-nav .ant-tabs-tab-active, .ant-segmented-item-selected')) {
        const r = pill.getBoundingClientRect(); const frame = pill.closest(FRAME); if (!r.width || !frame || getComputedStyle(pill).visibility === 'hidden') continue; const f = frame.getBoundingClientRect();
        const top = Math.round(r.top - f.top); const left = Math.round(r.left - f.left); const bottom = Math.round(f.bottom - r.bottom);
        // A row of pills may scroll to the side, so the right edge is not asked.
        if (Math.min(top, left, bottom) < 8 || (top < 48 && left < 48 && top < left)) pills.push(`${pill.textContent.trim().slice(0, 16)} ${top} above, ${left} left`);
      }
      // The room of the page in its sheet.
      const sheet = document.querySelector('.ss-content'); const room = [];
      if (sheet) {
        const s = sheet.getBoundingClientRect(); const MIN = innerWidth <= 600 ? 8 : 12; const BANDS = '.fr-tabs, .ant-tabs-nav, .fr-above, .fr-waits, .rc-notices, .ant-table-wrapper, .cal-page, .msg-inbox, [class*="-map"], .ss-sr-only, .ant-dropdown, .ant-tooltip, .ant-popover, .ant-select-dropdown, .ant-picker-dropdown';
        let top = Infinity; let left = Infinity; let bottom = -Infinity; let first = ''; let side = '';
        const name = (el) => `${el.tagName.toLowerCase()}${typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\s+/)[0] : ''}`;
        const walk = document.createTreeWalker(sheet, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
        for (let n = walk.nextNode(); n; n = walk.nextNode()) {
          let rect; let el;
          if (n.nodeType === 3) { if (!n.textContent.trim()) continue; el = n.parentElement; const range = document.createRange(); range.selectNodeContents(n); rect = range.getBoundingClientRect(); }
          else if (n.matches('svg, img, input, textarea, .ss-face, .ant-btn, .ant-tag')) { el = n; rect = n.getBoundingClientRect(); } else continue;
          if (!rect.width || !rect.height || el.closest(BANDS)) continue; const cs = getComputedStyle(el); if (cs.visibility === 'hidden' || cs.position === 'fixed' || cs.opacity === '0' || el.closest('[hidden], [aria-hidden="true"]:not(.ss-face, svg)')) continue;
          if (rect.right < s.left || rect.left > s.right) continue;
          if (rect.top < top) { top = rect.top; first = name(el); } if (rect.left < left) { left = rect.left; side = name(el); } if (rect.bottom > bottom) bottom = rect.bottom;
        }
        if (top !== Infinity) {
          const above = Math.round(top - s.top + sheet.scrollTop); const beside = Math.round(left - s.left); const under = Math.round(s.top + sheet.scrollHeight - sheet.scrollTop - bottom);
          if (above < MIN) room.push(`${first} ${above} from the top`); if (beside < MIN) room.push(`${side} ${beside} from the left`); if (under < MIN) room.push(`last thing ${under} from the bottom`);
        }
      }
      return { pageOver, inside: Math.max(0, ...tables), cut: Math.max(0, ...cut), pills, room, missing: /Page not found/.test(document.body.innerText) };
    });
    if (r.missing) { out.length = 0; out.push('not a page'); break; }
    if (r.pageOver > 2) out.push(`${w}: page +${r.pageOver}`); else if (r.inside || r.cut) out.push(`${w}: table +${Math.max(r.inside, r.cut)}`);
    for (const pill of r.pills) out.push(`${w}: pill too close (${pill})`);
    for (const x of r.room) out.push(`${w}: too close to the sheet's edge (${x})`);
  }
  if (out.length && out[0] !== 'not a page') { bad += 1; console.log(path, '|', out.join(' · ')); } else if (out[0]) console.log(path, '| not a page');
});
console.log(`${seen.size} pages, ${bad} with overflow or something too close to an edge`); await b.close(); process.exitCode = bad ? 1 : 0;
