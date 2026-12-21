// The renewal steps on a member's authorization card.
import { chromium } from 'playwright';
const live = process.argv.includes('--live'); const base = live ? process.env.LIVE_WEB_URL : 'http://localhost:5183';
const memberArg = process.argv.find((a) => a.startsWith('--member='))?.slice(9);
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1440, height: 1100 } }); p.setDefaultTimeout(25000);
const errs = []; p.on('pageerror', (e) => errs.push(String(e))); p.on('response', (r) => { if (r.status() >= 400 && !/sign-in|session/.test(r.url())) errs.push(r.status() + ' ' + r.url().replace(/^https?:\/\/[^/]+/, '')); });
await p.goto(base + '/sign-in'); await p.getByLabel('Work email').fill(live ? process.env.LIVE_ADMIN_EMAIL : process.env.SEED_ADMIN_EMAIL); await p.getByLabel('Password').fill(live ? process.env.LIVE_ADMIN_PASSWORD : process.env.SEED_ADMIN_PASSWORD);
await p.getByRole('button', { name: 'Sign in' }).click(); await p.waitForURL((u) => !u.pathname.startsWith('/sign-in'));
let memberId = memberArg;
if (!memberId) memberId = await p.evaluate(async (apiBase) => {
  const agency = localStorage.getItem('supportsync.agencyId');
  const r = await fetch(apiBase + '/api/o/authorization/query', { credentials: 'include', method: 'POST', headers: { 'content-type': 'application/json', 'x-agency-id': agency }, body: JSON.stringify({ pageSize: 50, filters: [{ field: 'status', op: 'in', value: ['approved', 'partial'] }], sort: [{ field: 'end_date', dir: 'asc' }] }) });
  const body = await r.json(); return (body.records ?? [])[0]?.member_id ?? null;
}, live ? process.env.LIVE_API_URL : '');
console.log('member found:', Boolean(memberId));
await p.goto(base + '/o/member/' + memberId); const card = p.locator('#authorization'); await card.waitFor(); await card.scrollIntoViewIfNeeded(); await p.waitForTimeout(800);
console.log('card:', (await card.innerText()).replace(/\n+/g, ' | ').slice(0, 900));
const start = card.getByRole('button', { name: 'Start the renewal' });
if (await start.count()) { await start.click(); await card.getByText('Does the member still need ECM?').waitFor(); }
if (await card.getByText('Does the member still need ECM?').count()) {
  console.log('renewal:', (await card.locator('.cs-renew').innerText()).replace(/\n+/g, ' | ').slice(0, 700));
  const still = card.getByRole('button', { name: 'The member still needs ECM' });
  if (await still.count()) { await still.click(); const m = p.locator('.ant-modal').last(); await m.locator('textarea').fill('ZZTEST: goals are still open and the member wants to continue.'); await m.getByRole('button', { name: 'Record it' }).click(); await card.getByText('Supervisor’s review of the packet').waitFor(); }
  console.log('after decision:', (await card.locator('.cs-renew').innerText()).replace(/\n+/g, ' | ').slice(-420));
  console.log('send button disabled:', await card.getByRole('button', { name: 'Record that the request was sent' }).isDisabled());
}
await card.scrollIntoViewIfNeeded(); await card.screenshot({ path: 'shots/_renew_card.png' });
console.log('errors:', [...new Set(errs)].slice(0, 5));
await Promise.race([b.close(), new Promise((r) => setTimeout(r, 3000))]); process.exit(0);
