// Workforce end to end, as a signed-in person: add a staff member, credential the provider, and watch the credential
// reach assignment, scheduling, signing and billing. Everything is fictional and marked ZZTEST.
//   local:  node --env-file=api/.env e2e/_workforce_flow.mjs          (also accepts the invitation, so the new person exists)
//   live:   node --env-file=.env e2e/_workforce_flow.mjs --live       (the invitation is sent; no account is created)
// The provider in the flow is the signed-in person, because only they can sign their own note.
import { chromium } from 'playwright';
import { randomBytes } from 'node:crypto';
const live = process.argv.includes('--live');
const base = live ? process.env.LIVE_WEB_URL : 'http://localhost:5183';
const apiBase = live ? process.env.LIVE_API_URL : '';
const dir = '/private/tmp/claude-501/s/963864299358/scratchpad/staff';
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1440, height: 950 } });
p.setDefaultTimeout(20000);
const pageErrors = [];
p.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 200)));
const flat = (s, max) => String(s ?? '').split('\n').map((l) => l.trim()).filter(Boolean).join(' | ').slice(0, max);
await p.goto(`${base}/sign-in`);
await p.getByLabel('Work email').fill(live ? process.env.LIVE_ADMIN_EMAIL : process.env.SEED_ADMIN_EMAIL);
await p.getByLabel('Password').fill(live ? process.env.LIVE_ADMIN_PASSWORD : process.env.SEED_ADMIN_PASSWORD);
await p.getByRole('button', { name: 'Sign in' }).click();
await p.waitForURL((u) => !u.pathname.startsWith('/sign-in'));
await p.waitForTimeout(2000);
const call = (method, path, json) => p.evaluate(async ({ apiBase, method, path, json }) => {
  const agency = localStorage.getItem('supportsync.agencyId');
  const r = await fetch(apiBase + path, { credentials: 'include', method, headers: { 'content-type': 'application/json', ...(agency ? { 'x-agency-id': agency } : {}) }, ...(json ? { body: JSON.stringify(json) } : {}) });
  return { status: r.status, body: await r.json().catch(() => null) };
}, { apiBase, method, path, json });
const ok = (label, r) => { console.log(`${r.status < 300 ? 'ok  ' : 'FAIL'} ${label}: ${r.status}${r.status >= 300 ? ` ${flat(JSON.stringify(r.body), 220)}` : ''}`); return r.body; };
const refused = (label, r, pattern) => console.log(`${r.status >= 400 && pattern.test(JSON.stringify(r.body)) ? 'ok  ' : 'FAIL'} ${label}: ${r.status} ${flat(r.body?.message ?? JSON.stringify(r.body), 240)}`);
const stamp = Date.now().toString().slice(-6);
const day = (offset) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

// 1. Add a staff member.
const me = (await call('GET', '/api/meta')).body;
const myId = me.user?.id ?? me.me?.id;
const roles = (await call('GET', '/api/setup/roles')).body;
const roleList = roles.roles ?? roles;
const invite = await call('POST', '/api/setup/invitations', { email: `zztest.staff.${stamp}@example.test`, name: `ZZTEST Staff ${stamp}`, roleId: roleList.find((r) => r.key === 'care_manager').id });
ok('1 invite a staff member (care manager)', invite);
if (!live && invite.body?.token) {
  const fresh = await b.newPage();
  const accepted = await fresh.request.post(`${base}/api/invitations/${invite.body.token}/accept`, { data: { name: `ZZTEST Staff ${stamp}`, password: `Zz-${randomBytes(12).toString('hex')}` } });
  console.log(`${accepted.status() < 300 ? 'ok  ' : 'FAIL'} 1 the invited person sets up their account: ${accepted.status()}`);
  await fresh.close();
  const dir1 = (await call('GET', '/api/workforce/directory')).body;
  console.log('ok   1 the new person is in the directory with a staff profile:', dir1.people.some((x) => x.name === `ZZTEST Staff ${stamp}` && x.profile_id));
} else console.log('     1 live: the invitation is sent; no account is created by this script');

// 2. Credential the provider: an essential license, expired, under a rule that blocks.
const cred = ok('2 add an essential license that expired 10 days ago', await call('POST', '/api/o/staff_credential', { subject: 'staff', user_id: myId, type: 'professional_license', name: `ZZTEST license ${stamp}`, identifier: `ZZ-${stamp}`, expiry_date: day(-10), essential: true }));
const before = (await call('GET', '/api/workforce/settings')).body.settings.credentialRules;
ok('2 set the rule for professional licenses to Block both', await call('PATCH', '/api/workforce/settings', { credentialRules: { ...before, professional_license: 'block_both' } }));
refused('2 the provider cannot verify their own license', await call('POST', `/api/workforce/credentials/${cred.id}/verify`, { verified: true, source: 'ZZTEST board lookup' }), /Another staff member/);
await p.goto(`${base}/workforce/staff/${myId}`); await p.waitForTimeout(3500);
console.log('     2 staff profile shows:', flat(await p.locator('.wf-alerts').innerText().catch(() => '(no alert)'), 260));
await p.screenshot({ path: `${dir}/flow-profile-blocked.png` });

