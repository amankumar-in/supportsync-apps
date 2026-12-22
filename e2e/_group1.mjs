// Group 1 of the 22 December review: due dates, assessment progress, and report drafts that follow the records.
import { chromium } from 'playwright';
const live = process.argv.includes('--live'); const base = live ? process.env.LIVE_WEB_URL : 'http://localhost:5183';
const out = '/private/tmp/claude-501/s/963864299358/scratchpad/g1/';
const b = await chromium.launch(); const c = await b.newContext({ viewport: { width: 1440, height: 1000 } }); const p = await c.newPage(); p.setDefaultTimeout(20000);
const errors = []; p.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));
await p.goto(`${base}/sign-in`); await p.getByLabel('Work email').fill(live ? process.env.LIVE_ADMIN_EMAIL : process.env.SEED_ADMIN_EMAIL); await p.getByLabel('Password').fill(live ? process.env.LIVE_ADMIN_PASSWORD : process.env.SEED_ADMIN_PASSWORD);
await p.getByRole('button', { name: 'Sign in' }).click(); await p.waitForURL((u) => !u.pathname.startsWith('/sign-in'));
const flat = (s) => s.split('\n').map((l) => l.trim()).filter(Boolean).join(' | ');
const api = (path) => p.evaluate(async (x) => (await fetch(x)).json(), path);
const card = async (title) => { const k = p.locator('.ant-card').filter({ hasText: title }).last(); await k.scrollIntoViewIfNeeded(); return flat(await k.innerText()).slice(0, 700); };
await p.goto(`${base}/supervision?tab=documentation`); await p.waitForTimeout(4000);
if (!(await p.getByText('Assessments due (30 days)').count())) { await p.getByRole('tab', { name: 'Documentation' }).click(); await p.waitForTimeout(3000); }
console.log('ASSESSMENTS', await card('Assessments due (30 days)')); console.log('PLANS', await card('Care plans due (30 days)')); await p.screenshot({ path: `${out}documentation.png`, fullPage: true });
await p.goto(`${base}/forms`); await p.waitForTimeout(3000); await p.getByText('All', { exact: true }).first().click(); await p.waitForTimeout(2000); console.log('FORMS', flat(await p.locator('.ss-page').innerText()).slice(0, 600)); await p.screenshot({ path: `${out}forms.png` });
await p.goto(`${base}/supervision?tab=caseload`); await p.waitForTimeout(3500); await p.screenshot({ path: `${out}caseload.png` });
const forms = await api('/api/records/plan_form?pageSize=50'); const list = forms.rows ?? forms.records ?? []; const id = process.env.PF ?? list.find((f) => f.form_kind === 'assessment' && f.status === 'draft')?.id;
if (id) { await p.goto(`${base}/plan-forms/${id}`); await p.waitForTimeout(6000); console.log('FORM', flat(await p.locator('.pf-side').innerText()).slice(0, 700), '| buttons:', (await p.locator('.ss-page-head button').allInnerTexts()).join(' / ')); await p.screenshot({ path: `${out}form.png` });
  const s = p.getByRole('button', { name: /ubmit for review/ }); if (await s.count() && await s.isEnabled()) { await s.click(); await p.waitForTimeout(1200); await p.screenshot({ path: `${out}form-review.png` }); console.log('DIALOG', flat(await p.getByRole('dialog').innerText())); await p.keyboard.press('Escape'); } }
const files = await api('/api/exchange/files?direction=outbound'); console.log('FILES', (files.files ?? []).map((f) => `${f.number} ${f.kind} ${f.status}`).join(', '));
for (const f of (files.files ?? []).filter((x) => ['draft', 'awaiting_approval'].includes(x.status)).slice(0, 3)) { await p.goto(`${base}/exchange?tab=send&file=${f.id}`); await p.waitForTimeout(4000); console.log(f.number, flat(await p.locator('.ant-alert').allInnerTexts().then((x) => x.join(' / ')))); await p.screenshot({ path: `${out}file-${f.number}.png` }); }
console.log('page errors', errors); await b.close();
