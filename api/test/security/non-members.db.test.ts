// A person who asked for help and is not yet a member is protected like one: the roles that open no people's records read
// nothing of them, in any list. Sales prospects and rows about nobody stay as they were. Everyone is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL;
const PASS = 'violet-Harbor-lamp-42';
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('rows about people who are not members', () => {
  let app: any; let db: any; let engine: any; let agencyId = ''; const cookies: Record<string, string> = {}; const ids: Record<string, string> = {};
  const call = async (who: string, method: 'GET' | 'POST', path: string, payload?: unknown) => { const r = await app.inject({ method, url: path, headers: { cookie: cookies[who]!, 'x-agency-id': agencyId, 'x-requested-with': 'supportsync', origin: 'http://localhost:5173' }, payload }); return { s: r.statusCode, text: r.body as string }; };
  const ROLES = [['admin', 'agency_admin'], ['intake', 'intake_coordinator'], ['sup', 'supervisor'], ['cam', 'care_manager'], ['director', 'executive_director'], ['grants', 'grants_manager'], ['community', 'outreach_marketing'], ['hr', 'hr']] as const;
  const NAMES = ['Bookwell', 'bookwell-private', 'Callback for Bookwell', 'Olive-letter'];

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); const { syncObjectTables } = await import('../../src/platform/ddl.js'); await syncObjectTables();
    app = await (await import('../../src/app.js')).buildApp({ logger: false }); await syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-nonmember-${Date.now()}`;
    const agency = await createAgency({ name: 'ZZTEST Booking Agency', slug, timezone: 'America/Los_Angeles' }); agencyId = agency.id;
    let ip = 1;
    for (const [key, role] of ROLES) {
      const email = `${key}@${slug}.test`; ids[key] = await addUserToAgency({ agencyId, roleId: agency.roles[role]!, name: `ZZTEST ${key}`, email, password: PASS });
      const r = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', headers: { 'x-forwarded-for': `10.3.0.${ip++}` }, payload: { email, password: PASS } });
      cookies[key] = [r.headers['set-cookie']].flat().map((c: unknown) => String(c).split(';')[0]).join('; ');
    }
    const { ctxForUser } = await import('../../src/modules/reports/store.js'); const ctx = (await ctxForUser(agencyId, ids.intake!))!;
    const make = (object: string, data: Record<string, unknown>) => engine.createRecord(ctx, object, data, { system: true });
    // What an online booking leaves behind: an inquiry, the appointment in the host's calendar and a task for intake.
    const lead = await make('lead', { first_name: 'ZZTEST Olive', last_name: 'Bookwell', status: 'new', email: 'bookwell-private@example.test', source: 'website_form', consent_to_contact: true, owner_id: ids.intake });
    ids.lead = lead.id;
    const { ensurePersonalCalendar } = await import('../../src/modules/scheduling/access.js'); const calendar = await ensurePersonalCalendar(ctx, ids.intake!);
    await make('calendar_event', { title: 'Visit: ZZTEST Olive Bookwell', kind: 'appointment', calendar_id: calendar.id, status: 'requested', start_at: '2027-03-02T18:00:00Z', end_at: '2027-03-02T18:30:00Z', staff_id: ids.intake, organizer_id: ids.intake, owner_id: ids.intake, lead_id: lead.id, booked_online: true });
    await make('task', { subject: 'Callback for Bookwell', lead_id: lead.id, assignee_id: ids.intake, owner_id: ids.intake, status: 'open' });
    const boundary = 'zzboundary';
    const up = await app.inject({ method: 'POST', url: '/api/documents/upload', headers: { cookie: cookies.intake!, 'x-agency-id': agencyId, 'x-requested-with': 'supportsync', origin: 'http://localhost:5173', 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload: [`--${boundary}`, 'Content-Disposition: form-data; name="object"', '', 'lead', `--${boundary}`, 'Content-Disposition: form-data; name="record_id"', '', lead.id, `--${boundary}`, 'Content-Disposition: form-data; name="file"; filename="Olive-letter.txt"', 'Content-Type: text/plain', '', 'ZZTEST words about a person.', `--${boundary}--`, ''].join('\r\n') });
    if (up.statusCode >= 300) throw new Error(`upload ${up.statusCode} ${up.body}`);
    // And what must not disappear: a sales prospect, and a task about nobody.
    await make('lead', { first_name: 'ZZTEST Pat', last_name: 'Partnerly', company: 'ZZTEST Clinic', type: 'partner', status: 'new', source: 'community_partner', owner_id: ids.admin });
    await make('task', { subject: 'ZZTEST Team lunch order', assignee_id: ids.intake, owner_id: ids.intake, status: 'open' });
  }, 180_000);
  afterAll(async () => { await app?.close(); await db?.pool.end().catch(() => undefined); });

  const readable = async (who: string) => {
    const window = 'from=2027-03-01T00:00:00Z&to=2027-03-08T00:00:00Z';
    const answers = await Promise.all([
      ...['lead', 'calendar_event', 'task'].flatMap((o) => [call(who, 'POST', `/api/o/${o}/query`, { pageSize: 50 }), call(who, 'POST', `/api/o/${o}/lookup`, { q: '' })]),
      call(who, 'GET', `/api/calendar/events?${window}&staff=${ids.intake}`), call(who, 'GET', '/api/search?q=Bookwell'), call(who, 'GET', '/api/documents?view=all&pageSize=50'),
    ]);
    return answers.map((a) => a.text).join('\n');
  };

  it('shows nothing of them to roles that open no people’s records', async () => {
    for (const who of ['director', 'grants', 'community', 'hr']) {
      const text = await readable(who);
      expect([who, NAMES.filter((n) => text.includes(n))]).toEqual([who, []]);
      expect((await call(who, 'GET', `/api/o/lead/${ids.lead}`)).s).toBeGreaterThanOrEqual(400);
      expect((await call(who, 'GET', `/api/documents?object=lead&record=${ids.lead}`)).text).not.toContain('Olive-letter');
    }
  });

  it('shows the taken time, and the file to intake', async () => {
    const day = await call('director', 'GET', `/api/calendar/events?from=2027-03-01T00:00:00Z&to=2027-03-08T00:00:00Z&staff=${ids.intake}`);
    expect(JSON.parse(day.text).events.map((e: any) => [e.title, e.access])).toEqual([['Busy', 'busy']]);
    expect((await call("intake", "GET", `/api/documents?object=lead&record=${ids.lead}`)).text).toContain("Olive-letter");
  });

  it('keeps them for intake, supervisors and care managers, and leaves prospects and rows about nobody alone', async () => {
    for (const who of ['admin', 'intake', 'sup', 'cam']) expect([who, (await readable(who)).includes('Bookwell')]).toEqual([who, true]);
    expect((await call('community', 'POST', '/api/o/lead/query', { pageSize: 50 })).text).toContain('Partnerly');
    expect((await readable('community')).includes('Team lunch order')).toBe((await readable('intake')).includes('Team lunch order'));
  });
});
