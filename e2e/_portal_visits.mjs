// The member app's Visits page: "I'm here", "Ask for an appointment", and joining a video visit without a second
// sign-in. A fictional member is created, invited and set up for this run.
import { chromium } from 'playwright';
const live = process.argv.includes('--live'); const base = live ? process.env.LIVE_WEB_URL : 'http://localhost:5183'; const apiBase = live ? process.env.LIVE_API_URL : '';
const b = await chromium.launch({ args: ['--disable-features=WebRtcHideLocalIpsWithMdns', '--allow-loopback-in-peer-connection'] });
const errs = []; const watch = (p, who) => { p.on('pageerror', (e) => errs.push(who + ' ' + String(e))); p.on('response', (r) => { if (r.status() >= 400 && !/sign-in|session|portal\/me/.test(r.url())) errs.push(who + ' ' + r.status() + ' ' + r.url().replace(/^https?:\/\/[^/]+/, '')); }); };
const staff = await b.newPage({ viewport: { width: 1440, height: 900 } }); staff.setDefaultTimeout(20000); watch(staff, 'staff');
await staff.goto(base + '/sign-in'); await staff.getByLabel('Work email').fill(live ? process.env.LIVE_ADMIN_EMAIL : process.env.SEED_ADMIN_EMAIL); await staff.getByLabel('Password').fill(live ? process.env.LIVE_ADMIN_PASSWORD : process.env.SEED_ADMIN_PASSWORD);
await staff.getByRole('button', { name: 'Sign in' }).click(); await staff.waitForURL((u) => !u.pathname.startsWith('/sign-in'));
const stamp = Date.now(); const email = `zz.visits.${stamp}@example.invalid`; const pass = 'zz-Fictional-Pass-' + stamp; const dob = '1984-04-04';
const made = await staff.evaluate(async ({ apiBase, email, dob, stamp }) => {
  const agency = localStorage.getItem('supportsync.agencyId');
  const call = async (path, json) => { const r = await fetch(apiBase + path, { credentials: 'include', method: json ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...(agency ? { 'x-agency-id': agency } : {}) }, ...(json ? { body: JSON.stringify(json) } : {}) }); return { status: r.status, body: await r.json().catch(() => null) }; };
  const m = await call('/api/o/member', { first_name: 'ZZTEST Vera', last_name: `Visits${String(stamp).slice(-5)}`, date_of_birth: dob, email, status: 'active' });
  const id = m.body?.id ?? m.body?.record?.id; if (!id) return { error: m };
  const at = (min) => new Date(Date.now() + min * 60000).toISOString();
  const ev = async (e) => (await call('/api/calendar/events', { event: { kind: 'appointment', title: 'ZZTEST visit', member_id: id, ...e }, override_reason: 'Fictional walk-through' })).body?.event?.id;
  const inPerson = await ev({ start_at: at(20), end_at: at(50), location_type: 'site' });
  const video = await ev({ start_at: at(4), end_at: at(34), location_type: 'telehealth' });
  const invite = await call(`/api/members/${id}/portal/invites`, { kind: 'link', email });
  return { id, inPerson, video, link: invite.body?.url, inviteStatus: invite.status };
}, { apiBase, email, dob, stamp });
console.log('made:', JSON.stringify({ ...made, link: made.link ? 'yes' : 'no' }).slice(0, 240));
const phone = await b.newContext({ viewport: { width: 390, height: 844 }, locale: 'en-US' }); const m = await phone.newPage(); m.setDefaultTimeout(20000); watch(m, 'member');
await m.goto(base + new URL(made.link).pathname); await m.getByText('Set up your account').first().waitFor();
await m.getByLabel('Your date of birth').fill(dob); await m.getByLabel('Choose a password').fill(pass); await m.getByRole('checkbox').check(); await m.getByRole('button', { name: 'Set up my account' }).click(); await m.getByText('Your account is ready').waitFor();
await m.getByRole('button', { name: 'Sign in' }).click(); await m.getByLabel('Email').fill(email); await m.getByLabel('Password').fill(pass); await m.getByRole('button', { name: 'Sign in' }).click();
await m.getByRole('link', { name: 'Visits' }).first().click(); await m.getByRole('button', { name: 'I’m here' }).waitFor();
await m.screenshot({ path: 'shots/_portal_visits.png', fullPage: true });
await m.getByRole('button', { name: 'I’m here' }).click(); await m.getByText('We know you are here.').first().waitFor(); console.log('said I\'m here: true');
await m.getByRole('button', { name: 'Ask for an appointment' }).click(); await m.getByLabel('What is it for?').fill('Fictional: help with a housing form'); await m.getByLabel('Good days or times').fill('Mornings');
await m.getByRole('button', { name: 'Send my request' }).click(); await m.getByText('Your care team will contact you to set a time.').first().waitFor(); console.log('asked for an appointment: true');
await m.getByRole('button', { name: /video/i }).first().click(); await m.waitForURL(/\/visit\//); await m.getByText('Check your camera and sound').waitFor();
console.log('joined from the app without typing a name: true | asked for a name:', await m.getByLabel('Your name').count());
await m.screenshot({ path: 'shots/_portal_visit_join.png' });
console.log('errors:', [...new Set(errs)].slice(0, 6));
await Promise.race([b.close(), new Promise((r) => setTimeout(r, 3000))]); process.exit(0);
