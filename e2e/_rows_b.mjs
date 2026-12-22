// Rows in the clinical, intake, documents, calendar, visits, messaging, exchange, workflow, setup and shell screens.
// For one table on each screen: a single click on an empty part of a row opens the expected address or panel,
// a link to a different record goes there instead, and a checkbox or button in the row does its own thing.
// Run: cd product && node --env-file=api/.env e2e/_rows_b.mjs
import { chromium } from 'playwright';
const base = 'http://localhost:5183';
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1440, height: 950 } });
p.setDefaultTimeout(15000);
const errs = [];
p.on('pageerror', (e) => errs.push(String(e).slice(0, 200)));
p.on('response', (r) => { if (r.status() >= 500) errs.push(`${r.status()} ${new URL(r.url()).pathname.slice(0, 100)}`); });
await p.goto(`${base}/sign-in`);
await p.getByLabel('Work email').fill(process.env.SEED_ADMIN_EMAIL);
await p.getByLabel('Password').fill(process.env.SEED_ADMIN_PASSWORD);
await p.getByRole('button', { name: 'Sign in' }).click();
await p.waitForURL((u) => !u.pathname.startsWith('/sign-in'));

// kind: 'to' = the row opens a page matching `expect`; 'panel' = the row opens a drawer or dialog on the same screen.
const screens = [
  { name: 'Referral inbox', url: '/referrals', kind: 'to', expect: /\/referrals\/[^/]+$/ },
  { name: 'Completed forms', url: '/forms/responses', kind: 'to', expect: /\/forms\/responses\/[^/]+$/, other: true },
  { name: 'Forms library (setup)', url: '/setup/forms', kind: 'to', expect: /\/setup\/forms\/[^/]+$/ },
  { name: 'Goal library', url: '/care-plans/library', kind: 'panel' },
  { name: 'Notes (all notes)', url: '/notes', kind: 'to', expect: /\/notes\/[^/]+$/, tab: 'All notes' },
  { name: 'Outgoing referrals', url: '/referrals-out', kind: 'panel', other: true },
  { name: 'Transitions of care', url: '/clinical/hospital-follow-ups', kind: 'panel' },
  { name: 'Supervision: unsigned notes by author (filters the list below)', url: '/supervision?tab=documentation', kind: 'to', expect: /\/supervision/ },
  { name: 'Documents', url: '/documents', kind: 'panel' },
  { name: 'Signing inbox', url: '/documents/signing', kind: 'to', expect: /\/documents\/signing\/[^/]+$/ },
  { name: 'Message templates', url: '/messages/templates', kind: 'panel' },
  { name: 'Broadcasts', url: '/messages/broadcasts', kind: 'panel' },
  { name: 'Data exchange log', url: '/exchange?tab=log', kind: 'to', expect: /\/exchange\?tab=(receive|send|log)&file=|\/exchange\?.*file=/ },
  { name: 'Visit history', url: '/visits/history', kind: 'to', expect: /\/visits\/[^/]+$/, other: true },
  { name: 'Waitlist', url: '/calendar/waitlist', kind: 'to', expect: /\/o\/waitlist_entry\/[^/]+$/, other: true },
  { name: 'Object manager', url: '/setup/objects', kind: 'to', expect: /\/setup\/objects\/[^/]+$/ },
  { name: 'Teams', url: '/setup/teams', kind: 'panel', other: true },
  { name: 'Security: people', url: '/admin/security', tab: 'People|Users', kind: 'to', expect: /\/workforce\/staff\/[^/]+\?tab=access$/ },
  { name: 'Tasks setup: queues', url: '/admin/todo', kind: 'panel', tab: 'Team queues' },
  { name: 'Approval processes', url: '/setup/approvals', kind: 'panel' },
  { name: 'Automation rules', url: '/setup/automation', kind: 'panel' },
  { name: 'Workflows setup', url: '/setup/workflows', kind: 'to', expect: /\/setup\/workflows\/[^/]+$/ },
  { name: 'Approvals inbox', url: '/approvals', kind: 'panel', tab: 'My requests' },
];

const interactive = 'a, button, input, label, .ant-select, .ant-switch, .ant-checkbox-wrapper, .ant-table-selection-column, .ant-table-row-expand-icon-cell';
const panelOpen = () => p.locator('.ant-drawer-open, .ant-modal-wrap:not([style*="display: none"]) .ant-modal').count();
// The last table cell that holds no link or control, so the click lands on empty row space.
async function emptyCell(row) {
  const cells = row.locator('td');
  const n = await cells.count();
  for (let i = n - 1; i >= 0; i--) {
    const cell = cells.nth(i);
    if ((await cell.locator(interactive).count()) === 0 && (await cell.innerText()).trim().length >= 0 && !(await cell.getAttribute('class'))?.includes('selection')) return cell;
  }
  return null;
}

