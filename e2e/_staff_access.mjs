// Staff as the one place for people, on the screens: add a person, copy the invitation link, change their role and
// team, deactivate them, and find the old Users and teams address. Fictional person; no account password is set.
//   node --env-file=.env e2e/_staff_access.mjs --live     node --env-file=api/.env e2e/_staff_access.mjs
import { chromium } from 'playwright';
const live = process.argv.includes('--live');
const base = live ? process.env.LIVE_WEB_URL : 'http://localhost:5183';
const dir = '/private/tmp/claude-501/s/963864299358/scratchpad/staff';
const b = await chromium.launch();
const c = await b.newContext({ viewport: { width: 1440, height: 1000 }, permissions: ['clipboard-read', 'clipboard-write'] });
const p = await c.newPage(); p.setDefaultTimeout(15000);
const errs = []; p.on('pageerror', (e) => errs.push(String(e).slice(0, 200)));
p.on('response', (r) => { if (r.status() >= 400 && !/sign-in|session/.test(r.url())) errs.push(`${r.status()} ${new URL(r.url()).pathname.slice(0, 90)}`); });
const flat = (s, n) => String(s).split('\n').map((l) => l.trim()).filter(Boolean).join(' | ').slice(0, n);
const line = (good, label, detail = '') => console.log(`${good ? 'ok  ' : 'FAIL'} ${label}${detail ? `: ${detail}` : ''}`);
const said = async () => flat(await p.locator('.ant-message').innerText().catch(() => ''), 120);
const pick = async (label, option) => { await p.getByRole('combobox', { name: label }).last().click(); await p.locator('.ant-select-dropdown:visible .ant-select-item-option', { hasText: option }).first().click(); };
const confirm = async (name) => { await p.locator('.ant-modal-confirm').getByRole('button', { name, exact: true }).click(); await p.waitForTimeout(2200); };
await p.goto(`${base}/sign-in`);
await p.getByLabel('Work email').fill(live ? process.env.LIVE_ADMIN_EMAIL : process.env.SEED_ADMIN_EMAIL);
await p.getByLabel('Password').fill(live ? process.env.LIVE_ADMIN_PASSWORD : process.env.SEED_ADMIN_PASSWORD);
await p.getByRole('button', { name: 'Sign in' }).click(); await p.waitForURL((u) => !u.pathname.startsWith('/sign-in')); await p.waitForTimeout(2000);
const stamp = Date.now().toString().slice(-6); const name = `ZZTEST Access ${stamp}`;

await p.goto(`${base}/setup/users`); await p.waitForTimeout(3000);
line(new URL(p.url()).pathname === '/workforce/staff', 'the old Users and teams address opens the staff directory', new URL(p.url()).pathname);
await p.getByRole('button', { name: 'Add staff member' }).click(); await p.waitForTimeout(800);
await p.getByRole('button', { name: 'Add and create invitation' }).click(); await p.waitForTimeout(600);
line(await p.getByText('Full name is required.').count() === 1 && await p.getByText('Role is required.').count() === 1, 'required fields are named');
await p.getByLabel('Full name').fill(name); await p.getByLabel('Sign-in email').fill(`zztest.access.${stamp}@example.test`);
await p.getByRole('switch', { name: 'External' }).click(); await p.getByLabel('Organization').fill('ZZTEST Billing Partners');
await pick('Role', 'Billing Specialist'); await p.getByLabel('Job title').fill('Contract biller');
await p.screenshot({ path: `${dir}/add-staff.png` });
await p.getByRole('button', { name: 'Add and create invitation' }).click(); await p.getByText(`${name} added`).waitFor();
await p.getByRole('button', { name: 'Copy link' }).click(); await p.waitForTimeout(500);
const link = await p.evaluate(() => navigator.clipboard.readText());
line(/\/invite\/[\w-]{30,}$/.test(link), 'the invitation link was copied');
await p.screenshot({ path: `${dir}/add-staff-done.png` });
const visitor = await (await b.newContext()).newPage(); await visitor.goto(link); await visitor.waitForTimeout(2500);
const invited = flat(await visitor.locator('body').innerText(), 260);
line(/Billing Specialist/.test(invited) && /Create account/.test(invited), 'the link opens the join page with the role', invited);

