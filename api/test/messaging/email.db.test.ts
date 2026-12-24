// Email as a full channel: formatting, copies that follow the sending rules, files, taking a message back, drafts, forwarding with its disclosure, and answers that find
// their conversation. Nothing leaves this computer; every person is fictional.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('email', () => {
  let db: typeof import('../../src/db/client.js'); let app: Awaited<ReturnType<typeof import('../../src/app.js')['buildApp']>>; let sender: typeof import('../../src/modules/messaging/sender.js'); let adapters: typeof import('../../src/modules/messaging/adapters.js');
  let clock: typeof import('../../src/lib/clock.js'); let email: typeof import('../../src/modules/messaging/email.js'); let agencyId = ''; let slug = ''; let headers: Record<string, string> = {}; let other: Record<string, string> = {}; let n = 0; let casey = '';
  const p = (...content: unknown[]) => ({ type: 'paragraph', content }); const doc = (text: string) => ({ type: 'doc', content: [p({ type: 'text', text: 'Hello ' }, { type: 'text', text, marks: [{ type: 'bold' }] })] });
  const post = async (path: string, payload: unknown, as = headers) => { const r = await app.inject({ method: 'POST', url: path, headers: as, payload: payload as object }); return { code: r.statusCode, body: r.statusCode === 204 ? null : r.json() }; };
  const act = (name: string, input: unknown, as = headers) => post(`/api/actions/${name}`, input, as); const get = async (path: string, as = headers) => (await app.inject({ url: path, headers: as })).json();
  const make = async (object: string, data: Record<string, unknown>) => { const r = await post(`/api/o/${object}`, data); expect(r.code, JSON.stringify(r.body)).toBe(201); return r.body; };
  const contact = async (more: Record<string, unknown> = {}) => { n += 1; return make('contact', { first_name: 'ZZTEST', last_name: `Partner ${n}`, email: `partner${n}@${slug}.test`, ...more }); };
  const member = async (more: Record<string, unknown> = {}) => { n += 1; const m = await make('member', { first_name: 'ZZTEST', last_name: `Member ${n}`, date_of_birth: '1980-02-02', email: `member${n}@${slug}.test`, ok_email: true, status: 'active', ...more }); await sure('member', m); return m; };
  const sure = (object: string, m: any) => db.query(`insert into msg_address (agency_id, channel, address, person_object, person_id, verified_at, created_at) values ($1,'email',$2,$3,$4,now(),now()) on conflict do nothing`, [agencyId, m.email, object, m.id]);
  const start = async (object: string, id: string, message: Record<string, unknown> = {}) => (await post('/api/messaging/threads', { person: { object, id }, message: { channel: 'email', subject: 'Visit', body: 'Can we meet?', ...message } })).body;
  const file = async (name = 'flyer.pdf', recordId?: string) => { const b = '----zz'; const r = await app.inject({ method: 'POST', url: '/api/messaging/files', headers: { ...headers, 'content-type': `multipart/form-data; boundary=${b}` }, payload: `--${b}\r\nContent-Disposition: form-data; name="scope"\r\n\r\nconversation\r\n${recordId ? `--${b}\r\nContent-Disposition: form-data; name="recordId"\r\n\r\n${recordId}\r\n` : ''}--${b}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: application/pdf\r\n\r\nfictional file\r\n--${b}--\r\n` }); return r.json(); };
  const sentBy = async (work: () => Promise<unknown>) => { const spy = vi.spyOn(adapters.simulators.email, 'send'); await work(); const calls = spy.mock.calls.map((c) => c[0]); spy.mockRestore(); return calls; };

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    const { buildApp } = await import('../../src/app.js'); db = await import('../../src/db/client.js'); clock = await import('../../src/lib/clock.js'); sender = await import('../../src/modules/messaging/sender.js'); adapters = await import('../../src/modules/messaging/adapters.js'); email = await import('../../src/modules/messaging/email.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables(); const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); slug = `zztest-email-${Date.now()}`;
    const agency = await createAgency({ name: 'ZZTEST Email Agency', slug, timezone: 'America/Los_Angeles' }); agencyId = agency.id; const password = 'violet-Harbor-lamp-1!';
    for (const [name, role] of [['Avery Admin', 'agency_admin'], ['Casey Caremanager', 'care_manager']] as const) await addUserToAgency({ agencyId, roleId: agency.roles[role]!, name, email: `${name.toLowerCase().replace(/\s+/g, '.')}@${slug}.test`, password });
    app = await buildApp(); const signIn = async (who: string) => { const r = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', payload: { email: `${who}@${slug}.test`, password } }); return { cookie: [r.headers['set-cookie']].flat().map((c) => String(c).split(';')[0]).join('; '), 'x-agency-id': agencyId }; };
    headers = await signIn('avery.admin'); other = await signIn('casey.caremanager'); casey = (await db.query<{ id: string }>(`select id from "user" where email = $1`, [`casey.caremanager@${slug}.test`]))[0]!.id;
    await db.query(`update agency set settings = jsonb_set(coalesce(settings, '{}'), '{messaging}', $2) where id = $1`, [agencyId, JSON.stringify({ inboundEmail: `hello@${slug}.test`, emailNotice: 'Private words for the reader only.' })]);
  }, 180_000);
  // What other tests left waiting is not this test's mail.
  beforeEach(async () => { await db.query(`update outbox_message set status = 'cancelled' where status = 'queued'`); clock.setClockOffset(new Date('2026-12-23T20:00:00Z').getTime() - Date.now()); });
  afterAll(async () => { clock?.setClockOffset(0); await app?.close(); await db?.pool.end(); });

  it('sends the same words with and without formatting, with the signature, the agency’s notice and an address that finds the conversation again', async () => {
    expect((await app.inject({ method: 'PATCH', url: '/api/messaging/me', headers, payload: { signatureDoc: doc('Avery'), undoSeconds: 10 } })).statusCode).toBe(200);
    const c = await contact(); const { id } = await start('contact', c.id, { doc: doc('team'), body: 'ignored' }); const [out] = await sentBy(() => sender.deliverDue(50));
    expect(out!.body).toMatch(/^Hello team\n\nHello Avery\n\n--\nZZTEST Email Agency\nPrivate words for the reader only\.\nTo stop getting email/); expect(out!.html).toContain('Hello <strong>team</strong>'); expect(out!.html).toContain('Private words');
    expect(out).toMatchObject({ to: c.email, fromName: 'ZZTEST Email Agency', cc: [], bcc: [] }); expect(email.threadOfAddress(out!.replyTo!)).toBe(id); expect(email.threadOfAddress(out!.replyTo!.replace(/.@/, 'x@'))).toBeNull();
    const plain = await contact(); await start('contact', plain.id); await app.inject({ method: 'PATCH', url: '/api/messaging/me', headers, payload: { signatureDoc: null } });
  });
  it('gives the mail service everything: copies, the answer address, formatted words and the bytes of a file', async () => {
    const { env } = await import('../../src/env.js'); const was = { k: env.RESEND_API_KEY, f: env.MAIL_FROM }; Object.assign(env, { RESEND_API_KEY: 'zz', MAIL_FROM: 'Mail <mail@example.test>' }); let sent: any;
    await adapters.resendAdapter.send({ id: 'x', channel: 'email', to: 'a@example.test', subject: 'S', body: 'B', html: '<p>B</p>', cc: ['c@example.test'], bcc: ['d@example.test'], replyTo: 'r@example.test', fromName: 'Harbor "Care"\r\nBcc: x', attachments: [{ filename: 'f.bin', content: Buffer.from([0, 255, 1]) }] }, (async (_: unknown, init: any) => { sent = JSON.parse(init.body); return new Response('{"id":"1"}'); }) as never);
    Object.assign(env, { RESEND_API_KEY: was.k, MAIL_FROM: was.f }); expect(sent).toMatchObject({ from: '"Harbor CareBcc: x" <mail@example.test>', cc: ['c@example.test'], bcc: ['d@example.test'], reply_to: ['r@example.test'], html: '<p>B</p>', attachments: [{ content: 'AP8B' }] });
  });
  it('checks each copy by the same rules, when written and when it leaves', async () => {
    const c = await contact(); const good = await contact(); const no = await contact({ email_opt_out: true }); const m = await member();
    const why = async (cc: unknown[]) => { const r = (await start('contact', c.id, { cc })); expect(r.id).toBeNull(); return r.result.reasons.join(' '); };
    expect(await why([{ object: 'contact', id: no.id }])).toContain(no.last_name); expect(await why([{ address: 'nobody@elsewhere.test' }])).toMatch(/not matched to a person/); expect(await why([{ object: 'member', id: m.id }])).toMatch(/is a member\. A copy would show that/); expect(await why([{ address: c.email }])).toMatch(/already gets this email/);
    const { id } = await start('contact', c.id, { cc: [{ address: good.email.toUpperCase() }, { userId: casey }], bcc: [{ object: 'contact', id: (await contact()).id }] }); expect(id).toBeTruthy();
    // The permission of one copy ends while the message waits: only that one is left out.
    await db.query(`insert into msg_optout (agency_id, channel, address, opted_out_at) values ($1,'email',$2,now())`, [agencyId, good.email]); const [out] = await sentBy(() => sender.deliverDue(50));
    expect(out!.cc).toEqual([`casey.caremanager@${slug}.test`]); expect(out!.bcc).toHaveLength(1); expect(out!.body).toContain('reply with the word "unsubscribe"'); expect(out!.headers).not.toHaveProperty('List-Unsubscribe'); expect((await get(`/api/messaging/threads/${id}`)).messages.some((x: any) => /A copy was left out/.test(x.body))).toBe(true);
  });
  it('gives a copy of a member’s email only to their own helper, and none of a notice that says nothing', async () => {
    const m = await member(); const partner = await contact(); const h = await make('member_contact', { member_id: m.id, first_name: 'ZZTEST', last_name: 'Helper', email: `helper@${slug}.test`, may_receive_messages: true }); await sure('member_contact', h);
    expect((await start('member', m.id, { cc: [{ object: 'contact', id: partner.id }] })).result.reasons.join(' ')).toMatch(/not one of their helpers/); expect((await start('member', m.id, { purpose: 'secure_prompt', cc: [{ object: 'member_contact', id: h.id }] })).result.reasons.join(' ')).toMatch(/Take the copies out/);
    expect((await start('member', m.id, { cc: [{ object: 'member_contact', id: h.id }] })).id).toBeTruthy(); expect((await start('member', m.id, { subject: 'Your HIV result' })).result.reasons.join(' ')).toMatch(/diagnosis or medication/);
  });
  it('sends files with an email, never somebody else’s, and asks about them when the email is about a member', async () => {
    const c = await contact(); const f = await file(); const { id } = await start('contact', c.id, { attachments: [{ id: f.id, name: 'renamed.exe' }] }); const [out] = await sentBy(() => sender.deliverDue(50)); expect(out!.attachments).toEqual([expect.objectContaining({ filename: 'flyer.pdf', content: Buffer.from('fictional file') })]);
    const elsewhere = await contact(); const steal = await post('/api/messaging/threads', { person: { object: 'contact', id: elsewhere.id }, message: { channel: 'email', body: 'x', attachments: [{ id: f.id, name: 'x' }] } }); expect(steal.code).toBe(400); expect(steal.body.message).toMatch(/no longer there/);
    const m = await member(); const g = await file(); const ask = await post('/api/messaging/threads', { person: { object: 'member', id: m.id }, message: { channel: 'email', body: 'Our hours', attachments: [{ id: g.id, name: 'x' }] } }); expect(ask.code).toBe(400); expect(ask.body.message).toMatch(/hold no health or identity details/);
    expect((await start('member', m.id, { attachments: [{ id: g.id, name: 'x' }], filesChecked: true })).id).toBeTruthy(); expect((await post(`/api/messaging/threads/${id}/messages`, { channel: 'sms', body: 'x', attachments: [{ id: f.id, name: 'x' }] })).body.message).toMatch(/text cannot carry files/);
  });
  it('takes a message back in time, with its words, and the conversation stands as before', async () => {
    const c = await contact(); const { id } = await start('contact', c.id); await sender.deliverDue(50); await post('/api/messaging/dev/inbound', { channel: 'email', threadId: id, body: 'Which day?' }); const before = (await get(`/api/messaging/threads/${id}`)).thread; expect(before.waiting_since).toBeTruthy();
    const draft = (await act('save_message_draft', { thread_id: id, content: { body: 'Tuesday' } })).body; const sent = (await post(`/api/messaging/threads/${id}/messages`, { channel: 'email', doc: doc('Tuesday'), subject: 'Re: Visit', undo: true, draftId: draft.id })).body; expect(sent.outcome).toBe('queued'); expect(sent.undoUntil).toBeTruthy(); expect((await get(`/api/messaging/threads/${id}`)).drafts).toEqual([]);
    expect(await sentBy(() => sender.deliverDue(50))).toEqual([]); const back = await act('take_back_message', { message_id: sent.message.id }); expect(back.body.content).toMatchObject({ channel: 'email', body: 'Hello Tuesday', subject: 'Re: Visit' }); const now = await get(`/api/messaging/threads/${id}`);
    expect(now.thread).toMatchObject({ status: before.status, waiting_since: before.waiting_since, last_preview: before.last_preview, message_count: before.message_count }); expect(now.messages.some((x: any) => x.id === sent.message.id)).toBe(false);
    const again = (await post(`/api/messaging/threads/${id}/messages`, { channel: 'email', body: 'Tuesday', undo: true })).body; clock.setClockOffset(new Date('2026-12-23T20:01:00Z').getTime() - Date.now()); expect((await sentBy(() => sender.deliverDue(50))).filter((x) => x.to === c.email)).toHaveLength(1); expect((await act('take_back_message', { message_id: again.message.id })).code).toBe(400);
  });
  it('sends later, moves the time, and sends now', async () => {
    const c = await contact(); const r = await start('contact', c.id, { scheduledAt: '2026-12-24T18:00:00Z' }); const mid = r.result.message.id; expect(await sentBy(() => sender.deliverDue(50))).toHaveLength(0); expect((await act('reschedule_message', { message_id: mid, send_at: '2026-12-01T18:00:00Z' })).code).toBe(400);
    expect((await act('reschedule_message', { message_id: mid, send_at: '2026-12-26T18:00:00Z' })).code).toBe(200); expect((await get(`/api/messaging/threads/${r.id}`)).messages[0].scheduled_at).toBe('2026-12-26T18:00:00.000Z'); await act('reschedule_message', { message_id: mid, send_at: null }); expect(await sentBy(() => sender.deliverDue(50))).toHaveLength(1);
  });
  it('keeps drafts private until they are shared, and never lets two people overwrite each other', async () => {
    const c = await contact(); const { id } = await start('contact', c.id); const d = (await act('save_message_draft', { thread_id: id, content: { body: 'First words' } })).body; const mine = (await act('list_message_drafts', {})).body.drafts.find((x: any) => x.id === d.id); expect(mine).toMatchObject({ preview: 'First words', mine: true });
    expect((await act('save_message_draft', { id: d.id, content: { body: 'x' } }, other)).code).toBe(404); await db.query(`insert into msg_participant (agency_id, thread_id, kind, user_id, name, created_at) values ($1,$2,'staff',$3,'Casey',now())`, [agencyId, id, casey]);
    const shared = (await act('save_message_draft', { id: d.id, content: { body: 'First words' }, version: d.version, shared: true })).body; expect((await act('save_message_draft', { id: d.id, content: { body: 'By Casey' }, version: shared.version }, other)).code).toBe(200);
    const late = await act('save_message_draft', { id: d.id, content: { body: 'By Avery' }, version: shared.version }); expect(late.code).toBe(409); expect((await get(`/api/messaging/threads/${id}`)).drafts[0].content.body).toBe('By Casey');
  });
  it('forwards a partner’s email with its files, and a member’s only with a consent, which is logged', async () => {
    const c = await contact(); const to = await contact(); const { id } = await start('contact', c.id); await sender.deliverDue(50); const f = await file('plan.pdf', id); const { message_id: _ } = {} as any; void _;
    const inbound = (await post('/api/messaging/dev/inbound', { channel: 'email', threadId: id, subject: 'Re: Visit', body: 'See the plan' })).body.messageId; await db.query(`update msg_message set attachments = $2 where id = $1`, [inbound, JSON.stringify([{ id: f.id, name: 'plan.pdf' }])]); const state = (await get(`/api/messaging/threads/${id}`)).thread.status;
    const r = await act('forward_message', { message_id: inbound, to: { address: to.email }, body: 'For you', file_ids: [f.id] }); expect(r.body.outcome, JSON.stringify(r.body)).toBe('queued'); const [out] = await sentBy(() => sender.deliverDue(50)); expect(out!.to).toBe(to.email); expect(out!.body).toMatch(/For you[\s\S]*Forwarded message\nFrom: ZZTEST Partner[\s\S]*See the plan/); expect(out!.attachments).toHaveLength(1);
    expect((await get(`/api/messaging/threads/${id}`)).thread.status).toBe(state); expect((await get(`/api/messaging/threads/${id}`)).thread.last_preview).toBe(`Forwarded to ${to.first_name} ${to.last_name}`); expect((await act('forward_message', { message_id: inbound, to: { userId: casey } })).body.message).toMatch(/works here/);
    const m = await member(); const t = await start('member', m.id); const mid = t.result.message.id; expect((await act('forward_message', { message_id: mid, to: { address: to.email } })).body.message).toMatch(/Purpose is required/);
    const refused = await act('forward_message', { message_id: mid, to: { address: to.email }, purpose: 'other', categories: ['mental_health'] }); expect(refused.code).toBe(403); expect(refused.body.message).toMatch(/cannot be shared/); expect(await db.query(`select 1 from o_disclosure where member_id = $1`, [m.id])).toHaveLength(0);
  });
  it('keeps the subject of the email it answers, and names a new conversation after it', async () => {
    const c = await contact(); const { id } = await start('contact', c.id, { subject: 'Rides on Monday' }); const again = (await post(`/api/messaging/threads/${id}/messages`, { channel: 'email', body: 'And Tuesday?' })).body;
    expect(again.message.subject).toBe('Re: Rides on Monday'); expect((await get(`/api/messaging/threads/${id}`)).thread.subject).toBe('Rides on Monday');
  });
  it('puts an answer where it belongs: by its address, else by its subject', async () => {
    const c = await contact(); const a = await start('contact', c.id, { subject: 'Rides' }); const b = await start('contact', c.id, { subject: 'Beds' }); await sender.deliverDue(50); const svc = await import('../../src/modules/messaging/service.js'); const inn = (more: object) => svc.receiveInbound(agencyId, { channel: 'email', from: c.email, body: 'Yes', ...more });
    expect((await inn({ subject: 'RE: [Partner] Rides' })).threadId).toBe(a.id); expect((await inn({ subject: 'Fwd: Beds' })).threadId).toBe(b.id); expect((await inn({ subject: 'Changed', threadId: a.id })).threadId).toBe(a.id); expect([a.id, b.id]).not.toContain((await inn({ subject: 'A new thing' })).threadId);
    const from = await svc.receiveInbound(agencyId, { channel: 'email', from: 'colleague@elsewhere.test', senderName: 'Kim ZZTEST', body: 'I answer for them', threadId: a.id }); expect(from.threadId).toBe(a.id); expect((await get(`/api/messaging/threads/${a.id}`)).participants.some((x: any) => x.name === 'Kim ZZTEST')).toBe(true);
    const quiet = await svc.receiveInbound(agencyId, { channel: 'email', from: c.email, body: 'I am away', threadId: b.id, automatic: true }); expect(quiet.threadId).toBe(b.id);
  });
  it('reads an email that arrives: words, copies, files and warnings, and offers Reply all', async () => {
    const { env } = await import('../../src/env.js'); const { receiveEmail } = await import('../../src/modules/messaging/email-in.js'); const was = env.RESEND_API_KEY; env.RESEND_API_KEY = 'zz'; const c = await contact(); const two = await contact(); const stops: string[] = [];
    const mail = (more: object) => (async (u: string) => (u.includes('/attachments/') ? Response.json({ download_url: 'https://files.example.test/1' }) : u.startsWith('https://files') ? new Response('bytes') : Response.json({ from: `"Kim, RN" <${c.email.toUpperCase()}>`, to: [`hello@${slug}.test`], cc: [two.email, `hello@${slug}.test`], subject: 'Beds', html: '<p>One <b>bed</b></p><a href="https://evil.example.test">https://bank.example</a>', headers: {}, authentication: { spf: 'fail', dkim: 'fail', dmarc: 'fail' }, message_id: `<${c.id}@x>`, attachments: [{ id: 'f1', filename: 'list.pdf', content_type: 'application/pdf', size: 5 }, { id: 'f2', filename: 'run.exe', size: 5 }], ...more }))) as unknown as typeof fetch;
    const notice = { emailId: 'e1', from: c.email, to: [`hello@${slug}.test`], subject: 'Beds', messageId: null }; const options = (more: object) => ({ fetchImpl: mail(more), unsubscribe: async (_: string, a: string) => { stops.push(a); } });
    const r = await receiveEmail(notice, options({})); const t = await get(`/api/messaging/threads/${r!.threadId}`); const msg = t.messages.find((x: any) => x.id === r!.messageId);
    expect(msg.body).toMatch(/^One bed/); expect(msg.attachments.map((x: any) => x.name)).toEqual(['list.pdf']); expect(msg.meta.warnings.join(' ')).toMatch(/could not be checked.*link shows bank\.example.*run\.exe was not kept/s); expect(t.others).toEqual([expect.objectContaining({ object: 'contact', id: two.id, address: two.email })]);
    const saved = await act('save_message_file', { message_id: msg.id, file_id: msg.attachments[0].id }); expect(saved.code, JSON.stringify(saved.body)).toBe(200); const eml = await app.inject({ url: `/api/messaging/messages/${msg.id}/file`, headers }); expect(eml.body).toContain('Subject: Beds'); expect(eml.body).toContain(Buffer.from('bytes').toString('base64'));
    expect((await receiveEmail(notice, options({})))!.handled).toBe('duplicate'); await receiveEmail({ ...notice, emailId: 'e2' }, options({ html: null, text: ' Unsubscribe. ', message_id: '<u@x>' })); expect(stops).toEqual([c.email]); env.RESEND_API_KEY = was;
  });
  it('opens the unsubscribe page for a long address, and stops email to it', async () => {
    const { unsubscribeToken } = await import('../../src/modules/messaging/service.js');
    const address = `zz.${'long'.repeat(12)}.name@${slug}.example.test`; const url = `/api/messaging/unsubscribe/${unsubscribeToken(agencyId, address)}`;
    expect(url.length).toBeGreaterThan(150);
    expect((await app.inject({ url })).body).toContain('Stop email to this address');
    const done = await app.inject({ method: 'POST', url, headers: { 'content-type': 'application/x-www-form-urlencoded' }, payload: 'List-Unsubscribe=One-Click' }); expect(done.body, String(done.statusCode)).toContain('You are unsubscribed');
    expect(await db.query(`select 1 from msg_optout where agency_id = $1 and address = $2`, [agencyId, address])).toHaveLength(1);
  });
});
