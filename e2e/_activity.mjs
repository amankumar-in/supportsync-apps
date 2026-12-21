// Reads the activity roll-up of the busiest case and its member, then shows it. Usage: node --env-file=../api/.env _activity.mjs  (or --env-file=../.env --live)
import { chromium } from 'playwright';
const live = process.argv.includes('--live'); const base = live ? process.env.LIVE_WEB_URL : 'http://localhost:5183'; const apiBase = live ? process.env.LIVE_API_URL : '';
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1440, height: 1100 } }); p.setDefaultTimeout(25000);
const errs = []; p.on('pageerror', (e) => errs.push(String(e))); p.on('response', (r) => { if (r.status() >= 400 && !/sign-in|session/.test(r.url())) errs.push(r.status() + ' ' + r.url().replace(/^https?:\/\/[^/]+/, '')); });
await p.goto(base + '/sign-in'); await p.getByLabel('Work email').fill(live ? process.env.LIVE_ADMIN_EMAIL : process.env.SEED_ADMIN_EMAIL); await p.getByLabel('Password').fill(live ? process.env.LIVE_ADMIN_PASSWORD : process.env.SEED_ADMIN_PASSWORD);
await p.getByRole('button', { name: 'Sign in' }).click(); await p.waitForURL((u) => !u.pathname.startsWith('/sign-in'));
const best = await p.evaluate(async (apiBase) => {
  const agency = localStorage.getItem('supportsync.agencyId'); const h = { 'content-type': 'application/json', 'x-agency-id': agency };
  const r = await fetch(apiBase + '/api/o/episode/query', { credentials: 'include', method: 'POST', headers: h, body: JSON.stringify({ pageSize: 30 }) });
  let best = null;
  for (const e of (await r.json()).records ?? []) {
    const a = await (await fetch(apiBase + `/api/o/episode/${e.id}/activity`, { credentials: 'include', headers: h })).json();
    if (!a.entries) return { error: JSON.stringify(a) };
    if (!best || a.entries.length > best.n) best = { id: e.id, member: e.member_id, n: a.entries.length, kinds: [...new Set(a.entries.map((x) => x.meta?.kind ?? x.type))].join(', ') };
  }
  const m = await (await fetch(apiBase + `/api/o/member/${best.member}/activity`, { credentials: 'include', headers: h })).json();
  return { ...best, memberN: m.entries?.length, memberKinds: [...new Set((m.entries ?? []).map((x) => x.meta?.kind ?? x.type))].join(', '), memberErr: m.entries ? null : JSON.stringify(m) };
}, apiBase);
console.log(JSON.stringify({ ...best, id: undefined, member: undefined }));
if (best.id) { await p.goto(`${base}/o/episode/${best.id}?tab=activity`); await p.waitForTimeout(3000); await p.screenshot({ path: '/private/tmp/claude-501/s/963864299358/scratchpad/activity.png' }); }
console.log('errors', errs.join(' | ') || 'none'); await b.close();
