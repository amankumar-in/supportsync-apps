// Closing a case on screen: review, discontinue, reasons side by side, discussion, handoff, what is still missing, then stop it.
import { chromium } from 'playwright';
const live = process.argv.includes('--live'); const base = live ? process.env.LIVE_WEB_URL : 'http://localhost:5183'; const apiBase = live ? process.env.LIVE_API_URL : '';
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1440, height: 1100 } }); p.setDefaultTimeout(25000);
const errs = []; p.on('pageerror', (e) => errs.push(String(e))); p.on('response', (r) => { if (r.status() >= 400 && !/sign-in|session/.test(r.url())) errs.push(r.status() + ' ' + r.url().replace(/^https?:\/\/[^/]+/, '')); });
await p.goto(base + '/sign-in'); await p.getByLabel('Work email').fill(live ? process.env.LIVE_ADMIN_EMAIL : process.env.SEED_ADMIN_EMAIL); await p.getByLabel('Password').fill(live ? process.env.LIVE_ADMIN_PASSWORD : process.env.SEED_ADMIN_PASSWORD);
await p.getByRole('button', { name: 'Sign in' }).click(); await p.waitForURL((u) => !u.pathname.startsWith('/sign-in'));
const ep = await p.evaluate(async (apiBase) => {
  const agency = localStorage.getItem('supportsync.agencyId');
  const r = await fetch(apiBase + '/api/o/episode/query', { credentials: 'include', method: 'POST', headers: { 'content-type': 'application/json', 'x-agency-id': agency }, body: JSON.stringify({ pageSize: 50, filters: [{ field: 'stage', op: 'eq', value: 'enrolled' }] }) });
  const list = (await r.json()).records ?? []; const pick = list.find((e) => /ZZ/i.test(String(e._labels?.member_id ?? ''))) ?? list[0];
  return pick ? { id: pick.id, member: pick.member_id, name: pick._labels?.member_id } : null;
}, apiBase);
console.log('case found:', Boolean(ep));
await p.goto(base + '/o/member/' + ep.member); await p.getByRole('link', { name: 'Graduation review and closing' }).first().waitFor(); console.log('case button: present');
await p.goto(base + '/closing/' + ep.id); await p.waitForTimeout(3000); console.log('page:', (await p.locator('.ss-page, main').first().innerText().catch(() => 'none')).replace(/\n+/g, ' | ').slice(0, 300), errs.slice(0, 3)); await p.getByText('1. Graduation review').waitFor();
console.log('review evidence:', (await p.locator('.cz-evidence').innerText()).replace(/\n+/g, ' | ').slice(0, 300));
const start = p.getByRole('button', { name: 'Start the graduation review' }); if (await start.count()) { await start.click(); }
await p.getByRole('button', { name: 'Discontinue ECM' }).click();
let m = p.locator('.ant-modal').last(); await m.locator('textarea').fill('ZZTEST: every goal is met and the member agrees ECM can end.'); await m.getByRole('button', { name: 'Record it' }).click();
await p.getByText('2. The reasons, each in its own list').waitFor();
console.log('reason columns:', (await p.locator('.cz-three > div').evaluateAll((els) => els.map((e) => e.innerText.replace(/\n+/g, ' ').slice(0, 150)))).join(' || '));
await p.locator('#dhcsReason').click(); await p.locator('.ant-select-dropdown:visible .ant-select-item-option').filter({ hasText: '1 Member met care plan goals' }).click();
const useIt = p.getByRole('button', { name: 'Use it' }); if (await useIt.count()) { console.log('suggestion:', (await useIt.locator('xpath=..').innerText()).replace(/\n+/g, ' ')); }
await p.getByRole('button', { name: 'Save the reasons' }).click(); await p.waitForTimeout(1200);
console.log('after reasons, steps:', (await p.locator('.cz-step').evaluateAll((els) => els.map((e) => e.querySelector('h5').innerText + ':' + [...e.classList].find((c) => c.startsWith('is-'))))).join(' | '));
console.log('approval step:', (await p.locator('.cz-step').filter({ hasText: '5. A second person approves' }).innerText()).replace(/\n+/g, ' | ').slice(0, 400));
console.log('close step:', (await p.locator('.cz-step').filter({ hasText: '8. Close the case' }).innerText()).replace(/\n+/g, ' | ').slice(0, 500));
await p.screenshot({ path: 'shots/_closing.png', fullPage: true });
await p.getByRole('button', { name: 'Stop this closing' }).click(); m = p.locator('.ant-modal').last(); await m.locator('textarea').fill('ZZTEST: this was only a check of the screen.'); await m.getByRole('button', { name: 'Stop it' }).click();
await p.getByText('The closing was stopped').waitFor();
console.log('stopped; start offered again:', await p.getByRole('button', { name: 'Start the graduation review' }).count());
console.log('errors:', [...new Set(errs)].slice(0, 5));
await Promise.race([b.close(), new Promise((r) => setTimeout(r, 3000))]); process.exit(0);
