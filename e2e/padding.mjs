// Measures the space inside every box of a page that has a border or a fill of its own: no text or icon closer than 12 px to
// the box's left or right edge, the same space left and right, and nothing cut off. Run it on each page that is converted.
// Local: node --env-file=api/.env e2e/padding.mjs /  /o/member/<id>  /appointments/<id>     As another person: AS=care_manager@…
// A member's tabs: add ?tab=<key> for each. Widths: WIDTHS=1440,390 (the default).
import { chromium } from 'playwright';
const base = process.env.WEB_URL ?? 'http://localhost:5183';
const widths = (process.env.WIDTHS ?? '1440,390').split(',').map(Number);
const pages = process.argv.slice(2).filter((a) => a.startsWith('/')); if (!pages.length) { console.log('Name the pages to measure, for example: /  /o/member'); process.exit(2); }
const b = await chromium.launch(); let bad = 0;
for (const w of widths) {
  const ctx = await b.newContext({ viewport: { width: w, height: w < 600 ? 844 : 900 } }); const p = await ctx.newPage();
  await p.goto(`${base}/sign-in`); await p.getByLabel('Email', { exact: true }).fill(process.env.AS ?? process.env.SEED_ADMIN_EMAIL); await p.getByLabel('Password').fill(process.env.SEED_ADMIN_PASSWORD);
  await p.getByRole('button', { name: 'Sign in' }).click(); await p.waitForURL((u) => !u.pathname.startsWith('/sign-in'));
  for (const path of pages) {
    await p.goto(`${base}${path}`).catch(() => {}); await p.waitForLoadState('networkidle').catch(() => {});
    await p.waitForFunction(() => document.querySelector('main')?.innerText.trim().length > 40 && !document.querySelector('main .ant-skeleton, main .ant-spin-spinning'), null, { timeout: 30000 }).catch(() => {}); await p.waitForLoadState('networkidle').catch(() => {}); await p.waitForTimeout(800);
    // PROVE=1 puts a wrong box on the page, to show that the check finds one.
    if (process.env.PROVE) await p.evaluate(() => { const d = document.createElement('div'); d.className = 'proof'; d.setAttribute('style', 'border: 1px solid gray; padding: 0 20px 0 4px; width: 300px; height: 60px'); d.textContent = 'Wrong on purpose'; document.querySelector('main').append(d); });
    const found = await p.evaluate(() => {
      const MIN = 12; const out = []; let boxes = 0;
      const clear = (c) => !c || c === 'transparent' || /rgba\(.*,\s*0\)$/.test(c);
      // A control draws its own inside (a button, a field, a tag, a tab, a face): the rule is about the boxes that hold content.
      const CONTROL = 'button, a, input, textarea, select, label, .ant-btn, .ant-tag, .ant-input, .ant-input-affix-wrapper, .ant-select, .ant-picker, .ant-segmented, .ant-badge, .ant-switch, .ant-checkbox-wrapper, .ant-radio-wrapper, .ant-tabs-tab, .ant-table, .ant-pagination, .ant-dropdown, .ant-tooltip, .ant-popover, .ss-face, .pg-status, .pg-count, [role="tab"], [role="menuitem"], svg, img, canvas, kbd, code, mark';
      const fillOf = (el) => { for (let e = el; e; e = e.parentElement) { const c = getComputedStyle(e).backgroundColor; if (!clear(c)) return c; } return 'rgb(255, 255, 255)'; };
      const name = (el) => `${el.tagName.toLowerCase()}${el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : ''}`;
      for (const box of document.querySelectorAll('main *')) {
        if (box.closest(CONTROL) || box.matches(CONTROL)) continue;
        const r = box.getBoundingClientRect(); if (r.width < 120 || r.height < 28 || r.bottom < 0 || r.top > innerHeight * 3) continue;
        const s = getComputedStyle(box); if (s.display === 'none' || s.visibility === 'hidden' || s.display.startsWith('inline') || s.display.startsWith('table')) continue;
        const line = (side) => parseFloat(s[`border${side}Width`]) >= 1 && !clear(s[`border${side}Color`]) && s[`border${side}Style`] !== 'none';
        const bordered = line('Left') && line('Right'); const filled = !clear(s.backgroundColor) && box.parentElement && s.backgroundColor !== fillOf(box.parentElement);
        if (!bordered && !filled) continue;
        // The page's own sheet and the frame are measured by their content like any other box.
        let left = Infinity; let right = Infinity; let who = null;
        const walk = document.createTreeWalker(box, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
        for (let n = walk.nextNode(); n; n = walk.nextNode()) {
          let rect = null; let el = null;
          if (n.nodeType === 3) { if (!n.textContent.trim()) continue; el = n.parentElement; const range = document.createRange(); range.selectNodeContents(n); rect = range.getBoundingClientRect(); }
          else if (n.matches('svg, img')) { el = n; rect = n.getBoundingClientRect(); } else continue;
          const cs = getComputedStyle(el); if (!rect.width || !rect.height || cs.visibility === 'hidden' || cs.position === 'fixed' || el.closest('[hidden], .ant-dropdown, .ant-tooltip')) continue;
          // Something laid over the box on purpose (a badge on a corner) is not its content.
          if (el.closest('.ant-badge-count, .ant-badge-dot, .ant-scroll-number')) continue;
          if (rect.right < r.left || rect.left > r.right) continue;
          const l = rect.left - r.left; const rt = r.right - rect.right; if (l < left) { left = l; who = el; } if (rt < right) right = rt;
        }
        if (!who) continue; boxes += 1;
        const pl = parseFloat(s.paddingLeft); const pr = parseFloat(s.paddingRight);
        if (left < MIN - 0.5) out.push(`${name(box)}: “${(who.textContent || who.tagName).trim().slice(0, 28)}” stands ${Math.round(left)} px from the left edge`);
        else if (right < MIN - 0.5 && right > -1) out.push(`${name(box)}: content ends ${Math.round(right)} px from the right edge`);
        if (Math.abs(pl - pr) > 1) out.push(`${name(box)}: padding ${pl} px left, ${pr} px right`);
      }
      // Cut off: words that run out of a box that hides them without saying so.
      for (const el of document.querySelectorAll('main *')) {
        const s = getComputedStyle(el); if (!['hidden', 'clip'].includes(s.overflowX) || s.textOverflow === 'ellipsis' || s.display === 'none') continue;
        if (el.matches('.ant-tabs-nav-wrap, .ant-table-content, .ant-table-body, .ss-sr-only') || el.closest('[aria-hidden="true"], .ant-tabs-nav, .ant-select, .ant-picker, .ant-input')) continue;
        if (el.scrollWidth - el.clientWidth > 2 && el.clientWidth > 40 && el.textContent.trim()) out.push(`${name(el)}: ${el.scrollWidth - el.clientWidth} px of “${el.textContent.trim().slice(0, 28)}” are cut off`);
      }
      return { out: [...new Set(out)], boxes };
    });
    if (found.out.length) { bad += found.out.length; console.log(`${path} at ${w}, ${found.boxes} boxes`); for (const f of found.out) console.log(`  ${f}`); } else console.log(`${path} at ${w}: ${found.boxes} boxes, fine`);
  }
  await ctx.close();
}
await b.close(); console.log(bad ? `${bad} to fix` : 'All measured boxes are fine'); process.exitCode = bad ? 1 : 0;
