// Gets one fictional member of the demonstration agency ready for looking at the member website: an account, to-dos of
// every kind, messages both ways and visits. Everything goes through the API, as staff and as the member would do it.
// The sign-ins are kept in shots/ (not in the repository) for member-shots.mjs.
//   node --env-file=../api/.env member-data.mjs            env: BASE (default http://localhost:5183), MEMBER (name part)
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';

const base = process.env.BASE ?? 'http://localhost:5183';
mkdirSync('shots', { recursive: true });
const browser = await chromium.launch();

/** A browser context's own requests keep its cookies, so staff and member stay two different people. */
async function person() {
  const context = await browser.newContext({ baseURL: base, extraHTTPHeaders: { origin: base } });
  const call = async (method, path, data) => {
    const r = await context.request.fetch(path, { method, ...(data ? { data } : {}) });
    const body = await r.json().catch(() => null);
    if (!r.ok()) throw new Error(`${method} ${path} ${r.status()} ${body?.message ?? ''}`);
    return body;
  };
  return { context, call };
}

const staff = await person();
await staff.call('POST', '/api/auth/sign-in/email', { email: process.env.SEED_ADMIN_EMAIL, password: process.env.SEED_ADMIN_PASSWORD });

const wanted = process.env.MEMBER ?? 'Alma';
const list = await staff.call('GET', `/api/o/member/lookup?q=${encodeURIComponent(wanted)}&limit=5`);
const found = list.options[0];
if (!found) throw new Error(`No member like ${wanted}. Run the seed scripts first.`);
const id = found.id ?? found.value;
const record = await staff.call('GET', `/api/o/member/${id}`);
const member = record.record ?? record;
const email = `zz.member.${Date.now()}@example.invalid`;
const password = `zz-Fictional-${randomBytes(9).toString('base64url')}!`;
await staff.call('PATCH', `/api/o/member/${id}`, { email, phone: member.phone ?? '8055550142' });

const overview = await staff.call('GET', `/api/members/${id}/portal`);
if (overview.account?.status === 'active') await staff.call('POST', `/api/members/${id}/portal/revoke`, { reason: 'Fictional walk-through: start again' });
const invite = await staff.call('POST', `/api/members/${id}/portal/invites`, { kind: 'link', email, identity_method: 'photo_id' });
const token = invite.path.split('/').pop().split('?')[0];
const them = await person();
await them.call('POST', `/api/portal/invite/${token}`, { password, date_of_birth: member.date_of_birth, accept_terms: true, code: invite.code });
await them.call('POST', '/api/auth/sign-in/email', { email, password });
await them.call('POST', '/api/portal/contact-confirmed', {});

const due = (days) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
const todo = (body) => staff.call('POST', `/api/members/${id}/portal/todos`, body);
for (const old of (await staff.call('GET', `/api/members/${id}/portal`)).todos) {
  if (['open', 'returned', 'call_requested', 'reported'].includes(old.status)) await staff.call('POST', `/api/members/${id}/portal/todos/${old.id}/action`, { action: 'cancel', reason: 'Fictional walk-through: start again' });
}
await todo({ kind: 'answer', title: 'Best day for a home visit', question: 'Which day works best for a home visit?', due_on: due(3) });
await todo({ kind: 'confirm', title: 'Check your address', question: 'Is the home address we have for you still right?' });
await todo({ kind: 'upload', title: 'Send a photo of your new ID', detail: 'A photo of the front is enough.', due_on: due(10) });
await todo({ kind: 'review', title: 'Read our privacy notice', detail: 'Ask us for a copy, and ask us anything about it.' });
await todo({ kind: 'rsvp', title: 'Cooking class on Friday', question: 'Will you come to the cooking class on Friday at 10 AM?', due_on: due(2) });
const back = (await todo({ kind: 'answer', title: 'Your pharmacy', question: 'Which pharmacy do you use?' })).id;
await them.call('POST', `/api/portal/todos/${back}/respond`, { text: 'The one near my house.' });
await staff.call('POST', `/api/members/${id}/portal/todos/${back}/action`, { action: 'return', reason: 'Which street is it on?' });
const sent = (await todo({ kind: 'answer', title: 'A good time to call you', question: 'When is a good time to call you?' })).id;
await them.call('POST', `/api/portal/todos/${sent}/respond`, { text: 'After 2 PM.' });

await them.call('POST', '/api/portal/messages', { body: 'Hello, I got a letter about my housing papers. What do I do with it?' });
await staff.call('POST', `/api/members/${id}/portal/messages`, { thread: 'member', body: 'Thank you for telling us. Please send a photo of the letter, and we will call you tomorrow to go through it.' });
// Topics on, and a second conversation with a photo.
const { settings } = await staff.call('POST', '/api/actions/get_portal_settings', {}).catch(() => ({ settings: null }));
if (settings) await staff.call('POST', '/api/actions/save_portal_settings', { ...settings, message_topics: true });
const photo = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWYSlwAAAABJRU5ErkJggg==', 'base64');
const start = await them.call('POST', '/api/portal/messages/uploads', { name: 'letter.png', size: photo.length, sha256: createHash('sha256').update(photo).digest('hex') });
await them.context.request.put(`/api/portal/uploads/${start.upload}?at=0`, { data: photo, headers: { 'content-type': 'application/octet-stream' } });
await them.call('POST', '/api/portal/messages', { body: 'Here is the letter.', topic: 'Documents', uploads: [start.upload] });

const at = (hours, minutes = 0) => new Date(Date.now() + hours * 3_600_000 + minutes * 60_000).toISOString();
const visit = (event) => staff.call('POST', '/api/calendar/events', { event: { kind: 'appointment', title: 'Visit', member_id: id, ...event }, override_reason: 'Fictional walk-through' });
await visit({ start_at: at(0, 40), end_at: at(1, 10), location_type: 'site' });
// One with a kind and an address, so that directions, the calendar file and "a sooner time" show.
const kind = (await staff.call('POST', '/api/o/appointment_type', { name: `ZZTEST check-in ${Date.now()}`, duration_minutes: 30 })).id;
await visit({ appointment_type_id: kind, start_at: at(24 * 12), end_at: at(24 * 12 + 1), location_type: 'site', address: '100 Example Street, Santa Maria, CA 93454' });
await visit({ start_at: at(50), end_at: at(51), location_type: 'telehealth' });
await visit({ start_at: at(24 * 6), end_at: at(24 * 6 + 1), location_type: 'member_home' });
await visit({ start_at: at(-24 * 9), end_at: at(-24 * 9 + 1), location_type: 'phone' });

await them.context.storageState({ path: 'shots/member-state.json' });
// One page of each kind of to-do, open, returned and sent, for the pictures.
const mine = await them.call('GET', '/api/portal/todos');
const pages = [...new Map([...mine.open, ...mine.waiting].map((t) => [`${t.kind}-${t.status}`, `/my/todo/${t.id}`])).values(), ...mine.sent.slice(0, 1).map((t) => `/my/todo/${t.id}`)];
writeFileSync('shots/member.json', JSON.stringify({ id, email, password, pages }));
console.log('ready:', member.first_name, member.last_name);
await browser.close();
