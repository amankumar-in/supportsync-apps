// Funding screens in a real browser: creates a ZZTEST grant, budget lines, spending (typed and imported), deliverables
// (complete, extend, waive, reopen), links a charge if one exists, opens every tab, and checks the flags and settings pages.
// Prints what each step showed, page errors and 4xx/5xx responses. Screenshots go to the scratchpad folder.
import { chromium } from 'playwright';

const base = process.env.WEB_URL ?? 'http://localhost:5183';
const dir = '/private/tmp/claude-501/s/963864299358/scratchpad/funding/';
const stamp = String(Date.now()).slice(-6);
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1440, height: 950 } });
p.setDefaultTimeout(8000);
const errs = []; const refused = [];
p.on('pageerror', (e) => errs.push(`pageerror ${String(e).slice(0, 200)}`));
p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errs.push(`console ${m.text().slice(0, 200)}`); });
p.on('response', async (r) => {
  const s = r.status(); const path = new URL(r.url()).pathname;
  if (s >= 500) errs.push(`${s} ${r.request().method()} ${path}`);
  else if (s >= 400 && path.startsWith('/api/')) refused.push(`${s} ${r.request().method()} ${path}`);
});
const flat = (s, max = 300) => String(s).split('\n').filter(Boolean).join(' | ').slice(0, max);
const failures = [];
async function step(name, fn) {
  try { const out = await fn(); console.log(`[ok] ${name}${out ? ` -> ${flat(out)}` : ''}`); }
  catch (e) { failures.push(name); console.log(`[FAIL] ${name} -> ${flat(e.message, 400)}`); await p.screenshot({ path: `${dir}fail-${failures.length}.png` }).catch(() => {}); }
}
const shot = (n) => p.screenshot({ path: `${dir}${n}.png`, fullPage: true });
const dlg = () => p.locator('.ant-modal:visible, .ant-drawer-content-wrapper:visible').last();
const text = async (loc) => flat(await loc.innerText());
async function fillText(label, value, root = dlg()) { await root.getByLabel(label, { exact: false }).first().fill(value); }
async function fillDate(label, mdy, root = dlg()) {
  const i = root.getByLabel(label, { exact: false }).first();
  for (let attempt = 0; attempt < 3; attempt++) {
    await i.click(); await i.press('ControlOrMeta+a');
    if (await i.inputValue()) { await i.press('Backspace'); }
    await i.pressSequentially(mdy, { delay: 40 }); await i.press('Enter'); await p.waitForTimeout(300);
    const v = await i.inputValue();
    if (v === mdy) return;
    console.log(`  (date retry ${attempt + 1}: ${label} showed "${v}")`);
  }
  throw new Error(`could not type ${mdy} into ${label}`);
}
async function pick(label, option, root = dlg()) {
  await root.getByLabel(label, { exact: false }).first().click();
  await p.locator('.ant-select-dropdown:visible .ant-select-item-option', { hasText: option }).first().click();
}
async function lookup(label, search, root = dlg()) {
  const i = root.getByLabel(label, { exact: false }).first(); await i.click(); await i.fill(search);
  const option = p.locator('.ant-select-dropdown:visible .ant-select-item-option', { hasText: search }).first();
  await option.waitFor(); await option.click();
}
const okButton = (name) => dlg().getByRole('button', { name, exact: true });
const api = async (method, path, data) => { const r = await p.request.fetch(`${base}${path}`, { method, data, headers: { 'content-type': 'application/json' } }); return { status: r.status(), body: await r.json().catch(() => null) }; };

await p.goto(`${base}/sign-in`);
await p.getByLabel('Work email').fill(process.env.SEED_ADMIN_EMAIL);
await p.getByLabel('Password').fill(process.env.SEED_ADMIN_PASSWORD);
await p.getByRole('button', { name: 'Sign in' }).click();
await p.waitForURL((u) => !u.pathname.startsWith('/sign-in'));

