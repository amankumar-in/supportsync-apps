// The room board on screen: places, a member checked in to the waiting area, moved to a room from the menu, taken off.
import { chromium } from 'playwright';
const live = process.argv.includes('--live'); const base = live ? process.env.LIVE_WEB_URL : 'http://localhost:5183'; const apiBase = live ? process.env.LIVE_API_URL : '';
const OUT = '/private/tmp/claude-501/s/963864299358/scratchpad';
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1440, height: 900 } }); p.setDefaultTimeout(20000);
const errs = []; p.on('pageerror', (e) => errs.push(String(e).slice(0, 200))); p.on('response', (r) => { if (r.status() >= 400 && !/sign-in|session/.test(r.url())) errs.push(r.status() + ' ' + r.url().replace(/^https?:\/\/[^/]+/, '').slice(0, 100)); });
await p.goto(base + '/sign-in'); await p.getByLabel('Work email').fill(live ? process.env.LIVE_ADMIN_EMAIL : process.env.SEED_ADMIN_EMAIL); await p.getByLabel('Password').fill(live ? process.env.LIVE_ADMIN_PASSWORD : process.env.SEED_ADMIN_PASSWORD);
await p.getByRole('button', { name: 'Sign in' }).click(); await p.waitForURL((u) => !u.pathname.startsWith('/sign-in'));
const call = (method, path, body) => p.evaluate(async ({ apiBase, method, path, body }) => { const agency = localStorage.getItem('supportsync.agencyId'); const r = await fetch(apiBase + path, { credentials: 'include', method, headers: { 'content-type': 'application/json', 'x-agency-id': agency }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, json: await r.json().catch(() => null) }; }, { apiBase, method, path, body });
const ensure = async (name, type, extra = {}) => { const f = (await call('POST', '/api/o/schedule_resource/query', { filters: [{ field: 'name', op: 'eq', value: name }] })).json.records[0]; return f?.id ?? (await call('POST', '/api/o/schedule_resource', { name, type, ...extra })).json.id; };
const waiting = await ensure('ZZTEST Waiting area', 'waiting_area'); const room1 = await ensure('ZZTEST Room 1', 'room', { capacity: 1 }); await ensure('ZZTEST Room 2', 'room', { capacity: 4 });
const members = (await call('POST', '/api/o/member/query', { pageSize: 3, q: 'ZZTEST' })).json.records;
const made = [];
for (const [i, m] of members.slice(0, 2).entries()) {
  const start = new Date(Date.now() - 5 * 60000 + i * 60000); const ev = await call('POST', '/api/calendar/events', { event: { kind: 'appointment', title: 'ZZTEST board visit', member_id: m.id, start_at: start.toISOString(), end_at: new Date(start.getTime() + 30 * 60000).toISOString(), location_type: 'site' }, override_reason: 'Fictional walk-through' });
  const e = ev.json?.event ?? ev.json; made.push(e.id);
  const ci = await call('POST', `/api/calendar/events/${e.id}/status`, { action: 'check_in', ...(i === 0 ? { location_id: waiting } : {}) }); console.log('checked in', i, ci.status, i === 0 ? '(to the waiting area)' : '(no place)');
}
await p.goto(base + '/calendar/room-board'); await p.waitForTimeout(3000); await p.screenshot({ path: `${OUT}/board-1.png` });
const text = async () => (await p.locator('.calb-layout, .ss-page').first().innerText()).replace(/\n+/g, ' | ').slice(0, 900);
console.log('[board]', await text());
// Move the first member to Room 1 from the menu on their line.
await p.locator('.calb-box', { hasText: 'ZZTEST Waiting area' }).locator('.calb-member button').last().click(); await p.getByRole('menuitem', { name: 'Move to ZZTEST Room 1' }).click(); await p.waitForTimeout(2000);
// Place the second (not placed) member in Room 1 too: one more than it holds.
await p.locator('.calb-unplaced .calb-member button').last().click(); await p.getByRole('menuitem', { name: 'Place in ZZTEST Room 1' }).click(); await p.waitForTimeout(2000);
await p.screenshot({ path: `${OUT}/board-2.png` }); console.log('[after moves]', (await p.locator('.calb-box', { hasText: 'ZZTEST Room 1' }).innerText()).replace(/\n+/g, ' | ').slice(0, 400));
await p.getByLabel('Show initials only').click(); await p.waitForTimeout(500); console.log('[initials]', (await p.locator('.calb-box', { hasText: 'ZZTEST Room 1' }).locator('.calb-name').allInnerTexts()).join(', '));
await p.locator('.calb-box', { hasText: 'ZZTEST Room 1' }).locator('.calb-member button').first().click(); await p.getByRole('menuitem', { name: 'Take off the board' }).click(); await p.waitForTimeout(600);
await p.locator('.ant-modal:visible input').fill('Left for the day'); await p.locator('.ant-modal:visible .ant-btn-primary').click(); await p.waitForTimeout(2000);
console.log('[after taking off]', (await p.locator('.calb-box', { hasText: 'ZZTEST Room 1' }).innerText()).replace(/\n+/g, ' | ').slice(0, 300));
await p.setViewportSize({ width: 390, height: 800 }); await p.waitForTimeout(800); await p.screenshot({ path: `${OUT}/board-phone.png` }); console.log('phone page width', await p.evaluate(() => document.documentElement.scrollWidth));
for (const id of made) await call('DELETE', `/api/o/calendar_event/${id}`);
void room1; console.log('errors', [...new Set(errs)].join(' | ') || 'none'); await b.close();
