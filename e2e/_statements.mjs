// Statements on the screens: run (check, make), open one, print page, mail file, hold, superbill.
import { chromium } from 'playwright';
const live = process.argv.includes('--live'); const base = live ? process.env.LIVE_WEB_URL : 'http://localhost:5183';
const shot = (n) => `/private/tmp/claude-501/s/963864299358/scratchpad/stm-${n}.png`;
const b = await chromium.launch(); const c = await b.newContext({ viewport: { width: 1440, height: 950 }, acceptDownloads: true }); const p = await c.newPage(); p.setDefaultTimeout(20000);
const errs = []; const watch = (pg) => { pg.on('pageerror', (e) => errs.push(String(e).slice(0, 200))); pg.on('response', (r) => { if (r.status() >= 500) errs.push(r.status() + ' ' + r.url().replace(/^https?:\/\/[^/]+/, '').slice(0, 100)); }); }; watch(p);
const said = async () => (await p.locator('.ant-message-notice, .ant-alert-error').allInnerTexts()).join(' | ').slice(0, 400);
await p.goto(base + '/sign-in'); await p.getByLabel('Work email').fill(live ? process.env.LIVE_ADMIN_EMAIL : process.env.SEED_ADMIN_EMAIL); await p.getByLabel('Password').fill(live ? process.env.LIVE_ADMIN_PASSWORD : process.env.SEED_ADMIN_PASSWORD);
await p.getByRole('button', { name: 'Sign in' }).click(); await p.waitForURL((u) => !u.pathname.startsWith('/sign-in'));
if (process.argv.includes('--bill-first')) {
  // Bill one more of the demo member's held charges to him, so there is a balance for a statement.
  await p.goto(base + '/billing/charges'); await p.waitForTimeout(3500);
  await p.getByRole('tab', { name: /On hold/ }).click(); await p.waitForTimeout(1500); await p.getByPlaceholder(/Search number/).fill('H0004'); await p.keyboard.press('Enter'); await p.waitForTimeout(2500);
  await p.locator('.ant-table-tbody tr.ant-table-row').first().getByText(/CHG-/).first().click(); await p.waitForTimeout(2500);
  await p.locator('.ant-drawer:visible').getByRole('button', { name: 'Bill the member' }).click(); await p.waitForTimeout(800);
  const bm = p.locator('.ant-modal:visible');
  await bm.getByLabel('Why? (kept in the history)').fill('ZZTEST the plan does not cover this service; the member chose to pay');
  await bm.getByRole('button', { name: 'Bill the member' }).click(); await p.waitForTimeout(2500); console.log('[billed]', await said());
}
await p.goto(base + '/billing/member-accounts?tab=statements'); await p.waitForTimeout(3500);
await p.getByRole('button', { name: 'Run statements' }).first().click(); await p.waitForTimeout(3500);
const m = p.locator('.ant-modal:visible');
console.log('[run]', (await m.innerText()).replace(/\n+/g, ' | ').slice(0, 900)); await p.screenshot({ path: shot(1) });
const make = m.getByRole('button', { name: /^Make \d+ statement/ });
if (await make.isEnabled()) { await make.click(); await p.waitForTimeout(3000); console.log('[made]', await said()); } else await m.getByRole('button', { name: 'Cancel' }).click();
await p.waitForTimeout(1500);
console.log('[list]', (await p.locator('.ant-card', { hasText: 'Statements' }).first().innerText()).replace(/\n+/g, ' | ').slice(0, 700)); await p.screenshot({ path: shot(2) });
await p.locator('.bl-link-cell').first().click(); await p.waitForTimeout(2500);
const d = p.locator('.ant-drawer:visible');
console.log('[statement]', (await d.innerText()).replace(/\n+/g, ' | ').slice(0, 1200)); await p.screenshot({ path: shot(3) });
await d.getByRole('button', { name: 'Show in the member portal' }).click(); await p.waitForTimeout(2000); console.log('[portal]', await said());
await d.getByRole('button', { name: 'Email a notice' }).click(); await p.waitForTimeout(2000); console.log('[email]', await said());
const [printed] = await Promise.all([c.waitForEvent('page'), d.getByRole('button', { name: 'Print' }).click()]); watch(printed);
await printed.waitForTimeout(4000); console.log('[print page]', (await printed.locator('article').innerText().catch(() => 'no article')).replace(/\n+/g, ' | ').slice(0, 500)); await printed.screenshot({ path: shot(4), fullPage: true }); await printed.close();
await p.locator('.ant-drawer:visible .ant-drawer-close').first().click(); await p.waitForTimeout(1200);
// The mail file for the chosen statement.
await p.screenshot({ path: shot(6) }); console.log('[boxes]', await p.locator('.ant-checkbox').count(), await p.locator('.ant-drawer:visible').count());
await p.locator('tbody td.ant-table-selection-column input').first().check({ force: true }); await p.waitForTimeout(500);
const [file] = await Promise.all([p.waitForEvent('download').catch(() => null), p.getByRole('button', { name: 'Make the file for the mail service' }).click()]);
await p.waitForTimeout(2500); console.log('[mail file]', file ? file.suggestedFilename() : 'no download', '|', await said());
// Superbill for the member.
await p.goto(base + '/billing/member-accounts'); await p.waitForTimeout(3000);
const row = p.locator('tr.bl-row-click', { hasText: 'Selfpay' });
if (await row.count()) {
  await row.click(); await p.waitForTimeout(2500);
  const acct = p.locator('.ant-drawer:visible');
  await acct.getByRole('button', { name: 'Superbill' }).click(); await p.waitForTimeout(800);
  const sb = p.locator('.ant-modal:visible');
  await sb.locator('input').nth(0).click(); await p.keyboard.type('11012026', { delay: 50 }); await p.keyboard.press('Enter');
  await sb.locator('input').nth(1).click(); await p.keyboard.type('12312026', { delay: 50 }); await p.keyboard.press('Enter'); await p.waitForTimeout(500);
  const [bill] = await Promise.all([c.waitForEvent('page'), sb.getByRole('button', { name: 'Open the superbill' }).click()]); watch(bill);
  await bill.waitForTimeout(4000); console.log('[superbill]', (await bill.locator('article').innerText().catch(() => 'no article')).replace(/\n+/g, ' | ').slice(0, 600)); await bill.screenshot({ path: shot(5), fullPage: true }); await bill.close();
} else console.log('[superbill] the member has no balance row; skipped');
console.log('errors', [...new Set(errs)].join(' | ') || 'none'); await b.close();