// 3. Assign a case: refused while the license is expired.
const cases = (await call('POST', '/api/o/episode/query', { pageSize: 50, filters: [{ field: 'stage', op: 'in', value: ['referral', 'outreach', 'enrolled'] }] })).body.records;
const target = cases.find((c) => c.care_manager_id && c.care_manager_id !== myId) ?? cases[0];
const original = target.care_manager_id ?? null;
console.log(`     3 case ${target.number}, stage ${target.stage}`);
refused('3 assigning the case to the provider is refused', await call('PATCH', `/api/o/episode/${target.id}`, { care_manager_id: myId }), /cannot be assigned the case/);
const list = (await call('GET', `/api/workforce/assignable${target.program_id ? `?programId=${target.program_id}` : ''}`)).body.people;
const mine = list.find((x) => x.user_id === myId);
console.log('     3 assignment list:', mine ? `blocked = ${Boolean(mine.blocked)} (${flat(mine.blocked, 120)})` : 'the provider is not a care role, so they are not in the list');

// 4. Schedule a visit: refused while the license is expired.
const start = new Date(Date.now() + 2 * 86_400_000); start.setUTCHours(18, 0, 0, 0);
const event = { title: `ZZTEST workforce visit ${stamp}`, kind: 'appointment', member_id: target.member_id, episode_id: target.id, staff_id: myId, start_at: start.toISOString(), end_at: new Date(start.getTime() + 30 * 60000).toISOString(), location_type: 'telehealth' };
refused('4 booking the provider is refused, even with an override reason', await call('POST', '/api/calendar/events', { event, override_reason: 'ZZTEST walk-through' }), /expired/);

// 5. Sign a note: refused while the license is expired.
const note = ok('5 write a billable note', await call('POST', '/api/clinical/notes', { member_id: target.member_id, episode_id: target.id, type: 'outreach', contact_method: 'phone', service_date: day(0), duration_minutes: 12, narrative: `ZZTEST workforce flow ${stamp}: called the member.`, billable: true }));
const noteId = note?.note?.id ?? note?.id;
refused('5 signing the note is refused', await call('POST', `/api/clinical/notes/${noteId}/sign`, {}), /cannot sign a note|expired/);

// 6. Renew the license: everything goes through.
ok('6 renew the license to next year', await call('PATCH', `/api/o/staff_credential/${cred.id}`, { expiry_date: day(365) }));
ok('6 assign the case to the provider', await call('PATCH', `/api/o/episode/${target.id}`, { care_manager_id: myId }));
const booked = await call('POST', '/api/calendar/events', { event, override_reason: 'ZZTEST walk-through' });
ok('6 book the visit for the provider', booked);
const signed = await call('POST', `/api/clinical/notes/${noteId}/sign`, {});
ok('6 sign the note', signed);
await p.goto(`${base}/workforce/staff/${myId}`); await p.waitForTimeout(3500);
console.log('     6 staff profile, Work tab:', flat(await p.locator('.wf-figures').first().innerText(), 200), '| alert:', flat(await p.locator('.wf-alerts').innerText().catch(() => 'none'), 80));
const work = (await call('GET', `/api/workforce/staff/${myId}/work`)).body;
console.log(`${work.cases.some((c) => c.id === target.id) && work.appointments.some((a) => a.title === event.title) && work.notes.some((n) => n.id === noteId) ? 'ok  ' : 'FAIL'} 6 the provider's work shows the case, the visit and the note:`, work.cases.some((c) => c.id === target.id), work.appointments.some((a) => a.title === event.title), work.notes.some((n) => n.id === noteId));
await p.screenshot({ path: `${dir}/flow-profile-work.png`, fullPage: true });

// 7. Bill it: the charge from the signed note; held when the license is expired on the date of service, released when renewed.
const charges = (await call('POST', '/api/o/service_line/query', { pageSize: 5, filters: [{ field: 'note_id', op: 'eq', value: noteId }] })).body.records;
const charge = charges[0];
console.log(`${charge ? 'ok  ' : 'FAIL'} 7 the signed note made a charge:`, charge ? `${charge.number} ${charge.service_code} status ${charge.status}${charge.hold_reason ? ` (${charge.hold_reason})` : ''}` : 'none');
if (charge) {
  const codes = (c) => (c.check_results?.findings ?? []).filter((f) => /provider_/.test(f.code)).map((f) => `${f.code}:${f.level}`);
  ok('7 the license lapses again (expired yesterday)', await call('PATCH', `/api/o/staff_credential/${cred.id}`, { expiry_date: day(-1) }));
  const held = (await call('POST', `/api/billing/charges/${charge.id}/recheck`, {})).body.charge;
  console.log(`${codes(held).includes('provider_credential_expired:hold') ? 'ok  ' : 'FAIL'} 7 recheck holds the charge:`, held.status, held.hold_reason, codes(held).join(' '));
  await p.goto(`${base}/billing/charges`); await p.waitForTimeout(3000);
  ok('7 renew the license', await call('PATCH', `/api/o/staff_credential/${cred.id}`, { expiry_date: day(365) }));
  const freed = (await call('POST', `/api/billing/charges/${charge.id}/recheck`, {})).body.charge;
  console.log(`${codes(freed).length === 0 ? 'ok  ' : 'FAIL'} 7 recheck releases the workforce hold:`, freed.status, freed.hold_reason ?? '', codes(freed).join(' ') || '(no workforce findings)');
}

// Put things back as they were.
ok('end: restore the rule', await call('PATCH', '/api/workforce/settings', { credentialRules: before }));
ok('end: return the case to its care manager', await call('PATCH', `/api/o/episode/${target.id}`, { care_manager_id: original }));
const eventId = booked.body?.event?.id ?? booked.body?.id;
if (eventId) ok('end: cancel the visit', await call('POST', `/api/calendar/events/${eventId}/cancel`, { reason: 'scheduling_mistake', note: 'ZZTEST walk-through finished' }));
console.log('page errors:', pageErrors.length ? pageErrors : 'none');
await b.close();
