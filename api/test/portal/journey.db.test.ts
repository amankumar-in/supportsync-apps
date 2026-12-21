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
    expect(JSON.stringify((await call('GET', `/api/members/${memberId}/portal`, staff)).json().records_requests)).toContain('My care plan and visit notes');
    // What staff would see as the member, without changing anything.
    const preview = (await call('GET', `/api/members/${memberId}/portal/preview`, staff)).json();
    expect(preview).toMatchObject({ self: true, as: 'Mila Zztestportal' });
  });

  it('ends access when staff take it back', async () => {
    expect((await call('POST', `/api/members/${memberId}/portal/revoke`, staff, { reason: 'Fictional: the member asked us to close it.' })).statusCode).toBe(200);
    // The member's sessions are ended, and the account no longer opens the app.
    expect([401, 403]).toContain((await call('GET', '/api/portal/me', member)).statusCode);
  });
});
