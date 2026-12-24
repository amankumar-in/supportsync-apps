// Checks pages for the accessibility rules a program can measure (WCAG 2.2 AA): a name on every control, contrast of text, size of targets, images with words, one main part and
// heading, no double ids, and text at 200 percent without loss. What only a person can judge (does the reading make sense) is not covered.
// Use: STATE=<signed-in state file>, or MEMBER=<the file of member-data.mjs>, then node e2e/a11y-check.mjs <width> <height> <light|dark> "<name>=<path>[>>button name]" ...
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';
const [width, height, theme, ...jobs] = process.argv.slice(2); const base = process.env.BASE ?? 'http://localhost:5185'; const min = Number(process.env.TARGET ?? 24);
const b = await chromium.launch(); const c = await b.newContext({ ...(process.env.STATE ? { storageState: process.env.STATE } : {}), viewport: { width: Number(width), height: Number(height) }, colorScheme: theme, reducedMotion: 'reduce', hasTouch: Number(width) < 600 });
await c.addInitScript(() => { try { localStorage.setItem('supportsync.appearance', 'system'); } catch { /* no storage */ } }); if (process.env.MEMBER) { const who = JSON.parse(readFileSync(process.env.MEMBER, 'utf8')); await c.request.post(`${base}/api/auth/sign-in/email`, { data: { email: who.email, password: who.password }, headers: { origin: base } }); await c.addInitScript((l) => localStorage.setItem('ss-portal-lang', l), process.env.LANG_UI ?? 'en'); }
const p = await c.newPage(); p.setDefaultTimeout(8000);
const look = (min) => {
  const out = []; const shown = (e) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 1 && r.height > 1 && s.visibility !== 'hidden' && Number(s.opacity) > 0 && !e.closest('[aria-hidden="true"], [inert]'); };
  const say = (rule, e, more = '') => out.push(`${rule}: <${e.tagName.toLowerCase()} class="${String(e.className?.baseVal ?? e.className).slice(0, 50)}"> ${(e.innerText || e.getAttribute('aria-label') || '').trim().slice(0, 40)} ${more}`.trim());
  const byId = (ids) => ids.split(/\s+/).map((i) => document.getElementById(i)?.textContent ?? '').join(' ').trim();
  const name = (e) => (e.getAttribute('aria-labelledby') ? byId(e.getAttribute('aria-labelledby')) : '') || e.getAttribute('aria-label')?.trim() || [...(e.labels ?? [])].map((l) => l.textContent).join(' ').trim() || (['INPUT', 'TEXTAREA', 'SELECT'].includes(e.tagName) ? '' : e.textContent.trim() || [...e.querySelectorAll('img[alt], [aria-label], svg title')].map((x) => x.getAttribute('alt') || x.getAttribute('aria-label') || x.textContent).join(' ').trim()) || e.getAttribute('title') || (['submit', 'button'].includes(e.type) ? e.value : '') || '';
  const controls = [...document.querySelectorAll('a[href], button, input:not([type=hidden]), select, textarea, [role=button], [role=combobox], [role=checkbox], [role=switch], [role=tab], [role=textbox], [contenteditable=true]')].filter(shown);
  for (const e of controls) {
    if (!name(e)) say('no name', e); const label = e.closest('label') ?? (e.labels ?? [])[0]; const r = (['checkbox', 'radio'].includes(e.type) && label ? label : e.closest('.ant-select, .ant-picker, .ant-input-affix-wrapper, .ant-switch, .ant-tabs-tab') ?? e).getBoundingClientRect();
    const inWords = e.tagName === 'A' && getComputedStyle(e).display === 'inline'; const mine = (x, y) => { const at = document.elementFromPoint(x, y); return Boolean(at && (at === e || e.contains(at) || label?.contains(at) || at.closest('button, a, .ant-tabs-tab, .ant-select') === (e.closest('.ant-tabs-tab, .ant-select') ?? e))); };
    // What counts is where a finger may land, also when that area is larger than what is drawn.
    const reaches = () => { e.scrollIntoView({ block: 'center' }); const q = e.getBoundingClientRect(); const x = q.left + q.width / 2; const y = q.top + q.height / 2; const h = min / 2 - 1; return mine(x, y - h) && mine(x, y + h) && mine(x - h, y) && mine(x + h, y); };
    if (!inWords && !e.disabled && !e.closest('.ss-skip-link') && (r.width < min || r.height < min) && !reaches()) say('small target', e, `${Math.round(r.width)}x${Math.round(r.height)}`);
  }
  const rgb = (v) => { const m = v.match(/[\d.]+/g)?.map(Number); return m ? [m[0], m[1], m[2], m[3] ?? 1] : [0, 0, 0, 0]; }; const lum = ([r, g, bl]) => [r, g, bl].map((x) => { x /= 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }).reduce((a, x, i) => a + x * [0.2126, 0.7152, 0.0722][i], 0);
  const over = (t, u) => [0, 1, 2].map((i) => t[i] * t[3] + u[i] * (1 - t[3])).concat(1); const seen = new Set();
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (w.nextNode()) {
    const e = w.currentNode.parentElement; if (!w.currentNode.data.trim() || seen.has(e) || !shown(e) || e.closest('[disabled], [aria-disabled=true], .ant-btn-disabled, .ant-select-disabled, script, style')) continue; seen.add(e); const layers = []; let picture = false;
    for (let x = e; x; x = x.parentElement) { const s = getComputedStyle(x); if (s.backgroundImage !== 'none') { picture = true; break; } const k = rgb(s.backgroundColor); if (k[3] > 0) layers.push(k); if (k[3] === 1) break; } if (picture) continue;
    const under = layers.reverse().reduce((u, t) => over(t, u), [255, 255, 255, 1]); const s = getComputedStyle(e); const ink = over(rgb(s.color), under); const [hi, lo] = [lum(ink), lum(under)].sort((m, n) => n - m); const ratio = (hi + 0.05) / (lo + 0.05); const px = parseFloat(s.fontSize);
    if (ratio < (px >= 24 || (px >= 18.66 && Number(s.fontWeight) >= 700) ? 3 : 4.5)) say('contrast', e, ratio.toFixed(2));
  }
  for (const e of document.querySelectorAll('img')) if (shown(e) && !e.hasAttribute('alt')) say('picture without words', e);
  const ids = [...document.querySelectorAll('[id]')].map((e) => e.id); for (const i of new Set(ids.filter((x, k) => ids.indexOf(x) !== k))) out.push(`double id: ${i}`);
  if (document.querySelectorAll('main, [role=main]').length !== 1) out.push(`main parts: ${document.querySelectorAll('main, [role=main]').length}`); const h = [...document.querySelectorAll('h1')].filter((e) => shown(e) || e.classList.contains('ss-sr-only')).length; if (h !== 1) out.push(`h1 headings: ${h}`);
  if (!document.documentElement.lang) out.push('no language'); if (!document.title) out.push('no title');
  return out;
};
const loss = () => {
  const out = []; if (document.documentElement.scrollWidth > innerWidth + 1) out.push(`200%: page scrolls sideways by ${document.documentElement.scrollWidth - innerWidth}`);
  for (const e of document.querySelectorAll('body *')) { const s = getComputedStyle(e); const own = [...e.childNodes].some((n) => n.nodeType === 3 && n.data.trim()); if (own && e.offsetParent && !e.closest('[aria-hidden="true"], .ss-sr, .sr-only, .ss-sr-only, .fr-create') && ((s.overflowX !== 'visible' && e.scrollWidth > e.clientWidth + 2) || (s.overflowY === 'hidden' && e.scrollHeight > e.clientHeight + 4)) && e.clientWidth > 2) out.push(`200%: cut off <${e.tagName.toLowerCase()} class="${String(e.className).slice(0, 40)}"> ${e.textContent.trim().slice(0, 50)}`); }
  return out;
};
let faults = 0;
for (const j of jobs) {
  const i = j.indexOf('='); const [path, ...steps] = j.slice(i + 1).split('>>'); let found = [];
  try {
    const open = async () => { await p.goto(base + path, { timeout: 30000 }); await p.waitForLoadState('networkidle', { timeout: 7000 }).catch(() => undefined); await p.waitForFunction(() => !document.querySelector('.ant-skeleton, .ant-spin-spinning'), null, { timeout: 8000 }).catch(() => undefined); await p.waitForSelector('h1', { state: 'attached', timeout: 8000 }).catch(() => undefined); for (const s of steps) { await p.getByRole('button', { name: s }).first().click(); await p.waitForTimeout(700); } };
    await p.setViewportSize({ width: Number(width), height: Number(height) }); await open(); found = await p.evaluate(look, min);
    // Text at 200 percent: the browser's own zoom halves the page. A phone gets the narrow 320 pixels of the reflow rule.
    await p.setViewportSize({ width: Math.max(320, Math.round(Number(width) / 2)), height: Math.max(400, Math.round(Number(height) / 2)) }); await open(); found.push(...await p.evaluate(loss));
  } catch (e) { found.push(`could not be opened: ${String(e).split('\n')[0]}`); }
  faults += found.length; console.log(`${j.slice(0, i)}: ${found.length ? '' : 'nothing found'}`); for (const f of [...new Set(found)]) console.log(`   ${f}`);
}
console.log(`${faults} findings`); await b.close();