await p.getByRole('button', { name: 'Open staff record' }).click(); await p.waitForTimeout(3000);
line(/Invited/.test(await p.locator('.ss-page-head').innerText()) && /External/.test(await p.locator('.ss-page-head').innerText()), 'the staff record exists and shows Invited and External');
await p.getByRole('tab', { name: 'Access' }).click(); await p.waitForTimeout(2000);
const panel = p.getByRole('tabpanel', { name: 'Access' });
console.log('      Access tab:', flat(await panel.innerText(), 420)); await p.screenshot({ path: `${dir}/access.png` });
await pick('Role', 'Care Manager'); await confirm('Change role'); line(/Role changed/.test(await said()), 'role changed', await said());
await visitor.reload(); await visitor.waitForTimeout(2000);
line(/Care Manager/.test(await visitor.locator('body').innerText()), 'the same link now shows the new role');
await panel.getByRole('button', { name: 'Create new link' }).click(); await p.waitForTimeout(2200);
await visitor.reload(); await visitor.waitForTimeout(2000);
line(/expired or invalid/.test(await visitor.locator('body').innerText()), 'a new link replaces the old one');
await panel.getByRole('button', { name: 'Cancel invitation' }).click(); await confirm('Cancel invitation');
line(/Inactive/.test(await panel.innerText()) && /No open invitation/.test(await panel.innerText()), 'cancelling the invitation leaves the record with no access');

// Deactivate and activate: a person who has joined. Locally only, one made by an earlier walk; on live see --person.
const who = process.argv.find((a) => a.startsWith('--person='))?.slice(9);
if (who) {
  await p.goto(`${base}/workforce/staff`); await p.waitForTimeout(2500); await p.getByPlaceholder('Search staff').fill(who); await p.waitForTimeout(700);
  await p.locator('.ant-table-tbody a', { hasText: who }).first().click(); await p.waitForTimeout(2500); await p.getByRole('tab', { name: 'Access' }).click(); await p.waitForTimeout(1500);
  await panel.getByRole('button', { name: 'Deactivate' }).click(); await confirm('Deactivate');
  line(/Inactive/.test(await panel.innerText()), `${who}: deactivated`, await said());
  await panel.getByRole('button', { name: 'Activate' }).click(); await confirm('Activate');
  line(/Active/.test(await panel.innerText()), `${who}: activated again`, await said());
}
await p.goto(`${base}/workforce/staff`); await p.waitForTimeout(2500); await pick('Status', 'External').catch(() => null); await p.waitForTimeout(800);
await p.screenshot({ path: `${dir}/directory-new.png` });
await p.goto(`${base}/admin`); await p.waitForTimeout(2500); const admin = await p.locator('body').innerText();
line(!/Users and teams/.test(admin) && /Teams/.test(admin) && /Roles and permissions/.test(admin), 'Admin lists Teams and Roles and permissions, and no Users and teams');
await p.goto(`${base}/setup/teams`); await p.waitForTimeout(2000); await p.getByRole('button', { name: 'Add team' }).click(); await p.getByLabel('Team name').fill(`ZZTEST Team ${stamp}`); await p.getByRole('button', { name: 'Save' }).click(); await p.waitForTimeout(1800);
line(await p.getByText(`ZZTEST Team ${stamp}`).count() > 0, 'a team can be added', await said());
await p.getByRole('button', { name: `Delete team ZZTEST Team ${stamp}` }).click(); await confirm('Delete'); line(await p.locator('td', { hasText: `ZZTEST Team ${stamp}` }).count() === 0, 'and deleted');
await p.setViewportSize({ width: 390, height: 850 }); await p.goto(`${base}/workforce/staff`); await p.waitForTimeout(2000); await p.getByRole('button', { name: 'Add staff member' }).click(); await p.waitForTimeout(900); await p.screenshot({ path: `${dir}/add-staff-phone.png` });
line(!(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth + 2)), 'the form fits a phone');
console.log('unexpected errors:', errs.filter((e) => !/404 \/api\/invitations/.test(e)).join(' ; ') || 'none');
await b.close();
