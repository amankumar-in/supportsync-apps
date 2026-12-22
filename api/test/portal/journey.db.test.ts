// The member app over HTTP, as a member lives it: staff invite them, they set up with the link and their date of birth,
// sign in, see their to-dos, answer one, write to the care team, set how they want to be contacted, and ask for their
// records. A staff sign-in alone opens nothing here, another agency sees nothing, and a used link is dead.
// Every person is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('member app journey', () => {
  let app: Awaited<ReturnType<typeof import('../../src/app.js')['buildApp']>>;
  let db: typeof import('../../src/db/client.js');
  let staff: Record<string, string>; let outsider: Record<string, string>;
  let memberId = ''; let start = ''; let member: Record<string, string> = {};
  const slug = `zztest-portal-${Date.now()}`;
  const memberEmail = `mila@${slug}.test`;
  const call = (method: 'GET' | 'POST' | 'PUT', path: string, headers: Record<string, string>, payload?: unknown) => app.inject({ method, url: path, headers, ...(payload === undefined ? {} : { payload: payload as Record<string, unknown> }) });

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js');
    db = await import('../../src/db/client.js');
    const engine = await import('../../src/platform/engine.js');
    const { runMigrations } = await import('../../src/db/migrate.js');
    const { syncObjectTables } = await import('../../src/platform/ddl.js');
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js');
    const { systemCtx } = await import('../../src/modules/workflow/store.js');
    await runMigrations();
    await syncObjectTables();
    const { buildApp } = await import('../../src/app.js');
    app = await buildApp();
    const signIn = async (email: string, agencyId: string) => {
      const r = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', payload: { email, password: 'zztest-Password-1!' } });
      expect(r.statusCode).toBe(200);
      return { cookie: [r.headers['set-cookie']].flat().map((c) => String(c).split(';')[0]).join('; '), 'x-agency-id': agencyId };
    };
    const agency = await createAgency({ name: 'ZZTEST Portal Agency', slug, timezone: 'America/Los_Angeles' });
    await addUserToAgency({ agencyId: agency.id, roleId: agency.roles.agency_admin!, name: 'Avery Admin', email: `avery@${slug}.test`, password: 'zztest-Password-1!' });
    const other = await createAgency({ name: 'ZZTEST Other Agency', slug: `${slug}-b`, timezone: 'America/Los_Angeles' });
    await addUserToAgency({ agencyId: other.id, roleId: other.roles.agency_admin!, name: 'Olive Outsider', email: `olive@${slug}.test`, password: 'zztest-Password-1!' });
    staff = await signIn(`avery@${slug}.test`, agency.id);
    outsider = await signIn(`olive@${slug}.test`, other.id);
    const ctx = await systemCtx(agency.id);
    memberId = (await engine.createRecord(ctx, 'member', { first_name: 'Mila', last_name: 'Zztestportal', date_of_birth: '1988-08-08', email: memberEmail, phone: '8055550160' }, { system: true })).id;
  });
  afterAll(async () => { await app?.close(); });

  it('lets staff invite a member, and nobody else', async () => {
    expect((await call('GET', `/api/members/${memberId}/portal`, outsider)).statusCode).toBe(404);
    const before = (await call('GET', `/api/members/${memberId}/portal`, staff)).json();
    expect(before).toMatchObject({ member: { old_enough: true }, account: null });
    expect((await call('POST', `/api/members/${memberId}/portal/invites`, staff, { kind: 'assisted' })).json().message).toMatch(/how you checked this person’s identity/);
    const made = await call('POST', `/api/members/${memberId}/portal/invites`, staff, { kind: 'link', email: memberEmail, send: true });
    expect(made.statusCode).toBe(201);
    expect(made.json()).toMatchObject({ kind: 'link', emailed: true });
    start = made.json().path as string;
    expect(start).toMatch(/^\/my\/start\/[A-Za-z0-9_-]{30,}$/);
    // The email says an account is ready, with the link, and nothing about care.
    const [mail] = await db.query<{ to_address: string; body: string; subject: string }>(`select to_address, body, subject from outbox_message where kind = 'portal_invite' and member_id = $1`, [memberId]);
    expect(mail).toMatchObject({ to_address: memberEmail, subject: 'Set up your account with ZZTEST Portal Agency' });
    expect(mail!.body).toContain(start);
    expect(mail!.body).not.toMatch(/Mila|care plan|diagnos|Medi-Cal/i);
  });

  it('sets the account up only with the link, the right date of birth and the terms', async () => {
    const token = start.split('/').pop()!;
    expect((await call('GET', '/api/portal/invite/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', {})).json().message).toMatch(/expired/i);
    expect((await call('GET', `/api/portal/invite/${token}`, {})).json()).toMatchObject({ ok: true, kind: 'link', needs_date_of_birth: true, min_password: 12 });
    const body = { password: 'zztest-Member-Pass-1!', date_of_birth: '1988-08-08', accept_terms: true };
    expect((await call('POST', `/api/portal/invite/${token}`, {}, { ...body, accept_terms: false })).json().message).toMatch(/tick the box/);
    expect((await call('POST', `/api/portal/invite/${token}`, {}, { ...body, date_of_birth: '1988-08-09' })).json().message).toMatch(/does not match/);
    expect((await call('POST', `/api/portal/invite/${token}`, {}, { ...body, password: 'short' })).json().message).toMatch(/12 characters/);
    const done = await call('POST', `/api/portal/invite/${token}`, {}, body);
    expect(done.json()).toMatchObject({ ok: true, email: memberEmail });
    // The link works once.
    expect((await call('GET', `/api/portal/invite/${token}`, {})).json().message).toMatch(/expired/i);
    const r = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', payload: { email: memberEmail, password: 'zztest-Member-Pass-1!' } });
    expect(r.statusCode).toBe(200);
    member = { cookie: [r.headers['set-cookie']].flat().map((c) => String(c).split(';')[0]).join('; ') };
  });

  it('shows the member their own app and keeps staff sign-ins and the staff API apart', async () => {
    const me = (await call('GET', '/api/portal/me', member)).json();
    expect(me).toMatchObject({ signed_in: true, nothing: false, kind: 'member', agency: { name: 'ZZTEST Portal Agency' }, acting: { member_id: memberId, self: true } });
    // A staff sign-in has no member app account; a member's sign-in opens nothing in the staff API.
    expect((await call('GET', '/api/portal/me', staff)).statusCode).toBe(403);
    expect((await call('GET', `/api/o/member/${memberId}`, member)).statusCode).toBeGreaterThanOrEqual(400);
    expect((await call('GET', '/api/portal/home', {})).statusCode).toBe(401);
    const home = (await call('GET', '/api/portal/home', member)).json();
    expect(home).toMatchObject({ todos: [], toSign: [], unread: 0 });
  });

  it('carries a to-do, a message, contact choices and a records request between the member and staff', async () => {
    const todo = await call('POST', `/api/members/${memberId}/portal/todos`, staff, { kind: 'answer', title: 'Best day for a home visit', question: 'Which day next week works for a home visit?' });
    expect(todo.statusCode).toBe(201);
    const open = (await call('GET', '/api/portal/todos', member)).json().open as Array<{ id: string; title: string }>;
    expect(open.map((t) => t.title)).toEqual(['Best day for a home visit']);
    const answered = await call('POST', `/api/portal/todos/${open[0]!.id}/respond`, member, { text: 'Tuesday morning.' });
    expect(answered.statusCode).toBe(200);
    const overview = (await call('GET', `/api/members/${memberId}/portal`, staff)).json();
    expect(JSON.stringify(overview.todos)).toContain('Tuesday morning.');
    expect(overview.account).toMatchObject({ status: 'active', email: memberEmail });

    expect((await call('POST', '/api/portal/messages', member, { body: 'Can someone call me about my appointment?' })).statusCode).toBe(200);
    const thread = (await call('GET', `/api/members/${memberId}/portal/messages?thread=member`, staff)).json();
    expect(JSON.stringify(thread)).toContain('Can someone call me about my appointment?');
    expect((await call('POST', `/api/members/${memberId}/portal/messages`, staff, { thread: 'member', body: 'Yes, Casey will call you tomorrow morning.' })).statusCode).toBe(200);
    expect((await call('GET', '/api/portal/home', member)).json().unread).toBe(1);
    expect(JSON.stringify((await call('GET', '/api/portal/messages', member)).json())).toContain('Casey will call you tomorrow morning');
    await call('POST', '/api/portal/messages/read', member);
    expect((await call('GET', '/api/portal/home', member)).json().unread).toBe(0);

    // The member's own choices reach the member record staff see.
    expect((await call('PUT', '/api/portal/prefs', member, { texts: true, calls_voicemail: false })).statusCode).toBe(200);
    const [row] = await db.query<{ ok_text: boolean; ok_voicemail: boolean }>(`select ok_text, ok_voicemail from o_member where id = $1`, [memberId]);
    expect(row).toMatchObject({ ok_text: true, ok_voicemail: false });

    expect((await call('POST', '/api/portal/records-requests', member, { want: 'copies', format: 'electronic', note: 'My care plan and visit notes from this year.' })).statusCode).toBe(200);
    const [asked] = await db.query<{ id: string; request_note: string; requester: string; method: string; created_by: string | null }>(`select id, request_note, requester, method, created_by from o_records_request where member_id = $1`, [memberId]);
    expect(asked).toMatchObject({ request_note: 'My care plan and visit notes from this year.', requester: 'member', method: 'member_app' });
    // Finished with something left out: the member may ask, once, for another professional to look.
    expect((await call('POST', `/api/portal/records-requests/${asked!.id}/second-review`, member)).statusCode).toBe(400);
    await db.query(`update o_records_request set status = 'completed', some_withheld = true where id = $1`, [asked!.id]);
    expect((await call('GET', '/api/portal/records-requests', member)).json()).toMatchObject({ inspect_days: 5, copies_days: 15, requests: [{ stage: 'done', some_withheld: true, second_review: 'can_ask' }] });
    expect((await call('POST', `/api/portal/records-requests/${asked!.id}/second-review`, member)).statusCode).toBe(200);
    expect((await call('POST', `/api/portal/records-requests/${asked!.id}/second-review`, member)).statusCode).toBe(400);
    // What staff would see as the member, without changing anything.
    const preview = (await call('GET', `/api/members/${memberId}/portal/preview`, staff)).json();
    expect(preview).toMatchObject({ self: true, as: 'Mila Zztestportal' });
  });

  it('takes a grievance from the member, shows the result only once it is sent, and takes one appeal', async () => {
    expect((await call('POST', '/api/portal/grievances', member, { topic: 'staff_conduct', words: '' })).statusCode).toBe(400);
    const made = (await call('POST', '/api/portal/grievances', member, { topic: 'staff_conduct', words: 'ZZTEST nobody called me back.', urgent: true })).json();
    expect(made.number).toMatch(/^GRV-/);
    const [g] = await db.query<{ id: string; created_by: string | null; priority: string; care_manager_id: string | null }>(`select g.id, g.created_by, g.priority, m.care_manager_id from o_grievance g join o_member m on m.id = g.member_id where g.member_id = $1`, [memberId]);
    expect(g!.priority).toBe('expedited');
    // The care manager may be the person it is about, so the grievance is not recorded as theirs.
    if (g!.care_manager_id) expect(g!.created_by).not.toBe(g!.care_manager_id);
    const list = async () => (await call('GET', '/api/portal/grievances', member)).json().grievances as Array<Record<string, unknown>>;
    await db.query(`update o_grievance set status = 'resolved', outcome = 'substantiated', resolution = 'ZZTEST We changed the schedule.' where id = $1`, [g!.id]);
    expect((await list())[0]).toMatchObject({ stage: 'working', answer: null, can_appeal: false });
    await db.query(`update o_grievance set notified_on = received_on where id = $1`, [g!.id]);
    expect((await list())[0]).toMatchObject({ stage: 'answered', answer: 'ZZTEST We changed the schedule.', can_appeal: true });
    expect((await call('POST', `/api/portal/grievances/${g!.id}/appeal`, member, { words: 'ZZTEST It happened again.' })).statusCode).toBe(200);
    expect((await call('POST', `/api/portal/grievances/${g!.id}/appeal`, member, { words: 'ZZTEST Twice.' })).statusCode).toBe(400);
    expect((await list()).map((x) => x.appeal).sort()).toEqual([false, true]);
  });

  it('moves requests made before the register existed, once', async () => {
    const { adoptPortalRequests } = await import('../../src/modules/compliance/member-app.js');
    await db.query(`insert into portal_records_request (agency_id, member_id, entered_as, entered_name, want, requested_at, updated_at) select agency_id, id, 'member', 'Mila', 'inspect', '2026-12-01T18:00:00Z', '2026-12-01T18:00:00Z' from o_member where id = $1`, [memberId]);
    expect(await adoptPortalRequests()).toBeGreaterThanOrEqual(1);
    expect(await adoptPortalRequests()).toBe(0);
    const rows = await db.query<{ on: string }>(`select received_on::text as on from o_records_request where member_id = $1 and kind = 'inspect'`, [memberId]);
    expect(rows).toEqual([{ on: '2026-12-01' }]);
  });

  it('lets the member sign a document from the member app, as themselves', async () => {
    const { PDFDocument } = await import('pdf-lib');
    const pdf = await PDFDocument.create();
    pdf.addPage([612, 792]).drawText('Fictional agreement to take part. Not a real form.', { x: 60, y: 700, size: 14 });
    const boundary = '----zztestboundary';
    const file = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="object"\r\n\r\nmember\r\n--${boundary}\r\nContent-Disposition: form-data; name="record_id"\r\n\r\n${memberId}\r\n--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="agreement.pdf"\r\nContent-Type: application/pdf\r\n\r\n`),
      Buffer.from(await pdf.save()), Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const up = await app.inject({ method: 'POST', url: '/api/documents/upload', headers: { ...staff, 'content-type': `multipart/form-data; boundary=${boundary}` }, payload: file });
    expect(up.statusCode).toBeLessThan(300);
    const documentId = up.json().results[0].document.id as string;
    const made = await call('POST', '/api/esign/requests', staff, { document_id: documentId, title: 'Agreement to take part', member_id: memberId, signers: [{ kind: 'member', name: 'Mila Zztestportal', member_id: memberId, email: memberEmail }] });
    expect(made.statusCode).toBe(201);
    const requestId = (made.json().request?.id ?? made.json().id) as string;
    // Staff place the signature box (on the screen this is drawn on the page).
    expect((await call('PUT', `/api/esign/requests/${requestId}`, staff, { fields: [{ signer: 0, type: 'signature', page: 1, x: 0.1, y: 0.75, w: 0.35, h: 0.06 }] })).statusCode).toBe(200);
    // Nothing shows to the member until staff send it.
    expect((await call('GET', '/api/portal/sign', member)).json()).toEqual([]);
    const sent = await call('POST', `/api/esign/requests/${requestId}/send`, staff, {});
    expect(sent.statusCode, sent.body).toBe(200);
    const waiting = (await call('GET', '/api/portal/sign', member)).json() as Array<{ id: string; title: string; needs_staff: boolean }>;
    expect(waiting).toMatchObject([{ title: 'Agreement to take part', needs_staff: false }]);
    expect((await call('GET', '/api/portal/home', member)).json().toSign).toHaveLength(1);
    // Opening it from the app gives a one-time signing address for this signer only.
    const opened = (await call('POST', `/api/portal/sign/${waiting[0]!.id}/open`, member, {})).json() as { path: string };
    expect(opened.path).toMatch(/^\/my\/sign\/[A-Za-z0-9_-]{20,}$/);
    const token = opened.path.split('/').pop()!;
    let state = (await call('GET', `/api/public/sign/${token}`, {})).json() as { step: string; title?: string };
    // Signed in to the app, the member is not asked to prove who they are again; they agree to sign electronically first.
    expect(state).toMatchObject({ step: 'consent', title: 'Agreement to take part' });
    expect((await call('POST', `/api/public/sign/${token}/consent`, {}, { agree: true })).statusCode).toBe(200);
    state = (await call('GET', `/api/public/sign/${token}`, {})).json();
    expect(state.step).toBe('sign');
    // Signing is refused until the document itself has been opened.
    expect((await call('POST', `/api/public/sign/${token}/sign`, {}, { method: 'type', typed: 'Mila Zztestportal' })).json().message).toMatch(/read the document before signing/);
    expect((await call('GET', `/api/public/sign/${token}/document`, {})).statusCode).toBe(200);
    const signed = await call('POST', `/api/public/sign/${token}/sign`, {}, { method: 'type', typed: 'Mila Zztestportal' });
    expect(signed.statusCode, signed.body).toBe(200);
    expect((await call('GET', `/api/public/sign/${token}`, {})).json()).toMatchObject({ step: 'done', completed: true });
    expect((await call('GET', '/api/portal/sign', member)).json()).toEqual([]);
    const [request] = await db.query<{ status: string }>(`select status from o_signature_request where id = $1`, [requestId]);
    expect(request!.status).toBe('completed');
  });

  it('sends the state consent form for an electronic signature, and the consent is recorded when the member signs', async () => {
    const draft = { member_id: memberId, type: 'ascmi_ab133', criteria: { managed_care: true, bh_services: false, ji_prerelease: false }, choices: { SUD_PART2: 'No / Does not apply to me', HOUSING: 'Yes' }, contact_choice: 'No', signers: ['member'], signer_name: 'Mila Zztestportal' };
    // Nothing is pre-selected: a missing answer stops it before anything is sent.
    const incomplete = await call('POST', '/api/clinical/consents/for-signature', staff, { ...draft, choices: { HOUSING: 'Yes' } });
    expect(incomplete.statusCode).toBe(400);
    const sent = await call('POST', '/api/clinical/consents/for-signature', staff, draft);
    expect(sent.statusCode, sent.body).toBe(201);
    const { requestId } = sent.json() as { requestId: string };
    expect((await db.query(`select 1 from o_consent where member_id = $1 and deleted_at is null and type = 'ascmi_ab133'`, [memberId])).length).toBe(0);
    const waiting = (await call('GET', '/api/portal/sign', member)).json() as Array<{ id: string; title: string }>;
    expect(waiting.map((w) => w.title)).toContain('Consent to share information (DHCS 0303)');
    const mine = waiting.find((w) => w.title.startsWith('Consent to share'))!;
    const token = ((await call('POST', `/api/portal/sign/${mine.id}/open`, member, {})).json() as { path: string }).path.split('/').pop()!;
    expect((await call('POST', `/api/public/sign/${token}/consent`, {}, { agree: true })).statusCode).toBe(200);
    expect((await call('GET', `/api/public/sign/${token}/document`, {})).statusCode).toBe(200);
    const signed = await call('POST', `/api/public/sign/${token}/sign`, {}, { method: 'type', typed: 'Mila Zztestportal' });
    expect(signed.statusCode, signed.body).toBe(200);
    // The consent is on the member's record with the answers as sent, the request as its evidence, and nothing typed again.
    const [consent] = await db.query<{ method: string; signature_request_id: string; choices: Record<string, string>; contact_choice: string; signed_on: string | null }>(`select method, signature_request_id, choices, contact_choice, signed_on from o_consent where member_id = $1 and deleted_at is null and type = 'ascmi_ab133'`, [memberId]);
    expect(consent).toMatchObject({ method: 'electronic', signature_request_id: requestId, choices: draft.choices, contact_choice: 'No' });
    expect(consent!.signed_on).toBeTruthy();
  });

  it('lets the member say "I\'m here", ask for an appointment, and join a video visit, from the member app', async () => {
    const at = Date.now();
    const iso = (minutes: number) => new Date(at + minutes * 60_000).toISOString();
    const make = async (event: Record<string, unknown>) => (await call('POST', '/api/calendar/events', staff, { event: { kind: 'appointment', title: 'Visit', member_id: memberId, ...event }, override_reason: 'Test' })).json().event.id as string;
    const soon = await make({ start_at: iso(30), end_at: iso(60), location_type: 'site' });
    const later = await make({ start_at: iso(60 * 30), end_at: iso(60 * 31), location_type: 'site' });
    const video = await make({ start_at: iso(5), end_at: iso(35), location_type: 'telehealth' });
    const list = (await call('GET', '/api/portal/appointments', member)).json().upcoming as Array<{ id: string; can_check_in: boolean; video_here: boolean; arrived: boolean }>;
    const of = (id: string) => list.find((a) => a.id === id)!;
    // "I'm here" is offered only for an in-person visit that starts within the hour.
    expect([of(soon).can_check_in, of(later).can_check_in, of(video).can_check_in]).toEqual([true, false, false]);
    expect((await call('POST', `/api/portal/appointments/${later}/arrive`, member, {})).json().message).toMatch(/one hour before/);
    expect((await call('POST', `/api/portal/appointments/${soon}/arrive`, member, {})).json().message).toMatch(/We know you are here/);
    const [row] = await db.query<{ status: string; checked_in_at: Date | null }>(`select status, checked_in_at from o_calendar_event where id = $1`, [soon]);
    expect(row!.status).toBe('checked_in'); expect(row!.checked_in_at).toBeTruthy();
    // Staff are told someone arrived, with no name in the notification.
    const [note] = await db.query<{ title: string; body: string }>(`select title, body from notification where title = 'A member has arrived for an appointment' order by created_at desc limit 1`);
    expect(`${note!.title} ${note!.body}`).not.toMatch(/Mila|Zztestportal/);
    expect(((await call('GET', '/api/portal/appointments', member)).json().upcoming as Array<{ id: string; arrived: boolean }>).find((a) => a.id === soon)!.arrived).toBe(true);
    // Asking for an appointment makes one task for staff and puts nothing on the calendar.
    const before = Number((await db.query<{ n: string }>(`select count(*) as n from o_calendar_event where member_id = $1`, [memberId]))[0]!.n);
    expect((await call('POST', '/api/portal/appointment-requests', member, { reason: 'I need help with my housing papers', when: 'Mornings' })).json().message).toBe('Your care team will contact you to set a time.');
    expect(Number((await db.query<{ n: string }>(`select count(*) as n from o_calendar_event where member_id = $1`, [memberId]))[0]!.n)).toBe(before);
    expect(await db.query(`select 1 from o_task where member_id = $1 and subject = 'Member app: asked for an appointment'`, [memberId])).toHaveLength(1);
    // The video visit is joined from the app with no second sign-in: a seat that waits to be let in.
    expect(of(video).video_here).toBe(true);
    const seat = (await call('POST', `/api/portal/appointments/${video}/visit`, member, {})).json();
    expect(seat).toMatchObject({ role: 'member', name: 'Mila Zztestportal' });
    expect(seat.room).toMatch(/^[A-Za-z0-9_-]{12,}$/);
    expect((await call('POST', `/api/portal/appointments/${video}/visit`, staff, {})).statusCode).toBe(403);
  });

  it('makes one follow-up for a to-do that passes its due date, however often the check runs', async () => {
    const portal = await import('../../src/modules/portal/service.js');
    const late = (await call('POST', `/api/members/${memberId}/portal/todos`, staff, { kind: 'answer', title: 'Your new phone number', question: 'What is your new phone number?', due_on: '2020-01-02' })).json().id as string;
    const future = (await call('POST', `/api/members/${memberId}/portal/todos`, staff, { kind: 'answer', title: 'Later question', question: 'Anything else?', due_on: '2099-01-02' })).json().id as string;
    await portal.flagOverdueTodos(); await portal.flagOverdueTodos();
    const tasks = await db.query<{ subject: string; description: string }>(`select subject, description from o_task where source_key = $1`, [`todo_overdue:${late}`]);
    expect(tasks).toHaveLength(1);
    expect(tasks[0]!.subject).toBe('Member app to-do is overdue: Your new phone number');
    expect(tasks[0]!.description).toMatch(/Reason: overdue.*not a decline/s);
    expect(await db.query(`select 1 from o_task where source_key = $1`, [`todo_overdue:${future}`])).toHaveLength(0);
    // The to-do itself stays open: no reply is never turned into a decline.
    expect((await db.query<{ status: string }>(`select status from portal_todo where id = $1`, [late]))[0]!.status).toBe('open');
  });

  it('shows medications and shared results, and turns a refill request into one task', async () => {
    const engine = await import('../../src/platform/engine.js'); const { systemCtx } = await import('../../src/modules/workflow/store.js');
    const [a] = await db.query<{ agency_id: string }>(`select agency_id from o_member where id = $1`, [memberId]); const ctx = await systemCtx(a!.agency_id);
    const make = (object: string, data: Record<string, unknown>) => engine.createRecord(ctx, object, { member_id: memberId, ...data }, { system: true });
    const med = await make('medication', { name: 'Lisinopril', dose: '10 mg', route: 'by_mouth', frequency: 'Once a day', status: 'active', source: 'member', pharmacy: 'ZZTEST Pharmacy' });
    await make('medication', { name: 'Old medicine', status: 'stopped', source: 'member' });
    const waiting = await make('lab_result', { test_name: 'Lithium level', value: '0.8', flag: 'normal', entered_by: null }); const shared = await make('lab_result', { test_name: 'Hemoglobin A1c', value: '7.9', unit: '%', flag: 'high', entered_by: null });
    await db.query(`update o_lab_result set released_at = now(), member_comment = 'We will talk about it at your next visit.' where id = $1`, [shared.id]);
    expect((await call('GET', '/api/portal/home', member)).json().newResults).toBe(1);
    const seen = (await call('GET', '/api/portal/health', member)).json();
    expect(seen.medications).toMatchObject([{ name: 'Lisinopril', how_taken: 'By mouth', refill_asked_at: null }]);
    // A result nobody has shared is not there, and nothing says that one exists.
    expect(seen.results).toMatchObject([{ test: 'Hemoglobin A1c', is_new: true, comment: 'We will talk about it at your next visit.' }]); expect(JSON.stringify(seen)).not.toContain(waiting.id);
    expect((await call('GET', '/api/portal/home', member)).json().newResults).toBe(0);
    expect((await call('POST', `/api/portal/health/medications/${med.id}/refill`, member, { left: '3 days' })).statusCode).toBe(200);
    expect((await call('POST', `/api/portal/health/medications/${med.id}/refill`, member, {})).statusCode).toBe(409);
    const tasks = await db.query<{ subject: string; description: string }>(`select subject, description from o_task where member_id = $1 and source_key = $2`, [memberId, `med_refill:${med.id}:answer`]);
    expect(tasks).toHaveLength(1); expect(tasks[0]!.subject).not.toContain('Lisinopril'); expect(tasks[0]!.description).toContain('Amount left: 3 days');
    expect((await call('GET', '/api/portal/health', staff)).statusCode).toBe(403);
    expect((await call('GET', `/api/members/${memberId}/portal/preview`, staff)).json().health.results).toHaveLength(1);
  });

  it('ends access when staff take it back', async () => {
    expect((await call('POST', `/api/members/${memberId}/portal/revoke`, staff, { reason: 'Fictional: the member asked us to close it.' })).statusCode).toBe(200);
    // The member's sessions are ended, and the account no longer opens the app.
    expect([401, 403]).toContain((await call('GET', '/api/portal/me', member)).statusCode);
  });
});