const perms = (await (await p.request.get(`${base}/api/meta`)).json()).permissions ?? [];
const manage = perms.includes('grants.manage') && perms.includes('grant.create');
console.log(`[perm] grants.manage=${perms.includes('grants.manage')} grants.flag_review=${perms.includes('grants.flag_review')} grant.create=${perms.includes('grant.create')} grant.view=${perms.includes('grant.view')}`);
const mstep = (name, fn) => (manage ? step(name, fn) : (console.log(`[skipped, role lacks grants.manage] ${name}`), Promise.resolve()));
let serviceLine = null; let funderName = `ZZTEST Funder ${stamp}`;
await step('setup: funder organization and a charge with a payer', async () => {
  const org = await api('POST', '/api/o/organization', { name: funderName });
  const lines = await api('POST', '/api/o/service_line/query', { pageSize: 25, sort: [{ field: 'service_date', dir: 'desc' }] });
  const withPayer = (lines.body?.records ?? []).find((l) => l.payer_id && l.service_date);
  serviceLine = withPayer ?? (lines.body?.records ?? []).find((l) => l.service_date) ?? null;
  return `org ${org.status}; charges ${lines.body?.total ?? 0}; using ${serviceLine ? `${serviceLine.number} ${String(serviceLine.service_date).slice(0, 10)} payer=${Boolean(serviceLine.payer_id)} claim=${Boolean(serviceLine.claim_id)}` : 'none'}`;
});
const svcDate = serviceLine ? String(serviceLine.service_date).slice(0, 10) : '2026-12-01';
const startYear = Number(svcDate.slice(0, 4)) - 1;

