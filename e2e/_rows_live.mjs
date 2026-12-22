// The row rule on a sample from every module: a single click on an empty part of a row opens that row's own record,
// Cmd-click and middle click open a new tab, Enter opens the focused row, selecting text and using a control in the
// row open nothing, a link to a different record goes there, and rows with nothing to open have no pointer.
import { chromium } from 'playwright';
const live = process.argv.includes('--live'); const base = live ? process.env.LIVE_WEB_URL : 'http://localhost:5183';
const PAGES = [ // [module, address, what the opened address or panel must look like]
  ['Members', '/o/member', /\/o\/member\/[\w-]+/], ['Cases', '/o/episode', /\/o\/episode\/[\w-]+/], ['Authorizations', '/o/authorization', /\/o\/authorization\/[\w-]+/], ['Referral inbox', '/referrals?view=all', /\/referrals\/[\w-]+/],
  ['Outgoing referrals', '/referrals-out', null], ['Leads', '/o/lead', /\/o\/lead\/[\w-]+/], ['Notes', '/notes', /\/notes\/[\w-]+/], ['Form responses', '/forms/responses', /\/forms\/responses\/[\w-]+/], ['Care plans', '/o/care_plan', /care[-_]plans?\/[\w-]+/],
  ['Video session history', '/visits/history', /\/visits\/[\w-]+/], ['Claims', '/billing/claims', /\/billing\/claims\/[\w-]+/], ['Charges', '/billing/charges', null], ['Batches', '/billing/batches', /\/billing\/batches\/[\w-]+/], ['Remittances', '/billing/remittances', /\/billing\/remittances\/[\w-]+/],
  ['Denials and follow-up', '/billing/follow-up', null], ['Member accounts', '/billing/member-accounts', null], ['Eligibility history', '/eligibility?tab=history', null], ['Documents', '/documents', null], ['Funding', '/funding', /\/funding\/grants\/[\w-]+/], ['Marketing posts', '/marketing', /\/marketing\/posts\/[\w-]+/],
  ['Staff directory', '/workforce/staff', /\/workforce\/staff\/[\w-]+/], ['Reports', '/reports', /\/(reports|dashboards)\/[\w-]+/], ['Tasks', '/o/task', null], ['Organizations', '/o/organization', /\/o\/organization\/[\w-]+/], ['Plan data files', '/exchange', null], ['Workflows', '/setup/workflows', /\/setup\/workflows\/[\w-]+/], ['Form library', '/setup/forms', /\/setup\/forms\/[\w-]+/], ['Teams', '/setup/teams', null],
];
const b = await chromium.launch(); const c = await b.newContext({ viewport: { width: 1440, height: 950 } }); const p = await c.newPage(); p.setDefaultTimeout(12000);
const errs = []; p.on('pageerror', (e) => errs.push(String(e).slice(0, 180)));
await p.goto(`${base}/sign-in`); await p.getByLabel('Work email').fill(live ? process.env.LIVE_ADMIN_EMAIL : process.env.SEED_ADMIN_EMAIL); await p.getByLabel('Password').fill(live ? process.env.LIVE_ADMIN_PASSWORD : process.env.SEED_ADMIN_PASSWORD);
await p.getByRole('button', { name: 'Sign in' }).click(); await p.waitForURL((u) => !u.pathname.startsWith('/sign-in')); await p.waitForTimeout(1500);
const result = { ok: 0, fail: 0, none: 0 }; const line = (good, text) => { result[good ? 'ok' : 'fail'] += 1; console.log(`${good ? 'ok  ' : 'FAIL'} ${text}`); };
const here = () => { const u = new URL(p.url()); return u.pathname + u.search; };
/** A point in the row that is not on a control or link: the empty end of a text cell. */
const emptySpot = (row) => row.evaluate((tr) => { for (const td of [...tr.children].reverse()) { const r = td.getBoundingClientRect(); for (const [x, y] of [[r.right - 5, r.top + 4], [r.left + 4, r.bottom - 4]]) { if (x < 0 || x > innerWidth - 4 || y < 0 || y > innerHeight - 4) continue; const el = document.elementFromPoint(x, y); if (el && tr.contains(el) && !el.closest('a,button,input,label,.ant-table-selection-column,.ant-select,[data-own-action]')) return { x, y }; } } return null; });
const overlays = () => p.locator('.ant-drawer-open:visible, .ant-modal-wrap:visible').count();
const open = async (address) => { await p.goto(base + address); await p.waitForTimeout(3200); };
for (const [name, address, expected] of PAGES) {
  try {
    await open(address);
    const row = p.locator('tr.ss-opens, .ant-table-row.ss-opens').first();
    if (!(await row.count())) for (let i = 0; i < Math.min(await p.locator('#ss-main [role=tab]').count(), 9) && !(await row.count()); i++) { await p.locator('#ss-main [role=tab]').nth(i).click().catch(() => null); await p.waitForTimeout(1300); }
    if (!(await row.count())) { const any = await p.locator('tr.ant-table-row').count(); result.none += 1; console.log(`--   ${name}: ${any ? `${any} rows, none open anything` : 'no rows on this site'}`); continue; }
    const before = here(); const panels = await overlays();
    await row.scrollIntoViewIfNeeded(); const at = await emptySpot(row); if (!at) { line(false, `${name}: no empty spot found in the row`); continue; }
    const pointer = await row.evaluate((tr) => getComputedStyle(tr.querySelector('td') ?? tr).cursor === 'pointer' || getComputedStyle(tr).cursor === 'pointer');
    await p.mouse.click(at.x, at.y); await p.waitForTimeout(1800);
    const after = here(); const panel = (await overlays()) > panels;
    const good = expected ? expected.test(after) && after !== before : after !== before || panel;
    line(good && pointer, `${name}: click on the row -> ${after !== before ? after.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, 'ID') : panel ? 'a panel on this screen' : 'NOTHING'}${pointer ? '' : ' (no pointer)'}`);
  } catch (e) { line(false, `${name}: ${String(e.message).split('\n')[0].slice(0, 140)}`); }
}
// The finer points, on claims: the table that sent a person to the wrong record.
await open('/billing/claims'); const row = p.locator('tr.ss-opens').first(); const at = await emptySpot(row);
if (at) {
  const claims = here();
  let [tab] = await Promise.all([c.waitForEvent('page', { timeout: 6000 }).catch(() => null), (async () => { await p.keyboard.down('Meta'); await p.mouse.click(at.x, at.y); await p.keyboard.up('Meta'); })()]);
  await tab?.waitForURL(/claims\//, { timeout: 6000 }).catch(() => null); line(Boolean(tab && /\/billing\/claims\/[\w-]+/.test(tab.url())) && here() === claims, 'Cmd-click opens the claim in a new tab and leaves this one'); await tab?.close();
  [tab] = await Promise.all([c.waitForEvent('page', { timeout: 6000 }).catch(() => null), p.mouse.click(at.x, at.y, { button: 'middle' })]);
  await tab?.waitForURL(/claims\//, { timeout: 6000 }).catch(() => null); line(Boolean(tab && /\/billing\/claims\/[\w-]+/.test(tab.url())) && here() === claims, 'middle click does the same'); await tab?.close();
  const box = row.locator('.ant-checkbox-input'); if (await box.count()) { await box.check(); await p.waitForTimeout(500); line(here() === claims && await box.isChecked(), 'the checkbox selects and does not open'); await box.uncheck(); }
  const cell = row.locator('td').filter({ hasText: /\$|20\d\d/ }).first(); await cell.dblclick({ position: { x: 20, y: 18 }, delay: 20 }).catch(() => null); await p.waitForTimeout(900); if (here() !== claims) await open('/billing/claims');
  const t = await p.locator('tr.ss-opens').first().evaluate((tr) => { for (const td of tr.children) { if (td.querySelector('a,button,input') || (td.textContent ?? '').trim().length < 8) continue; const range = document.createRange(); range.selectNodeContents(td); const r = range.getBoundingClientRect(); if (r.width > 40) return { x: r.x, y: r.y, width: r.width, height: Math.min(r.height, 20) }; } return null; });
  await p.mouse.move(t.x + 1, t.y + t.height / 2); await p.mouse.down(); await p.mouse.move(t.x + t.width - 2, t.y + t.height / 2, { steps: 8 }); await p.mouse.up(); await p.waitForTimeout(900);
  line(here() === claims, `selecting text opens nothing (selected "${await p.evaluate(() => getSelection().toString().slice(0, 30))}")`);
  await p.evaluate(() => getSelection().removeAllRanges()); await p.locator('tr.ss-opens').first().focus(); await p.keyboard.press('Enter'); await p.waitForTimeout(1500); line(/\/billing\/claims\/[\w-]+/.test(here()), 'Enter on the focused row opens the claim');
  await open('/billing/claims'); const member = p.locator('tr.ss-opens').first().locator('a[href*="/o/member/"]').first();
  if (await member.count()) { const look = await member.evaluate((a) => { const s = getComputedStyle(a); const td = getComputedStyle(a.closest('td')); return s.textDecorationLine.includes('underline') && s.color !== td.color; }); await member.click(); await p.waitForTimeout(1500); line(look && /\/o\/member\//.test(here()), 'the member link looks like a link and goes to the member'); }
}
const quiet = await (async () => { await open('/billing/reports'); const r = p.locator('tr.ant-table-row:not(.ss-opens)').first(); return (await r.count()) ? r.evaluate((tr) => getComputedStyle(tr).cursor !== 'pointer' && !tr.hasAttribute('tabindex')) : null; })();
if (quiet !== null) line(quiet, 'rows with nothing to open have no pointer and take no focus');
// Addresses that rows point at and that few other screens use: each must open a record, not an error.
const apiBase = live ? process.env.LIVE_API_URL : '';
for (const object of ['bank_deposit', 'billing_change', 'coverage', 'billing_provider', 'staff_credential', 'payer_enrollment', 'overpayment_case', 'waitlist_entry', 'referral_out', 'service_code', 'payer', 'service_line', 'calendar_event', 'task', 'outreach_attempt']) {
  const id = await p.evaluate(async ({ apiBase, object }) => { const a = localStorage.getItem('supportsync.agencyId'); const r = await fetch(`${apiBase}/api/o/${object}/query`, { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json', ...(a ? { 'x-agency-id': a } : {}) }, body: JSON.stringify({ pageSize: 1 }) }); return (await r.json()).records?.[0]?.id ?? null; }, { apiBase, object });
  if (!id) { console.log(`--   record page ${object}: no records`); continue; }
  await open(`/o/${object}/${id}`); const text = await p.locator('#ss-main').innerText().catch(() => ''); line(text.length > 80 && !/not found|Something went wrong|Could not/i.test(text), `record page ${object} opens${here().startsWith(`/o/${object}/`) ? '' : ` (as ${here().split('?')[0].replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, 'ID')})`}`);
}
await p.setViewportSize({ width: 390, height: 844 });
for (const [name, address, expected] of PAGES.filter(([n]) => ['Members', 'Claims', 'Batches', 'Referral inbox', 'Notes', 'Form responses', 'Funding', 'Marketing posts', 'Staff directory', 'Reports'].includes(n))) {
  await open(address);
  // A card either opens like a row, or is itself one whole link: a link at least 200 px wide and 40 px tall.
  let r = p.locator('.ss-opens').first(); let whole = false;
  if (!(await r.count())) { const n = await p.locator('#ss-main a').evaluateAll((all) => all.findIndex((a) => { const x = a.getBoundingClientRect(); return x.width > 200 && x.height > 40; })); if (n >= 0) { r = p.locator('#ss-main a').nth(n); whole = true; } }
  if (!(await r.count())) { console.log(`--   phone ${name}: no rows`); continue; }
  await r.scrollIntoViewIfNeeded(); let spot = await emptySpot(r); if (whole) { const x = await r.boundingBox(); spot = { x: x.x + x.width - 6, y: x.y + x.height - 6 }; }
  if (!spot) { const x = await r.boundingBox(); spot = { x: x.x + x.width - 5, y: x.y + 5 }; }
  await p.mouse.click(spot.x, spot.y); await p.waitForTimeout(1600); line(expected.test(here()), `phone ${name}: tap opens ${here().replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, 'ID')}`);
}
console.log(`${result.ok} ok, ${result.fail} failed, ${result.none} with nothing to click | page errors: ${errs.length ? errs.join(' ; ') : 'none'}`);
await b.close();
