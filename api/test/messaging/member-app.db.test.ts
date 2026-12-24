// One store for secure messages: what staff send from the Inbox reaches the member app, what the member writes reaches the Inbox, a helper sees only their own,
// the member is told without content, and the messages of the older store are moved once. Every person is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('secure messages, one store', () => {
  let db: typeof import('../../src/db/client.js'); let store: typeof import('../../src/modules/messaging/member-app.js');
  let app: Awaited<ReturnType<typeof import('../../src/app.js')['buildApp']>>;
  let headers: Record<string, string>; let agencyId = ''; let memberId = ''; let contactId = ''; let threadId = ''; let helperAccount = '';
  let member: import('../../src/modules/messaging/member-app.js').AppPerson; let helper: typeof member;
  const call = (method: 'GET' | 'POST', path: string, payload?: unknown) => app.inject({ method, url: path, headers, ...(payload === undefined ? {} : { payload: payload as Record<string, unknown> }) });
  const account = async (values: { kind: 'member' | 'helper'; member_id: string | null }) => {
    const user = `zz-${values.kind}-${Date.now()}`;
    await db.queryAs('test', `insert into \"user\" (id, name, email, "emailVerified", "createdAt", "updatedAt") values ($1, 'ZZTEST', $1 || '@zztest.test', true, now(), now())`, [user]).catch(async () => db.queryAs('test', `insert into \"user\" (id, name, email, email_verified, created_at, updated_at) values ($1, 'ZZTEST', $1 || '@zztest.test', true, now(), now())`, [user]));
    return (await db.query<{ id: string }>(`insert into portal_account (agency_id, user_id, kind, member_id, status, lang, created_at) values ($1,$2,$3,$4,'active','en',now()) returning id`, [agencyId, user, values.kind, values.member_id]))[0]!.id;
  };

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js');
    db = await import('../../src/db/client.js');
    const { runMigrations } = await import('../../src/db/migrate.js'); const { syncObjectTables } = await import('../../src/platform/ddl.js');
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js');
    const { buildApp } = await import('../../src/app.js'); app = await buildApp();
    await runMigrations(); await syncObjectTables(); store = await import('../../src/modules/messaging/member-app.js');
    const slug = `zztest-onestore-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST One Store', slug }); agencyId = agency.id;
    await addUserToAgency({ agencyId, roleId: agency.roles.agency_admin!, name: 'Avery Admin', email: `avery@${slug}.test`, password: 'violet-Harbor-lamp-1!' });
    const r = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', payload: { email: `avery@${slug}.test`, password: 'violet-Harbor-lamp-1!' } });
    headers = { cookie: [r.headers['set-cookie']].flat().map((c) => String(c).split(';')[0]).join('; '), 'x-agency-id': agencyId };
    memberId = (await call('POST', '/api/o/member', { first_name: 'Rosa', last_name: 'ZZTEST', date_of_birth: '1980-02-02', phone: '8055550142', status: 'active' })).json().id;
    contactId = (await call('POST', '/api/o/member_contact', { member_id: memberId, first_name: 'Hugo', last_name: 'ZZTEST', may_receive_messages: true, may_discuss: true })).json().id;
    member = { object: 'member', id: memberId, memberId }; helper = { object: 'member_contact', id: contactId, memberId };
  }, 180_000);
  afterAll(async () => { await app?.close(); await db?.pool.end(); });

  it('refuses a secure message nobody could open, and leaves no conversation behind', async () => {
    const r = await call('POST', `/api/members/${memberId}/portal/messages`, { thread: 'member', body: 'Hello' });
    expect(r.statusCode).toBe(400); expect(r.json().message).toMatch(/member website access/);
    expect((await db.query(`select 1 from o_conversation where agency_id = $1 and deleted_at is null`, [agencyId])).length).toBe(0);
  });

  it('carries messages both ways between the Inbox and the member app', async () => {
    await account({ kind: 'member', member_id: memberId });
    const made = await call('POST', '/api/messaging/threads', { subject: 'Housing papers', person: { object: 'member', id: memberId }, message: { channel: 'secure', body: 'Please bring your lease.', promptBy: 'auto' } });
    expect(made.statusCode).toBeLessThan(300);
    threadId = (await db.query<{ id: string }>(`select id from o_conversation where agency_id = $1 and subject = 'Housing papers'`, [agencyId]))[0]!.id;
    expect((await store.appMessages(agencyId, member)).map((m) => m.body)).toEqual(['Please bring your lease.']);
    expect(await store.appUnread(agencyId, member)).toBe(1);
    await store.appMarkRead(agencyId, member); expect(await store.appUnread(agencyId, member)).toBe(0);
    // The answer lands in the same conversation, unread for staff.
    await store.fromApp(agencyId, member, 'I will bring it on Tuesday.');
    const seen = (await call('GET', `/api/members/${memberId}/portal/messages?thread=member`)).json().messages;
    expect(seen.map((m: { direction: string; conversation_id: string }) => [m.direction, m.conversation_id])).toEqual([['out', threadId], ['in', threadId]]);
    expect(seen[0].read_at).toBeTruthy();
    expect(await db.query(`select 1 from o_conversation where id = $1 and status = 'open' and waiting_since is not null`, [threadId])).toHaveLength(1);
  });

  it('shows both sides the same messages, two identical ones included, in the Inbox and on the member’s record', async () => {
    await store.fromApp(agencyId, member, 'Can I bring my son?'); await store.fromApp(agencyId, member, 'Can I bring my son?'); await call('POST', `/api/messaging/threads/${threadId}/messages`, { channel: 'secure', body: 'Yes.' });
    const phone = (await store.appMessages(agencyId, member)).map((m) => [m.id, m.body]); expect(phone.filter(([, b]) => b === 'Can I bring my son?')).toHaveLength(2);
    const inbox = (await call('GET', `/api/messaging/threads/${threadId}`)).json().messages.filter((m: { channel: string }) => m.channel === 'secure').map((m: { id: string; body: string }) => [m.id, m.body]);
    const record = (await call('GET', `/api/members/${memberId}/portal/messages?thread=member`)).json().messages.map((m: { id: string; body: string }) => [m.id, m.body]);
    expect(inbox).toEqual(phone); expect(record).toEqual(phone);
  });

  it('never shows an internal note, a text or a stopped message in the app', async () => {
    await call('POST', `/api/messaging/threads/${threadId}/messages`, { channel: 'note', body: 'Call the landlord first.' });
    await db.query(`insert into msg_message (agency_id, thread_id, direction, channel, author_name, recipient_participant_id, body, status, created_at) select $1, $2, 'out', 'secure', 'Avery', id, 'Stopped one', 'blocked', now() from msg_participant where thread_id = $2 and ref_id = $3`, [agencyId, threadId, memberId]);
    expect(JSON.stringify(await store.appMessages(agencyId, member))).not.toMatch(/landlord|Stopped/);
  });

  it('keeps a helper’s messages apart, and stops them when the access ends', async () => {
    expect((await call('POST', `/api/members/${memberId}/portal/messages`, { thread: `helper:${contactId}`, body: 'Hi Hugo' })).statusCode).toBe(400);
    helperAccount = await account({ kind: 'helper', member_id: null });
    await db.query(`insert into portal_grant (agency_id, member_id, contact_id, account_id, scopes, basis, approved_at, created_by, created_by_name, created_at, updated_at) values ($1,$2,$3,$4,'{messages}','member_choice',now(),'x','x',now(),now())`, [agencyId, memberId, contactId, helperAccount]);
    expect((await call('POST', `/api/members/${memberId}/portal/messages`, { thread: `helper:${contactId}`, body: 'Hi Hugo' })).statusCode).toBe(200);
    await store.fromApp(agencyId, helper, 'Hello, thank you.');
    expect((await store.appMessages(agencyId, helper)).map((m) => m.body)).toEqual(['Hi Hugo', 'Hello, thank you.']);
    expect(JSON.stringify(await store.appMessages(agencyId, member))).not.toMatch(/Hugo|thank you/);
    await db.query(`update portal_grant set revoked_at = now() where contact_id = $1`, [contactId]);
    expect((await call('POST', `/api/members/${memberId}/portal/messages`, { thread: `helper:${contactId}`, body: 'Again' })).statusCode).toBe(400);
  });

  it('says why nobody was told by text or email', async () => {
    const r = (await call('POST', `/api/messaging/threads/${threadId}/messages`, { channel: 'secure', body: 'One more thing.', promptBy: 'auto' })).json();
    expect(r.outcome).toBe('sent'); expect(r.noNotice.join(' ')).toMatch(/not agreed to texts/);
  });

  it('keeps messages with their reader when two conversations are merged', async () => {
    await call('POST', '/api/messaging/threads', { subject: 'Second', person: { object: 'member', id: memberId }, message: { channel: 'secure', body: 'From the second one.' } });
    const second = (await db.query<{ id: string }>(`select id from o_conversation where agency_id = $1 and subject = 'Second'`, [agencyId]))[0]!.id;
    const { mergeThreads } = await import('../../src/modules/messaging/service.js'); const { systemCtx } = await import('../../src/modules/workflow/store.js');
    await mergeThreads(await systemCtx(agencyId), threadId, [second]);
    expect((await store.appMessages(agencyId, member)).map((m) => m.body)).toContain('From the second one.');
  });

  it('follows the package: when Messaging ends, what is open can be answered and nothing new starts', async () => {
    const modules = (to: string | null, more: object = {}) => Object.fromEntries(['messaging', 'clinical', 'documents', 'billing', 'reports'].map((m) => [m, { on: true, ...(m === 'messaging' && to ? { to, ...more } : {}) }]));
    const pack = (to: string | null, more: object = {}) => db.query(`update agency set settings = jsonb_set(settings, '{entitlements}', $2::jsonb) where id = $1`, [agencyId, JSON.stringify({ modules: modules(to, more) })]);
    await db.query(`update portal_grant set revoked_at = null where contact_id = $1`, [contactId]); const wrote = await store.appMessages(agencyId, member);
    await pack('2026-01-31');
    // Readable, and the open conversation goes on in both directions.
    expect(await store.appMessages(agencyId, member)).toHaveLength(wrote.length); expect(await store.mayWrite(agencyId, member)).toBe(true); await store.fromApp(agencyId, member, 'Is the ride set?');
    expect((await call('POST', `/api/messaging/threads/${threadId}/messages`, { channel: 'secure', body: 'Yes, at 9.' })).json().outcome).toBe('sent');
    // With every conversation closed for a while, neither side starts a new one.
    await db.query(`update o_conversation set status = 'closed', closed_at = now() - interval '60 days' where agency_id = $1`, [agencyId]); const n = (await db.query(`select 1 from o_conversation where agency_id = $1`, [agencyId])).length;
    expect(await store.mayWrite(agencyId, member)).toBe(false); await expect(store.fromApp(agencyId, member, 'Hello?')).rejects.toThrow(/call your care team/);
    expect((await call('POST', `/api/members/${memberId}/portal/messages`, { thread: 'member', body: 'New one' })).statusCode).toBe(403); expect((await call('POST', '/api/messaging/threads', { subject: 'New', person: { object: 'member', id: memberId } })).statusCode).toBeGreaterThanOrEqual(400);
    expect((await db.query(`select 1 from o_conversation where agency_id = $1`, [agencyId])).length).toBe(n); expect((await store.appMessages(agencyId, member)).length).toBeGreaterThan(wrote.length);
    await pack(null); expect(await store.mayWrite(agencyId, member)).toBe(true);
  });

  it('holds what is waiting while a switch is off, and still sends what lets people sign in', async () => {
    const { deliverDue } = await import('../../src/modules/messaging/sender.js'); const { forgetSwitches } = await import('../../src/modules/platform-console/switches.js');
    const put = async (kind: string) => (await db.query<{ id: string }>(`insert into outbox_message (agency_id, channel, "to", to_address, subject, body, status, kind, created_at) values ($1,'email','zz@example.invalid','zz@example.invalid','S','B unsubscribe','queued',$2,'2020-01-01') returning id`, [agencyId, kind]))[0]!.id;
    const usual = await put('reminder'); const reset = await put('password_reset'); await db.query(`insert into pc_switch (key, agency_id, reason, on_at, on_by_name) values ('email', $1, 'ZZTEST check', now(), 'ZZTEST')`, [agencyId]); forgetSwitches();
    const state = async (id: string) => (await db.query<{ status: string; error: string | null }>(`select status, error from outbox_message where id = $1`, [id]))[0]!;
    await deliverDue(5); expect(await state(usual)).toMatchObject({ status: 'queued', error: 'Emails are paused: ZZTEST check' }); expect((await state(reset)).error ?? '').not.toMatch(/paused/);
    await db.query(`update pc_switch set off_at = now() where agency_id = $1`, [agencyId]); forgetSwitches(); await db.query(`update outbox_message set next_attempt_at = null where id = $1`, [usual]); await deliverDue(5); expect((await state(usual)).error ?? '').not.toMatch(/paused/);
  });

  it('moves the messages of the older store once, with their times and read marks', async () => {
    await db.query(`insert into portal_message (agency_id, member_id, thread, direction, author_name, body, read_at, created_at) values ($1,$2,'member','in','Rosa ZZTEST','An older question','2026-01-03','2026-01-02'), ($1,$2,'member','out','Avery Admin','An older answer',null,'2026-01-04'), ($1,$2,$3,'in','Hugo','Older from Hugo',null,'2026-01-05')`, [agencyId, memberId, `helper:${helperAccount}`]);
    await store.moveOldAppMessages(); await store.moveOldAppMessages();
    const all = await store.appMessages(agencyId, member);
    expect(all.slice(0, 2).map((m) => [m.body, m.direction])).toEqual([['An older question', 'in'], ['An older answer', 'out']]);
    expect(all.filter((m) => m.body === 'An older answer')).toHaveLength(1); expect(all[1]!.read_at).toBeNull();
    expect((await store.appMessages(agencyId, helper)).map((m) => m.body)).toContain('Older from Hugo');
    expect(JSON.stringify(all)).not.toContain('Older from Hugo');
  });
});
