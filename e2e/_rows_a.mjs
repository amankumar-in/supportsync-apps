// Every table row opens its own record: billing, eligibility, staff, funding, marketing, reports and CRM.
// For each screen: a click on an empty part of a row opens the expected address or panel; a link to another record goes there
// instead; a checkbox or button in the row does its own thing and does not open the row.
import { chromium } from 'playwright';
const base = 'http://localhost:5183';
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1500, height: 950 } });
p.setDefaultTimeout(12000);
const errs = [];
p.on('pageerror', (e) => errs.push(String(e).slice(0, 200)));
await p.goto(`${base}/sign-in`);
await p.getByLabel('Work email').fill(process.env.SEED_ADMIN_EMAIL);
await p.getByLabel('Password').fill(process.env.SEED_ADMIN_PASSWORD);
await p.getByRole('button', { name: 'Sign in' }).click();
await p.waitForURL((u) => !u.pathname.startsWith('/sign-in'));
const where = () => { const u = new URL(p.url()); return u.pathname + u.search; };
const panelOpen = async () => (await p.locator('.ant-drawer-open, .ant-modal-wrap:not([style*="display: none"]) .ant-modal').count()) > 0;
let pass = 0; let fail = 0;
const say = (ok, line) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${line}`); if (ok) pass += 1; else fail += 1; };

// cases: name, url, table index, expect {url: RegExp} or {panel: true}, link {sel, url} to another record, box (checkbox in the row), button
const cases = [
  { name: 'Claims', url: '/billing/claims', expect: { url: /^\/billing\/claims\/[0-9a-f-]+$/ }, link: { sel: 'a[href^="/o/member/"]', url: /^\/o\/member\// }, box: true },
  { name: 'Charges', url: '/billing/charges?show=all', expect: { url: /charge=/ }, link: { sel: 'a[href^="/o/member/"]', url: /^\/o\/member\// }, box: true },
  { name: 'Batches', url: '/billing/batches', expect: { url: /^\/billing\/batches\/[0-9a-f-]+$/ } },
  { name: 'Remittances', url: '/billing/remittances', expect: { url: /^\/billing\/remittances\/[0-9a-f-]+$/ } },
  { name: 'Remittances unmatched', url: '/billing/remittances?show=unmatched', expect: { url: /^\/billing\/remittances\/[0-9a-f-]+\?tab=unmatched$/ } },
  { name: 'Deposits', url: '/billing/remittances?show=deposits', expect: { url: /^\/o\/bank_deposit\/[0-9a-f-]+$/ } },
  { name: 'Work queues', url: '/billing', expect: { url: /^\/billing\/?.*/ , not: /^\/billing\/?$/ } },
  { name: 'Follow-up worklist', url: '/billing/follow-up', expect: { url: /item=/ }, box: true },
  { name: 'Member accounts', url: '/billing/member-accounts', expect: { url: /member=/ } },
  { name: 'Statements', url: '/billing/member-accounts?tab=statements', expect: { panel: true } },
  { name: 'Receipts', url: '/billing/member-accounts?tab=receipts', expect: { panel: true } },
  { name: 'Setup contracts', url: '/billing/setup?tab=contracts', expect: { url: /contract=/ } },
  { name: 'Setup service codes', url: '/billing/setup?tab=codes', expect: { url: /^\/o\/service_code\// } },
  { name: 'Setup providers', url: '/billing/setup?tab=providers', expect: { panel: true } },
  { name: 'Setup connections', url: '/billing/setup?tab=connections', expect: { url: /^\/o\/payer\// } },
  { name: 'Setup routes', url: '/billing/setup?tab=routes', expect: { panel: true } },
  { name: 'Setup code tables', url: '/billing/setup?tab=tables', expect: { panel: true } },
  { name: 'Setup changes', url: '/billing/setup?tab=changes', expect: { url: /^\/o\/billing_change\// } },
  { name: 'Setup fee schedule', url: '/billing/setup?tab=fees', expect: { panel: true } },
  { name: 'Billing reports unbilled', url: '/billing/reports?tab=unbilled', expect: { url: /^\/notes\// } },
  { name: 'Billing reports authorizations', url: '/billing/reports?tab=authorizations', expect: { url: /^\/o\/authorization\// } },
  { name: 'Billing reports aging', url: '/billing/reports?tab=aging', expect: { panel: true } },
  { name: 'Eligibility history', url: '/eligibility?tab=history', expect: { url: /check=/ }, link: { sel: 'a[href^="/o/member/"]', url: /^\/o\/member\// } },
  { name: 'Eligibility batches', url: '/eligibility?tab=batches', expect: { url: /batch=/ } },
  { name: 'Reports home', url: '/reports', expect: { url: /^\/(reports|dashboards)\/[0-9a-f-]+/ } },
  { name: 'Run history', url: '/reports/schedules', expect: { url: /^\/reports\/runs\// } },
  { name: 'Staff directory', url: '/workforce/staff', expect: { url: /^\/workforce\/staff\/[0-9a-zA-Z_-]+$/ } },
  { name: 'Credentials', url: '/workforce/credentials', expect: { url: /^\/o\/staff_credential\// }, link: { sel: 'a[href^="/workforce/staff/"]', url: /^\/workforce\/staff\// } },
  { name: 'Exclusion checks', url: '/workforce/credentials', tab: 'Exclusion checks', expect: { url: /^\/workforce\/staff\/.+tab=credentials/ }, box: true },
  { name: 'Payer enrollment', url: '/workforce/credentials', tab: 'Payer enrollment', expect: { url: /^\/o\/payer_enrollment\// }, link: { sel: 'a[href^="/workforce/staff/"]', url: /^\/workforce\/staff\// } },
  { name: 'Training compliance', url: '/workforce/training?tab=team', expect: { url: /^\/workforce\/training\?person=/ } },
  { name: 'Supervision to approve', url: '/workforce/supervision', tab: 'To approve', expect: { url: /^\/workforce\/supervision\?person=/ } },
  { name: 'Onboarding templates', url: '/workforce/onboarding', tab: 'Templates', expect: { panel: true } },
  { name: 'Funding grants', url: '/funding', expect: { url: /^\/funding\/grants\// } },
  { name: 'Marketing posts', url: '/marketing', expect: { url: /^\/marketing\/posts\// } },
  { name: 'Marketing library', url: '/marketing/library', expect: { panel: true } },
  { name: 'Marketing facts', url: '/marketing/facts', expect: { panel: true } },
  { name: 'Marketing consents', url: '/marketing/consents', expect: { panel: true } },
  { name: 'Lead forms', url: '/crm/lead-forms', expect: { panel: true } },
];

for (const c of cases) {
  await p.goto(base + c.url);
  await p.waitForTimeout(2500);
  if (c.tab) { await p.getByRole('tab', { name: c.tab, exact: true }).click(); await p.waitForTimeout(2000); }
  const rows = p.locator('.ant-table-tbody tr.ant-table-row.ss-opens:visible');
  const n = await rows.count();
  if (!n) { const any = await p.locator('.ant-table-tbody tr.ant-table-row').count(); console.log(`SKIP ${c.name}: ${any ? 'no openable row (rows: ' + any + ')' : 'no rows with data'} at ${c.url}`); continue; }
  const row = rows.first();
  const start = where();
  // the first cell with nothing clickable in it
  const cells = row.locator('td');
  let target = null;
  for (let i = 0; i < await cells.count(); i += 1) {
    const cell = cells.nth(i);
    if (await cell.locator('a, button, input, .ant-select, .ant-switch').count() === 0 && (await cell.innerText()).trim() !== '' || (await cell.locator('a, button, input').count()) === 0) { target = cell; if ((await cell.locator('a, button, input').count()) === 0) break; }
  }
  if (!target) { say(false, `${c.name}: no empty cell to click`); continue; }
  await target.scrollIntoViewIfNeeded();
  const box = await target.boundingBox();
  if (!box) { say(false, `${c.name}: row not visible`); continue; }
  await p.mouse.click(box.x + box.width - 6, box.y + box.height / 2);
  await p.waitForTimeout(900);
  if (c.expect.panel) say(await panelOpen(), `${c.name}: click on empty part of a row opens a panel (still ${where()})`);
  else say(c.expect.url.test(where()) && (!c.expect.not || !c.expect.not.test(where())), `${c.name}: click on empty part of a row goes to ${where()}`);
  // link to another record
  if (c.link) {
    await p.goto(base + c.url); await p.waitForTimeout(2500); if (c.tab) { await p.getByRole('tab', { name: c.tab, exact: true }).click(); await p.waitForTimeout(2000); }
    const link = p.locator('.ant-table-tbody tr.ant-table-row.ss-opens:visible').locator(c.link.sel).first();
    if (await link.count()) { await link.click(); await p.waitForTimeout(900); say(c.link.url.test(where()), `${c.name}: link to another record goes to ${where()}`); }
    else console.log(`SKIP ${c.name}: no ${c.link.sel} link in the rows`);
  }
  // checkbox
  if (c.box) {
    await p.goto(base + c.url); await p.waitForTimeout(2500); if (c.tab) { await p.getByRole('tab', { name: c.tab, exact: true }).click(); await p.waitForTimeout(2000); }
    const cb = p.locator('.ant-table-tbody tr.ant-table-row.ss-opens:visible .ant-table-selection-column input').first();
    if (await cb.count()) { const before = where(); await cb.click(); await p.waitForTimeout(600); say(where() === before && !(await panelOpen()) && await cb.isChecked(), `${c.name}: checkbox selects the row and does not open it`); }
    else console.log(`SKIP ${c.name}: no checkbox`);
  }
}

// ---- Phone width (390 x 844): cards open their record the same way the table rows do ----
await p.setViewportSize({ width: 390, height: 844 });
const phoneCases = [
  { name: 'Claims', url: '/billing/claims', expect: { url: /^\/billing\/claims\/[0-9a-f-]+$/ } },
  { name: 'Charges', url: '/billing/charges?show=all', expect: { url: /charge=/ }, link: { sel: 'a[href^="/o/member/"]', url: /^\/o\/member\// } },
  { name: 'Remittances unmatched', url: '/billing/remittances?show=unmatched', expect: { url: /^\/billing\/remittances\/[0-9a-f-]+\?tab=unmatched$/ } },
  { name: 'Follow-up worklist', url: '/billing/follow-up', expect: { url: /item=/ } },
  { name: 'Overpayments', url: '/billing/follow-up?view=overpayments', expect: { panel: true }, link: { sel: 'a[href^="/o/overpayment_case/"]', url: /^\/o\/overpayment_case\// } },
  { name: 'Setup contracts', url: '/billing/setup?tab=contracts', expect: { url: /contract=/ } },
  { name: 'Setup service codes', url: '/billing/setup?tab=codes', expect: { url: /^\/o\/service_code\// } },
  { name: 'Setup providers', url: '/billing/setup?tab=providers', expect: { panel: true } },
  { name: 'Setup connections', url: '/billing/setup?tab=connections', expect: { url: /^\/o\/payer\// } },
  { name: 'Reports home', url: '/reports', expect: { url: /^\/(reports|dashboards)\/[0-9a-f-]+/ } },
  { name: 'Posts', url: '/marketing', expect: { url: /^\/marketing\/posts\// } },
];
for (const c of phoneCases) {
  await p.goto(base + c.url); await p.waitForTimeout(2500);
  const cards = p.locator('.ss-opens:not(tr):visible');
  if (!(await cards.count())) { const trs = await p.locator('tr.ss-opens:visible').count(); console.log(trs ? `PHONE-TABLE ${c.name}: drawn as a table at phone width (${trs} openable rows)` : `SKIP phone ${c.name}: no openable cards`); if (!trs) continue; }
  const card = (await cards.count()) ? cards.first() : p.locator('tr.ss-opens:visible').first();
  await card.scrollIntoViewIfNeeded();
  const bx = await card.boundingBox();
  if (!bx) { say(false, `phone ${c.name}: card not visible`); continue; }
  const before = where();
  await p.mouse.click(bx.x + bx.width - 5, bx.y + bx.height - 5);
  await p.waitForTimeout(900);
  if (c.expect.panel) say(await panelOpen() || where() !== before, `phone ${c.name}: tap on empty part of a card opens it (${where()})`);
  else say(c.expect.url.test(where()), `phone ${c.name}: tap on empty part of a card goes to ${where()}`);
  if (c.link) {
    await p.goto(base + c.url); await p.waitForTimeout(2500);
    const link = p.locator('.ss-opens:visible').locator(c.link.sel).first();
    if (await link.count()) { await link.scrollIntoViewIfNeeded(); await link.click(); await p.waitForTimeout(900); say(c.link.url.test(where()), `phone ${c.name}: link inside the card goes to ${where()}`); }
    else console.log(`SKIP phone ${c.name}: no ${c.link.sel} link`);
  }
}

console.log(`\n${pass} passed, ${fail} failed`);
console.log('page errors', errs.length ? errs : 'none');
await b.close();
