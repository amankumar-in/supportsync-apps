// Member app walk-through with two people: staff invite a member and ask a question; the member sets up from the
// link on a phone, signs in, answers, writes a message, changes a contact choice and switches to Spanish.
import { chromium } from 'playwright';
const live = process.argv.includes('--live'); const base = live ? process.env.LIVE_WEB_URL : 'http://localhost:5183';
const memberPath = process.argv.slice(2).find((x) => x.startsWith('/')); const dob = process.argv.slice(2).find((x) => /^\d{4}-\d{2}-\d{2}$/.test(x));
const b = await chromium.launch();
const errs = [];
const watch = (p, who) => { p.on('pageerror', (e) => errs.push(who + ' ' + String(e))); p.on('response', (r) => { if (r.status() >= 400 && !/sign-in|session|portal\/me/.test(r.url())) errs.push(who + ' ' + r.status() + ' ' + r.url()); }); };
const step = async (name, fn) => { try { await fn(); console.log('ok  ', name); return true; } catch (e) { console.log('FAIL', name, '-', String(e.message).split('\n')[0].slice(0, 220)); return false; } };
const staff = await b.newPage({ viewport: { width: 1440, height: 900 } }); watch(staff, 'staff');
await staff.goto(base + '/sign-in'); await staff.getByLabel('Work email').fill(live ? process.env.LIVE_ADMIN_EMAIL : process.env.SEED_ADMIN_EMAIL); await staff.getByLabel('Password').fill(live ? process.env.LIVE_ADMIN_PASSWORD : process.env.SEED_ADMIN_PASSWORD);
await staff.getByRole('button', { name: 'Sign in' }).click(); await staff.waitForURL((u) => !u.pathname.startsWith('/sign-in'), { timeout: 20000 });
const email = `zz.portal.${Date.now()}@example.invalid`; const pass = 'zz-Fictional-Pass-' + Date.now();
let link = '';
await step('staff: open the Member app tab', async () => { await staff.goto(base + memberPath + '?group=record&tab=member-app'); await staff.getByText('The member’s account').waitFor({ timeout: 15000 }); await staff.screenshot({ path: 'shots/_portal_staff.png' }); });
await step('staff: invite by link', async () => {
  await staff.getByRole('button', { name: /Invite/ }).first().click(); const dlg = staff.getByRole('dialog'); await dlg.getByLabel('Email they will sign in with').fill(email); await staff.screenshot({ path: 'shots/_portal_invite.png' });
  await dlg.getByRole('button', { name: 'Make the invitation' }).click(); await staff.locator('.ps-link').waitFor({ timeout: 10000 }); link = (await staff.locator('.ps-link').innerText()).trim(); if (!/\/my\/start\//.test(link)) throw new Error('no link: ' + link); await staff.getByRole('dialog').waitFor({ state: 'hidden', timeout: 8000 }).catch(() => {});
});
await step('staff: ask the member a question', async () => {
  await staff.getByRole('button', { name: 'Ask the member something' }).click(); const dlg = staff.getByRole('dialog', { name: 'Ask the member something' }); await dlg.getByLabel('Title the member sees').fill('Best day for a visit'); await dlg.getByLabel('The question').fill('Which day next week works for a visit?');
  await dlg.getByRole('button', { name: 'Send to the member app' }).click(); await staff.getByText('Best day for a visit').first().waitFor({ timeout: 10000 });
});
const phone = await b.newContext({ viewport: { width: 390, height: 844 }, locale: 'en-US' }); const m = await phone.newPage(); watch(m, 'member');
await step('member: set up from the link', async () => {
  await m.goto(base + new URL(link).pathname); await m.getByText('Set up your account').first().waitFor({ timeout: 15000 }); await m.screenshot({ path: 'shots/_portal_start_m.png' });
  await m.getByLabel('Your date of birth').fill(dob); await m.getByLabel('Choose a password').fill(pass); await m.getByRole('checkbox').check(); await m.getByRole('button', { name: 'Set up my account' }).click(); await m.getByText('Your account is ready').waitFor({ timeout: 15000 });
});
await step('member: sign in and see the to-do', async () => {
  await m.getByRole('button', { name: 'Sign in' }).click(); await m.getByLabel('Email').fill(email); await m.getByLabel('Password').fill(pass); await m.getByRole('button', { name: 'Sign in' }).click();
  await m.getByText('Best day for a visit').waitFor({ timeout: 15000 }); await m.waitForTimeout(400); await m.screenshot({ path: 'shots/_portal_home_m.png', fullPage: true });
});
await step('member: answer it', async () => { await m.getByLabel('Your answer').fill('Tuesday morning.'); await m.getByRole('button', { name: 'Send my answer' }).click(); await m.getByText('You have nothing to do right now.').waitFor({ timeout: 10000 }); });
await step('member: write a message', async () => { await m.getByRole('link', { name: 'Messages' }).first().click(); await m.getByLabel('Write a message').fill('Fictional: can someone call me tomorrow?'); await m.getByRole('button', { name: 'Send' }).click(); await m.locator('.pt-bubble').first().waitFor({ timeout: 10000 }); await m.screenshot({ path: 'shots/_portal_messages_m.png' }); });
await step('member: each tab opens', async () => { for (const tab of ['Visits', 'Documents', 'Care plan']) { await m.getByRole('link', { name: tab }).first().click(); await m.locator('.pt-hello').getByText(tab).waitFor({ timeout: 10000 }); } });
await step('member: settings, a contact choice, then Spanish', async () => {
  await m.getByRole('link', { name: 'More' }).first().click(); await m.getByText('How we may contact you').waitFor({ timeout: 10000 }); await m.getByRole('switch', { name: 'Send text messages' }).click(); await m.getByText('Saved.').first().waitFor({ timeout: 8000 });
  await m.screenshot({ path: 'shots/_portal_settings_m.png', fullPage: true }); await m.getByRole('radio', { name: 'Español' }).check(); await m.getByText('Ajustes').first().waitFor({ timeout: 8000 }); await m.getByRole('link', { name: 'Inicio' }).first().click(); await m.getByText('Cosas por hacer').waitFor({ timeout: 8000 }); await m.screenshot({ path: 'shots/_portal_home_es_m.png' });
});
await step('staff: sees the answer and the message, and the preview', async () => {
  await staff.reload(); await staff.getByText(/answered.*Tuesday morning\./).first().waitFor({ timeout: 15000 }); await staff.getByText('1 not read').waitFor({ timeout: 8000 }); await staff.screenshot({ path: 'shots/_portal_staff_after.png', fullPage: true });
  await staff.getByRole('button', { name: 'See what the member sees' }).click(); await staff.getByRole('dialog').getByText('May open').waitFor({ timeout: 10000 }); await staff.screenshot({ path: 'shots/_portal_preview.png' }); await staff.keyboard.press('Escape');
  await staff.getByRole('button', { name: 'Open', exact: true }).first().click(); await staff.getByRole('dialog').getByText('Fictional: can someone call me tomorrow?').waitFor({ timeout: 10000 }); await staff.getByRole('dialog').getByLabel('Reply').fill('Fictional: yes, Casey will call in the morning.'); await staff.getByRole('dialog').getByRole('button', { name: 'Send' }).click(); await staff.getByRole('dialog').getByText('Casey will call in the morning').waitFor({ timeout: 10000 });
});
await step('member: leave quickly', async () => { await m.getByRole('button', { name: 'Salir rápido' }).click(); await m.waitForURL((u) => !u.href.startsWith(base), { timeout: 15000 }); });
console.log('errors:', [...new Set(errs)].slice(0, 8));
await b.close();
