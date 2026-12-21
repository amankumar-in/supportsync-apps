// The return file compared with billing, on the file's own screen.
import { chromium } from 'playwright';
const live = process.argv.includes('--live'); const base = live ? process.env.LIVE_WEB_URL : 'http://localhost:5183';
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1440, height: 1000 } }); p.setDefaultTimeout(25000);
const errs = []; p.on('pageerror', (e) => errs.push(String(e))); p.on('response', (r) => { if (r.status() >= 400 && !/sign-in|session/.test(r.url())) errs.push(r.status() + ' ' + r.url().replace(/^https?:\/\/[^/]+/, '')); });
await p.goto(base + '/sign-in'); await p.getByLabel('Work email').fill(live ? process.env.LIVE_ADMIN_EMAIL : process.env.SEED_ADMIN_EMAIL); await p.getByLabel('Password').fill(live ? process.env.LIVE_ADMIN_PASSWORD : process.env.SEED_ADMIN_PASSWORD);
await p.getByRole('button', { name: 'Sign in' }).click(); await p.waitForURL((u) => !u.pathname.startsWith('/sign-in'));
const found = await p.evaluate(async (apiBase) => {
  const agency = localStorage.getItem('supportsync.agencyId');
  const r = await fetch(apiBase + '/api/exchange/files?direction=outbound&kind=ECM_RTF', { credentials: 'include', headers: { 'x-agency-id': agency } }); const body = await r.json().catch(() => null);
  const list = body?.files ?? body?.rows ?? body?.records ?? []; return { status: r.status, id: list[0]?.id ?? null, n: list.length, keys: body ? Object.keys(body) : [] };
}, live ? process.env.LIVE_API_URL : '');
console.log('files:', JSON.stringify(found));
if (found.id) {
  await p.goto(base + '/exchange?tab=send&file=' + found.id); await p.getByText('Compare with billing').waitFor(); await p.getByRole('button', { name: 'Compare', exact: true }).click();
  await p.locator('.exch-compare-facts').waitFor();
  console.log('facts:', (await p.locator('.exch-compare-facts').innerText()).replace(/\n+/g, ' | '));
  console.log('codes:', (await p.locator('.exch-compare-codes').innerText().catch(() => 'no differences')).replace(/\n+/g, ' | '));
  console.log('first member:', (await p.locator('.ant-collapse-item').first().innerText().catch(() => '')).replace(/\n+/g, ' | ').slice(0, 500));
  await p.getByText('Compare with billing').scrollIntoViewIfNeeded(); await p.screenshot({ path: 'shots/_recon.png' });
  console.log('by hand offered:', await p.getByText('Until the plan confirms its layout').count());
  await p.screenshot({ path: 'shots/_recon_full.png', fullPage: true });
}
console.log('errors:', [...new Set(errs)].slice(0, 5));
await Promise.race([b.close(), new Promise((r) => setTimeout(r, 3000))]); process.exit(0);
