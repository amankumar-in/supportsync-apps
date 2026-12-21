// The overpayment case drawer and the appeals report, on screen.
import { chromium } from 'playwright';
const live = process.argv.includes('--live'); const base = live ? process.env.LIVE_WEB_URL : 'http://localhost:5183';
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1440, height: 1000 } }); p.setDefaultTimeout(25000);
const errs = []; p.on('pageerror', (e) => errs.push(String(e))); p.on('response', (r) => { if (r.status() >= 400 && !/sign-in|session/.test(r.url())) errs.push(r.status() + ' ' + r.url().replace(/^https?:\/\/[^/]+/, '')); });
await p.goto(base + '/sign-in'); await p.getByLabel('Work email').fill(live ? process.env.LIVE_ADMIN_EMAIL : process.env.SEED_ADMIN_EMAIL); await p.getByLabel('Password').fill(live ? process.env.LIVE_ADMIN_PASSWORD : process.env.SEED_ADMIN_PASSWORD);
await p.getByRole('button', { name: 'Sign in' }).click(); await p.waitForURL((u) => !u.pathname.startsWith('/sign-in'));
await p.goto(base + '/billing/reports?tab=appeals'); await p.getByText('Disputes and appeals').first().waitFor(); await p.getByText('Write-offs by reason').waitFor(); await p.waitForTimeout(1200);
console.log('report stats:', (await p.locator('.bl-rep-stats, .bl-stats').first().innerText().catch(() => '(no stats class)')).replace(/\n+/g, ' | ').slice(0, 300));
console.log('report rows:', (await p.locator('.ant-table-row').allInnerTexts()).map((x) => x.replace(/\s+/g, ' ')).slice(0, 4).join(' || ').slice(0, 500));
await p.screenshot({ path: 'shots/_ovp_report.png', fullPage: true });
const made = await p.evaluate(async (apiBase) => {
  const agency = localStorage.getItem('supportsync.agencyId');
  const call = async (path, json) => { const r = await fetch(apiBase + path, { credentials: 'include', method: json ? 'POST' : 'GET', headers: { 'content-type': 'application/json', 'x-agency-id': agency }, ...(json ? { body: JSON.stringify(json) } : {}) }); return { status: r.status, body: await r.json().catch(() => null) }; };
  const have = await call('/api/o/overpayment_case/query', { pageSize: 5 });
  if ((have.body?.records ?? []).some((r) => ['open', 'confirmed', 'notice_sent'].includes(r.status))) return 'already one';
  const claims = await call('/api/o/claim/query', { pageSize: 1 }); const claim = (claims.body?.records ?? [])[0];
  const r = await call('/api/o/overpayment_case', { amount: 12.5, status: 'open', cause: 'paid_twice', claim_id: claim?.id, payer_id: claim?.payer_id, member_id: claim?.member_id, notes: 'ZZTEST fictional case for checking the screen' });
  return r.status + ' ' + (r.body?.number ?? JSON.stringify(r.body).slice(0, 200));
}, live ? process.env.LIVE_API_URL : '');
console.log('case:', made);
await p.goto(base + '/billing/follow-up?view=overpayments'); await p.getByText('Money that is not the agency’s must go back').waitFor(); await p.waitForTimeout(800);
const btn = p.getByRole('button', { name: /Work the case|^Open$/ }).first();
if (await btn.count()) {
  await btn.click(); const d = p.locator('.ant-drawer').last(); await d.getByText('1. The amount and the cause').waitFor(); await p.waitForTimeout(600);
  console.log('case steps:', (await d.locator('.bl-ovp-step h5').allInnerTexts()).map((x) => x.replace(/\n+/g, ' ')).join(' || '));
  console.log('checklist:', (await d.locator('.bl-ovp-checks label').allInnerTexts()).join(' | '));
  await p.screenshot({ path: 'shots/_ovp_case.png' });
} else console.log('no overpayment case to open');
console.log('errors:', [...new Set(errs)].slice(0, 5));
await Promise.race([b.close(), new Promise((r) => setTimeout(r, 3000))]); process.exit(0);
