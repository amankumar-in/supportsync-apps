// Live: a draft plan form opens with the holds field in place, and the member's case page loads with the holds card code.
import { chromium } from 'playwright';
const base = process.env.LIVE_WEB_URL; const apiBase = process.env.LIVE_API_URL;
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1440, height: 1000 } }); p.setDefaultTimeout(25000);
const errs = []; p.on('pageerror', (e) => errs.push(String(e))); p.on('response', (r) => { if (r.status() >= 400 && !/sign-in|session/.test(r.url())) errs.push(r.status() + ' ' + r.url().replace(/^https?:\/\/[^/]+/, '')); });
await p.goto(base + '/sign-in'); await p.getByLabel('Work email').fill(process.env.LIVE_ADMIN_EMAIL); await p.getByLabel('Password').fill(process.env.LIVE_ADMIN_PASSWORD);
await p.getByRole('button', { name: 'Sign in' }).click(); await p.waitForURL((u) => !u.pathname.startsWith('/sign-in'));
const found = await p.evaluate(async (apiBase) => {
  const agency = localStorage.getItem('supportsync.agencyId');
  const call = async (path, json) => { const r = await fetch(apiBase + path, { credentials: 'include', method: json ? 'POST' : 'GET', headers: { 'content-type': 'application/json', 'x-agency-id': agency }, ...(json ? { body: JSON.stringify(json) } : {}) }); return { status: r.status, body: await r.json().catch(() => null) }; };
  const forms = await call('/api/o/plan_form/query', { pageSize: 20 });
  const draft = (forms.body.records ?? forms.body.rows ?? []).find((f) => f.status === 'draft' && f.episode_id);
  if (!draft) return { none: true };
  const view = await call(`/api/plan-forms/${draft.id}`);
  const holds = await call(`/api/episodes/${draft.episode_id}/form-holds`);
  return { id: draft.id, member: draft.member_id, viewStatus: view.status, holdsOnForm: view.body?.holds?.length, caseHolds: holds.status, caseHoldCount: holds.body?.holds?.length };
}, apiBase);
console.log(JSON.stringify(found));
if (found.id) { await p.goto(`${base}/plan-forms/${found.id}`); await p.waitForSelector('.ss-pdf-canvas', { timeout: 60000 }); console.log('form page drew: true'); await p.goto(`${base}/o/member/${found.member}`); await p.locator('section[aria-label="Plan forms"]').waitFor(); console.log('case page loaded: true | holds card shown:', await p.locator('section[aria-label="Form holds"]').count()); }
console.log('errors:', [...new Set(errs)].slice(0, 5));
await Promise.race([b.close(), new Promise((r) => setTimeout(r, 3000))]); process.exit(0);
