// The note editor's procedure code picker: what it offers for the case's program.
import { chromium } from 'playwright';
const live = process.argv.includes('--live'); const base = live ? process.env.LIVE_WEB_URL : 'http://localhost:5183';
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1440, height: 950 } }); p.setDefaultTimeout(20000);
const errs = []; p.on('pageerror', (e) => errs.push(String(e).slice(0, 200))); p.on('response', (r) => { if (r.status() >= 400 && !/sign-in|session/.test(r.url())) errs.push(r.status() + ' ' + r.url().replace(/^https?:\/\/[^/]+/, '').slice(0, 100)); });
await p.goto(base + '/sign-in'); await p.getByLabel('Work email').fill(live ? process.env.LIVE_ADMIN_EMAIL : process.env.SEED_ADMIN_EMAIL); await p.getByLabel('Password').fill(live ? process.env.LIVE_ADMIN_PASSWORD : process.env.SEED_ADMIN_PASSWORD);
await p.getByRole('button', { name: 'Sign in' }).click(); await p.waitForURL((u) => !u.pathname.startsWith('/sign-in'));
const { readFileSync } = await import('node:fs');
// On live the API is on its own host, so the case comes from the walk's saved state.
const saved = live ? JSON.parse(readFileSync('/private/tmp/claude-501/s/963864299358/scratchpad/fresh/state-live.json', 'utf8')) : null;
const ep = saved ? { id: saved.episodeId, member_id: saved.memberId, number: 'walk case' } : await p.evaluate(async () => { const r = await fetch('/api/o/episode/query', { method: 'POST', headers: { 'content-type': 'application/json' }, credentials: 'include', body: JSON.stringify({ filters: [{ field: 'stage', op: 'eq', value: 'enrolled' }], limit: 1 }) }); return (await r.json()).records?.[0]; });
console.log('episode', ep?.number, ep?._labels?.program_id);
await p.goto(`${base}/notes/new?member=${ep.member_id}&episode=${ep.id}`); await p.waitForTimeout(4000);
await p.getByLabel('Type of note').click(); await p.waitForTimeout(600); await p.keyboard.type('Home visit'); await p.waitForTimeout(500); await p.keyboard.press('Enter'); await p.waitForTimeout(500);
if (!(await p.getByLabel('Date of service').inputValue())) { await p.getByLabel('Date of service').click(); await p.locator('.ant-picker-dropdown:visible .ant-picker-today-btn, .ant-picker-dropdown:visible .ant-picker-now-btn').first().click(); }
await p.locator('label, .ant-radio-wrapper, [role=radio]').filter({ hasText: 'Progress note' }).first().click();
await p.getByRole('button', { name: 'Start writing' }).click(); await p.waitForURL(/notes\/[0-9a-f-]{36}/); await p.waitForTimeout(3000);
const sw = p.locator('#cln-billable'); await sw.scrollIntoViewIfNeeded(); if ((await sw.getAttribute('aria-checked')) !== 'true') await sw.click(); await p.waitForTimeout(1500);
await p.locator('#cln-code').click(); await p.waitForTimeout(1200);
console.log('[options]', (await p.locator('.ant-select-dropdown:visible').innerText().catch(() => 'no dropdown')).replace(/\n+/g, ' | ').slice(0, 700));
await p.screenshot({ path: '/private/tmp/claude-501/s/963864299358/scratchpad/codepick.png' });
await p.locator('.ant-select-dropdown:visible .ant-select-item-option').first().click(); await p.waitForTimeout(500);
console.log('[picked]', await p.locator('#cln-code').inputValue(), '/', await p.locator('#cln-mod').inputValue());
console.log('errors', [...new Set(errs)].join(' | ') || 'none'); await b.close();
