// Read only, except for the claim rebuild at the top when --claim is given: does a person who accepted their
// invitation show up correctly everywhere staff appear? The person is found by the email in STAFF_EMAIL, which is
// compared here and never put in an address. Their password is not touched.
import { chromium } from 'playwright';
const live = process.argv.includes('--live');
const claimNumber = process.argv.find((a) => a.startsWith('--claim='))?.slice(8);
const base = live ? process.env.LIVE_WEB_URL : 'http://localhost:5183'; const apiBase = live ? process.env.LIVE_API_URL : '';
const dir = '/private/tmp/claude-501/s/963864299358/scratchpad/staff';
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1440, height: 950 } }); p.setDefaultTimeout(20000);
const pageErrors = []; p.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 200)));
await p.goto(`${base}/sign-in`);
await p.getByLabel('Work email').fill(live ? process.env.LIVE_ADMIN_EMAIL : process.env.SEED_ADMIN_EMAIL);
await p.getByLabel('Password').fill(live ? process.env.LIVE_ADMIN_PASSWORD : process.env.SEED_ADMIN_PASSWORD);
await p.getByRole('button', { name: 'Sign in' }).click(); await p.waitForURL((u) => !u.pathname.startsWith('/sign-in')); await p.waitForTimeout(1500);
const call = async (method, path, json) => p.evaluate(async ({ apiBase, method, path, json }) => {
  const a = localStorage.getItem('supportsync.agencyId');
  const r = await fetch(apiBase + path, { credentials: 'include', method, headers: { 'content-type': 'application/json', ...(a ? { 'x-agency-id': a } : {}) }, ...(json ? { body: JSON.stringify(json) } : {}) });
  return { status: r.status, body: await r.json().catch(() => null) };
}, { apiBase, method, path, json });
const line = (good, label, detail = '') => console.log(`${good ? 'ok  ' : 'FAIL'} ${label}${detail === '' ? '' : `: ${detail}`}`);

if (claimNumber) {
  const meta = (await call('GET', '/api/meta')).body; const myId = meta.user?.id ?? meta.me?.id;
  const me = (await call('GET', `/api/workforce/staff/${myId}`)).body.person;
  const npi = await call('PATCH', `/api/o/staff_profile/${me.profile_id}`, { npi: '1245319599' });
  line(npi.status === 200, 'my staff profile has its own test NPI', npi.status);
  const claim = (await call('POST', '/api/o/claim/query', { pageSize: 1, filters: [{ field: 'number', op: 'eq', value: claimNumber }] })).body.records[0];
  const charge = (await call('POST', '/api/o/service_line/query', { pageSize: 1, filters: [{ field: 'claim_id', op: 'eq', value: claim.id }] })).body.records[0];
  const removed = await call('POST', `/api/billing/claims/${claim.id}/remove-line`, { lineId: charge.id, reason: 'ZZTEST: rendering provider NPI corrected' });
  line(removed.status < 300, `take ${charge.number} off ${claimNumber}`, `${removed.status} ${removed.status < 300 ? '' : JSON.stringify(removed.body).slice(0, 200)}`);
  await call('POST', `/api/billing/charges/${charge.id}/recheck`, {});
  const fresh = (await call('GET', `/api/o/service_line/${charge.id}`)).body;
  line(fresh.rendering_npi === '1245319599', 'the charge picked up the corrected NPI', fresh.rendering_npi);
  await call('POST', '/api/billing/claims/build', { lineIds: [charge.id] });
  const again = (await call('GET', `/api/o/service_line/${charge.id}`)).body;
  const scrub = await call('POST', `/api/billing/claims/${again.claim_id}/scrub`, {});
  line(scrub.body?.result?.passed === true, 'the rebuilt claim passes scrub', JSON.stringify(scrub.body?.result?.errors ?? scrub.body).slice(0, 200));
  const text = String((await call('GET', `/api/billing/claims/${again.claim_id}/837`)).body?.text ?? '');
  line(/NM1\*82\*1\*[^~]*\*XX\*1245319599/.test(text), 'the file names the rendering provider with their own NPI');
}

