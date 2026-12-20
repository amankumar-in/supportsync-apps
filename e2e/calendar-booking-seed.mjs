// Fictional data for the online booking screens. Safe to run again: everything is looked up by name first.
// Usage: node --env-file=../api/.env calendar-booking-seed.mjs
const API = process.env.API ?? 'http://localhost:4310';
const ORIGIN = process.env.BASE_URL ?? 'http://localhost:5183';

export async function signIn(email = process.env.SEED_ADMIN_EMAIL, password = process.env.SEED_ADMIN_PASSWORD) {
  const r = await fetch(`${API}/api/auth/sign-in/email`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: ORIGIN }, body: JSON.stringify({ email, password }) });
  if (!r.ok) throw new Error(`Sign-in failed (${r.status})`);
  const cookie = r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  const meta = await (await fetch(`${API}/api/meta`, { headers: { cookie } })).json();
  const headers = { cookie, 'x-agency-id': meta.agency.id, Origin: ORIGIN };
  const call = async (method, path, json) => {
    const res = await fetch(API + path, { method, headers: { ...headers, ...(json !== undefined ? { 'Content-Type': 'application/json' } : {}) }, body: json !== undefined ? JSON.stringify(json) : undefined });
    const text = await res.text(); let body; try { body = JSON.parse(text); } catch { body = text; }
    return { status: res.status, body };
  };
  return { meta, call };
}

const must = (r, what) => { if (r.status >= 300) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`); return r.body; };

async function findOrCreate(call, object, field, value, values) {
  const found = must(await call('POST', `/api/o/${object}/query`, { filters: [{ field, op: 'eq', value }], pageSize: 1 }), `find ${object}`);
  if (found.records?.[0]) return { ...found.records[0], _created: false };
  return { ...must(await call('POST', `/api/o/${object}`, { [field]: value, ...values }), `create ${object}`), _created: true };
}

export async function seed() {
  const { call, meta } = await signIn();
  const me = meta.user.id;

  const intake = await findOrCreate(call, 'appointment_type', 'name', 'ZZTEST Intake call', {
    color: '#039be5', default_duration: 30, modalities: ['phone', 'video'], default_location_type: 'phone', online_bookable: true, slot_increment: 30,
    description: 'A first conversation about what you need and how we can help. We call you at the number you give us.',
  });
  const visit = await findOrCreate(call, 'appointment_type', 'name', 'ZZTEST Benefits check-in', {
    color: '#33b679', default_duration: 45, modalities: ['in_person'], default_location_type: 'site', online_bookable: true,
    description: 'Sit down with a care coordinator to go over your benefits and paperwork.',
  });

  // Working hours: without them nobody can be booked online. Left alone when the person already has some.
  const hours = must(await call('GET', '/api/calendar/availability'), 'read working hours');
  let madeHours = false;
  if (!hours.schedules?.length) {
    const day = [{ start: '09:00', end: '12:00' }, { start: '13:00', end: '17:00' }];
    must(await call('PUT', '/api/calendar/availability', { name: 'ZZTEST Working hours', hours: { mon: day, tue: day, wed: day, thu: day, fri: day, sat: [{ start: '10:00', end: '14:00' }] } }), 'set working hours');
    madeHours = true;
  }

  const questions = [
    { key: 'q1', label: 'What would you like to talk about?', type: 'textarea', required: true },
    { key: 'q2', label: 'How did you hear about us?', type: 'dropdown', required: false, options: ['A friend or family member', 'My doctor or clinic', 'A flyer', 'Online'] },
    { key: 'q3', label: 'I need an interpreter', type: 'checkbox', required: false },
  ];
  const instant = await findOrCreate(call, 'booking_page', 'slug', 'zztest-intake-call', {
    name: 'ZZTEST Book an intake call', description: 'Pick a time that works for you. A care coordinator will call you. This is a demonstration page with fictional data.',
    staff_ids: [me], appointment_type_ids: [intake.id, visit.id], mode: 'instant', assignment: 'one', client_rule: 'anyone', window_days: 60, min_notice_minutes: 120, slot_increment: 30,
    questions, confirmation_message: 'Thank you. Please have your Medi-Cal card nearby when we call.', cancel_cutoff_hours: 2, allow_reschedule: true, allow_cancel: true, show_staff_names: true, languages: ['English', 'Spanish'], active: true,
  });
  const request = await findOrCreate(call, 'booking_page', 'slug', 'zztest-request-a-visit', {
    name: 'ZZTEST Request a visit', description: 'Ask for a time. Our team checks every request and confirms it with you.',
    staff_ids: [me], appointment_type_ids: [visit.id], mode: 'request', assignment: 'one', client_rule: 'anyone', window_days: 30, min_notice_minutes: 1440, cancel_cutoff_hours: 24, allow_reschedule: true, allow_cancel: true, active: true,
  });

  // A member who allows email, on the waitlist, so an open time can be offered to them.
  const member = await findOrCreate(call, 'member', 'last_name', 'ZZTEST-Waitlist', { first_name: 'ZZTEST Robin', date_of_birth: '1980-01-01', email: 'zztest.robin@example.com', ok_email: true });
  if (member.ok_email !== true || !member.email) must(await call('PATCH', `/api/o/member/${member.id}`, { email: 'zztest.robin@example.com', ok_email: true }), 'allow email');

  return { call, meta, me, intake, visit, instant, request, member, madeHours };
}

if (process.argv[1]?.endsWith('calendar-booking-seed.mjs')) {
  const s = await seed();
  console.log('agency', s.meta.agency.slug);
  for (const [name, row] of Object.entries({ intake: s.intake, visit: s.visit, instant: s.instant, request: s.request, member: s.member })) console.log(name, row.id, row._created ? 'created' : 'already there');
  console.log('working hours', s.madeHours ? 'created' : 'already there');
  console.log(`open ${ORIGIN}/book/${s.meta.agency.slug}/${s.instant.slug}`);
}
