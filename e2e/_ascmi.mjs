// The state's consent form: start it from a case, add the blank when the publisher will not serve it, mark answers.
import { chromium } from 'playwright';
const live = process.argv.includes('--live'); const base = live ? process.env.LIVE_WEB_URL : 'http://localhost:5183';
const blank = '/Users/amankumar/Dev/supportsync/research/SupportSync_State_Core/sources/';
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
const errs = []; p.on('pageerror', (e) => errs.push(String(e))); p.on('response', (r) => { if (r.status() >= 400 && !/sign-in|session/.test(r.url())) errs.push(r.status() + ' ' + r.url().replace(/^https?:\/\/[^/]+/, '')); });
const step = async (name, fn) => { try { await fn(); console.log('ok  ', name); } catch (e) { console.log('FAIL', name, '-', String(e.message).split('\n')[0].slice(0, 220)); await p.screenshot({ path: 'shots/_ascmi_fail.png' }); } };
await p.goto(base + '/sign-in'); await p.getByLabel('Work email').fill(live ? process.env.LIVE_ADMIN_EMAIL : process.env.SEED_ADMIN_EMAIL); await p.getByLabel('Password').fill(live ? process.env.LIVE_ADMIN_PASSWORD : process.env.SEED_ADMIN_PASSWORD);
await p.getByRole('button', { name: 'Sign in' }).click(); await p.waitForURL((u) => !u.pathname.startsWith('/sign-in'), { timeout: 20000 });
const target = process.argv.slice(2).find((x) => x.startsWith('/'));
await step('open the consent forms for the case', async () => { await p.goto(base + target); await p.locator('section[aria-label="Plan forms"]').getByText('California DHCS').first().waitFor({ timeout: 20000 }); await p.screenshot({ path: 'shots/_ascmi_card.png' }); });
for (const [label, file] of [['Non-AB 133', 'SC17_ASCMI-Form-Non-AB-133-English.pdf'], ['ASCMI): AB 133', 'SC16_ASCMI-Form-AB-133-English.pdf']]) {
  await step('start ' + label + ' (adding the blank if asked)', async () => {
    await p.goto(base + target); const row = p.locator('section[aria-label="Plan forms"] li', { hasText: label }).first(); await row.waitFor({ timeout: 20000 });
    const btn = row.getByRole('button', { name: /^(Start|Open)$/ }); if (!(await btn.isEnabled())) { console.log('    not offered:', (await row.innerText()).replace(/\n+/g, ' | ').slice(0, 200)); return; }
    await btn.click();
    const asked = await Promise.race([p.waitForURL(/plan-forms\/[0-9a-f-]{36}/, { timeout: 30000 }).then(() => false), p.getByRole('dialog', { name: 'Add the blank form' }).waitFor({ timeout: 30000 }).then(() => true)]);
    if (asked) { await p.screenshot({ path: 'shots/_ascmi_blank.png' }); await p.getByRole('dialog').locator('input[type=file]').setInputFiles(blank + file); await p.waitForURL(/plan-forms\/[0-9a-f-]{36}/, { timeout: 30000 }); console.log('    blank added by hand'); }
    await p.waitForSelector('.ss-pdf-canvas', { timeout: 60000 }); await p.waitForTimeout(1500);
    console.log('    controls:', await p.locator('[data-control]').count(), 'tick boxes:', await p.locator('button.pf-check').count(), 'left for a pen:', await p.locator('.pf-never').count());
    await p.screenshot({ path: `shots/_ascmi_${label.includes('Non') ? 'non' : 'ab'}.png` });
  });
}
console.log('errors:', [...new Set(errs)].filter((e) => !/deprecated|element.ref|Failed to load resource/.test(e)).slice(0, 6));
await b.close();