const email = String(process.env.STAFF_EMAIL ?? '').toLowerCase();
if (email) {
  const dirPeople = (await call('GET', '/api/workforce/directory')).body.people;
  const person = dirPeople.find((x) => x.email?.toLowerCase() === email);
  line(Boolean(person), 'in the staff directory');
  if (person) {
    console.log('     ', JSON.stringify({ role: person.role_name, account: person.account_status, status: person.status, profile: Boolean(person.profile_id), title: person.job_title, supervisor: person.supervisor_name, team: person.team_name, caseload: person.caseload, capacity: person.caseload_capacity, signedIn: Boolean(person.last_sign_in) }));
    const open = (await call('POST', '/api/o/episode/query', { pageSize: 1, filters: [{ field: 'stage', op: 'in', value: ['referral', 'outreach', 'enrolled'] }] })).body.records[0];
    const list = (await call('GET', `/api/workforce/assignable?programId=${open.program_id}`)).body.people;
    const slot = list.find((x) => x.user_id === person.user_id);
    line(Boolean(slot) === ['care_manager', 'clinician', 'trainee', 'supervisor'].includes(person.role_key), 'case assignment list matches their role', slot ? JSON.stringify({ caseload: slot.caseload, capacity: slot.capacity, blocked: slot.blocked, position: list.indexOf(slot) + 1, of: list.length }) : 'not listed');
    const users = (await call('GET', '/api/setup/users')).body; const rows = users.users ?? users;
    const row = rows.find((x) => x.user_id === person.user_id);
    console.log('      Admin > Users:', JSON.stringify({ role: row?.role_name, status: row?.status }));
    const roles = (await call('GET', '/api/setup/roles')).body; const role = (roles.roles ?? roles).find((r) => r.key === person.role_key);
    const has = (x) => role.permissions.includes(x);
    const expected = { yes: ['member.view', 'note.create', 'notes.sign', 'task.create', 'calendar_event.create', 'supervision_hours.create', 'time_off_request.create', 'staff_credential.create'], no: ['setup.users', 'setup.roles', 'billing.submit', 'credentialing.manage', 'workforce.manage', 'claim.create'] };
    if (person.role_key === 'care_manager') { line(expected.yes.every(has), 'role allows a care manager’s work', expected.yes.filter((x) => !has(x)).join(', ') || 'all present'); line(!expected.no.some(has), 'role keeps out of administration and billing', expected.no.filter(has).join(', ') || 'none present'); }
    console.log('      record access:', role.record_access);
    const pending = (await call('GET', '/api/setup/invitations')).body; const invites = Array.isArray(pending) ? pending : pending?.invitations ?? [];
    line(!invites.some((i) => i.email?.toLowerCase() === email && !i.accepted_at && i.status !== 'accepted'), 'no open invitation is left for them');
    const calendars = (await call('GET', '/api/calendar/calendars')); const cals = calendars.body?.calendars ?? calendars.body ?? [];
    line(Array.isArray(cals) && cals.some((c) => c.owner_user_id === person.user_id || c.user_id === person.user_id || c.staff_id === person.user_id || c.name === person.name), 'has a calendar', `${calendars.status}, ${Array.isArray(cals) ? cals.length : 0} calendars`);
    await p.goto(`${base}/workforce/staff/${person.user_id}`); await p.waitForTimeout(3500); await p.screenshot({ path: `${dir}/new-person.png` });
    await p.goto(`${base}/calendar`); await p.waitForTimeout(3500); const picker = p.getByRole('combobox', { name: 'Add staff calendar' }); await picker.click(); await picker.fill(person.name.split(' ')[0]); await p.waitForTimeout(2000);
    const option = p.locator('.ant-select-dropdown:visible .ant-select-item-option', { hasText: person.name }).first();
    line((await option.count()) > 0, 'can be found from Calendar > Add staff calendar');
    if (await option.count()) { await option.click(); await p.waitForTimeout(2500); }
    line((await p.locator('.ant-checkbox-wrapper, label, li').filter({ hasText: person.name }).count()) > 0, 'their calendar shows in the calendar list');
    await p.screenshot({ path: `${dir}/new-person-calendar.png` });
  }
}
console.log('page errors:', pageErrors.length ? pageErrors : 'none');
await b.close();
