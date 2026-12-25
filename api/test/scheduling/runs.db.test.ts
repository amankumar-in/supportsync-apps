// Reminder runs, the wording for the most sensitive members, the day route, search and open times. Every person is fictional.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';

const url = process.env.TEST_DATABASE_URL;
const LA = 'America/Los_Angeles';

describe.skipIf(!url)('reminder runs, day route and search', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let clock: typeof import('../../src/lib/clock.js'); let tz: typeof import('../../src/modules/scheduling/tz.js');
  let actions: typeof import('../../src/modules/scheduling/actions.js'); let named: typeof import('../../src/platform/actions.js'); let route: typeof import('../../src/modules/scheduling/day-route.js'); let drive: typeof import('../../src/modules/scheduling/drive-time.js');
  let admin: Ctx; let ana: Ctx; let ben: Ctx; let typeId: string;
  const at = (day: number, h: number, mi = 0) => tz.fromLocal({ y: 2027, m: 5, d: day, h, mi, s: 0 }, LA).toISOString();
  const setNow = (iso: string) => clock.setClockOffset(new Date(iso).getTime() - Date.now());
  const make = (object: string, data: Record<string, unknown>) => engine.createRecord(admin, object, data, { system: true });
  const run = <T = any>(ctx: Ctx, name: string, input: Record<string, unknown> = {}) => named.runAction(ctx, name, input) as Promise<T>;
  const member = async (last: string, more: Record<string, unknown> = {}) => (await make('member', { first_name: 'ZZTEST', last_name: last, date_of_birth: '1980-01-01', phone: `805555${String(Math.floor(Math.random() * 9000) + 1000)}`, email: `${last.toLowerCase()}@example.test`, ok_text: true, ok_email: true, owner_id: ana.user.id, care_manager_id: ana.user.id, ...more })).id;
  const visit = async (day: number, h: number, memberId: string, extra: Record<string, unknown> = {}, who: Ctx = ana) => String((await actions.createEvent(who, { kind: 'appointment', title: 'Visit', appointment_type_id: typeId, member_id: memberId, start_at: at(day, h), end_at: at(day, h + 1), staff_id: who.user.id, ...extra }, { override_reason: 'Test' })).event!.id);
  const outbox = (memberId: string) => db.query<any>(`select * from outbox_message where agency_id = $1 and member_id = $2 order by created_at`, [admin.agency.id, memberId]);

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true', PUBLIC_WEB_URL: 'https://app.example.test' });
    await import('../../src/objects/index.js');
    db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); clock = await import('../../src/lib/clock.js'); tz = await import('../../src/modules/scheduling/tz.js');
    await import('../../src/modules/scheduling/named-actions.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables(); await (await import('../../src/modules/scheduling/tables.js')).ensureSchedulingTables();
    actions = await import('../../src/modules/scheduling/actions.js'); named = await import('../../src/platform/actions.js'); route = await import('../../src/modules/scheduling/day-route.js'); drive = await import('../../src/modules/scheduling/drive-time.js');
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js');
    const slug = `zztest-runs-${Date.now()}`;
    const agency = await createAgency({ name: 'ZZTEST Run Agency', slug, timezone: LA });
    // This agency texts the day and time to everybody; who must agree first is tested with the templates.
    // The number a text has to name: without one the sending rules stop every text, as they do for a real agency.
    await db.query(`update agency set phone = '+18055550100', settings = jsonb_set(coalesce(settings, '{}'), '{messaging}', '{"textDetails": "all"}') where id = $1`, [agency.id]);
    const [a] = await db.query<Ctx['agency']>(`select * from agency where id = $1`, [agency.id]);
    const person = async (name: string, key: string, recordAccess: 'team' | 'all'): Promise<Ctx> => {
      const email = `${name.split(' ')[0]!.toLowerCase()}@${slug}.test`;
      const id = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles[key]!, name, email, password: 'violet-Harbor-lamp-1!' });
      const [role] = await db.query<{ permissions: string[] }>(`select permissions from role where id = $1`, [agency.roles[key]]); const [m] = await db.query<{ id: string }>(`select id from membership where agency_id = $1 and user_id = $2`, [agency.id, id]);
      const permissions = new Set(role!.permissions);
      return { user: { id, name, email }, agency: a!, membership: { id: m!.id, role_id: agency.roles[key]!, team_id: null, title: null, credentials: null, preferences: {} }, role: { id: agency.roles[key]!, key, name: key, record_access: recordAccess }, permissions, can: (p: string) => permissions.has(p), ip: '127.0.0.1', userAgent: 'test' } as unknown as Ctx;
    };
    admin = await person('Avery Admin', 'agency_admin', 'all'); ana = await person('Ana Ortiz', 'care_manager', 'team'); ben = await person('Ben Cho', 'care_manager', 'team');
    setNow('2027-05-03T17:00:00Z');
    typeId = (await make('appointment_type', { name: 'Home visit', default_duration: 60 })).id;
  }, 120_000);
  beforeEach(() => setNow('2027-05-03T17:00:00Z'));
  afterAll(async () => { clock?.setClockOffset(0); await db?.pool.end().catch(() => undefined); });

  it('lists a day with what each member would get, sends once, and follows the answer', async () => {
    const yes = await member('Alder'); const no = await member('Birch', { ok_text: false, ok_email: false });
    const a = await visit(10, 9, yes); const b = await visit(10, 11, no); await visit(11, 9, yes);
    const first = await run(ana, 'list_reminder_run', { date: '2027-05-10' });
    expect(first.lines.map((l: any) => [l.instance_id, l.state])).toEqual([[a, 'ready'], [b, 'no_permission']]);
    expect(first.lines[0].text).toContain('9:00'); expect(first.lines[0].to).toMatch(/^…\d{4}$/);
    expect(await outbox(yes)).toHaveLength(0);
    const sent = await run(ana, 'send_reminder_run', { date: '2027-05-10', instance_ids: [a, b] });
    expect(sent).toMatchObject({ sent: 1, not_sent: 1 }); expect(await outbox(yes)).toHaveLength(1);
    const after = await run(ana, 'list_reminder_run', { date: '2027-05-10' });
    expect(after.lines[0]).toMatchObject({ state: 'already_reminded', answer: 'waiting', last_channel: 'sms' });
    // Twice only when the person asks for it.
    expect((await run(ana, 'send_reminder_run', { date: '2027-05-10', instance_ids: [a] })).sent).toBe(0);
    expect((await run(ana, 'send_reminder_run', { date: '2027-05-10', instance_ids: [a], include_reminded: true })).sent).toBe(1);
    await actions.changeStatus(ana, a, 'confirm');
    expect((await run(ana, 'list_reminder_run', { date: '2027-05-10' })).lines[0].answer).toBe('confirmed');
    await actions.cancelEvent(ana, a, { reason: 'member_request', cancelled_by: 'member' });
    expect((await run(ana, 'list_reminder_run', { date: '2027-05-10' })).lines[0].answer).toBe('cancelled');
  });

  it('reminds one date of a series for that date only', async () => {
    const who = await member('Cedar'); const id = await visit(12, 9, who, { rrule: 'FREQ=WEEKLY;COUNT=3' });
    const [line] = (await run(ana, 'list_reminder_run', { date: '2027-05-19' })).lines;
    expect(line.instance_id).toBe(`${id}_20270519T090000`);
    expect((await run(ana, 'send_reminder_run', { date: '2027-05-19', instance_ids: [line.instance_id] })).sent).toBe(1);
    const [own] = await db.query<any>(`select rrule from o_calendar_event where series_id = $1`, [id]);
    // Without a written agreement the text stays short: no link, and “1” confirms this date and not the series.
    expect(own.rrule).toBeNull(); const [text] = await outbox(who);
    expect(text.body).toContain('Reply 1 to confirm, 2 to change.'); expect(text.body).not.toContain('http'); expect(text.body.length).toBeLessThan(160);
    await db.query(`update outbox_message set status = 'sent', sent_at = $2 where id = $1`, [text.id, clock.now()]);
    const { memberTextReply } = await import('../../src/modules/scheduling/booking.js');
    expect(await memberTextReply(ana.agency, text.to_address, 'confirm')).toMatchObject({ memberId: who });
    const statuses = await db.query<any>(`select id = $1::uuid as series, status from o_calendar_event where id = $1::uuid or series_id = $1`, [id]);
    expect(statuses.map((e) => `${e.series ? 'series' : 'date'} ${e.status}`).sort()).toEqual(['date confirmed', 'series scheduled']);
    const [later] = (await run(ana, 'list_reminder_run', { date: '2027-05-19' })).lines;
    expect(later.state).toBe('already_reminded');
    expect((await run(ana, 'list_reminder_run', { date: '2027-05-26' })).lines[0].state).toBe('ready');
  });

  it('gives the link of that date to a member who agreed in writing to texts', async () => {
    const who = await member('Cypress'); const [m] = await db.query<any>(`select phone from o_member where id = $1`, [who]);
    const { addAgreement } = await import('../../src/modules/messaging/agreements.js');
    await addAgreement(ana.agency.id, { object: 'member', id: who, memberId: who }, { channel: 'sms', address: m.phone, basis: 'written', topics: ['appointments'], how: 'paper', documentId: who, agreedOn: '2027-05-01', by: ana.user.id });
    const id = await visit(13, 15, who, { rrule: 'FREQ=WEEKLY;COUNT=2' });
    expect((await run(ana, 'send_reminder_run', { date: '2027-05-13', instance_ids: [`${id}_20270513T150000`] })).sent).toBe(1);
    const [own] = await db.query<any>(`select confirm_token from o_calendar_event where series_id = $1`, [id]);
    expect((await outbox(who))[0].body).toContain(own.confirm_token);
  });

  it('never offers a link that is not there: the email then tells the day and place without a button', async () => {
    const who = await member('Hazel', { ok_text: false, ok_email: true, email: `zztest-hazel-${Date.now()}@example.test` }); const a = await visit(27, 14, who, { location_type: 'member_home' }); await db.query(`update o_calendar_event set confirm_token = null where id = $1`, [a]);
    const { composeMemberMessage } = await import('../../src/modules/scheduling/notify.js'); const [row] = await db.query<any>(`select * from o_calendar_event where id = $1`, [a]);
    const made: any = await composeMemberMessage(ana.agency, row, who, 'reminder', { channel: 'email' }); expect(made).toMatchObject({ ok: true, channel: 'email' });
    expect(made.body).not.toMatch(/null|undefined|appointment\/|open this link/); expect(made.body).toContain('Where: Your home'); expect(made.mail.blocks.some((b: any) => b.kind === 'button')).toBe(false);
    const whole: any = await composeMemberMessage(ana.agency, { ...row, confirm_token: 'zz-token' }, who, 'reminder', { channel: 'email' }); expect(whole.mail.blocks.find((b: any) => b.kind === 'button').url).toMatch(/\/appointment\/zz-token$/); expect(whole.mail.blocks.find((b: any) => b.kind === 'calendar').file).toContain('zz-token');
  });

  it('puts the link into a video visit in the short text, before the other words', async () => {
    const who = await member('Iris'); const a = await visit(25, 9, who);
    await db.query(`update o_calendar_event set location_type = 'telehealth', telehealth_url = 'https://video.example.test/r/zz' where id = $1`, [a]);
    expect((await run(ana, 'send_reminder_run', { date: '2027-05-25', instance_ids: [a] })).sent).toBe(1);
    const [text] = await outbox(who);
    expect(text.body).toBe('ZZTEST Run Agency: video visit Tue, May 25, 9:00 AM: https://video.example.test/r/zz'); expect(text.body.length).toBeLessThan(160);
  });

  it('adds the way to stop to every text, also one written for nobody on file', async () => {
    const { queueOutbox } = await import('../../src/modules/scheduling/tables.js');
    const put = async (body: string, language?: 'es') => (await db.query<any>(`select body from outbox_message where id = $1`, [await queueOutbox({ agencyId: ana.agency.id, channel: 'sms', to: '8055550111', body, language, kind: 'booking_code', at: clock.now() })]))[0].body;
    expect(await put('ZZTEST: your code is 1.')).toBe('ZZTEST: your code is 1. Reply STOP to opt out.');
    expect(await put('ZZTEST: cambie aquí: https://x.example.test/a', 'es')).toBe('ZZTEST: cambie aquí: https://x.example.test/a\nResponda STOP para no recibir más mensajes.');
    expect(await put('ZZTEST: hi. Reply STOP to opt out.')).toBe('ZZTEST: hi. Reply STOP to opt out.');
  });

  it('tells the most sensitive members only to call, by text to the safe number and by email', async () => {
    const dv = await member('Dogwood', { safety_flags: ['domestic_violence_concern'], safe_phone: '8055550177' }); const minor = await member('Elm', { is_minor_consent: true, ok_text: false, written_language: 'spanish' });
    const a = await visit(13, 9, dv); const b = await visit(13, 10, minor, { start_at: at(13, 14), end_at: at(13, 15) });
    expect((await run(ana, 'send_reminder_run', { date: '2027-05-13', instance_ids: [a, b] })).sent).toBe(2);
    const [told] = await outbox(dv);
    expect(told.body).toBe('ZZTEST Run Agency: Please call us. Reply STOP to opt out.'); expect(told.to_address).toContain('8055550177');
    // With no safe number on record the everyday phone is never texted.
    const other = await member('Juniper', { safety_flags: ['domestic_violence_concern'] });
    const c = await visit(27, 9, other); await run(ana, 'send_reminder_run', { date: '2027-05-27', instance_ids: [c] });
    expect((await outbox(other)).map((o) => [o.channel, o.body])).toEqual([['email', 'Please call ZZTEST Run Agency.']]);
    const [mail] = await outbox(minor);
    for (const words of [mail.subject, mail.body]) { expect(words).not.toMatch(/\d/); expect(words).not.toMatch(/http|cita|appointment/); }
    const { messageMember } = await import('../../src/modules/scheduling/notify.js');
    const [row] = await db.query<any>(`select * from o_calendar_event where id = $1`, [a]);
    expect(await messageMember(ana.agency, row, dv, 'slot_offer', { link: 'https://app.example.test/offer/x' })).toEqual({ queued: false, reason: 'call_only' });
  });

  it('gives staff a task when no allowed contact time is left before a visit (PORT-135)', async () => {
    const early = await member('Hazel'); await visit(18, 8, early, { reminders: [{ minutes: 60, channel: 'sms', audience: 'member' }] });
    const [agency] = await db.query<any>(`select * from agency where id = $1`, [admin.agency.id]); setNow(at(18, 7));
    await (await import('../../src/modules/scheduling/jobs.js')).runRemindersFor(agency, new Date(at(18, 7)));
    expect(await outbox(early)).toHaveLength(0);
    const tasks = await db.query<{ subject: string }>(`select subject from o_task where member_id = $1`, [early]); expect(tasks.map((t) => t.subject)).toEqual([expect.stringMatching(/^Call .+: remind about the appointment on /)]);
  });

  it('uses an approved template and refuses one that is not', async () => {
    const who = await member('Fir'); const a = await visit(14, 9, who);
    const draft = await make('message_template', { name: 'Bring papers', channel: 'any', purpose: 'operational', language: 'english', body: 'Hi {{person.first_name}}, see you {{appointment.date}} at {{appointment.time}}. Bring your papers.' });
    await expect(run(ana, 'list_reminder_run', { date: '2027-05-14', template_id: draft.id })).rejects.toMatchObject({ fields: [{ path: 'template_id' }] });
    await db.query(`update o_message_template set approved = true where id = $1`, [draft.id]);
    const [line] = (await run(ana, 'list_reminder_run', { date: '2027-05-14', template_id: draft.id })).lines;
    expect(line.text).toMatch(/^ZZTEST Run Agency: Hi ZZTEST, see you .*9:00.*Bring your papers\. Reply STOP to opt out\.$/);
    expect(line.instance_id).toBe(a);
  });

  it('orders the field visits, hides a confidential address and says when the drive is too long', async () => {
    const open = await member('Ginkgo', { street: '1 Test Lane', city: 'Santa Maria', state: 'CA', zip: '93454' });
    const hidden = await member('Hazel', { street: '2 Quiet Way', city: 'Santa Maria', state: 'CA', zip: '93454', confidential_address: true, confidential_reason: 'Asked by the member', care_manager_id: ana.user.id });
    await visit(17, 9, open, { location_type: 'member_home' }); await visit(17, 15, open, { location_type: 'phone' }); await visit(17, 13, hidden, { location_type: 'member_home', travel_minutes_before: 45, start_at: at(17, 10, 30), end_at: at(17, 11, 30), staff_id: ana.user.id }, admin);
    // An appointment nobody gave a place is named beside the route; one on the phone is not.
    const nowhere = await visit(17, 16, open); await db.query(`update o_calendar_event set location_type = null where id = $1`, [nowhere]);
    const mine = await route.dayRoute(ana, { date: '2027-05-17' }); expect(mine.unplaced.map((u) => u.instance_id)).toEqual([nowhere]);
    expect(mine.stops.map((s) => s.address)).toEqual(['1 Test Lane, Santa Maria, CA 93454', null]);
    expect(mine.stops[1]).toMatchObject({ gap_minutes: 30, drive_minutes: 45, drive_source: 'entered', short_by: 15 }); expect(mine.map_connected).toBe(false);
    // A front desk person with the calendar but no sensitive access sees the stop, not where it is.
    const desk = { ...admin, can: (p: string) => p !== 'phi.sensitive' && admin.can(p) } as Ctx;
    const seen = await route.dayRoute(desk, { date: '2027-05-17', staff_id: ana.user.id });
    expect(seen.stops.map((s) => [s.address, s.address_note])).toEqual([['1 Test Lane, Santa Maria, CA 93454', null], [null, 'confidential']]);
  });

  it('asks the map service for an address once, and refuses a match on the town alone', async () => {
    vi.stubEnv('GEOCODE_URL', 'https://maps.example.test'); vi.stubEnv('ROUTE_SERVICE_URL', 'https://routes.example.test');
    const asked: string[] = [];
    const fake = (async (input: unknown) => {
      const u = new URL(String(input)); asked.push(u.host);
      if (u.host.startsWith('maps')) { const q = u.searchParams.get('q')!; return new Response(JSON.stringify(q.includes('Nowhere') ? [{ lat: '34.9', lon: '-120.4', place_rank: 16 }] : [{ lat: q.startsWith('1') ? '34.95' : '34.90', lon: '-120.43', place_rank: 30 }])); }
      expect(u.pathname).toBe('/route/v1/driving/-120.43,34.95;-120.43,34.9');
      return new Response(JSON.stringify({ code: 'Ok', routes: [{ duration: 750, distance: 8046.72 }] }));
    }) as typeof fetch;
    try {
      expect(await drive.driveLegs(admin.agency.id, ['1 Test Lane', '2 Quiet Way', 'Nowhere', null], fake)).toEqual([{ minutes: 13, miles: 5 }, null, null]);
      asked.length = 0; await drive.driveLegs(admin.agency.id, ['1 test  lane', '2 Quiet Way'], fake);
      expect(asked).toEqual(['routes.example.test']);
    } finally { vi.unstubAllEnvs(); }
  });

  it('searches by filters without words, and never matches what is only shown as busy', async () => {
    const program = (await make('program', { name: 'ZZTEST Program', type: 'ecm', code: `Z${Date.now() % 100000}` })).id;
    const who = await member('Ivy'); const id = await visit(20, 9, who, { program_id: program }); await visit(21, 9, who);
    expect((await run(ana, 'search_calendar', { program_id: program })).events.map((e: any) => e.id)).toEqual([id]);
    expect((await run(ana, 'search_calendar', { member_id: who, from: '2027-05-21', to: '2027-05-21' })).total).toBe(1);
    expect((await run(ana, 'search_calendar', { member_id: who, statuses: ['completed'] })).total).toBe(0);
    setNow('2027-05-20T20:00:00Z');
    expect((await run(ana, 'search_calendar', { member_id: who, upcoming_only: true })).total).toBe(1);
    await expect(run(ana, 'search_calendar', { from: '2027-05-21', to: '2027-05-20' })).rejects.toMatchObject({ fields: [{ path: 'to' }] });
    await db.query(`update o_calendar_event set visibility = 'private' where id = $1`, [id]);
    expect((await run(ben, 'search_calendar', { program_id: program })).total).toBe(0);
  });

  it('finds open times inside the chosen hours and days', async () => {
    await make('staff_availability', { name: 'Hours', staff_id: ben.user.id, time_zone: LA, hours: { mon: [{ start: '09:00', end: '17:00' }], tue: [{ start: '09:00', end: '17:00' }] } });
    const found = await run(ben, 'find_open_times', { from: '2027-05-24', days: 7, staff_ids: [ben.user.id], appointment_type_id: typeId, weekdays: ['tue'], time_from: '13:00', time_to: '15:00', every: true });
    expect(found.staff[0].slots.map((s: any) => s.start_at)).toEqual([at(25, 13), at(25, 13, 30), at(25, 14)]);
    await expect(run(ben, 'find_open_times', { from: '2027-05-24', time_from: '15:00', time_to: '13:00' })).rejects.toMatchObject({ fields: [{ path: 'time_to' }] });
  });

  it('records which law was relied on, only for a minor, and 6924 only from age 12', async () => {
    const born = (years: number) => `${new Date().getUTCFullYear() - years}-01-02`;
    const add = (years: number, more: Record<string, unknown>) => engine.createRecord(admin, 'member', { first_name: 'ZZTEST', last_name: `Minor ${years}`, date_of_birth: born(years), is_minor_consent: true, ...more });
    await expect(add(15, {})).rejects.toMatchObject({ fields: [{ path: 'minor_consent_law' }] });
    await expect(add(10, { minor_consent_law: 'fc6924' })).rejects.toMatchObject({ fields: [{ path: 'minor_consent_law' }] });
    await expect(add(30, { minor_consent_law: 'fc6925' })).rejects.toMatchObject({ fields: [{ path: 'is_minor_consent' }] });
    expect((await add(15, { minor_consent_law: 'fc6924' })).id).toBeTruthy();
  });
});
