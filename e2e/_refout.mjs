// Referrals out: counts on the views (no tiles), a plan-authorized referral's guide, and starting a referral from a goal.
import { chromium } from 'playwright';
const live = process.argv.includes('--live'); const base = live ? process.env.LIVE_WEB_URL : 'http://localhost:5183'; const apiBase = live ? process.env.LIVE_API_URL : '';
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1440, height: 1000 } }); p.setDefaultTimeout(25000);
const errs = []; p.on('pageerror', (e) => errs.push(String(e))); p.on('response', (r) => { if (r.status() >= 400 && !/sign-in|session/.test(r.url())) errs.push(r.status() + ' ' + r.url().replace(/^https?:\/\/[^/]+/, '')); });
await p.goto(base + '/sign-in'); await p.getByLabel('Work email').fill(live ? process.env.LIVE_ADMIN_EMAIL : process.env.SEED_ADMIN_EMAIL); await p.getByLabel('Password').fill(live ? process.env.LIVE_ADMIN_PASSWORD : process.env.SEED_ADMIN_PASSWORD);
await p.getByRole('button', { name: 'Sign in' }).click(); await p.waitForURL((u) => !u.pathname.startsWith('/sign-in'));
// One fictional plan-authorized referral sent twelve days ago, so the plan's decision is late.
const made = await p.evaluate(async (apiBase) => {
  const agency = localStorage.getItem('supportsync.agencyId');
  const call = async (path, json) => { const r = await fetch(apiBase + path, { credentials: 'include', method: json ? 'POST' : 'GET', headers: { 'content-type': 'application/json', 'x-agency-id': agency }, ...(json ? { body: JSON.stringify(json) } : {}) }); return { status: r.status, body: await r.json().catch(() => null) }; };
  const members = await call('/api/o/member/query', { pageSize: 3, q: 'ZZTEST' }); const member = (members.body.records ?? members.body.rows ?? [])[0];
  const sent = new Date(Date.now() - 12 * 86400000).toISOString().slice(0, 10);
  const r = await call('/api/clinical/referrals-out', { member_id: member.id, service: 'medically_tailored_meals', organization_name: 'ZZTEST Meals (fictional)', plan_tracked: true, sent_on: sent });
  return { id: r.body?.referral?.id, number: r.body?.referral?.number, status: r.status, problem: r.status >= 400 ? r.body : null };
}, apiBase);
console.log('made:', JSON.stringify(made).slice(0, 200));
await p.goto(base + '/referrals-out'); await p.getByRole('heading', { name: 'Outgoing referrals' }).waitFor(); await p.locator('.ant-segmented').first().waitFor();
console.log('views:', (await p.locator('.cl-toolbar .ant-segmented-item-label').allInnerTexts()).join(' | '), '| tiles left:', await p.locator('.cl-tiles').count());
await p.screenshot({ path: 'shots/_refout_list.png' });
await p.getByText(made.number).first().click(); const drawer = p.locator('.clc-drawer'); await drawer.getByText('What to expect from the plan').waitFor();
console.log('duties:', (await drawer.locator('.clc-duties li').allInnerTexts()).map((x) => x.replace(/\n+/g, ' ').slice(0, 90)).join(' || '));
console.log('unknown:', (await drawer.locator('.clc-unknown li').allInnerTexts()).join(' | ').slice(0, 260));
await p.screenshot({ path: 'shots/_refout_drawer.png' });
console.log('errors:', [...new Set(errs)].slice(0, 5));
await Promise.race([b.close(), new Promise((r) => setTimeout(r, 3000))]); process.exit(0);
