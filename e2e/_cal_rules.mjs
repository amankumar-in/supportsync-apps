// The new scheduling rules on the settings screen, and a locked appointment refused by the server.
import { chromium } from 'playwright';
const live = process.argv.includes('--live'); const base = live ? process.env.LIVE_WEB_URL : 'http://localhost:5183'; const apiBase = live ? process.env.LIVE_API_URL : '';
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1440, height: 1000 } }); p.setDefaultTimeout(25000);
const errs = []; p.on('pageerror', (e) => errs.push(String(e).slice(0, 200))); p.on('response', (r) => { if (r.status() >= 500) errs.push(r.status() + ' ' + r.url().replace(/^https?:\/\/[^/]+/, '')); });
await p.goto(base + '/sign-in'); await p.getByLabel('Work email').fill(live ? process.env.LIVE_ADMIN_EMAIL : process.env.SEED_ADMIN_EMAIL); await p.getByLabel('Password').fill(live ? process.env.LIVE_ADMIN_PASSWORD : process.env.SEED_ADMIN_PASSWORD);
await p.getByRole('button', { name: 'Sign in' }).click(); await p.waitForURL((u) => !u.pathname.startsWith('/sign-in'));
await p.goto(base + '/admin/scheduling'); await p.getByText('A room booked twice at the same time').waitFor();
for (const label of ['An appointment cannot be moved or deleted once it is', 'A room booked twice at the same time', 'Staff with no current, verified license or certification', 'A note can be started without an appointment']) console.log(label, ':', await p.getByText(label).count());
await p.getByText('A room booked twice at the same time').scrollIntoViewIfNeeded(); await p.screenshot({ path: 'shots/_cal_rules.png' });
const out = await p.evaluate(async (apiBase) => {
  const agency = localStorage.getItem('supportsync.agencyId');
  const call = async (path, method, json) => { const r = await fetch(apiBase + path, { credentials: 'include', method, headers: { 'content-type': 'application/json', 'x-agency-id': agency }, ...(json ? { body: JSON.stringify(json) } : {}) }); return { status: r.status, body: await r.json().catch(() => null) }; };
  const start = new Date(Date.now() + 40 * 86400000); start.setUTCHours(18, 0, 0, 0); const end = new Date(start.getTime() + 3600000);
  const made = await call('/api/calendar/events', 'POST', { title: 'ZZTEST lock check', kind: 'event', start_at: start.toISOString(), end_at: end.toISOString() });
  const settings = await call('/api/calendar/settings/agency', 'GET');
  return { made: made.status, locked: made.body?.event?.locked, rule: settings.body?.locked_statuses ?? settings.body?.settings?.locked_statuses, id: made.body?.event?.id, del: made.body?.event?.id ? (await call('/api/calendar/events/' + made.body.event.id, 'DELETE')).status : null };
}, apiBase);
console.log('api:', JSON.stringify(out));
console.log('errors:', [...new Set(errs)].slice(0, 5));
await Promise.race([b.close(), new Promise((r) => setTimeout(r, 3000))]); process.exit(0);
