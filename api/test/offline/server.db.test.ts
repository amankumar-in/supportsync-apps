// Work done without a connection, as the server sees it: the devices, the visit kept on one, and the items it sends. Every person is fictional.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL; const PASS = 'violet-Harbor-lamp-42'; const SECRET = 'Zztestofflinewords'; const PIXEL = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('offline work on the server', () => {
  let app: Awaited<ReturnType<typeof import('../../src/app.js')['buildApp']>>; let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let clock: typeof import('../../src/lib/clock.js'); let sys: any; let agencyId = '';
  const people: Record<string, { id: string; cookie: string }> = {}; const roles: Record<string, string> = {}; let member = ''; let hidden = ''; let held = ''; let start = new Date();
  const call = async (who: string | null, path: string, payload: unknown, method = 'POST') => { const r = await app.inject({ method: method as 'POST', url: path, headers: { 'x-agency-id': agencyId, 'x-forwarded-for': '10.9.9.9', ...(who ? { cookie: people[who]!.cookie } : {}) }, ...(method === 'GET' ? {} : { payload: payload as object }) }); return { s: r.statusCode, b: r.body ? r.json() : null }; };
  const act = (who: string, name: string, input: unknown = {}) => call(who, `/api/actions/${name}`, input);
  const make = async (object: string, data: Record<string, unknown>) => (await engine.createRecord(sys, object, data, { system: true, skipHooks: true })).id;
  const device = async (who: string) => { const r = await act(who, 'register_offline_device', { name: `ZZTEST phone of ${who}` }); expect(r.s, JSON.stringify(r.b)).toBe(200); return { device_id: r.b.device_id as string, device_token: r.b.device_token as string, half: r.b.server_half as string }; };
  const item = (kind: string, data: unknown, id: string = randomUUID()) => ({ id, kind, made_at: new Date(clock.now().getTime() - 3_600_000).toISOString(), data });
  const send = async (who: string, d: { device_id: string; device_token: string }, ...items: unknown[]) => { const r = await act(who, 'send_offline_items', { device_id: d.device_id, device_token: d.device_token, items }); expect(r.s, JSON.stringify(r.b)).toBe(200); return r.b.items as Array<{ id: string; state: string; reason: string | null; record_id: string | null }>; };
  const attempt = (id = member) => ({ member_id: id, method: 'in_person', outcome: 'no_answer', attempted_at: new Date(clock.now().getTime() - 7_200_000).toISOString(), comment: SECRET });
  const count = async (sql: string, p: unknown[] = []) => Number((await db.query<{ n: string }>(sql, p))[0]!.n);
  const visit = async (who: string, m: string, at = start) => { const r = await call(who, '/api/calendar/events', { event: { title: 'ZZTEST home visit', kind: 'appointment', member_id: m, staff_id: people[who]!.id, start_at: at.toISOString(), end_at: new Date(at.getTime() + 3_600_000).toISOString(), location_type: 'member_home' }, override_reason: 'ZZTEST' }); expect(r.s, JSON.stringify(r.b)).toBeLessThan(300); return (r.b.event?.id ?? r.b.id) as string; };

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); clock = await import('../../src/lib/clock.js'); await (await import('../../src/db/migrate.js')).runMigrations(); app = await (await import('../../src/app.js')).buildApp({ logger: false });
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-offline-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Offline Agency', slug, timezone: 'America/Los_Angeles' }); agencyId = agency.id; Object.assign(roles, agency.roles); let n = 0;
    for (const [key, role] of [['admin', 'agency_admin'], ['sue', 'supervisor'], ['ana', 'care_manager'], ['ben', 'care_manager'], ['tim', 'trainee']] as const) {
      const email = `${key}@${slug}.test`; const id = await addUserToAgency({ agencyId, roleId: agency.roles[role]!, name: `ZZTEST ${key}`, email, password: PASS });
      const r = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', headers: { 'x-forwarded-for': `10.9.0.${++n}`, origin: 'http://localhost:5173' }, payload: { email, password: PASS } });
      people[key] = { id, cookie: r.cookies.map((c) => `${c.name}=${c.value}`).join('; ') };
    }
    sys = await (await import('../../src/modules/workflow/store.js')).systemCtx(agencyId);
    await db.query(`update role set permissions = permissions || array['offline.use', 'scheduling.override_conflicts'] where agency_id = $1 and key in ('care_manager', 'supervisor', 'trainee')`, [agencyId]);
    const [m] = await db.query<{ id: string }>(`select id from membership where agency_id = $1 and user_id = $2`, [agencyId, people.ana!.id]); const under = await call('admin', `/api/setup/users/${m!.id}`, { supervisorUserId: people.sue!.id }, 'PATCH'); expect(under.s, JSON.stringify(under.b)).toBe(200);
    const own = { date_of_birth: '1980-01-01', care_manager_id: people.ana!.id, owner_id: people.ana!.id, status: 'active' };
    member = await make('member', { first_name: 'Zztest', last_name: 'Visit', phone: '(805) 555-0142', street: '12 Zztest Street', city: 'Lompoc', state: 'CA', zip: '93436', ...own });
    hidden = await make('member', { first_name: 'Zztest', last_name: 'Quiet', street: '99 Zzhidden Road', city: 'Lompoc', state: 'CA', zip: '93436', confidential_address: true, ...own }); held = await make('member', { first_name: 'Zztest', last_name: 'Hold', street: '98 Zzhidden Road', safety_hold: true, ...own });
    start = new Date(clock.now().getTime() + 3 * 3_600_000);
  }, 180_000);
  afterAll(async () => { await app?.close(); await db?.pool.end().catch(() => undefined); });

  it('is off until a role gets it, and never for a trainee', async () => {
    const { roleTemplates } = await import('../../src/platform/default-roles.js'); expect(roleTemplates.filter((r) => r.special.includes('offline.use')).map((r) => r.key)).toEqual([]);
    expect((await act('admin', 'register_offline_device', { name: 'x' })).s).toBe(403); expect((await act('tim', 'register_offline_device', { name: 'x' })).s).toBe(403);
  });

  it('checks a new password for the device like every other password', async () => {
    expect((await act('ana', 'check_offline_password', { password: 'short' })).s).toBe(400); expect((await act('ana', 'check_offline_password', { password: 'ZZTEST ana lantern river' })).s).toBe(400); expect((await act('ana', 'check_offline_password', { password: 'river stone lantern 42' })).s).toBe(200);
  });

  it('gives the server half of the key only to the person of the device', async () => {
    const d = await device('ana'); const mine = await act('ana', 'unlock_offline_device', { device_id: d.device_id, device_token: d.device_token }); expect(mine.b).toMatchObject({ erase: false, may_keep: true, server_half: d.half }); expect(Buffer.from(d.half, 'base64')).toHaveLength(32);
    const other = await act('ben', 'unlock_offline_device', { device_id: d.device_id, device_token: d.device_token }); expect(other.b).toEqual({ erase: true });
    expect((await act('ana', 'unlock_offline_device', { device_id: d.device_id, device_token: 'x'.repeat(43) })).b).toEqual({ erase: true });
    expect(await count(`select count(*) as n from offline_device where token_hash = $1`, [d.device_token])).toBe(0);
    expect((await act('ben', 'list_offline_devices', { user_id: people.ana!.id })).s).toBe(403); expect((await act('admin', 'list_offline_devices', { user_id: people.ana!.id })).b.items).toHaveLength(1);
  });

  it('keeps what one visit needs for 24 hours, and ends it at sign-out', async () => {
    const d = await device('ana'); const event = await visit('ana', member); const r = await act('ana', 'make_visit_available_offline', { ...d, half: undefined, event_id: event }); expect(r.s, JSON.stringify(r.b)).toBe(200);
    expect(r.b.content.member).toMatchObject({ name: 'Visit, Zztest', address: expect.anything() }); expect(JSON.stringify(r.b.content)).toContain('12 Zztest Street'); expect(JSON.stringify(r.b.content)).not.toMatch(/ssn|cin|audit/i);
    expect(Date.parse(r.b.expires_at) - clock.now().getTime()).toBeLessThanOrEqual(24 * 3_600_000); const unlock = async () => (await act('ana', 'unlock_offline_device', { device_id: d.device_id, device_token: d.device_token })).b.visits;
    expect(await unlock()).toEqual([r.b.id]); const ends = (await db.query<{ expires_at: Date }>(`select expires_at from offline_pack where id = $1`, [r.b.id]))[0]!.expires_at; const ending = async (at: Date) => { await db.query(`update offline_pack set expires_at = $2 where id = $1`, [r.b.id, at]); }; await ending(new Date(clock.now().getTime() - 1000)); expect(await unlock()).toEqual([]); await ending(ends);
    expect((await act('ana', 'end_offline_visits')).b.ended).toBe(1); expect(await unlock()).toEqual([]);
    const far = await visit('ana', member, new Date(start.getTime() + 5 * 86_400_000)); expect((await act('ana', 'make_visit_available_offline', { device_id: d.device_id, device_token: d.device_token, event_id: far })).s).toBe(400);
  });

  it('tells only the time for a member with a confidential address or a safety hold', async () => {
    const d = await device('ana'); for (const [i, m] of [hidden, held].entries()) {
      const event = await visit('ana', m, new Date(start.getTime() + (i + 2) * 3_600_000)); const r = await act('ana', 'make_visit_available_offline', { device_id: d.device_id, device_token: d.device_token, event_id: event }); expect(r.s, JSON.stringify(r.b)).toBe(200);
      expect(Object.keys(r.b.content).sort()).toEqual(['check_online', 'end_at', 'event_id', 'occurrence', 'start_at', 'time_zone']); expect(JSON.stringify(r.b)).not.toMatch(/Zzhidden|Zztest|hold|confidential/i);
    }
  });

  it('receives an item exactly once, also when it is sent twice at the same moment', async () => {
    const d = await device('ana'); const one = item('outreach', attempt()); const n = () => count(`select count(*) as n from o_outreach_attempt where agency_id = $1`, [agencyId]); const before = await n();
    const [a, b] = await Promise.all([send('ana', d, one), send('ana', d, one)]); const again = await send('ana', d, one); expect([a[0]!.state, b[0]!.state, again[0]!.state]).toEqual(['saved', 'saved', 'saved']); expect(new Set([a[0]!.record_id, b[0]!.record_id, again[0]!.record_id]).size).toBe(1);
    expect(await n()).toBe(before + 1); const [row] = await db.query<{ attempted_at: Date; staff_id: string }>(`select attempted_at, staff_id from o_outreach_attempt where id = $1`, [a[0]!.record_id]); expect(row!.staff_id).toBe(people.ana!.id); expect(row!.attempted_at.toISOString()).toBe((one.data as any).attempted_at);
    expect(await count(`select count(*) as n from offline_item where id = $1 and payload is null`, [one.id])).toBe(1); const ben = await device('ben'); expect((await act('ben', 'send_offline_items', { device_id: ben.device_id, device_token: ben.device_token, items: [one] })).s).toBe(403);
  });

  it('keeps an entry that a rule stops, for its author to correct', async () => {
    const d = await device('ana'); const bad = item('outreach', { ...attempt(), outcome: 'declined', comment: null }); const [r] = await send('ana', d, bad); expect(r).toMatchObject({ state: 'refused' }); expect(r!.reason).toMatch(/reason/);
    expect((await act('ben', 'get_offline_item', { id: bad.id })).s).toBe(404); expect((await act('ana', 'get_offline_item', { id: bad.id })).b.data.outcome).toBe('declined');
    const ok = await act('ana', 'decide_offline_item', { id: bad.id, decision: 'save', data: { ...(bad.data as object), comment: 'No time now.' } }); expect(ok.s, JSON.stringify(ok.b)).toBe(200); expect((await act('ana', 'decide_offline_item', { id: bad.id, decision: 'save' })).s).toBe(404);
    expect((await send('ana', d, bad))[0]).toMatchObject({ state: 'saved', record_id: ok.b.saved.id });
  });

  it('saves a lead, a contact and an activity written without a connection once each (SCRM-207)', async () => {
    await db.query(`update role set permissions = permissions || array['offline.use'] where agency_id = $1 and key = 'agency_admin'`, [agencyId]);
    const d = await device('admin'); const lead = item('lead', { first_name: 'ZZTEST', last_name: 'Fair', phone: '(805) 555-0188', source: 'walk_in', note: 'Asked about housing help at the fair.' });
    const [a] = await send('admin', d, lead); expect(a, JSON.stringify(a)).toMatchObject({ state: 'saved', object: 'lead' }); expect((await send('admin', d, lead))[0]!.record_id).toBe(a!.record_id);
    expect(await count(`select count(*) as n from o_lead where agency_id = $1 and last_name = 'Fair'`, [agencyId])).toBe(1); expect(await count(`select count(*) as n from activity where record_id = $1`, [a!.record_id])).toBe(1);
    const [c] = await send('admin', d, item('contact', { first_name: 'ZZTEST', last_name: 'Partner', job_title: 'Coordinator' })); expect(c).toMatchObject({ state: 'saved', object: 'contact' });
    const [e] = await send('admin', d, item('activity', { object: 'contact', record_id: c!.record_id, type: 'call', body: 'Called back.' })); expect(e, JSON.stringify(e)).toMatchObject({ state: 'saved' });
    // What the screen would refuse waits for its author, and nothing is made.
    const [no] = await send('admin', d, item('lead', { first_name: 'ZZTEST', last_name: 'Nowhere', source: 'no_such_source' })); expect(no!.state).toBe('refused'); expect(await count(`select count(*) as n from o_lead where agency_id = $1 and last_name = 'Nowhere'`, [agencyId])).toBe(0);
  });

  it('writes a note draft in steps, and asks the author when somebody changed it meanwhile', async () => {
    const d = await device('ana'); const event = await visit('ana', member, new Date(start.getTime() + 6 * 3_600_000)); const first = item('note', { member_id: member, event_id: event, patch: { narrative: 'First words.' } }); const second = item('note', { member_id: member, after_item: first.id, patch: { narrative: 'First words. More words.' } });
    const [a, b] = await send('ana', d, first, second); expect([a, b].map((x) => [x!.state, x!.reason])).toEqual([['saved', null], ['saved', null]]); expect(b!.record_id).toBe(a!.record_id);
    const note = async () => (await db.query<any>(`select narrative, status, author_id, appointment_id, updated_at from o_note where id = $1`, [a!.record_id]))[0]; expect(await note()).toMatchObject({ narrative: 'First words. More words.', status: 'draft', author_id: people.ana!.id, appointment_id: event });
    const version = (await note()).updated_at.toISOString(); const other = await call('ana', `/api/clinical/notes/${a!.record_id}/draft`, { patch: { narrative: 'Written on the computer.' }, version }, 'PATCH'); expect(other.s, JSON.stringify(other.b)).toBe(200);
    const late = item('note', { member_id: member, record_id: a!.record_id, version, patch: { narrative: SECRET } }); expect((await send('ana', d, late))[0]!.state).toBe('conflict'); expect((await note()).narrative).toBe('Written on the computer.');
    const raw = await db.query<{ lies: string }>(`select payload || '' as lies from offline_item where id = $1`, [late.id]); expect(raw[0]!.lies).not.toContain(SECRET); expect((await act('ana', 'list_offline_items')).b.items.map((x: any) => x.id)).toContain(late.id);
    expect((await act('ana', 'decide_offline_item', { id: late.id, decision: 'leave_out' })).s).toBe(400); expect((await act('ana', 'decide_offline_item', { id: late.id, decision: 'save' })).s).toBe(200); expect((await note()).narrative).toBe(SECRET);
    // The app changed the note meanwhile, not its words: what was typed outside goes in by itself.
    const met = item('note', { member_id: member, record_id: a!.record_id, version, was: { narrative: SECRET }, patch: { narrative: `${SECRET} Typed outside.` } }); expect((await send('ana', d, met))[0]!.state).toBe('saved'); expect((await note()).narrative).toBe(`${SECRET} Typed outside.`);
    const twice = item('note', { member_id: member, event_id: event, patch: { narrative: 'A second one.' } }); expect((await send('ana', d, twice))[0]!.state).toBe('conflict');
  });

  it('holds an entry for a supervisor when the person may no longer open the member', async () => {
    const d = await device('ana'); const theirs = await make('member', { first_name: 'Zztest', last_name: 'Moved', date_of_birth: '1980-01-01', care_manager_id: people.ben!.id, owner_id: people.ben!.id, status: 'active' }); await db.query(`update role set record_access = 'own' where agency_id = $1 and key = 'care_manager'`, [agencyId]);
    const away = item('note', { member_id: theirs, patch: { type: 'care_coordination', narrative: SECRET } }); const visited = item('outreach', attempt(theirs)); expect((await send('ana', d, away, visited)).map((x) => x.state)).toEqual(['held', 'held']);
    expect((await act('ana', 'get_offline_item', { id: away.id })).s).toBe(404); expect((await act('ben', 'get_offline_item', { id: away.id })).s).toBe(404); expect((await act('sue', 'get_offline_item', { id: away.id })).b.data.patch.narrative).toBe(SECRET);
    expect(await count(`select count(*) as n from o_task where agency_id = $1 and source_key = $2 and assignee_id = $3 and status not in ('done', 'cancelled')`, [agencyId, `offline:${away.id}:decide`, people.sue!.id])).toBe(1);
    const kept = await act('sue', 'decide_offline_item', { id: away.id, decision: 'save' }); expect(kept.s, JSON.stringify(kept.b)).toBe(200); expect((await db.query(`select author_id, status from o_note where id = $1`, [kept.b.saved.id]))[0]).toEqual({ author_id: people.ana!.id, status: 'draft' });
    expect((await act('sue', 'decide_offline_item', { id: visited.id, decision: 'leave_out', reason: 'Another person visited.' })).s).toBe(200); expect(await count(`select count(*) as n from offline_item where id = $1 and state = 'dropped' and payload is null`, [visited.id])).toBe(1);
  });

  it('takes a photo and the answers of a form', async () => {
    const d = await device('ana'); const boss = { ...sys, user: { ...sys.user, id: people.admin!.id, name: 'ZZTEST admin' } }; const forms = await import('../../src/modules/clinical/forms.js');
    const made = await forms.createForm(boss, { key: 'zz_offline', name: 'ZZTEST form', category: 'other', definition: { schema: 1, key: 'zz_offline', title: 'ZZTEST form', languages: ['en'], settings: { whoMayFill: ['staff'] }, license: { status: 'agency_owned' }, pages: [{ key: 'p1', sections: [{ key: 's1', fields: [{ key: 'q1', type: 'short_text', label: 'ZZTEST question' }] }] }] } as never }); await forms.publishForm(boss, made.form.id); const form = { id: made.form.id };
    const photo = item('photo', { member_id: member, name: 'home.png', file: PIXEL }); const fake = item('photo', { member_id: member, name: 'home.png', file: Buffer.from('<html>').toString('base64') }); const filled = item('form', { member_id: member, form_id: form.id, answers: { q1: SECRET } });
    const r = await send('ana', d, photo, fake, filled); expect(r.map((x) => [x.state, x.state === 'refused' ? null : x.reason])).toEqual([['saved', null], ['refused', null], ['saved', null]]);
    expect(await count(`select count(*) as n from doc_link where document_id = $1 and record_id = $2`, [r[0]!.record_id, member])).toBe(1); expect(await engine.getRecord(sys, 'form_response', r[2]!.record_id!)).toMatchObject({ status: 'draft', answers: { q1: SECRET } });
  });

  it('closes a removed device and the device of a person whose access ended', async () => {
    const d = await device('ana'); const key = { device_id: d.device_id, device_token: d.device_token }; const erase = async (k: object) => (await call(null, '/api/public/offline/check', k)).b; expect(await erase(key)).toEqual({ erase: false }); expect(await erase({ ...key, device_token: 'y'.repeat(43) })).toEqual({ erase: true });
    expect((await act('ben', 'remove_offline_device', { id: d.device_id })).s).toBe(404); expect((await act('ana', 'remove_offline_device', { id: d.device_id })).b.removed).toBe(1); expect(await erase(key)).toEqual({ erase: true }); expect((await act('ana', 'unlock_offline_device', key)).b).toEqual({ erase: true });
    expect(await count(`select count(*) as n from offline_device where id = $1 and secret is null`, [d.device_id])).toBe(1); expect((await act('ana', 'send_offline_items', { ...key, items: [item('outreach', attempt())] })).s).toBe(404);
    const b = await device('ben'); const [m] = await db.query<{ id: string }>(`select id from membership where agency_id = $1 and user_id = $2`, [agencyId, people.ben!.id]); const off = await call('admin', `/api/setup/users/${m!.id}`, { status: 'deactivated' }, 'PATCH'); expect(off.s, JSON.stringify(off.b)).toBe(200);
    expect(await erase({ device_id: b.device_id, device_token: b.device_token })).toEqual({ erase: true }); expect(await count(`select count(*) as n from offline_device where user_id = $1 and secret is not null`, [people.ben!.id])).toBe(0);
  });
});
