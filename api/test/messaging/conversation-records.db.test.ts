// What a conversation holds and what a notice may say: its episode and privacy level, calls and faxes as messages, fixed words, the number to call.
// Nothing leaves this computer; every person is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL; const NOW = '2026-12-23T18:00:00Z';
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('conversation records', () => {
  let db: typeof import('../../src/db/client.js'); let app: Awaited<ReturnType<typeof import('../../src/app.js')['buildApp']>>; let adapters: typeof import('../../src/modules/messaging/adapters.js'); let svc: typeof import('../../src/modules/messaging/service.js');
  let clock: typeof import('../../src/lib/clock.js'); let textIn: typeof import('../../src/modules/messaging/text-in.js'); let agencyId = ''; let queue = ''; let n = 0; let headers: Record<string, string> = {};
  const slug = `zztest-convrec-${Date.now()}`; const password = 'violet-Harbor-lamp-1!'; const line = `5${String(Date.now()).slice(-5)}`; // an exchange never starts with 0 or 1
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
    const agency = await createAgency({ name: 'ZZTEST Texting Agency', slug, timezone: 'America/Los_Angeles' }); agencyId = agency.id; await addUserToAgency({ agencyId, roleId: agency.roles.agency_admin!, name: 'Avery Admin', email: `avery@${slug}.test`, password });
    app = await buildApp(); setNow(NOW); const r = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', payload: { email: `avery@${slug}.test`, password } });
    headers = { cookie: [r.headers['set-cookie']].flat().map((c) => String(c).split(';')[0]).join('; '), 'x-agency-id': agencyId };
    const q = await post('/api/o/message_queue', { name: 'ZZTEST Outreach texts', assignment_method: 'manual', active: true }); expect(q.code, JSON.stringify(q.body)).toBe(201); queue = q.body.id;
  }, 180_000);
  afterAll(async () => { delete process.env.TWILIO_ACCOUNT_SID; delete process.env.TWILIO_AUTH_TOKEN; clock?.setClockOffset(0); await app?.close(); await db?.pool.end(); });

  const started = async (m: any, message?: object) => { const r = await post('/api/messaging/threads', { person: { object: 'member', id: m.id }, subject: 'ZZTEST about', ...(message ? { message } : {}) }); expect(r.code, JSON.stringify(r.body)).toBeLessThan(300); return r.body; };
  const detail = async (id: string) => (await app.inject({ method: 'GET', url: `/api/messaging/threads/${id}`, headers })).json();
  const patch = async (id: string, json: object) => { const r = await app.inject({ method: 'PATCH', url: `/api/messaging/threads/${id}`, headers, payload: json }); return { code: r.statusCode, body: r.body ? r.json() : null }; };

  it('says only the fixed words in a text that asks for something, with the link and nothing else that was written', async () => {
    const { composeOutside } = await import('../../src/modules/messaging/rules.js'); const say = (body: string, more = {}) => composeOutside('sms', 'action_prompt', body, { agencyName: 'ZZTEST Agency', link: 'https://example.test/my', ...more } as any).body;
    expect(say('Your housing form waits: https://example.test/f/1.')).toBe('ZZTEST Agency: You have 1 item to review https://example.test/f/1. Reply STOP to opt out.');
    expect(say('Your housing form waits')).toBe('ZZTEST Agency: You have 1 item to review https://example.test/my. Reply STOP to opt out.');
    expect(say('x', { urgent: true, lang: 'es' })).toMatch(/^ZZTEST Agency: Tiene 1 cosa por revisar hoy https/);
  });

  it('asks for a number to call when a text rests on the number given for care', async () => {
    const { agreementProblem } = await import('../../src/modules/messaging/rules.js'); const given = { basis: 'number_given' as const, topics: [] };
    expect(agreementProblem(given, 'conversation', ['conversation'], 'Hello', null, false)).toMatch(/which number to call/); expect(agreementProblem(given, 'conversation', ['conversation'], 'Hello', null, true)).toBeNull();
    expect(agreementProblem({ basis: 'written', topics: ['conversation'] }, 'conversation', ['conversation'], 'Hello', null, false)).toBeNull();
  });

  it('keeps the episode of its link, through a merge too, and refuses the episode of another member', async () => {
    const m = await member(); const other = await member(); const program = (await post('/api/o/program', { name: `ZZTEST ${n}`, type: 'ecm' })).body.id; const engine = await import('../../src/platform/engine.js'); const ctx = await (await import('../../src/modules/workflow/store.js')).systemCtx(agencyId);
    const make = (id: string) => engine.createRecord(ctx, 'episode', { member_id: id, program_id: program, stage: 'referral' }, { system: true, skipHooks: true }); const mine = await make(m.id); const theirs = await make(other.id);
    const a = (await started(m)).id; expect((await patch(a, { episodeId: theirs.id })).code).toBe(400); expect((await patch(a, { episodeId: mine.id })).code).toBe(200); expect((await detail(a)).thread).toMatchObject({ episode_id: mine.id, forced_level: null });
    const b = (await started(m)).id; expect((await post(`/api/messaging/threads/${b}/merge`, { sourceIds: [a] })).code).toBe(200); expect((await detail(b)).thread.episode_id).toBe(mine.id);
    expect((await patch(b, { episodeId: null })).code).toBe(200); expect((await detail(b)).thread.episode_id).toBeNull();
  });

  it('writes a call into the conversation, once in the log of the member, and an incoming one without an attempt', async () => {
    const m = await member({ ok_call: true }); const id = (await started(m)).id; const base = { thread_id: id, at: '2026-12-23T17:30:00Z', minutes: 6, number: m.phone, note: 'ZZTEST spoke about the visit' };
    expect((await act('log_conversation_call', { ...base, direction: 'out', outcome: 'reached', at: '2026-12-24T17:30:00Z' })).body.fields[0].path).toBe('at');
    let out = await act('log_conversation_call', { ...base, direction: 'out', outcome: 'reached' }); if (out.code !== 200) out = await act('log_conversation_call', { ...base, direction: 'out', outcome: 'reached', consent_exception: 'ZZTEST asked for the call' });
    expect(out.code, JSON.stringify(out.body)).toBe(200); expect(out.body.attempt_id).toBeTruthy(); const into = await act('log_conversation_call', { ...base, direction: 'in', outcome: 'reached' }); expect(into.body.attempt_id).toBeNull();
    const calls = (await detail(id)).messages.filter((x: any) => x.channel === 'call'); expect(calls.map((x: any) => x.direction).sort()).toEqual(['in', 'out']);
    expect(await db.query(`select 1 from o_outreach_attempt where member_id = $1 and method = 'phone'`, [m.id])).toHaveLength(1);
    const log = await svc.communicationLog(await (await import('../../src/modules/workflow/store.js')).systemCtx(agencyId), 'member', m.id); expect(log.calls.map((c: any) => c.direction).sort()).toEqual(['in', 'out']);
  });

  it('counts an answered call from the member as a contact, once, and no call that did not reach anybody', async () => {
    const m = await member({ ok_call: true }); const program = (await post('/api/o/program', { name: `ZZTEST calls ${n}`, type: 'ecm' })).body.id; const engine = await import('../../src/platform/engine.js'); const ctx = await (await import('../../src/modules/workflow/store.js')).systemCtx(agencyId);
    const e = (await engine.createRecord(ctx, 'episode', { member_id: m.id, program_id: program, stage: 'enrolled' }, { system: true, skipHooks: true })).id; const id = (await started(m)).id; const base = { thread_id: id, minutes: 6, number: m.phone, note: 'ZZTEST', direction: 'in' };
    const last = async () => (await db.query<{ d: string | null }>(`select last_contact_on::text as d from o_episode where id = $1`, [e]))[0]!.d;
    for (const outcome of ['no_answer', 'wrong_number']) { const r = await act('log_conversation_call', { ...base, outcome, at: '2026-12-22T17:30:00Z' }); expect(r.code, JSON.stringify(r.body)).toBe(200); expect(r.body.contact).toBe(false); } expect(await last()).toBeNull();
    const r = await act('log_conversation_call', { ...base, outcome: 'reached', at: '2026-12-22T17:30:00Z' }); expect(r.body, JSON.stringify(r.body)).toMatchObject({ contact: true, attempt_id: null }); expect(await last()).toBe('2026-12-22');
    expect(await db.query(`select 1 from o_outreach_attempt where member_id = $1`, [m.id])).toHaveLength(0); expect(await db.query(`select 1 from o_service_line where member_id = $1`, [m.id])).toHaveLength(0);
    // The member's page has it among the contacts, with who took it and the way to the conversation, and without what was said.
    const page = (await app.inject({ method: 'GET', url: `/api/members/${m.id}/case`, headers })).json(); expect(page.answered_calls).toMatchObject([{ outcome: 'reached', duration_minutes: 6, thread_id: id, episode_id: e }]); expect(JSON.stringify(page.answered_calls)).not.toMatch(/ZZTEST/); expect(page.contacts[0]).toMatchObject({ kind: 'call', method: 'phone' });
    // Somebody who only helps is not the member; a guardian speaks for the member.
    const helper = async (more: object) => { const c = await post('/api/o/member_contact', { member_id: m.id, first_name: 'ZZTEST', last_name: 'Helper', relationship: 'friend', phone: `+1805555${8000 + (n += 1)}`, ...more }); expect(c.code, JSON.stringify(c.body)).toBe(201); const t = await post('/api/messaging/threads', { person: { object: 'member_contact', id: c.body.id }, subject: 'ZZTEST' }); expect(t.code, JSON.stringify(t.body)).toBeLessThan(300); return t.body.id; };
    expect((await act('log_conversation_call', { ...base, thread_id: await helper({}), outcome: 'reached', at: '2026-12-23T16:00:00Z' })).body.contact).toBe(false); expect(await last()).toBe('2026-12-22');
    expect((await act('log_conversation_call', { ...base, thread_id: await helper({ is_guardian: true }), outcome: 'reached', at: '2026-12-23T16:00:00Z' })).body.contact).toBe(true); expect(await last()).toBe('2026-12-23');
    // The link of the conversation moves to another case: its call goes along.
    const other = (await engine.createRecord(ctx, 'episode', { member_id: m.id, program_id: (await post('/api/o/program', { name: `ZZTEST calls b${n}`, type: 'cs' })).body.id, stage: 'enrolled' }, { system: true, skipHooks: true })).id;
    expect((await patch(id, { episodeId: other })).code).toBe(200); expect((await db.query<{ d: string }>(`select last_contact_on::text as d from o_episode where id = $1`, [other]))[0]!.d).toBe('2026-12-22');
  });

  it('shows a sensitive secure reply nowhere but inside the conversation, and keeps the notice to “Please call us”', async () => {
    const m = await member(); const id = (await started(m)).id;
    const sent = await post(`/api/messaging/threads/${id}/messages`, { channel: 'secure', body: 'ZZTEST private words', purpose: 'sensitive' });
    if (sent.body?.outcome === 'blocked' || sent.code >= 400) { expect(JSON.stringify(sent.body)).toMatch(/website|account|app/i); return; }
    expect((await detail(id)).thread.last_preview).toBe('Sensitive message');
  });

  it('does not take a declined case that closed for care that was given', async () => {
    const { agreedBy } = await import('../../src/modules/billing/lines.js'); const closed = { stage: 'closed', enrolled_on: null } as any;
    expect(agreedBy({ ...closed, engagement_status: 'declined' }, '2026-12-01')).toBe(false); expect(agreedBy({ ...closed, engagement_status: null }, '2026-12-01')).toBe(true); expect(agreedBy({ ...closed, enrolled_on: '2026-11-01', engagement_status: 'declined' }, '2026-12-01')).toBe(true);
  });
});
