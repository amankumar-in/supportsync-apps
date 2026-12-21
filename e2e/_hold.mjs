// A form hold end to end: the form says it is on hold and why, the case lists it, and a person clears it.
import { chromium } from 'playwright';
const base = 'http://localhost:5183'; const [rid, mid] = process.argv.slice(2);
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1440, height: 1000 } }); p.setDefaultTimeout(25000);
const errs = []; p.on('pageerror', (e) => errs.push(String(e))); p.on('response', (r) => { if (r.status() >= 400 && !/sign-in|session/.test(r.url())) errs.push(r.status() + ' ' + r.url().replace(/^https?:\/\/[^/]+/, '')); });
await p.goto(base + '/sign-in'); await p.getByLabel('Work email').fill(process.env.SEED_ADMIN_EMAIL); await p.getByLabel('Password').fill(process.env.SEED_ADMIN_PASSWORD);
await p.getByRole('button', { name: 'Sign in' }).click(); await p.waitForURL((u) => !u.pathname.startsWith('/sign-in'));
const formId = await p.evaluate(async (rid) => { const agency = localStorage.getItem('supportsync.agencyId'); const call = async (path, json) => { const r = await fetch(path, { credentials: 'include', method: 'POST', headers: { 'content-type': 'application/json', 'x-agency-id': agency }, body: JSON.stringify(json) }); return r.json(); }; const made = await call('/api/plan-forms', { formId: 'REF-ADULT', referralId: rid }); await call(`/api/plan-forms/${made.id}/finalize`, { statement: true }); return made.id ?? JSON.stringify(made); }, rid);
console.log('form:', String(formId).slice(0, 80));
await p.goto(`${base}/plan-forms/${formId}`); await p.getByText('This form is on hold').first().waitFor();
console.log('hold alert:', (await p.locator('.pf-alert', { hasText: 'This form is on hold' }).first().innerText()).replace(/\n+/g, ' ').slice(0, 300));
await p.screenshot({ path: 'shots/_hold_form.png' });
await p.goto(`${base}/o/member/${mid}`); const card = p.locator('section[aria-label="Form holds"]'); await card.waitFor(); await card.scrollIntoViewIfNeeded();
console.log('case card:', (await card.innerText()).replace(/\n+/g, ' | ').slice(0, 420));
await p.screenshot({ path: 'shots/_hold_case.png' });
console.log('errors (the refused finalize is expected):', [...new Set(errs)].slice(0, 5));
await Promise.race([b.close(), new Promise((r) => setTimeout(r, 3000))]); process.exit(0);
