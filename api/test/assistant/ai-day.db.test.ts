// The AI of a care manager's day: what changed since the last look, the note after a visit, and the message after a missed one. Through the real server, with a stand-in for the AI model. Every person is fictional.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL; const PASS = 'violet-Harbor-lamp-42';
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('AI in a care manager’s day', () => {
  let app: Awaited<ReturnType<typeof import('../../src/app.js')['buildApp']>>; let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let clock: typeof import('../../src/lib/clock.js'); let provider: typeof import('../../src/modules/assistant/provider.js'); let sys: import('../../src/lib/context.js').Ctx;
  let agencyId: string; const people: Record<string, { id: string; cookie: string }> = {}; let answers: string[] = []; let sent: any[] = [];
  const model = (async (_u: string, init: { body: string }) => { sent.push(JSON.parse(init.body)); const content = answers.shift() ?? '{}'; return new Response(`data: ${JSON.stringify({ model: 'stand-in', choices: [{ delta: { content }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`); }) as unknown as typeof fetch;
  const request = async (who: string, method: string, path: string, payload?: unknown) => { const r = await app.inject({ method: method as 'GET', url: path, headers: { cookie: people[who]!.cookie, 'x-agency-id': agencyId }, ...(payload === undefined ? {} : { payload: payload as object }) }); let b: any = null; try { b = r.json(); } catch { b = r.body; } return { s: r.statusCode, b }; };
  const act = (who: string, name: string, input: unknown = {}) => request(who, 'POST', `/api/actions/${name}`, input);
  const make = (object: string, data: Record<string, unknown>) => engine.createRecord(sys, object, data, { system: true });
  const said = () => JSON.stringify(sent.map((x) => x.messages));
  const member = (last: string, more: Record<string, unknown> = {}) => make('member', { first_name: 'ZZTEST', last_name: last, date_of_birth: '1980-01-01', status: 'active', pronouns: 'they_them', care_manager_id: people.ana!.id, ...more });
  const noteOf = (m: string, more: Record<string, unknown> = {}) => make('note', { member_id: m, type: 'care_coordination', service_date: '2026-11-04', status: 'draft', author_id: people.ana!.id, owner_id: people.ana!.id, ...more });

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true', DEEPSEEK_API_KEY: 'stand-in-key' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); clock = await import('../../src/lib/clock.js'); provider = await import('../../src/modules/assistant/provider.js'); provider.setProviderFetch(model);
    await (await import('../../src/db/migrate.js')).runMigrations(); const { syncObjectTables } = await import('../../src/platform/ddl.js'); await syncObjectTables(); app = await (await import('../../src/app.js')).buildApp({ logger: false }); await syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-aiday-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Screens Agency', slug, timezone: 'America/Los_Angeles' }); agencyId = agency.id;
    for (const [key, name, role] of [['admin', 'Avery Quill', 'agency_admin'], ['ana', 'Ana Ortiz', 'care_manager'], ['sam', 'Sam Vale', 'supervisor'], ['rel', 'Rel Moss', 'outreach_marketing']] as const) { const email = `${key}@${slug}.test`; const id = await addUserToAgency({ agencyId, roleId: agency.roles[role]!, name, email, password: PASS }); const r = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', payload: { email, password: PASS } }); people[key] = { id, cookie: r.cookies.map((c) => `${c.name}=${c.value}`).join('; ') }; }
    await db.query(`update agency set settings = jsonb_set(coalesce(settings, '{}'), '{messaging}', '{"helpPhone": "+18055550100"}') where id = $1`, [agencyId]);
    sys = await (await import('../../src/modules/workflow/store.js')).systemCtx(agencyId);
  }, 120_000);
  beforeEach(() => { clock.setClockOffset(0); answers = []; sent = []; });
  afterAll(async () => { clock?.setClockOffset(0); provider?.setProviderFetch(null); await app?.close(); await db?.pool.end().catch(() => undefined); });

  const agencyRow = async () => (await db.query<any>(`select * from agency where id = $1`, [agencyId]))[0]; const prepare = async (kind: string) => (await import('../../src/modules/ai/drafts.js')).prepareDrafts(await agencyRow(), [kind as never]);
  const today = async () => (await import('../../src/lib/agency-date.js')).dayIn('America/Los_Angeles', clock.now());

  it('takes a time as a whole, in either way of writing it', async () => {
    const { newNumbers } = await import('../../src/modules/ai/write.js'); const { forModel } = await import('../../src/modules/assistant/tools.js');
    const data = { open: ['Monday, December 28 at 10:00 AM', 'Tuesday, December 29 at 1:30 PM'], note: 'Ride at 2 PM' };
    expect(newNumbers('Monday, December 28 at 10:00 AM, or December 29 at 1:30 PM. Ride at 2:00 PM.', data)).toEqual([]); expect(newNumbers('Tuesday, December 29 at 1:00 PM', data)).toEqual(['1:00']); expect(newNumbers('December 31', data)).toEqual(['31']);
    // What the database gives as a moment reaches the AI in the agency's own time. It must not be lost on the way.
    const seen = forModel({ start_at: new Date('2026-12-30T02:15:00Z') }, 'America/Los_Angeles'); expect(seen).toEqual({ start_at: '2026-12-29T18:15:00-08:00' }); expect(newNumbers('December 29 at 6:15 PM', seen)).toEqual([]);
  });

  it('shows what others did since this person was last here, and has the AI join it only from its sources', async () => {
    const m = await member('Since'); const other = async (narrative: string) => { const n = await noteOf(m.id, { author_id: people.sam!.id, owner_id: people.sam!.id, narrative }); await db.query(`update o_note set status = 'signed', signed_at = now(), signed_by = $2 where id = $1`, [n.id, people.sam!.id]); return n; };
    expect((await act('ana', 'since_last_here', { member_id: m.id })).b).toEqual({ since: null, changes: [] });
    await db.query(`insert into audit_log (agency_id, user_id, action, object, record_id, at) values ($1, $2, 'view', 'member', $3, now() - interval '3 days')`, [agencyId, people.ana!.id, m.id]); await other('The landlord agreed to wait for the rent until December 20.');
    const plain = (await act('ana', 'since_last_here', { member_id: m.id })).b; expect(plain.changes).toHaveLength(1); expect(plain.changes[0].what).toContain('Sam Vale'); expect(plain.changes[0].path).toContain('/notes/'); expect((await act('sam', 'since_last_here', { member_id: m.id })).b.changes).toHaveLength(0);
    await make('task', { subject: 'Call ZZTEST Since', member_id: m.id, assignee_id: people.ana!.id, status: 'open', due_date: await today() });
    answers = ['{"lines": [{"text": "The landlord waits for 47 days.", "sources": ["C1"]}]}', '{"lines": [{"text": "The landlord waits for the rent until December 20 (Sam Vale).", "sources": ["C1"]}]}']; expect(await prepare('since')).toBe(1); expect(sent).toHaveLength(2);
    const [d] = (await act('ana', 'list_ai_drafts', { record_type: 'member', record_id: m.id })).b.drafts; expect(d.content.lines).toEqual(['The landlord waits for the rent until December 20 (Sam Vale).']); expect(d.content.facts[0].path).toContain('/notes/'); expect((await act('sam', 'list_ai_drafts', { record_type: 'member', record_id: m.id })).b.drafts).toHaveLength(0);
  });

  it('drafts a note from what its author did that day, and never what somebody said', async () => {
    const m = await member('Visit'); const day = await today(); const n = await noteOf(m.id, { service_date: day, contact_method: 'in_person' }); expect((await act('ana', 'draft_note_from_visit', { note_id: n.id })).s).toBe(400);
    const task = await make('task', { subject: 'Order the birth certificate', member_id: m.id, assignee_id: people.ana!.id, status: 'open' }); await db.query(`update o_task set status = 'done', completed_at = now(), completed_by = $2 where id = $1`, [task.id, people.ana!.id]);
    const theirs = await make('task', { subject: 'MARKEROTHER', member_id: m.id, assignee_id: people.sam!.id, status: 'open' }); await db.query(`update o_task set status = 'done', completed_at = now(), completed_by = $2 where id = $1`, [theirs.id, people.sam!.id]);
    expect((await act('ana', 'done_at_visit', { note_id: n.id })).b.done.map((x: any) => x.label)).toEqual(['Task done: Order the birth certificate']);
    answers = ['{"text": "Met with ZZTEST, who agreed to the plan."}', '{"text": "Met with ZZTEST in person and ordered the birth certificate."}']; const r = await act('ana', 'draft_note_from_visit', { note_id: n.id }); expect(r.b).toEqual({ text: 'Met with ZZTEST in person and ordered the birth certificate.' }); expect(said()).not.toContain('MARKEROTHER');
    expect((await engine.getRecord(sys, 'note', n.id)).narrative ?? null).toBeNull(); await db.query(`update o_note set status = 'signed' where id = $1`, [n.id]); expect((await act('ana', 'draft_note_from_visit', { note_id: n.id })).s).toBe(400); expect((await act('ana', 'done_at_visit', { note_id: n.id })).b.done).toEqual([]);
  });

  it('prepares a message after a missed visit only when it could be sent and no other visit is near', async () => {
    const cal = await make('calendar', { name: 'ZZTEST visits', type: 'team' });
    const visit = async (last: string, status: string, more: Record<string, unknown> = {}) => { const m = await member(last, { phone: '+18055550188', ...more }); const start = new Date(clock.now().getTime() - 26 * 3_600_000); const v = await make('calendar_event', { kind: 'appointment', calendar_id: cal.id, title: 'MARKERTITLE', member_id: m.id, staff_id: people.ana!.id, start_at: start.toISOString(), end_at: new Date(start.getTime() + 1_800_000).toISOString(), status: 'scheduled' }); await db.query(`update o_calendar_event set status = $2 where id = $1`, [v.id, status]); return { m, v }; };
    const reach = async (id: string) => { expect((await act('ana', 'record_message_agreement', { object: 'member', id, channel: 'sms', address: '+18055550188', written: false, agreed_on: await today() })).s).toBe(200); await db.query(`update o_member set phone_verified = true where id = $1`, [id]).catch(() => undefined); expect((await request('ana', 'POST', '/api/messaging/verify', { object: 'member', id, channel: 'sms', verified: true })).s).toBe(200); };
    const told = (id: string) => db.query(`insert into msg_text_detail (agency_id, member_id, how, language, words, shown_at) values ($1, $2, 'told', 'english', 'ZZTEST warning', now())`, [agencyId, id]);
    await visit('Unreachable', 'no_show'); expect(await prepare('missed')).toBe(0); expect(sent).toHaveLength(0);
    const { m, v } = await visit('Missed', 'no_show'); await reach(m.id); expect(await prepare('missed')).toBe(0); await told(m.id); await db.query(`delete from ai_draft where record_id = $1`, [v.id]); answers = ['{"text": "Hi ZZTEST, this is Ana at ZZTEST Screens Agency. I missed you. Would 3:47 PM suit you?"}', '{"text": "Hi ZZTEST, this is Ana at ZZTEST Screens Agency. I missed you at our visit. Which day and time would suit you?"}'];
    expect(await prepare('missed')).toBe(1); expect(sent).toHaveLength(2); expect(said()).not.toContain('MARKERTITLE'); const list = async () => (await act('ana', 'list_ai_drafts', { record_type: 'calendar_event', record_id: v.id })).b.drafts; const [d] = await list(); expect(d.content.text).toContain('Which day'); for (const t of d.content.times) expect(t).not.toMatch(/^(Saturday|Sunday)/);
    const next = new Date(clock.now().getTime() + 30 * 3_600_000); await make('calendar_event', { kind: 'appointment', calendar_id: cal.id, title: 'Next', member_id: m.id, staff_id: people.ana!.id, start_at: next.toISOString(), end_at: new Date(next.getTime() + 1_800_000).toISOString(), status: 'scheduled' }); await prepare('missed'); expect(await list()).toHaveLength(0);
  });
});
