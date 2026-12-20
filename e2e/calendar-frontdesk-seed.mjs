// Fictional data for the front-desk calendar screens (day sheet, waitlist, recall list, requests,
// member appointments, group roster). Safe to run again: it removes what it made last time first.
// Usage (from e2e/): node --env-file=../api/.env calendar-frontdesk-seed.mjs
const base = process.env.API ?? 'http://localhost:3100';
const TAG = 'zz-frontdesk-seed';
const NOTE = 'ZZTEST front desk demo';

async function signIn(email = process.env.SEED_ADMIN_EMAIL) {
  const r = await fetch(base + '/api/auth/sign-in/email', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:5183' }, body: JSON.stringify({ email, password: process.env.SEED_ADMIN_PASSWORD }) });
  if (!r.ok) throw new Error('Sign in failed: ' + r.status);
  const cookie = r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  const meta = await (await fetch(base + '/api/meta', { headers: { cookie } })).json();
  const headers = { cookie, 'x-agency-id': meta.agency.id, Origin: 'http://localhost:5183' };
  const call = async (method, path, json) => {
    const res = await fetch(base + path, { method, headers: { ...headers, ...(json !== undefined ? { 'Content-Type': 'application/json' } : {}) }, body: json !== undefined ? JSON.stringify(json) : undefined });
    const text = await res.text(); let body; try { body = JSON.parse(text); } catch { body = text; }
    return { status: res.status, body };
  };
  return { meta, call };
}

// ----- Time in the agency's zone -----
const pad = (n) => String(n).padStart(2, '0');
function zoned(instant, tz) {
  const out = {};
  for (const p of new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(instant))) if (p.type !== 'literal') out[p.type] = Number(p.value);
  return out;
}
const dayOf = (instant, tz) => { const p = zoned(instant, tz); return `${p.year}-${pad(p.month)}-${pad(p.day)}`; };
function at(day, minutes, tz) {
  const [y, m, d] = day.split('-').map(Number);
  const wanted = Date.UTC(y, m - 1, d, 0, minutes);
  let guess = wanted;
  for (let i = 0; i < 3; i++) { const p = zoned(guess, tz); const shown = Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute); if (shown === wanted) break; guess += wanted - shown; }
  return new Date(guess).toISOString();
}
const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

