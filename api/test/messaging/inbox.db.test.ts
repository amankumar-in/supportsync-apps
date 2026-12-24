// The inbox as a place of work: its views, spam, trash and blocked senders, shared phones, office hours with the after-hours reply, and what waits too long. Every person is fictional.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addOpenMinutes, checkedHours, closedSpan, isOpen, type Office } from '../../src/modules/messaging/hours.js';

const url = process.env.TEST_DATABASE_URL;
const week = { mon: { from: '08:00', to: '17:00' }, tue: { from: '08:00', to: '17:00' }, wed: { from: '08:00', to: '17:00' }, thu: { from: '08:00', to: '17:00' }, fri: { from: '08:00', to: '12:00' } };

describe('office hours', () => {
  const office: Office = { hours: week, zone: 'America/Los_Angeles', holidays: new Set(['2026-12-25']) };
  it('knows open from closed, in the agency’s own time and on its holidays', () => {
    expect(isOpen(office, new Date('2026-12-23T16:00:00Z'))).toBe(true); expect(isOpen(office, new Date('2026-12-24T01:00:00Z'))).toBe(false); expect(isOpen(office, new Date('2026-12-25T18:00:00Z'))).toBe(false);
    // Thursday 6 PM, then Christmas and a weekend: closed until Monday 8 AM.
    expect(closedSpan(office, new Date('2026-12-25T02:00:00Z'))).toEqual({ since: new Date('2026-12-25T01:00:00Z'), until: new Date('2026-12-28T16:00:00Z') }); expect(closedSpan(office, new Date('2026-12-23T18:00:00Z'))).toBeNull();
  });
  it('counts a reply target only while the office is open', () => {
    expect(addOpenMinutes(office, new Date('2026-12-23T18:00:00Z'), 60)).toEqual(new Date('2026-12-23T19:00:00Z')); expect(addOpenMinutes(office, new Date('2026-12-25T00:30:00Z'), 60)).toEqual(new Date('2026-12-28T16:30:00Z'));
  });
  it('refuses a day that closes before it opens', () => { expect(() => checkedHours({ mon: { from: '17:00', to: '08:00' } })).toThrow(/Monday/); expect(checkedHours({ sun: null })).toBeNull(); });
});

