// What the privacy officer is told about access to records, through the real server. Every person is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL; const PASS = 'violet-Harbor-lamp-42';

describe.skipIf(!url)('signals to the privacy officer', () => {
  let app: Awaited<ReturnType<typeof import('../../src/app.js')['buildApp']>>; let db: typeof import('../../src/db/client.js'); let clock: typeof import('../../src/lib/clock.js');
  let agencyId: string; const people: Record<string, { id: string; email: string; cookie: string }> = {}; let ip = 1;
  const signIn = (email: string, country?: string) => app.inject({ method: 'POST', url: '/api/auth/sign-in/email', headers: { 'x-forwarded-for': `10.9.0.${ip++ % 250}`, ...(country ? { 'cf-ipcountry': country } : {}) }, payload: { email, password: PASS } });
  const cookieOf = (r: { headers: Record<string, unknown> }) => [r.headers['set-cookie']].flat().map((c) => String(c).split(';')[0]).join('; ');
  const call = async (who: string, method: 'GET' | 'POST' | 'PUT', path: string, payload?: unknown) => { const r = await app.inject({ method, url: path, headers: { cookie: people[who]!.cookie, 'x-agency-id': agencyId, 'x-forwarded-for': `10.8.0.${ip++ % 250}` }, ...(payload === undefined ? {} : { payload: payload as object }) }); return { s: r.statusCode, b: r.body ? (r.headers['content-type']?.toString().includes('json') ? r.json() : r.body) : null }; };
  type Seen = { id: string; title: string; user_name: string; facts: Array<{ name: string; value: string | number }>; outcome: string | null; incident_number: string | null };
  const signals = async (who = 'pat', status = 'to_review') => (await call(who, 'POST', '/api/actions/list_privacy_signals', { status })).b.signals as Seen[];
  const about = async (title: string) => (await signals()).filter((s) => s.title === title);
  const incidents = async () => (await db.query<{ n: number }>(`select count(*)::int as n from o_privacy_incident where agency_id = $1`, [agencyId]))[0]!.n;

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); clock = await import('../../src/lib/clock.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); const { syncObjectTables } = await import('../../src/platform/ddl.js'); await syncObjectTables();
    app = await (await import('../../src/app.js')).buildApp({ logger: false }); await syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-signals-${Date.now()}`;
    const agency = await createAgency({ name: 'ZZTEST Signals Agency', slug, timezone: 'America/Los_Angeles' }); agencyId = agency.id;
    for (const [key, name, role] of [['pat', 'ZZTEST Pat Privacy', 'privacy_officer'], ['bo', 'ZZTEST Bo Backup', 'privacy_officer'], ['sam', 'ZZTEST Sam Super', 'supervisor'], ['ana', 'ZZTEST Ana Care', 'care_manager']] as const) {
      const email = `${key}@${slug}.test`; const id = await addUserToAgency({ agencyId, roleId: agency.roles[role]!, name, email, password: PASS }); people[key] = { id, email, cookie: cookieOf(await signIn(email, 'US')) };
    }
    const s = await call('pat', 'GET', '/api/compliance/settings'); const { signal_times: _t, ...rest } = s.b.settings as Record<string, unknown>;
    expect((await call('pat', 'PUT', '/api/compliance/settings', { ...rest, privacy_officer_id: people.pat!.id, backup_officer_id: people.bo!.id, signal_opens: 3, signal_rows: 5 })).s).toBe(200);
  }, 120_000);
  afterAll(async () => { clock?.setClockOffset(0); await app?.close(); await db?.pool.end().catch(() => undefined); });

  it('tells about a sign-in from a new country once, and not about a known one or an unknown place', async () => {
    await signIn(people.sam!.email, 'US'); await signIn(people.sam!.email); await signIn(people.sam!.email, 'XX'); expect(await about('Sign-in from a new country')).toEqual([]);
    await signIn(people.sam!.email, 'FR'); await signIn(people.sam!.email, 'FR');
    const [seen, ...more] = await about('Sign-in from a new country'); expect(more).toEqual([]);
    expect(seen).toMatchObject({ user_name: 'ZZTEST Sam Super', facts: [{ name: 'Country', value: 'France' }, { name: 'Countries before', value: 'United States' }] });
    const told = await db.query<{ title: string; body: string }>(`select title, body from notification where agency_id = $1 and user_id = $2 and link = '/compliance?tab=signals'`, [agencyId, people.pat!.id]);
    expect(told).toHaveLength(1); expect(JSON.stringify(told)).not.toContain('ZZTEST');
    const known = async () => (await call('pat', 'POST', '/api/actions/list_privacy_signals', { status: 'to_review' })).b.country_known; expect(await known()).toBe(true);
    await db.query(`update auth_event set country = null where user_id = $1`, [people.bo!.id]); expect(await known()).toBe(true);
  });

  it('counts restricted records opened against the person’s own usual number', async () => {
    const { audit } = await import('../../src/platform/audit.js'); const { randomUUID } = await import('node:crypto'); const DAY = 86_400_000;
    const open = (id: string, restricted = true) => audit({ agencyId, userId: people.ana!.id, userName: 'ZZTEST Ana Care', action: 'view', object: 'note', recordId: id, restricted });
    // Two a day is usual for this person; the limits here are 3 records and 3 times the usual number.
    for (const back of [3, 2]) { clock.setClockOffset(-back * DAY); await open(randomUUID()); await open(randomUUID()); } clock.setClockOffset(0);
    const same = randomUUID(); for (let i = 0; i < 9; i += 1) await open(same); for (let i = 0; i < 9; i += 1) await open(randomUUID(), false);
    for (let i = 0; i < 4; i += 1) await open(randomUUID()); expect(await about('Many restricted records opened')).toEqual([]);
    await open(randomUUID()); const [seen] = await about('Many restricted records opened'); expect(seen!.facts).toEqual([{ name: 'Restricted records opened that day', value: 6 }, { name: 'Usual number in a day', value: 2 }]);
    expect((await call('pat', 'POST', '/api/actions/review_privacy_signal', { signal_id: seen!.id, outcome: 'explained', note: 'Covered for a colleague.' })).s).toBe(200);
    await open(randomUUID()); expect(await about('Many restricted records opened')).toEqual([]);
  });

  it('marks a restricted record as such when it is opened on its page', async () => {
    const made = await call('sam', 'POST', '/api/o/member', { first_name: 'ZZTEST Sig', last_name: 'Nal', date_of_birth: '1980-01-01' }); expect(made.s).toBeLessThan(300);
    const { createRecord } = await import('../../src/platform/engine.js'); const { systemCtx } = await import('../../src/modules/workflow/store.js'); const { inAgency } = await import('../../src/db/scope.js');
    const note = await inAgency(agencyId, async () => createRecord(await systemCtx(agencyId), 'note', { member_id: made.b.id, type: 'care_coordination', service_date: '2026-12-01', sensitive: true, restriction_reason: 'other' }, { system: true, skipHooks: true }));
    expect((await call('pat', 'GET', `/api/o/note/${note.id}`)).s).toBe(428); const [why] = await (await import('../../src/platform/engine.js')).picklistOptions(agencyId, 'restricted_open_reason');
    expect((await call('pat', 'POST', '/api/actions/give_opening_reason', { object: 'note', record_id: note.id, reason: why!.value, details: 'ZZTEST' })).s).toBe(200); expect((await call('pat', 'GET', `/api/o/note/${note.id}`)).s).toBe(200);
    expect(await db.query(`select restricted from audit_log where agency_id = $1 and user_id = $2 and action = 'view' and record_id = $3`, [agencyId, people.pat!.id, note.id])).toEqual([{ restricted: true }]);
  });

  it('adds up what a person exports in a day, and only opens an incident when the officer decides so', async () => {
    for (let i = 0; i < 2; i += 1) expect((await call('sam', 'POST', '/api/o/member', { first_name: `ZZTEST Row${i}`, last_name: 'Out', date_of_birth: `198${i}-02-01` })).s).toBeLessThan(300);
    const out = () => call('sam', 'POST', '/api/o/member/export', { columns: ['last_name'], format: 'csv' });
    expect((await out()).s).toBe(200); expect(await about('Large export')).toEqual([]); await out();
    const [seen] = await about('Large export'); expect(seen!.facts).toEqual([{ name: 'Records exported that day', value: 6 }, { name: 'Files that day', value: 2 }]);
    expect(await incidents()).toBe(0);
    const bad = await call('pat', 'POST', '/api/actions/review_privacy_signal', { signal_id: seen!.id, outcome: 'incident', note: 'No reason found.' }); expect(bad.s).toBe(400); expect(JSON.stringify(bad.b)).toContain('Category is required.');
    const [category] = (await call('pat', 'GET', '/api/meta')).b.picklists.find((p: { key: string }) => p.key === 'privacy_category').options as Array<{ value: string }>;
    const done = await call('pat', 'POST', '/api/actions/review_privacy_signal', { signal_id: seen!.id, outcome: 'incident', category: category!.value, severity: '3', note: 'No reason found.' }); expect(done.b).toMatchObject({ outcome: 'incident' }); expect(await incidents()).toBe(1);
    expect((await call('pat', 'POST', '/api/actions/review_privacy_signal', { signal_id: seen!.id, outcome: 'explained', note: 'Again' })).s).toBe(409);
    expect((await signals('pat', 'all')).find((s) => s.id === seen!.id)!.incident_number).toBeTruthy();
  });

  it('tells when somebody opens their own record or that of a VIP, once with a number, and never whose', async () => {
    const make = async (last: string, more: object = {}) => { const r = await call('sam', 'POST', '/api/o/member', { first_name: 'ZZTEST', last_name: last, date_of_birth: '1980-01-01', ...more }); expect(r.s, JSON.stringify(r.b)).toBeLessThan(300); return r.b.id as string; };
    const own = await make('Own', { email: people.sam!.email.toUpperCase() }); const known = await make('Known'); const plain = await make('Plain');
    // Only the privacy officer marks a VIP.
    const vip = (who: string) => call(who, 'POST', '/api/actions/mark_vip_record', { member_id: known, vip: true }); expect((await vip('sam')).s).toBe(403); const marked = await vip('pat'); expect(marked.s, JSON.stringify(marked.b)).toBe(200);
    const open = (id: string) => call('sam', 'GET', `/api/o/member/${id}`); await open(plain); await open(own); await open(own); await open(known);
    await expect.poll(async () => (await about('Own member record asked for'))[0]?.facts).toEqual([{ name: 'Pages opened', value: 2 }]); await expect.poll(async () => (await about('VIP record opened'))[0]?.facts).toEqual([{ name: 'Pages opened', value: 1 }]);
    const all = await signals(); expect(all.filter((s) => /Own member|VIP/.test(s.title))).toHaveLength(2); for (const id of [own, known]) expect(JSON.stringify(all)).not.toContain(id);
  });

  it('shows a signal about the officer to the backup only, and nothing to anyone else', async () => {
    for (let i = 0; i < 5; i += 1) expect((await call('pat', 'POST', '/api/security/signing/check', { secret: 'not-the-password' })).s).toBeGreaterThanOrEqual(400);
    expect(await about('Repeated wrong identity checks')).toEqual([]);
    const [seen] = (await signals('bo')).filter((s) => s.title === 'Repeated failed identity checks'); expect(seen).toMatchObject({ user_name: 'ZZTEST Pat Privacy', facts: [{ name: 'Wrong entries in a row', value: 5 }] });
    expect((await call('pat', 'POST', '/api/actions/review_privacy_signal', { signal_id: seen!.id, outcome: 'explained', note: 'Mine' })).s).toBe(404);
    expect((await call('ana', 'POST', '/api/actions/list_privacy_signals', {})).s).toBe(403);
  });
});