const { call, meta } = await signIn();
const must = (r, what) => { if (r.status >= 300) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`); return r.body; };
const boot = must(await call('GET', '/api/calendar/bootstrap'), 'bootstrap');
const tz = boot.settings.time_zone ?? boot.time_zone;
const today = dayOf(Date.now(), tz);
const nowMinute = (() => { const p = zoned(Date.now(), tz); return (p.hour % 24) * 60 + p.minute; })();
const notes = [];

// ----- Clean up the last run -----
const from = at(addDays(today, -40), 0, tz); const to = at(addDays(today, 60), 0, tz);
const old = must(await call('GET', `/api/calendar/events?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`), 'events').events.filter((e) => (e.tags ?? []).includes(TAG));
const oldIds = [...new Set(old.map((e) => e.series_id ?? e.id))];
for (const id of oldIds) { await call('DELETE', `/api/calendar/events/${id}?scope=all`); await call('DELETE', `/api/calendar/trash/${id}`); }
for (const object of ['waitlist_entry', 'recall']) {
  const found = must(await call('POST', `/api/o/${object}/query`, { filters: [{ field: 'notes', op: 'contains', value: NOTE }], pageSize: 200 }), object).records;
  for (const r of found) await call('DELETE', `/api/o/${object}/${r.id}`);
}
console.log(`removed ${oldIds.length} entries from the last run`);

// ----- People, members, appointment types -----
const members = must(await call('POST', '/api/o/member/query', { q: 'ZZTEST', pageSize: 20, sort: [{ field: 'last_name', dir: 'asc' }] }), 'members').records;
if (members.length < 6) throw new Error('Expected at least 6 ZZTEST members in the database.');
const me = boot.me.id;
const others = boot.staff.filter((s) => s.id !== me);
const pick = (name) => others.find((s) => s.name.includes(name)) ?? others[0];
const staff = [boot.staff.find((s) => s.id === me), pick('Casey'), pick('Riley')];
const site = boot.sites[0]?.id ?? null;

async function ensureType(name, values) {
  const found = must(await call('POST', '/api/o/appointment_type/query', { filters: [{ field: 'name', op: 'eq', value: name }] }), 'types').records[0];
  if (found) return found.id;
  return must(await call('POST', '/api/o/appointment_type', { name, ...values }), `type ${name}`).id;
}
const visit = await ensureType('Care management visit', { color: '#1677ff', default_duration: 45, default_location_type: 'site' });
const video = await ensureType('Video check-in', { color: '#8e24aa', default_duration: 30, default_location_type: 'telehealth', telehealth_allowed: true });
const group = await ensureType('Wellness group', { color: '#0b8043', default_duration: 60, default_location_type: 'site', group_allowed: true, capacity: 4 });

async function book(day, startMinute, length, fields) {
  const r = await call('POST', '/api/calendar/events', { event: { kind: 'appointment', start_at: at(day, startMinute, tz), end_at: at(day, startMinute + length, tz), tags: [TAG], ...fields }, check_conflicts: false, override_reason: 'Demo data' });
  return must(r, `book ${fields.title ?? ''}`).event;
}
const status = async (event, action, extra = {}) => must(await call('POST', `/api/calendar/events/${event.instance_id}/status`, { action, ...extra }), `status ${action}`).event;
const m = (i) => members[i % members.length].id;

// ----- Today: three staff, every status -----
const A = staff[0].id; const B = staff[1].id; const C = staff[2].id;
// Avery: a full front-desk day.
const a1 = await book(today, 8 * 60, 45, { staff_id: A, member_id: m(0), appointment_type_id: visit, site_id: site, location_type: 'site' });
await status(a1, 'check_in'); await status(a1, 'start'); await status(a1, 'complete');
const a2 = await book(today, 9 * 60, 45, { staff_id: A, member_id: m(1), appointment_type_id: visit, site_id: site, location_type: 'site' });
await status(a2, 'check_in');
await book(today, 10 * 60, 30, { staff_id: A, member_id: m(2), appointment_type_id: video, location_type: 'telehealth' });
await book(today, 11 * 60, 45, { staff_id: A, member_id: m(3), appointment_type_id: visit, site_id: site, location_type: 'site' });
await book(today, 13 * 60, 45, { staff_id: A, member_id: m(4), appointment_type_id: visit, location_type: 'member_home' });
await book(today, 14 * 60, 45, { staff_id: A, member_id: m(5), appointment_type_id: visit, site_id: site, location_type: 'site' });
await book(today, 15 * 60, 30, { staff_id: A, member_id: m(6), appointment_type_id: video, location_type: 'phone' });
await book(today, 12 * 60, 30, { kind: 'event', title: 'Team huddle', staff_id: A, attendees: [{ type: 'staff', user_id: B }, { type: 'staff', user_id: C }] });
// Casey: checked in, in session, confirmed, no-show.
const b1 = await book(today, 8 * 60 + 30, 45, { staff_id: B, member_id: m(2), appointment_type_id: visit, site_id: site, location_type: 'site' });
await status(b1, 'check_in'); await status(b1, 'start');
const b2 = await book(today, 9 * 60 + 30, 45, { staff_id: B, member_id: m(3), appointment_type_id: visit, site_id: site, location_type: 'site' });
await status(b2, 'check_in');
const b3 = await book(today, 10 * 60 + 30, 45, { staff_id: B, member_id: m(4), appointment_type_id: visit, location_type: 'community', address: '120 E Main St, Santa Maria' });
await status(b3, 'confirm');
const b4 = await book(today, 7 * 60 + 30, 30, { staff_id: B, member_id: m(5), appointment_type_id: video, location_type: 'telehealth' });
await status(b4, 'no_show', { reason: 'did_not_join_the_video_visit' }).catch(async () => status(b4, 'no_show', { reason: 'Did not join the video visit' }));
await book(today, 14 * 60 + 30, 45, { staff_id: B, member_id: m(6), appointment_type_id: visit, site_id: site, location_type: 'site' });
// Riley: a group, a cancelled visit, time off in the afternoon.
const g = await book(today, 10 * 60, 60, { staff_id: C, title: 'Wellness group', appointment_type_id: group, is_group: true, capacity: 4, site_id: site, location_type: 'site' });
must(await call('POST', `/api/calendar/events/${g.instance_id}/roster`, { add: [m(0), m(1), m(2), m(3), m(4)] }), 'roster');
const c1 = await book(today, 9 * 60, 45, { staff_id: C, member_id: m(6), appointment_type_id: visit, site_id: site, location_type: 'site' });
const reasons = meta.picklists.find((p) => p.key === 'appointment_cancel_reason')?.options ?? [];
must(await call('POST', `/api/calendar/events/${c1.instance_id}/cancel`, { reason: (reasons.find((o) => /sick/i.test(o.label)) ?? reasons[0]).value, cancelled_by: 'member' }), 'cancel');
await book(today, 13 * 60, 45, { staff_id: C, member_id: m(5), appointment_type_id: visit, site_id: site, location_type: 'site' });
await book(today, 15 * 60, 120, { kind: 'out_of_office', title: 'Out of office', staff_id: C, time_off_type: 'Training' }).catch((e) => notes.push('time off today: ' + e.message));

// ----- Other days: member history, missing notes, upcoming -----
for (const [i, back] of [5, 9, 16].entries()) {
  const past = await book(addDays(today, -back), 10 * 60 + i * 60, 45, { staff_id: i === 1 ? B : A, member_id: m(0), appointment_type_id: visit, site_id: site, location_type: 'site' });
  await status(past, 'complete');
}
const lost = await book(addDays(today, -12), 14 * 60, 45, { staff_id: B, member_id: m(0), appointment_type_id: visit, site_id: site, location_type: 'site' });
await status(lost, 'no_show', { reason: 'did_not_arrive' }).catch(() => status(lost, 'no_show', { reason: 'Did not arrive' }));
const done = await book(addDays(today, -6), 11 * 60, 45, { staff_id: C, member_id: m(1), appointment_type_id: visit, site_id: site, location_type: 'site' });
await status(done, 'complete');
await book(addDays(today, 3), 10 * 60, 45, { staff_id: A, member_id: m(0), appointment_type_id: visit, site_id: site, location_type: 'site' });
await book(addDays(today, 10), 13 * 60, 30, { staff_id: B, member_id: m(0), appointment_type_id: video, location_type: 'telehealth' });
await book(addDays(today, 2), 9 * 60, 45, { staff_id: C, member_id: m(3), appointment_type_id: visit, site_id: site, location_type: 'site' });
await book(addDays(today, 2), 11 * 60, 45, { staff_id: C, member_id: m(4), appointment_type_id: visit, site_id: site, location_type: 'site' });

// ----- A booking request waiting for approval, and time off waiting for a decision -----
const request = await call('POST', '/api/calendar/events', { event: { kind: 'appointment', status: 'requested', booked_online: true, booking_answers: { 'What would you like help with?': 'Housing paperwork', 'Best phone number': '(805) 555-0142' }, start_at: at(addDays(today, 4), 10 * 60, tz), end_at: at(addDays(today, 4), 10 * 60 + 45, tz), staff_id: B, member_id: m(2), appointment_type_id: visit, site_id: site, location_type: 'site', tags: [TAG] }, check_conflicts: false });
if (request.status >= 300 || request.body.event?.status !== 'requested') notes.push(`booking request: server answered ${request.status} with status "${request.body.event?.status ?? request.body.message}"`);
// Time off waits for approval only when the agency asks for it and the person enters their own, so the
// setting is switched on for a moment, the clinician asks for two days, and the setting is put back.
try {
  const current = must(await call('GET', '/api/calendar/settings/agency'), 'agency settings');
  const { merge_fields: _m, lists: _l, ...settings } = current.settings ?? current;
  const put = (value) => call('PUT', '/api/calendar/settings/agency', { ...settings, time_off_needs_approval: value });
  must(await put(true), 'switch approval on');
  try {
    const clinician = await signIn('clinician@demo.supportsync.test');
    const mine = must(await clinician.call('GET', '/api/calendar/bootstrap'), 'clinician bootstrap').me.id;
    const off = await clinician.call('POST', '/api/calendar/events', { event: { kind: 'out_of_office', title: 'Vacation', all_day: true, start_date: addDays(today, 2), end_date: addDays(today, 3), staff_id: mine, time_off_type: 'Vacation', tags: [TAG] }, check_conflicts: false });
    if (off.status >= 300 || off.body.event?.approval_status !== 'pending') notes.push(`time off request: server answered ${off.status} with approval "${off.body.event?.approval_status ?? off.body.message}"`);
  } finally { must(await put(settings.time_off_needs_approval === true), 'put the approval setting back'); }
} catch (error) { notes.push('time off request: ' + error.message); }

// ----- Waitlist and recall list -----
const wait = async (values) => must(await call('POST', '/api/o/waitlist_entry', { status: 'waiting', notes: `${NOTE}. ${values.say ?? ''}`.trim(), ...values, say: undefined }), 'waitlist');
await wait({ member_id: m(3), appointment_type_id: visit, urgency: 'urgent', preferred_staff: [A], preferred_days: ['mon', 'tue', 'wed'], time_from: '09:00', time_to: '12:00', modality: 'in_person', site_id: site, say: 'Prefers mornings.' });
await wait({ member_id: m(4), appointment_type_id: visit, urgency: 'high', preferred_staff: [A, B], preferred_days: ['tue', 'thu'], modality: 'in_person', site_id: site, last_contact_at: new Date(Date.now() - 2 * 86_400_000).toISOString(), last_contact_note: 'Left a voicemail.' });
await wait({ member_id: m(5), appointment_type_id: video, urgency: 'normal', preferred_days: ['mon', 'tue', 'wed', 'thu', 'fri'], time_from: '13:00', time_to: '17:00', modality: 'video' });
await wait({ member_id: m(6), appointment_type_id: visit, urgency: 'low', modality: 'home_visit', earliest_date: addDays(today, 7) });
const recall = async (values) => must(await call('POST', '/api/o/recall', { status: 'due', notes: NOTE, ...values }), 'recall');
await recall({ member_id: m(1), due_date: addDays(today, -4), reason: 'Six-month care plan review', appointment_type_id: visit, staff_id: A, attempts: 1, last_contact_at: new Date(Date.now() - 3 * 86_400_000).toISOString() });
await recall({ member_id: m(2), due_date: addDays(today, 9), reason: 'Follow-up after hospital stay', appointment_type_id: video, staff_id: B });
await recall({ member_id: m(5), due_date: addDays(today, 21), reason: 'Annual reassessment', appointment_type_id: visit, staff_id: C, status: 'contacted', attempts: 2, last_contact_at: new Date(Date.now() - 86_400_000).toISOString() });

console.log(JSON.stringify({ today, time_zone: tz, minute_now: nowMinute, staff: staff.map((s) => s.name), group_event: g.instance_id, first_member: members[0].id, types: { visit, video, group }, could_not_seed: notes }, null, 1));
