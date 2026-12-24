// Texting safety: the agency's numbers, what comes in from the provider, opt-outs with how they were said, a call when a text cannot go, and numbers that belong to several people.
// Nothing leaves this computer; every person is fictional.
import { phoneWords } from '../../src/modules/messaging/call-instead.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL; const NOW = '2026-12-23T18:00:00Z';
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('texting', () => {
  let db: typeof import('../../src/db/client.js'); let app: Awaited<ReturnType<typeof import('../../src/app.js')['buildApp']>>; let adapters: typeof import('../../src/modules/messaging/adapters.js'); let svc: typeof import('../../src/modules/messaging/service.js');
  let clock: typeof import('../../src/lib/clock.js'); let textIn: typeof import('../../src/modules/messaging/text-in.js'); let agencyId = ''; let queue = ''; let n = 0; let headers: Record<string, string> = {};
  const slug = `zztest-texting-${Date.now()}`; const password = 'violet-Harbor-lamp-1!'; const line = `5${String(Date.now()).slice(-5)}`; // an exchange never starts with 0 or 1
  const MAIN = `+1805${line}1`; const FREE = `+1888${line}2`; const token = 'zztest-token';
  const post = async (path: string, payload: unknown) => { const r = await app.inject({ method: 'POST', url: path, headers, payload: payload as object }); return { code: r.statusCode, body: r.body ? r.json() : null }; };
  const act = (name: string, input: unknown) => post(`/api/actions/${name}`, input);
  const setNow = (iso: string) => clock.setClockOffset(new Date(iso).getTime() - Date.now());
  const member = async (more: Record<string, unknown> = {}) => { n += 1; const r = await post('/api/o/member', { first_name: 'ZZTEST', last_name: `Texting ${n}`, date_of_birth: '1980-02-02', status: 'active', phone: `+1805555${3000 + n}`, ok_text: true, ...more }); expect(r.code, JSON.stringify(r.body)).toBe(201); return r.body; };
  /** The provider's own request, signed as it signs. */
  const twilio = async (params: Record<string, string>, signature?: string) => {
    const path = '/api/messaging/webhooks/twilio/inbound'; const good = adapters.twilioSignature(token, `${svc.publicApiUrl()}${path}`, params);
    return app.inject({ method: 'POST', url: path, headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-twilio-signature': signature ?? good }, payload: new URLSearchParams(params).toString() });
  };
  const number = (more: Record<string, unknown>) => act('save_text_number', { label: 'ZZTEST Main', address: MAIN, registration: 'approved', free_to_member: 'unknown', ...more });

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true', TWILIO_ACCOUNT_SID: 'ACzztest', TWILIO_AUTH_TOKEN: token });
    const { buildApp } = await import('../../src/app.js'); db = await import('../../src/db/client.js'); clock = await import('../../src/lib/clock.js'); svc = await import('../../src/modules/messaging/service.js'); adapters = await import('../../src/modules/messaging/adapters.js'); textIn = await import('../../src/modules/messaging/text-in.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables(); const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js');
    const agency = await createAgency({ name: 'ZZTEST Texting Agency', slug, timezone: 'America/Los_Angeles' }); agencyId = agency.id; await db.query(`update agency set phone = '+18055550100' where id = $1`, [agencyId]); await addUserToAgency({ agencyId, roleId: agency.roles.agency_admin!, name: 'Avery Admin', email: `avery@${slug}.test`, password });
    app = await buildApp(); setNow(NOW); const r = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', payload: { email: `avery@${slug}.test`, password } });
    headers = { cookie: [r.headers['set-cookie']].flat().map((c) => String(c).split(';')[0]).join('; '), 'x-agency-id': agencyId };
    const q = await post('/api/o/message_queue', { name: 'ZZTEST Outreach texts', assignment_method: 'manual', active: true }); expect(q.code, JSON.stringify(q.body)).toBe(201); queue = q.body.id;
  }, 180_000);
  afterAll(async () => { delete process.env.TWILIO_ACCOUNT_SID; delete process.env.TWILIO_AUTH_TOKEN; clock?.setClockOffset(0); await app?.close(); await db?.pool.end(); });

  it('keeps several numbers, one of them the main one, and says what is missing', async () => {
    expect((await number({ address: '12' })).body.fields[0]).toMatchObject({ path: 'address' });
    const main = await number({}); expect(main.body).toMatchObject({ is_main: true, toll_free: false });
    expect((await number({ label: 'ZZTEST Free', address: FREE, free_to_member: 'yes' })).body.fields[0]).toMatchObject({ path: 'free_proof' });
    const free = await number({ label: 'ZZTEST Free', address: FREE, free_to_member: 'yes', free_proof: 'Order form, page 2', queue_id: queue, answers_keywords: true }); expect(free.body).toMatchObject({ is_main: false, toll_free: true, queue_id: queue });
    expect((await number({ label: 'ZZTEST Again' })).body.fields[0].message).toContain('already listed as “ZZTEST Main”');
    expect((await act('retire_text_number', { id: main.body.id })).code).toBe(409);
    expect((await act('list_text_numbers', {})).body.numbers.map((x: any) => x.label)).toEqual(['ZZTEST Main', 'ZZTEST Free']);
  });

  it('files a text under the number it was written to, and answers the person from that number', async () => {
    const m = await member(); expect((await twilio({ From: m.phone, To: FREE, Body: 'Hello', MessageSid: `SMa${line}` })).statusCode).toBe(200);
    const [thread] = await db.query<any>(`select t.* from o_conversation t join msg_message x on x.thread_id = t.id where x.agency_id = $1 and x.from_address = $2`, [agencyId, m.phone]); expect(thread).toMatchObject({ queue_id: queue, member_id: m.id });
    const numbers = await import('../../src/modules/messaging/numbers.js'); expect((await numbers.numberFor(agencyId, m.phone))!.address).toBe(FREE); expect((await numbers.numberFor(agencyId, '+18055550000'))!.address).toBe(MAIN);
    // The provider may send the same text twice.
    await twilio({ From: m.phone, To: FREE, Body: 'Hello', MessageSid: `SMa${line}` }); expect(await db.query(`select 1 from msg_message where agency_id = $1 and from_address = $2`, [agencyId, m.phone])).toHaveLength(1);
  });

  it('refuses a text without the provider’s signature and writes it down once', async () => {
    for (let i = 0; i < 3; i += 1) expect((await twilio({ From: '+18055559999', To: MAIN, Body: 'Fake' }, 'wrong')).statusCode).toBe(403);
    expect(await db.query(`select 1 from audit_log where agency_id = $1 and action = 'security_event' and summary = 'Refused an incoming text without a valid signature'`, [agencyId])).toHaveLength(1);
  });

  it('does not answer STOP a second time when the provider already did', async () => {
    const stopped = (to: string) => db.query(`select 1 from msg_optout where agency_id = $1 and address = $2`, [agencyId, to]);
    const a = await member(); await twilio({ From: a.phone, To: MAIN, Body: 'STOP', OptOutType: 'STOP', MessageSid: `SMb${line}` }); expect(await stopped(a.phone)).toHaveLength(1); expect(await db.query(`select 1 from outbox_message where agency_id = $1 and to_address = $2`, [agencyId, a.phone])).toHaveLength(0);
    const b = await member(); await twilio({ From: b.phone, To: MAIN, Body: 'STOP', MessageSid: `SMc${line}` }); expect(await stopped(b.phone)).toHaveLength(1); expect(await db.query(`select 1 from outbox_message where agency_id = $1 and to_address = $2`, [agencyId, b.phone])).toHaveLength(1);
  });

  it('keeps the pictures of a text, marked as not verified, and says when one could not be read', async () => {
    const m = await member(); const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'); let asked = '';
    const fake = (async (u: string, init: RequestInit) => { asked = String((init.headers as Record<string, string>).authorization); return u.endsWith('/1') ? new Response(png) : new Response('gone', { status: 404 }); }) as unknown as typeof fetch;
    const r = await textIn.receiveText({ From: m.phone, To: MAIN, Body: '', MessageSid: `SMd${line}`, NumMedia: '2', MediaUrl0: 'https://api.twilio.com/m/1', MediaContentType0: 'image/png', MediaUrl1: 'https://api.twilio.com/m/2', MediaContentType1: 'image/jpeg' }, fake);
    expect(asked).toMatch(/^Basic /); const [msg] = await db.query<any>(`select * from msg_message where id = $1`, [r!.messageId]); expect(msg.attachments).toMatchObject([{ name: 'Picture 1.png' }]); expect(msg.meta.warnings).toEqual(['Picture 2.jpg was not kept: it could not be read. Ask the person to send it again.']);
    expect((await db.query<any>(`select last_preview from o_conversation where id = $1`, [r!.threadId]))[0].last_preview).toBe('Picture 1.png');
    // Never from another place on the internet, whatever the request says.
    expect(await adapters.fetchTextMedia('https://example.test/m/1', fake)).toBeNull();
  });

  it('asks how the person opted out, and keeps it with who wrote it down', async () => {
    const m = await member(); const stop = { channel: 'sms', address: m.phone, optedOut: true }; const no = await post('/api/messaging/opt-out', stop); expect(no.code).toBe(400); expect(no.body.fields[0]).toMatchObject({ path: 'method' });
    expect((await post('/api/messaging/opt-out', { ...stop, method: 'voice' })).code).toBeLessThan(300); const log = await app.inject({ url: `/api/messaging/log/member/${m.id}`, headers }); expect(log.json().consent[0]).toMatchObject({ action: 'stop', source: 'staff', method: 'voice' });
    const settings = (await app.inject({ url: '/api/messaging/settings', headers })).json(); expect(settings.optOuts.find((o: any) => o.address === m.phone)).toMatchObject({ method: 'voice', by_name: 'Avery Admin' });
  });

  it('makes one call task for a text that did not arrive, with what to know before dialing', async () => {
    const m = await member({ ok_voicemail: false });
    const inbound = await textIn.receiveText({ From: m.phone, To: MAIN, Body: 'Question', MessageSid: `SMe${line}` }); const [p] = await db.query<any>(`select id from msg_participant where thread_id = $1 and kind = 'member'`, [inbound!.threadId]);
    const [failed] = await db.query<{ id: string }>(`insert into msg_message (agency_id, thread_id, direction, channel, author_kind, recipient_participant_id, to_address, body, status, reasons, attachments, meta, created_at) values ($1,$2,'out','sms','staff',$3,$4,'ZZTEST','failed','["The phone is off."]','[]','{}',$5) returning id`, [agencyId, inbound!.threadId, p.id, m.phone, new Date(NOW)]);
    const one = await act('call_instead_of_message', { message_id: failed!.id }); expect(one.code, JSON.stringify(one.body)).toBe(200); expect((await act('call_instead_of_message', { message_id: failed!.id })).body.task_id).toBe(one.body.task_id);
    const [task] = await db.query<any>(`select * from o_task where id = $1`, [one.body.task_id]); expect(task).toMatchObject({ type: 'call', member_id: m.id }); expect(task.description).toContain('The phone is off.'); expect(task.description).toContain('Voicemail: Not allowed'); expect(task.description).toContain(phoneWords(m.phone));
    expect(task.subject).toMatch(/^Call ZZTEST .+: text not delivered$/); expect(task.description_rich).toContain('<strong>Delivery error:</strong> The phone is off.'); expect(task.description_rich).toMatch(/<a href="\/inbox\?c=[0-9a-f-]{36}">Open conversation<\/a>/); expect(task.description).not.toContain('/inbox');
    if (process.env.PRINT) console.log(JSON.stringify({ subject: task.subject, rich: task.description_rich }));
  });

  it('changes nothing when a “1” comes from a phone where two people have a reminder waiting (COMM-195)', async () => {
    const phone = `+1805${line}7`; const booking = await import('../../src/modules/scheduling/booking.js'); const [agency] = await db.query<any>(`select * from agency where id = $1`, [agencyId]);
    // Its own calendar, so that the test does not lean on one that another file left in the database.
    const calendar = await post('/api/o/calendar', { name: 'ZZTEST Calendar' }); expect(calendar.code, JSON.stringify(calendar.body)).toBe(201); const events: string[] = [];
    for (const [i, m] of [await member({ phone }), await member({ phone })].entries()) {
      const [e] = await db.query<{ id: string }>(`insert into o_calendar_event (agency_id, calendar_id, kind, title, member_id, start_at, end_at, status) select $1, id, 'appointment', 'ZZTEST', $2, $3, $4, 'scheduled' from o_calendar where agency_id = $1 limit 1 returning id`, [agencyId, m.id, new Date(Date.parse(NOW) + 86_400_000 * (i + 1)), new Date(Date.parse(NOW) + 86_400_000 * (i + 1) + 3_600_000)]);
      events.push(e!.id); await db.query(`insert into outbox_message (agency_id, channel, "to", to_address, body, kind, status, related_event_id, member_id, scheduled_at, sent_at, created_at) values ($1, 'sms', $2, $2, 'ZZTEST', 'member_reminder', 'sent', $3, $4, $5, $5, $5)`, [agencyId, phone, e!.id, m.id, NOW]);
      if (i === 0) { expect(await booking.memberTextReply(agency, phone, 'confirm')).not.toBeNull(); await db.query(`update o_calendar_event set confirmation_status = null, status = 'scheduled' where id = $1`, [e!.id]); }
    }
    expect(await booking.memberTextReply(agency, phone, 'confirm')).toBeNull();
    expect((await db.query<any>(`select confirmation_status from o_calendar_event where id = any($1::uuid[])`, [events])).map((r) => r.confirmation_status ?? null)).toEqual([null, null]);
  });

  it('tells the conversation’s owner when a text could not be delivered (COMM-220)', async () => {
    const m = await member(); const inbound = await textIn.receiveText({ From: m.phone, To: MAIN, Body: 'Question', MessageSid: `SMo${line}` }); const [me] = await db.query<{ id: string }>(`select id from "user" where email = $1`, [`avery@${slug}.test`]);
    await db.query(`update o_conversation set assignee_id = $2 where id = $1`, [inbound!.threadId, me!.id]);
    const [msg] = await db.query<{ id: string }>(`insert into msg_message (agency_id, thread_id, direction, channel, author_kind, to_address, body, status, reasons, attachments, meta, created_at) values ($1,$2,'out','sms','staff',$3,'ZZTEST','sent','[]','[]','{}',$4) returning id`, [agencyId, inbound!.threadId, m.phone, NOW]);
    await db.query(`insert into outbox_message (agency_id, channel, "to", to_address, body, status, provider_id, meta, scheduled_at, created_at) values ($1,'sms',$2,$2,'ZZTEST','sent',$3,$4,$5,$5)`, [agencyId, m.phone, `SMf${line}`, JSON.stringify({ message_id: msg!.id }), NOW]);
    expect(await (await import('../../src/modules/messaging/sender.js')).recordDeliveryStatus(`SMf${line}`, 'failed', 'The phone is off.')).toBe(true);
    const [note] = await db.query<{ title: string }>(`select title from notification where agency_id = $1 and user_id = $2 and title = 'Text not delivered'`, [agencyId, me!.id]); expect(note).toBeDefined();
  });

  it('turns an urgent text that meets the limit into a call task (COMM-203)', async () => {
    const m = await member(); const inbound = await textIn.receiveText({ From: m.phone, To: MAIN, Body: 'Question', MessageSid: `SMu${line}` });
    await db.query(`update msg_message set created_at = created_at - interval '3 days' where thread_id = $1`, [inbound!.threadId]); // or what staff write would be an answer, which no limit holds
    await db.query(`insert into msg_address (agency_id, channel, address, person_object, person_id, verified_at, created_at) values ($1, 'sms', $2, 'member', $3, $4, $4) on conflict do nothing`, [agencyId, m.phone, m.id, NOW]);
    await db.query(`update agency set settings = jsonb_set(coalesce(settings, '{}'), '{messaging}', coalesce(settings->'messaging', '{}') || '{"freeTextSms": true}') where id = $1`, [agencyId]);
    // Words of their own go only after the member heard that texts are not encrypted.
    await db.query(`insert into msg_text_detail (agency_id, member_id, how, language, words, shown_at) values ($1,$2,'told','english','ZZTEST warning', now())`, [agencyId, m.id]);
    const send = (more: Record<string, unknown> = {}) => post(`/api/messaging/threads/${inbound!.threadId}/messages`, { channel: 'sms', body: 'Please call us.', ...more });
    const first = await send(); expect(first.body.outcome, JSON.stringify(first.body)).toMatch(/sent|queued/);
    const second = await send({ urgentReason: 'ZZTEST the plan needs an answer today' }); expect(second.body.outcome, JSON.stringify(second.body)).toBe('blocked');
    expect(second.body.reasons.join(' ')).toContain('1 a day'); expect(second.body.reasons).toContain('You have a task to call today instead.');
    expect((await db.query(`select 1 from o_task where member_id = $1 and type = 'call' and priority = 'urgent'`, [m.id])).length).toBe(1);
  });

  it('keeps “do not call me” on the number that was called', async () => {
    const m = await member({ phone_alt: '+18055553999' }); const said = await post(`/api/members/${m.id}/contact`, { method: 'phone', outcome: 'do_not_call', contactUsed: '(805) 555-3999' }); expect(said.code, JSON.stringify(said.body)).toBe(201);
    expect((await db.query<any>(`select phone_no_calls, phone_alt_no_calls from o_member where id = $1`, [m.id]))[0]).toMatchObject({ phone_alt_no_calls: true }); expect((await db.query<any>(`select phone_no_calls from o_member where id = $1`, [m.id]))[0].phone_no_calls).not.toBe(true);
    const log = (await app.inject({ url: `/api/messaging/log/member/${m.id}`, headers })).json(); expect(log.calls).toMatchObject([{ outcome: 'do_not_call', by_name: 'Avery Admin' }]); expect((await post(`/api/members/${m.id}/contact`, { method: 'phone', outcome: 'zz_nothing' })).code).toBe(400);
  });

  it('says when a number already stands on another record', async () => {
    const m = await member(); const uses = (await act('who_uses_address', { channel: 'sms', address: m.phone.slice(2) })).body; expect(uses).toEqual({ people: [{ object: 'member', id: m.id, name: `ZZTEST ${m.last_name}` }], more: 0 });
    expect((await act('who_uses_address', { channel: 'sms', address: m.phone, id: m.id })).body).toEqual({ people: [], more: 0 });
  });

  it('marks an appointment as “No reply” when the reminder arrived and nobody answered, and says nothing about attendance', async () => {
    const m = await member(); const jobs = await import('../../src/modules/scheduling/jobs.js'); const [agency] = await db.query<any>(`select * from agency where id = $1`, [agencyId]);
    const make = async (status: string) => { const e = await post('/api/calendar/events', { event: { kind: 'appointment', title: 'ZZTEST visit', member_id: m.id, start_at: '2026-12-24T18:00:00Z', end_at: '2026-12-24T19:00:00Z' }, override_reason: 'ZZTEST' }); const id = e.body?.event?.id ?? e.body?.id; expect(id, JSON.stringify(e.body)).toBeTruthy();
      await db.query(`insert into outbox_message (agency_id, channel, "to", to_address, body, status, kind, member_id, related_event_id, meta, created_at, sent_at) values ($1,'sms',$2,$2,'ZZTEST',$3,'member_reminder',$4,$5,'{}',$6,$6)`, [agencyId, m.phone, status, m.id, id, new Date(NOW)]); return id as string; };
    const reached = await make('delivered'); const failed = await make('failed'); const state = async (id: string) => (await db.query<any>(`select confirmation_status, status from o_calendar_event where id = $1`, [id]))[0];
    await jobs.markNoReply(agency, new Date('2026-12-24T17:00:00Z')); expect((await state(reached)).confirmation_status).not.toBe('no_reply'); await jobs.markNoReply(agency, new Date('2026-12-24T18:01:00Z')); expect(await state(reached)).toEqual({ confirmation_status: 'no_reply', status: 'scheduled' }); expect((await state(failed)).confirmation_status).not.toBe('no_reply');
  });

  it('approves no appointment wording that asks for money', async () => {
    const t = await post('/api/o/message_template', { name: 'ZZTEST Reminder', channel: 'sms', purpose: 'operational', used_for: 'appointment_reminder', language: 'english', body: 'Your visit is on {{appointment.date}}. Please bring your copay.', active: true }); expect(t.code, JSON.stringify(t.body)).toBe(201);
    const no = await act('decide_message_template', { template_id: t.body.id, decision: 'approve' }); expect(no.code, JSON.stringify(no.body)).toBe(400); expect(no.body.fields[0].message).toContain('bills or payments (“copay”)');
  });
});
