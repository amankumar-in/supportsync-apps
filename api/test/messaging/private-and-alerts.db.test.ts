// Who reads a private inbox, who manages a team inbox, text alerts to staff, a planned text at a closed hour, and a connection that is lost.
// Nothing leaves this computer; every person is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL; const NOW = '2026-12-23T18:00:00Z';
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('private inboxes and alerts', () => {
  let db: typeof import('../../src/db/client.js'); let app: Awaited<ReturnType<typeof import('../../src/app.js')['buildApp']>>; let svc: typeof import('../../src/modules/messaging/service.js'); let clock: typeof import('../../src/lib/clock.js');
  let agencyId = ''; const slug = `zztest-private-${Date.now()}`; const password = 'violet-Harbor-lamp-1!'; const who: Record<string, { id: string; headers: Record<string, string> }> = {};
  const call = async (by: string, method: 'GET' | 'POST' | 'PATCH', path: string, payload?: unknown) => { const r = await app.inject({ method, url: path, headers: who[by]!.headers, ...(payload ? { payload: payload as object } : {}) }); return { code: r.statusCode, body: r.body ? r.json() : null }; };
  const act = (by: string, name: string, input: unknown) => call(by, 'POST', `/api/actions/${name}`, input);
  const setNow = (iso: string) => clock.setClockOffset(new Date(iso).getTime() - Date.now());

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    const { buildApp } = await import('../../src/app.js'); db = await import('../../src/db/client.js'); clock = await import('../../src/lib/clock.js'); svc = await import('../../src/modules/messaging/service.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables(); const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js');
    const agency = await createAgency({ name: 'ZZTEST Private Agency', slug, timezone: 'America/Los_Angeles' }); agencyId = agency.id; await db.query(`update agency set phone = '(805) 555-0100' where id = $1`, [agencyId]);
    for (const [key, role] of [['admin', 'agency_admin'], ['second', 'agency_admin'], ['owner', 'care_manager'], ['privacy', 'privacy_officer']] as const) {
      const email = `${key}@${slug}.test`; expect(agency.roles[role], role).toBeTruthy(); await addUserToAgency({ agencyId, roleId: agency.roles[role]!, name: `ZZTEST ${key}`, email, password });
    }
    app = await buildApp(); setNow(NOW);
    for (const key of ['admin', 'second', 'owner', 'privacy']) {
      const email = `${key}@${slug}.test`; const r = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', payload: { email, password } });
      const [u] = await db.queryAs('sign-in', `select id from "user" where email = $1`, [email]).catch(() => db.query(`select id from "user" where email = $1`, [email])) as any[];
      who[key] = { id: u.id, headers: { cookie: [r.headers['set-cookie']].flat().map((c) => String(c).split(';')[0]).join('; '), 'x-agency-id': agencyId } };
    }
  }, 180_000);
  afterAll(async () => { clock?.setClockOffset(0); await app?.close(); await db?.pool.end(); });

  const arrive = (from: string, privateTo: string | null) => svc.receiveInbound(agencyId, { channel: 'email', from, senderName: 'ZZTEST Sender', to: null, subject: 'ZZTEST private', body: 'ZZTEST words', privateTo } as any);

  it('hides a private inbox from an administrator until a second person approves, then opens it to read, logs it and ends', async () => {
    const got: any = await arrive(`one@${slug}.test`, who.owner!.id); const id = got.threadId ?? got.thread?.id; expect(id).toBeTruthy(); const open = (by: string) => call(by, 'GET', `/api/messaging/threads/${id}`);
    expect((await open('owner')).code).toBe(200); expect((await open('admin')).code).toBe(404); expect((await open('second')).code).toBe(404);
    const shared: any = await arrive(`one@${slug}.test`, null); expect(shared.threadId ?? shared.thread?.id).not.toBe(id);
    const asked = await act('admin', 'ask_private_inbox_access', { owner_id: who.owner!.id, reason: 'ZZTEST the owner is on leave', days: 1 }); expect(asked.code, JSON.stringify(asked.body)).toBe(200);
    expect((await open('admin')).code).toBe(404); expect((await act('admin', 'decide_private_inbox_access', { id: asked.body.id, approve: true })).code).toBe(403);
    const yes = await act('privacy', 'decide_private_inbox_access', { id: asked.body.id, approve: true }); expect(yes.code, JSON.stringify(yes.body)).toBe(200);
    expect((await open('admin')).code).toBe(200); expect((await open('second')).code).toBe(404); expect((await call('admin', 'PATCH', `/api/messaging/threads/${id}`, { status: 'closed' })).code).toBe(403);
    expect(await db.query(`select 1 from audit_log where agency_id = $1 and record_id = $2 and user_id = $3 and reason = 'ZZTEST the owner is on leave'`, [agencyId, id, who.admin!.id])).not.toHaveLength(0);
    await db.query(`update msg_private_access set ends_at = $2 where id = $1`, [asked.body.id, new Date('2026-12-23T17:59:00Z')]); expect((await open('admin')).code).toBe(404);
  });

  it('lets a role that manages an inbox change how it works, and nobody else', async () => {
    const q = await call('admin', 'POST', '/api/o/message_queue', { name: 'ZZTEST Front desk', assignment_method: 'manual', active: true, role_access: { care_manager: 'reply' } }); expect(q.code, JSON.stringify(q.body)).toBe(201);
    const change = () => act('owner', 'manage_team_inbox', { id: q.body.id, first_response_minutes: 45 }); expect((await change()).code).toBe(403);
    const boot = async () => (await call('owner', 'GET', '/api/messaging/bootstrap')).body.queues.find((x: any) => x.id === q.body.id); expect((await boot())?.manages).toBeFalsy();
    expect((await call('admin', 'PATCH', `/api/o/message_queue/${q.body.id}`, { role_access: { care_manager: 'manage' } })).code).toBe(200); const done = await change(); expect(done.code, JSON.stringify(done.body)).toBe(200);
    expect(await boot()).toMatchObject({ manages: true, first_response_minutes: 45 }); expect((await act('owner', 'manage_team_inbox', { id: q.body.id, member_ids: ['nobody'] })).code).toBe(400);
  });

  const texts = (kind: string) => db.query<{ body: string; to_address: string }>(`select body, to_address from outbox_message where agency_id = $1 and user_id = $2 and kind = $3 order by created_at`, [agencyId, who.owner!.id, kind]);
  it('texts staff only after the code of that phone, without a detail, once in ten minutes, and never after STOP', async () => {
    const { notify } = await import('../../src/modules/messaging/notify.js'); const tell = (urgent = false) => notify(agencyId, who.owner!.id, { event: 'message.assigned', kind: 'message', title: 'ZZTEST Maria waits', urgent });
    expect((await call('owner', 'PATCH', '/api/messaging/notification-preferences', { events: { 'message.assigned': { sms: true } } })).code).toBe(200); expect((await tell()).sms).toBe(false);
    expect((await act('owner', 'send_alert_phone_code', { phone: '12' })).code).toBe(400); const sent = await act('owner', 'send_alert_phone_code', { phone: '(805) 555-0142' }); expect(sent.code, JSON.stringify(sent.body)).toBe(200); expect(JSON.stringify(sent.body)).not.toMatch(/\b\d{6}\b/);
    const code = /code is (\d{6})/.exec((await texts('staff_code'))[0]!.body)![1]!; expect((await act('owner', 'confirm_alert_phone', { code: code === '000000' ? '000001' : '000000' })).code).toBe(400); expect((await tell()).sms).toBe(false);
    expect((await act('owner', 'confirm_alert_phone', { code })).code).toBe(200); expect((await tell()).sms).toBe(true); expect((await tell()).sms).toBe(false); const [one] = await texts('staff_alert'); expect(one!.body).not.toContain('Maria'); expect(one!.to_address).toBe('+18055550142');
    setNow('2026-12-23T18:11:00Z'); await db.query(`insert into msg_optout (agency_id, channel, address, opted_out_at) values ($1,'sms','+18055550142',$2)`, [agencyId, NOW]); expect((await tell(true)).sms).toBe(false); await db.query(`delete from msg_optout where agency_id = $1`, [agencyId]);
    // Quiet hours of the person hold it; an urgent one passes only while the agency allows that.
    await call('owner', 'PATCH', '/api/messaging/notification-preferences', { quietStart: '08:00', quietEnd: '17:00' }); expect((await tell()).sms).toBe(false); const off = await call('admin', 'PATCH', '/api/messaging/settings', { urgentThroughQuiet: false }); expect(off.code, JSON.stringify(off.body)).toBe(200);
    expect((await tell(true)).sms).toBe(false); await call('admin', 'PATCH', '/api/messaging/settings', { urgentThroughQuiet: true }); expect((await tell(true)).sms).toBe(true); setNow(NOW);
  });

  it('stops trying a code after five wrong ones', async () => {
    await act('owner', 'send_alert_phone_code', { phone: '(805) 555-0143' }); const code = /code is (\d{6})/.exec((await texts('staff_code')).at(-1)!.body)![1]!; const wrong = code === '000000' ? '000001' : '000000';
    for (let i = 0; i < 5; i += 1) expect((await act('owner', 'confirm_alert_phone', { code: wrong })).code).toBe(400);
    expect((await act('owner', 'confirm_alert_phone', { code })).code).toBe(400);
  });

  it('tells administrators once about a lost connection, names it in the inbox, and is silent about one that never worked', async () => {
    const { connectionIs, droppedConnections } = await import('../../src/modules/messaging/connections.js'); const heard = () => db.query(`select 1 from notification where agency_id = $1 and event = 'message.connection' and user_id = $2`, [agencyId, who.admin!.id]);
    await connectionIs(agencyId, 'sms', 'Texting', false, 'ZZTEST'); expect(await droppedConnections(agencyId)).toHaveLength(0); expect(await heard()).toHaveLength(0);
    await connectionIs(agencyId, 'sms', 'Texting', true); await connectionIs(agencyId, 'sms', 'Texting', false, 'ZZTEST keys'); await connectionIs(agencyId, 'sms', 'Texting', false, 'ZZTEST keys'); expect(await heard()).toHaveLength(1);
    expect((await call('owner', 'GET', '/api/messaging/bootstrap')).body.dropped).toMatchObject([{ channel: 'sms', name: 'Texting' }]); expect((await act('owner', 'reconnect_channel', { channel: 'sms' })).code).toBe(403);
    const tried = await act('admin', 'reconnect_channel', { channel: 'sms' }); expect(tried.body.connected).toBe(false); await connectionIs(agencyId, 'sms', 'Texting', true); expect(await droppedConnections(agencyId)).toHaveLength(0);
  });

  it('does not send a planned text later by itself when its hour has closed, unless its template says so', async () => {
    const { deliverDue } = await import('../../src/modules/messaging/sender.js'); const ctx = await (await import('../../src/modules/workflow/store.js')).systemCtx(agencyId); const engine = await import('../../src/platform/engine.js');
    const plan = async (n: number, next_allowed: boolean) => {
      const m = await engine.createRecord(ctx, 'member', { first_name: 'ZZTEST', last_name: `Planned ${n}`, date_of_birth: '1980-02-02', status: 'active', phone: `+1805555${4000 + n}`, ok_text: true }, { system: true });
      await db.query(`insert into msg_address (agency_id, channel, address, person_object, person_id, verified_at, created_at) values ($1,'sms',$2,'member',$3,$4,$4)`, [agencyId, `+1805555${4000 + n}`, m.id, NOW]);
      const t = await engine.createRecord(ctx, 'message_template', { name: `ZZTEST Planned ${n}`, channel: 'sms', purpose: 'operational', body: 'Please call us about your visit.', language: 'english', approved: true, active: true, next_allowed }, { system: true });
      const r = await call('admin', 'POST', '/api/messaging/threads', { person: { object: 'member', id: m.id }, message: { channel: 'sms', templateId: t.id, body: 'Please call us about your visit.', scheduledAt: '2026-12-24T02:30:00Z' } }); expect(r.code, JSON.stringify(r.body)).toBeLessThan(300);
      const [row] = await db.query<{ id: string }>(`select id from outbox_message where agency_id = $1 and member_id = $2`, [agencyId, m.id]); expect(row, JSON.stringify(r.body)).toBeTruthy(); return row!.id;
    };
    setNow(NOW); const stop = await plan(1, false); const wait = await plan(2, true); setNow('2026-12-24T06:00:00Z'); await deliverDue(50); await deliverDue(50);
    const of = async (id: string) => (await db.query<{ status: string; error: string | null; scheduled_at: Date }>(`select status, error, scheduled_at from outbox_message where id = $1`, [id]))[0]!;
    expect(await of(stop)).toMatchObject({ status: 'blocked' }); expect((await of(stop)).error).toMatch(/not sent later by itself/); const later = await of(wait); expect(later.status).toBe('queued'); expect(new Date(later.scheduled_at) > new Date('2026-12-24T06:00:00Z')).toBe(true); setNow(NOW);
  });

  it('keeps a picture in the words only when it is a picture file of the message, and names it for the mailbox', async () => {
    const r = await import('../../src/modules/messaging/rich-text.js'); const id = '11111111-2222-4333-8444-555555555555'; const doc = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Map' }] }, { type: 'image', attrs: { file: id, alt: 'The "door"', src: 'https://evil.test/x.png' } }, { type: 'image', attrs: { file: 'https://evil.test/x.png' } }] };
    const clean = r.cleanDoc(doc)!; expect(clean.content.filter((n) => n.type === 'image')).toEqual([{ type: 'image', attrs: { file: id, alt: 'The "door"' } }]);
    expect(r.withPictures(clean, [{ id, mime: 'application/pdf' }])!.content.some((n) => n.type === 'image')).toBe(false); const kept = r.withPictures(clean, [{ id, mime: 'image/png' }])!; expect(r.docText(kept)).toContain('[Picture: The "door"]');
  });
});
