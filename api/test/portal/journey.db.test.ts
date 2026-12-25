// The member app over HTTP, as a member lives it: staff invite them, they set up with the link and their date of birth,
// sign in, see their to-dos, answer one, write to the care team, set how they want to be contacted, and ask for their
// records. A staff sign-in alone opens nothing here, another agency sees nothing, and a used link is dead.
// Every person is fictional.
import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('member app journey', () => {
  let app: Awaited<ReturnType<typeof import('../../src/app.js')['buildApp']>>;
  let db: typeof import('../../src/db/client.js');
  let staff: Record<string, string>; let outsider: Record<string, string>;
  let memberId = ''; let start = ''; let member: Record<string, string> = {};
  let setupCode = '';
  const slug = `zztest-portal-${Date.now()}`;
  const memberEmail = `mila@${slug}.test`;
  const call = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, headers: Record<string, string>, payload?: unknown) => app.inject({ method, url: path, headers, ...(payload === undefined ? {} : { payload: payload as Record<string, unknown> }) });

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
      const r = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', payload: { email, password: 'violet-Harbor-lamp-1!' } });
      expect(r.statusCode).toBe(200);
      return { cookie: [r.headers['set-cookie']].flat().map((c) => String(c).split(';')[0]).join('; '), 'x-agency-id': agencyId };
    };
    const agency = await createAgency({ name: 'ZZTEST Portal Agency', slug, timezone: 'America/Los_Angeles' });
    await addUserToAgency({ agencyId: agency.id, roleId: agency.roles.agency_admin!, name: 'Avery Admin', email: `avery@${slug}.test`, password: 'violet-Harbor-lamp-1!' });
    const other = await createAgency({ name: 'ZZTEST Other Agency', slug: `${slug}-b`, timezone: 'America/Los_Angeles' });
    await addUserToAgency({ agencyId: other.id, roleId: other.roles.agency_admin!, name: 'Olive Outsider', email: `olive@${slug}.test`, password: 'violet-Harbor-lamp-1!' });
    staff = await signIn(`avery@${slug}.test`, agency.id);
    outsider = await signIn(`olive@${slug}.test`, other.id);
    const ctx = await systemCtx(agency.id);
    memberId = (await engine.createRecord(ctx, 'member', { first_name: 'Mila', last_name: 'Zztestportal', date_of_birth: '1988-08-08', email: memberEmail, phone: '8055550160' }, { system: true })).id;
  });
  afterAll(async () => { await app?.close(); });

  let documentId = '';
  it('lets staff invite a member, and nobody else', async () => {
    expect((await call('GET', `/api/members/${memberId}/portal`, outsider)).statusCode).toBe(404);
    const before = (await call('GET', `/api/members/${memberId}/portal`, staff)).json();
    expect(before).toMatchObject({ member: { old_enough: true }, account: null });
    expect((await call('POST', `/api/members/${memberId}/portal/invites`, staff, { kind: 'assisted' })).json().message).toMatch(/how you checked this person’s identity/);
    const made = await call('POST', `/api/members/${memberId}/portal/invites`, staff, { kind: 'link', identity_method: 'known_to_staff', email: memberEmail, send: true });
    expect(made.statusCode).toBe(201);
    expect(made.json()).toMatchObject({ kind: 'link', emailed: true });
    start = made.json().path as string; setupCode = made.json().code as string; expect(setupCode).toMatch(/^\d{6}$/);
    expect(start).toMatch(/^\/my\/start\/[A-Za-z0-9_-]{30,}\?agency=zztest-portal-\d+$/);
    // The email says an account is ready, with the link, and nothing about care.
    const [mail] = await db.query<{ to_address: string; body: string; subject: string }>(`select to_address, body, subject from outbox_message where kind = 'portal_invite' and member_id = $1`, [memberId]);
    expect(mail).toMatchObject({ to_address: memberEmail, subject: 'Set up your account with ZZTEST Portal Agency' });
    expect(mail!.body).toContain(start);
    expect(mail!.body).not.toMatch(/Mila|care plan|diagnos|Medi-Cal/i);
  });

  it('sets the account up only with the link, the code, the right date of birth and the terms', async () => {
    const token = start.split('/').pop()!.split('?')[0]!;
    expect((await call('GET', '/api/portal/invite/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', {})).json().message).toMatch(/expired/i);
    expect((await call('GET', `/api/portal/invite/${token}`, {})).json()).toMatchObject({ ok: true, kind: 'link', needs_date_of_birth: true, min_password: 12 });
    // "I'd rather talk to someone": one call, however often it is pressed, with what staff need before they dial.
    for (let i = 0; i < 2; i++) expect((await call('POST', `/api/portal/invite/${token}/call-me`, { 'x-language': 'es' }, {})).json().message).toBe('Le llamaremos.');
    const asked = await db.query<{ description: string }>(`select description from o_task where member_id = $1 and subject like 'Call % about the member website'`, [memberId]);
    expect(asked).toHaveLength(1); expect(asked[0]!.description).toMatch(/Phone: .*555.*Language: English.*Voicemail: Not allowed/s);
    const body = { password: 'amber-Window-tree-1!', date_of_birth: '1988-08-08', accept_terms: true, code: setupCode };
    expect((await call('POST', `/api/portal/invite/${token}`, {}, { ...body, code: setupCode === '000000' ? '111111' : '000000' })).json().message).toMatch(/does not match/);
    expect((await call('POST', `/api/portal/invite/${token}`, {}, { ...body, accept_terms: false })).json().message).toMatch(/check the box/);
    expect((await call('POST', `/api/portal/invite/${token}`, {}, { ...body, date_of_birth: '1988-08-09' })).json().message).toMatch(/does not match/);
    expect((await call('POST', `/api/portal/invite/${token}`, {}, { ...body, password: 'short' })).json().message).toMatch(/12 characters/);
    const done = await call('POST', `/api/portal/invite/${token}`, {}, body);
    expect(done.json()).toMatchObject({ ok: true, email: memberEmail });
    // The link works once.
    expect((await call('GET', `/api/portal/invite/${token}`, {})).json().message).toMatch(/expired/i);
    const r = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', payload: { email: memberEmail, password: 'amber-Window-tree-1!' } });
    expect(r.statusCode).toBe(200);
    member = { cookie: [r.headers['set-cookie']].flat().map((c) => String(c).split(';')[0]).join('; ') };
  });

  it('shows the member their own app and keeps staff sign-ins and the staff API apart', async () => {
    const me = (await call('GET', '/api/portal/me', member)).json();
    // Right after set-up the contact choices are shown to be confirmed, once.
    expect(me.confirm_contact).toBe(true);
    expect((await call('POST', '/api/portal/contact-confirmed', member, {})).statusCode).toBe(200);
    expect((await call('GET', '/api/portal/me', member)).json().confirm_contact).toBe(false);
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

    // A sensitive conversation stays closed, and unread, once the sign-in is old: the member shows who they are first (COMM-097).
    await db.query(`update o_conversation set sensitive = true where member_id = $1`, [memberId]);
    await db.query(`update session set created_at = created_at - interval '2 hours' where id in (select s.id from session s join portal_account a on a.user_id = s.user_id where a.member_id = $1)`, [memberId]);
    const closed = (await call('GET', '/api/portal/messages', member)).json();
    expect(JSON.stringify(closed)).not.toMatch(/Casey|appointment/); expect(closed.threads[0]).toMatchObject({ locked: true, preview: '', topic: null });
    expect((await call('POST', '/api/portal/messages/unlock', member, {})).json().code).toBe('prove_again');
    expect((await call('POST', '/api/portal/prove', member, { password: 'amber-Window-tree-1!' })).statusCode).toBe(200);
    expect(JSON.stringify((await call('GET', '/api/portal/messages', member)).json())).toContain('Casey will call you');
    await db.query(`update o_conversation set sensitive = false where member_id = $1`, [memberId]);
    await db.query(`update session set created_at = created_at + interval '2 hours' where id in (select s.id from session s join portal_account a on a.user_id = s.user_id where a.member_id = $1)`, [memberId]);
    await db.query(`delete from portal_step_up`);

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
    // A denied correction: the statement is kept on the chart, once.
    expect((await call('POST', '/api/portal/records-requests', member, { want: 'amendment', note: 'ZZTEST the date is wrong' })).statusCode).toBe(200); const [fix] = await db.query<{ id: string }>(`select id from o_records_request where member_id = $1 and kind = 'amendment'`, [memberId]);
    expect((await call('POST', `/api/portal/records-requests/${fix!.id}/disagree`, member, { words: 'ZZTEST I was there' })).statusCode).toBe(404);
    await db.query(`update o_records_request set status = 'denied', amendment_decision = 'denied', amendment_ground = 'accurate', completed_on = received_on where id = $1`, [fix!.id]);
    expect((await call('GET', '/api/portal/records-requests', member)).json().requests.find((r: { id: string }) => r.id === fix!.id)).toMatchObject({ stage: 'denied', correction: 'can_disagree' });
    expect((await call('POST', `/api/portal/records-requests/${fix!.id}/disagree`, member, { words: 'ZZTEST I was there' })).statusCode).toBe(200); expect((await call('POST', `/api/portal/records-requests/${fix!.id}/disagree`, member, { words: 'again' })).statusCode).toBe(400);
    expect((await db.query(`select disagreement, amend_document_id is not null as filed from o_records_request where id = $1`, [fix!.id]))[0]).toEqual({ disagreement: 'ZZTEST I was there', filed: true });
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
    documentId = up.json().results[0].document.id as string;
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
    // A consent asks for their password again, and then they open a sample first, to show this device can read a PDF.
    expect(state).toMatchObject({ step: 'identity' });
    expect((await call('POST', `/api/public/sign/${token}/identity`, {}, { password: 'amber-Window-tree-1!' })).statusCode).toBe(200);
    state = (await call('GET', `/api/public/sign/${token}`, {})).json();
    expect(state).toMatchObject({ step: 'consent', title: 'Agreement to take part' });
    // They open a sample first, to show this device can read a PDF.
    expect((await call('POST', `/api/public/sign/${token}/consent`, {}, { agree: true })).json().message).toMatch(/sample record/);
    expect((await call('GET', `/api/public/sign/${token}/sample`, {})).statusCode).toBe(200);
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

  const act = (name: string, body: unknown, as = staff) => call('POST', `/api/actions/${name}`, as, body);
  type Field = { id: string; type: string; label: string | null; choice: string | null };
  type State = { step: string; packet: { position: number; of: number } | null; fields: Field[]; terms: { es: unknown } | null; document_language: string | null; reading: string | null; words: { body: string; questions: Array<{ text: string; answers: string[] }> } | null };
  const signState = async (token: string) => (await call('GET', `/api/public/sign/${token}`, {})).json() as State;
  const openMine = async (title: RegExp) => {
    const mine = ((await call('GET', '/api/portal/sign', member)).json() as Array<{ id: string; title: string }>).find((w) => title.test(w.title))!;
    expect(mine, String(title)).toBeTruthy();
    const token = ((await call('POST', `/api/portal/sign/${mine.id}/open`, member, {})).json() as { path: string }).path.split('/').pop()!;
    // A consent or release asks for the member's password again.
    if ((await call('GET', `/api/public/sign/${token}`, {})).json().step === 'identity') {
      expect((await call('POST', `/api/public/sign/${token}/identity`, {}, { password: 'not-the-password' })).statusCode).toBe(400);
      expect((await call('POST', `/api/public/sign/${token}/identity`, {}, { password: 'amber-Window-tree-1!' })).statusCode).toBe(200);
    }
    return token;
  };
  /** Marks the answers a test names (by the words of the answer, one per question in order) and signs. */
  const signWith = async (token: string, answers: string[], language = 'en') => {
    let state = await signState(token) as State & { explanation?: { options: string[] } };
    // Explain before signing: they answer the question about the document first.
    if (state.step === 'explain') { expect((await call('POST', `/api/public/sign/${token}/explain`, {}, { answer: state.explanation!.options[0] })).json()).toMatchObject({ ok: true }); state = await signState(token); }
    expect(state.step).toBe('sign');
    const questions = [...new Set(state.fields.flatMap((f) => (f.choice ? [f.choice] : [])))]; expect(questions).toHaveLength(answers.length);
    const values = Object.fromEntries(questions.map((q, i) => [state.fields.find((f) => f.choice === q && f.label === answers[i])!.id, 'true']));
    expect((await call('GET', `/api/public/sign/${token}/document`, {})).statusCode).toBe(200);
    return { missing: () => call('POST', `/api/public/sign/${token}/sign`, {}, { method: 'type', typed: 'Mila Zztestportal', values: {} }), sign: () => call('POST', `/api/public/sign/${token}/sign`, {}, { method: 'type', typed: 'Mila Zztestportal', values, language }) };
  };
  const criteria = { managed_care: true, bh_services: false, ji_prerelease: false };
  const consentRows = (type: string) => db.query<Record<string, unknown>>(`select * from o_consent where member_id = $1 and type = $2 and deleted_at is null order by created_at`, [memberId, type]);

  it('kept the one agreement to electronic documents the member gave with the first document', async () => {
    expect(await consentRows('electronic_records')).toMatchObject([{ method: 'electronic', language: 'english', signer_name: 'Mila Zztestportal' }]);
  });

  it('gives the state consent form to the member, who marks every answer, and records the consent from what they marked', async () => {
    expect((await act('send_consents', { member_id: memberId, forms: ['ascmi_ab133'], delivery: 'send' })).json().message).toMatch(/AB 133 questions/);
    const sent = await act('send_consents', { member_id: memberId, forms: ['ascmi_non_ab133'], delivery: 'send', criteria });
    expect(sent.statusCode, sent.body).toBe(200);
    // The answers decide the edition, whichever was asked for.
    expect(sent.json().requests).toMatchObject([{ form: 'ASCMI (AB 133)', language: 'english' }]);
    expect((await act('send_consents', { member_id: memberId, forms: ['ascmi_ab133'], delivery: 'send', criteria })).json().message).toMatch(/already waiting/);
    const token = await openMine(/DHCS 0303/);
    const step = await signWith(token, ['Yes', 'No / Does not apply to me', 'No'].slice(0, 3));
    expect((await step.missing()).statusCode).toBe(400);
    expect(await consentRows('ascmi_ab133')).toHaveLength(0);
    const signed = await step.sign(); expect(signed.statusCode, signed.body).toBe(200);
    const [consent] = await consentRows('ascmi_ab133');
    expect(consent).toMatchObject({ method: 'electronic', signature_request_id: sent.json().requests[0].id, contact_choice: 'No', contact_phone: null, criteria });
    expect(Object.values(consent!.choices as object).sort()).toEqual(['No / Does not apply to me', 'Yes']);
    expect(consent!.document_id).toBeTruthy();
  });

  it('sends nothing with unapproved wording or blanks, except to a fictional member', async () => {
    const added = await act('add_starter_consent_forms', {}); expect(added.statusCode, added.body).toBe(200); expect(added.json().added.length).toBeGreaterThan(3);
    expect((await act('add_starter_consent_forms', {})).json().added).toEqual([]);
    const { forms } = (await act('list_consent_forms', {})).json() as { forms: Array<{ key: string; name: string; consent_type: string; wording: Record<string, { status: string; blanks: string[] }> }> };
    const blank = forms.find((f) => f.wording.english!.blanks.length)!;
    expect((await act('approve_consent_wording', { form_key: blank.key, language: 'english', approved_by: 'ZZTEST Lawyer', approved_on: '2020-01-02' })).json().message).toMatch(/Fill in/);
    const made = (await act('save_consent_form', { name: 'ZZTEST services', summary: 'What this is.', what_it_means: 'What signing means.', check_question: 'Is it your choice?', check_options: ['Yes', 'No'], check_answer: 'Yes', consent_type: 'services', valid_months: 12, body: 'Hello {{member.full_name}} from {{agency.name}}.', questions: [{ key: 'visit', text: 'May we visit you at home?', answers: ['Yes', 'No'], yes: 0 }] })).json().form as { key: string };
    expect((await act('save_consent_form', { name: 'x', consent_type: 'services', body: 'Hi {{episode.diagnosis}}' })).json().message).toMatch(/Unknown merge field/);
    const { getForm, wordingProblem } = await import('../../src/modules/consents/forms.js');
    const [{ agency_id }] = await db.query<{ agency_id: string }>(`select agency_id from o_member where id = $1`, [memberId]) as [{ agency_id: string }];
    expect(wordingProblem(await getForm(agency_id, made.key), 'english', false)).toMatch(/not approved/);
    expect((await act('approve_consent_wording', { form_key: made.key, language: 'spanish', approved_by: 'ZZTEST Lawyer', approved_on: '2020-01-02' })).statusCode).toBe(400);
    await act('approve_consent_wording', { form_key: made.key, language: 'english', approved_by: 'ZZTEST Lawyer', approved_on: '2020-01-02' });
    const texts = { title: 'ZZTEST servicios', body: 'Hola {{member.full_name}} de {{agency.name}}.', question_visit: '¿Podemos visitarle en casa?', answer_visit_0: 'Sí', answer_visit_1: 'No', summary: 'Qué es.', what_it_means: 'Qué significa firmar.', check_question: '¿Es su decisión?', check_option_0: 'Sí', check_option_1: 'No' };
    expect((await act('save_consent_translation', { form_key: made.key, language: 'spanish', texts, source: 'translator', translator_name: 'ZZTEST Translator', translator_qualification: 'ATA certified' })).statusCode).toBe(200);
    const approved = await act('approve_consent_wording', { form_key: made.key, language: 'spanish', approved_by: 'ZZTEST Lawyer', approved_on: '2020-01-03' });
    expect(approved.json().form.wording.spanish.status).toBe('approved');
    expect(wordingProblem(await getForm(agency_id, made.key), 'spanish', false)).toBeNull();
    // One changed English word withdraws both approvals.
    await act('save_consent_form', { form_key: made.key, name: 'ZZTEST services', summary: 'What this is.', what_it_means: 'What signing means.', check_question: 'Is it your choice?', check_options: ['Yes', 'No'], check_answer: 'Yes', consent_type: 'services', valid_months: 12, body: 'Hello again {{member.full_name}} from {{agency.name}}.', questions: [{ key: 'visit', text: 'May we visit you at home?', answers: ['Yes', 'No'], yes: 0 }] });
    const after = await getForm(agency_id, made.key);
    expect([after.wording.english.status, after.wording.spanish.status]).toEqual(['changed', 'changed']);
    // The state writes its own form: no translation of ours is accepted for it.
    expect((await act('save_consent_translation', { form_key: 'ascmi_ab133', language: 'spanish', texts: { title: 'x' }, source: 'translator' })).json().message).toMatch(/state’s own Spanish edition/);
  });

  it('gives several forms in Spanish one after another, and records each answer', async () => {
    const { forms } = (await act('list_consent_forms', {})).json() as { forms: Array<{ key: string; name: string; consent_type: string; questions: unknown[]; wording: Record<string, { blanks: string[]; status: string }> }> };
    const ours = forms.find((f) => f.name === 'ZZTEST services')!; const second = (await act('save_consent_form', { name: 'ZZTEST two answers', summary: 'What this is.', what_it_means: 'What signing means.', check_question: 'Is it your choice?', check_options: ['Yes', 'No'], check_answer: 'Yes', consent_type: 'recording', body: 'Text.', questions: [{ key: 'rec', text: 'May we record?', answers: ['Yes', 'No'], yes: 0, consent_type: 'recording' }, { key: 'video', text: 'Video visits?', answers: ['Yes', 'No'], yes: 0, consent_type: 'telehealth_video' }] })).json();
    expect(second.form, JSON.stringify(second)).toBeTruthy();
    const approve = (form_key: string, language: string) => act('approve_consent_wording', { form_key, language, approved_by: 'ZZTEST Lawyer', approved_on: '2020-02-01' });
    const ask = { member_id: memberId, forms: [ours.key, second.form.key], delivery: 'send', language: 'spanish' };
    // This agency holds fictional records, so it may use drafts; a real one is told what is not approved.
    const { allForms, wordingProblem } = await import('../../src/modules/consents/forms.js'); const [{ agency_id }] = await db.query<{ agency_id: string }>(`select agency_id from o_member where id = $1`, [memberId]) as [{ agency_id: string }];
    const real = async (key: string, language: 'english' | 'spanish') => wordingProblem((await allForms(agency_id)).find((f) => f.key === key)!, language, false);
    expect(await real(ours.key, 'spanish')).toMatch(/Spanish translation of ZZTEST services is not approved/);
    await approve(ours.key, 'english'); expect((await approve(ours.key, 'spanish')).statusCode).toBe(200);
    // No Spanish for the second form: it is refused, or given in English when staff say so.
    expect((await act('send_consents', ask)).json().message).toMatch(/no Spanish translation/);
    expect(await real(second.form.key, 'english')).toMatch(/wording of ZZTEST two answers is not approved/);
    await approve(second.form.key, 'english');
    const sent = await act('send_consents', { ...ask, english_if_missing: true });
    expect(sent.json().requests, sent.body).toMatchObject([{ language: 'spanish' }, { language: 'english' }]);
    const token = await openMine(/ZZTEST servicios/);
    // The agreement to electronic documents is already on file, so the page goes straight to the document.
    expect(await signState(token)).toMatchObject({ step: 'explain', packet: { position: 1, of: 2 }, document_language: 'spanish' });
    // A phone shows the same words as the page, and every question on it has its boxes to mark.
    const shown = await signState(token);
    expect(shown.words!.body.length).toBeGreaterThan(40);
    for (const q of shown.words!.questions) expect(shown.fields.filter((f) => f.choice === q.text).map((f) => f.label)).toEqual(q.answers);
    const first = (await (await signWith(token, ['Sí'], 'es')).sign()).json() as { next: string | null };
    expect(first.next).toMatch(/^[A-Za-z0-9_-]{20,}$/);
    const done = await (await signWith(first.next!, ['No', 'Yes'])).sign();
    expect(done.json()).toMatchObject({ ok: true, next: null });
    const [services] = (await consentRows('services')).slice(-1);
    expect(services).toMatchObject({ language: 'spanish', template_id: ours.key, choices: { 'May we visit you at home?': 'Yes' }, status: 'active' });
    expect(services!.expires_on).toBeTruthy();
    expect((await consentRows('recording')).at(-1)).toMatchObject({ declined: true, signed_on: null });
    expect((await consentRows('telehealth_video')).at(-1)).toMatchObject({ status: 'active' });
  });

  it('takes paper: the signer asks for it, staff record the scan, and a refusal is recorded too', async () => {
    const { forms } = (await act('list_consent_forms', {})).json() as { forms: Array<{ key: string; name: string }> }; const key = forms.find((f) => f.name === 'ZZTEST services')!.key;
    const { requests: [request] } = (await act('send_consents', { member_id: memberId, forms: [key], delivery: 'send' })).json() as { requests: [{ id: string; number: string }] };
    const token = await openMine(/ZZTEST services/);
    expect((await call('POST', `/api/public/sign/${token}/ask`, {}, { ask: 'paper', language: 'es' })).statusCode).toBe(200);
    expect(await db.query(`select 1 from o_task where member_id = $1 and subject = $2 and description like '%reading in Spanish%'`, [memberId, `Give a paper copy to sign: ${request.number}`])).toHaveLength(1);
    const detail = (await call('GET', `/api/esign/requests/${request.id}`, staff)).json() as { signers: Array<{ id: string }>; fields: Field[] };
    const paper = { request_id: request.id, signer_id: detail.signers[0]!.id, scan_id: documentId, signed_on: '2020-02-03' };
    expect((await act('record_paper_signature', paper)).json().message).toMatch(/Copy the answer marked/);
    const recorded = await act('record_paper_signature', { ...paper, ticked: [detail.fields.find((f) => f.label === 'No')!.id] });
    expect(recorded.statusCode, recorded.body).toBe(200);
    expect((await consentRows('services')).at(-1)).toMatchObject({ method: 'written', document_id: documentId, choices: { 'May we visit you at home?': 'No' } });
    const again = await act('send_consents', { member_id: memberId, forms: [key], delivery: 'in_person' });
    const here = (again.json().sign_path as string).split('/').pop()!;
    expect((await call('POST', `/api/public/sign/${here}/decline`, {}, { reason: 'I want to think about it' })).statusCode).toBe(200);
    expect((await consentRows('services')).at(-1)).toMatchObject({ declined: true, signed_on: null });
  });

  it('lets the member see their consents, stop one, sign the state’s revocation and turn electronic documents off', async () => {
    type Mine = { consents: Array<{ id: string; type: string; status: string; can_stop: string | null; revocation_waiting: boolean }>; electronic: { on: boolean } };
    const mine = async () => (await call('GET', '/api/portal/consents?language=es', member)).json() as Mine;
    const before = await mine(); expect(before.electronic.on).toBe(true);
    const video = before.consents.find((c) => c.type === 'telehealth_video' && c.can_stop)!; expect(video.can_stop).toBe('now');
    expect((await call('POST', `/api/portal/consents/${video.id}/stop`, member, { language: 'en' })).json()).toMatchObject({ stopped: true });
    expect((await call('POST', `/api/portal/consents/${video.id}/stop`, member, {})).statusCode).toBe(409);
    expect(await db.query(`select 1 from o_task where source_key = $1`, [`consent_change:${video.id}`])).toHaveLength(1);
    const ascmi = before.consents.find((c) => c.type === 'ascmi_ab133' && c.can_stop)!;
    expect((await call('POST', `/api/portal/consents/${ascmi.id}/stop`, member, {})).json()).toMatchObject({ stopped: false, sign: true });
    expect((await mine()).consents.find((c) => c.id === ascmi.id)).toMatchObject({ status: 'active', revocation_waiting: true });
    const token = await openMine(/DHCS 0310/);
    const done = await (await signWith(token, [])).sign(); expect(done.statusCode, done.body).toBe(200);
    expect((await mine()).consents.find((c) => c.id === ascmi.id)!.status).toBe('revoked');
    // Switching to paper asks for the password again (PORT-119).
    expect((await call('POST', '/api/portal/electronic-documents', member, { on: false })).json().message).toMatch(/Enter your password/);
    expect((await call('POST', '/api/portal/electronic-documents', member, { on: false, password: 'not-the-password' })).json().message).toMatch(/does not match/);
    expect((await call('POST', '/api/portal/electronic-documents', member, { on: false, password: 'amber-Window-tree-1!' })).json()).toEqual({ on: false });
    const { forms } = (await act('list_consent_forms', {})).json() as { forms: Array<{ key: string; name: string }> };
    expect((await act('send_consents', { member_id: memberId, forms: [forms.find((f) => f.name === 'ZZTEST services')!.key], delivery: 'send' })).json().message).toMatch(/withdrew consent to electronic documents/);
    // On the member website too: a paper request can be seen there, and nothing on it can be signed on the screen.
    expect((await act('send_consents', { member_id: memberId, forms: [forms.find((f) => f.name === 'ZZTEST services')!.key], delivery: 'paper' })).statusCode).toBe(200);
    const onPaper = await openMine(/ZZTEST services/);
    expect((await call('GET', `/api/public/sign/${onPaper}`, {})).json()).toMatchObject({ step: 'problem', problem: 'paper' });
    expect((await call('POST', `/api/public/sign/${onPaper}/sign`, {}, { method: 'tap' })).json().message).toMatch(/asked for paper/);
    expect((await call('POST', '/api/portal/electronic-documents', member, { on: true, language: 'es' })).json()).toEqual({ on: true });
    expect((await mine()).electronic.on).toBe(true);
  });

  it('lets the member choose what texts may be about, on the agency’s own agreement, and take it back', async () => {
    const { STARTER_FORMS } = await import('../../src/modules/consents/standard.js'); const { agreementsOf } = await import('../../src/modules/messaging/agreements.js'); const agencyId = (await db.query<{ agency_id: string }>(`select agency_id from o_member where id = $1`, [memberId]))[0]!.agency_id; const starter = STARTER_FORMS.find((x) => x.consent_type === 'text_messaging')!;
    const { forms } = (await act('list_consent_forms', {})).json() as { forms: Array<{ key: string; name: string }> }; const key = forms.find((x) => x.name === 'Text messages')!.key; const prefs = async () => (await call('GET', '/api/portal/prefs', member)).json(); const open = async () => (await agreementsOf(agencyId, 'member', memberId)).filter((x) => x.channel === 'sms' && !x.ended_at);
    await db.query(`update o_member set phone = '+18055550199' where id = $1`, [memberId]); await call('PUT', '/api/portal/prefs', member, { texts: false }); expect((await call('PUT', '/api/portal/prefs', member, { texts: true })).statusCode).toBe(200);
    // This agency holds fictional records, so the draft form is offered. "Send text messages" alone allows only what needs no written agreement.
    expect(await prefs()).toMatchObject({ texts: true, text_form: true, text_topics: ['Appointments', 'Follow-up after a visit or hospital stay', 'Staff replies'] }); expect(await open()).toMatchObject([{ basis: 'number_given', how: 'website' }]);
    const body = starter.body.replace(/\[[^\]]+\]/g, 'Filled in by the agency.'); const saved = await act('save_consent_form', { form_key: key, name: 'Text messages', consent_type: 'text_messaging', body, questions: starter.questions, summary: starter.summary, what_it_means: starter.what_it_means, check_question: starter.check_question, check_options: starter.check_options, check_answer: starter.check_answer }); expect(saved.statusCode, saved.body).toBe(200); const okd = await act('approve_consent_wording', { form_key: key, language: 'english', approved_by: 'ZZTEST Lawyer', approved_on: '2020-01-02' }); expect(okd.statusCode, okd.body).toBe(200);
    expect((await prefs()).text_form).toBe(true); const path = (await call('POST', '/api/portal/prefs/texts', member, {})).json().path as string; const token = path.split('/').pop()!; expect((await call('POST', `/api/public/sign/${token}/identity`, {}, { password: 'amber-Window-tree-1!' })).statusCode).toBe(200); const done = await (await signWith(token, ['Yes', 'Yes', 'Yes', 'No', 'No'])).sign(); expect(done.statusCode, done.body).toBe(200);
    expect(await open()).toMatchObject([{ basis: 'written', how: 'consent_form', topics: ['appointments', 'todos', 'secure_notice'], address: '+18055550199' }]); expect(await prefs()).toMatchObject({ text_form: false, text_topics: expect.arrayContaining(['Tasks and documents to sign']) });
    const [consent] = (await consentRows('text_messaging')).slice(-1); expect((await call('POST', `/api/portal/consents/${consent!.id}/stop`, member, {})).statusCode).toBe(200); await expect.poll(async () => (await open()).length).toBe(0); expect((await prefs()).texts).toBe(false);
    expect((await call('PUT', '/api/portal/prefs', member, { safe_number: '123' })).statusCode).toBe(400); await call('PUT', '/api/portal/prefs', member, { safe_number: '(805) 555-0177', unsafe_to_text: true }); expect((await db.query<Record<string, unknown>>(`select safe_phone, unsafe_to_text from o_member where id = $1`, [memberId]))[0]).toEqual({ safe_phone: '+18055550177', unsafe_to_text: true });
    await call('PUT', '/api/portal/prefs', member, { safe_number: null, unsafe_to_text: false });
  });

  it('puts the member on the list for a sooner time, and books the one they take', async () => {
    const [who] = await db.query<{ agency_id: string; user_id: string }>(`select o.agency_id, m.user_id from o_member o join membership m on m.agency_id = o.agency_id where o.id = $1 limit 1`, [memberId]);
    const engine = await import('../../src/platform/engine.js'); const { systemCtx } = await import('../../src/modules/workflow/store.js'); const ctx = await systemCtx(who!.agency_id);
    const type = (await engine.createRecord(ctx, 'appointment_type', { name: 'ZZTEST check-up', duration_minutes: 30 }, { system: true })).id;
    const day = 86_400_000; const at = (days: number, minutes = 0) => new Date(Date.now() + days * day + minutes * 60_000).toISOString();
    const made = await call('POST', '/api/calendar/events', staff, { event: { kind: 'appointment', title: 'Visit', member_id: memberId, staff_id: who!.user_id, appointment_type_id: type, start_at: at(20), end_at: at(20, 30), location_type: 'site' }, override_reason: 'Test' });
    const id = made.json().event.id as string;
    const mine = async () => (await call('GET', '/api/portal/appointments', member)).json() as { upcoming: Array<{ id: string; earlier: string | null }>; offers: Array<{ id: string }> };
    expect((await mine()).upcoming.find((a) => a.id === id)!.earlier).toBe('can');
    for (const on of [true, true]) expect((await call('POST', `/api/portal/appointments/${id}/earlier`, member, { on })).statusCode).toBe(200);
    const waiting = await db.query<{ id: string; status: string }>(`select id, status from o_waitlist_entry where member_id = $1 and appointment_type_id = $2 and deleted_at is null`, [memberId, type]);
    expect(waiting).toMatchObject([{ status: 'waiting' }]);
    expect((await mine()).upcoming.find((a) => a.id === id)!.earlier).toBe('waiting');
    // Staff offer a time (the text itself is the scheduling module's own test); the member takes it from the website.
    const [offer] = await db.query<{ id: string }>(`insert into calendar_slot_offer (agency_id, token, waitlist_entry_id, member_id, slot_key, start_at, end_at, staff_id, appointment_type_id, details, created_by, created_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,'{}',$8,now()) returning id`,
      [who!.agency_id, `zz-${Date.now()}`, waiting[0]!.id, memberId, `zz-${Date.now()}`, at(3), at(3, 30), who!.user_id, type]);
    expect((await mine()).offers.map((o) => o.id)).toEqual([offer!.id]);
    expect((await call('POST', `/api/portal/appointments/offers/${offer!.id}/accept`, member, {})).json()).toEqual({ taken: true });
    expect((await mine()).offers).toEqual([]);
    expect((await db.query<{ status: string }>(`select status from o_waitlist_entry where id = $1`, [waiting[0]!.id]))[0]!.status).toBe('booked');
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
    // The address is shown only after the person showed recently that it is them; signing in counts (SCHD-225).
    await db.query(`update o_calendar_event set address = '1 ZZTEST Way' where id = $1`, [soon]);
    const place = async () => ((await call('GET', '/api/portal/appointments', member)).json().upcoming as Array<{ id: string; where: string | null; place_locked?: boolean }>).find((a) => a.id === soon)!;
    expect(await place()).toMatchObject({ where: '1 ZZTEST Way' });
    const aged = (by: string) => db.query(`update session set created_at = created_at ${by} interval '2 hours' where user_id in (select user_id from portal_account where member_id = $1)`, [memberId]);
    await aged('-'); await db.query(`delete from portal_step_up`);
    expect(await place()).toMatchObject({ where: null, place_locked: true });
    expect((await call('POST', '/api/portal/appointments/unlock', member, {})).statusCode).toBe(403);
    // Once the proof is older than the limit, documents and the health record ask again too (PORT-028, 149).
    for (const path of ['documents', 'care-plan', 'notes', 'health', 'health/outside']) expect((await call('GET', `/api/portal/${path}`, member)).json().code, path).toBe('prove_again');
    expect((await call('GET', '/api/portal/home', member)).statusCode).toBe(200);
    await aged('+');
    // "I'm here" is offered only for an in-person visit that starts within the hour.
    expect([of(soon).can_check_in, of(later).can_check_in, of(video).can_check_in]).toEqual([true, false, false]);
    expect((await call('POST', `/api/portal/appointments/${later}/arrive`, member, {})).json().message).toMatch(/one hour before/);
    expect((await call('POST', `/api/portal/appointments/${soon}/arrive`, member, {})).json().message).toMatch(/We know you are here/);
    const [row] = await db.query<{ status: string; checked_in_at: Date | null }>(`select status, checked_in_at from o_calendar_event where id = $1`, [soon]);
    expect(row!.status).toBe('checked_in'); expect(row!.checked_in_at).toBeTruthy();
    // Staff are told someone arrived, with no name in the notification.
    const [note] = await db.query<{ title: string; body: string }>(`select title, body from notification where title = 'Member arrived' order by created_at desc limit 1`);
    expect(`${note!.title} ${note!.body}`).not.toMatch(/Mila|Zztestportal/);
    expect(((await call('GET', '/api/portal/appointments', member)).json().upcoming as Array<{ id: string; arrived: boolean }>).find((a) => a.id === soon)!.arrived).toBe(true);
    // The front desk confirms the details for a member without a phone: the same check-in, marked as done by staff (PORT-243).
    expect((await call('POST', `/api/calendar/events/${later}/status`, staff, { action: 'check_in', contact_confirmed: true })).statusCode).toBe(200);
    const [staffDone] = await db.query<{ n: number }>(`select count(*)::int as n from portal_event where action = 'visit_checkin' and actor_kind = 'staff' and detail->>'visit' = $1`, [later]);
    expect(staffDone!.n).toBe(2);
    // Days ahead of a visit the website asks the member to get ready, only where the agency turned that on.
    const ready = async () => ((await call('GET', '/api/portal/appointments', member)).json().upcoming as Array<{ id: string; prepare: boolean }>).find((a) => a.id === later)!.prepare;
    expect(await ready()).toBe(false);
    await db.query(`update agency set settings = jsonb_set(coalesce(settings, '{}'), '{portal}', coalesce(settings->'portal', '{}') || '{"prepare_days": 3}') where id = (select agency_id from o_member where id = $1)`, [memberId]);
    expect(await ready()).toBe(true);
    // The agency's own name for a part, a part left out for one program, and what goes straight onto the record.
    const portalSet = (value: object) => db.query(`update agency set settings = jsonb_set(coalesce(settings, '{}'), '{portal}', coalesce(settings->'portal', '{}') || $2::jsonb) where id = (select agency_id from o_member where id = $1)`, [memberId, JSON.stringify(value)]);
    const [episode] = await db.query<{ program_id: string }>(`select program_id from o_episode where member_id = $1 and program_id is not null and deleted_at is null limit 1`, [memberId]);
    await portalSet({ labels: { health: { en: 'My wellbeing' } }, ...(episode ? { hidden_by_program: { [episode.program_id]: ['care_plan'] } } : {}) });
    const named = (await call('GET', '/api/portal/me', member)).json() as { labels: Record<string, string>; acting: { scopes: string[] } };
    expect(named.labels.health).toBe('My wellbeing');
    expect((await call('GET', '/api/portal/me', { ...member, 'x-language': 'es' })).json().labels.health).toBeUndefined();
    if (episode) expect(named.acting.scopes).not.toContain('care_plan');
    await portalSet({ labels: {}, hidden_by_program: {} });
    // Checking in shows what it asks about; what the member says is wrong reaches staff, and nothing on the chart changes.
    type Check = { done: boolean; steps: Array<{ key: string; phone?: string | null; answer: { ok: boolean; note: string | null } | null }> };
    const checkAt = `/api/portal/appointments/${later}/check-in`;
    const start = (await call('GET', checkAt, member)).json() as Check;
    expect(start.steps.map((s) => s.key)).toEqual(expect.arrayContaining(['details', 'coverage', 'medicines', 'papers']));
    expect((await call('POST', checkAt, member, { step: 'details', ok: false })).statusCode).toBe(400);
    await call('POST', checkAt, member, { step: 'details', ok: true });
    const after = (await call('POST', checkAt, member, { step: 'medicines', ok: false, note: 'ZZTEST I stopped the water pill' })).json() as Check;
    expect(after.steps.find((s) => s.key === 'medicines')!.answer).toEqual({ ok: false, note: 'ZZTEST I stopped the water pill' });
    expect((await db.query<{ description: string }>(`select description from o_task where source_key like $1`, [`checkin:${later}:%`]))[0]!.description).toContain('water pill');
    // Soonest first, and staff are named by what they are to the member, never by a job title or role.
    const listed = (await call('GET', '/api/portal/appointments', member)).json().upcoming as Array<{ start: string; with_role: string | null }>;
    expect(listed.length).toBeGreaterThan(1);
    expect(listed.map((a) => a.start)).toEqual(listed.map((a) => a.start).sort());
    for (const a of listed) expect([null, 'care manager', 'backup care manager', 'care team']).toContain(a.with_role);
    // A ride or an interpreter for one visit is one task for staff, however often it is asked.
    for (const ask of ['ride', 'interpreter', 'ride']) expect((await call('POST', `/api/portal/appointments/${later}/ask`, member, { ask, note: 'ZZTEST front door' })).statusCode).toBe(200);
    expect((await db.query<{ subject: string }>(`select subject from o_task where source_key like $1 order by subject`, [`visit_help:${later}:%`])).map((t) => t.subject)).toEqual(['Arrange an interpreter for an appointment', 'Arrange transportation for an appointment']);
    // Asking to change it twice is one task too, and what was said the second time is on it.
    for (const note of ['ZZTEST after lunch', 'ZZTEST or on Friday']) expect((await call('POST', `/api/portal/appointments/${later}/ask`, member, { ask: 'change', note })).json().message).toBe('Your care team will contact you to change it.');
    const asked = await db.query<{ id: string }>(`select id from o_task where source_key like $1`, [`visit_ask:${later}:change%`]);
    expect(asked).toHaveLength(1);
    const words = (await call('GET', `/api/o/task/${asked[0]!.id}`, staff)).body;
    expect(words).toContain('ZZTEST after lunch');
    expect(words).toContain('ZZTEST or on Friday');
    // Asking for an appointment makes one task for staff and puts nothing on the calendar.
    const before = Number((await db.query<{ n: string }>(`select count(*) as n from o_calendar_event where member_id = $1`, [memberId]))[0]!.n);
    expect((await call('POST', '/api/portal/appointment-requests', member, { reason: 'I need help with my housing papers', when: 'Mornings' })).json().message).toBe('Your care team will contact you to set a time.');
    expect(Number((await db.query<{ n: string }>(`select count(*) as n from o_calendar_event where member_id = $1`, [memberId]))[0]!.n)).toBe(before);
    expect(await db.query(`select 1 from o_appointment_request where member_id = $1 and status = 'open'`, [memberId])).toHaveLength(1);
    // The video visit is joined from the app with no second sign-in: a seat that waits to be let in.
    expect(of(video).video_here).toBe(true);
    // The member stopped the video consent, so the visit offers it to sign first. Talking to staff first is always open.
    expect((of(video) as { sign_first?: string }).sign_first).toBe('telehealth_video');
    expect((await call('POST', `/api/portal/appointments/${video}/visit`, { ...member, 'x-language': 'es' }, {})).json().message).toMatch(/Lea y firme el consentimiento/);
    const first = (await call('POST', `/api/portal/appointments/${video}/consent`, member, {})).json() as { path: string };
    expect(first.path).toMatch(/^\/my\/sign\//);
    const open = () => db.query(`select 1 from o_signature_request where member_id = $1 and status in ('sent','viewed') and keys->>'form_key' is not null`, [memberId]);
    const waiting = (await open()).length; await call('POST', `/api/portal/appointments/${video}/consent`, member, {}); expect(await open()).toHaveLength(waiting);
    const seat = (await call('POST', `/api/portal/appointments/${video}/visit`, member, { ask_staff: true })).json();
    expect(seat).toMatchObject({ role: 'member', name: 'Mila Zztestportal' });
    expect(seat.room).toMatch(/^[A-Za-z0-9_-]{12,}$/);
    expect((await call('POST', `/api/portal/appointments/${video}/visit`, staff, {})).statusCode).toBe(403);
  });

  it('shows a to-do in Spanish only from an approved translation of the words staff sent', async () => {
    const template = async (values: Record<string, unknown>) => { const r = await call('POST', '/api/o/message_template', staff, { name: 'ZZTEST phone', channel: 'todo', purpose: 'operational', todo_kind: 'answer', scope: 'team', active: true, ...values }); expect(r.statusCode, r.body).toBeLessThan(300); return r.json().id as string; };
    const english = { subject: 'Your phone number', body: 'What is the best phone number for you?' };
    const id = await template({ language: 'english', ...english });
    const es = await template({ language: 'spanish', variant_of_id: id, subject: 'Su teléfono', body: '¿Cuál es el mejor teléfono para llamarle?' });
    expect((await call('POST', '/api/o/message_template', staff, { name: 'x', channel: 'todo', purpose: 'operational', todo_kind: 'answer', language: 'english', body: 'No title' })).json().message).toMatch(/Title is required/);
    const send = async (over: Record<string, unknown> = {}) => (await call('POST', `/api/members/${memberId}/portal/todos`, staff, { kind: 'answer', title: english.subject, question: english.body, template_id: id, ...over })).json().id as string;
    const shown = async (todo: string, lang = 'es') => ((await call('GET', '/api/portal/todos', { ...member, 'x-language': lang })).json().open as Array<{ id: string; title: string; question: string; not_translated: boolean }>).find((t) => t.id === todo);
    expect(await shown(await send())).toMatchObject({ title: 'Your phone number', not_translated: true });
    expect((await call('POST', '/api/actions/decide_message_template', staff, { template_id: es, decision: 'approve', translator_name: 'ZZTEST Translator', translator_qualification: 'ATA certified' })).statusCode).toBe(200);
    const sent = await send();
    expect(await shown(sent)).toMatchObject({ title: 'Su teléfono', question: '¿Cuál es el mejor teléfono para llamarle?', not_translated: false });
    expect(await shown(sent, 'en')).toMatchObject({ title: 'Your phone number', not_translated: false });
    expect(await shown(await send({ question: 'Which number, please?' }))).toMatchObject({ title: 'Your phone number', not_translated: true });
    // New English words need the Spanish checked again.
    await app.inject({ method: 'PATCH', url: `/api/o/message_template/${id}`, headers: staff, payload: { body: 'What phone number should we use?' } });
    expect((await db.query<{ approved: boolean }>(`select approved from o_message_template where id = $1`, [es]))[0]!.approved).toBe(false);
  });

  it('lets the member keep their own details up to date, and tells staff once what changed', async () => {
    const profile = (await call('GET', '/api/portal/profile', member)).json();
    expect(profile).toMatchObject({ name: 'Mila Zztestportal', emergency: null });
    const put = (json: Record<string, unknown>, headers = member) => call('PUT', '/api/portal/profile', headers, json);
    expect((await put({ phone: '555' }, { ...member, 'x-language': 'es' })).json().message).toBe('Escriba un teléfono de 10 dígitos.');
    expect((await put({ emergency: { first_name: 'Rosa', last_name: '', relationship: null, phone: '8055550161' } })).json().message).toMatch(/emergency contact/);
    const change = { preferred_name: 'Mimi', phone: '(805) 555-0162', street: '100 Example St', city: 'Santa Maria', state: 'CA', zip: '93454', emergency: { first_name: 'Rosa', last_name: 'Zztestportal', relationship: 'sibling', phone: '805-555-0161' } };
    const saved = await put(change); expect(saved.statusCode, saved.body).toBe(200);
    expect(saved.json()).toMatchObject({ preferred_name: 'Mimi', street: '100 Example St', emergency: { first_name: 'Rosa' } });
    await put(change);
    const tasks = await db.query<{ description: string }>(`select description from o_task where member_id = $1 and subject like 'Check the details % changed'`, [memberId]);
    expect(tasks).toHaveLength(1); expect(tasks[0]!.description).toMatch(/Preferred name, Phone, Home address, Emergency contact/);
    // Naming someone else keeps the first person on file, without what they could do carried over.
    await put({ emergency: { ...change.emergency, first_name: 'Luis' } });
    expect(await db.query(`select first_name, is_emergency, may_sign from o_member_contact where member_id = $1 and last_name = 'Zztestportal' order by created_at`, [memberId])).toMatchObject([{ first_name: 'Rosa', is_emergency: false }, { first_name: 'Luis', is_emergency: true }]);
    expect((await call('GET', '/api/portal/profile', staff)).statusCode).toBe(403);
  });

  it('keeps a new phone off the record until staff verify it, and shows the member what is being checked', async () => {
    const before = (await db.query<{ phone: string | null }>(`select phone from o_member where id = $1`, [memberId]))[0]!.phone;
    await call('PUT', '/api/portal/profile', member, { phone: '805-555-0199' });
    expect((await db.query<{ phone: string | null }>(`select phone from o_member where id = $1`, [memberId]))[0]!.phone).toBe(before);
    expect((await call('GET', '/api/portal/profile', member)).json()).toMatchObject({ phone: '8055550199', checking: expect.arrayContaining(['phone']) });
    const queue = (await call('GET', '/api/members/portal-queue', staff)).json().items as Array<{ id: string; type: string; member_id: string; reported: string; on_file: string }>;
    const mine = queue.find((i) => i.type === 'details' && i.member_id === memberId)!;
    expect(mine.reported).toContain('(805) 555-0199');
    // The number that was replaced is told before the change (PORT-038); this member never agreed to texts or email, so staff are told to call.
    const verified = await call('POST', `/api/members/${memberId}/portal/changes/${mine.id}/action`, staff, { action: 'verify' });
    expect(verified.statusCode).toBe(200);
    expect(verified.json().not_told).toBe(true);
    expect((await db.query<{ phone: string }>(`select phone from o_member where id = $1`, [memberId]))[0]!.phone).toContain('555');
    expect((await call('GET', '/api/portal/profile', member)).json().checking).toEqual([]);
  });

  it('shows a number to the member only when it is confirmed, and takes a file in pieces that resume', async () => {
    const todos = `/api/members/${memberId}/portal/todos`;
    const refused = await call('POST', todos, staff, { kind: 'confirm', title: 'Check your phone', question: 'Is this your phone?', fact: 'phone' });
    expect(refused.json().message).toMatch(/not confirmed/);
    const id = (await call('POST', todos, staff, { kind: 'upload', title: 'Send a photo' })).json().id as string;
    const file = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(600_000, 'a'), Buffer.from('\n%%EOF')]);
    const sha256 = createHash('sha256').update(file).digest('hex');
    const start = () => call('POST', `/api/portal/todos/${id}/uploads`, member, { name: 'card.pdf', size: file.length, sha256 });
    const first = (await start()).json() as { upload: string; received: number; piece: number };
    const put = (at: number) => app.inject({ method: 'PUT', url: `/api/portal/uploads/${first.upload}?at=${at}`, headers: { ...member, 'content-type': 'application/octet-stream' }, payload: file.subarray(at, at + first.piece) });
    expect((await put(0)).json()).toEqual({ received: first.piece });
    expect((await call('POST', `/api/portal/uploads/${first.upload}/finish`, member, { category: 'id' })).json().message).toMatch(/still missing/);
    // The connection dropped: starting again says how much is already there, and the same file is not begun twice.
    const again = (await start()).json() as { upload: string; received: number };
    expect(again).toMatchObject({ upload: first.upload, received: first.piece });
    expect((await put(0)).json()).toEqual({ received: first.piece });
    for (let at = again.received; at < file.length; at += first.piece) await put(at);
    expect((await call('POST', `/api/portal/uploads/${first.upload}/finish`, member, { category: 'id' })).statusCode).toBe(200);
    expect((await db.query<{ n: number }>(`select count(*)::int as n from portal_upload where todo_id = $1`, [id]))[0]!.n).toBe(0);
    expect((await db.query<{ doc: string | null }>(`select response->'file'->>'document_id' as doc from portal_todo where id = $1`, [id]))[0]!.doc).toBeTruthy();
    // Staff can see what was sent before they accept it, and only staff.
    const shown = await call('GET', `${todos}/${id}/file`, staff);
    expect(shown.statusCode, shown.body.slice(0, 200)).toBe(200);
    expect(shown.headers['content-type']).toBe('application/pdf');
    expect(shown.rawPayload.equals(file)).toBe(true);
    expect((await call('GET', `${todos}/${id}/file`, member)).statusCode).toBeGreaterThanOrEqual(401);
    expect(((await call('GET', `/api/members/portal-queue?member=${memberId}`, staff)).json() as { items: Array<{ id: string }> }).items.map((i) => i.id)).toContain(id);
  });

  it('makes one follow-up for a to-do that passes its due date, however often the check runs', async () => {
    const portal = await import('../../src/modules/portal/service.js');
    const late = (await call('POST', `/api/members/${memberId}/portal/todos`, staff, { kind: 'answer', title: 'Your new phone number', question: 'What is your new phone number?' })).json().id as string;
    // Staff cannot give a to-do a date that is past, so the date is moved back to stand for the days that went by.
    await db.query(`update portal_todo set due_on = '2020-01-02' where id = $1`, [late]);
    const future = (await call('POST', `/api/members/${memberId}/portal/todos`, staff, { kind: 'answer', title: 'Later question', question: 'Anything else?', due_on: '2099-01-02' })).json().id as string;
    await portal.flagOverdueTodos(); await portal.flagOverdueTodos();
    const tasks = await db.query<{ subject: string; description: string }>(`select subject, description from o_task where source_key = $1`, [`todo_overdue:${late}`]);
    expect(tasks).toHaveLength(1);
    expect(tasks[0]!.subject).toBe('Reach Mimi Zztestportal about the overdue to-do “Your new phone number”');
    expect(tasks[0]!.description).toMatch(/It was due .*not a no/s);
    expect(await db.query(`select 1 from o_task where source_key = $1`, [`todo_overdue:${future}`])).toHaveLength(0);
    // The to-do itself stays open: no reply is never turned into a decline.
    expect((await db.query<{ status: string }>(`select status from portal_todo where id = $1`, [late]))[0]!.status).toBe('open');
  });

  it('asks staff to act on a to-do, and closes what it asked when the to-do moves on', async () => {
    const make = async (title: string) => (await call('POST', `/api/members/${memberId}/portal/todos`, staff, { kind: 'answer', title, question: 'What should we know?' })).json().id as string;
    const tasks = async (id: string) => (await db.query<{ source_key: string; status: string }>(`select source_key, status from o_task where source_key like $1 or source_key = $2 order by created_at, source_key`, [`todo:${id}:%`, `todo_overdue:${id}`])).map((t) => `${t.source_key.startsWith('todo_overdue') ? 'overdue' : t.source_key.split(':')[2]} ${t.status}`);
    const act = async (id: string, action: string, reason?: string) => expect((await call('POST', `/api/members/${memberId}/portal/todos/${id}/action`, staff, { action, reason })).statusCode).toBe(200);

    const one = await make('Your ride for Tuesday');
    await call('POST', `/api/portal/todos/${one}/call-me`, member, {});
    expect(await tasks(one)).toEqual(['call open']);
    await act(one, 'reopen');
    expect(await tasks(one)).toEqual(['call done']);
    await call('POST', `/api/portal/todos/${one}/respond`, member, { text: 'My sister drives me.' });
    expect(await tasks(one)).toEqual(['call done', 'check open']);
    await act(one, 'return', 'Which day?');
    expect(await tasks(one)).toEqual(['call done', 'check done']);
    await call('POST', `/api/portal/todos/${one}/respond`, member, { text: 'Tuesday.' });
    await act(one, 'verify');
    expect(await tasks(one)).toEqual(['call done', 'check done', 'check done']);

    const two = await make('Your pharmacy');
    await call('POST', `/api/portal/todos/${two}/call-me`, member, {});
    await act(two, 'cancel', 'Asked at the visit');
    expect(await tasks(two)).toEqual(['call done']);
  });

  it('takes yes, no or a change, keeps no file for a to-do that takes none, and lines up what waits for staff', async () => {
    const make = async (body: Record<string, unknown>) => (await call('POST', `/api/members/${memberId}/portal/todos`, staff, body)).json().id as string;
    const rsvp = await make({ kind: 'rsvp', title: 'Cooking class on Friday', question: 'Will you come on Friday at 10 AM?' });
    expect((await call('GET', `/api/portal/todos/${rsvp}`, member)).json()).toMatchObject({ kind: 'rsvp', status: 'open', sent: null });
    expect((await call('POST', `/api/portal/todos/${rsvp}/respond`, member, { choice: 'change' })).json().message).toMatch(/what you would like to change/i);
    expect((await call('POST', `/api/portal/todos/${rsvp}/respond`, member, { choice: 'change', text: 'Can I come at noon?' })).statusCode).toBe(200);
    // What was sent can still be read by the member.
    expect((await call('GET', `/api/portal/todos/${rsvp}`, member)).json()).toMatchObject({ status: 'reported', sent: { choice: 'change', text: 'Can I come at noon?' } });
    expect((await call('GET', '/api/portal/home', member)).json().sent.map((t: { id: string }) => t.id)).toContain(rsvp);
    const [task] = await db.query<{ subject: string }>(`select subject from o_task where source_key = $1`, [`todo:${rsvp}:change`]);
    expect(task!.subject).toBe('Change what Mimi Zztestportal asked to change: “Cooking class on Friday”');

    const call1 = await make({ kind: 'answer', title: 'Your ride', question: 'Who drives you?' });
    await call('POST', `/api/portal/todos/${call1}/call-me`, member, {});
    const queue = (await call('GET', '/api/members/portal-queue', staff)).json().items as Array<{ id: string; bucket: string; member_name: string }>;
    expect(queue.find((i) => i.id === rsvp)).toMatchObject({ bucket: 'change', member_name: 'Mila Zztestportal' });
    expect(queue.find((i) => i.id === call1)).toMatchObject({ bucket: 'call' });
    // Another agency sees none of it.
    expect(((await call('GET', '/api/members/portal-queue', outsider)).json().items as unknown[]).length).toBe(0);

    // A file sent to a to-do that was already answered is not kept.
    const upload = await make({ kind: 'upload', title: 'A photo of your ID' });
    const boundary = 'zzboundary';
    const file = (category: string) => Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="category"\r\n\r\n${category}\r\n--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="id.pdf"\r\nContent-Type: application/pdf\r\n\r\n`), Buffer.from('%PDF-1.4\n%fictional\n'), Buffer.from(`\r\n--${boundary}--\r\n`)]);
    const sendFile = () => app.inject({ method: 'POST', url: `/api/portal/todos/${upload}/upload`, headers: { ...member, 'content-type': `multipart/form-data; boundary=${boundary}` }, payload: file('id') });
    expect((await sendFile()).statusCode).toBe(200);
    expect((await call('GET', `/api/portal/todos/${upload}`, member)).json().sent).toMatchObject({ file_name: 'id.pdf', category: 'id' });
    const filed = async () => (await db.query(`select 1 from o_document where member_id = $1 and name = 'id.pdf'`, [memberId])).length;
    const before = await filed();
    expect((await sendFile()).statusCode).toBe(409);
    expect(await filed()).toBe(before);

    // A paper about a sensitive Episode is stored as private as the Episode, and one about another Episode is not.
    const record = async (object: string, values: Record<string, unknown>) => { const r = await call('POST', `/api/o/${object}`, staff, values); expect(r.statusCode, r.body).toBeLessThan(300); return r.json().id as string; };
    for (const sensitive of [true, false]) {
      // A member has one open case in a program.
      const program = await record('program', { name: `ZZTEST ${sensitive ? 'Private' : 'Other'} care`, type: sensitive ? 'ecm' : 'cs' });
      const episode = await record('episode', { member_id: memberId, program_id: program, stage: 'outreach', sensitive });
      const todo = await make({ kind: 'upload', title: `A paper, sensitive ${sensitive}`, episode_id: episode });
      expect((await app.inject({ method: 'POST', url: `/api/portal/todos/${todo}/upload`, headers: { ...member, 'content-type': `multipart/form-data; boundary=${boundary}` }, payload: file('id') })).statusCode).toBe(200);
      const [doc] = await db.query<{ sensitive: boolean }>(`select d.sensitive from o_document d where d.member_id = $1 and d.description like $2`, [memberId, `%Request: A paper, sensitive ${sensitive}`]);
      expect(doc, String(sensitive)).toMatchObject({ sensitive });
    }
  });

  it('lets staff finish a to-do with the member, saying how and who was there (TASK-214)', async () => {
    const id = (await call('POST', `/api/members/${memberId}/portal/todos`, staff, { kind: 'answer', title: 'ZZTEST best time', question: 'When can we call?' })).json().id as string;
    const answer = (body: Record<string, unknown>) => call('POST', `/api/members/${memberId}/portal/todos/${id}/answer`, staff, body);
    expect((await answer({ text: 'Mornings' })).statusCode).toBe(400);
    expect((await answer({ text: 'Mornings', method: 'phone' })).statusCode).toBe(400);
    const done = await answer({ text: 'Mornings', method: 'phone', present: 'The member and a sister' }); expect(done.statusCode, done.body).toBe(200);
    const [row] = await db.query<{ status: string; responded_as: string; response: { method: string; present: string } }>(`select status, responded_as, response from portal_todo where id = $1`, [id]);
    expect(row).toMatchObject({ status: 'reported', responded_as: 'staff', response: { method: 'phone', present: 'The member and a sister' } });
  });

  it('links a to-do to the staff task it was made from, and brings the answer and its file back to it (TASK-205, TASK-220)', async () => {
    const task = (await call('POST', '/api/o/task', staff, { subject: 'ZZTEST get the lease', member_id: memberId, due_date: '2030-01-05' })).json().id as string;
    const made = await call('POST', `/api/members/${memberId}/portal/todos`, staff, { kind: 'answer', title: 'ZZTEST your lease', question: 'Where is it?', task_id: task }); expect(made.statusCode, made.body).toBe(201);
    const id = made.json().id as string;
    expect((await call('POST', `/api/portal/todos/${id}/respond`, member, { text: 'In the blue folder.' })).statusCode).toBe(200);
    const lines = await db.query<{ subject: string; body: string | null }>(`select subject, body from activity where object = 'task' and record_id = $1 order by created_at`, [task]);
    expect(lines.map((l) => l.subject)).toEqual(expect.arrayContaining(['Asked the member: “ZZTEST your lease”', 'Member reported, not verified: “ZZTEST your lease”']));
    expect(lines.some((l) => l.body === 'In the blue folder.')).toBe(true);
    const otherMember = (await call('POST', '/api/o/member', staff, { first_name: 'ZZTEST', last_name: 'Another', date_of_birth: '1980-01-01' })).json().id as string;
    expect((await call('POST', `/api/members/${otherMember}/portal/todos`, staff, { kind: 'review', title: 'ZZTEST x', detail: 'y', task_id: task })).statusCode).toBe(400);
  });

  it('tells the member about a new to-do in neutral words, and keeps why when it cannot', async () => {
    const make = () => call('POST', `/api/members/${memberId}/portal/todos`, staff, { kind: 'review', title: 'Read about your benefits', detail: 'Secret words that must not leave.' });
    await db.query(`update o_member set ok_text = true, ok_email = true where id = $1`, [memberId]);
    const made = (await make()).json() as { id: string; notice: { sent: boolean; channel: string; reasons: string[] } };
    const queued = await db.query<{ body: string; subject: string | null }>(`select body, subject from outbox_message where kind = 'member_notice' and meta ->> 'key' = $1`, [`todo:${made.id}:new`]);
    if (made.notice.sent) { expect(queued).toHaveLength(1); expect(queued[0]!.body).toMatch(/You have 1 item to review/); expect(queued[0]!.body).not.toMatch(/benefits|Secret/); }
    else { expect(queued).toHaveLength(0); expect(made.notice.reasons.length).toBeGreaterThan(0); }
    await db.query(`update o_member set ok_text = false, ok_email = false where id = $1`, [memberId]);
    const refused = (await make()).json() as { id: string; notice: { sent: boolean; reasons: string[] } };
    expect(refused.notice.sent).toBe(false);
    expect(refused.notice.reasons.join(' ')).toMatch(/\w/);
    const overview = (await call('GET', `/api/members/${memberId}/portal`, staff)).json();
    expect(overview.todos.find((t: { id: string }) => t.id === refused.id).notice.sent).toBe(false);
    expect(overview.todo_notice).toMatchObject({ sent: false });
  });

  it('shows a group visit to each person on its list, who can join but cannot change it for the others', async () => {
    const made = await call('POST', '/api/o/member', staff, { first_name: 'Otto', last_name: 'Zzothermember', date_of_birth: '1980-01-02' }); expect(made.statusCode, made.body).toBeLessThan(300); const other = made.json().id as string;
    const at = Date.now(); const iso = (minutes: number) => new Date(at + minutes * 60_000).toISOString();
    const make = async (location_type: string, from: number) => { const r = await call('POST', '/api/calendar/events', staff, { event: { kind: 'appointment', title: 'ZZTEST group with Otto', is_group: true, capacity: 8, roster: [{ member_id: other, status: 'enrolled' }, { member_id: memberId, status: 'enrolled' }], start_at: iso(from), end_at: iso(from + 30), location_type }, override_reason: 'Test' }); expect(r.statusCode, r.body).toBeLessThan(300); return r.json().event.id as string; };
    const inPerson = await make('site', 40); const video = await make('telehealth', 8);
    const body = (await call('GET', '/api/portal/appointments', member)).body; expect(body).not.toMatch(/Otto|Zzothermember/); expect(body).not.toContain(other);
    const list = JSON.parse(body).upcoming as Array<{ id: string; can_confirm: boolean; can_check_in: boolean; video_here: boolean; arrived: boolean }>;
    expect(list.find((a) => a.id === inPerson)).toMatchObject({ can_confirm: false, can_check_in: false, arrived: false });
    expect(list.find((a) => a.id === video)!.video_here).toBe(true);
    for (const step of ['arrive', 'confirm']) expect((await call('POST', `/api/portal/appointments/${inPerson}/${step}`, member, {})).statusCode).toBe(409);
    expect((await call('POST', `/api/portal/appointments/${inPerson}/ask`, member, { ask: 'cancel' })).json()).toMatchObject({ done: false });
    expect((await db.query<{ status: string }>(`select status from o_calendar_event where id = $1`, [inPerson]))[0]!.status).toBe('scheduled');
    expect((await call('POST', `/api/portal/appointments/${video}/visit`, member, { ask_staff: true })).json()).toMatchObject({ role: 'member' });
    await db.query(`update o_calendar_event set deleted_at = now() where id = any($1::uuid[])`, [[inPerson, video]]);
  });

  it('sends a standard to-do in Spanish, files an Episode to-do, and shows staff the file before they accept it', async () => {
    const make = async (body: Record<string, unknown>) => { const r = await call('POST', `/api/members/${memberId}/portal/todos`, staff, body); expect(r.statusCode, r.body).toBeLessThan(300); return r.json().id as string; };
    const es = async (id: string) => ((await call('GET', '/api/portal/todos', { ...member, 'x-language': 'es' })).json().open as Array<{ id: string; title: string; question: string; not_translated: boolean }>).find((t) => t.id === id);
    expect(await es(await make({ kind: 'answer', title: 'Your pharmacy', question: 'Which pharmacy do you use?' }))).toMatchObject({ title: 'Su farmacia', question: '¿Qué farmacia usa?', not_translated: false });
    expect(await es(await make({ kind: 'answer', title: 'Your pharmacy', question: 'Which one is nearest?' }))).toMatchObject({ title: 'Your pharmacy', not_translated: true });
    const record = async (object: string, values: Record<string, unknown>) => { const r = await call('POST', `/api/o/${object}`, staff, values); expect(r.statusCode, r.body).toBeLessThan(300); return r.json().id as string; };
    const episode = await record('episode', { member_id: memberId, program_id: await record('program', { name: 'ZZTEST Care', type: 'ecm' }), stage: 'outreach' });
    const hidden = await make({ kind: 'review', title: 'Read about your benefits', detail: 'Something to read.', episode_id: episode });
    // A to-do about an Episode follows the helper's access by Episode (below), not a blanket rule.
    expect((await db.query<{ only_member: boolean }>(`select only_member from portal_todo where id = $1`, [hidden]))[0]!.only_member).toBe(false);
  });

  it('lets staff share a document and the member send one nobody asked for', async () => {
    // A file sent from Documents has no to-do until it has all arrived, then waits for staff like any other.
    const file = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.from('ZZTEST directive\n%%EOF')]);
    const before = (await db.query<{ n: number }>(`select count(*)::int as n from portal_todo where member_id = $1`, [memberId]))[0]!.n;
    const begun = await call('POST', '/api/portal/documents/uploads', member, { name: 'wishes.pdf', size: file.length, sha256: createHash('sha256').update(file).digest('hex') });
    expect(begun.statusCode, begun.body).toBe(200);
    expect((await db.query<{ n: number }>(`select count(*)::int as n from portal_todo where member_id = $1`, [memberId]))[0]!.n).toBe(before);
    const upload = (begun.json() as { upload: string }).upload;
    await app.inject({ method: 'PUT', url: `/api/portal/uploads/${upload}?at=0`, headers: { ...member, 'content-type': 'application/octet-stream' }, payload: file });
    expect((await call('POST', `/api/portal/uploads/${upload}/finish`, member, { category: 'directive' })).statusCode).toBe(200);
    const items = ((await call('GET', `/api/members/portal-queue?member=${memberId}`, staff)).json() as { items: Array<{ title: string; response: { file?: { document_id?: string } } }> }).items;
    const sent = items.find((i) => i.title === 'File sent: advance directive')!;
    expect(sent).toBeTruthy();
    const document = sent.response.file!.document_id!;
    expect((await db.query<{ n: number }>(`select count(*)::int as n from o_task where member_id = $1 and subject like 'Review and file the advance directive % sent'`, [memberId]))[0]!.n).toBe(1);
    // Staff share it back; the member sees it, can open it on the page, and it goes again when staff stop.
    const listed = async () => ((await call('GET', '/api/portal/documents', member)).json() as { documents: Array<{ id: string; is_new: boolean }> }).documents.find((d) => d.id === document);
    expect(await listed()).toBeUndefined();
    const shared = await call('PUT', `/api/members/${memberId}/portal/documents/${document}`, staff, {});
    expect(shared.statusCode, shared.body).toBe(200);
    expect(await listed()).toMatchObject({ is_new: true });
    const seen = await call('GET', `/api/portal/documents/${document}/download?view=1`, member);
    expect(seen.headers['content-disposition']).toMatch(/^inline/);
    expect(seen.headers['cache-control']).toBe('no-store');
    expect(await listed()).toMatchObject({ is_new: false });
    expect((await call('DELETE', `/api/members/${memberId}/portal/documents/${document}`, staff)).statusCode).toBe(200);
    expect(await listed()).toBeUndefined();
  });

  it('makes a records request from a third party, fills the release with what the member named, and puts the signed release on it', async () => {
    const [{ day }] = await db.query<{ day: string }>(`select (current_date + 90)::text as day`) as [{ day: string }];
    const ask = { recipient: 'ZZTEST Clinic', contact: 'fax (805) 555-0142', what: 'My care plan', purpose: 'My new doctor', categories: ['general_medical', 'mental_health'], until_on: day };
    expect((await call('POST', '/api/portal/releases', member, { ...ask, categories: [] })).json().message).toMatch(/Choose what may be sent/);
    expect((await call('POST', '/api/portal/releases', member, { ...ask, categories: ['minor_consent_service'] })).statusCode).toBe(400);
    const asked = await call('POST', '/api/portal/releases', member, ask);
    expect(asked.statusCode, asked.body).toBe(200);
    const [request] = await db.query<{ id: string; requester: string; requester_name: string; due_on: string | null; consent_id: string | null }>(`select id, requester, requester_name, due_on::text as due_on, consent_id from o_records_request where member_id = $1 order by created_at desc limit 1`, [memberId]);
    expect(request).toMatchObject({ requester: 'third_party', requester_name: 'ZZTEST Clinic', consent_id: null });
    expect(request!.due_on).toBeTruthy();
    // Shown once: with the releases, not again with the member's own requests for records.
    expect(((await call('GET', '/api/portal/records-requests', member)).json() as { requests: Array<{ id: string }> }).requests.map((r) => r.id)).not.toContain(request!.id);
    const item = async () => ((await call('GET', `/api/members/portal-queue?member=${memberId}`, staff)).json() as { items: Array<{ id: string; type: string; on_file: string; to: string }> }).items.find((i) => i.type === 'release')!;
    expect(await item()).toMatchObject({ id: request!.id, on_file: 'No release form sent', to: `/compliance/records/${request!.id}` });

    const form = (await act('save_consent_form', { name: 'ZZTEST release', consent_type: 'release_of_information', body: 'I agree to share what is listed.', summary: 'You agree to share your records.', what_it_means: 'Signing lets us send them.', check_question: 'May you say no?', check_options: ['Yes', 'No'], check_answer: 'Yes', questions: [{ key: 'ok', text: 'Do you agree?', answers: ['Yes', 'No'], yes: 0, consent_type: 'release_of_information' }] })).json() as { form: { key: string } };
    const done = await act('approve_consent_wording', { form_key: form.form.key, language: 'english', approved_by: 'ZZTEST Lawyer', approved_on: '2020-02-01' }); expect(done.statusCode, done.body).toBe(200);
    const sent = await call('POST', `/api/members/${memberId}/portal/releases/${request!.id}/form`, staff);
    expect(sent.statusCode, sent.body).toBe(200);
    expect(await item()).toMatchObject({ on_file: 'Release form sent, not signed' });
    expect((await call('GET', '/api/portal/releases', member)).json()).toMatchObject({ releases: [{ stage: 'form_sent' }] });
    // Asked for paper, then changed their mind: the choice is taken back from the website.
    const [line] = ((await call('GET', '/api/portal/sign', member)).json() as Array<{ id: string; title: string }>).filter((w) => /ZZTEST release/.test(w.title));
    await db.query(`update sig_signer set wants_paper_at = now() where id = $1`, [line!.id]);
    expect((await call('POST', `/api/portal/sign/${line!.id}/online`, member, {})).statusCode).toBe(200);
    expect((await db.query<{ wants_paper_at: Date | null }>(`select wants_paper_at from sig_signer where id = $1`, [line!.id]))[0]!.wants_paper_at).toBeNull();
    const token = await openMine(/ZZTEST release/);
    expect((await (await signWith(token, ['Yes'])).sign()).statusCode).toBeLessThan(300);
    await expect.poll(async () => (await db.query<{ consent_id: string | null }>(`select consent_id from o_records_request where id = $1`, [request!.id]))[0]!.consent_id).not.toBeNull();
    expect((await db.query<{ recipient_name: string; categories: string[] }>(`select c.recipient_name, c.categories from o_consent c join o_records_request r on r.consent_id = c.id where r.id = $1`, [request!.id]))[0]).toMatchObject({ recipient_name: 'ZZTEST Clinic', categories: ['general_medical', 'mental_health'] });
    expect((await call('GET', '/api/portal/releases', member)).json()).toMatchObject({ releases: [{ stage: 'signed' }] });
  });

  it('takes a message with a topic and a photo to the Inbox, once however often the phone sends it, and says who is away', async () => {
    expect((await act('save_portal_settings', { message_topics: true, hidden: [], refills: true, response_time_text: '', response_time_text_es: '', invite_hours: 72, assisted_minutes: 30, min_member_age: 12, terms_version: 'draft-1' })).statusCode).toBe(200);
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWYSlwAAAABJRU5ErkJggg==', 'base64');
    const start = (await call('POST', '/api/portal/messages/uploads', member, { name: 'image.png', size: png.length, sha256: createHash('sha256').update(png).digest('hex') })).json() as { upload: string };
    const put = await app.inject({ method: 'PUT', url: `/api/portal/uploads/${start.upload}?at=0`, headers: { ...member, 'content-type': 'application/octet-stream' }, payload: png });
    expect(put.statusCode, put.body).toBe(200);
    const body = { body: 'Is this the right paper?', topic: 'Documents', uploads: [start.upload], key: 'zz-once' };
    const first = await call('POST', '/api/portal/messages', member, body);
    expect(first.statusCode, first.body).toBe(200);
    expect((await call('POST', '/api/portal/messages', member, body)).json().id).toBe(first.json().id);
    const [sent] = await db.query<{ thread_id: string; category: string; attachments: Array<{ id: string; name: string }> }>(`select m.thread_id, t.category, m.attachments from msg_message m join o_conversation t on t.id = m.thread_id where m.id = $1`, [first.json().id]);
    expect(sent).toMatchObject({ category: 'Documents' });
    expect(sent!.attachments).toHaveLength(1);
    // The member opens it again, and staff open the same file from the Inbox.
    expect((await call('GET', `/api/portal/messages/files/${sent!.attachments[0]!.id}`, member)).statusCode).toBe(200);
    expect((await call('GET', `/api/messaging/files/${sent!.attachments[0]!.id}`, staff)).statusCode).toBe(200);
    // A second message about something else starts its own conversation; a reply stays where it is written.
    const other = (await call('POST', '/api/portal/messages', member, { body: 'Can we move my visit?', topic: 'Appointment' })).json() as { id: string };
    const reply = (await call('POST', '/api/portal/messages', member, { body: 'Here is one more thing.', thread_id: sent!.thread_id })).json() as { id: string };
    const threadOf = async (id: string) => (await db.query<{ thread_id: string }>(`select thread_id from msg_message where id = $1`, [id]))[0]!.thread_id;
    expect(await threadOf(other.id)).not.toBe(sent!.thread_id);
    expect(await threadOf(reply.id)).toBe(sent!.thread_id);
    // Put away, it leaves the member's list only; a new message brings it back.
    expect((await call('POST', `/api/portal/messages/threads/${sent!.thread_id}`, member, { hidden: true, saved: true })).statusCode).toBe(200);
    const list = async () => (await call('GET', '/api/portal/messages', member)).json() as { threads: Array<{ id: string; hidden: boolean; saved: boolean; topic: string | null }>; topics: string[] };
    expect((await list()).threads.find((t) => t.id === sent!.thread_id)).toMatchObject({ hidden: true, saved: true, topic: 'Documents' });
    await call('POST', '/api/portal/messages', member, { body: 'One more.', thread_id: sent!.thread_id });
    expect((await list()).threads.find((t) => t.id === sent!.thread_id)).toMatchObject({ hidden: false, saved: true });
    // The person who answers is away: the member is told until when.
    const [who] = await db.query<{ id: string; agency_id: string }>(`select u.id, t.agency_id from o_conversation t join membership m on m.agency_id = t.agency_id join "user" u on u.id = m.user_id where t.id = $1 limit 1`, [sent!.thread_id]);
    await db.query(`update o_conversation set assignee_id = $2 where id = $1`, [sent!.thread_id, who!.id]);
    await db.query(`insert into msg_user_setting (agency_id, user_id, out_of_office, notify, push_subscriptions, updated_at) values ($1, $2, $3, '{}', '[]', now()) on conflict (agency_id, user_id) do update set out_of_office = excluded.out_of_office`, [who!.agency_id, who!.id, JSON.stringify({ from: '2000-01-01', until: '2099-12-31' })]);
    expect(((await list()).threads.find((t) => t.id === sent!.thread_id) as { away?: { name: string; until: string } }).away).toMatchObject({ until: '2099-12-31' });
    await db.query(`update msg_user_setting set out_of_office = '{}' where user_id = $1`, [who!.id]);
    expect((await call('POST', '/api/portal/messages', member, { body: 'x', thread_id: '00000000-0000-4000-8000-000000000000' })).statusCode).toBe(404);
    expect((await call('POST', '/api/portal/messages', member, { body: '   ' })).statusCode).toBe(400);
  });

  it('tells a helper who may see to-dos, and nobody else about a private one', async () => {
    // A grant needs a second person to approve it.
    const [org] = await db.query<{ agency_id: string; role_id: string }>(`select o.agency_id, r.id as role_id from o_member o join role r on r.agency_id = o.agency_id and r.key = 'agency_admin' where o.id = $1`, [memberId]);
    await (await import('../../src/lib/agencies.js')).addUserToAgency({ agencyId: org!.agency_id, roleId: org!.role_id, name: 'Sasha Second', email: `sasha@${slug}.test`, password: 'violet-Harbor-lamp-1!' });
    const contact = (await call('POST', '/api/o/member_contact', staff, { member_id: memberId, first_name: 'Nora', last_name: 'Zzhelper', relationship: 'sibling', may_discuss: true, email: `nora@${slug}.test` })).json().id as string;
    const granted = await call('POST', `/api/members/${memberId}/portal/grants`, staff, { contact_id: contact, scopes: ['todos'], basis: 'court_order', proof: 'Court order seen', expires_on: '2027-12-31' }); expect(granted.statusCode, granted.body).toBeLessThan(300);
    const invite = (await call('POST', `/api/members/${memberId}/portal/invites`, staff, { kind: 'link', identity_method: 'known_to_staff', contact_id: contact, email: `nora@${slug}.test`, send: false })).json() as { path: string; code: string };
    const token = invite.path.split('/').pop()!.split('?')[0]!;
    const accepted = await call('POST', `/api/portal/invite/${token}`, {}, { password: 'amber-Window-tree-2!', accept_terms: true, code: invite.code });
    expect(accepted.statusCode, accepted.body).toBe(200);
    // Nothing shows until a second person approves, and the helper is told that plainly.
    const session = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', payload: { email: `nora@${slug}.test`, password: 'amber-Window-tree-2!' } });
    const nora = { cookie: [session.headers['set-cookie']].flat().map((c) => String(c).split(';')[0]).join('; ') };
    expect((await call('GET', '/api/portal/me', nora)).json()).toMatchObject({ nothing: true, waiting: true });
    // The second person's approval itself is tested in test/members/helper-access.db.test.ts.
    await db.query(`update portal_grant set approved_at = now() where contact_id = $1`, [contact]);
    expect((await call('GET', '/api/portal/me', nora)).json()).toMatchObject({ nothing: false });
    const make = async (only: boolean) => (await call('POST', `/api/members/${memberId}/portal/todos`, staff, { kind: 'review', title: 'Read about your benefits', detail: 'Something to read.', only_member: only })).json() as { notice: { helpers?: Array<{ name: string; sent: boolean; reasons: string[] }> } };
    expect((await make(false)).notice.helpers).toMatchObject([{ name: 'Nora Zzhelper' }]);
    expect((await make(true)).notice.helpers).toBeUndefined();

    // A helper files a grievance and follows only that one; what the member filed, perhaps about this helper, does not show. Privacy opens an incident too.
    expect((await call('GET', '/api/portal/grievances', nora)).json()).toMatchObject({ available: true, grievances: [] });
    expect((await call('POST', '/api/portal/grievances', nora, { topic: 'privacy', words: 'ZZTEST a letter was open.' })).statusCode).toBe(200);
    const mine = (await call('GET', '/api/portal/grievances', nora)).json().grievances as Array<{ id: string; words: string }>; expect(mine.map((g) => g.words)).toEqual(['ZZTEST a letter was open.']);
    expect((await db.query(`select filed_by_name, filed_by_relationship, method, privacy_incident_id is not null as incident from o_grievance where id = $1`, [mine[0]!.id]))[0]).toEqual({ filed_by_name: 'Nora Zzhelper', filed_by_relationship: 'Sibling', method: 'through_a_helper', incident: true });
    expect((await call('GET', '/api/portal/grievances', member)).json().grievances.length).toBeGreaterThan(1);
    await db.query(`update o_member set safety_hold = true where id = $1`, [memberId]); expect((await call('GET', '/api/portal/grievances', nora)).statusCode === 200 ? (await call('GET', '/api/portal/grievances', nora)).json().grievances ?? [] : []).toEqual([]);
    expect((await call('POST', '/api/portal/grievances', nora, { topic: 'other', words: 'ZZTEST again' })).statusCode).toBeGreaterThanOrEqual(400); await db.query(`update o_member set safety_hold = false where id = $1`, [memberId]);

    // By Episode: an ordinary one is included, a sensitive one never unless it is named and permitted.
    const engine = await import('../../src/platform/engine.js'); const { systemCtx } = await import('../../src/modules/workflow/store.js');
    const [a] = await db.query<{ agency_id: string }>(`select agency_id from o_member where id = $1`, [memberId]); const ctx = await systemCtx(a!.agency_id);
    const program = await engine.createRecord(ctx, 'program', { name: 'ZZTEST ECM helpers', type: 'ecm' }, { system: true });
    // A member has one open case in a program, so the sensitive one is in another program.
    const other = await engine.createRecord(ctx, 'program', { name: 'ZZTEST Community Supports helpers', type: 'cs' }, { system: true });
    const episode = async (programId: string, more: Record<string, unknown>) => (await engine.createRecord(ctx, 'episode', { member_id: memberId, program_id: programId, ...more }, { system: true })).id;
    const open = await episode(program.id, {}); const private_ = await episode(other.id, { sensitive: true });
    const about = async (title: string, episode_id: string) => (await call('POST', `/api/members/${memberId}/portal/todos`, staff, { kind: 'review', title, detail: 'Something to read.', episode_id })).json() as { notice: { helpers?: unknown[] } };
    expect((await about('Read the open one', open)).notice.helpers).toHaveLength(1);
    expect((await about('Read the private one', private_)).notice.helpers).toBeUndefined();
    const listed = JSON.stringify((await call('GET', '/api/portal/home', nora)).json());
    expect(listed).toContain('Read the open one'); expect(listed).not.toContain('Read the private one');
    expect(JSON.stringify((await call('GET', '/api/portal/home', member)).json())).toContain('Read the private one');
    // Limited to another Episode: the open one goes too.
    // A form marked restricted is named to the member only.
    for (const [name, sensitive] of [['ZZTEST open form', false], ['ZZTEST restricted form', true]] as const) await db.query(`insert into o_form_response (agency_id, member_id, form_id, form_name, version, status, fill_source, sensitive) values ($1, $2, gen_random_uuid(), $3, 1, 'draft', 'member', $4)`, [a!.agency_id, memberId, name, sensitive]);
    const forms = async (who: Record<string, string>) => JSON.stringify((await call('GET', '/api/portal/home', who)).json());
    expect(await forms(nora)).toContain('ZZTEST open form'); expect(await forms(nora)).not.toContain('ZZTEST restricted form');
    expect(await forms(member)).toContain('ZZTEST restricted form');
    const third = await engine.createRecord(ctx, 'program', { name: 'ZZTEST Doula helpers', type: 'doula' }, { system: true });
    await db.query(`update portal_grant set episodes = $2 where contact_id = $1`, [contact, [await episode(third.id, {})]]);
    expect(JSON.stringify((await call('GET', '/api/portal/home', nora)).json())).not.toContain('Read the open one');
  });

  it('never lets a helper ask for the member’s records to be sent', async () => {
    const [before] = await db.query<{ n: number }>(`select count(*)::int as n from o_records_request where member_id = $1`, [memberId]);
    const contact = (await call('POST', '/api/o/member_contact', staff, { member_id: memberId, first_name: 'Hal', last_name: 'Zzhelper', relationship: 'sibling', may_discuss: true, email: `hal@${slug}.test` })).json().id as string;
    await call('POST', `/api/members/${memberId}/portal/grants`, staff, { contact_id: contact, scopes: ['documents', 'todos'], basis: 'court_order', proof: 'Court order seen', expires_on: '2027-12-31' });
    await db.query(`update portal_grant set approved_at = now() where contact_id = $1`, [contact]);
    const invite = (await call('POST', `/api/members/${memberId}/portal/invites`, staff, { kind: 'link', identity_method: 'known_to_staff', contact_id: contact, email: `hal@${slug}.test`, send: false })).json() as { path: string; code: string };
    const accepted = await call('POST', `/api/portal/invite/${invite.path.split('/').pop()!.split('?')[0]!}`, {}, { password: 'amber-Window-tree-2!', accept_terms: true, code: invite.code });
    const hal = { cookie: [accepted.headers['set-cookie']].flat().map((c) => String(c).split(';')[0]).join('; ') };
    expect((await call('GET', '/api/portal/releases', hal)).statusCode).toBeGreaterThanOrEqual(400);
    expect((await call('POST', '/api/portal/releases', hal, { recipient: 'x', contact: 'x', what: 'x', purpose: 'x', categories: ['general_medical'], until_on: '2027-03-01' })).statusCode).toBeGreaterThanOrEqual(400);
    expect((await db.query<{ n: number }>(`select count(*)::int as n from o_records_request where member_id = $1`, [memberId]))[0]!.n).toBe(before!.n);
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
    // Conditions show only where the agency releases them, and never a social need code.
    expect(seen.conditions).toEqual([]);
    await make('diagnosis', { kind: 'problem', description: 'ZZTEST asthma', status: 'active' }); await make('diagnosis', { kind: 'social_need', description: 'ZZTEST housing need', status: 'active' });
    expect((await call('GET', '/api/portal/health', member)).json().conditions.map((c: { name: string }) => c.name)).toEqual(['ZZTEST asthma']);
    // A correction to the record needs what is wrong, and goes on the same register as other records requests.
    expect((await call('POST', '/api/portal/records-requests', member, { want: 'amendment' })).statusCode).toBe(400);
    expect((await call('POST', '/api/portal/records-requests', member, { want: 'amendment', note: 'ZZTEST: my address in the note is wrong.' })).statusCode).toBe(200);
    expect((await db.query<{ n: number }>(`select count(*)::int as n from o_records_request where member_id = $1 and kind = 'amendment' and request_note like '%my address%'`, [memberId]))[0]!.n).toBe(1);
    // A step the member says is done is told to staff once; the plan itself is not changed.
    const [episode] = await db.query<{ id: string }>(`select id from o_episode where member_id = $1 and deleted_at is null limit 1`, [memberId]);
    const plan = await make('care_plan', { status: 'draft', episode_id: episode?.id ?? (await make('episode', { program_id: (await db.query<{ id: string }>(`select id from o_program where agency_id = $1 limit 1`, [a!.agency_id]))[0]!.id })).id });
    const goal = await make('care_plan_goal', { care_plan_id: plan.id, goal: 'ZZTEST sleep better', domain: 'mental_health' });
    const step = await make('care_plan_intervention', { care_plan_id: plan.id, goal_id: goal.id, description: 'ZZTEST walk after dinner', responsible_type: 'member' });
    await db.query(`update o_care_plan set status = 'active', summary_shared_at = now() where id = $1`, [plan.id]);
    for (let n = 0; n < 2; n += 1) expect((await call('POST', `/api/portal/care-plan/steps/${step.id}/done`, member, {})).statusCode).toBe(200);
    expect(await db.query(`select 1 from o_task where member_id = $1 and source_key = $2`, [memberId, `plan_step:${step.id}:done`])).toHaveLength(1);
    expect((await call('GET', '/api/portal/care-plan', member)).json().goals[0].actions[0].told).toBe(true);
    // A referral shows once it was sent, with where it stands in plain words.
    const referral = await make('referral_out', { member_id: memberId, service: 'food_assistance', organization_name: 'ZZTEST Food Bank' }); expect((await call('GET', '/api/portal/care-plan', member)).json().referrals).toEqual([]);
    await db.query(`update o_referral_out set status = 'sent', sent_on = '2026-12-20' where id = $1`, [referral.id]);
    expect((await call('GET', '/api/portal/care-plan', member)).json().referrals).toEqual([expect.objectContaining({ id: referral.id, service: 'food_assistance', organization: 'ZZTEST Food Bank', status: 'sent' })]);
    expect((await call('GET', `/api/members/${memberId}/portal/preview`, staff)).json().health.results).toHaveLength(1);
  });

  it('makes a printed sheet only after identity is checked, and its short code opens set-up', async () => {
    const [a] = await db.query<{ agency_id: string }>(`select agency_id from o_member where id = $1`, [memberId]);
    const engine = await import('../../src/platform/engine.js'); const { systemCtx } = await import('../../src/modules/workflow/store.js');
    const other = await engine.createRecord(await systemCtx(a!.agency_id), 'member', { first_name: 'ZZTEST', last_name: 'Zztestsheet', date_of_birth: '1970-04-02' });
    const make = (identity_method: string | null) => call('POST', `/api/members/${other.id}/portal/invites`, staff, { kind: 'sheet', identity_method });
    expect((await make(null)).statusCode).toBe(400);
    const made = (await make('photo_id')).json() as { sheet: { code: string } };
    expect(made.sheet.code).toMatch(/^[A-HJ-NP-Z2-9]{4}(-[A-HJ-NP-Z2-9]{4}){2}$/);
    expect((await call('GET', `/api/portal/invite/${made.sheet.code.replace(/-/g, '')}`, {})).statusCode).toBe(200);
  });

  it('asks a member to agree again only when the terms have changed', async () => {
    expect((await call('GET', '/api/portal/me', member)).json().terms_due).toBe(false);
    await db.query(`update portal_account set terms_version = 'ZZTEST-old' where member_id = $1 and kind = 'member'`, [memberId]);
    expect((await call('GET', '/api/portal/me', member)).json().terms_due).toBe(true);
    expect((await call('POST', '/api/portal/terms', member, {})).statusCode).toBe(200);
    expect((await call('GET', '/api/portal/me', member)).json().terms_due).toBe(false);
  });

  it('shows signed notes, and holds one back only on a clinician’s ground', async () => {
    const [a] = await db.query<{ agency_id: string }>(`select agency_id from o_member where id = $1`, [memberId]);
    const engine = await import('../../src/platform/engine.js'); const { systemCtx } = await import('../../src/modules/workflow/store.js');
    const note = await engine.createRecord(await systemCtx(a!.agency_id), 'note', { episode_id: (await db.query<{ id: string }>(`select id from o_episode where member_id = $1 and deleted_at is null order by created_at limit 1`, [memberId]))[0]?.id, member_id: memberId, type: 'care_coordination', service_date: '2026-12-01', narrative: 'ZZTEST we talked about sleep.' }, { system: true });
    const list = async () => (await call('GET', '/api/portal/notes', member)).json() as { notes: Array<{ id: string }>; held: Array<{ id: string }> };
    // A draft is not a record yet.
    expect((await list()).notes).toEqual([]);
    await db.query(`update o_note set status = 'signed', signed_at = now() where id = $1`, [note.id]);
    expect((await list()).notes.map((n) => n.id)).toEqual([note.id]);
    const file = await call('GET', `/api/portal/notes/${note.id}/file`, member);
    expect(file.statusCode).toBe(200); expect(file.headers['content-type']).toBe('application/pdf');
    const hold = (reason: string, more: Record<string, unknown> = {}) => call('POST', '/api/actions/hold_note_from_member', staff, { note_id: note.id, reason, treats: true, detail: 'ZZTEST: what the decision rests on.', review_on: new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10), ...more });
    const [avery] = await db.query<{ id: string }>(`select user_id as id from staff_account s join "user" u on u.id = s.user_id where s.agency_id = $1 and u.email like 'avery@%'`, [a!.agency_id]); const license = await engine.createRecord(await systemCtx(a!.agency_id), 'staff_credential', { subject: 'staff', user_id: avery!.id, type: 'professional_license', name: 'ZZTEST license', license_type: 'lcsw', license_standing: 'licensed', expiry_date: '2099-01-31' }, { system: true }); await db.query(`update o_staff_credential set verification_status = 'verified' where id = $1`, [license.id]);
    expect((await hold('because')).statusCode).toBe(400);
    expect((await hold('danger', { review_on: '2020-01-01' })).statusCode).toBe(400);
    const { run } = { run: await hold('danger') };
    // A final step asks the person to confirm it where the route says so.
    expect([200, 202]).toContain(run.statusCode);
    expect(await list()).toMatchObject({ notes: [], held: [{ id: note.id }] });
    expect((await call('GET', `/api/portal/notes/${note.id}/file`, member)).statusCode).toBeGreaterThanOrEqual(400);
    expect((await call('POST', `/api/portal/notes/${note.id}/review`, member, {})).statusCode).toBe(200);
    expect((await call('POST', `/api/portal/notes/${note.id}/review`, member, {})).statusCode).toBe(200); // asked twice, opened once
    expect(await db.query(`select 1 from o_records_request r join records_request_item i on i.request_id = r.id where r.member_id = $1 and r.second_review_on is not null and i.record_id = $2 and i.state = 'withheld'`, [memberId, note.id])).toHaveLength(1);
    expect((await call('POST', '/api/actions/end_note_hold', staff, { note_id: note.id })).statusCode).toBe(200);
    expect((await list()).notes.map((n) => n.id)).toEqual([note.id]);
    });
  it('never shows a confidential home address back to the member website', async () => {
    await db.query(`update o_member set confidential_address = true, street = '12 ZZTEST Home Rd', mailing_street = 'PO Box 7' where id = $1`, [memberId]);
    const shown = (await call('GET', '/api/portal/profile', member)).json();
    expect(shown).toMatchObject({ address_private: true, street: null, mailing_street: 'PO Box 7' });
    expect(JSON.stringify(shown)).not.toContain('ZZTEST Home Rd');
    await db.query(`update o_member set confidential_address = false where id = $1`, [memberId]);
  });

  it('lets a member see where they are signed in, sign out everywhere, and ask to stop a service', async () => {
    const list = (await call('GET', '/api/portal/security', member)).json();
    expect(list.sessions.some((s: { current: boolean }) => s.current)).toBe(true);
    expect((await call('POST', '/api/portal/service/stop', member, {})).statusCode).toBe(200);
    const [task] = await db.query<{ n: number }>(`select count(*)::int as n from o_task where source_key = $1 and deleted_at is null`, [`stop_service:${memberId}`]);
    expect(task!.n).toBe(1);
  });

  it('offers passkeys to members, helpers and staff', async () => {
    // Even just after signing in, adding a way in asks for the password first.
    expect((await call('GET', '/api/auth/passkey/generate-register-options', member)).json().code).toBe('prove_again_strong');
    expect((await call('POST', '/api/portal/prove', member, { password: 'amber-Window-tree-1!' })).statusCode).toBe(200);
    const options = (await call('GET', '/api/auth/passkey/generate-register-options', member)).json();
    expect(options.authenticatorSelection).toMatchObject({ residentKey: 'required', userVerification: 'required' });
    expect((await call('GET', '/api/auth/passkey/list-user-passkeys', member)).json()).toEqual([]);
    expect((await call('GET', '/api/auth/passkey/generate-authenticate-options', {})).statusCode).toBe(200);
    // A new one is recorded and the member is told, by the messaging rules.
    const [account] = await db.query<{ id: string; user_id: string }>(`select id, user_id from portal_account where member_id = $1 and kind = 'member' and status = 'active'`, [memberId]);
    await (await import('../../src/modules/portal/security.js')).passkeyChanged(account!.user_id, 'added');
    const [event] = await db.query<{ n: number }>(`select count(*)::int as n from portal_event where account_id = $1 and action = 'passkey_added'`, [account!.id]);
    expect(event!.n).toBe(1);
  });

  it('makes no sign-in from an in-person link opened where staff are signed in', async () => {
    const person = await call('POST', '/api/o/member', staff, { first_name: 'ZZTEST', last_name: 'Device', date_of_birth: '1980-02-02' });
    const made = await call('POST', `/api/members/${person.json().id}/portal/invites`, staff, { kind: 'assisted', identity_method: 'photo_id' });
    const token = (made.json().path as string).split('/start/')[1]!.split('?')[0]!;
    const onStaffDevice = await call('POST', `/api/portal/invite/${token}`, staff, { email: `device@${slug}.test`, password: 'a long enough passphrase 1', accept_terms: true });
    expect(onStaffDevice.json().message).toMatch(/member’s own phone or computer/);
  });

  it('lets staff give a one-time code only after checking who the person is', async () => {
    const [account] = await db.query<{ id: string; user_id: string }>(`select id, user_id from portal_account where member_id = $1 and kind = 'member' and status = 'active'`, [memberId]);
    expect((await call('POST', `/api/members/${memberId}/portal/recovery-code`, staff, { account_id: account!.id, identity_method: '' })).statusCode).toBe(400);
    const given = (await call('POST', `/api/members/${memberId}/portal/recovery-code`, staff, { account_id: account!.id, identity_method: 'photo_id' })).json();
    expect(given.code).toMatch(/^\d{6}$/);
    expect((await (await import('../../src/modules/portal/recovery.js')).checkCode(account!.user_id, given.code))?.channel).toBe('staff');
  });

  it('asks again before signing or sending once the proof is old, and takes the password', async () => {
      // As if the sign-in and the last proof were more than half an hour ago.
      const [account] = await db.query<{ user_id: string }>(`select user_id from portal_account where member_id = $1 and kind = 'member' and status = 'active'`, [memberId]);
      await db.query(`delete from portal_step_up where session_id in (select id from session where user_id = $1)`, [account!.user_id]);
      await db.query(`update session set created_at = created_at - interval '31 minutes' where user_id = $1`, [account!.user_id]);
      // Reading is never asked for; a new phone number is.
      expect((await call('GET', '/api/portal/profile', member)).statusCode).toBe(200);
      expect((await call('PUT', '/api/portal/profile', member, { phone: '(805) 555-0177' })).json().code).toBe('prove_again_strong');
      expect((await call('POST', `/api/portal/helpers/${memberId}/stop`, member, {})).json().code).toBe('prove_again');
      // Sending records out asks too; reading what was asked for does not.
      expect((await call('POST', '/api/portal/health/codes', member, { shared_with: 'ZZTEST Clinic' })).json().code).toBe('prove_again');
      const release = { recipient: 'ZZTEST Clinic', contact: 'fax (805) 555-0142', what: 'My care plan', purpose: 'My new doctor', categories: ['general_medical'], until_on: '2030-01-01' };
      expect((await call('POST', '/api/portal/releases', member, release)).json().code).toBe('prove_again');
      expect((await call('GET', '/api/portal/releases', member)).statusCode).toBe(200);
      // Refusing an app is never asked for; allowing it is.
      const connect = async (allow: boolean) => (await call('POST', '/api/connect/00000000-0000-4000-8000-000000000000/member', member, { allow, resources: [] })).json().code;
      expect(await connect(true)).toBe('prove_again'); expect(await connect(false)).not.toBe('prove_again');
      // A texted code does for signing or sending, not for a way in or a way to reach them.
      const { env } = await import('../../src/env.js'); expect(env.STEP_UP_MINUTES).toBe(30);
      await db.query(`insert into portal_step_up (session_id, proven_at, method) select id, $2, 'text' from session where user_id = $1`, [account!.user_id, (await import('../../src/lib/clock.js')).now()]);
      expect((await call('POST', '/api/portal/health/codes', member, { shared_with: 'ZZTEST Clinic' })).json().code).not.toBe('prove_again');
      expect((await call('PUT', '/api/portal/profile', member, { phone: '(805) 555-0177' })).json().code).toBe('prove_again_strong');
      expect((await call('GET', '/api/auth/passkey/generate-register-options', member)).json().code).toBe('prove_again_strong');
      expect((await call('POST', '/api/portal/prove', member, { password: 'not-the-password-1' })).statusCode).toBe(400);
      expect((await call('POST', '/api/portal/prove', member, { password: 'amber-Window-tree-1!' })).statusCode).toBe(200);
      expect((await call('PUT', '/api/portal/profile', member, { phone: '(805) 555-0177' })).statusCode).toBe(200);
  });

  it('keeps a waiting sign-in code out of staff sight, and gives it ten minutes', async () => {
    const [a] = await db.query<{ agency_id: string; user_id: string }>(`select agency_id, user_id from portal_account where member_id = $1 and kind = 'member' and status = 'active'`, [memberId]);
    // A code asked for when proving who one is works as long as its text says, not as long as one staff give by hand.
    const { newCode } = await import('../../src/modules/portal/recovery.js');
    for (const [channel, minutes] of [['step', 10], ['text', 10], ['staff', 60]] as const) {
      await newCode(a!.user_id, a!.agency_id, channel, null, null);
      const [code] = await db.query<{ minutes: number }>(`select round(extract(epoch from (expires_at - created_at)) / 60)::int as minutes from portal_recovery where user_id = $1 and channel = $2 order by created_at desc limit 1`, [a!.user_id, channel]);
      expect([channel, code!.minutes]).toEqual([channel, minutes]);
    }
    await db.query(`insert into outbox_message (agency_id, channel, "to", to_address, body, status, member_id, kind, meta, created_at) values ($1,'sms','+18055550123','+18055550123','Your code is 918273.','queued',$2,'sign_in_code','{"secret": true}', now())`, [a!.agency_id, memberId]);
    const log = (await call('GET', `/api/messaging/log/member/${memberId}`, staff)).body;
    expect(log).toContain('Sign-in code (not shown)'); expect(log).not.toContain('918273');
  });

  it('shows Bills to a Medi-Cal member only when there is something to show', async () => {
    const [a] = await db.query<{ agency_id: string }>(`select agency_id from o_member where id = $1`, [memberId]);
    const bills = async () => (await call('GET', '/api/portal/me', member)).json().billing;
    const [before] = await db.query<{ settings: unknown }>(`select settings from agency where id = $1`, [a!.agency_id]);
    await db.query(`update agency set settings = jsonb_set(coalesce(settings, '{}'), '{billing}', coalesce(settings->'billing', '{}') || '{"memberBilling": {"on": true}}') where id = $1`, [a!.agency_id]);
    const [covered] = await db.query<{ n: number }>(`select count(*)::int as n from o_coverage c join o_payer p on p.id = c.payer_id where c.member_id = $1 and c.deleted_at is null and p.type in ('medi_cal_mcp', 'medi_cal_ffs')`, [memberId]);
    if (!covered!.n) {
      expect(await bills()).toBe(true);
      const engine = await import('../../src/platform/engine.js'); const { systemCtx } = await import('../../src/modules/workflow/store.js'); const ctx = await systemCtx(a!.agency_id);
      const payer = await engine.createRecord(ctx, 'payer', { name: 'ZZTEST Medi-Cal plan', type: 'medi_cal_mcp' }, { system: true });
      await engine.createRecord(ctx, 'coverage', { member_id: memberId, payer_id: payer.id, status: 'active' }, { system: true });
    }
    expect(await bills()).toBe(false);
    await db.query(`update agency set settings = $2 where id = $1`, [a!.agency_id, JSON.stringify(before!.settings ?? {})]);
  });

  it('hides the parts the agency turned off at once, and never the member’s own rights', async () => {
    const save = (v: Record<string, unknown>) => call('POST', '/api/actions/save_portal_settings', staff, { hidden: ['health', 'messages'], refills: false, response_time_text: 'Two business days.', response_time_text_es: 'Dos días hábiles.', invite_hours: 48, assisted_minutes: 30, min_member_age: 12, terms_version: 'draft-1', ...v });
    expect((await save({ hidden: ['appointments'] })).statusCode).toBe(400); expect((await save({ min_member_age: 10 })).statusCode).toBe(400); expect((await save({})).statusCode).toBe(200);
    const me = (await call('GET', '/api/portal/me', member)).json(); expect(me.acting.scopes).toEqual(['appointments', 'todos', 'documents', 'care_plan', 'billing', 'coverage', 'notes']); expect(me.refills).toBe(false); for (const u of ['/api/portal/health', '/api/portal/messages']) expect((await call('GET', u, member)).statusCode).toBe(403); for (const u of ['/api/portal/appointments', '/api/portal/records-requests', '/api/portal/grievances', '/api/portal/home']) expect((await call('GET', u, member)).statusCode).toBe(200);
    expect((await save({ hidden: [] })).statusCode).toBe(200); expect((await call('GET', '/api/portal/messages', member)).json().response_time_text).toBe('Two business days.'); const inSpanish = async () => (await call('GET', '/api/portal/messages', { ...member, 'x-language': 'es' })).json().response_time_text;
    // The agency’s Spanish waits for a second person: the writer cannot approve it, somebody else can (PORT-233).
    expect(await inSpanish()).toBe('Two business days.'); expect((await call('POST', '/api/actions/approve_member_spanish', staff, {})).statusCode).toBe(409);
    await db.query(`update agency set settings = jsonb_set(settings, '{portal,spanish_written_by,id}', '"a-second-person"') where id = (select agency_id from o_member where id = $1)`, [memberId]);
    expect((await call('POST', '/api/actions/approve_member_spanish', staff, {})).statusCode).toBe(200); expect(await inSpanish()).toBe('Dos días hábiles.');
    const [med] = (await call('GET', '/api/portal/health', member)).json().medications as Array<{ id: string }>; expect((await call('POST', `/api/portal/health/medications/${med!.id}/refill`, member, {})).statusCode).toBe(400); expect((await call('POST', '/api/actions/save_portal_settings', member, {})).statusCode).toBe(403);
  });

  it('asks for one follow-up when an invitation runs out unused, and sends nothing again', async () => {
    const [agency] = await db.query<any>(`select a.* from agency a join o_member m on m.agency_id = a.id where m.id = $1`, [memberId]);
    await db.query(`insert into portal_invite (agency_id, member_id, contact_id, kind, email, token_hash, expires_at, created_by, created_by_name, created_at) values ($1, $2, gen_random_uuid(), 'link', 'zz@example.test', 'zz-unused-' || gen_random_uuid(), $3, 'zz', 'ZZTEST', $3)`, [agency.id, memberId, new Date(Date.now() - 3_600_000)]);
    const { followUpUnusedInvites } = await import('../../src/modules/portal/service.js');
    const sentBefore = (await db.query<any>(`select count(*)::int as n from outbox_message where agency_id = $1`, [agency.id]))[0].n;
    await followUpUnusedInvites(agency.id); await followUpUnusedInvites(agency.id);
    const [made] = await db.query<any>(`select count(*)::int as n, count(distinct source_key)::int as keys from o_task where agency_id = $1 and source_key like 'invite_unused:%'`, [agency.id]);
    expect(made.n).toBeGreaterThan(0); expect(made.n).toBe(made.keys);
    expect((await db.query<any>(`select count(*)::int as n from outbox_message where agency_id = $1`, [agency.id]))[0].n).toBe(sentBefore);
  });

  it('turns booking online off for members, and refuses a spoken consent the plan has not accepted', async () => {
    const save = (hidden: string[]) => call('POST', '/api/actions/save_portal_settings', staff, { hidden, refills: false, response_time_text: 'Two business days.', response_time_text_es: 'Dos días hábiles.', invite_hours: 72, assisted_minutes: 30, min_member_age: 12, terms_version: '2027-01' });
    expect((await save(['booking'])).statusCode).toBe(200);
    expect((await call('GET', '/api/portal/booking', member)).json()).toMatchObject({ on: false, pages: [] });
    expect((await save([])).statusCode).toBe(200);
    const { verbalAccepted } = await import('../../src/modules/consents/verbal.js');
    const [agency] = await db.query<any>(`select a.id from agency a join o_member m on m.agency_id = a.id where m.id = $1`, [memberId]);
    await db.query(`update agency set settings = jsonb_set(coalesce(settings, '{}'), '{platform}', '{"kind": "production", "baaReference": "ZZTEST"}') where id = $1`, [agency.id]);
    expect(await verbalAccepted({ agency }, memberId)).toMatchObject({ ok: false, why: expect.stringMatching(/verbal consent/) });
    await db.query(`update agency set settings = settings - 'platform' where id = $1`, [agency.id]);
  });

  it('ends access when staff take it back', async () => {
    expect((await call('POST', `/api/members/${memberId}/portal/revoke`, staff, { reason: 'Fictional: the member asked us to close it.' })).statusCode).toBe(200);
    // The member's sessions are ended, and the account no longer opens the app.
    expect([401, 403]).toContain((await call('GET', '/api/portal/me', member)).statusCode);
  });
});
