// What a card shows before a yes, and what the assistant hears about a period of the calendar. Every person is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('the facts on a card and the calendar', () => {
  let app: any; let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let tools: typeof import('../../src/modules/assistant/tools.js'); let store: typeof import('../../src/modules/workflow/store.js'); let agencyId: string; let sys: any; let userId: string; let cookie: string; let member: any; const days: Record<string, string> = {};
  const http = async (method: string, path: string, payload?: unknown) => { const r = await app.inject({ method, url: path, headers: { cookie, 'x-agency-id': agencyId }, ...(payload === undefined ? {} : { payload }) }); return { s: r.statusCode as number, b: r.json() }; };
  const at = (day: string, hour: number) => new Date(Date.parse(`${day}T00:00:00-08:00`) + hour * 3_600_000).toISOString();
  const book = async (day: string, hour: number, title: string, more: object = {}) => { const r = await http('POST', '/api/calendar/events', { event: { kind: 'appointment', title, start_at: at(day, hour), end_at: at(day, hour + 1), staff_id: userId, member_id: member.id, ...more }, override_reason: 'ZZTEST', notify: false }); expect(r.s, JSON.stringify(r.b)).toBeLessThan(300); return r.b.event; };
  const facts = async (name: string, input: Record<string, unknown>) => { const d = tools.doables(sys).get(name)!; expect(d, name).toBeTruthy(); return tools.cardDetails(sys, d, input); };
  const caller = () => ({ app, ctx: sys, headers: { cookie, 'x-agency-id': agencyId }, runId: '00000000-0000-0000-0000-000000000001' }) as any;

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); tools = await import('../../src/modules/assistant/tools.js'); store = await import('../../src/modules/workflow/store.js'); await (await import('../../src/db/migrate.js')).runMigrations(); const { syncObjectTables } = await import('../../src/platform/ddl.js'); await syncObjectTables(); app = await (await import('../../src/app.js')).buildApp({ logger: false }); await syncObjectTables();
    (await import('../../src/lib/clock.js')).setClockOffset(Date.parse('2026-12-24T17:00:00Z') - Date.now());
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-facts-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Facts Agency', slug, timezone: 'America/Los_Angeles' }); agencyId = agency.id; userId = await addUserToAgency({ agencyId, roleId: agency.roles.agency_admin!, name: 'Avery Quill', email: `admin@${slug}.test`, password: 'violet-Harbor-lamp-42' });
    const r = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', headers: { 'x-forwarded-for': '10.9.8.7' }, payload: { email: `admin@${slug}.test`, password: 'violet-Harbor-lamp-42' } }); cookie = [r.headers['set-cookie']].flat().map((c: any) => String(c).split(';')[0]).join('; ');
    sys = await store.systemCtx(agencyId); member = await engine.createRecord(sys, 'member', { first_name: 'ZZTEST', last_name: 'Facts', date_of_birth: '1980-01-01', status: 'active', phone: '8055550123', care_manager_id: userId }, { system: true });
  }, 180_000);
  afterAll(async () => { (await import('../../src/lib/clock.js')).setClockOffset(0); await app?.close(); await db?.pool.end().catch(() => undefined); });

  it('names the conversation, the way and the purpose of a text, and never shows a code', async () => {
    const made = await http('POST', '/api/messaging/threads', { person: { object: 'member', id: member.id }, memberId: member.id, subject: 'ZZTEST visit' }); expect(made.s, JSON.stringify(made.b)).toBeLessThan(300); const id = made.b.id ?? made.b.thread?.id ?? made.b.conversation?.id; expect(id).toBeTruthy();
    const [person] = await db.query<{ id: string }>(`select id from msg_participant where thread_id = $1 limit 1`, [id]);
    const rows = await facts('send_message', { id, participantId: person?.id, channel: 'sms', purpose: 'operational', body: 'See you at 3 PM.', scheduledAt: '2026-12-24T15:00:00-08:00', dryRun: false }); const said = JSON.stringify(rows); expect(said).not.toMatch(/could not be named|Not found|"Sms"|"Operational"|T15:00/);
    expect(rows).toContainEqual({ label: 'Send by', value: 'Text message' }); expect(rows).toContainEqual({ label: 'Purpose', value: 'Operational notice' }); expect(rows).toContainEqual({ label: 'Message', value: 'See you at 3 PM.' }); expect(rows).toContainEqual({ label: 'Send on', value: 'Dec 24, 2026, 3:00 PM' }); expect(rows.map((r) => r.value).join('|')).toContain('ZZTEST Facts');
    const first = await facts('start_conversation', { person: { object: 'member', id: member.id }, memberId: member.id, message: { channel: 'email', purpose: 'secure_prompt', body: 'Hello' } }); expect(JSON.stringify(first)).not.toMatch(/could not be named|"Secure_prompt"|"Secure prompt"/); expect(first.map((r) => r.value).join('|')).toContain('Facts, ZZTEST');
  });

  it('says from when to when an appointment moves, also for one date of a repeating one', async () => {
    const one = await book('2026-12-28', 10, 'ZZTEST move'); const rows = await facts('move_calendar_entry', { id: one.id, start_at: '2026-12-24T15:00:00-08:00', end_at: '2026-12-24T16:00:00-08:00', notify: true });
    expect(rows).toContainEqual({ label: 'Now', value: 'Dec 28, 2026, 10:00 AM' }); expect(rows).toContainEqual({ label: 'New start', value: 'Dec 24, 2026, 3:00 PM' }); expect(rows).toContainEqual({ label: 'Tell the member and guests', value: 'Yes' }); expect(JSON.stringify(rows)).not.toMatch(/\d{4}-\d{2}-\d{2}T/);
    const weekly = await book('2026-12-07', 9, 'ZZTEST weekly', { rrule: 'FREQ=WEEKLY;COUNT=8' }); const third = await facts('move_calendar_entry', { id: weekly.id, occurrence: '20261221T090000', scope: 'this', start_at: '2026-12-22T09:00:00-08:00' }); expect(third).toContainEqual({ label: 'Now', value: 'Dec 21, 2026, 9:00 AM' }); expect(third).toContainEqual({ label: 'Applies to', value: 'This entry only' });
    await http('DELETE', `/api/calendar/events/${weekly.id}`, { scope: 'all' });
  });

  it('finds the name behind any id, wherever it is kept, and says Restricted or Not found, never “could not be named”', async () => {
    const [cal] = await db.query<{ id: string }>(`select id from calendar where agency_id = $1 limit 1`, [agencyId]).catch(() => db.query<{ id: string }>(`select id from o_calendar where agency_id = $1 limit 1`, [agencyId])); const program = await engine.createRecord(sys, 'program', { name: 'ZZTEST Program', code: 'ZZ', type: 'ecm', status: 'active' }, { system: true });
    const rows = await facts('create_calendar_entry', { event: { calendar_id: cal!.id, member_id: member.id, staff_id: userId, program_id: program.id, start_at: '2026-12-29T18:00:00Z' }, notify: false }); const said = rows.map((r) => `${r.label}: ${r.value}`); expect(said).toContain('Staff: Avery Quill'); expect(said.some((x) => x.startsWith('Program: ') && x.includes('ZZTEST Program'))).toBe(true); expect(said).toContain('Start: Dec 29, 2026, 10:00 AM'); expect(said.join()).not.toMatch(/Not found|On file/);
    expect(await facts('delete_record', { record_type: 'task', id: '3f0a7c1e-5b1d-4c55-9f43-0b8f6c1d2e3a' })).toEqual([{ label: expect.any(String), value: 'Not found' }]);
  });

  it('answers for a week exactly what is on the calendar in it, its last evening too, when most appointments are later', async () => {
    days.near = (await book('2026-12-29', 18, 'ZZTEST near')).id; days.edge = (await book('2026-12-31', 20, 'ZZTEST edge')).id; for (let i = 0; i < 24; i += 1) await book(`2027-01-${String(4 + i).padStart(2, '0')}`, 11, `ZZTEST later ${i}`);
    const all = tools.doables(sys); const ask = async (tool: string, args: object) => tools.runTool(caller(), tool, JSON.stringify(args), all);
    const input = all.get('list_calendar_entries')!.input as any; expect(Object.keys(input.properties)).toEqual(expect.arrayContaining(['from', 'to', 'staff_ids', 'member_ids', 'statuses']));
    const week = await ask('run_action', { name: 'list_calendar_entries', input: { from: '2026-12-24', to: '2026-12-31' } }); const got = JSON.parse(week.model); expect(got.data.events.map((e: any) => [e.title, e.day])).toEqual([['ZZTEST move', 'Monday'], ['ZZTEST near', 'Tuesday'], ['ZZTEST edge', 'Thursday']]); expect(got.shown).toBeUndefined();
    // The table of entries starts with the latest and holds a repeating one once: it is never where the answer comes from.
    const table = await ask('search_records', { record_type: 'calendar_event' }); expect(table.ok).toBe(false); expect(table.model).toContain('list_calendar_entries');
    for (let i = 0; i < 25; i += 1) await engine.createRecord(sys, 'task', { subject: `ZZTEST task ${i}`, status: 'open', assignee_id: userId, due_date: '2027-01-15' }, { system: true });
    const tasks = JSON.parse((await ask('search_records', { record_type: 'task' })).model); expect(tasks.not_complete).toMatch(/^These are 20 of 2\d, sorted by /); expect(JSON.parse((await ask('search_records', { record_type: 'task', page_size: 100 })).model).not_complete).toBeUndefined();
  }, 60_000);
});