/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('the inbox', () => {
  let db: typeof import('../../src/db/client.js'); let app: Awaited<ReturnType<typeof import('../../src/app.js')['buildApp']>>; let svc: typeof import('../../src/modules/messaging/service.js'); let sender: typeof import('../../src/modules/messaging/sender.js');
  let clock: typeof import('../../src/lib/clock.js'); let agencyId = ''; let slug = ''; let headers: Record<string, string> = {}; let n = 0; let queue = ''; const password = 'violet-Harbor-lamp-1!'; let boss = ''; let care = '';
  const post = async (path: string, payload: unknown) => { const r = await app.inject({ method: 'POST', url: path, headers, payload: payload as object }); return { code: r.statusCode, body: r.statusCode === 204 ? null : r.json() }; };
  const patch = async (path: string, payload: unknown) => { const r = await app.inject({ method: 'PATCH', url: path, headers, payload: payload as object }); return { code: r.statusCode, body: r.body ? r.json() : null }; };
  const get = async (path: string) => (await app.inject({ url: path, headers })).json(); const act = (name: string, input: unknown) => post(`/api/actions/${name}`, input);
  const make = async (object: string, data: Record<string, unknown>) => { const r = await post(`/api/o/${object}`, data); expect(r.code, JSON.stringify(r.body)).toBe(201); return r.body; };
  const mail = (from: string, more: object = {}) => svc.receiveInbound(agencyId, { channel: 'email', from, body: 'Hello', subject: 'Question', ...more }); const list = async (more: object) => (await post('/api/messaging/threads/query', more)).body.threads.map((t: any) => t.id);
  const member = async (more: object = {}) => { n += 1; const m = await make('member', { first_name: 'ZZTEST', last_name: `Inbox ${n}`, date_of_birth: '1980-02-02', email: `m${n}@${slug}.test`, ok_email: true, status: 'active', ...more }); await db.query(`insert into msg_agreement (agency_id, person_object, person_id, member_id, channel, address, basis, how, agreed_on, created_at) values ($1,'member',$2,$2,'email',$3,'number_given','told',current_date,now()) on conflict do nothing`, [agencyId, m.id, `m${n}@${slug}.test`]); await db.query(`update msg_agreement set how = 'told' where person_id = $1 and channel = 'email'`, [m.id]); await db.query(`insert into msg_address (agency_id, channel, address, person_object, person_id, verified_at, created_at) values ($1,'email',$2,'member',$3,now(),now())`, [agencyId, m.email, m.id]); return m; };
  // Another hour is another sign-in: a session ends after a time without use.
  let here = ''; const at = async (iso: string) => { here = iso; clock.setClockOffset(new Date(iso).getTime() - Date.now()); const r = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', payload: { email: `avery@${slug}.test`, password } }); headers = { cookie: [r.headers['set-cookie']].flat().map((c) => String(c).split(';')[0]).join('; '), 'x-agency-id': agencyId }; };

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    const { buildApp } = await import('../../src/app.js'); db = await import('../../src/db/client.js'); clock = await import('../../src/lib/clock.js'); svc = await import('../../src/modules/messaging/service.js'); sender = await import('../../src/modules/messaging/sender.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables(); const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); slug = `zztest-inbox-${Date.now()}`;
    const agency = await createAgency({ name: 'ZZTEST Inbox Agency', slug, timezone: 'America/Los_Angeles' }); agencyId = agency.id;
    for (const [name, role] of [['Avery Admin', 'agency_admin'], ['Casey Caremanager', 'care_manager'], ['Sam Supervisor', 'supervisor']] as const) await addUserToAgency({ agencyId, roleId: agency.roles[role]!, name, email: `${name.split(' ')[0]!.toLowerCase()}@${slug}.test`, password });
    const id = async (who: string) => (await db.query<{ id: string }>(`select id from "user" where email = $1`, [`${who}@${slug}.test`]))[0]!.id; boss = await id('sam'); care = await id('casey');
    await db.query(`update o_staff_profile set supervisor_id = $3 where agency_id = $1 and user_id = $2`, [agencyId, care, boss]);
    app = await buildApp(); await at('2026-12-23T18:00:00Z');
    queue = (await get('/api/messaging/bootstrap')).queues[0].id;
  }, 180_000);
  // Signing in again only when a test moved the clock: too many sign-ins in a row are refused.
  beforeEach(async () => { if (here !== '2026-12-23T18:00:00Z') await at('2026-12-23T18:00:00Z'); });
  afterAll(async () => { clock?.setClockOffset(0); await app?.close(); await db?.pool.end(); });

  it('sends spam and blocked senders out of the way, and brings them back', async () => {
    const from = `ads@${slug}.test`; const { threadId } = await mail(from); const id = threadId!; expect(await list({ view: 'unmatched' })).toContain(id);
    expect((await patch(`/api/messaging/threads/${id}`, { spam: true, blockSender: true })).code).toBe(200); expect(await list({ view: 'all' })).not.toContain(id); expect(await list({ view: 'spam' })).toEqual([id]); expect(await list({ q: 'in:spam' })).toEqual([id]);
    const next = await mail(from, { subject: 'Another offer' }); expect(next.threadId).not.toBe(id); const t = (await get(`/api/messaging/threads/${next.threadId}`)).thread; expect(t.spam_at).toBeTruthy(); expect(t).toMatchObject({ assignee_id: null, waiting_since: null });
    expect((await get('/api/messaging/counts')).counts.spam).toBe(2); expect((await act('list_blocked_senders', {})).body.senders).toMatchObject([{ address: from, channel: 'email' }]);
    await patch(`/api/messaging/threads/${id}`, { spam: false }); expect((await act('list_blocked_senders', {})).body.senders).toEqual([]); expect(await list({ view: 'all' })).toContain(id);
    await patch(`/api/messaging/threads/${id}`, { trash: true }); expect(await list({ view: 'trash' })).toEqual([id]); expect(await list({ view: 'all' })).not.toContain(id);
    // A new message about it starts afresh; an answer to it takes it out of the trash.
    expect((await mail(from)).threadId).not.toBe(id); await mail(from, { threadId: id }); expect(await list({ view: 'all' })).toContain(id);
  });
  it('keeps the conditions of an assignment rule when it is only turned off', async () => {
    const rule = await post('/api/messaging/rules', { name: 'ZZTEST Spanish', when: { languages: ['spanish'] }, then: { assign: 'care_manager', tags: ['es'] } }); expect(rule.code).toBe(201);
    expect((await patch(`/api/messaging/rules/${rule.body.id}`, { active: false })).code).toBe(200); expect((await get('/api/messaging/rules')).rules.find((r: any) => r.id === rule.body.id)).toMatchObject({ active: false, when: { languages: ['spanish'] }, then: { assign: 'care_manager', tags: ['es'] } });
    const lines = await db.query<{ number: number }>(`select number from setup_change where agency_id = $1 and kind = 'inbox_rule' and item = $2`, [agencyId, rule.body.id]); expect(lines).toHaveLength(2);
    expect((await app.inject({ method: 'DELETE', url: `/api/messaging/rules/${rule.body.id}`, headers })).statusCode).toBe(204);
  });
  it('writes changed settings into the setup history, and stops closing conversations by themselves', async () => {
    const lines = () => db.query<any>(`select before, after, note, user_name from setup_change where agency_id = $1 and kind = 'messaging' order by number desc`, [agencyId]);
    expect((await patch('/api/messaging/settings', { capPerDay: 2, requireVerified: true })).code).toBe(200); expect((await lines())[0]).toMatchObject({ before: { capPerDay: 1 }, after: { capPerDay: 2 } }); await patch('/api/messaging/settings', { capPerDay: 1 });
    await db.query(`update agency set settings = jsonb_set(settings, '{messaging}', coalesce(settings->'messaging', '{}'::jsonb) || '{"autoCloseDays": 14}'::jsonb) where id = $1`, [agencyId]); const { clearAutoClose } = await import('../../src/modules/messaging/settings.js');
    await clearAutoClose(); await clearAutoClose(); const all = (await lines()).filter((l) => 'autoCloseDays' in l.after); expect(all).toHaveLength(1); expect(all[0]).toMatchObject({ before: { autoCloseDays: 14 }, after: { autoCloseDays: null } }); expect(all[0].note).toMatch(/14 days/);
  });
  it('never treats a member as spam', async () => {
    const m = await member(); const { threadId } = await mail(m.email); const r = await patch(`/api/messaging/threads/${threadId}`, { spam: true }); expect(r.code).toBe(400); expect(r.body.message).toMatch(/belongs to a member’s record/);
    expect((await patch(`/api/messaging/threads/${threadId}`, { trash: true })).code).toBe(400); expect((await act('block_sender', { channel: 'email', address: m.email })).body.message).toMatch(/cannot be blocked/);
  });
  it('acts on everything a search finds, and says what it could not change', async () => {
    const m = await member(); const a = await mail(`one@${slug}.test`, { subject: 'Zebra' }); const b = await mail(`two@${slug}.test`, { subject: 'Zebra' }); const c = await mail(m.email, { subject: 'Zebra' });
    const r = (await post('/api/messaging/threads/bulk', { matching: { view: 'all', q: 'zebra' }, patch: { trash: true } })).body; expect(r.changed).toBe(2); expect(r.failed).toEqual([{ id: c.threadId, message: 'This conversation belongs to a member’s record. Close it instead.' }]); expect(await list({ view: 'trash', q: 'zebra' })).toEqual(expect.arrayContaining([a.threadId, b.threadId]));
  });
  it('counts what is unread for each team inbox and tag, and lists what was sent and what waits to go', async () => {
    const c = await mail(`three@${slug}.test`); await patch(`/api/messaging/threads/${c.threadId}`, { tags: ['zz housing'] }); const counts = (await get('/api/messaging/counts')).counts; expect(counts.queues[queue]).toBeGreaterThan(0); expect(counts.tags['zz housing']).toBe(1);
    const p = await make('contact', { first_name: 'ZZTEST', last_name: 'Partner', email: `partner@${slug}.test` }); const now = (await post('/api/messaging/threads', { person: { object: 'contact', id: p.id }, message: { channel: 'email', subject: 'Beds', body: 'Any beds?' } })).body; const later = (await post('/api/messaging/threads', { person: { object: 'contact', id: p.id }, message: { channel: 'email', subject: 'Later', body: 'Any beds?', scheduledAt: '2026-12-24T18:00:00Z' } })).body;
    expect(await list({ view: 'sent' })).toContain(now.id); expect(await list({ view: 'sent' })).not.toContain(later.id); expect(await list({ view: 'scheduled' })).toEqual([later.id]);
  });
  it('files a text from a shared phone under nobody until staff say who wrote it', async () => {
    const phone = '+18055550142'; const one = await member({ phone }); const two = await member({ phone }); const first = await svc.receiveInbound(agencyId, { channel: 'sms', from: phone, body: 'Hello' }); let t = (await get(`/api/messaging/threads/${first.threadId}`)).thread; expect(t.member_id).toBeNull(); expect(t.tags).toEqual(['shared phone']);
    expect((await post(`/api/messaging/threads/${first.threadId}/links`, { object: 'member', id: one.id })).code).toBeLessThan(300); const again = await svc.receiveInbound(agencyId, { channel: 'sms', from: phone, body: 'Again' }); expect(again.threadId).toBe(first.threadId); t = (await get(`/api/messaging/threads/${first.threadId}`)).thread; expect(t.member_id).toBe(one.id); expect(two.id).not.toBe(one.id);
  });
  it('answers once while the office is closed, with approved words only, and counts the target from the opening', async () => {
    expect((await patch('/api/messaging/settings', { officeHours: { mon: { from: '09:00', to: '08:00' } } })).code).toBe(400); expect((await patch('/api/messaging/settings', { officeHours: week })).code).toBe(200);
    const words = await make('message_template', { name: 'ZZTEST Closed', channel: 'any', purpose: 'operational', body: 'The office is closed. We answer on the next working day.' }); const refused = await patch(`/api/o/message_queue/${queue}`, { after_hours_template_id: words.id }); expect(refused.body.message).toMatch(/not approved/);
    await db.query(`update o_message_template set approved = true where id = $1`, [words.id]); expect((await patch(`/api/o/message_queue/${queue}`, { after_hours_template_id: words.id, first_response_minutes: 60 })).code).toBe(200);
    const c = await make('contact', { first_name: 'ZZTEST', last_name: 'Late', email: `late@${slug}.test` }); const open = await mail(c.email, { subject: 'By day' }); expect((await get(`/api/messaging/threads/${open.threadId}`)).messages.some((x: any) => x.meta?.after_hours)).toBe(false);
    await at('2026-12-24T03:00:00Z'); const r = await mail(c.email, { subject: 'By night' }); await mail(c.email, { subject: 'By night', body: 'Are you there?' }); const d = await get(`/api/messaging/threads/${r.threadId}`); const replies = d.messages.filter((x: any) => x.meta?.after_hours); expect(replies, JSON.stringify(d.messages.map((x: any) => x.body))).toHaveLength(1); expect(replies[0].body).toContain('We answer on the next working day.');
    expect(d.thread).toMatchObject({ status: 'open', first_response_due_at: '2026-12-24T17:00:00.000Z' }); expect(d.thread.waiting_since).toBeTruthy(); await sender.deliverDue(50); expect((await get(`/api/messaging/threads/${r.threadId}`)).messages.find((x: any) => x.meta?.after_hours).status).toMatch(/sent|delivered/);
  });
  it('tells the supervisor when a member waits past the target, until somebody answers', async () => {
    const m = await member({ care_manager_id: care }); const r = await mail(m.email, { subject: 'Ride' }); await at('2026-12-23T19:30:00Z'); await sender.housekeeping(); expect(await list({ view: 'escalated' })).toEqual([r.threadId]);
    const told = await db.query(`select title from notification where agency_id = $1 and user_id = $2`, [agencyId, boss]); expect(JSON.stringify(told)).toContain('is waiting past the reply target'); expect(JSON.stringify(told)).not.toContain('Inbox ');
    const sent = await post(`/api/messaging/threads/${r.threadId}/messages`, { channel: 'email', body: 'We will call today.' }); expect(sent.body.outcome, JSON.stringify(sent.body.reasons)).toBe('queued'); expect(await list({ view: 'escalated' })).toEqual([]);
  });
});
