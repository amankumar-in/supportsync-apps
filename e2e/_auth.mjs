// Authorization on the member's case: the checklist, recording the request, the plan asking for more, and the decision.
import { chromium } from 'playwright';
const live = process.argv.includes('--live'); const base = live ? process.env.LIVE_WEB_URL : 'http://localhost:5183';
const width = Number(process.env.WIDTH ?? 1440); const sfx = width < 600 ? '_m' : '';
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width, height: width < 600 ? 844 : 1000 } });
const errs = []; p.on('pageerror', (e) => errs.push(String(e))); p.on('response', (r) => { if (r.status() >= 400 && !/sign-in|session/.test(r.url())) errs.push(r.status() + ' ' + r.url().replace(/^https?:\/\/[^/]+/, '')); });
const step = async (name, fn) => { try { await fn(); console.log('ok  ', name); } catch (e) { console.log('FAIL', name, '-', String(e.message).split('\n')[0].slice(0, 220)); await p.screenshot({ path: 'shots/_auth_fail.png' }); } };
await p.goto(base + '/sign-in'); await p.getByLabel('Work email').fill(live ? process.env.LIVE_ADMIN_EMAIL : process.env.SEED_ADMIN_EMAIL); await p.getByLabel('Password').fill(live ? process.env.LIVE_ADMIN_PASSWORD : process.env.SEED_ADMIN_PASSWORD);
await p.getByRole('button', { name: 'Sign in' }).click(); await p.waitForURL((u) => !u.pathname.startsWith('/sign-in'), { timeout: 20000 });
const card = p.locator('section[aria-label="Authorization for ECM services"]');
await step('the card shows on the case', async () => { await p.goto(base + process.argv.slice(2).find((x) => x.startsWith('/'))); await card.waitFor({ timeout: 20000 }); await card.scrollIntoViewIfNeeded(); await p.waitForTimeout(400); await p.screenshot({ path: `shots/_auth_card${sfx}.png` }); console.log('    ', (await card.innerText()).replace(/\n+/g, ' | ').slice(0, 600)); });
if (!process.argv.includes('--look')) {
  await step('record that the request was sent', async () => {
    await card.getByRole('button', { name: 'Record that the request was sent' }).click(); const dlg = p.getByRole('dialog'); await dlg.getByLabel('Confirmation shown when sending (optional)').fill('Fictional portal 7781');
    const why = dlg.getByLabel(/Why it is going without/); if (await why.count()) await why.fill('Fictional: walk-through of the screens.');
    await p.screenshot({ path: `shots/_auth_send${sfx}.png` }); await dlg.getByRole('button', { name: 'Record it' }).click(); await card.getByText('Decision due').waitFor({ timeout: 10000 });
  });
  await step('the plan asked for more, then the reply', async () => {
    await card.getByRole('button', { name: 'The plan asked for more' }).click(); let dlg = p.getByRole('dialog'); await dlg.getByLabel('What the plan asked for').fill('Fictional: hospital discharge summary'); await dlg.getByLabel('Reply due, as the plan stated').click(); await p.keyboard.type(new Date(Date.now() + 5 * 86400000).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })); await p.keyboard.press('Enter');
    await dlg.getByRole('button', { name: 'Record it' }).click(); await card.getByText('The plan asked for').waitFor({ timeout: 10000 }); await p.screenshot({ path: `shots/_auth_pended${sfx}.png` });
    await card.getByRole('button', { name: 'Record the reply' }).click(); dlg = p.getByRole('dialog'); await dlg.getByRole('button', { name: 'Record it' }).click(); await card.getByText('Decision due').waitFor({ timeout: 10000 });
  });
  await step('record the approval', async () => {
    await card.getByRole('button', { name: 'Record the plan’s decision' }).click(); const dlg = p.getByRole('dialog'); await dlg.getByLabel('The plan’s authorization number').fill('W7654321');
    await dlg.getByLabel('Approved from and until').click(); const d = (n) => new Date(Date.now() + n * 86400000).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }); await p.keyboard.type(d(0)); await p.keyboard.press('Tab'); await p.keyboard.type(d(365)); await p.keyboard.press('Enter');
    await p.screenshot({ path: `shots/_auth_decision${sfx}.png` }); await dlg.getByRole('button', { name: 'Record the decision' }).click(); await card.getByText('W7654321').waitFor({ timeout: 10000 }); await card.scrollIntoViewIfNeeded(); await p.screenshot({ path: `shots/_auth_approved${sfx}.png` });
    console.log('    ', (await card.innerText()).replace(/\n+/g, ' | ').slice(0, 500));
  });
}
console.log('errors:', [...new Set(errs)].slice(0, 6));
await b.close();
