// The location of a visit (CLIN-052): off until a confirmed rule and an approved notice are on file, taken only by the person at the visit, and never for a member who is protected.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
const url = process.env.TEST_DATABASE_URL; const PASS = 'zz-visit-place-4471';
describe.skipIf(!url)('location at the start and end of a visit', () => {
  let app: any; let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let agencyId = ''; let sys: any; let program = ''; let n = 0; let member = ''; let held = ''; const people: Record<string, { id: string; cookie: string }> = {};
  const act = async (who: string, name: string, input: unknown) => { const r = await app.inject({ method: 'POST', url: `/api/actions/${name}`, headers: { cookie: people[who]!.cookie, 'x-agency-id': agencyId, origin: 'http://localhost:5173' }, payload: input }); const b = r.json(); return { s: r.statusCode, b: b?.result ?? b }; };
  const at = { latitude: 34.123456789, longitude: -120.5, accuracy_m: 12.4 };
  const visit = async (m: string, more: Record<string, unknown> = {}) => { const start = new Date(Date.now() - 60_000); const r = await app.inject({ method: 'POST', url: '/api/calendar/events', headers: { cookie: people.ben!.cookie, 'x-agency-id': agencyId, origin: 'http://localhost:5173' }, payload: { event: { title: 'ZZTEST visit', kind: 'appointment', member_id: m, staff_id: people.ana!.id, program_id: program, start_at: start.toISOString(), end_at: new Date(start.getTime() + 3_600_000).toISOString(), location_type: 'member_home', ...more }, override_reason: 'ZZTEST' } }); expect(r.statusCode, r.body).toBeLessThan(300); return (r.json().event?.id ?? r.json().result?.event?.id) as string; };
  const show = async (id: string, who = 'ana') => (await act(who, 'show_visit_location', { event_id: id })).b; const record = (who: string, id: string, notice: string, more: object = {}) => act(who, 'record_visit_location', { event_id: id, step: 'start', ...at, taken_at: new Date().toISOString(), notice_id: notice, notice_given: true, ...more });

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); app = await (await import('../../src/app.js')).buildApp();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-place-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Place Agency', slug, timezone: 'America/Los_Angeles' }); agencyId = agency.id;
    for (const [key, role] of [['admin', 'agency_admin'], ['priv', 'privacy_officer'], ['ana', 'care_manager'], ['ben', 'supervisor']] as const) {
      const email = `${key}@${slug}.test`; const id = await addUserToAgency({ agencyId, roleId: agency.roles[role]!, name: `ZZTEST ${key}`, email, password: PASS }); const r = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', headers: { 'x-forwarded-for': `10.8.0.${++n}`, origin: 'http://localhost:5173' }, payload: { email, password: PASS } });
      people[key] = { id, cookie: r.cookies.map((c: any) => `${c.name}=${c.value}`).join('; ') };
    }
    sys = await (await import('../../src/modules/workflow/store.js')).systemCtx(agencyId); const own = { date_of_birth: '1980-01-01', care_manager_id: people.ana!.id, owner_id: people.ana!.id, status: 'active' };
    program = (await engine.createRecord(sys, 'program', { name: 'ZZTEST CHW', type: 'chw', status: 'active' }, { system: true })).id; member = (await engine.createRecord(sys, 'member', { first_name: 'Zztest', last_name: 'Seen', ...own }, { system: true })).id;
    held = (await engine.createRecord(sys, 'member', { first_name: 'Zztest', last_name: 'Quiet', confidential_address: true, ...own }, { system: true })).id;
  }, 180_000);
  afterAll(async () => { await app?.close(); await db?.pool.end().catch(() => undefined); });

  it('is off until the rule is confirmed and the notice approved by somebody else', async () => {
    const id = await visit(member); expect(await show(id)).toMatchObject({ on: false, why: null });
    expect((await act('admin', 'set_program_rule', { program_id: program, rule_key: 'visit_location', value: 'yes', confirmed: false })).s).toBe(200); expect(await show(id)).toMatchObject({ on: false, why: null });
    expect((await act('admin', 'set_program_rule', { program_id: program, rule_key: 'visit_location', value: 'yes', confirmed: true, source_document: 'ZZTEST contract' })).s).toBe(200); expect((await show(id)).why).toMatch(/not approved the notice/);
    const w = await act('admin', 'write_visit_location_notice', { language: 'english', words: 'ZZTEST we record where this visit starts and ends.' }); expect(w.s, JSON.stringify(w.b)).toBe(200);
    expect((await act('admin', 'approve_visit_location_notice', { id: w.b.id })).s).toBe(403); expect((await show(id)).on).toBe(false); const ok = await act('priv', 'approve_visit_location_notice', { id: w.b.id }); expect(ok.s, JSON.stringify(ok.b)).toBe(200);
    expect(await show(id)).toMatchObject({ on: true, source: 'ZZTEST contract', mine: true, today: true, notice: { id: w.b.id } });
  });

  it('is recorded once by the person at the visit, shown there, and kept out of lists', async () => {
    const id = await visit(member); const notice = (await show(id)).notice.id; expect((await record('ben', id, notice)).s).toBe(403); expect((await record('ana', id, notice, { notice_given: false })).s).toBe(400); expect((await record('ana', id, notice, { taken_at: new Date(Date.now() - 3_600_000).toISOString() })).s).toBe(400);
    const r = await record('ana', id, notice); expect(r.s, JSON.stringify(r.b)).toBe(200); expect((await record('ana', id, notice)).s).toBe(409); expect((await record('ana', id, notice, { step: 'end' })).s).toBe(200); const v = await show(id); expect(v.start).toMatchObject({ latitude: 34.12346, longitude: -120.5, accuracy_m: 12 }); expect(v.end).toBeTruthy();
    const list = await app.inject({ method: 'POST', url: '/api/o/calendar_event/query', headers: { cookie: people.ana!.cookie, 'x-agency-id': agencyId, origin: 'http://localhost:5173' }, payload: { pageSize: 50 } }); expect(list.body).not.toContain('34.12346');
    expect((await act('ana', 'remove_visit_location', { event_id: id, step: 'end', reason: 'ZZTEST wrong place' })).s).toBe(200); expect((await show(id)).end).toBeNull();
  });

  it('marks one day of a repeating visit, not the series', async () => {
    const id = await visit(member, { rrule: 'FREQ=DAILY;COUNT=3' }); const { rows } = { rows: await db.query<{ start_at: Date }>(`select start_at from o_calendar_event where id = $1`, [id]) }; const local = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Los_Angeles', dateStyle: 'short', timeStyle: 'medium' }).format(rows[0]!.start_at).replace(/[-:]/g, '').replace(' ', 'T');
    const s = (await act('ana', 'show_visit_location', { event_id: id, occurrence: local })).b; const r = await record('ana', id, s.notice.id, { occurrence: local }); expect(r.s, JSON.stringify(r.b)).toBe(200); expect(r.b.event_id).not.toBe(id); expect((await show(r.b.event_id)).start).toBeTruthy();
    expect((await db.query(`select location_start from o_calendar_event where id = $1`, [id]))[0]).toEqual({ location_start: null });
  });

  it('is never recorded for a member whose address is confidential, nor at the office', async () => {
    const id = await visit(held); const notice = (await act('ana', 'show_visit_location', { event_id: await visit(member) })).b.notice.id; expect(await show(id)).toMatchObject({ on: false, why: 'Location is not recorded for this member.' }); expect((await record('ana', id, notice)).s).toBe(400);
    expect(await show(await visit(member, { location_type: 'phone' }))).toMatchObject({ on: false, why: null });
  });
});
