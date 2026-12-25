// End-to-end checks of scheduling against a real database: repeating entries and the three edit
// scopes, conflicts and overrides, who sees what, undo, reminders and the outbox, public booking,
// notes, waitlist, calendar files. Runs only when TEST_DATABASE_URL points at a throwaway database:
//   createdb supportsync_test_cal && TEST_DATABASE_URL=postgres://localhost:5432/supportsync_test_cal npm test
// Every person here is fictional. Dates are in March 2027 around the US daylight saving change.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';

const url = process.env.TEST_DATABASE_URL;
const LA = 'America/Los_Angeles';

describe.skipIf(!url)('scheduling with a database', () => {
  let db: typeof import('../../src/db/client.js');
  let engine: typeof import('../../src/platform/engine.js');
  let actions: typeof import('../../src/modules/scheduling/actions.js');
  let queries: typeof import('../../src/modules/scheduling/queries.js');
  let access: typeof import('../../src/modules/scheduling/access.js');
  let booking: typeof import('../../src/modules/scheduling/booking.js');
  let jobs: typeof import('../../src/modules/scheduling/jobs.js');
  let interop: typeof import('../../src/modules/scheduling/interop.js');
  let notify: typeof import('../../src/modules/scheduling/notify.js');
  let clock: typeof import('../../src/lib/clock.js');
  let tz: typeof import('../../src/modules/scheduling/tz.js');
  let admin: Ctx; let ana: Ctx; let ben: Ctx; let cara: Ctx;
  let agencySlug: string;
  let anaCalendar: string;
  let memberId: string; let typeId: string; let roomId: string;

  const at = (day: number, h: number, mi = 0, month = 3) => tz.fromLocal({ y: 2027, m: month, d: day, h, mi, s: 0 }, LA).toISOString();
  const local = (iso: unknown) => new Intl.DateTimeFormat('en-US', { timeZone: LA, month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit', hour12: false }).format(new Date(String(iso)));
  const make = (object: string, data: Record<string, unknown>) => engine.createRecord(admin, object, data, { system: true });
  /** Sets "now" for the code under test. */
  const setNow = (iso: string) => clock.setClockOffset(new Date(iso).getTime() - Date.now());
  const range = (ctx: Ctx, from: string, to: string, extra: Record<string, unknown> = {}) => queries.listEvents(ctx, { from: new Date(from), to: new Date(to), ...extra }) as Promise<{ events: Array<Record<string, any>>; holidays?: Array<Record<string, any>>; tasks?: Array<Record<string, any>> }>;

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true', PUBLIC_WEB_URL: 'https://app.example.test', CALENDAR_TOKEN_KEY: 'zztest-only-calendar-token-key-0123456789' });
    await import('../../src/objects/index.js');
    await import('../../src/objects/scheduling.js');
    // Notes use dropdown lists that the clinical record types define; load them if the main list of record types has not yet.
    await import('../../src/objects/clinical.js').catch(() => undefined);
    db = await import('../../src/db/client.js');
    engine = await import('../../src/platform/engine.js');
    clock = await import('../../src/lib/clock.js');
    tz = await import('../../src/modules/scheduling/tz.js');
    const { runMigrations } = await import('../../src/db/migrate.js');
    const { syncObjectTables } = await import('../../src/platform/ddl.js');
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js');
    const { ensureSchedulingTables } = await import('../../src/modules/scheduling/tables.js');
    await runMigrations();
    await syncObjectTables();
    await ensureSchedulingTables();
    actions = await import('../../src/modules/scheduling/actions.js');
    queries = await import('../../src/modules/scheduling/queries.js');
    access = await import('../../src/modules/scheduling/access.js');
    booking = await import('../../src/modules/scheduling/booking.js');
    jobs = await import('../../src/modules/scheduling/jobs.js');
    interop = await import('../../src/modules/scheduling/interop.js');
    notify = await import('../../src/modules/scheduling/notify.js');

    agencySlug = `zztest-cal-${Date.now()}`;
    const agency = await createAgency({ name: 'ZZTEST Calendar Agency', slug: agencySlug, timezone: LA });
    // The number a text has to name: without one the sending rules stop every text, as they do for a real agency.
    await db.query(`update agency set phone = '+18055550100' where id = $1`, [agency.id]);
    const [row] = await db.query<Ctx['agency']>(`select * from agency where id = $1`, [agency.id]);
    const person = async (name: string, roleKey: string, recordAccess: 'own' | 'team' | 'all') => {
      const email = `${name.split(' ')[0]!.toLowerCase()}@${agencySlug}.test`;
      const id = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles[roleKey]!, name, email, password: 'violet-Harbor-lamp-1!' });
      const [role] = await db.query<{ permissions: string[] }>(`select permissions from role where id = $1`, [agency.roles[roleKey]]);
      const [membership] = await db.query<{ id: string }>(`select id from membership where agency_id = $1 and user_id = $2`, [agency.id, id]);
      const permissions = new Set(role!.permissions);
      return { user: { id, name, email }, agency: row!, membership: { id: membership!.id, role_id: agency.roles[roleKey]!, team_id: null, title: null, credentials: null, preferences: {} }, role: { id: agency.roles[roleKey]!, key: roleKey, name: roleKey, record_access: recordAccess }, permissions, can: (p: string) => permissions.has(p), ip: 'test', userAgent: 'test' } satisfies Ctx;
    };
    admin = await person('Avery Admin', 'agency_admin', 'all');
    ana = await person('Ana Ortiz', 'care_manager', 'team');
    ben = await person('Ben Cho', 'care_manager', 'team');
    cara = await person('Cara Diaz', 'care_manager', 'own');
    setNow('2027-02-25T18:00:00Z');
    anaCalendar = (await access.ensurePersonalCalendar(ana)).id;
    await access.ensurePersonalCalendar(ben);
    const member = await make('member', { first_name: 'Zztest', last_name: 'Rivera', date_of_birth: '1980-01-15', status: 'active', phone: '805-555-0142', email: 'zztest.rivera@example.test', ok_text: true, ok_email: false, quiet_start: '21:00', quiet_end: '08:00', care_manager_id: ana.user.id, backup_care_manager_id: ben.user.id });
    memberId = member.id;
    typeId = (await make('appointment_type', { name: 'Care plan visit', default_duration: 60, service_code: 'G9008', buffer_before: 0, buffer_after: 0, default_reminders: [{ minutes: 1440, channel: 'sms' }], online_bookable: true })).id;
    roomId = (await make('schedule_resource', { name: 'Room A', type: 'room', capacity: 6 })).id;
    await make('staff_availability', { name: 'Clinic hours', staff_id: ana.user.id, time_zone: LA, hours: { mon: [{ start: '09:00', end: '12:00' }, { start: '13:00', end: '17:00' }], tue: [{ start: '09:00', end: '17:00' }], wed: [{ start: '09:00', end: '17:00' }], thu: [{ start: '09:00', end: '17:00' }], fri: [{ start: '09:00', end: '15:00' }] } });
    await make('agency_holiday', { name: 'ZZTEST Founders Day', date: '2027-03-19', closed: true });
  }, 180_000);

  afterAll(async () => { clock?.setClockOffset(0); await db?.pool.end(); });

  let seriesId: string;

  it('gives each person a personal calendar that they manage and colleagues can only look at', async () => {
    const mine = (await access.calendarsWithLevels(ana)).find((c) => c.id === anaCalendar)!;
    expect(mine.level).toBe('manage');
    expect((await access.calendarsWithLevels(ben)).find((c) => c.id === anaCalendar)!.level).toBe('details');
    expect((await access.calendarsWithLevels(admin)).find((c) => c.id === anaCalendar)!.level).toBe('details');
  });

  it('stores a repeating appointment once and expands it at 9:00 local on both sides of the clock change', async () => {
    const created = await actions.createEvent(ana, { title: 'Weekly check-in', kind: 'appointment', appointment_type_id: typeId, member_id: memberId, start_at: at(1, 9), end_at: at(1, 10), rrule: 'FREQ=WEEKLY;BYDAY=MO,WE;COUNT=10', room_id: roomId });
    seriesId = String(created.event!.id);
    expect(created.undo_id).toBeTruthy();
    const { events } = await range(ana, at(1, 0), at(31, 23), { calendarIds: [anaCalendar] });
    expect(events.map((e) => local(e.start_at))).toEqual(['3/1, 09:00', '3/3, 09:00', '3/8, 09:00', '3/10, 09:00', '3/15, 09:00', '3/17, 09:00', '3/22, 09:00', '3/24, 09:00', '3/29, 09:00', '3/31, 09:00']);
    expect(events[3]!.start_at).toBe('2027-03-10T17:00:00.000Z');
    expect(events[4]!.start_at).toBe('2027-03-15T16:00:00.000Z');
    expect(events[4]).toMatchObject({ id: seriesId, instance_id: `${seriesId}_20270315T090000`, occurrence: '20270315T090000', is_recurring: true, is_exception: false, service_code: 'G9008' });
    expect(events[0]!._labels).toMatchObject({ member_id: 'Zztest Rivera', staff_id: 'Ana Ortiz', appointment_type_id: 'Care plan visit', room_id: 'Room A' });
    const [stored] = await db.query<{ count: number }>(`select count(*)::int as count from o_calendar_event where agency_id = $1`, [ana.agency.id]);
    expect(stored!.count).toBe(1);
  });

  it('stops a double booking with warnings, and lets it through with a reason that is recorded', async () => {
    const clash = { title: 'Intake', kind: 'appointment', start_at: at(3, 9, 30), end_at: at(3, 10, 30), member_id: memberId, room_id: roomId };
    const error = await actions.createEvent(ana, clash).catch((e) => e);
    expect(error).toBeInstanceOf(actions.ScheduleConflict);
    expect(error.warnings.map((w: { code: string }) => w.code).sort()).toEqual(['member_double_booked', 'room_double_booked', 'staff_double_booked']);
    // A room booked twice is refused outright unless the agency chose to allow it with a reason (SCHD-163).
    expect(error.warnings.find((w: { code: string; blocking?: boolean }) => w.code === 'room_double_booked').blocking).toBe(true);
    const granted = new Set([...ana.permissions, 'scheduling.override_conflicts']);
    const blocked = await actions.createEvent({ ...ana, permissions: granted, can: (p: string) => granted.has(p) }, clash, { override_reason: 'Member asked for this time' }).catch((e) => e);
    expect(blocked).toBeInstanceOf(actions.ScheduleConflict);
    await db.query(`update agency set settings = jsonb_set(settings, '{scheduling}', coalesce(settings->'scheduling', '{}'::jsonb) || '{"room_double_booking":"warn"}'::jsonb) where id = $1`, [ana.agency.id]);
    ana = { ...ana, agency: (await db.query<typeof ana.agency>(`select * from agency where id = $1`, [ana.agency.id]))[0]! };
    // SCHD-057: a reason alone is not enough; the role must hold "scheduling.override_conflicts".
    const refused = await actions.createEvent(ana, clash, { override_reason: 'Member asked for this time' }).catch((e) => e);
    expect(refused).toMatchObject({ statusCode: 403 });
    const anaMayOverride = { ...ana, permissions: granted, can: (p: string) => granted.has(p) };
    const saved = await actions.createEvent(anaMayOverride, clash, { override_reason: 'Member asked for this time' });
    expect(saved.warnings).toHaveLength(3);
    expect(saved.event).toMatchObject({ conflict_override_reason: 'Member asked for this time', conflict_override_by: ana.user.id });
    const history = await db.query<{ reason: string }>(`select reason from audit_log where agency_id = $1 and record_id = $2 and action = 'create'`, [ana.agency.id, saved.event!.id]);
    expect(history[0]!.reason).toContain('Member asked for this time');
    await actions.deleteEvent(ana, String(saved.event!.id));
  });

  it('warns outside working hours, on a holiday and during approved time off', async () => {
    const codes = async (event: Record<string, unknown>) => (await actions.createEvent(ana, { kind: 'appointment', title: 'Visit', member_id: memberId, ...event }).catch((e) => e)).warnings?.map((w: { code: string }) => w.code);
    expect(await codes({ start_at: at(2, 18), end_at: at(2, 19) })).toEqual(['outside_working_hours']);
    expect(await codes({ start_at: at(19, 10), end_at: at(19, 11) })).toEqual(['holiday']);
    const free = { ...ana, agency: { ...ana.agency, settings: { ...ana.agency.settings, workforce: { timeOffNeedsApproval: false } } } };
    const off = await actions.createEvent(free, { kind: 'out_of_office', all_day: true, start_date: '2027-03-25', end_date: '2027-03-26', time_off_type: 'vacation' });
    expect(off.event).toMatchObject({ all_day: true, start_date: '2027-03-25', end_date: '2027-03-26', approval_status: 'not_needed', title: 'Out of office' });
    expect(await codes({ start_at: at(25, 10), end_at: at(25, 11) })).toEqual(['time_off']);
    await actions.deleteEvent(ana, String(off.event!.id));
  });

  it('"this event": moving one occurrence leaves the rest of the series alone', async () => {
    const moved = await actions.updateEvent(ana, seriesId, { start_at: at(9, 14), end_at: at(9, 15) }, { scope: 'this', occurrence: '20270308T090000' });
    expect(moved.event).toMatchObject({ is_exception: true, series_id: seriesId });
    const { events } = await range(ana, at(1, 0), at(12, 0), { calendarIds: [anaCalendar] });
    expect(events.map((e) => local(e.start_at))).toEqual(['3/1, 09:00', '3/3, 09:00', '3/9, 14:00', '3/10, 09:00']);
    // Undo puts the occurrence back where it was.
    await actions.undoAction(ana, moved.undo_id!);
    expect((await range(ana, at(8, 0), at(10, 0), { calendarIds: [anaCalendar] })).events.map((e) => local(e.start_at))).toEqual(['3/8, 09:00']);
    await expect(actions.undoAction(ana, moved.undo_id!)).rejects.toThrow(/already undone/);
    await expect(actions.undoAction(ben, moved.undo_id!)).rejects.toThrow(/not found/);
  });

  it('"this and following": splits the series and changes only the later part', async () => {
    const changed = await actions.updateEvent(ana, seriesId, { start_at: at(15, 11), end_at: at(15, 12) }, { scope: 'following', occurrence: '20270315T090000' });
    const tailId = String(changed.event!.id);
    expect(tailId).not.toBe(seriesId);
    const { events } = await range(ana, at(1, 0), at(31, 23), { calendarIds: [anaCalendar] });
    expect(events.map((e) => local(e.start_at))).toEqual(['3/1, 09:00', '3/3, 09:00', '3/8, 09:00', '3/10, 09:00', '3/15, 11:00', '3/17, 11:00', '3/22, 11:00', '3/24, 11:00', '3/29, 11:00', '3/31, 11:00']);
    expect(events.filter((e) => e.series_id === seriesId)).toHaveLength(4);
    expect(events.filter((e) => e.series_id === tailId)).toHaveLength(6);
    const [head] = await db.query<{ rrule: string }>(`select rrule from o_calendar_event where id = $1`, [seriesId]);
    expect(head!.rrule).toBe('FREQ=WEEKLY;BYDAY=MO,WE;UNTIL=20270315T155959Z');
    // One undo restores the whole series.
    await actions.undoAction(ana, changed.undo_id!);
    const back = await range(ana, at(1, 0), at(31, 23), { calendarIds: [anaCalendar] });
    expect(back.events).toHaveLength(10);
    expect(new Set(back.events.map((e) => e.series_id))).toEqual(new Set([seriesId]));
    expect(back.events.every((e) => local(e.start_at).endsWith('09:00'))).toBe(true);
  });

  it('"all events": moving one occurrence moves every one by the same amount, and removed dates follow', async () => {
    await actions.deleteEvent(ana, seriesId, { scope: 'this', occurrence: '20270310T090000' });
    const all = await actions.updateEvent(ana, seriesId, { start_at: at(3, 10), end_at: at(3, 11) }, { scope: 'all', occurrence: '20270303T090000' });
    const { events } = await range(ana, at(1, 0), at(16, 0), { calendarIds: [anaCalendar] });
    expect(events.map((e) => local(e.start_at))).toEqual(['3/1, 10:00', '3/3, 10:00', '3/8, 10:00', '3/15, 10:00']);
    await actions.undoAction(ana, all.undo_id!);
    await db.query(`update o_calendar_event set exdates = '[]' where id = $1`, [seriesId]);
  });

  it('rejects a save made from a stale copy', async () => {
    const { event } = await queries.getEvent(ana, seriesId);
    await actions.updateEvent(ana, seriesId, { title: 'Weekly check-in (care plan)' }, { scope: 'all', version: String(event.version) });
    await expect(actions.updateEvent(ana, seriesId, { title: 'Stale' }, { scope: 'all', version: String(event.version) })).rejects.toThrow(/Someone else changed/);
  });

  it('shows a private event only as "Busy" to colleagues, and still counts it as busy time', async () => {
    const meeting = await actions.createEvent(ana, { kind: 'event', title: 'ZZTEST performance review', start_at: at(4, 13), end_at: at(4, 14), visibility: 'private' });
    const benSees = (await range(ben, at(4, 0), at(5, 0), { calendarIds: [anaCalendar] })).events;
    expect(benSees).toHaveLength(1);
    expect(benSees[0]).toMatchObject({ title: 'Busy', access: 'busy', can_edit: false });
    expect(JSON.stringify(benSees[0])).not.toContain('performance');
    // The admin schedules for everyone, but a private meeting stays private.
    expect((await range(admin, at(4, 0), at(5, 0), { calendarIds: [anaCalendar] })).events[0]).toMatchObject({ title: 'Busy' });
    expect((await queries.searchEvents(ben, { q: 'performance' })).events).toHaveLength(0);
    await expect(actions.updateEvent(ben, String(meeting.event!.id), { title: 'x' })).rejects.toThrow(/not found/);
    const busy = await queries.freeBusy(ben, { from: new Date(at(4, 0)), to: new Date(at(5, 0)), staffIds: [ana.user.id], resourceIds: [] });
    expect(busy.staff[ana.user.id]!.busy).toEqual([{ start: at(4, 13), end: at(4, 14) }]);
  });

  it('lets a scheduler book on a colleague’s calendar but not a peer with view-only sharing', async () => {
    await expect(actions.createEvent(ben, { kind: 'appointment', title: 'Visit', member_id: memberId, calendar_id: anaCalendar, start_at: at(5, 9), end_at: at(5, 10) })).rejects.toThrow(/shared with you as view only/);
    const booked = await actions.createEvent(admin, { kind: 'appointment', title: 'Visit', member_id: memberId, staff_id: ana.user.id, start_at: at(5, 9), end_at: at(5, 10) });
    expect(booked.event).toMatchObject({ calendar_id: anaCalendar, staff_id: ana.user.id });
    const told = await db.query<{ title: string }>(`select title from notification where user_id = $1 order by created_at desc limit 1`, [ana.user.id]);
    expect(told[0]!.title).toBe('Avery Admin added "Visit" to your calendar');
    await actions.deleteEvent(admin, String(booked.event!.id));
  });

  it('finds a time when two people and a room are free, inside working hours', async () => {
    await actions.createEvent(ben, { kind: 'event', title: 'Ben training', start_at: at(2, 9), end_at: at(2, 15) });
    const found = await queries.findTime(ana, { from: new Date(at(2, 0)), to: new Date(at(3, 0)), duration_minutes: 60, required_staff_ids: [ana.user.id, ben.user.id], resource_ids: [roomId], limit: 3 });
    expect(found.suggestions.map((s) => local(s.start_at))).toEqual(['3/2, 15:00', '3/2, 15:15', '3/2, 15:30']);
    expect(found.suggestions[0]!.room_id).toBe(roomId);
  });

  it('walks an appointment from check-in to a draft note prefilled from it', async () => {
    const visit = await actions.createEvent(ana, { kind: 'appointment', title: 'Home visit', appointment_type_id: typeId, member_id: memberId, start_at: at(4, 10), end_at: at(4, 11), location_type: 'member_home' });
    const id = String(visit.event!.id);
    await expect(actions.startNote(ana, id)).rejects.toThrow(/Start the visit first/);
    setNow(at(4, 9, 58));
    expect((await actions.changeStatus(ana, id, 'check_in')).event).toMatchObject({ status: 'checked_in' });
    await expect(actions.rescheduleEvent(ana, id, { start_at: at(5, 10) })).rejects.toThrow(/checked in/);
    await actions.changeStatus(ana, id, 'start');
    setNow(at(4, 10, 50));
    await actions.changeStatus(ana, id, 'complete');
    await expect(actions.changeStatus(ana, id, 'no_show')).rejects.toThrow(/cannot be/);
    // The note opened with the visit, and took its start and end.
    const first = await actions.startNote(ana, id);
    expect(first.created).toBe(false);
    const written = await engine.getRecord(ana, 'note', String(first.note.id)); expect({ ...written, start_time: String(written.start_time).slice(0, 5), end_time: String(written.end_time).slice(0, 5) }).toMatchObject({ member_id: memberId, status: 'draft', service_date: '2027-03-04', start_time: '09:58', end_time: '10:50', duration_minutes: 52, service_code: 'G9008', type: 'home_visit' });
    expect(first.event).toMatchObject({ note_id: first.note.id });
    expect((await actions.startNote(ana, id)).created).toBe(false);
    setNow('2027-02-25T18:00:00Z');
  });

  it('a visit is one thread: its note opens and closes with it, follows its times, waits for it before the signature, and then has the last word', async () => {
    // A member of its own: the other tests count the visits of theirs.
    const memberId = (await make('member', { first_name: 'Zztest', last_name: 'Thread', date_of_birth: '1980-02-02', care_manager_id: ana.user.id })).id;
    const notes = await import('../../src/modules/clinical/notes.js'); const { runAction } = await import('../../src/platform/actions.js'); const step = (name: string, event_id: string) => runAction(ana, name, { event_id }) as Promise<any>;
    const book = async (day: number, h: number, place = 'phone') => String((await actions.createEvent(ana, { kind: 'appointment', title: 'Visit', appointment_type_id: typeId, member_id: memberId, start_at: at(day, h), end_at: at(day, h + 1), location_type: place, override_reason: 'Test' }, { override_reason: 'Test' })).event!.id);
    const read = async (id: string) => { const n = await engine.getRecord(ana, 'note', id); return { ...n, start_time: n.start_time ? String(n.start_time).slice(0, 5) : null, end_time: n.end_time ? String(n.end_time).slice(0, 5) : null } as Record<string, any>; };
    const status = async (id: string) => (await db.query<any>(`select status, started_at, completed_at, note_id from o_calendar_event where id = $1`, [id]))[0];
    // Started and taken back before anything was written: no empty note stays behind.
    const one = await book(8, 10); setNow(at(8, 10, 2)); const begun = await step('start_visit', one); expect(begun).toMatchObject({ open: null, visit: { stage: 'under_way', start: '10:02', end: null, note: { status: 'draft', mine: true } } });
    await actions.changeStatus(ana, one, 'reopen'); await expect(engine.getRecord(ana, 'note', begun.note_id)).rejects.toThrow(); expect(await status(one)).toMatchObject({ status: 'scheduled', note_id: null });
    // Written during the visit; the signature waits for the end.
    setNow(at(8, 10, 5)); const again = await step('start_visit', one); const noteId = again.note_id as string; await notes.saveDraft(ana, noteId, { narrative: 'ZZTEST talked about the pharmacy.' });
    await expect(notes.signNote(ana, noteId)).rejects.toThrow(/still going on/);
    expect((await notes.getNote(ana, noteId)).visit).toMatchObject({ event_id: one, can_end: true, stage: 'under_way' });
    setNow(at(8, 10, 40)); expect(await step('end_visit', one)).toMatchObject({ note_id: noteId, visit: { stage: 'to_sign', start: '10:05', end: '10:40', minutes: 35 } }); expect(await read(noteId)).toMatchObject({ start_time: '10:05', end_time: '10:40', duration_minutes: 35 });
    // A time the person corrects stays, and after the signature the appointment says the same.
    await notes.saveDraft(ana, noteId, { end_time: '10:35', duration_minutes: 30 }); setNow(at(8, 11)); await notes.signNote(ana, noteId);
    expect((await status(one)).completed_at.toISOString()).toBe(at(8, 10, 35)); expect(((await queries.getEvent(ana, one)).care as any).visit).toMatchObject({ stage: 'signed', start: '10:05', end: '10:35', minutes: 30, times_from: 'note' });
    await expect(actions.changeStatus(ana, one, 'reopen')).rejects.toThrow(/is signed/);
    // Closed the next morning: nobody measured the end, so nothing is made up.
    const late = await book(9, 14); setNow(at(9, 14)); setNow(at(9, 14, 1)); const l = await step('start_visit', late); setNow(at(10, 8)); await step('end_visit', late); expect(await read(l.note_id)).toMatchObject({ start_time: '14:01', end_time: null, duration_minutes: null });
    // Written with its times without pressing start or end: the signature completes the visit. A day ahead is refused, and so is a visit that was missed.
    const quiet = await book(10, 13); setNow(at(10, 13, 3)); const q = await step('start_visit', quiet); await notes.saveDraft(ana, q.note_id, { narrative: 'ZZTEST call.', start_time: '13:03', end_time: '13:20', duration_minutes: 17 }); await expect(notes.signNote(ana, q.note_id)).rejects.toThrow(/still ahead/); setNow(at(10, 13, 30)); await notes.signNote(ana, q.note_id); expect(await status(quiet)).toMatchObject({ status: 'completed' }); expect((await status(quiet)).completed_at.toISOString()).toBe(at(10, 13, 20));
    const { note: ahead } = await notes.createNote(ana, { member_id: memberId, type: 'phone_contact', contact_method: 'phone', service_date: '2027-03-12', start_time: '09:00', end_time: '09:20', narrative: 'ZZTEST' }); await expect(notes.signNote(ana, ahead.id)).rejects.toThrow(/Mar 12, 2027, which is still ahead/);
    const missed = await book(11, 9); setNow(at(11, 9)); const m = await step('start_visit', missed); await notes.saveDraft(ana, m.note_id, { narrative: 'ZZTEST nobody answered.' }); await actions.changeStatus(ana, missed, 'reopen'); await actions.changeStatus(ana, missed, 'no_show'); expect(await read(m.note_id)).toMatchObject({ encounter_status: 'no_show', start_time: null });
    await db.query(`delete from o_note where id = any($1::uuid[])`, [[noteId, l.note_id, q.note_id, ahead.id, m.note_id]]); await db.query(`delete from o_calendar_event where id = any($1::uuid[])`, [[one, late, quiet, missed]]); setNow('2027-02-25T18:00:00Z');
  });

  it('an open note takes in the end of its visit by itself, and nothing that was typed is lost', async () => {
    const memberId = (await make('member', { first_name: 'Zztest', last_name: 'Open', date_of_birth: '1980-02-02', care_manager_id: ana.user.id })).id; const notes = await import('../../src/modules/clinical/notes.js'); const { runAction } = await import('../../src/platform/actions.js');
    const id = String((await actions.createEvent(ana, { kind: 'appointment', title: 'Visit', appointment_type_id: typeId, member_id: memberId, start_at: at(15, 10), end_at: at(15, 11), location_type: 'phone' }, { override_reason: 'Test' })).event!.id);
    setNow(at(15, 10, 1)); const noteId = String((await runAction(ana, 'start_visit', { event_id: id }) as any).note_id); const words = (text: string) => [{ field: 'narrative', doc: [{ type: 'paragraph', content: [{ type: 'text', text, marks: [{ type: 'bold' }] }] }] }] as never;
    const page = (await notes.saveDraft(ana, noteId, {}, { parts: words('ZZTEST first words') })).note; const version = new Date(page.updated_at).toISOString(); const was = { narrative: page.narrative };
    // The front desk ends it while the note is open and something is typed.
    setNow(at(15, 10, 30)); await actions.changeStatus(admin, id, 'complete'); const { runAction: run } = await import('../../src/platform/actions.js'); const pen = await run(ana, 'hold_pen', { object: 'note', record_id: noteId, tab: 'zztest-window' }) as { mine: boolean; version: string }; expect(pen.mine).toBe(true); expect(Date.parse(pen.version)).toBeGreaterThan(Date.parse(version));
    const saved = await notes.saveDraft(ana, noteId, {}, { parts: words('ZZTEST first words and more'), version, was }); expect({ ...saved.note, end_time: String(saved.note.end_time).slice(0, 5) }).toMatchObject({ narrative: 'ZZTEST first words and more', end_time: '10:30', duration_minutes: 29 });
    // Added by a session meanwhile: it stands under the typed words, also in their kept form.
    await engine.updateRecord(ana, 'note', noteId, { narrative: 'ZZTEST first words and more\n\nZZTEST from the session' }, { system: true });
    const both = await notes.saveDraft(ana, noteId, {}, { parts: words('ZZTEST first words and more, typed on'), version, was: { narrative: 'ZZTEST first words and more' } }); expect(both.note.narrative).toBe('ZZTEST first words and more, typed on\n\nZZTEST from the session'); expect(Object.keys((await notes.getNote(ana, noteId)).words.parts)).toEqual([`note:${noteId}:narrative`]);
    // A typed end stays when the visit says another one, and the length follows it.
    const typed = await notes.saveDraft(ana, noteId, { end_time: '10:25' }, { version, was: { end_time: null } }); expect({ end: String(typed.note.end_time).slice(0, 5), minutes: typed.note.duration_minutes }).toEqual({ end: '10:25', minutes: 24 });
    // The same words changed twice is the one thing a person decides, and nothing is saved over.
    await engine.updateRecord(ana, 'note', noteId, { narrative: 'ZZTEST other words' }, { system: true }); await expect(notes.saveDraft(ana, noteId, { narrative: 'ZZTEST mine' }, { version, was: { narrative: 'ZZTEST before' } })).rejects.toMatchObject({ statusCode: 409 }); expect((await engine.getRecord(ana, 'note', noteId)).narrative).toBe('ZZTEST other words');
    setNow(at(15, 11)); await notes.signNote(ana, noteId); await db.query(`delete from o_calendar_event where id = $1`, [id]); await db.query(`delete from o_note where id = $1`, [noteId]); setNow('2027-02-25T18:00:00Z');
  });

  it('an open calendar entry can be saved after a reminder or a note changed it, but not over somebody’s new time', async () => {
    const event = (await actions.createEvent(ana, { kind: 'appointment', title: 'ZZTEST Open entry', appointment_type_id: typeId, member_id: memberId, start_at: at(16, 10), end_at: at(16, 11), location_type: 'phone' }, { override_reason: 'Test' })).event! as Record<string, any>; const id = String(event.id); const version = String(event.version);
    await new Promise((r) => setTimeout(r, 5)); await engine.updateRecord(ana, 'calendar_event', id, { confirmation_status: 'confirmed' }, { system: true });
    await actions.updateEvent(ana, id, { title: 'ZZTEST New title', start_at: event.start_at, end_at: event.end_at }, { version, was: { title: event.title, start_at: event.start_at, end_at: event.end_at } }); await actions.updateEvent(ana, id, { start_at: at(16, 12), end_at: at(16, 13) }, { notify: false, override_reason: 'Test' });
    // The form still holds the old time but the person did not touch it: the new one stays.
    await actions.updateEvent(ana, id, { description: 'ZZTEST bring papers', start_at: event.start_at, end_at: event.end_at }, { version, was: { description: null, start_at: event.start_at, end_at: event.end_at } }); const [row] = await db.query<any>(`select title, description, start_at from o_calendar_event where id = $1`, [id]); expect(row).toMatchObject({ title: 'ZZTEST New title', description: 'ZZTEST bring papers' }); expect(row.start_at.toISOString()).toBe(at(16, 12));
    await expect(actions.updateEvent(ana, id, { title: 'ZZTEST Stale' }, { version, was: { title: 'ZZTEST Open entry' } })).rejects.toThrow(/Someone else changed title/); await expect(actions.rescheduleEvent(ana, id, { start_at: at(16, 15), version, was: { start_at: event.start_at, staff_id: event.staff_id } })).rejects.toThrow(/moved this appointment/);
    await db.query(`delete from o_calendar_event where id = $1`, [id]);
  });

  it('a shared appointment has one note for each member, found again and never made twice', async () => {
    const other = String((await make('member', { first_name: 'Zztest', last_name: 'Second', date_of_birth: '1975-02-03', status: 'active' })).id); await make('episode', { member_id: other, program_id: (await make('program', { name: 'ZZTEST Family program', type: 'other', status: 'active' })).id, stage: 'enrolled', care_manager_id: ana.user.id });
    const visit = await actions.createEvent(ana, { kind: 'appointment', title: 'Family visit', appointment_type_id: typeId, member_id: memberId, member_ids: [other], start_at: at(5, 14), end_at: at(5, 15), location_type: 'member_home', override_reason: 'Test' }, { override_reason: 'Test' }); const id = String(visit.event!.id);
    setNow(at(5, 15, 5)); await actions.changeStatus(ana, id, 'complete');
    const second = await actions.startNote(ana, id, { member_id: other }); expect(second).toMatchObject({ created: true, event: { note_id: null } }); const first = await actions.startNote(ana, id); expect(first).toMatchObject({ created: true, event: { note_id: first.note.id } });
    expect(await actions.startNote(ana, id, { member_id: other })).toMatchObject({ created: false, note: { id: second.note.id }, event: { note_id: first.note.id } }); expect(await actions.startNote(ana, id)).toMatchObject({ created: false, note: { id: first.note.id } });
    const { visitOfNote } = await import('../../src/modules/scheduling/visit-rules.js'); for (const n of [first, second]) expect((await visitOfNote(ana.agency.id, String(n.note.id)))?.event.id).toBe(id);
    await db.query(`delete from o_calendar_event where id = $1`, [id]); await db.query(`delete from o_note where id = any($1::uuid[])`, [[first.note.id, second.note.id]]); setNow('2027-02-25T18:00:00Z');
  });

  it('room board: a member is on it from check-in, can be moved and taken off, and leaves when the visit ends', async () => {
    const board = await import('../../src/modules/scheduling/board.js');
    const waiting = await make('schedule_resource', { name: 'ZZTEST Waiting area', type: 'waiting_area' });
    const hidden = await make('schedule_resource', { name: 'ZZTEST Van', type: 'vehicle' });
    const visit = await actions.createEvent(ana, { kind: 'appointment', title: 'Office visit', appointment_type_id: typeId, member_id: memberId, start_at: at(24, 14), end_at: at(24, 15), location_type: 'site', room_id: roomId });
    const id = String(visit.event!.id);
    setNow(at(24, 13, 55));
    const names = async () => Object.fromEntries((await board.roomBoard(ana)).locations.map((l) => [l.name, l.members.map((m) => m.event_id)]));
    // Not on the board before arriving; a vehicle is never a box.
    expect(Object.values(await names()).flat()).not.toContain(id);
    expect(Object.keys(await names())).not.toContain('ZZTEST Van');
    await expect(board.placeMember(ana, id, String(waiting.id))).rejects.toThrow(/Check the member in before assigning a room/);
    // Checked in to the waiting area, then moved to the booked room.
    await actions.changeStatus(ana, id, 'check_in', { location_id: String(waiting.id) });
    expect((await names())['ZZTEST Waiting area']).toEqual([id]);
    await expect(board.placeMember(ana, id, String(hidden.id))).rejects.toThrow(/room or place/);
    expect(await board.placeMember(ana, id, roomId)).toMatchObject({ moved: true });
    const after = await names();
    expect(after['ZZTEST Waiting area']).toEqual([]);
    expect(Object.entries(after).find(([, ids]) => ids.includes(id))).toBeTruthy();
    // The move is in the appointment's history with who did it.
    const log = await db.query<{ reason: string | null }>(`select reason from audit_log where agency_id = $1 and object = 'calendar_event' and record_id = $2 order by at desc limit 3`, [ana.agency.id, id]);
    expect(log.map((l) => l.reason).join(' | ')).toMatch(/Room board: moved from ZZTEST Waiting area/);
    // Taken off the board: the appointment itself is unchanged.
    expect(await board.clearMember(ana, id, 'Stepped out')).toEqual({ cleared: true });
    expect(Object.values(await names()).flat()).not.toContain(id);
    expect((await board.roomBoard(ana)).unplaced.map((m) => m.event_id)).not.toContain(id);
    expect((await engine.getRecord(admin, 'calendar_event', id, { system: true })).status).toBe('checked_in');
    // Placing again puts them back; completing the visit takes them off by itself.
    await board.placeMember(ana, id, roomId);
    expect(Object.values(await names()).flat()).toContain(id);
    await actions.changeStatus(ana, id, 'start'); await actions.changeStatus(ana, id, 'complete');
    expect(Object.values(await names()).flat()).not.toContain(id);
    setNow('2027-02-25T18:00:00Z');
  });

  it('a working-hours block kept for one health plan or one appointment type warns when someone else is booked in it', async () => {
    const planA = await make('payer', { name: 'ZZTEST Plan A', short_name: 'Plan A', payer_id: 'ZZA', type: 'medi_cal_mcp' });
    const planB = await make('payer', { name: 'ZZTEST Plan B', short_name: 'Plan B', payer_id: 'ZZB', type: 'medi_cal_mcp' });
    const other = await make('member', { first_name: 'ZZTEST Rosa', last_name: 'Planb', date_of_birth: '1979-05-05', care_manager_id: cara.user.id });
    await make('coverage', { member_id: other.id, payer_id: planB.id, rank: 1, status: 'active', effective_date: '2027-01-01' });
    const otherType = await make('appointment_type', { online_bookable: true, name: 'ZZTEST Intake only', default_duration: 30 });
    // Cara works Tuesday afternoons for Plan A members, and for intake only.
    await make('staff_availability', { name: 'Cara plan hours', staff_id: cara.user.id, effective_from: '2027-07-01', hours: { tue: [{ start: '13:00', end: '17:00', payer_ids: [String(planA.id)], appointment_type_ids: [String(otherType.id)] }] } });
    setNow(at(1, 8, 0, 7));
    const event = { kind: 'appointment', title: 'Visit', appointment_type_id: typeId, member_id: String(other.id), staff_id: cara.user.id, start_at: at(6, 14, 0, 7), end_at: at(6, 15, 0, 7), location_type: 'phone' };
    const refused = await actions.createEvent(cara, event).catch((e) => e);
    const text = JSON.stringify(refused.warnings ?? refused.details ?? String(refused));
    expect(text).toMatch(/keeps this time for members of Plan A\. This member’s plan is Plan B/);
    expect(text).toMatch(/keeps this time for ZZTEST Intake only/);
    setNow('2027-02-25T18:00:00Z');
  });

  it('class series: plan and approval, capacity with a review task, a reminder preview that names one person at a time, and answers', async () => {
    const classes = await import('../../src/modules/scheduling/classes.js');
    const two = [await make('member', { first_name: 'ZZTEST Olga', last_name: 'Classone', care_manager_id: ana.user.id, date_of_birth: '1980-01-01', phone: '8055550301', ok_text: true }), await make('member', { first_name: 'ZZTEST Pavel', last_name: 'Classtwo', care_manager_id: ana.user.id, date_of_birth: '1981-01-01', email: 'pavel.zztest@example.test', ok_email: true, written_language: 'spanish' })];
    const third = await make('member', { first_name: 'ZZTEST Quinn', last_name: 'Classthree', care_manager_id: ana.user.id, date_of_birth: '1982-01-01' });
    setNow(at(1, 8, 0, 6));
    const made = await actions.createEvent(ana, { kind: 'appointment', title: 'Diabetes self-care class', is_group: true, is_class: true, capacity: 2, start_at: at(15, 14, 0, 6), end_at: at(15, 15, 0, 6), location_type: 'site', rrule: 'FREQ=WEEKLY;COUNT=3' });
    const series = String(made.event!.id);
    const key = (d: number) => `202706${String(d).padStart(2, '0')}T140000`;
    // The first session's plan, written by Ana; she cannot approve her own, the admin can.
    let view = await classes.saveClassPlan(ana, series, key(15), { topic: 'Reading a glucose meter', objectives: 'Each person takes one reading with help.' });
    expect(view.plan).toMatchObject({ topic: 'Reading a glucose meter', approved_at: null });
    const first = view.event_id;
    await expect(classes.approveClassPlan({ ...ana, permissions: new Set([...ana.permissions, 'scheduling.manage_others']), can: (p: string) => p === 'scheduling.manage_others' || ana.can(p) }, first)).rejects.toThrow(/someone else/);
    view = await classes.approveClassPlan(admin, first);
    expect(view.plan.approved_by).toBeTruthy();
    // Changing the topic takes the approval off again.
    view = await classes.saveClassPlan(ana, first, null, { topic: 'Reading a glucose meter at home' });
    expect(view.plan.approved_at).toBeNull();
    // Two fit; the third is refused and one review task is made (not one per try).
    const reg = await classes.registerForClass(ana, first, null, [String(two[0]!.id), String(two[1]!.id), String(third.id)]);
    expect(reg).toMatchObject({ added: [two[0]!.id, two[1]!.id], refused: [third.id], capacity: 2 });
    const again = await classes.registerForClass(ana, first, null, [String(third.id)]);
    expect(again.task_id).toBe(reg.task_id);
    // The preview: one message per person, in their language, by a channel they allow; no message names anyone else.
    const preview = await classes.classReminderPreview(ana, first);
    expect(preview.recipients.map((r) => [r.channel, r.language])).toEqual([['sms', 'en'], ['email', 'es']]);
    expect(preview.recipients[0]!.to).toBe('…0301');
    for (const r of preview.recipients) for (const other of ['Olga', 'Pavel', 'Quinn', 'Classone', 'Classtwo'].filter((n) => !r.name.includes(n))) expect(r.text).not.toContain(other);
    expect(preview.recipients[1]!.text).toMatch(/Le recordamos su clase/);
    // Nothing was sent by the preview.
    expect((await db.query(`select 1 from outbox_message where related_event_id = $1 and kind = 'class_reminder'`, [first])).length).toBe(0);
    const sent = await classes.sendClassReminders(ana, first, null);
    expect(sent.sent).toBe(2);
    expect(sent.view.roster.map((r) => r.invite)).toEqual(['invited', 'invited']);
    // One person accepts from their own link, which shows their class and nobody else.
    const [row] = await db.query<{ roster: Array<{ member_id: string; invite_token: string }> }>(`select roster from o_calendar_event where id = $1`, [first]);
    const token = row!.roster.find((r) => r.member_id === two[0]!.id)!.invite_token;
    const page = await classes.publicClassInvite(token);
    expect(page).toMatchObject({ first_name: 'ZZTEST Olga', title: 'Diabetes self-care class', answer: null });
    expect(JSON.stringify(page)).not.toMatch(/Pavel|Classtwo/);
    expect((await classes.publicClassAnswer(token, 'accepted')).answer).toBe('accepted');
    await expect(classes.publicClassInvite('x'.repeat(30))).rejects.toThrow();
    // A failed delivery reads "undeliverable"; silence past the limit reads "no reply"; staff can record a phone answer.
    await db.query(`update outbox_message set status = 'failed' where related_event_id = $1 and member_id = $2`, [first, two[1]!.id]);
    expect((await classes.classView(ana, first)).roster.map((r) => r.invite)).toEqual(['accepted', 'undeliverable']);
    expect((await classes.setInviteAnswer(ana, first, null, String(two[1]!.id), 'declined')).roster[1]!.invite).toBe('declined');
    // The next session's view lists what the earlier one covered.
    const next = await classes.classView(ana, series, key(22));
    expect(next.earlier.map((s) => s.topic)).toEqual(['Reading a glucose meter at home']);
    expect(next.plan.topic).toBeNull();
    setNow('2027-02-25T18:00:00Z');
  });

  it('a visit written up days later keeps its booked date, leaves the time to staff, and gets a place of service', async () => {
    const visit = await actions.createEvent(ana, { kind: 'appointment', title: 'Home visit', appointment_type_id: typeId, member_id: memberId, start_at: at(8, 14), end_at: at(8, 15), location_type: 'member_home', override_reason: 'Test' }, { override_reason: 'Test' });
    const id = String(visit.event!.id);
    setNow(at(12, 21, 58));
    await actions.changeStatus(ana, id, 'complete');
    const { note } = await actions.startNote(ana, id);
    expect(note).toMatchObject({ service_date: '2027-03-08', start_time: null, end_time: null, duration_minutes: null, place_of_service: '12' });
    // Leave the member's visit counts as the later tests expect them.
    await db.query(`delete from o_calendar_event where id = $1`, [id]);
    await db.query(`delete from o_note where id = $1`, [note.id]);
    setNow('2027-02-25T18:00:00Z');
  });

  it('keeps units used before go-live: units used is that figure plus counted charges', async () => {
    const payer = await make('payer', { name: 'ZZTEST Prior Plan', payer_id: 'ZZ002', type: 'medi_cal_mcp' });
    const auth = await make('authorization', { member_id: memberId, payer_id: payer.id, status: 'approved', start_date: '2027-03-01', end_date: '2027-06-30', units_authorized: 3, units_used_prior: 1, service_code: 'G9008' });
    const used = async () => Number((await db.query<{ units_used: string }>(`select units_used from o_authorization where id = $1`, [auth.id]))[0]!.units_used); expect(await used()).toBe(1);
    await engine.updateRecord(admin, 'authorization', auth.id, { units_used_prior: 2 }); expect(await used()).toBe(2);
    // A recount from charges (there are none yet) keeps the prior figure instead of resetting to zero.
    const { recomputeAuthorization } = await import('../../src/modules/billing/lines.js');
    await recomputeAuthorization(admin, auth.id);
    const [row] = await db.query<{ units_used: string }>(`select units_used from o_authorization where id = $1`, [auth.id]);
    expect(Number(row!.units_used)).toBe(2);
    const base = { kind: 'appointment', title: 'Authorized visit', member_id: memberId, authorization_id: auth.id, start_at: at(15, 8), end_at: at(15, 9) };
    // Two of three used: one more one-unit visit fits.
    const made = await actions.createEvent(admin, base).then((r) => ({ id: String(r.event!.id), error: null }), (e) => ({ id: null, error: e }));
    expect(((made.error?.warnings ?? []) as any[]).filter((w: any) => w.code === 'authorization')).toHaveLength(0);
    if (made.id) await actions.deleteEvent(admin, made.id);
  });

  it('warns when a visit passes the plan’s limit per day, week or month', async () => {
    const payer = await make('payer', { name: 'ZZTEST Limits Plan', payer_id: 'ZZ003', type: 'medi_cal_mcp' }); const auth = await make('authorization', { member_id: memberId, payer_id: payer.id, status: 'approved', start_date: '2027-03-01', end_date: '2027-06-30', max_per_week: 1, service_code: 'G9008' }); const base = { kind: 'appointment', title: 'Authorized visit', member_id: memberId, authorization_id: auth.id };
    const warned = async (day: number) => { const r = await actions.createEvent(admin, { ...base, start_at: at(day, 8), end_at: at(day, 9) }).then((x) => ({ id: String(x.event!.id), error: null as any }), (error) => ({ id: null, error })); if (r.id) await actions.deleteEvent(admin, r.id); return ((r.error?.warnings ?? []) as any[]).filter((w) => w.code === 'authorization').map((w) => w.message); };
    expect(await warned(15)).toEqual([]); const booked = await actions.createEvent(admin, { ...base, start_at: at(15, 8), end_at: at(15, 9) }, { override_reason: 'Test' }); expect(await warned(16)).toEqual(['The authorization allows 1 unit per week. 1 is used or booked in that week, and this visit needs 1.']); expect(await warned(22)).toEqual([]); await actions.deleteEvent(admin, String(booked.event!.id));
  });

  it('keeps a change of authorization and comment after booking, also on a canceled visit', async () => {
    const payer = await make('payer', { name: 'ZZTEST Edit Plan', payer_id: 'ZZ004', type: 'medi_cal_mcp' }); const auth = await make('authorization', { member_id: memberId, payer_id: payer.id, status: 'approved', start_date: '2027-03-01', end_date: '2027-06-30', units_authorized: 5, service_code: 'G9008' });
    const made = await actions.createEvent(admin, { kind: 'appointment', title: 'ZZTEST Edited visit', member_id: memberId, start_at: at(29, 8), end_at: at(29, 9) }, { override_reason: 'Test' }); const id = String(made.event!.id);
    await actions.updateEvent(admin, id, { authorization_id: auth.id }, { override_reason: 'Test' });
    await actions.cancelEvent(admin, id, { reason: 'member_is_sick', cancelled_by: 'member' });
    await actions.updateEvent(admin, id, { description: 'ZZTEST called to say so' });
    const after = await engine.getRecord(admin, 'calendar_event', id);
    expect(after).toMatchObject({ authorization_id: auth.id, description: 'ZZTEST called to say so', status: 'cancelled_by_member' });
    await actions.deleteEvent(admin, id);
  });

  it('keeps a safety check-in, a status and a payment day to that day of a repeating visit', async () => {
    const made = await actions.createEvent(admin, { kind: 'appointment', title: 'ZZTEST Daily visit', member_id: memberId, start_at: at(29, 14), end_at: at(29, 15), rrule: 'FREQ=DAILY;COUNT=3' }, { override_reason: 'Test' });
    const id = String(made.event!.id);
    const { runAction } = await import('../../src/platform/actions.js'); await import('../../src/modules/scheduling/safety.js');
    const { localKey } = tz;
    const key = (day: number) => localKey(tz.toLocal(new Date(at(day, 14)), LA));
    const first = `${id}_${key(29)}`; const second = `${id}_${key(30)}`;
    await runAction(admin, 'start_safety_checkin', { event_id: first, minutes: 30, backup_id: ana.user.id });
    expect(await runAction(admin, 'get_safety_checkin', { event_id: second })).toMatchObject({ started_at: null, ended_at: null });
    const dayOne = await actions.dayRowId(admin, first);
    expect(dayOne).not.toBe(id);
    expect(await runAction(admin, 'get_safety_checkin', { event_id: first })).toMatchObject({ mine: true });
    const [series] = await db.query<{ safety_started_at: Date | null }>(`select safety_started_at from o_calendar_event where id = $1`, [id]);
    expect(series!.safety_started_at).toBeNull();
    await actions.changeStatus(admin, id, 'check_in', { occurrence: second.slice(id.length + 1) });
    const dayTwo = await actions.dayRowId(admin, second);
    expect(dayTwo).not.toBe(dayOne);
    expect((await engine.getRecord(admin, 'calendar_event', dayOne)).status).toBe('scheduled');
    expect((await engine.getRecord(admin, 'calendar_event', dayTwo)).status).toBe('checked_in');
    await expect(actions.dayRowId(admin, id)).rejects.toThrow(/Select an occurrence/);
    // The member's own link to the series changes nothing: it is for no one day.
    const [token] = await db.query<{ confirm_token: string }>(`select confirm_token from o_calendar_event where id = $1`, [id]);
    expect(await booking.publicAppointmentView(token!.confirm_token)).toMatchObject({ can_confirm: false, can_cancel: false, can_reschedule: false });
    await actions.deleteEvent(admin, id, { scope: 'all' });
  });

  it('counts booked visits against an authorization, so it cannot be overbooked, including repeating ones', async () => {
    const payer = await make('payer', { name: 'ZZTEST Plan', payer_id: 'ZZ001', type: 'medi_cal_mcp' });
    const auth = await make('authorization', { member_id: memberId, payer_id: payer.id, status: 'approved', start_date: '2027-03-01', end_date: '2027-06-30', units_authorized: 3, service_code: 'G9008' });
    const base = { kind: 'appointment', title: 'Authorized visit', member_id: memberId, authorization_id: auth.id };
    // Tries to book; returns the authorization warnings (none means it would save).
    const check = async (event: Record<string, unknown>) => {
      const error = await actions.createEvent(admin, { ...base, ...event }).then(async (r) => { await actions.deleteEvent(admin, String(r.event!.id)); return null; }, (e) => e);
      return ((error?.warnings ?? []) as any[]).filter((w) => w.code === 'authorization');
    };
    expect(await check({ start_at: at(15, 8), end_at: at(15, 9) })).toHaveLength(0);
    const a = await actions.createEvent(admin, { ...base, start_at: at(15, 8), end_at: at(15, 9) }, { override_reason: 'Test' });
    const b = await actions.createEvent(admin, { ...base, start_at: at(16, 8), end_at: at(16, 9) }, { override_reason: 'Test' });
    expect(await check({ start_at: at(17, 8), end_at: at(17, 9) })).toHaveLength(0);
    const c = await actions.createEvent(admin, { ...base, start_at: at(17, 8), end_at: at(17, 9) }, { override_reason: 'Test' });
    const over = await check({ start_at: at(18, 8), end_at: at(18, 9) });
    expect(over[0].message).toMatch(/0 used and 3 already booked of 3 approved/);
    // A weekly series: with one unit freed, only the first date fits.
    await actions.deleteEvent(admin, String(c.event!.id));
    const series = await check({ start_at: at(22, 8), end_at: at(22, 9), rrule: 'FREQ=WEEKLY;COUNT=3' });
    expect(series.length).toBe(2);
    expect(series.every((w: any) => w.occurrence)).toBe(true);
    for (const e of [a, b]) await db.query(`delete from o_calendar_event where id = $1`, [e.event!.id]);
    await db.query(`delete from o_calendar_event where id = $1`, [c.event!.id]);
  });

  it('reschedules by keeping the old appointment as history, and suggests waitlist members for the freed time', async () => {
    await make('waitlist_entry', { member_id: memberId, appointment_type_id: typeId, preferred_days: ['thu'], urgency: 'high' });
    const visit = await actions.createEvent(ana, { kind: 'appointment', title: 'Follow-up', member_id: memberId, appointment_type_id: typeId, start_at: at(11, 13), end_at: at(11, 14) });
    const moved = await actions.rescheduleEvent(ana, String(visit.event!.id), { start_at: at(12, 9), reason: 'member_request', rescheduled_by: 'member' });
    expect(moved.event).toMatchObject({ status: 'scheduled', rescheduled_from_id: visit.event!.id });
    expect(local(moved.event!.end_at)).toBe('3/12, 10:00');
    expect(moved.related[0]).toMatchObject({ id: visit.event!.id, status: 'rescheduled', rescheduled_to_id: moved.event!.id, reschedule_reason: 'member_request' });
    const suggestions = moved.waitlist_suggestions as Array<{ entry: { member_id: string }; reasons: string[] }>;
    expect(suggestions).toHaveLength(1);
    expect(suggestions[0]!.reasons).toEqual(expect.arrayContaining(['High priority', 'Same appointment type', 'On a preferred day']));
    const cancelled = await actions.cancelEvent(ana, String(moved.event!.id), { reason: 'member_request', cancelled_by: 'member' });
    expect(cancelled.event).toMatchObject({ status: 'cancelled_by_member', cancel_reason: 'member_request', late_cancel: false });
    await expect(actions.cancelEvent(ana, String(moved.event!.id), { reason: '' })).rejects.toThrow(/reason/);
  });

  it('queues reminders once, by text only when the member allows it, and holds them during quiet hours', async () => {
    await db.query(`delete from outbox_message where agency_id = $1`, [ana.agency.id]);
    await db.query(`delete from notification where agency_id = $1`, [ana.agency.id]);
    await engine.updateRecord(ana, 'calendar', anaCalendar, { default_reminders: [{ minutes: 10, channel: 'in_app' }] }, { system: true });
    // Monday March 22, 09:00 occurrence of the weekly series. 24 hours before is Sunday 09:00.
    const sunday = new Date(at(21, 9, 0, 3));
    setNow(sunday.toISOString());
    // This member heard the warning about unencrypted texts and wants the day and time in them.
    await db.query(`insert into msg_text_detail (agency_id, member_id, how, language, words, shown_at) select agency_id, member_id, 'told', 'english', 'ZZTEST warning', now() from o_calendar_event where id = $1`, [seriesId]);
    const first = await jobs.runRemindersFor(ana.agency, clock.now());
    expect(first).toMatchObject({ queued: 1 });
    expect((await db.query<{ summary: string }>(`select summary from audit_log where agency_id = $1 and action = 'send' and record_id = $2`, [ana.agency.id, seriesId])).map((a) => a.summary)).toEqual(['Reminder to the member by text']);
    const again = await jobs.runRemindersFor(ana.agency, clock.now());
    expect(again).toMatchObject({ queued: 0, in_app: 0 });
    const outbox = await db.query<{ channel: string; to: string; body: string; status: string; related_event_id: string; send_after: Date | null }>(`select channel, "to", body, status, related_event_id, send_after from outbox_message where agency_id = $1`, [ana.agency.id]);
    expect(outbox).toHaveLength(1);
    expect(outbox[0]).toMatchObject({ channel: 'sms', to: '+18055550142', status: 'queued', related_event_id: seriesId, send_after: null });
    // No written agreement: the federal limit of 160 characters holds, so the short words go out.
    expect(outbox[0]!.body).toBe('ZZTEST Calendar Agency: appointment Mon, Mar 22, 9:00 AM.');
    expect(outbox[0]!.body).not.toMatch(/Rivera|Care plan|check-in/);
    // Ten minutes before: the in-app reminder for staff.
    setNow(at(22, 8, 51));
    expect(await jobs.runRemindersFor(ana.agency, clock.now())).toMatchObject({ in_app: 1, queued: 0 });
    const [note] = await db.query<{ title: string; kind: string }>(`select title, kind from notification where agency_id = $1 and user_id = $2`, [ana.agency.id, ana.user.id]);
    expect(note).toMatchObject({ kind: 'reminder', title: 'Weekly check-in (care plan) · 9:00 AM' });
    // Quiet hours (21:00 to 08:00): a message asked for at 22:30 waits until 08:00.
    const row = (await db.query<any>(`select * from o_calendar_event where id = $1`, [seriesId]))[0];
    setNow(at(22, 22, 30));
    const held = await notify.messageMember(ana.agency, row, memberId, 'confirm', { start: new Date(at(24, 9)) });
    expect(held).toMatchObject({ queued: true, channel: 'sms' });
    expect((held as { send_after: Date }).send_after.toISOString()).toBe(at(23, 8));
    // No permission to email, so an email is never queued.
    expect(await notify.messageMember(ana.agency, row, memberId, 'confirm', { channel: 'email' })).toEqual({ queued: false, reason: 'no_permission' });
    setNow('2027-02-25T18:00:00Z');
  });

  it('public booking page: lists only open times, books a lead and a tentative appointment, and blocks the same time twice', async () => {
    await make('booking_page', { active: true, name: 'Talk to a care manager', slug: 'Intro Call', staff_ids: [ana.user.id], appointment_type_ids: [typeId], mode: 'request', assignment: 'one', min_notice_minutes: 240, buffer_before: 0, buffer_after: 15, slot_increment: 60, window_days: 30, cancel_cutoff_hours: 2, questions: [{ label: 'What do you need help with?', type: 'text', required: true }] });
    setNow(at(1, 11, 59)); // Monday, just before noon
    const page = await booking.publicPage(agencySlug, 'intro-call');
    expect(page.page).toMatchObject({ title: 'Talk to a care manager', mode: 'request', staff: [] });
    expect(page.appointment_types).toEqual([expect.objectContaining({ name: 'Care plan visit', duration_minutes: 60 })]);
    expect(JSON.stringify(page)).not.toMatch(/Ana|Rivera/);
    const open = await booking.publicSlots(agencySlug, 'intro-call', { type: typeId, from: '2027-03-01', to: '2027-03-02' });
    // Monday: 11:59 + 4 hours notice leaves 16:00. Tuesday: Ben's training does not matter, Ana is free 9 to 5.
    expect(open.slots.map((s) => local(s.start))).toEqual(['3/1, 16:00', '3/2, 09:00', '3/2, 10:00', '3/2, 11:00', '3/2, 12:00', '3/2, 13:00', '3/2, 14:00', '3/2, 15:00', '3/2, 16:00']);
    const input = { appointment_type_id: typeId, start: at(2, 10), first_name: 'Zztest', last_name: 'Caller', email: 'zztest.caller@example.test', phone: '805-555-0199', answers: { q1: 'Housing' } };
    await expect(booking.publicBook(agencySlug, 'intro-call', { ...input, answers: {} }, '203.0.113.9')).rejects.toThrow(/Please answer/);
    await expect(booking.publicBook(agencySlug, 'intro-call', { ...input, start: at(2, 10, 20) }, '203.0.113.9')).rejects.toThrow(/just taken/);
    await db.query(`update o_booking_page set translations = $1 where slug = 'intro-call'`, [JSON.stringify({ es: { confirmation_message: 'Le esperamos.', types: { [typeId]: 'Visita del plan de cuidado' } } })]);
    const booked = await booking.publicBook(agencySlug, 'intro-call', { ...input, language: 'es' }, '203.0.113.9');
    expect(booked.confirmation_message).toBe('Le esperamos.');
    expect((await booking.publicAppointmentView(booked.manage_token as string)).language).toBe('es');
    expect(booked).toMatchObject({ status: 'requested', appointment_type: 'Visita del plan de cuidado' });
    expect(Object.keys(booked).sort()).toEqual(['appointment_type', 'confirmation_message', 'end', 'forms', 'ics_url', 'intake_form', 'manage_token', 'manage_url', 'start', 'status', 'time_zone']);
    await expect(booking.publicBook(agencySlug, 'intro-call', input, '203.0.113.10')).rejects.toThrow(/just taken/);
    const [event] = await db.query<any>(`select * from o_calendar_event where confirm_token = $1`, [booked.manage_token]);
    expect(event).toMatchObject({ status: 'requested', staff_id: ana.user.id, booked_online: true, title: 'Care plan visit: Zztest Caller' });
    const [lead] = await db.query<any>(`select * from o_lead where id = $1`, [event.lead_id]);
    expect(lead).toMatchObject({ first_name: 'Zztest', last_name: 'Caller', email: 'zztest.caller@example.test', status: 'new', source: 'website_form' });
    // The 15-minute buffer works both ways: 9:00 would end right at the booking, and 11:00 would start right after it.
    const after = await booking.publicSlots(agencySlug, 'intro-call', { type: typeId, from: '2027-03-02', to: '2027-03-02' });
    expect(after.slots.map((s) => local(s.start))).toEqual(['3/2, 12:00', '3/2, 13:00', '3/2, 14:00', '3/2, 15:00', '3/2, 16:00']);
    // Staff approve; the person then confirms and cancels through their own link, which shows nothing else.
    await actions.changeStatus(ana, event.id, 'approve');
    const view = await booking.publicAppointmentAction(booked.manage_token as string, 'confirm', {}, '203.0.113.9');
    expect(view).toMatchObject({ status: 'confirmed', confirmed: true, can_cancel: true });
    expect(JSON.stringify(view)).not.toMatch(/Ana|Caller|Housing/);
    expect(await booking.publicAppointmentAction(booked.manage_token as string, 'cancel', { reason: 'Found help elsewhere' }, '203.0.113.9')).toMatchObject({ status: 'cancelled_by_member', can_cancel: false });
    await expect(booking.publicAppointmentView('not-a-real-token-000000000')).rejects.toThrow(/not found/);
    setNow('2027-02-25T18:00:00Z');
  });

  it('saving a booking page with no special hours keeps its open times, and stores languages as codes', async () => {
    const page = await make('booking_page', { active: true, name: 'Zztest hours page', slug: 'zztest-hours', staff_ids: [ana.user.id], appointment_type_ids: [typeId], mode: 'instant', assignment: 'one', min_notice_minutes: 0, slot_increment: 60, window_days: 30, languages: ['English', 'Spanish'] });
    await db.query(`update o_booking_page set verify_contact = false where agency_id = $1`, [ana.agency.id]);
    setNow(at(1, 7));
    const before = await booking.publicSlots(agencySlug, 'zztest-hours', { type: typeId, from: '2027-03-02', to: '2027-03-02' });
    expect(before.slots.length).toBeGreaterThan(0);
    // The editor used to send an empty week, which switched online booking off without a word.
    await engine.updateRecord(admin, 'booking_page', page.id, { custom_hours: {}, languages: ['en', 'es', 'English'] });
    const [row] = await db.query<{ custom_hours: unknown; languages: string[] }>(`select custom_hours, languages from o_booking_page where id = $1`, [page.id]);
    expect(row!.custom_hours).toBeNull();
    expect(row!.languages).toEqual(['en', 'es']);
    const after = await booking.publicSlots(agencySlug, 'zztest-hours', { type: typeId, from: '2027-03-02', to: '2027-03-02' });
    expect(after.slots.map((s) => s.start)).toEqual(before.slots.map((s) => s.start));
    expect((await booking.publicPage(agencySlug, 'zztest-hours')).page.languages).toEqual(['en', 'es']);
    // A page saved earlier with an empty week still offers each person's working hours.
    await db.query(`update o_booking_page set custom_hours = '{}'::jsonb where id = $1`, [page.id]);
    expect((await booking.publicSlots(agencySlug, 'zztest-hours', { type: typeId, from: '2027-03-02', to: '2027-03-02' })).slots.length).toBe(before.slots.length);
    setNow('2027-02-25T18:00:00Z');
  });

  it('gives a calendar a secret feed that leaves names out, and exports one event with its details', async () => {
    const { feed_url } = await interop.resetFeedToken(ana, anaCalendar);
    const token = feed_url!.split('/').pop()!.replace('.ics', '');
    const feed = (await interop.feedIcs(token))!;
    expect(feed).toContain('RRULE:FREQ=WEEKLY;BYDAY=MO,WE;COUNT=10');
    // A published link says "Appointment" and the time: no member, program or service name.
    expect(feed).toContain('SUMMARY:Appointment');
    expect(feed).not.toMatch(/Rivera|check-in|performance|Care plan visit/);
    // Asking for details on the calendar is not enough: the agency must have recorded the agreement that allows it.
    await db.query(`update o_calendar set feed_include_details = true where id = $1`, [anaCalendar]);
    expect((await interop.feedIcs(token))!).not.toMatch(/Rivera|check-in|Care plan visit/);
    await db.query(`update agency set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{scheduling}', coalesce(settings->'scheduling', '{}'::jsonb) || '{"outside_detail": {"allowed": true, "agreement": "ZZTEST agreement dated 2027-01-05"}}'::jsonb) where id = $1`, [ana.agency.id]);
    // With both in place, staff entries keep their titles; a member's appointment is still only "Appointment".
    await actions.createEvent(ana, { kind: 'event', title: 'ZZTEST team huddle', start_at: at(2, 15), end_at: at(2, 15, 30), show_as: 'free' });
    const open = (await interop.feedIcs(token))!;
    expect(open).not.toMatch(/Rivera|check-in|Care plan visit/);
    expect(open).toContain('SUMMARY:ZZTEST team huddle');
    await db.query(`update agency set settings = settings #- '{scheduling,outside_detail}' where id = $1 and settings ? 'scheduling'`, [ana.agency.id]);
    await db.query(`update o_calendar set feed_include_details = false where id = $1`, [anaCalendar]);
    // Each read of a published link is logged with the network address.
    await interop.feedIcs(token, '203.0.113.9');
    expect(await db.query(`select 1 from audit_log where agency_id = $1 and action = 'calendar.feed_read' and ip = '203.0.113.9'`, [ana.agency.id])).toHaveLength(1);
    expect(await interop.feedIcs('x'.repeat(43))).toBeNull();
    const file = await interop.eventIcs(ana, seriesId, '20270315T090000');
    expect(file.body).toContain('SUMMARY:Weekly check-in (care plan)');
    expect(file.body).toContain('DTSTART:20270315T160000Z');
    await expect(interop.eventIcs(ben, (await db.query<{ id: string }>(`select id from o_calendar_event where title like 'ZZTEST performance%'`))[0]!.id)).rejects.toThrow(/not found/);
  });

  it('imports a calendar file without doubling events on a second import', async () => {
    const calendar = await interop.assertCanImport(ana, anaCalendar);
    const ics = ['BEGIN:VCALENDAR', 'BEGIN:VEVENT', 'UID:zztest-import-1', 'SUMMARY:Imported standup', 'DTSTART;TZID=America/Los_Angeles:20270405T083000', 'DTEND;TZID=America/Los_Angeles:20270405T084500', 'RRULE:FREQ=DAILY;COUNT=3', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
    expect(await interop.importIcs(ana, calendar, ics)).toMatchObject({ created: 1, updated: 0 });
    expect(await interop.importIcs(ana, calendar, ics.replace('Imported standup', 'Imported standup (moved)'))).toMatchObject({ created: 0, updated: 1 });
    const { events } = await range(ana, at(5, 0, 0, 4), at(9, 0, 0, 4), { calendarIds: [anaCalendar] });
    expect(events.map((e) => `${e.title} ${local(e.start_at)}`)).toEqual(['Imported standup (moved) 4/5, 08:30', 'Imported standup (moved) 4/6, 08:30', 'Imported standup (moved) 4/7, 08:30']);
  });

  it('shows holidays and tasks with due dates alongside events, and a day agenda', async () => {
    await make('task', { subject: 'ZZTEST call the plan', due_date: '2027-03-19', assignee_id: ana.user.id });
    const data = await range(ana, at(19, 0), at(20, 0), { staffIds: [ana.user.id], include: ['holidays', 'tasks'] });
    expect(data.holidays).toEqual([expect.objectContaining({ kind: 'holiday', title: 'ZZTEST Founders Day', start_date: '2027-03-19', closed: true })]);
    expect(data.tasks).toEqual([expect.objectContaining({ kind: 'task', title: 'ZZTEST call the plan', all_day: true })]);
    const day = await queries.agenda(ana, '2027-03-17', 1, undefined);
    expect(day.days[0]!.events.map((e: any) => e.title)).toEqual(['Weekly check-in (care plan)']);
    const mine = await queries.memberAppointments(ana, memberId);
    expect(mine.counts.completed).toBe(2); // the home visit and the room board's office visit
    expect(mine.previous).toBeNull(); // "now" is before every appointment in this test
    expect(local(mine.next!.start_at)).toBe('3/1, 09:00');
  });

  it('reassigns a person’s appointments to a colleague when they are out', async () => {
    const preview = await actions.bulkReassign(admin, { from_staff_id: ana.user.id, from: at(29, 0), to: at(31, 23), to_staff_id: ben.user.id, action: 'preview' }) as any;
    expect(preview.summary).toMatchObject({ total: 2, ready: 2 });
    const done = await actions.bulkReassign(admin, { from_staff_id: ana.user.id, from: at(29, 0), to: at(31, 23), to_staff_id: ben.user.id, action: 'reassign', reason: 'Ana is out' }) as any;
    expect(done.summary).toMatchObject({ reassigned: 2, failed: 0 });
    expect(done.results.every((r: any) => r.event.staff_id === ben.user.id && r.event.is_exception)).toBe(true);
    const left = await range(ana, at(29, 0), at(31, 23), { staffIds: [ana.user.id] });
    expect(left.events).toHaveLength(0);
    await actions.undoAction(admin, done.undo_id);
    expect((await range(ana, at(29, 0), at(31, 23), { staffIds: [ana.user.id] })).events).toHaveLength(2);
  });
  it('group session: fills to capacity, waitlists the rest, promotes when a place frees, and keeps attendance per session', async () => {
    const others = await Promise.all(['Alder', 'Birch', 'Cedar'].map((name, i) => make('member', { first_name: 'Zztest', last_name: name, date_of_birth: `198${i}-02-02`, status: 'active', care_manager_id: ana.user.id })));
    const groupType = await make('appointment_type', { online_bookable: true, name: 'Parenting group', default_duration: 90, group_allowed: true, capacity: 2 });
    const group = await actions.createEvent(ana, { kind: 'appointment', title: 'Parenting group', appointment_type_id: groupType.id, is_group: true, start_at: at(16, 13), end_at: at(16, 14, 30), rrule: 'FREQ=WEEKLY;COUNT=3' });
    const id = String(group.event!.id);
    expect(group.event).toMatchObject({ is_group: true, capacity: 2 });
    const added = await actions.changeRoster(ana, id, { scope: 'all', add: others.map((m) => m.id) });
    expect((added.event!.roster as any[]).map((e) => e.status)).toEqual(['enrolled', 'enrolled', 'waitlisted']);
    expect(added.waitlisted).toEqual([others[2]!.id]);
    const removed = await actions.changeRoster(ana, id, { scope: 'all', remove: [others[0]!.id] });
    expect(removed.promoted).toEqual([others[2]!.id]);
    // Attendance is taken for one session; the other sessions keep an empty sheet.
    const taken = await actions.changeRoster(ana, id, { occurrence: '20270323T130000', attendance: [{ member_id: others[1]!.id, attendance: 'attended' }, { member_id: others[2]!.id, attendance: 'absent', note: 'Called in sick' }] });
    expect(taken.event).toMatchObject({ is_exception: true, series_id: id });
    expect((taken.event!.roster as any[]).map((e) => e.attendance)).toEqual(['attended', 'absent']);
    const [series] = await db.query<{ roster: any[] }>(`select roster from o_calendar_event where id = $1`, [id]);
    expect(series!.roster.every((e) => e.attendance === null)).toBe(true);
    await expect(actions.changeRoster(ana, id, { occurrence: '20270323T130000', attendance: [{ member_id: others[0]!.id, attendance: 'attended' }] })).rejects.toThrow(/on the roster/);
  });

  it('invitations: a guest answers, proposes another time, and the organizer accepts it', async () => {
    const meeting = await actions.createEvent(ana, { kind: 'event', title: 'Case conference', start_at: at(18, 14), end_at: at(18, 15), attendees: [{ user_id: ben.user.id }, { email: 'Partner@Example.TEST', name: 'ZZTEST Partner', optional: true }] }, { notify: true });
    const id = String(meeting.event!.id);
    expect(meeting.event!.attendees).toEqual([{ type: 'staff', user_id: ben.user.id, optional: false, rsvp: null }, { type: 'guest', email: 'partner@example.test', name: 'ZZTEST Partner', optional: true, rsvp: null }]);
    const invites = await db.query<{ to: string; subject: string; attachments: any[] }>(`select "to", subject, attachments from outbox_message where related_event_id = $1 order by "to"`, [id]);
    expect(invites.map((m) => m.to)).toEqual([ben.user.email, 'partner@example.test']);
    expect(invites[1]!.subject).toBe('Invitation: Case conference (Thu, Mar 18 at 2:00 PM)');
    expect(invites[1]!.attachments[0].content).toContain('METHOD:REQUEST');
    // Ben sees it on his own view because he is a guest, and can answer without edit rights on Ana's calendar.
    expect((await range(ben, at(18, 0), at(19, 0), { staffIds: [ben.user.id] })).events.map((e) => e.title)).toEqual(['Case conference']);
    await expect(actions.rsvp(admin, id, { response: 'yes' })).rejects.toThrow(/not a guest/);
    const answered = await actions.rsvp(ben, id, { response: 'maybe', note: 'In the field until 3', proposed_start: at(18, 15, 30) });
    expect((answered.event!.attendees as any[])[0]).toMatchObject({ rsvp: 'maybe', rsvp_note: 'In the field until 3', proposed_start: at(18, 15, 30), proposed_end: at(18, 16, 30) });
    const accepted = await actions.acceptProposal(ana, id, { user_id: ben.user.id });
    expect(local(accepted.event!.start_at)).toBe('3/18, 15:30');
    expect((accepted.event!.attendees as any[])[0]).toMatchObject({ rsvp: 'yes' });
    expect((accepted.event!.attendees as any[])[0].proposed_start).toBeUndefined();
  });

  it('time off: waits for the supervisor when the agency asks for approval, and lists the appointments in the way', async () => {
    await db.query(`update agency set settings = jsonb_set(settings, '{workforce}', '{"timeOffNeedsApproval": true}') where id = $1`, [ana.agency.id]);
    const [fresh] = await db.query<Ctx['agency']>(`select * from agency where id = $1`, [ana.agency.id]);
    const anaNow = { ...ana, agency: fresh! }; const adminNow = { ...admin, agency: fresh! };
    const off = await actions.createEvent(anaNow, { kind: 'out_of_office', all_day: true, start_date: '2027-03-24', end_date: '2027-03-24', time_off_type: 'personal' });
    expect(off.event).toMatchObject({ approval_status: 'pending' });
    expect((off.affected as any[]).map((e) => local(e.start_at))).toEqual(['3/24, 09:00']);
    // Until it is approved it does not block scheduling.
    expect((await queries.freeBusy(anaNow, { from: new Date(at(24, 0)), to: new Date(at(25, 0)), staffIds: [ana.user.id], resourceIds: [] })).staff[ana.user.id]!.out_of_office).toEqual([]);
    await expect(actions.decideTimeOff(anaNow, String(off.event!.id), { approve: true })).rejects.toThrow(/supervisor/);
    const decided = await actions.decideTimeOff(adminNow, String(off.event!.id), { approve: true, note: 'Enjoy' });
    expect(decided.event).toMatchObject({ approval_status: 'approved', approved_by: admin.user.id });
    expect((await queries.freeBusy(anaNow, { from: new Date(at(24, 0)), to: new Date(at(25, 0)), staffIds: [ana.user.id], resourceIds: [] })).staff[ana.user.id]!.out_of_office).toHaveLength(1);
    expect((await queries.pendingRequests(adminNow)).time_off).toHaveLength(0);
    // One record: the request on Staff > Time off follows the entry, through the decision, another day, a deletion and undo.
    const request = async () => (await db.query<{ status: string; type: string; day: string; note: string | null; by: string | null }>(`select status, type, start_date::text as day, decision_note as note, decided_by as by from o_time_off_request where agency_id = $1 and calendar_event_id = $2 and deleted_at is null`, [ana.agency.id, off.event!.id]))[0];
    expect(await request()).toMatchObject({ status: 'approved', type: 'personal', day: '2027-03-24', note: 'Enjoy', by: admin.user.id });
    await expect(actions.createEvent(anaNow, { kind: 'out_of_office', all_day: true, start_date: '2027-03-23', end_date: '2027-03-24' })).rejects.toThrow(/already covers/);
    await expect(actions.createEvent(anaNow, { kind: 'out_of_office', all_day: true, start_date: '2027-04-02', end_date: '2027-04-02', rrule: 'FREQ=WEEKLY' })).rejects.toThrow(/Time off can’t repeat/);
    const moved = await actions.updateEvent(anaNow, String(off.event!.id), { start_date: '2027-03-31', end_date: '2027-03-31', all_day: true }); expect(moved.event).toMatchObject({ approval_status: 'pending' }); expect(await request()).toMatchObject({ status: 'pending', day: '2027-03-31', note: null });
    const gone = await actions.deleteEvent(anaNow, String(off.event!.id)); expect(await request()).toMatchObject({ status: 'cancelled' }); await actions.undoAction(anaNow, String(gone.undo_id)); expect(await request()).toMatchObject({ status: 'pending' });
    await actions.deleteEvent(anaNow, String(off.event!.id));
  });

  it('a sick day blocks bookings at once, and the appointments on it become the supervisor’s task', async () => {
    await db.query(`update agency set settings = jsonb_set(settings, '{workforce}', '{"timeOffNeedsApproval": true}') where id = $1`, [ana.agency.id]); const [fresh] = await db.query<Ctx['agency']>(`select * from agency where id = $1`, [ana.agency.id]); const anaNow = { ...ana, agency: fresh! };
    const off = await actions.createEvent(anaNow, { kind: 'out_of_office', all_day: true, start_date: '2027-03-24', end_date: '2027-03-24', time_off_type: 'sick' }); expect(off.event).toMatchObject({ approval_status: 'pending' });
    expect((await queries.freeBusy(anaNow, { from: new Date(at(24, 0)), to: new Date(at(25, 0)), staffIds: [ana.user.id], resourceIds: [] })).staff[ana.user.id]!.out_of_office).toHaveLength(1);
    const task = async () => (await db.query<{ subject: string; status: string }>(`select subject, status from o_task where agency_id = $1 and source_key = $2 and deleted_at is null`, [ana.agency.id, `time_off:${off.event!.id}:visits`]))[0];
    // Why somebody is off is for them, their supervisor and staff managers: colleagues read only that they are off, whichever way they ask.
    const { getRecord, listRecords } = await import('../../src/platform/engine.js'); const id = String(off.event!.id); await db.query(`update o_calendar set shares = $3::jsonb where agency_id = $1 and id = $2`, [ana.agency.id, off.event!.calendar_id, JSON.stringify([{ user_id: ben.user.id, level: 'details' }])]);
    const seen = async (who: Ctx) => (await range(who, at(24, 0), at(25, 0), { calendarIds: [String(off.event!.calendar_id)] })).events.find((e) => e.id === id) as Record<string, unknown> | undefined;
    expect((await seen(anaNow))!.time_off_type).toBe('sick'); const forBen = await seen(ben); expect(forBen).toBeTruthy(); expect(JSON.stringify(forBen)).not.toMatch(/sick/i);
    const wide = { ...ben, role: { ...ben.role, record_access: 'all' as const } }; expect((await getRecord(wide, 'calendar_event', id)).time_off_type).toBeNull(); expect((await getRecord(admin, 'calendar_event', id)).time_off_type).toBe('sick');
    await expect(listRecords(ben, 'calendar_event', { filters: [{ field: 'time_off_type', op: 'eq', value: 'sick' }] })).rejects.toThrow(/cannot filter/); expect((await listRecords(ben, 'time_off_request', {})).total).toBe(0);
    expect(await task()).toMatchObject({ status: 'open', subject: expect.stringMatching(/^Reschedule an appointment: .+ is off$/) });
    await actions.deleteEvent(anaNow, String(off.event!.id)); expect(await task()).toMatchObject({ status: 'done' });
  });

  it('waitlist offer: the first member to accept gets the slot and the next one is told it is filled', async () => {
    const second = await make('member', { first_name: 'Zztest', last_name: 'Dogwood', date_of_birth: '1975-05-05', status: 'active', email: 'zztest.dogwood@example.test', ok_email: true });
    const entries = await db.query<{ id: string; member_id: string }>(`select id, member_id from o_waitlist_entry where agency_id = $1`, [ana.agency.id]);
    const other = await make('waitlist_entry', { member_id: second.id, appointment_type_id: typeId });
    setNow(at(9, 10)); // Tuesday morning, outside the first member's quiet hours
    const offered = await booking.offerSlot(ana, [entries[0]!.id, other.id], { start_at: at(11, 14), end_at: at(11, 15), staff_id: ana.user.id, appointment_type_id: typeId });
    // Each member is reached the way they allow: one by text, the other by email.
    expect(offered.results.map((r) => `${r.offered} ${r.channel}`).sort()).toEqual(['true email', 'true sms']);
    const tokens = await db.query<{ token: string; member_id: string }>(`select token, member_id from calendar_slot_offer where agency_id = $1`, [ana.agency.id]);
    const quick = tokens.find((t) => t.member_id === second.id)!.token;
    const slow = tokens.find((t) => t.member_id !== second.id)!.token;
    expect(await booking.publicOffer(quick)).toMatchObject({ status: 'offered', start: at(11, 14) });
    expect(await booking.publicAcceptOffer(quick, '203.0.113.20')).toMatchObject({ status: 'accepted' });
    expect(await booking.publicAcceptOffer(slow, '203.0.113.21')).toMatchObject({ status: 'filled' });
    const [booked] = await db.query<any>(`select e.status, e.member_id, e.staff_id, w.status as entry_status from o_waitlist_entry w join o_calendar_event e on e.id = w.booked_event_id where w.id = $1`, [other.id]);
    expect(booked).toMatchObject({ status: 'confirmed', member_id: second.id, staff_id: ana.user.id, entry_status: 'booked' });
    const [first] = await db.query<{ status: string }>(`select status from o_waitlist_entry where id = $1`, [entries[0]!.id]);
    expect(first!.status).toBe('waiting');
    const told = await db.query<{ body: string }>(`select body from outbox_message where agency_id = $1 and kind = 'member_slot_filled'`, [ana.agency.id]);
    expect(told).toHaveLength(1);
    expect(told[0]!.body).toContain('has been taken');
    setNow('2027-02-25T18:00:00Z');
  });

  it('outside calendar sync: takes outside events in as private busy time and sends appointments out without names', async () => {
    const sync = await import('../../src/modules/scheduling/sync/engine.js');
    const { encryptSecret } = await import('../../src/modules/scheduling/crypto.js');
    const sealed = encryptSecret(ben.agency.id, JSON.stringify({ access_token: 'zztest-access', refresh_token: 'zztest-refresh', expires_at: Date.now() + 10 * 365 * 86_400_000 }));
    expect(sealed).not.toContain('zztest-access');
    const benCalendar = (await access.ensurePersonalCalendar(ben)).id;
    const visit = await actions.createEvent(ben, { kind: 'appointment', title: 'Visit with Zztest Rivera', appointment_type_id: typeId, member_id: memberId, start_at: at(26, 9), end_at: at(26, 10) }, { override_reason: 'Test' });
    const [connection] = await db.query<any>(`insert into calendar_connection (agency_id, user_id, provider, account_email, tokens_enc, calendar_id, external_calendar_id) values ($1,$2,'google','ben@example.test',$3,$4,'primary') returning *`, [ben.agency.id, ben.user.id, sealed, benCalendar]);
    const sent: Array<{ op: string; id?: string; body?: any }> = [];
    let outside = [
      { id: 'g-dentist', etag: '"1"', status: 'confirmed' as const, title: 'Dentist', start: { dateTime: '2027-03-26T13:00:00-07:00', timeZone: LA }, end: { dateTime: '2027-03-26T14:00:00-07:00', timeZone: LA } },
      { id: 'g-trip', etag: '"1"', status: 'confirmed' as const, title: 'Trip', start: { date: '2027-03-27' }, end: { date: '2027-03-29' } },
      // The visit itself, which Ben was also invited to in the other calendar: it carries the calendar ID that the product gave it (SCHD-102).
      { id: 'g-invite', etag: '"1"', status: 'confirmed' as const, title: 'Zztest invite', uid: `${visit.event!.id}@supportsync`, start: { dateTime: at(26, 9), timeZone: LA }, end: { dateTime: at(26, 10), timeZone: LA } },
    ];
    const fakeAdapter = {
      provider: 'google' as const, configured: () => true, authUrl: () => '', exchangeCode: async () => { throw new Error('unused'); }, refresh: async (t: any) => t, listCalendars: async () => [],
      listChanges: async (_t: any, _c: string, cursor: string | null) => ({ events: outside as any[], cursor: cursor ? 'c2' : 'c1', fullResync: !cursor }),
      insert: async (_t: any, _c: string, body: any) => { sent.push({ op: 'insert', body }); return { id: `g-new-${sent.length}`, etag: '"1"', status: 'confirmed' as const }; },
      patch: async (_t: any, _c: string, id: string, body: any) => { sent.push({ op: 'patch', id, body }); return { id, etag: '"2"', status: 'confirmed' as const }; },
      remove: async (_t: any, _c: string, id: string) => { sent.push({ op: 'remove', id }); },
    };
    const first = await sync.syncConnection(connection, fakeAdapter);
    // Nothing but "Appointment" or "Busy", the time and a link back that needs a sign-in leaves the product by default:
    // no member, program or service name, and no meeting title either.
    expect(first).toMatchObject({ pulled: 2, pushed: 2, skipped: 1 });
    expect(sent.map((x) => x.body.title).sort()).toEqual(['Appointment', 'Busy']);
    const appointmentOut = sent.find((x) => x.body.title.startsWith('Appointment'))!;
    expect(appointmentOut.body).toMatchObject({ private: true, start: { dateTime: at(26, 9), timeZone: LA } });
    expect(appointmentOut.body.description).toMatch(/^Open in SupportSync \(sign-in needed\): https:\/\/app\.example\.test\/calendar\/day\/2027-03-26$/);
    expect(JSON.stringify(sent)).not.toMatch(/Care plan visit|Ben training/);
    expect(JSON.stringify(sent)).not.toContain('Rivera');
    // Ana sees Ben's outside entries only as busy time; Ben sees them in full.
    const anaView = (await range(ana, at(26, 0), at(29, 0), { calendarIds: [benCalendar] })).events;
    expect(anaView.map((e) => `${e.title} ${e.all_day}`)).toEqual(['Visit with Zztest Rivera false', 'Busy (outside calendar) false', 'Busy (outside calendar) true']);
    // Cara shares the calendar but the member is not on her caseload: the appointment is only "Busy" to her, with no name or place.
    const caraView = (await range(cara, at(26, 0), at(29, 0), { calendarIds: [benCalendar] })).events;
    expect(caraView.map((e) => e.title)).toEqual(['Busy', 'Busy (outside calendar)', 'Busy (outside calendar)']);
    expect(JSON.stringify(caraView)).not.toMatch(/Rivera|member_id/);
    const trip = (await range(ben, at(27, 0), at(29, 0), { calendarIds: [benCalendar] })).events[0]!;
    expect(trip).toMatchObject({ title: 'Trip', all_day: true, start_date: '2027-03-27', end_date: '2027-03-28', external_source: 'google', visibility: 'private' });
    // A second run with nothing new does nothing; then an outside delete and a local move flow through.
    const [again] = await db.query<any>(`select * from calendar_connection where id = $1`, [connection.id]);
    expect(again.sync_cursor).toBe('c1');
    outside = [];
    expect(await sync.syncConnection(again, fakeAdapter)).toMatchObject({ pulled: 0, pushed: 0, removed: 0 });
    // Something saved the entries again later, with nothing the outside calendar shows. They are not sent a second time; a changed time is, also right after a run.
    await db.query(`update o_calendar_event set updated_at = updated_at + interval '5 seconds' where calendar_id = $1`, [benCalendar]); expect(await sync.syncConnection(again, fakeAdapter)).toMatchObject({ pulled: 0, pushed: 0, removed: 0 });
    outside = [{ id: 'g-dentist', etag: '"2"', status: 'cancelled' as any, title: '', start: undefined as any, end: undefined as any }];
    setNow('2027-02-25T18:05:00Z');
    await actions.updateEvent(ben, String(visit.event!.id), { start_at: at(26, 10), end_at: at(26, 11) });
    const third = await sync.syncConnection(again, fakeAdapter);
    expect(third).toMatchObject({ removed: 1, pushed: 1 });
    expect(sent.filter((x) => x.op === 'patch')).toEqual([expect.objectContaining({ id: expect.stringMatching(/^g-new-/), body: expect.objectContaining({ start: { dateTime: at(26, 10), timeZone: LA } }) })]);
    expect((await range(ben, at(26, 12), at(26, 15), { calendarIds: [benCalendar] })).events).toHaveLength(0);
    setNow('2027-02-25T18:00:00Z');
  });

  it('deletes one occurrence, this-and-following, and duplicates an entry', async () => {
    const series = await actions.createEvent(ben, { kind: 'event', title: 'Supervision', start_at: at(1, 15, 0, 4), end_at: at(1, 16, 0, 4), rrule: 'FREQ=WEEKLY;COUNT=6' });
    const id = String(series.event!.id);
    const list = async () => (await range(ben, at(1, 0, 0, 4), at(30, 0, 0, 5), { calendarIds: [String(series.event!.calendar_id)] })).events.filter((e) => e.title === 'Supervision').map((e) => local(e.start_at));
    expect(await list()).toEqual(['4/1, 15:00', '4/8, 15:00', '4/15, 15:00', '4/22, 15:00', '4/29, 15:00', '5/6, 15:00']);
    await actions.deleteEvent(ben, id, { scope: 'this', occurrence: '20270408T150000' });
    expect(await list()).toEqual(['4/1, 15:00', '4/15, 15:00', '4/22, 15:00', '4/29, 15:00', '5/6, 15:00']);
    const cut = await actions.deleteEvent(ben, id, { scope: 'following', occurrence: '20270422T150000' });
    expect(await list()).toEqual(['4/1, 15:00', '4/15, 15:00']);
    await actions.undoAction(ben, cut.undo_id!);
    expect(await list()).toEqual(['4/1, 15:00', '4/15, 15:00', '4/22, 15:00', '4/29, 15:00', '5/6, 15:00']);
    const copy = await actions.duplicateEvent(ben, id, { occurrence: '20270415T150000', start_at: at(16, 10, 0, 4) });
    expect(copy.event).toMatchObject({ title: 'Supervision', is_recurring: false });
    expect(local(copy.event!.end_at)).toBe('4/16, 11:00');
    const trashed = await queries.trash(ben);
    expect(trashed.map((e) => e.title)).not.toContain('Supervision'); // nothing of the series is in the trash after the undo
  });
  it('keeps a member\'s details inside the agency: invitations, conflict messages, and links after a person is deactivated', async () => {
    // An outside guest on a member's appointment is told "Appointment" and the time, nothing else.
    const made = await actions.createEvent(ana, { kind: 'appointment', title: 'Housing review with landlord', member_id: memberId, start_at: at(30, 9), end_at: at(30, 10), description: '<p>Bring the lease and the notice.</p>',
      attendees: [{ type: 'guest', email: 'landlord@example.test', name: 'Lee Landlord' }, { user_id: ben.user.id }] }, { override_reason: 'Test' });
    const row = (await db.query<any>(`select * from o_calendar_event where id = $1`, [made.event!.id]))[0];
    await db.query(`delete from outbox_message where agency_id = $1`, [ana.agency.id]);
    await notify.emailGuests(ana.agency, ana.user, row, 'invited', 'See you there, and bring Zztest\'s lease.');
    const mail = await db.query<{ to: string; subject: string; body: string; attachments: Array<{ content: string }> }>(`select "to", subject, body, attachments from outbox_message where agency_id = $1 order by "to"`, [ana.agency.id]);
    const outside = mail.find((m) => m.to === 'landlord@example.test')!; const inside = mail.find((m) => m.to !== 'landlord@example.test')!;
    expect(outside.subject).toMatch(/^Invitation: Appointment \(/);
    expect(`${outside.subject} ${outside.body} ${outside.attachments[0]!.content}`).not.toMatch(/Housing|Rivera|lease|notice|Ben Cho|See you there/);
    expect(outside.attachments[0]!.content).toContain('SUMMARY:Appointment');
    // The email to a colleague leaves the product too: the kind of entry, the time and the link that opens the rest.
    expect(inside.subject).toMatch(/^Invitation: Appointment \(/); expect(inside.body).toContain('/calendar?date=');
    expect(`${inside.subject} ${inside.body} ${inside.attachments[0]!.content}`).not.toMatch(/Housing|Rivera|lease|notice|Landlord|See you there/);
    // A meeting with no member keeps its title for outside guests.
    const meeting = await actions.createEvent(ana, { kind: 'event', title: 'Partner agencies roundtable', start_at: at(30, 13), end_at: at(30, 14), show_as: 'free', attendees: [{ type: 'guest', email: 'partner@example.test' }] });
    await db.query(`delete from outbox_message where agency_id = $1`, [ana.agency.id]);
    await notify.emailGuests(ana.agency, ana.user, (await db.query<any>(`select * from o_calendar_event where id = $1`, [meeting.event!.id]))[0], 'invited');
    expect((await db.query<{ subject: string }>(`select subject from outbox_message where agency_id = $1`, [ana.agency.id]))[0]!.subject).toContain('Partner agencies roundtable');

    // A conflict with someone's private entry says the time is taken, not what by; the owner still sees the title.
    await actions.createEvent(ben, { kind: 'event', title: 'ZZTEST doctor appointment', start_at: at(31, 9), end_at: at(31, 10), visibility: 'private' });
    const clash = { kind: 'event', title: 'Team huddle', start_at: at(31, 9, 30), end_at: at(31, 10), attendees: [{ user_id: ben.user.id }] };
    const forAna = await actions.createEvent(ana, clash).catch((e) => e);
    expect(JSON.stringify(forAna.warnings)).toMatch(/Busy/);
    expect(JSON.stringify(forAna.warnings)).not.toMatch(/doctor/);
    const forBen = await actions.createEvent(ben, { ...clash, attendees: [] }).catch((e) => e);
    expect(JSON.stringify(forBen.warnings)).toMatch(/ZZTEST doctor appointment/);

    // Deactivating a person ends their outside connections and turns off their calendars' published links.
    const benCalendar = (await access.ensurePersonalCalendar(ben)).id;
    const { feed_url } = await interop.resetFeedToken(ben, benCalendar);
    const token = feed_url!.split('/').pop()!.replace('.ics', '');
    expect(await interop.feedIcs(token)).toBeTruthy();
    const ended = await interop.revokeCalendarAccessOf(ben.agency.id, ben.user.id, { id: admin.user.id, name: admin.user.name });
    expect(ended.links).toBe(1);
    expect(await interop.feedIcs(token)).toBeNull();
    expect(await db.query(`select 1 from calendar_connection where agency_id = $1 and user_id = $2`, [ben.agency.id, ben.user.id])).toHaveLength(0);
  });
  it('brings the member\'s chart to the appointment: interpreter, ride, coverage and telehealth consent', async () => {
    const maria = await make('member', { first_name: 'Zztest', last_name: 'Maria', date_of_birth: '1970-02-02', status: 'active', spoken_language: 'spanish', interpreter_needed: true, care_manager_id: ana.user.id });
    const visitType = (await make('appointment_type', { online_bookable: true, name: 'Field visit', default_duration: 30, interpreter_task: true, ride_task: true, telehealth_allowed: true })).id;
    const booked = await actions.createEvent(ana, { kind: 'appointment', appointment_type_id: visitType, member_id: maria.id, start_at: at(12, 9, 0, 4), end_at: at(12, 9, 30, 4), transportation_needed: true, location_type: 'telehealth' }, { override_reason: 'Test' });
    // The interpreter need and language came from the chart; both tasks were made once, for the person who booked.
    expect(booked.event).toMatchObject({ interpreter_needed: true, language: 'spanish', transportation_needed: true });
    expect(booked.tasks).toEqual(['Arrange an interpreter', 'Request a ride']);
    const tasks = await db.query<{ subject: string; assignee_id: string; member_id: string }>(`select subject, assignee_id, member_id from o_task where agency_id = $1 and source_key in ($2, $3) order by subject`, [ana.agency.id, `interpreter:${booked.event!.id}`, `ride:${booked.event!.id}`]);
    expect(tasks.map((t) => t.subject)).toEqual([expect.stringMatching(/^Arrange an interpreter \(Spanish\) for the appointment on /), expect.stringMatching(/^Request a ride for the appointment on /)]);
    expect(tasks.every((t) => t.assignee_id === ana.user.id && t.member_id === maria.id)).toBe(true);
    // A type that does not ask for them makes none.
    const plain = await actions.createEvent(ana, { kind: 'appointment', appointment_type_id: typeId, member_id: maria.id, start_at: at(13, 9, 0, 4), end_at: at(13, 10, 0, 4), transportation_needed: true }, { override_reason: 'Test' });
    expect(plain.tasks).toBeUndefined();
    // The appointment shows coverage as last checked and that no consent for video is on file.
    const detail = await queries.getEvent(admin, String(booked.event!.id));
    expect(detail.care).toMatchObject({ coverage: { checked_at: null }, consent: { type: 'telehealth_video', on_file: false } });
    // (The consent's own save rules are tested with consents; here it is put on file directly.)
    await engine.createRecord(admin, 'consent', { member_id: maria.id, type: 'telehealth_video', method: 'written', signed_on: '2027-02-20', signers: ['member'], signer_name: 'Zztest Maria' }, { system: true, skipHooks: true });
    expect((await queries.getEvent(admin, String(booked.event!.id))).care!.consent).toEqual({ type: 'telehealth_video', on_file: true });
    // A colleague who may not see this member gets none of it.
    expect((await queries.getEvent(cara, String(booked.event!.id))).care).toBeNull();
  });
  it('lists the dates of a repeating entry that differ from its pattern', async () => {
    const made = await actions.createEvent(ana, { kind: 'event', title: 'ZZTEST weekly huddle', start_at: at(3, 8, 0, 5), end_at: at(3, 8, 30, 5), rrule: 'FREQ=WEEKLY;COUNT=6', show_as: 'free' });
    const id = String(made.event!.id);
    await actions.updateEvent(ana, id, { start_at: at(11, 10, 0, 5), end_at: at(11, 10, 30, 5) }, { scope: 'this', occurrence: '20270510T080000' });
    await actions.deleteEvent(ana, id, { scope: 'this', occurrence: '20270517T080000' });
    const detail = await queries.getEvent(ana, id);
    expect(detail.series!.exceptions!.map((x) => `${x.occurrence} ${x.kind}`)).toEqual(['20270510T080000 moved', '20270517T080000 removed']);
    expect(detail.series!.exceptions![0]).toMatchObject({ start_at: at(11, 10, 0, 5) });
    // The same list is reached from any date of the series.
    expect((await queries.getEvent(ana, id, '20270524T080000')).series!.exceptions).toHaveLength(2);
  });
  it('reminders follow the member\'s choices, and a reply of 1 or 2 by text is acted on', async () => {
    const lena = await make('member', { first_name: 'Zztest', last_name: 'Lena', date_of_birth: '1988-08-08', status: 'active', phone: '805-555-0177', email: 'zztest.lena@example.test', ok_text: true, ok_email: true, care_manager_id: ana.user.id });
    setNow('2027-06-01T16:00:00Z');
    const booked = await actions.createEvent(ana, { kind: 'appointment', title: 'Visit', member_id: lena.id, start_at: '2027-06-03T17:00:00Z', end_at: '2027-06-03T18:00:00Z', reminders: [{ minutes: 2880, channel: 'sms', audience: 'member' }], use_default_reminders: false }, { override_reason: 'Test' });
    const id = String(booked.event!.id);
    const row = async () => (await db.query<any>(`select * from o_calendar_event where id = $1`, [id]))[0];
    // The member prefers email: the text reminder goes by email instead.
    await db.query(`update o_member set reminder_channel = 'email' where id = $1`, [lena.id]);
    expect(await notify.messageMember(ana.agency, await row(), lena.id, 'reminder', { channel: 'sms' })).toMatchObject({ queued: true, channel: 'email' });
    // A member who asked for no reminders gets none.
    await db.query(`update o_member set reminders_exempt = true where id = $1`, [lena.id]);
    expect(await notify.messageMember(ana.agency, await row(), lena.id, 'reminder', { channel: 'sms' })).toEqual({ queued: false, reason: 'exempt' });
    await db.query(`update o_member set reminders_exempt = false, reminder_channel = null where id = $1`, [lena.id]);

    // The automatic run sends the reminder; then the member replies by text.
    setNow('2027-06-01T17:05:00Z');
    expect((await jobs.runRemindersFor(ana.agency)).queued).toBeGreaterThan(0);
    // A reply counts only for a reminder that really left.
    expect(await booking.memberTextReply(ana.agency, '+18055550177', 'change')).toBeNull();
    await db.query(`update outbox_message set status = 'delivered', sent_at = $2 where agency_id = $1 and member_id = $3 and kind = 'member_reminder'`, [ana.agency.id, new Date('2027-06-01T17:05:00Z'), lena.id]);
    // Reply 2: nothing changes on the calendar; exactly one task for staff, however many times it is sent.
    expect(await booking.memberTextReply(ana.agency, '+18055550177', 'change')).toMatchObject({ text: 'Your care team will contact you to change it. Reply STOP to opt out.', memberId: lena.id });
    await booking.memberTextReply(ana.agency, '+18055550177', 'change');
    expect(await db.query(`select 1 from o_task where agency_id = $1 and source_key = $2`, [ana.agency.id, `sms_change:${id}`])).toHaveLength(1);
    expect((await row()).status).toBe('scheduled');
    // Reply 1: confirmed, and said so in the member's language.
    await db.query(`update o_member set written_language = 'es' where id = $1`, [lena.id]);
    expect(await booking.memberTextReply(ana.agency, '+18055550177', 'confirm')).toMatchObject({ text: 'Gracias. Su cita está confirmada. Responda STOP para no recibir más mensajes.' });
    await db.query(`update o_member set written_language = null where id = $1`, [lena.id]);
    expect(await row()).toMatchObject({ status: 'confirmed', confirmed_via: 'sms' });
    expect(await booking.memberTextReply(ana.agency, '+18055550177', 'confirm')).toMatchObject({ text: 'Thank you. Your appointment is already confirmed. Reply STOP to opt out.' });
    // A member who was not reminded of anything: no guess is made.
    expect(await booking.memberTextReply(ana.agency, '+18055550999', 'confirm')).toBeNull();
    setNow('2027-02-25T18:00:00Z');
  });

  it('locks an appointment once it is checked in, refuses a booking the agency blocks, and checks credentials where they are kept', async () => {
    // Other warnings on these dates (hours, limits) are not what this test is about: they are accepted with a reason.
    const boss = { ...ana, can: () => true };
    const why = { override_reason: 'ZZTEST setup' };
    const codes = (e: { warnings?: Array<{ code: string; blocking?: boolean }> }) => (e.warnings ?? []).filter((w) => w.code === 'credential').map((w) => [w.code, w.blocking ?? false]);
    const made = await actions.createEvent(boss, { title: 'ZZTEST locked visit', kind: 'appointment', start_at: at(29, 9), end_at: at(29, 10), member_id: memberId }, why);
    const id = String(made.event!.id);
    await actions.changeStatus(ana, id, 'check_in');
    await expect(actions.updateEvent(ana, id, { start_at: at(29, 11), end_at: at(29, 12) })).rejects.toThrow(/Change its status before moving or reassigning/);
    await expect(actions.deleteEvent(ana, id)).rejects.toThrow(/Change its status before deleting it/);
    // What does not move it can still be changed.
    expect((await actions.updateEvent(ana, id, { description: 'ZZTEST brought the forms' })).event).toMatchObject({ status: 'checked_in' });
    // Credentials: nobody is judged until the agency keeps theirs. An expired one then warns, and blocks where the agency says so.
    const visit = { title: 'ZZTEST credential visit', kind: 'appointment', start_at: at(30, 9), end_at: at(30, 10), member_id: memberId };
    const first = await actions.createEvent(boss, visit, why);
    expect(codes(first)).toEqual([]);
    await actions.deleteEvent(boss, String(first.event!.id));
    await engine.createRecord(admin, 'staff_credential', { subject: 'staff', user_id: ana.user.id, type: 'professional_license', name: 'ZZTEST license', issue_date: '2020-01-01', expiry_date: '2027-01-31', verification_status: 'verified' }, { system: true });
    const warned = await actions.createEvent(ana, visit).catch((e) => e);
    expect(codes(warned)).toEqual([['credential', false]]);
    await db.query(`update agency set settings = jsonb_set(settings, '{scheduling}', coalesce(settings->'scheduling', '{}'::jsonb) || '{"credential_rule":"block"}'::jsonb) where id = $1`, [ana.agency.id]);
    const strict = { ...ana, agency: (await db.query<typeof ana.agency>(`select * from agency where id = $1`, [ana.agency.id]))[0]!, can: () => true };
    const refused = await actions.createEvent(strict, visit, { override_reason: 'ZZTEST please' }).catch((e) => e);
    expect(refused).toBeInstanceOf(actions.ScheduleConflict);
    expect(codes(refused)).toEqual([['credential', true]]);
    await db.query(`update o_staff_credential set expiry_date = '2029-12-31' where agency_id = $1 and user_id = $2`, [ana.agency.id, ana.user.id]);
    expect(codes(await actions.createEvent(strict, visit, why))).toEqual([]);
    // A service outside what the agency lists for the license level warns, by the code of the visit.
    const { saveWorkforceSettings } = await import('../../src/modules/workforce/settings.js'); await db.query(`update o_staff_credential set license_type = 'lvn', license_standing = 'licensed' where agency_id = $1 and user_id = $2`, [ana.agency.id, ana.user.id]); await saveWorkforceSettings(ana.agency.id, { scope: { lvn: ['99211'] } });
    expect(codes(await actions.createEvent(strict, { ...visit, start_at: at(31, 9), end_at: at(31, 10), service_code: '90837' }).catch((e) => e))).toEqual([['credential', false]]);
    expect(codes(await actions.createEvent(strict, { ...visit, start_at: at(31, 9), end_at: at(31, 10), service_code: '99211' }).catch((e) => e))).toEqual([]);
  });
});
