// A class session on screen: the plan, registration past the limit, the reminder preview, sending, and the member's own link.
import { chromium } from 'playwright';
import { execSync } from 'node:child_process';
const live = process.argv.includes('--live'); const base = live ? process.env.LIVE_WEB_URL : 'http://localhost:5183'; const apiBase = live ? process.env.LIVE_API_URL : '';
const OUT = '/private/tmp/claude-501/s/963864299358/scratchpad';
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1440, height: 950 } }); p.setDefaultTimeout(20000);
const errs = []; p.on('pageerror', (e) => errs.push(String(e).slice(0, 200))); p.on('response', (r) => { if (r.status() >= 400 && !/sign-in|session/.test(r.url())) errs.push(r.status() + ' ' + r.url().replace(/^https?:\/\/[^/]+/, '').slice(0, 100)); });
await p.goto(base + '/sign-in'); await p.getByLabel('Work email').fill(live ? process.env.LIVE_ADMIN_EMAIL : process.env.SEED_ADMIN_EMAIL); await p.getByLabel('Password').fill(live ? process.env.LIVE_ADMIN_PASSWORD : process.env.SEED_ADMIN_PASSWORD);
await p.getByRole('button', { name: 'Sign in' }).click(); await p.waitForURL((u) => !u.pathname.startsWith('/sign-in'));
const call = (method, path, body) => p.evaluate(async ({ apiBase, method, path, body }) => { const agency = localStorage.getItem('supportsync.agencyId'); const r = await fetch(apiBase + path, { credentials: 'include', method, headers: { 'content-type': 'application/json', 'x-agency-id': agency }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, json: await r.json().catch(() => null) }; }, { apiBase, method, path, body });
const members = (await call('POST', '/api/o/member/query', { pageSize: 6, q: 'ZZTEST' })).json.records;
const start = new Date(Date.now() + 3 * 86_400_000); start.setUTCHours(22, 0, 0, 0); const day = start.toISOString().slice(0, 10);
const made = await call('POST', '/api/calendar/events', { event: { kind: 'appointment', title: 'ZZTEST Diabetes self-care class', is_group: true, is_class: true, capacity: 2, start_at: start.toISOString(), end_at: new Date(start.getTime() + 3600_000).toISOString(), location_type: 'site' }, override_reason: 'Fictional walk-through' });
const ev = made.json?.event ?? made.json; console.log('class made', made.status, ev?.id ? 'ok' : JSON.stringify(made.json).slice(0, 300));
await p.goto(`${base}/calendar?date=${day}&event=${ev.id}`); await p.waitForTimeout(3500);
await p.locator('.cal-ev', { hasText: 'ZZTEST Diabetes' }).first().click(); await p.waitForTimeout(1500); await p.screenshot({ path: `${OUT}/class-0.png` }); await p.getByRole('button', { name: /Roster and roll call|See roster/ }).click(); await p.waitForTimeout(2000);
const d = p.locator('.ant-drawer:visible').last();
await d.getByLabel('Topic').fill('Reading a glucose meter'); await d.getByLabel('Objectives').fill('Each person takes one reading with help and writes it down.');
await d.getByRole('button', { name: 'Save the plan' }).click(); await p.waitForTimeout(1800);
console.log('[plan]', (await d.locator('.calc-block').first().innerText()).replace(/\n+/g, ' | ').slice(-260));
for (const m of members.slice(0, 3)) {
  await d.locator('.calc .ant-select').first().click(); await p.keyboard.type(String(m.last_name ?? m._name).slice(0, 12)); await p.waitForTimeout(1200);
  await p.locator('.ant-select-dropdown:visible .ant-select-item-option').first().click(); await d.getByRole('button', { name: 'Register' }).click(); await p.waitForTimeout(1800);
}
console.log('[registration]', (await d.locator('.calc-block').last().innerText()).replace(/\n+/g, ' | ').slice(0, 700));
await p.screenshot({ path: `${OUT}/class-1.png` });
await d.getByRole('button', { name: 'Preview reminders' }).click(); await p.waitForTimeout(2000);
const m = p.locator('.ant-modal:visible').last(); console.log('[preview]', (await m.innerText()).replace(/\n+/g, ' | ').slice(0, 800));
const expand = m.locator('.ant-table-row-expand-icon:not(.ant-table-row-expand-icon-spaced)').first(); if (await expand.count()) { await expand.click(); await p.waitForTimeout(400); console.log('[wording]', (await m.locator('.calc-wording').first().innerText()).replace(/\n+/g, ' / ').slice(0, 400)); }
await p.screenshot({ path: `${OUT}/class-2.png` });
const sendBtn = m.getByRole('button', { name: /Send \d+ reminder/ }); if (await sendBtn.isEnabled()) { await sendBtn.click(); await p.waitForTimeout(2500); console.log('[after send]', (await d.locator('.calc-block').last().locator('tbody').innerText()).replace(/\n+/g, ' | ').slice(0, 400)); } else { console.log('[send] nobody can be messaged'); await m.locator('.ant-modal-footer button').first().click(); }
if (!live) {
  const token = execSync(`psql -At postgres://localhost:5432/supportsync_dev -c "select r->>'invite_token' from o_calendar_event e, jsonb_array_elements(e.roster) r where e.id = '${ev.id}' and r->>'invite_token' is not null limit 1"`).toString().trim();
  if (token) { const q = await b.newPage({ viewport: { width: 390, height: 780 } }); await q.goto(`${base}/class/${token}`); await q.waitForTimeout(2500); console.log('[member link]', (await q.locator('body').innerText()).replace(/\n+/g, ' | ').slice(0, 400)); await q.getByRole('button', { name: /I will come|Sí asistiré/ }).click(); await q.waitForTimeout(1500); console.log('[answered]', (await q.locator('.ant-alert').first().innerText()).slice(0, 120)); await q.screenshot({ path: `${OUT}/class-link.png` }); }
}
await call('DELETE', `/api/o/calendar_event/${ev.id}`);
console.log('errors', [...new Set(errs)].join(' | ') || 'none'); await b.close();
