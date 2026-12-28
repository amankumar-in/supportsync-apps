// Schedule sets, import and export, templates, series checks, open slots, search scope and the separate rights. Every person is fictional.
import { afterAll, beforeAll, beforeEach, describe, expect, it, } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';

const url = process.env.TEST_DATABASE_URL;
const LA = 'America/Los_Angeles';

describe.skipIf(!url)('calendar tools', () => {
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
    const slug = `zztest-tools-${Date.now()}`;
    const agency = await createAgency({ name: 'ZZTEST Tools Agency', slug, timezone: LA });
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

  const set = async (values: Record<string, unknown>) => { const s = { ...(admin.agency.settings.scheduling as object ?? {}), ...values }; for (const c of [admin, ana, ben]) c.agency.settings = { ...c.agency.settings, scheduling: s }; await db.query(`update agency set settings = $2 where id = $1`, [admin.agency.id, JSON.stringify(admin.agency.settings)]); };
  const event = async (id: string) => (await db.query<any>(`select * from o_calendar_event where id = $1`, [id]))[0];
  it('shares a schedule set with the agency only for people who manage others', async () => {
    await expect(run(ana, 'save_schedule_set', { name: 'Front office', staff_ids: [ana.user.id], shared_with: 'agency' })).rejects.toThrow('manage');
    await expect(run(ana, 'save_schedule_set', { name: 'Empty', staff_ids: [] })).rejects.toMatchObject({ fields: [{ path: 'staff_ids' }] });
    const own = await run(ana, 'save_schedule_set', { name: 'Mine', staff_ids: [ana.user.id, ben.user.id] }); await run(admin, 'save_schedule_set', { name: 'ECM team', staff_ids: [ana.user.id], shared_with: 'agency' });
    const names = async (c: Ctx) => (await run(c, 'list_schedule_sets')).sets.map((s: any) => [s.name, s.can_edit]);
    expect(await names(ana)).toEqual([['ECM team', false], ['Mine', true]]); expect(await names(ben)).toEqual([['ECM team', false]]);
    await expect(run(ben, 'delete_schedule_set', { id: own.set.id })).rejects.toThrow(); await run(ana, 'delete_schedule_set', { id: own.set.id }); expect(await names(ana)).toHaveLength(1);
  });

  it('shows colleagues’ appointments only as busy to a role without the right to see their details (SCHD-248)', async () => {
    const access = await import('../../src/modules/scheduling/access.js');
    const cal = await access.ensurePersonalCalendar(ana);
    expect(access.calendarLevel(ben, cal)).toBe('details');
    const without = new Set([...ben.permissions!].filter((p) => p !== 'scheduling.view_others'));
    const limited = { ...ben, can: (p: string) => without.has(p), permissions: without } as Ctx;
    expect(access.calendarLevel(limited, cal)).toBe('free_busy');
    expect(access.calendarLevel(ana, cal)).toBe('manage');
  });

  it('previews a spreadsheet, says what is wrong with a row, and updates on a second import', async () => {
    const cal = (await make('calendar', { name: 'ZZTEST Import', type: 'team', owner_id: ana.user.id, agency_access: 'edit' })).id;
    const text = 'Subject,Start Date,Start Time,End Date,End Time,All Day Event,Location\r\nStaff meeting,5/10/2027,9:00 AM,5/10/2027,10:30 AM,False,"Room 1, upstairs"\r\nOffice closed,2027-05-31,,2027-05-31,,True,\r\nBad one,13/40/2027,9:00 AM,,,,\r\nBackwards,5/11/2027,2:00 PM,5/11/2027,1:00 PM,,\r\n';
    const seen = await run(ana, 'preview_calendar_import', { calendar_id: cal, file_type: 'csv', text });
    expect(seen).toMatchObject({ total: 4, new: 2, update: 0, problem_count: 2 }); expect(seen.problems.map((x: any) => [x.line, x.problem])).toEqual([[4, 'Start Date "13/40/2027" is not a date.'], [5, 'End must be after start.']]);
    expect(seen.first[0].start_at).toBe(at(10, 9)); expect(await db.query(`select 1 from o_calendar_event where calendar_id = $1`, [cal])).toHaveLength(0);
    expect(await run(ana, 'import_calendar_entries', { calendar_id: cal, file_type: 'csv', text })).toMatchObject({ created: 2, updated: 0, skipped: 2 });
    expect(await run(ana, 'import_calendar_entries', { calendar_id: cal, file_type: 'csv', text })).toMatchObject({ created: 0, updated: 2 });
    await expect(run(ana, 'preview_calendar_import', { calendar_id: cal, file_type: 'csv', text: 'a,b\n1,2' })).rejects.toThrow('first row');
    // Times only, unless someone allowed to export asks for details and says why.
    const plain = await run(ana, 'export_calendar', { calendar_id: cal }); expect(plain.entries).toBe(2); expect(plain.ics).not.toContain('Staff meeting');
    await expect(run(ana, 'export_calendar', { calendar_id: cal, details: true, reason: 'Test' })).rejects.toThrow('role');
    await expect(run(admin, 'export_calendar', { calendar_id: cal, details: true })).rejects.toMatchObject({ fields: [{ path: 'reason' }] });
    expect((await run(admin, 'export_calendar', { calendar_id: cal, details: true, reason: 'Moving offices', from: '2027-05-10', to: '2027-05-10' })).ics).toContain('Staff meeting');
  });

  it('says how many visits of a series fit the authorization, and what happens without a 31st', async () => {
    const who = await member('Aspen'); const payer = (await make('payer', { name: 'ZZTEST Plan', type: 'medi_cal_mcp' })).id;
    const auth = (await make('authorization', { member_id: who, payer_id: payer, status: 'approved', start_date: '2027-05-01', end_date: '2027-06-30', units_authorized: 5, units_used_prior: 1 })).id;
    await visit(6, 9, who, { authorization_id: auth });
    const check = (rrule: string, more = {}) => run(ana, 'check_series', { rrule, start_at: at(10, 9), end_at: at(10, 10), ...more });
    expect((await check('FREQ=WEEKLY;COUNT=12', { authorization_id: auth })).fit).toMatchObject({ visits: 3, last_day: '2027-05-24', stopped_by: 'units' });
    expect((await check('FREQ=WEEKLY;COUNT=2', { authorization_id: auth })).fit).toMatchObject({ visits: 2, stopped_by: null });
    expect((await check('FREQ=MONTHLY;BYMONTHDAY=31;COUNT=4')).skipped).toBe('Months without day 31 are skipped.'); expect((await check('FREQ=MONTHLY;BYMONTHDAY=15;COUNT=4')).skipped).toBeNull();
    expect((await run(ana, 'check_series', { rrule: 'FREQ=MONTHLY;COUNT=4', start_at: at(31, 9), end_at: at(31, 10) })).skipped).toBe('Months without day 31 are skipped.');
    const { expand } = await import('../../src/modules/scheduling/rrule.js');
    expect(expand({ rrule: 'FREQ=MONTHLY;BYMONTHDAY=31;COUNT=3', dtstart: { y: 2027, m: 5, d: 31, h: 9, mi: 0, s: 0 }, tz: LA }).map((o) => o.key.slice(0, 8))).toEqual(['20270531', '20270731', '20270831']);
  });

  it('draws open slots one after another inside working hours', async () => {
    await make('staff_availability', { name: 'Hours', staff_id: ben.user.id, hours: { mon: [{ start: '09:00', end: '12:00' }] }, time_zone: LA });
    await visit(10, 10, await member('Beech', { care_manager_id: ben.user.id }), {}, ben);
    const open = await run(ben, 'find_open_times', { staff_ids: [ben.user.id], from: '2027-05-10', days: 1, every: true, back_to_back: true, duration_minutes: 60 });
    expect(open.staff[0].slots.map((s: any) => s.start_at)).toEqual([at(10, 9), at(10, 11)]);
  });

  it('saves working-hours templates only for people who manage others', async () => {
    await expect(run(ana, 'save_hours_template', { name: 'Clinic', hours: { mon: [{ start: '08:00', end: '12:00' }] } })).rejects.toThrow('manage');
    const made = await run(admin, 'save_hours_template', { name: 'Clinic', hours: { mon: [{ start: '08:00', end: '12:00', site_id: null }] } });
    await expect(run(admin, 'save_hours_template', { name: 'Clinic', hours: { mon: [{ start: '12:00', end: '08:00' }] } })).rejects.toMatchObject({ fields: [{ path: 'hours' }] });
    await run(admin, 'delete_hours_template', { id: made.template.id }); await expect(run(admin, 'delete_hours_template', { id: made.template.id })).rejects.toThrow();
  });

  it('finds only one’s own appointments in a search, unless the agency opens it', async () => {
    const who = await member('Cypress'); const id = await visit(12, 9, who, { staff_id: ben.user.id }, admin);
    const found = async (c: Ctx) => (await run(c, 'search_calendar', { member_id: who })).events.map((e: any) => e.id);
    expect(await found(ben)).toEqual([id]); expect(await found(ana)).toEqual([]); expect(await found(admin)).toEqual([id]);
    await set({ search_scope: 'agency' }); expect(await found(ana)).toEqual([id]); await set({ search_scope: 'own' });
  });

  it('compares booked with available hours: time off and holidays off, two at once count once, repeats by date', async () => {
    const kai = await member('Booked', { owner_id: ben.user.id, care_manager_id: ben.user.id }); const { bookedTime } = await import('../../src/modules/scheduling/booked-time.js'); const week = { from: '2027-05-17', to: '2027-05-21' }; const of = async (ctx: Ctx, who = ben) => (await bookedTime(ctx, week)).rows.find((r) => r.user_id === who.user.id)!;
    const before = await of(admin); const works = before.working; expect(works === null || works > 0).toBe(true); expect(before).toMatchObject({ booked: 0, appointments: 0 });
    await visit(17, 9, kai, { staff_id: ben.user.id }, admin); await visit(17, 9, kai, { end_at: at(17, 11),  staff_id: ben.user.id }, admin); await visit(18, 9, kai, { rrule: 'FREQ=DAILY;COUNT=3',  staff_id: ben.user.id }, admin); const gone = await visit(20, 14, kai, { staff_id: ben.user.id }, admin); await db.query(`update o_calendar_event set status = 'cancelled_by_member' where id = $1`, [gone]);
    const row = await of(admin); expect(row).toMatchObject({ booked: 5, appointments: 5, canceled: 1 });
    const two = await bookedTime(admin, { from: '2027-05-17', to: '2027-05-25' }); expect(two.weeks).toEqual(['2027-05-17', '2027-05-24']); expect(two.rows.find((r) => r.user_id === ben.user.id)!.weeks).toEqual([5, 0]); expect(two.total.weeks[0]).toBeGreaterThanOrEqual(5);
    if (row.available) { expect(row.share).toBe(Math.round((5 / row.available) * 1000) / 10); await actions.createEvent(admin, { kind: 'out_of_office', title: 'Sick', time_off_type: 'sick', start_at: at(17, 0), end_at: at(22, 0), staff_id: ben.user.id }, { override_reason: 'Test' }); const off = await of(admin); expect(off.away).toBeGreaterThan(0); expect(off.available).toBe(Math.round((off.working! - off.away!) * 100) / 100); }
    // An all-day appointment books the working hours of that day, never 24.
    const had = await of(admin); await actions.createEvent(admin, { kind: 'appointment', member_id: kai, staff_id: ben.user.id, all_day: true, start_date: '2027-05-21', end_date: '2027-05-21' }, { override_reason: 'Test' }); const full = await of(admin);
    expect(full.appointments).toBe(had.appointments + 1); expect(full.booked - had.booked).toBeLessThanOrEqual(works === null ? 0 : 12);
    await db.query(`delete from o_calendar_event where agency_id = $1 and (member_id = $2 or kind = 'out_of_office' and staff_id = $3)`, [admin.agency.id, kai, ben.user.id]);
    // Somebody who neither schedules nor manages staff sees their own time only.
    const plain = { ...ana, can: (p: string) => !['scheduling.manage_others', 'workforce.manage', 'workforce.hr'].includes(p) && ana.can(p) } as Ctx; expect((await bookedTime(plain, week)).rows.map((r) => r.user_id)).toEqual([ana.user.id]);
  });
  it('shows on Home what waits for this person: visits without a note, notes to co-sign, messages, approvals', async () => {
    const { waitingWork } = await import('../../src/modules/home/waiting.js'); const n = async (ctx: Ctx, key: string) => (await waitingWork(ctx)).find((l) => l.key === key)?.count; const was = await n(ana, 'visits'); expect(was).toBeTypeOf('number');
    const kay = await member('Waits'); const done = await visit(18, 9, kay); await db.query(`update o_calendar_event set status = 'completed' where id = $1`, [done]); setNow('2027-05-31T17:00:00Z'); expect(await n(ana, 'visits')).toBe(was! + 1); expect(await n(ben, 'visits')).toBe(0);
    // A note waits for the person it names, for nobody else, and never for its author.
    const note = async (author: Ctx, more: Record<string, unknown> = {}) => make('note', { member_id: kay, type: 'care_coordination', service_date: '2027-05-18', status: 'pending_cosign', author_id: author.user.id, ...more }); const before = (await n(admin, 'cosign'))!;
    await note(ana); await note(ana, { cosigner_id: ben.user.id }); await note(admin); expect(await n(admin, 'cosign')).toBe(before + 1); expect(await n(ana, 'cosign')).toBeUndefined();
    for (const key of ['approvals', 'sign', 'messages', 'booking', 'filing']) expect([key, await n(admin, key)]).toEqual([key, 0]);
    await db.query(`delete from o_calendar_event where id = $1`, [done]);
  });
  it('asks for its own right to move and to cancel an appointment', async () => {
    const id = await visit(13, 9, await member('Dogwood2')); const without = (key: string) => ({ ...ana, can: (p: string) => p !== key && ana.can(p) }) as Ctx;
    await expect(actions.cancelEvent(without('scheduling.cancel'), id, { reason: 'member_request' })).rejects.toThrow('cancel appointments');
    await expect(actions.rescheduleEvent(without('scheduling.reschedule'), id, { start_at: at(13, 14) })).rejects.toThrow('move appointments');
    await expect(actions.updateEvent(without('scheduling.reschedule'), id, { start_at: at(13, 14), end_at: at(13, 15) })).rejects.toThrow('move appointments');
    await actions.updateEvent(without('scheduling.reschedule'), id, { location_notes: 'Side door' });
  });

  it('lets a guest invite others only when the organizer left it open', async () => {
    const ev = async (invite: boolean) => String((await actions.createEvent(admin, { kind: 'event', title: 'Planning', start_at: at(14, 9), end_at: at(14, 10), attendees: [{ type: 'staff', user_id: ana.user.id }], guest_permissions: { modify: false, invite, see_guests: true } }, { override_reason: 'Test' })).event!.id);
    const open = await ev(true); await run(ana, 'invite_guests', { event_id: open, user_ids: [ben.user.id] }); expect((await event(open)).attendees.map((a: any) => a.user_id)).toEqual([ana.user.id, ben.user.id]);
    await expect(run(ana, 'invite_guests', { event_id: await ev(false), user_ids: [ben.user.id] })).rejects.toThrow('not change');
  });

  it('waits for the agency’s contact hours when a member set none, and tells members per appointment type', async () => {
    const quiet = (await make('appointment_type', { name: 'Quiet visit', member_messages: 'off' })).id; const loud = (await make('appointment_type', { name: 'Loud visit', member_messages: 'on' })).id;
    const book = async (d: number, type: string) => { const who = await member(`Elder${d}`); await actions.createEvent(ana, { kind: 'appointment', member_id: who, appointment_type_id: type, start_at: at(d, 9), end_at: at(d, 10), staff_id: ana.user.id }, { override_reason: 'Test', notify: true }); return outbox(who); };
    expect(await book(18, quiet)).toHaveLength(0); expect(await book(19, loud)).toHaveLength(1);
    setNow(at(4, 21)); const [late] = await book(20, loud); expect(new Date(late.send_after).toISOString()).toBe(at(5, 9));
  });
});
