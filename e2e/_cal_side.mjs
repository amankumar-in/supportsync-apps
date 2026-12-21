// Day view with calendars side by side: columns per calendar, and a drag from one column to another moves the entry.
import { chromium } from 'playwright';
const live = process.argv.includes('--live'); const base = live ? process.env.LIVE_WEB_URL : 'http://localhost:5183'; const apiBase = live ? process.env.LIVE_API_URL : '';
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1440, height: 950 } }); p.setDefaultTimeout(20000);
const errs = []; const sent = []; p.on('request', (r) => { if (r.method() !== 'GET' && /calendar\/events/.test(r.url())) sent.push(r.method() + ' ' + r.url().replace(/^https?:\/\/[^/]+/, '').slice(0, 60) + ' ' + (r.postData() ?? '').slice(0, 200)); }); p.on('pageerror', (e) => errs.push(String(e).slice(0, 200))); p.on('response', (r) => { if (r.status() >= 400 && !/sign-in|session/.test(r.url())) errs.push(r.status() + ' ' + r.url().replace(/^https?:\/\/[^/]+/, '').slice(0, 100)); });
await p.goto(base + '/sign-in'); await p.getByLabel('Work email').fill(live ? process.env.LIVE_ADMIN_EMAIL : process.env.SEED_ADMIN_EMAIL); await p.getByLabel('Password').fill(live ? process.env.LIVE_ADMIN_PASSWORD : process.env.SEED_ADMIN_PASSWORD);
await p.getByRole('button', { name: 'Sign in' }).click(); await p.waitForURL((u) => !u.pathname.startsWith('/sign-in'));
const call = (method, path, body) => p.evaluate(async ({ apiBase, method, path, body }) => { const agency = localStorage.getItem('supportsync.agencyId'); const r = await fetch(apiBase + path, { credentials: 'include', method, headers: { 'content-type': 'application/json', 'x-agency-id': agency }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, json: await r.json().catch(() => null) }; }, { apiBase, method, path, body });
const boot = (await call('GET', '/api/calendar/bootstrap')).json; const cals = boot.calendars.filter((c) => c.type !== 'holiday');
console.log('calendars:', cals.map((c) => `${c.name}(${c.type},${c.level})`).join(', ').slice(0, 400));
if (!cals.some((c) => !c.is_mine && ['edit', 'manage'].includes(c.level))) { const t = await call('POST', '/api/o/calendar', { name: 'ZZTEST Team calendar', type: 'team', color: 'teal' }); console.log('team calendar made:', t.status); const again = (await call('GET', '/api/calendar/bootstrap')).json; boot.calendars = again.calendars; cals.length = 0; cals.push(...again.calendars.filter((c) => c.type !== 'holiday')); }
const two = [boot.calendars.find((c) => c.is_mine && c.type === 'personal'), cals.find((c) => !c.is_mine && ['edit', 'manage'].includes(c.level))].filter(Boolean);
if (two.length < 2) { console.log('needs a second calendar this person can edit'); await b.close(); process.exit(0); }
await call('PUT', '/api/calendar/settings', { selected_calendars: two.map((c) => c.id), side_by_side_day: true });
// A fictional entry on my calendar this afternoon.
const day = new Date().toISOString().slice(0, 10);
const made = await call('POST', '/api/calendar/events', { event: { kind: 'event', title: 'ZZTEST side by side', calendar_id: two[0].id, start_at: `${day}T21:00:00.000Z`, end_at: `${day}T22:00:00.000Z` }, override_reason: 'Fictional walk-through' });
const ev = made.json?.event ?? made.json; console.log('made', made.status, ev?.id ? 'ok' : JSON.stringify(made.json).slice(0, 200));
await p.goto(`${base}/calendar/day/${day}`); await p.waitForTimeout(3500);
const heads = await p.locator('.cal-tg-colhead-entity').allInnerTexts(); console.log('columns:', heads.map((h) => h.replace(/\n+/g, ' / ')).join(' | '));
await p.screenshot({ path: '/private/tmp/claude-501/s/963864299358/scratchpad/cal-side.png' });
const chip = p.locator('.cal-ev').filter({ hasText: 'ZZTEST side by side' }).first(); const from = await chip.boundingBox(); const cols = await p.locator('.cal-tg-col').all();
console.log('chip', !!from, 'columns in grid', cols.length);
if (from && cols.length >= 2) { const to = await cols[1].boundingBox(); await p.mouse.move(from.x + from.width / 2, from.y + 12); await p.mouse.down(); await p.mouse.move(to.x + to.width / 2, from.y + 14, { steps: 12 }); await p.mouse.up(); await p.waitForTimeout(2500);
  if (await p.locator('.ant-modal:visible').count()) { console.log('asks:', (await p.locator('.ant-modal:visible').last().innerText()).replace(/\n+/g, ' | ').slice(0, 300)); await p.locator('.ant-modal:visible .ant-btn-primary').last().click(); await p.waitForTimeout(2000); }
  console.log('sent:', sent.slice(-2).join(' || '), '| toast:', (await p.locator('.ant-message-notice').allInnerTexts()).join(' / '));
  const after = (await call('GET', `/api/o/calendar_event/${ev.id}`)).json; const r = after.record ?? after; console.log('moved to the other calendar:', r.calendar_id === two[1].id, '| same time:', r.start_at === `${day}T21:00:00.000Z`);
  await p.screenshot({ path: '/private/tmp/claude-501/s/963864299358/scratchpad/cal-side-after.png' }); }
await call('DELETE', `/api/o/calendar_event/${ev.id}`);
console.log('errors', [...new Set(errs)].join(' | ') || 'none'); await b.close();