await step('home loads (1440)', async () => { await p.goto(`${base}/funding`); await p.locator('.wf-fund-page').waitFor(); await p.waitForTimeout(1500); await shot('01-home-before'); return await text(p.locator('.wf-fund-page')); });
const grantName = `ZZTEST Grant ${stamp}`;
await mstep('new grant from the form', async () => {
  await p.getByRole('button', { name: 'New grant' }).first().click();
  const d = dlg(); await d.getByLabel('Grant name', { exact: false }).first().waitFor();
  await fillText('Grant name', grantName, d);
  await lookup('Funder', funderName, d);
  await fillDate('Period start', `01/01/${startYear}`, d);
  await fillDate('Period end', `12/31/${startYear + 3}`, d);
  await d.getByLabel('Award amount', { exact: false }).first().fill('100000');
  await shot('02-new-grant-form');
  await p.locator('.ant-drawer:visible').getByRole('button', { name: 'Save', exact: true }).click();
  await p.waitForURL(/\/funding\/grants\//);
  await p.locator('.wf-fund-tabs').waitFor();
  return `${p.url().split('/').pop()} ${await text(p.locator('.ss-page-head'))}`;
});
const grantUrl = p.url();
const grantId = grantUrl.includes('/funding/grants/') ? grantUrl.split('/funding/grants/')[1]?.split('?')[0] : null;

async function tab(name) { await p.getByRole('tab', { name, exact: false }).first().click(); await p.waitForTimeout(800); }

await mstep('budget: add two lines, one with a bad duplicate code', async () => {
  await tab('Budget');
  await p.getByRole('button', { name: 'Add budget line' }).first().click();
  await fillText('Code', 'A1'); await fillText('Name', 'ZZTEST Personnel'); await dlg().getByLabel('Budgeted', { exact: false }).first().fill('60000'); await okButton('Save').click(); await p.waitForTimeout(800);
  await p.getByRole('button', { name: 'Add budget line' }).first().click();
  await fillText('Code', 'B2'); await fillText('Name', 'ZZTEST Supplies'); await dlg().getByLabel('Budgeted', { exact: false }).first().fill('20000'); await okButton('Save').click(); await p.waitForTimeout(800);
  await p.getByRole('button', { name: 'Add budget line' }).first().click();
  await fillText('Code', 'a1'); await fillText('Name', 'ZZTEST Duplicate'); await dlg().getByLabel('Budgeted', { exact: false }).first().fill('5'); await okButton('Save').click(); await p.waitForTimeout(800);
  const refusal = await text(dlg());
  await dlg().getByRole('button', { name: 'Cancel' }).click();
  await p.waitForTimeout(500);
  await shot('03-budget');
  return `server said: ${refusal.slice(0, 160)} || table: ${await text(p.locator('.ant-table-tbody'))}`;
});
await mstep('spending: add one entry', async () => {
  await tab('Spending');
  await p.getByRole('button', { name: 'Add spending' }).click();
  await pick('Budget line', 'ZZTEST Personnel');
  await dlg().getByLabel('Amount', { exact: false }).first().fill('15000.50'); await fillText('Description', 'ZZTEST payroll'); await fillText('Vendor', 'ZZTEST Payroll Co');
  await okButton('Save').click(); await p.waitForTimeout(1000);
  return await text(p.locator('.ant-table-tbody'));
});
await mstep('spending: import file with one bad row (check shows row errors), then import', async () => {
  await p.getByRole('button', { name: 'Import spending' }).click();
  const csv = 'Budget line code,Date,Amount,Description,Period\nA1,02/01/2026,1000,ZZTEST import one,Q1\nZZ9,02/02/2026,50,ZZTEST bad code,Q1\nB2,not a date,10,ZZTEST bad date,Q1\nB2,03/01/2026,2500.25,ZZTEST import two,Q1\n';
  await dlg().getByLabel('File contents').fill(csv);
  await dlg().getByRole('button', { name: 'Check file' }).click(); await p.waitForTimeout(1200);
  const checked = await text(dlg());
  await shot('04-import-check');
  await dlg().getByRole('button', { name: /^Import \d+ rows?$/ }).click(); await p.waitForTimeout(1500);
  return `${checked.slice(0, 380)} || after: ${await text(p.locator('.ant-table-tbody'))}`;
});
await mstep('spending: refused empty import file', async () => {
  await p.getByRole('button', { name: 'Import spending' }).click();
  await dlg().getByLabel('File contents').fill('Foo,Bar\n1,2\n'); await dlg().getByRole('button', { name: 'Check file' }).click(); await p.waitForTimeout(800);
  const r = await text(dlg()); await dlg().getByRole('button', { name: 'Cancel' }).click(); return r.slice(0, 250);
});
const due = (offsetDays) => { const d = new Date(Date.now() + offsetDays * 864e5); return `${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}/${d.getFullYear()}`; };
async function addDeliverable(title, offset) {
  await p.getByRole('button', { name: 'Add deliverable' }).first().click();
  await fillText('Title', title); await fillDate('Due date', due(offset)); await okButton('Save').click(); await p.waitForTimeout(1000);
}
await mstep('deliverables: add three (draft grant)', async () => {
  await tab('Deliverables');
  await addDeliverable('ZZTEST Quarterly report', 20); await addDeliverable('ZZTEST Site visit', 40); await addDeliverable('ZZTEST Overdue filing', -5);
  await shot('05-deliverables-draft'); return await text(p.locator('.ant-table-tbody'));
});
await mstep('deliverable cannot be completed while grant is a draft (server refusal shown)', async () => {
  await p.getByRole('button', { name: 'Complete' }).first().click(); await dlg().getByLabel('Evidence', { exact: false }).first().fill('ZZTEST evidence'); await okButton('Complete').click(); await p.waitForTimeout(800);
  const r = await text(dlg()); await dlg().getByRole('button', { name: 'Cancel' }).click(); return r.slice(0, 250);
});
await mstep('activate the grant', async () => {
  await p.getByRole('button', { name: 'Activate' }).click(); await okButton('Activate').click(); await p.waitForTimeout(1500);
  return await text(p.locator('.ss-page-head'));
});
await mstep('deliverable: complete with nothing (refused), then with evidence', async () => {
  await tab('Deliverables');
  await p.locator('tr', { hasText: 'ZZTEST Quarterly report' }).getByRole('button', { name: 'Complete' }).click(); await okButton('Complete').click(); await p.waitForTimeout(800);
  const refusal = await text(dlg());
  await dlg().getByLabel('Evidence', { exact: false }).first().fill('ZZTEST report sent by portal'); await okButton('Complete').click(); await p.waitForTimeout(1500);
  return `refusal: ${refusal.slice(0, 200)} || after: ${await text(p.locator('.ant-table-tbody'))}`;
});
await mstep('deliverable: change due date needs approval, then succeeds', async () => {
  const row = p.locator('tr', { hasText: 'ZZTEST Site visit' });
  await row.getByRole('button', { name: 'More' }).click(); await p.getByRole('menuitem', { name: 'Change due date' }).click();
  await fillDate('New due date', due(60)); await fillText('Reason', 'ZZTEST funder asked for later'); await okButton('Change due date').click(); await p.waitForTimeout(800);
  const refusal = await text(dlg());
  await fillText('Funder approval', 'ZZTEST email from program officer'); await okButton('Change due date').click(); await p.waitForTimeout(1200);
  return `refusal: ${refusal.slice(0, 160)} || row: ${await text(p.locator('tr', { hasText: 'ZZTEST Site visit' }))}`;
});
await mstep('deliverable: waive, then reopen', async () => {
  const row = p.locator('tr', { hasText: 'ZZTEST Overdue filing' });
  await row.getByRole('button', { name: 'More' }).click(); await p.getByRole('menuitem', { name: 'Waive' }).click();
  await fillText('Reason', 'ZZTEST funder dropped it'); await okButton('Waive').click(); await p.waitForTimeout(1200);
  await p.getByText('All', { exact: true }).first().click(); await p.waitForTimeout(600);
  const waived = await text(p.locator('tr', { hasText: 'ZZTEST Overdue filing' }));
  await p.locator('tr', { hasText: 'ZZTEST Overdue filing' }).getByRole('button', { name: 'Reopen' }).click(); await fillText('Reason', 'ZZTEST needed after all'); await okButton('Reopen').click(); await p.waitForTimeout(1200);
  await shot('06-deliverables');
  return `waived: ${waived} || reopened: ${await text(p.locator('tr', { hasText: 'ZZTEST Overdue filing' }))}`;
});
await mstep('deliverable: task link and expanded row', async () => {
  const link = p.locator('tr', { hasText: 'ZZTEST Site visit' }).getByRole('link', { name: 'Open task' });
  const href = await link.getAttribute('href');
  await p.locator('tr', { hasText: 'ZZTEST Quarterly report' }).locator('.ant-table-row-expand-icon').click(); await p.waitForTimeout(400);
  return `task link ${href}; expanded: ${await text(p.locator('.ant-table-expanded-row').first())}`;
});
await mstep('measures: add one', async () => {
  await tab('Measures'); await p.getByRole('button', { name: 'Add measure' }).first().click();
  await fillText('Measure', 'ZZTEST Members served'); await fillText('Unit', 'members'); await dlg().getByLabel('Target', { exact: false }).first().fill('200'); await dlg().getByLabel('Current value', { exact: false }).first().fill('50');
  await okButton('Save').click(); await p.waitForTimeout(1000); await shot('07-measures'); return await text(p.locator('.ant-table-tbody'));
});
await mstep('documents: start checklist and edit one', async () => {
  await tab('Documents'); await p.getByRole('button', { name: 'Start checklist' }).click(); await p.waitForTimeout(1500);
  const rows = await p.locator('.ant-table-tbody tr').count();
  await p.getByRole('button', { name: /Edit Project budget/ }).click(); await pick('Status', 'In progress'); await okButton('Save').click(); await p.waitForTimeout(1000);
  await shot('08-documents'); return `${rows} rows; ${await text(p.locator('tr', { hasText: 'Project budget' }).first())}`;
});
let linked = false;
await mstep('services: link a charge (counts toward) and read the check result', async () => {
  await tab('Services');
  if (!serviceLine) return 'no charge exists in this agency: skipped';
  await p.getByRole('button', { name: 'Link service' }).click();
  await lookup('Charge', String(serviceLine.number ?? ''));
  await okButton('Link service').click(); await p.waitForTimeout(1500);
  const refusal = dlg().isVisible().catch(() => false) ? await text(dlg()).catch(() => '') : '';
  if (/Alert|grant|period|draft|date/i.test(refusal) && await dlg().isVisible().catch(() => false)) { const r = await text(dlg()); await dlg().getByRole('button', { name: 'Cancel' }).click(); return `refused: ${r.slice(0, 250)}`; }
  linked = true; await shot('09-services'); return await text(p.locator('.wf-fund-tab'));
});
await mstep('services: run the duplicate funding check', async () => { await p.getByRole('button', { name: 'Run duplicate funding check' }).click(); await p.waitForTimeout(1500); return await text(p.locator('.wf-fund-tab .ant-alert').first()); });
if (linked) await mstep('flags: open the flag the link raised, resolve without a reason (refused), then resolve', async () => {
  await p.goto(`${base}/funding/flags?grant=${grantId}`); await p.getByRole('button', { name: 'Resolve' }).first().waitFor();
  const row = await text(p.locator('tr.ant-table-row').first()); await shot('09b-flags-open');
  await p.getByRole('button', { name: 'Resolve' }).first().click(); await pick('Resolution', 'Allowed by the grant terms'); await fillText('Reason', 'ZZTEST terms allow it'); await okButton('Resolve').click(); await p.waitForTimeout(800);
  const refusal = await text(dlg());
  await fillText('Grant clause', 'ZZTEST section 4.2'); await okButton('Resolve').click(); await p.waitForTimeout(1500);
  await p.getByText('Resolved', { exact: true }).first().click(); await p.waitForTimeout(1200); await shot('09c-flags-resolved');
  const after = await text(p.locator('tr.ant-table-row').first());
  await p.goto(`${grantUrl}?tab=services`); await p.getByRole('tab', { name: 'Services' }).first().waitFor(); await p.waitForTimeout(1200);
  return `open row: ${row} || refusal: ${refusal.slice(0, 140)} || resolved row: ${after}`;
});
if (linked) await mstep('services: remove with a reason', async () => {
  await p.locator('.ant-table-tbody').getByRole('button', { name: 'Remove' }).first().click(); await okButton('Remove').click(); await p.waitForTimeout(700);
  const refusal = await text(dlg()); await fillText('Reason', 'ZZTEST linked by mistake'); await okButton('Remove').click(); await p.waitForTimeout(1200);
  await p.locator('.ant-switch').first().click(); await p.waitForTimeout(500);
  return `refusal: ${refusal.slice(0, 120)} || after: ${await text(p.locator('.ant-table-tbody'))}`;
});
await mstep('overview tab', async () => { await tab('Overview'); await shot('10-overview'); return await text(p.locator('.wf-fund-tab')); });
await mstep('history tab', async () => { await tab('History'); await p.waitForTimeout(800); await shot('11-history'); return (await text(p.locator('.wf-fund-tabs .ant-table-tbody'))).slice(0, 250); });
await mstep('close the grant while it is active (server refuses)', async () => {
  const buttons = await p.locator('.wf-fund-head-actions button').allInnerTexts();
  return `header buttons: ${buttons.join(' / ')}`;
});
await mstep('start close-out, then close (refused: open deliverables)', async () => {
  await p.getByRole('button', { name: 'Start close-out' }).click(); await okButton('Start close-out').click(); await p.waitForTimeout(1500);
  const alert = await text(p.locator('.wf-fund-page .ant-alert').first());
  await p.getByRole('button', { name: 'Close grant' }).click(); await okButton('Close grant').click(); await p.waitForTimeout(1000);
  const refusal = await text(dlg()); await dlg().getByRole('button', { name: 'Cancel' }).click();
  await shot('12-closing');
  return `alert: ${alert.slice(0, 200)} || refusal: ${refusal.slice(0, 250)}`;
});
await step('flags page', async () => { await p.goto(`${base}/funding/flags`); await p.locator('.wf-fund-page').waitFor(); await p.waitForTimeout(1500); await shot('13-flags'); return await text(p.locator('.wf-fund-page')); });
await mstep('flags: resolve the first open flag (escalate needs a reason; then resolve)', async () => {
  const btn = p.getByRole('button', { name: 'Resolve' }).first();
  if (!(await btn.count())) return 'no open flag to resolve';
  await btn.click(); await pick('Resolution', 'Not the same service'); await okButton('Resolve').click(); await p.waitForTimeout(700);
  const refusal = await text(dlg()); await fillText('Reason', 'ZZTEST different date and provider'); await okButton('Resolve').click(); await p.waitForTimeout(1500);
  return `before reason: ${refusal.slice(0, 160)} || after: ${await text(p.locator('.ant-table-tbody'))}`;
});
await step('settings page', async () => { await p.goto(`${base}/funding/settings`); await p.locator('.wf-fund-settings').waitFor(); await p.waitForTimeout(1200); await shot('14-settings'); return await text(p.locator('.wf-fund-settings')); });
await step('home after the work (filters)', async () => {
  await p.goto(`${base}/funding`); await p.locator('.wf-fund-page .ant-table').first().waitFor(); await p.waitForTimeout(1500);
  await p.getByLabel('Search grants').fill('ZZTEST'); await p.waitForTimeout(400); await shot('15-home-after');
  return await text(p.locator('.ant-table-tbody').first());
});
await step('menu: Billing area shows Funding and not Grants', async () => { const nav = await text(p.locator('.ss-area-tabs')); return nav; });

// Phone width
await p.setViewportSize({ width: 390, height: 844 });
const wide = async (name) => { await p.waitForTimeout(1200); const w = await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1); console.log(`[phone] ${name}: page scrolls sideways = ${w}`); await shot(`phone-${name}`); };
await step('phone: home', async () => { await p.goto(`${base}/funding`); await p.locator('.wf-fund-page').waitFor(); await wide('home'); });
for (const t of (grantId ? ['overview', 'budget', 'spending', 'deliverables', 'measures', 'services', 'documents', 'history'] : [])) {
  await step(`phone: grant ${t}`, async () => { await p.goto(`${base}/funding/grants/${grantId}?tab=${t}`); await p.locator('.wf-fund-tabs').waitFor(); await wide(t); });
}
await step('phone: flags and settings', async () => { await p.goto(`${base}/funding/flags`); await wide('flags'); await p.goto(`${base}/funding/settings`); await wide('settings'); });
await p.setViewportSize({ width: 1024, height: 800 });
await step('tablet: home and grant', async () => { await p.goto(`${base}/funding`); await p.waitForTimeout(1500); await shot('tablet-home'); if (grantId) { await p.goto(`${base}/funding/grants/${grantId}?tab=budget`); await p.waitForTimeout(1500); await shot('tablet-grant'); } });

console.log('refused (4xx) responses:', [...new Set(refused)].join(' | ') || 'none');
console.log('errors:', [...new Set(errs)].join(' | ') || 'none');
console.log('failed steps:', failures.join(' | ') || 'none');
await b.close();