const only = process.env.ONLY ? new RegExp(process.env.ONLY) : null;
for (const s of screens) {
  if (only && !only.test(s.name)) continue;
  try {
    await p.goto(`${base}${s.url}`); await p.waitForTimeout(2800);
    if (s.tab) { await p.getByRole('tab', { name: new RegExp(s.tab) }).first().click().catch(() => undefined); await p.waitForTimeout(1500); }
    const rows = p.locator('tbody tr.ss-opens');
    const count = await rows.count();
    if (!count) { console.log(`[${s.name}] no clickable rows here (no data or opens=null): rows=${await p.locator('tbody tr.ant-table-row').count()}`); continue; }
    const row = rows.first();
    const cell = await emptyCell(row);
    if (!cell) { console.log(`[${s.name}] SKIP: no empty cell in first row`); continue; }
    const before = p.url();
    const panelsBefore = await panelOpen();
    await cell.click({ position: { x: 4, y: 4 } }); await p.waitForTimeout(1200);
    if (s.kind === 'to') console.log(`[${s.name}] click empty cell opens page: ${s.expect.test(p.url()) ? 'PASS' : 'FAIL'} -> ${p.url().replace(base, '')}`);
    else console.log(`[${s.name}] click empty cell opens panel: ${(await panelOpen()) > panelsBefore ? 'PASS' : 'FAIL'} (${before === p.url() ? 'same page' : `went to ${p.url().replace(base, '')}`})`);

    // A link to a different record goes there instead of opening the row.
    if (s.other) {
      await p.goto(`${base}${s.url}`); await p.waitForTimeout(2500);
      if (s.tab) { await p.getByRole('tab', { name: new RegExp(s.tab) }).first().click().catch(() => undefined); await p.waitForTimeout(1200); }
      const link = p.locator('tbody tr.ss-opens a[href]:not(.ss-row-link)').first();
      if (await link.count()) {
        const href = await link.getAttribute('href');
        await link.click(); await p.waitForTimeout(1200);
        console.log(`[${s.name}] link to another record goes to ${href}: ${p.url().endsWith(href) || p.url().includes(href.split('?')[0]) ? 'PASS' : 'FAIL'} -> ${p.url().replace(base, '')}`);
      } else console.log(`[${s.name}] no link to another record in the rows`);
    }

    // A button or checkbox in the row does its own thing and does not open the row.
    await p.goto(`${base}${s.url}`); await p.waitForTimeout(2500);
    if (s.tab) { await p.getByRole('tab', { name: new RegExp(s.tab) }).first().click().catch(() => undefined); await p.waitForTimeout(1200); }
    const urlBefore = p.url(); const pBefore = await panelOpen();
    const own = p.locator('tbody tr.ss-opens').first().locator('input[type="checkbox"], .ant-switch, button.ant-btn:not(.ant-btn-link):not(.ant-btn-color-link)').first();
    if (await own.count()) {
      await own.click({ force: true }).catch(() => undefined); await p.waitForTimeout(900);
      const opened = p.url() !== urlBefore || (await panelOpen()) > pBefore;
      const text = (await own.getAttribute('aria-label')) ?? (await own.innerText().catch(() => '')) ?? '';
      console.log(`[${s.name}] own control (${text.trim().slice(0, 30) || 'control'}) ${opened ? 'moved the page or opened a panel (check: may be its own action)' : 'did not open the row: PASS'}`);
    } else console.log(`[${s.name}] no checkbox, switch or button in the first row`);
  } catch (e) { console.log(`[${s.name}] ERROR ${String(e).slice(0, 160)}`); }
}

// Phone pass at 390 x 844: lists that draw cards instead of a table. Tapping an empty corner of the card opens the record.
await p.setViewportSize({ width: 390, height: 844 });
const cards = [
  { name: 'Phone: Day sheet cards', url: '/calendar/day-sheet', sel: '.calf-card', kind: 'panel' },
  { name: 'Phone: Notes list cards', url: '/notes', tab: 'All notes', sel: 'a.cln-card-row', kind: 'to', expect: /\/notes\/[^/]+$/ },
  { name: 'Phone: Waitlist cards', url: '/calendar/waitlist', sel: 'tbody tr.ss-opens', kind: 'to', expect: /\/o\/waitlist_entry\/[^/]+$/ },
  { name: 'Phone: Security people cards', url: '/admin/security', tab: 'People|Users', sel: 'tbody tr.ss-opens', kind: 'to', expect: /\/workforce\/staff\/[^/]+\?tab=access$/ },
  { name: 'Phone: Completed forms cards', url: '/forms/responses', sel: 'tbody tr.ss-opens', kind: 'to', expect: /\/forms\/responses\/[^/]+$/ },
  { name: 'Phone: Approvals cards', url: '/approvals', tab: 'My requests', sel: 'article.wf-step-card.ss-opens', kind: 'panel' },
];
for (const s of cards) {
  if (only && !only.test(s.name)) continue;
  try {
    await p.goto(`${base}${s.url}`); await p.waitForTimeout(2800);
    if (s.tab) { await p.getByRole('tab', { name: new RegExp(s.tab) }).first().click().catch(() => undefined); await p.waitForTimeout(1500); }
    const card = p.locator(s.sel).first();
    if (!(await card.count())) { console.log(`[${s.name}] no cards here (no data)`); continue; }
    const pBefore = await panelOpen();
    await card.click({ position: { x: 3, y: 3 } }); await p.waitForTimeout(1200);
    if (s.kind === 'to') console.log(`[${s.name}] tap on empty corner opens page: ${s.expect.test(p.url()) ? 'PASS' : 'FAIL'} -> ${p.url().replace(base, '')}`);
    else console.log(`[${s.name}] tap on empty corner opens panel: ${(await panelOpen()) > pBefore ? 'PASS' : 'FAIL'}`);
  } catch (e) { console.log(`[${s.name}] ERROR ${String(e).slice(0, 160)}`); }
}
console.log('[page errors]', errs.length ? errs.join(' | ') : 'none');
await b.close();
