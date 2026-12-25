// Outside calendars, booking one person once, the trash, snooze and the notice warning, against a real database.
// The outside provider is a small in-memory calendar, not Google. Every person is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import { HttpError } from '../../src/lib/errors.js';

const url = process.env.TEST_DATABASE_URL;
const LA = 'America/Los_Angeles';

describe.skipIf(!url)('outside calendars and booking limits', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let clock: typeof import('../../src/lib/clock.js'); let tz: typeof import('../../src/modules/scheduling/tz.js');
  let actions: typeof import('../../src/modules/scheduling/actions.js'); let access: typeof import('../../src/modules/scheduling/access.js'); let booking: typeof import('../../src/modules/scheduling/booking.js');
  let sync: typeof import('../../src/modules/scheduling/sync/engine.js'); let named: typeof import('../../src/platform/actions.js'); let adapterErrors: typeof import('../../src/modules/scheduling/sync/adapter.js');
  let admin: Ctx; let ana: Ctx; let ben: Ctx; let slug: string; let memberId: string; let typeId: string; let connection: any;
  const at = (day: number, h: number, mi = 0) => tz.fromLocal({ y: 2027, m: 3, d: day, h, mi, s: 0 }, LA).toISOString();
  const setNow = (iso: string) => clock.setClockOffset(new Date(iso).getTime() - Date.now());
  const make = (object: string, data: Record<string, unknown>) => engine.createRecord(admin, object, data, { system: true });
  const run = <T = any>(ctx: Ctx, name: string, input: Record<string, unknown> = {}) => named.runAction(ctx, name, input) as Promise<T>;
  const row = async (id: string) => (await db.query<any>(`select * from o_calendar_event where id = $1`, [id]))[0];

  // The outside calendar: what is in it, and what changed since the last look.
  const outside = new Map<string, any>(); let changed: any[] = []; let n = 0; let broken: Error | null = null;
  const fake = {
    provider: 'google' as const, configured: () => true, authUrl: () => 'https://accounts.example.test', exchangeCode: async () => { throw new Error('unused'); }, refresh: async (t: any) => t,
    listCalendars: async () => [{ id: 'main', name: 'Work', primary: true, canEdit: true }, { id: 'family', name: 'Family', primary: false, canEdit: false }],
    listChanges: async (_t: any, cal: string) => { if (broken) throw broken; const events = changed.filter((e) => (e.cal ?? 'main') === cal); changed = changed.filter((e) => (e.cal ?? 'main') !== cal); return { events, cursor: `c${++n}`, fullResync: false }; },
    insert: async (_t: any, cal: string, body: any) => { const e = { ...body, cal, id: `out-${++n}`, etag: `"${n}"` }; outside.set(e.id, e); return e; },
    patch: async (_t: any, cal: string, id: string, body: any) => { const e = { ...outside.get(id), ...body, cal, id, etag: `"${++n}"` }; outside.set(id, e); return e; },
    remove: async (_t: any, _c: string, id: string) => { outside.delete(id); },
    occurrenceId: async (_t: any, _c: string, series: string, original: Date) => `${series}_${original.toISOString()}`,
  };
  const tick = (minutes = 5) => clock.setClockOffset(clock.now().getTime() - Date.now() + minutes * 60_000);
  const load = async () => (await db.query<any>(`select * from calendar_connection where id = $1`, [connection.id]))[0];
  const syncNow = async () => { tick(); const r = await sync.syncConnection(await load(), fake as any); tick(); return r; };
  /** Somebody edits the entry in their own calendar. */
  const editOutside = (id: string, patch: any) => { const e = { ...outside.get(id), ...patch, etag: `"${++n}"` }; outside.set(id, e); changed.push(e); };
  const outsideIdOf = async (eventId: string) => (await db.query<any>(`select external_id from calendar_sync_link where event_id = $1`, [eventId]))[0]?.external_id;
  const visit = (day: number, h: number, extra: Record<string, unknown> = {}) => actions.createEvent(ana, { kind: 'appointment', title: 'Visit', appointment_type_id: typeId, member_id: memberId, start_at: at(day, h), end_at: at(day, h + 1), ...extra }, { override_reason: 'Test' }).then((r) => String(r.event!.id));

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true', PUBLIC_WEB_URL: 'https://app.example.test', CALENDAR_TOKEN_KEY: 'ab'.repeat(32) });
    await import('../../src/objects/index.js');
    db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); clock = await import('../../src/lib/clock.js'); tz = await import('../../src/modules/scheduling/tz.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables(); await (await import('../../src/modules/scheduling/tables.js')).ensureSchedulingTables();
    actions = await import('../../src/modules/scheduling/actions.js'); access = await import('../../src/modules/scheduling/access.js'); booking = await import('../../src/modules/scheduling/booking.js');
    sync = await import('../../src/modules/scheduling/sync/engine.js'); adapterErrors = await import('../../src/modules/scheduling/sync/adapter.js'); named = await import('../../src/platform/actions.js'); await import('../../src/modules/scheduling/named-actions.js');
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js');
    slug = `zztest-out-${Date.now()}`;
    const agency = await createAgency({ name: 'ZZTEST Outside Agency', slug, timezone: LA });
    const [a] = await db.query<Ctx['agency']>(`select * from agency where id = $1`, [agency.id]);
    const person = async (name: string, key: string, recordAccess: 'team' | 'all'): Promise<Ctx> => {
      const email = `${name.split(' ')[0]!.toLowerCase()}@${slug}.test`;
      const id = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles[key]!, name, email, password: 'violet-Harbor-lamp-1!' });
      const [role] = await db.query<{ permissions: string[] }>(`select permissions from role where id = $1`, [agency.roles[key]]); const [m] = await db.query<{ id: string }>(`select id from membership where agency_id = $1 and user_id = $2`, [agency.id, id]);
      const permissions = new Set(role!.permissions);
      return { user: { id, name, email }, agency: a!, membership: { id: m!.id, role_id: agency.roles[key]!, team_id: null, title: null, credentials: null, preferences: {} }, role: { id: agency.roles[key]!, key, name: key, record_access: recordAccess }, permissions, can: (p: string) => permissions.has(p), ip: '', userAgent: 'test' } as Ctx;
    };
    admin = await person('Avery Admin', 'agency_admin', 'all'); ana = await person('Ana Ortiz', 'care_manager', 'team'); ben = await person('Ben Cho', 'care_manager', 'team');
    setNow('2027-02-25T18:00:00Z');
    await access.ensurePersonalCalendar(ana); await access.ensurePersonalCalendar(ben);
    memberId = (await make('member', { first_name: 'Zztest', last_name: 'Rivera', date_of_birth: '1980-01-15', status: 'active', care_manager_id: ana.user.id })).id;
    typeId = (await make('appointment_type', { online_bookable: true, name: 'Care visit', default_duration: 60, min_notice_minutes: 1440 })).id;
    const every = [{ start: '08:00', end: '18:00' }];
    for (const p of [ana, ben]) await make('staff_availability', { name: 'Hours', staff_id: p.user.id, time_zone: LA, hours: { mon: every, tue: every, wed: every, thu: every, fri: every }, ...(p === ben ? { max_per_day: 2 } : {}) });
    const { encryptSecret } = await import('../../src/modules/scheduling/crypto.js');
    [connection] = await db.query<any>(`insert into calendar_connection (agency_id, user_id, provider, account_email, tokens_enc, calendar_id, external_calendar_id, external_name) values ($1,$2,'google','ana@example.test',$3,$4,'main','Work') returning *`,
      [ana.agency.id, ana.user.id, encryptSecret(ana.agency.id, JSON.stringify({ access_token: 'zztest', refresh_token: 'zztest', expires_at: Date.now() + 9e11 })), (await access.ensurePersonalCalendar(ana)).id]);
    sync.adapters.google = fake as any;
  }, 180_000);
  afterAll(async () => { clock?.setClockOffset(0); await db?.pool.end(); });

  it('asks before an appointment moves because someone moved it outside, and moves it when accepted', async () => {
    const id = await visit(3, 9); await syncNow();
    const out = await outsideIdOf(id);
    editOutside(out, { start: { dateTime: at(3, 14), timeZone: LA }, end: { dateTime: at(3, 15), timeZone: LA } });
    await syncNow();
    expect((await row(id)).start_at.toISOString()).toBe(at(3, 9));
    const { changes } = await run(ana, 'list_outside_calendar_changes');
    expect(changes).toMatchObject([{ kind: 'moved', provider: 'Google Calendar', event: { id } }]);
    expect(new Date(changes[0].start_at).toISOString()).toBe(at(3, 14));
    // Meanwhile nothing is written over what the person did.
    await syncNow(); expect(outside.get(out).start.dateTime).toBe(at(3, 14));
    await run(ana, 'answer_outside_calendar_change', { id: changes[0].id, accept: true });
    expect((await row(id)).start_at.toISOString()).toBe(at(3, 14));
    expect((await run(ana, 'list_outside_calendar_changes')).changes).toEqual([]);
    const told = await db.query<any>(`select title, link from notification where user_id = $1 and title like 'An appointment was moved%'`, [ana.user.id]);
    expect(told).toHaveLength(1); expect(told[0].title).not.toContain('Rivera');
  });

  it('shows a meeting the person was invited to here once, though the invitation also sits in their outside calendar', async () => {
    const meeting = String((await actions.createEvent(ben, { kind: 'event', title: 'ZZTEST planning', start_at: at(12, 15), end_at: at(12, 16), attendees: [{ type: 'staff', user_id: ana.user.id }] as never }, { override_reason: 'Test' })).event!.id);
    const before = Number((await db.query<{ n: string }>(`select count(*) as n from o_calendar_event where agency_id = $1`, [ana.agency.id]))[0]!.n);
    changed.push({ id: 'invited-1', etag: '"1"', uid: `${meeting}@supportsync`, title: 'ZZTEST planning', status: 'confirmed', start: { dateTime: at(12, 15), timeZone: LA }, end: { dateTime: at(12, 16), timeZone: LA } });
    await syncNow();
    expect(Number((await db.query<{ n: string }>(`select count(*) as n from o_calendar_event where agency_id = $1`, [ana.agency.id]))[0]!.n)).toBe(before);
  });

  it('puts the outside entry back when the change is declined, whether it was moved or deleted', async () => {
    const id = await visit(4, 9); await syncNow(); const out = await outsideIdOf(id);
    editOutside(out, { start: { dateTime: at(4, 14), timeZone: LA }, end: { dateTime: at(4, 15), timeZone: LA } }); await syncNow();
    await run(ana, 'answer_outside_calendar_change', { id: (await run(ana, 'list_outside_calendar_changes')).changes[0].id, accept: false });
    await syncNow(); expect(outside.get(out).start.dateTime).toBe(at(4, 9));
    outside.delete(out); changed.push({ id: out, status: 'cancelled' }); await syncNow();
    const [gone] = (await run(ana, 'list_outside_calendar_changes')).changes;
    expect(gone.kind).toBe('deleted');
    await expect(run(ana, 'answer_outside_calendar_change', { id: gone.id, accept: true })).rejects.toThrow('Reason is required.');
    await run(ana, 'answer_outside_calendar_change', { id: gone.id, accept: false });
    await syncNow(); expect(outside.get(await outsideIdOf(id)).start.dateTime).toBe(at(4, 9));
    expect((await row(id)).status).toBe('scheduled');
  });

  it('asks about one visit of a weekly series, and leaves the rest of the series alone', async () => {
    const id = await visit(5, 9, { rrule: 'FREQ=WEEKLY;COUNT=4' }); await syncNow(); const out = await outsideIdOf(id);
    const second = `${out}_${at(12, 9)}`;
    changed.push({ id: second, etag: '"x"', status: 'confirmed', title: 'Appointment', recurringEventId: out, originalStart: { dateTime: at(12, 9), timeZone: LA }, start: { dateTime: at(12, 11), timeZone: LA }, end: { dateTime: at(12, 12), timeZone: LA } });
    changed.push({ id: `${out}_${at(19, 9)}`, status: 'cancelled', recurringEventId: out, originalStart: { dateTime: at(19, 9), timeZone: LA } });
    await syncNow();
    const { changes } = await run(ana, 'list_outside_calendar_changes');
    expect(changes.map((c: any) => [c.kind, c.whole_series, new Date(c.event.start_at).toISOString()])).toEqual([['moved', false, at(12, 9)], ['deleted', false, at(19, 9)]]);
    await run(ana, 'answer_outside_calendar_change', { id: changes[0].id, accept: true });
    await run(ana, 'answer_outside_calendar_change', { id: changes[1].id, accept: false });
    await syncNow();
    expect(outside.get(second).start.dateTime).toBe(at(12, 11));
    expect(outside.get(`${out}_${at(19, 9)}`).start.dateTime).toBe(at(19, 9));
    expect(outside.get(out).start.dateTime).toBe(at(5, 9));
    // One visit cancelled here leaves the outside series, once.
    await actions.cancelEvent(ana, id, { reason: 'member_request', cancelled_by: 'member', occurrence: '20270326T090000', scope: 'this' });
    outside.set(`${out}_${at(26, 9)}`, { id: 'marker' });
    expect(await syncNow()).toMatchObject({ removed: 1 }); expect(outside.has(`${out}_${at(26, 9)}`)).toBe(false);
    expect(await syncNow()).toMatchObject({ removed: 0 });
  });

  it('reads more calendars as private busy time, and takes it away when the calendar is unticked', async () => {
    const saved = await run(ana, 'change_outside_calendar', { connection_id: connection.id, read_calendar_ids: ['family'] });
    expect(saved.connection.read_calendars).toEqual([{ id: 'family', name: 'Family' }]);
    changed.push({ id: 'fam-1', cal: 'family', etag: '"1"', status: 'confirmed', title: 'School play', start: { dateTime: at(8, 15), timeZone: LA }, end: { dateTime: at(8, 16), timeZone: LA } });
    await syncNow();
    const busy = () => db.query<any>(`select visibility, title from o_calendar_event where agency_id = $1 and external_id = 'fam-1' and deleted_at is null`, [ana.agency.id]);
    expect(await busy()).toEqual([{ visibility: 'private', title: 'School play' }]);
    await run(ana, 'change_outside_calendar', { connection_id: connection.id, read_calendar_ids: [] });
    expect(await busy()).toEqual([]);
    await expect(run(ana, 'change_outside_calendar', { connection_id: connection.id, external_calendar_id: 'family' })).rejects.toThrow(/read-only/);
    await expect(run(ben, 'change_outside_calendar', { connection_id: connection.id, paused: true })).rejects.toThrow();
  });

  it('waits longer after each failure, and asks for a new sign-in once', async () => {
    broken = new adapterErrors.ProviderError(503, 'down');
    await sync.syncAll({ google: fake } as any); let c = await load();
    expect([c.failures, c.needs_sign_in, Math.round((c.retry_at.getTime() - clock.now().getTime()) / 60000)]).toEqual([1, false, 2]);
    expect(await sync.syncAll({ google: fake } as any)).toBe(0); expect((await load()).failures).toBe(1);
    tick(3); broken = new adapterErrors.ProviderError(401, 'expired'); await sync.syncAll({ google: fake } as any);
    c = await load(); expect(c.needs_sign_in).toBe(true); expect(c.last_error).toBe('Google Calendar refused the sign-in. Sign in again.');
    tick(60); await sync.syncAll({ google: fake } as any);
    expect(await db.query(`select 1 from notification where user_id = $1 and title = 'Sign in to Google Calendar again'`, [ana.user.id])).toHaveLength(1);
    broken = null; await syncNow(); expect(await load()).toMatchObject({ failures: 0, needs_sign_in: false, last_error: null });
  });

  it('lets an administrator stop a provider or limit it to roles, and see who is connected', async () => {
    await expect(run(ana, 'set_outside_calendar_rule', { provider: 'google', on: false })).rejects.toBeInstanceOf(HttpError);
    await run(admin, 'set_outside_calendar_rule', { provider: 'google', on: true, roles: ['supervisor'] });
    const fresh = async (ctx: Ctx) => ({ ...ctx, agency: (await db.query<Ctx['agency']>(`select * from agency where id = $1`, [ctx.agency.id]))[0]! });
    expect((await run(await fresh(ana), 'list_outside_calendars')).providers.find((p: any) => p.provider === 'google').allowed).toBe(false);
    expect(await sync.syncAll({ google: fake } as any)).toBe(0);
    await expect(run(await fresh(ana), 'sync_outside_calendar', { connection_id: connection.id })).rejects.toThrow('Your agency does not allow connecting Google Calendar.');
    const seen = await run(await fresh(admin), 'list_agency_outside_calendars');
    expect(seen.connections).toMatchObject([{ person: 'Ana Ortiz', provider_name: 'Google Calendar', state: 'connected' }]); expect(JSON.stringify(seen)).not.toMatch(/token/);
    await run(admin, 'set_outside_calendar_rule', { provider: 'google', on: true });
    const log = await db.query<any>(`select action from audit_log where agency_id = $1 and action like 'calendar.%'`, [ana.agency.id]);
    expect(new Set(log.map((l) => l.action))).toEqual(new Set(['calendar.outside_accepted', 'calendar.outside_declined', 'calendar.connection_changed', 'calendar.outside_rule']));
  });

  it('takes its entries out of the outside calendar and forgets the access when disconnected', async () => {
    expect(outside.size).toBeGreaterThan(0);
    expect(await run(ana, 'disconnect_outside_calendar', { connection_id: connection.id })).toEqual({ left_outside: 0 });
    expect([...outside.values()].filter((e) => !String(e.id).includes('_'))).toEqual([]);
    expect(await db.query(`select 1 from calendar_connection where id = $1`, [connection.id])).toEqual([]);
    expect(await db.query(`select 1 from o_calendar_event where agency_id = $1 and kind = 'appointment' and deleted_at is null and status = 'scheduled'`, [ana.agency.id])).not.toEqual([]);
  });

  it('never books one person twice from two booking pages at the same moment, and keeps their daily limit', async () => {
    const open = (await make('appointment_type', { online_bookable: true, name: 'Intro', default_duration: 60 })).id;
    for (const s of ['one', 'two']) await make('booking_page', { active: true, name: `Page ${s}`, slug: `page-${s}`, staff_ids: [ben.user.id], appointment_type_ids: [open], mode: 'instant', assignment: 'one', min_notice_minutes: 0, window_days: 60 });
    await db.query(`update o_booking_page set verify_contact = false where agency_id = $1`, [ben.agency.id]);
    const input = (h: number) => ({ appointment_type_id: open, start: at(9, h), first_name: 'Zztest', last_name: 'Visitor', email: 'zztest@example.test' }) as any;
    const both = await Promise.allSettled(['one', 'two'].map((s) => booking.publicBook(slug, `page-${s}`, input(9), '203.0.113.9')));
    expect(both.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    await booking.publicBook(slug, 'page-two', input(11), '203.0.113.9');
    // Ben sees two people a day at most, counted across every page.
    expect((await booking.publicSlots(slug, 'page-one', { from: '2027-03-09', to: '2027-03-09' })).slots.filter((s) => s.start < at(10, 0))).toEqual([]);
    expect((await booking.publicSlots(slug, 'page-one', { from: '2027-03-10', to: '2027-03-10' })).slots.length).toBeGreaterThan(0);
  });

  it('offers an in-person time only when a room for it is free, and books the room', async () => {
    const room = (await make('schedule_resource', { name: 'Interview room', type: 'room', capacity: 2 })).id;
    const type = (await make('appointment_type', { online_bookable: true, name: 'Interview', default_duration: 60, default_location_type: 'site', allowed_rooms: [room] })).id;
    await make('booking_page', { active: true, name: 'Interviews', slug: 'interviews', staff_ids: [ben.user.id], appointment_type_ids: [type], mode: 'instant', assignment: 'one', min_notice_minutes: 0, window_days: 60 });
    await db.query(`update o_booking_page set verify_contact = false where agency_id = $1`, [ben.agency.id]);
    await actions.createEvent(ana, { kind: 'event', title: 'Team meeting', room_id: room, start_at: at(11, 9), end_at: at(11, 10) });
    const { slots } = await booking.publicSlots(slug, 'interviews', { from: '2027-03-11', to: '2027-03-11' });
    expect(slots.some((s) => s.start === at(11, 9))).toBe(false); expect(slots.some((s) => s.start === at(11, 10))).toBe(true);
    await booking.publicBook(slug, 'interviews', { appointment_type_id: type, start: at(11, 10), first_name: 'Zztest', last_name: 'Guest', email: 'zztest2@example.test' } as any, '203.0.113.9');
    expect((await db.query<any>(`select room_id from o_calendar_event where agency_id = $1 and start_at = $2 and staff_id = $3`, [ana.agency.id, at(11, 10), ben.user.id]))[0].room_id).toBe(room);
  });

  it('warns when a visit is booked with less notice than its type needs', async () => {
    const soon = new Date(clock.now().getTime() + 3 * 3_600_000);
    const attempt = actions.createEvent(ana, { kind: 'appointment', title: 'Visit', appointment_type_id: typeId, member_id: memberId, start_at: soon.toISOString(), end_at: new Date(soon.getTime() + 3_600_000).toISOString() });
    const error = await attempt.then(() => null, (e) => e as InstanceType<typeof actions.ScheduleConflict>);
    expect(error?.warnings.map((w) => w.message)).toContain('“Care visit” needs 1 day’s notice.');
  });

  it('warns when a visit is booked further ahead than its type allows', async () => {
    const type = (await make('appointment_type', { name: 'Short notice only', default_duration: 60, max_advance_days: 14 })).id;
    const later = new Date(clock.now().getTime() + 40 * 86_400_000);
    const error = await actions.createEvent(ana, { kind: 'appointment', title: 'Visit', appointment_type_id: type, member_id: memberId, start_at: later.toISOString(), end_at: new Date(later.getTime() + 3_600_000).toISOString() }).then(() => null, (e) => e as InstanceType<typeof actions.ScheduleConflict>);
    expect(error?.warnings.map((w) => w.message)).toContain('“Short notice only” is booked no more than 14 days ahead.');
  });

  it('never erases an appointment from the trash, erases other entries, and empties old ones', async () => {
    const trash = await import('../../src/modules/scheduling/trash.js');
    const appointment = await visit(16, 9); const meeting = String((await actions.createEvent(ana, { kind: 'event', title: 'Old meeting', start_at: at(16, 13), end_at: at(16, 14) })).event!.id); const second = String((await actions.createEvent(ana, { kind: 'event', title: 'Other meeting', start_at: at(16, 15), end_at: at(16, 16) })).event!.id);
    for (const id of [appointment, meeting, second]) await engine.deleteRecord(ana, 'calendar_event', id, { system: true });
    const eraser = { ...ana, can: () => true } as Ctx;
    await expect(run(eraser, 'delete_calendar_entry_forever', { id: appointment })).rejects.toThrow(/part of a member’s record/);
    await run(eraser, 'delete_calendar_entry_forever', { id: meeting }); expect(await row(meeting)).toBeUndefined();
    await trash.emptyOldTrash(new Date(clock.now().getTime() + 31 * 86_400_000));
    expect(await row(second)).toBeUndefined(); expect(await row(appointment)).toBeTruthy();
  });

  it('reminds again after a snooze, for the person who snoozed only', async () => {
    const { notifyUsers } = await import('../../src/modules/scheduling/notify.js'); const { runSnoozed } = await import('../../src/modules/scheduling/snooze.js');
    await notifyUsers(ana.agency.id, [ana.user.id], { kind: 'reminder', title: 'Zztest reminder', link: '/calendar' });
    const list = () => db.query<any>(`select id, read_at from notification where user_id = $1 and title = 'Zztest reminder' order by created_at`, [ana.user.id]);
    const [first] = await list();
    await expect(run(ben, 'snooze_calendar_reminder', { notification_id: first.id, minutes: 10 })).rejects.toThrow();
    await run(ana, 'snooze_calendar_reminder', { notification_id: first.id, minutes: 10 });
    expect(await runSnoozed(new Date(clock.now().getTime() + 5 * 60_000))).toBe(0);
    expect(await runSnoozed(new Date(clock.now().getTime() + 11 * 60_000))).toBe(1);
    const after = await list(); expect(after).toHaveLength(2); expect(after[0].read_at).toBeTruthy(); expect(after[1].read_at).toBeNull();
  });

  it('keeps prints in the audit log, and refuses one of an appointment the person cannot open', async () => {
    const id = await visit(18, 15);
    await run(ana, 'record_calendar_print', { what: 'appointment', event_id: id }); await run(ana, 'record_calendar_print', { what: 'day_sheet', date: '2027-03-18' });
    const rows = await db.query<any>(`select summary, record_id from audit_log where agency_id = $1 and action = 'print' order by at, summary`, [ana.agency.id]);
    expect(rows).toEqual([{ summary: 'Printed an appointment', record_id: id }, { summary: 'Printed the day sheet for Mar 18, 2027', record_id: null }]);
    await expect(run(ana, 'record_calendar_print', { what: 'appointment', event_id: '00000000-0000-4000-8000-000000000000' })).rejects.toThrow();
  });
});
