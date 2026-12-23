// Video visits against a real database and a real live-room connection: one visit per appointment, the join window,
// the waiting room, admit and remove, lock and passcode, guest links, coming back after a drop, the start-of-visit
// checks, the outcome and the log. Everyone here is fictional.
//   TEST_DATABASE_URL=postgres://localhost:5432/supportsync_test_main npx vitest run test/visits
import Fastify, { type FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { WebSocket } from 'ws';
import type { Ctx } from '../../src/lib/context.js';

const url = process.env.TEST_DATABASE_URL;
const LA = 'America/Los_Angeles';

describe.skipIf(!url)('video visits', () => {
  let db: typeof import('../../src/db/client.js');
  let engine: typeof import('../../src/platform/engine.js');
  let clock: typeof import('../../src/lib/clock.js');
  let actions: typeof import('../../src/modules/scheduling/actions.js');
  let visits: typeof import('../../src/modules/visits/service.js');
  let app: FastifyInstance;
  let admin: Ctx; let ana: Ctx; let ben: Ctx; let outsider: Ctx;
  let memberId: string;

  const setNow = (iso: string) => clock.setClockOffset(new Date(iso).getTime() - Date.now());
  /** One side of the live room, with everything it was sent. */
  const connect = async (ticket: string) => {
    const got: Array<Record<string, any>> = [];
    const ws: WebSocket = await app.injectWS(`/api/visits/live?ticket=${ticket}`);
    ws.on('message', (data) => got.push(JSON.parse(data.toString())));
    const until = async (test: (m: Record<string, any>) => boolean, ms = 4000) => {
      const end = Date.now() + ms;
      while (Date.now() < end) { const hit = got.find(test); if (hit) return hit; await new Promise((r) => setTimeout(r, 15)); }
      throw new Error(`No such message. Got: ${got.map((m) => m.t).join(', ')}`);
    };
    return { ws, got, until, send: (m: Record<string, unknown>) => ws.send(JSON.stringify(m)), close: () => ws.terminate() };
  };
  const video = async (ctx: Ctx, startIso: string, extra: Record<string, unknown> = {}) => {
    const start = new Date(startIso); const end = new Date(start.getTime() + 30 * 60_000);
    const made = await actions.createEvent(ctx, { title: 'Check-in', kind: 'appointment', member_id: memberId, staff_id: ctx.user.id, start_at: start.toISOString(), end_at: end.toISOString(), location_type: 'telehealth', ...extra });
    return String(made.event!.id);
  };
  const roomOf = async (eventId: string) => (await db.query<{ telehealth_room: string }>(`select telehealth_room from o_calendar_event where id = $1`, [eventId]))[0]!.telehealth_room;
  const kinds = async (visitId: string) => (await db.query<{ kind: string }>(`select kind from visit_log where visit_id = $1 order by at, id`, [visitId])).map((r) => r.kind);

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true', PUBLIC_WEB_URL: 'https://app.example.test', CALENDAR_TOKEN_KEY: 'zztest-only-calendar-token-key-0123456789' });
    await import('../../src/objects/index.js');
    db = await import('../../src/db/client.js');
    engine = await import('../../src/platform/engine.js');
    clock = await import('../../src/lib/clock.js');
    const { runMigrations } = await import('../../src/db/migrate.js');
    const { syncObjectTables } = await import('../../src/platform/ddl.js');
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js');
    const { ensureSchedulingTables } = await import('../../src/modules/scheduling/tables.js');
    visits = await import('../../src/modules/visits/service.js');
    await runMigrations(); await syncObjectTables(); await ensureSchedulingTables();
    actions = await import('../../src/modules/scheduling/actions.js');
    const access = await import('../../src/modules/scheduling/access.js');
    const build = async (label: string) => {
      const slug = `zztest-visit-${label}-${Date.now()}`;
      const agency = await createAgency({ name: `ZZTEST Visit Agency ${label}`, slug, timezone: LA });
      const [row] = await db.query<Ctx['agency']>(`select * from agency where id = $1`, [agency.id]);
      return async (name: string, roleKey: string, recordAccess: 'team' | 'all' = 'team'): Promise<Ctx> => {
        const id = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles[roleKey]!, name, email: `${name.split(' ')[0]!.toLowerCase()}@${slug}.test`, password: 'violet-Harbor-lamp-1!' });
        const [role] = await db.query<{ permissions: string[] }>(`select permissions from role where id = $1`, [agency.roles[roleKey]]);
        const [m] = await db.query<{ id: string }>(`select id from membership where agency_id = $1 and user_id = $2`, [agency.id, id]);
        const permissions = new Set(role!.permissions);
        const ctx: Ctx = { user: { id, name, email: `${id}@x.test` }, agency: row!, membership: { id: m!.id, role_id: agency.roles[roleKey]!, team_id: null, title: null, credentials: null, preferences: {} }, role: { id: agency.roles[roleKey]!, key: roleKey, name: roleKey, record_access: recordAccess }, permissions, can: (p: string) => permissions.has(p), ip: 'test', userAgent: 'test' };
        await access.ensurePersonalCalendar(ctx);
        return ctx;
      };
    };
    const person = await build('a');
    admin = await person('Avery Admin', 'agency_admin', 'all'); ana = await person('Ana Ortiz', 'care_manager'); ben = await person('Ben Cho', 'care_manager');
    outsider = await (await build('b'))('Olive Outsider', 'care_manager');
    setNow('2027-03-02T17:00:00Z');
    memberId = (await engine.createRecord(ana, 'member', { first_name: 'Zztest', last_name: 'Rivera', date_of_birth: '1980-01-15', status: 'active', phone: '805-555-0142', ok_text: false, ok_email: false, care_manager_id: ana.user.id }, { system: true })).id;
    app = Fastify();
    await app.register((await import('@fastify/websocket')).default);
    await app.register((await import('../../src/routes/visits.js')).visitRoutes);
    await app.ready();
  }, 180_000);
  afterAll(async () => { clock?.setClockOffset(0); await app?.close(); await new Promise((r) => setTimeout(r, 300)); await db?.pool.end(); });

  it('opens one visit per appointment however it is started, and only for a video appointment', async () => {
    const eventId = await video(ana, '2027-03-02T17:10:00Z');
    const first = await visits.openForEvent(ana, eventId);
    expect((await visits.openForEvent(ana, eventId)).id).toBe(first.id);
    expect((await visits.openForEvent(admin, eventId)).id).toBe(first.id);
    await expect(visits.openForEvent(outsider, eventId)).rejects.toThrow();
    const inPerson = await actions.createEvent(ana, { title: 'Home visit', kind: 'appointment', member_id: memberId, staff_id: ana.user.id, start_at: '2027-03-03T17:00:00Z', end_at: '2027-03-03T17:30:00Z', location_type: 'member_home' });
    await expect(visits.openForEvent(ana, String(inPerson.event!.id))).rejects.toThrow(/not a video visit/);
    // What the staff screen shows about the member comes from the chart, and the link holds only a random value.
    const view = await visits.visitView(ana, first.id);
    expect(view.member).toMatchObject({ name: 'Zztest Rivera', callbackPhone: '+18055550142' });
    expect(view.join.url).toMatch(/^https:\/\/app\.example\.test\/visit\/[A-Za-z0-9_-]{12,}$/);
    expect(view.join.url).not.toMatch(/rivera|zztest|check/i);
    expect(view.checks.consent).toMatchObject({ type: 'telehealth_video', onFile: null });
    await expect(visits.visitView(outsider, first.id)).rejects.toThrow();
  });

  it('keeps the link to its window and says nothing about the member', async () => {
    const eventId = await video(ana, '2027-03-02T19:00:00Z');
    const room = await roomOf(eventId);
    const early = await visits.publicInfo(room);
    expect(early.state).toBe('early');
    expect(JSON.stringify(early)).not.toMatch(/Rivera|Zztest|Check-in/);
    expect(early).toMatchObject({ agency: 'ZZTEST Visit Agency a', withName: 'Ana Ortiz', consent: null });
    await expect(visits.publicJoin(room, { name: 'Zed' })).rejects.toThrow(/not open yet/);
    setNow('2027-03-02T18:46:00Z');
    expect((await visits.publicInfo(room)).state).toBe('open');
    setNow('2027-03-03T19:31:00Z');
    expect((await visits.publicInfo(room)).state).toBe('expired');
    await expect(visits.publicJoin(room, { name: 'Zed' })).rejects.toThrow(/expired/);
    await expect(visits.publicInfo('not-a-real-room-token')).rejects.toThrow(/not valid/);
    setNow('2027-03-02T17:00:00Z');
  });

  it('runs the waiting room: people wait unseen, staff let them in or remove them, and the two sides can reach each other', async () => {
    setNow('2027-03-04T17:00:00Z');
    const eventId = await video(ana, '2027-03-04T17:05:00Z');
    const room = await roomOf(eventId);
    const { id } = await visits.openForEvent(ana, eventId);
    const memberSeat = await visits.publicJoin(room, { name: 'Zed R.' }, 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) Mobile Safari/605');
    const member = await connect(memberSeat.ticket);
    const hello = await member.until((m) => m.t === 'welcome');
    expect(hello).toMatchObject({ state: 'waiting', peers: [] });
    expect(hello.waitingMessage).toMatch(/let you in shortly/);
    // A second person waiting is never told about the first.
    const strangerSeat = await visits.publicJoin(room, { name: 'Somebody Else' });
    const stranger = await connect(strangerSeat.ticket);
    expect((await stranger.until((m) => m.t === 'welcome')).peers).toEqual([]);
    expect(JSON.stringify(stranger.got)).not.toMatch(/Zed/);

    const hostSeat = await visits.staffSeat(ana, id, 'Mozilla/5.0 (Macintosh) Chrome/140');
    expect(hostSeat.role).toBe('host');
    expect((await visits.staffSeat(ana, id)).seatId).toBe(hostSeat.seatId);
    const host = await connect(hostSeat.ticket);
    const hostHello = await host.until((m) => m.t === 'welcome');
    expect(hostHello.state).toBe('admitted');
    expect(hostHello.waiting.map((w: { name: string }) => w.name).sort()).toEqual(['Somebody Else', 'Zed R.']);

    // A message to one person in the waiting room reaches only that person.
    host.send({ t: 'waiting_message', seat: memberSeat.seatId, text: 'I am running about 5 minutes late.' });
    expect(await member.until((m) => m.t === 'message')).toMatchObject({ text: 'I am running about 5 minutes late.', from: 'Ana Ortiz' });
    expect(stranger.got.some((m) => m.t === 'message')).toBe(false);
    // Someone waiting cannot act as a host or reach the room.
    member.send({ t: 'admit', seat: memberSeat.seatId }); member.send({ t: 'chat', text: 'hello?' });

    host.send({ t: 'admit', seat: memberSeat.seatId });
    const inNow = await member.until((m) => m.t === 'welcome' && m.state === 'admitted');
    expect(inNow.peers).toEqual([expect.objectContaining({ id: hostSeat.seatId, name: 'Ana Ortiz', role: 'host' })]);
    expect(await host.until((m) => m.t === 'peer_joined')).toMatchObject({ peer: { id: memberSeat.seatId, name: 'Zed R.', role: 'member' } });
    expect(host.got.some((m) => m.t === 'chat')).toBe(false);
    // The devices find each other through the room; the room passes the message on untouched.
    member.send({ t: 'signal', to: hostSeat.seatId, data: { description: { type: 'offer', sdp: 'fictional' } } });
    expect(await host.until((m) => m.t === 'signal')).toMatchObject({ from: memberSeat.seatId, data: { description: { type: 'offer' } } });
    member.send({ t: 'chat', text: 'Can you hear me?' });
    expect(await host.until((m) => m.t === 'chat')).toMatchObject({ name: 'Zed R.', text: 'Can you hear me?' });
    // A weak connection: the switch to audio only is shown to the other side and logged.
    member.send({ t: 'state', mic: true, cam: false, audioOnly: true, quality: 'poor', reason: 'weak connection' });
    expect(await host.until((m) => m.t === 'peer_state' && m.audioOnly === true)).toMatchObject({ id: memberSeat.seatId, quality: 'poor' });

    // Removing the stranger from the waiting room: a neutral message, and no way back in on that seat.
    host.send({ t: 'remove', seat: strangerSeat.seatId });
    await stranger.until((m) => m.t === 'removed');
    const again = await connect(strangerSeat.ticket);
    await again.until((m) => m.t === 'removed');
    await expect(visits.publicJoin(room, { name: 'x', resume: strangerSeat.ticket })).resolves.toMatchObject({ resumed: false });

    // A dropped connection comes back to the same seat without the waiting room.
    member.close();
    await host.until((m) => m.t === 'peer_left');
    const back = await visits.publicJoin(room, { name: 'ignored', resume: memberSeat.ticket });
    expect(back).toMatchObject({ resumed: true, seatId: memberSeat.seatId });
    const member2 = await connect(back.ticket);
    expect((await member2.until((m) => m.t === 'welcome')).state).toBe('admitted');

    // Locked: a valid link no longer gets anyone in. Passcode: needed once set.
    await visits.setLock(ana, id, true);
    await expect(visits.publicJoin(room, { name: 'Late Guest' })).rejects.toThrow(/locked/);
    await visits.setLock(ana, id, false);
    await visits.setPasscode(ana, id, 'blue42');
    expect((await visits.publicInfo(room)).needsPasscode).toBe(true);
    await expect(visits.publicJoin(room, { name: 'Late Guest' })).rejects.toThrow(/passcode is not right/);
    await expect(visits.setPasscode(ben, id, 'x')).rejects.toThrow(/Only the staff on this appointment|4 to 12/);
    await visits.setPasscode(ana, id, null);

    // A guest link names a role, works once, and is logged.
    const guest = await visits.guestLink(ana, id, 'Interpreter');
    const g = new URL(guest.url).searchParams.get('g')!;
    expect(await visits.publicInfo(room, g)).toMatchObject({ guestRole: 'Interpreter' });
    const guestSeat = await visits.publicJoin(room, { name: 'Ines', guest: g });
    expect(guestSeat.role).toBe('guest');
    await expect(visits.publicJoin(room, { name: 'Copy', guest: g })).rejects.toThrow(/already used/);
    expect((await visits.publicInfo(room, g)).state).toBe('used');

    // Another staff member is never hidden: they wait to be let in and are shown by name.
    const benSeat = await visits.staffSeat(ben, id);
    expect(benSeat.role).toBe('staff');
    const benConn = await connect(benSeat.ticket);
    expect((await benConn.until((m) => m.t === 'welcome')).state).toBe('waiting');
    host.send({ t: 'admit_all' });
    await benConn.until((m) => m.t === 'welcome' && m.state === 'admitted');
    host.send({ t: 'cohost', seat: benSeat.seatId });
    await member2.until((m) => m.t === 'peer_role' && m.role === 'host');
    host.send({ t: 'cohost', seat: memberSeat.seatId });

    // End for everyone.
    host.send({ t: 'end' });
    await member2.until((m) => m.t === 'ended');
    await expect(visits.publicJoin(room, { name: 'After' })).rejects.toThrow(/ended/);
    const log = await kinds(id);
    for (const k of ['visit_opened', 'waiting', 'message_to_waiting_room', 'admitted', 'joined', 'audio_only', 'removed_from_waiting_room', 'disconnected', 'rejoined', 'locked', 'unlocked', 'passcode_set', 'guest_invited', 'made_cohost', 'ended_for_everyone']) expect(log, k).toContain(k);
    const [seat] = await db.query<{ role: string; how: string; device: string }>(`select role, how, device from visit_seat where id = $1`, [memberSeat.seatId]);
    expect(seat).toEqual({ role: 'member', how: 'audio_only', device: 'Phone, Safari' });
    // Admits and removals are also in the agency's audit trail.
    const trail = await db.query<{ action: string }>(`select action from audit_log where agency_id = $1 and record_id = $2`, [ana.agency.id, eventId]);
    expect(trail.map((t) => t.action)).toEqual(expect.arrayContaining(['visit.admit', 'visit.remove', 'visit.lock', 'visit.guest_invite', 'visit.cohost', 'visit.end']));
    for (const c of [host, member2, benConn, stranger, again]) c.close();
  });

  it('records the start-of-visit checks, an outcome a person chooses, and never a charge', async () => {
    setNow('2027-03-05T17:00:00Z');
    const eventId = await video(ana, '2027-03-05T17:08:00Z');
    const { id } = await visits.openForEvent(ana, eventId);
    await expect(visits.saveChecks(ben, id, { location: { description: 'At home', state: 'CA' } })).rejects.toThrow(/Only the staff on this appointment/);
    await expect(visits.saveChecks(ana, id, { location: { description: '', state: 'CA' } })).rejects.toThrow(/where the member is/);
    let v = await visits.saveChecks(ana, id, { identity: { identifiers: ['Full name', 'Date of birth', 'Not on the list'] }, location: { description: 'Visiting family in Reno', state: 'nv' }, callback: { phone: '805-555-0142', confirmed: true } });
    expect(v.checks.identity.done).toMatchObject({ identifiers: ['Full name', 'Date of birth'], byName: 'Ana Ortiz' });
    expect(v.checks.location).toMatchObject({ state: 'NV' });
    expect(v.log.find((l) => l.kind === 'location_confirmed')!.detail).toMatchObject({ outsideCalifornia: true });
    // An agency that asks for two identifiers gets two.
    await db.query(`update agency set settings = jsonb_set(settings, '{visits}', '{"identifiersRequired": 2}'::jsonb) where id = $1`, [ana.agency.id]);
    const strict: Ctx = { ...ana, agency: { ...ana.agency, settings: { ...ana.agency.settings, visits: { identifiersRequired: 2 } } } };
    await expect(visits.saveChecks(strict, id, { identity: { identifiers: ['Full name'] } })).rejects.toThrow(/asks for 2 ways/);
    await db.query(`update agency set settings = settings - 'visits' where id = $1`, [ana.agency.id]);
    // Video to phone: logged with the time, and the consent that applies changes with it.
    v = await visits.setModality(ana, id, 'audio_only');
    expect(v.checks.consent.type).toBe('telehealth_audio');
    v = await visits.logFallback(ana, id, { what: 'called_callback_number', note: 'Video froze; finished by phone.' });
    const charges = async () => Number((await db.query<{ n: string }>(`select count(*) as n from o_service_line where agency_id = $1`, [ana.agency.id]))[0]!.n);
    const before = await charges();
    v = await visits.setOutcome(ana, id, { outcome: 'no_show' });
    expect(v.outcome).toMatchObject({ value: 'no_show', label: 'No-show', by: 'Ana Ortiz' });
    expect(v.status).toBe('ended');
    await expect(visits.setOutcome(ana, id, { outcome: 'completed' })).rejects.toThrow(/Say why it is being changed/);
    v = await visits.setOutcome(ana, id, { outcome: 'completed', note: 'Member joined by phone ten minutes late.' });
    expect(await charges()).toBe(before);
    // The log is corrected by adding to it.
    const entry = v.log.find((l) => l.kind === 'location_confirmed')!;
    v = await visits.correctLog(ana, id, { entryId: Number(entry.id), reason: 'Typed the wrong city', correction: 'The member was in Sparks, NV.' });
    expect(v.log.filter((l) => l.kind === 'location_confirmed')).toHaveLength(1);
    expect(v.log.at(-1)).toMatchObject({ kind: 'correction', correction_of: entry.id });
    expect(v.log.map((l) => l.kind)).toEqual(expect.arrayContaining(['identity_confirmed', 'callback_confirmed', 'modality_changed', 'fallback', 'outcome_set', 'outcome_changed']));
  });

  it('moves the appointment with its visit, one occurrence at a time, and closes a room nobody ended', async () => {
    const statusOf = async (eventId: string) => (await db.query<{ status: string }>(`select status from o_calendar_event where id = $1`, [eventId]))[0]!.status;
    setNow('2027-06-01T17:00:00Z');
    const missed = await video(ana, '2027-06-01T17:05:00Z');
    await visits.setOutcome(ana, (await visits.openForEvent(ana, missed)).id, { outcome: 'no_show' });
    expect(await statusOf(missed)).toBe('no_show');
    // A weekly appointment: only the day that was held changes; the rest of the series stays scheduled.
    const weekly = await video(ana, '2027-06-01T18:00:00Z', { rrule: 'RRULE:FREQ=WEEKLY;COUNT=4' });
    setNow('2027-06-01T18:00:00Z');
    const held = await visits.openForEvent(ana, `${weekly}_20270601T110000`);
    await visits.setOutcome(ana, held.id, { outcome: 'completed' });
    const rows = await db.query<{ status: string }>(`select status from o_calendar_event where agency_id = $1 and deleted_at is null and (id = $2 or series_id = $2)`, [ana.agency.id, weekly]);
    expect(rows.map((r) => r.status).filter((x) => x === 'completed')).toHaveLength(1);
    expect(await statusOf(weekly)).not.toBe('completed');
    // Nobody pressed End: the room closes after the appointment, no outcome is invented, and the host is asked for one.
    setNow('2027-06-01T20:00:00Z');
    const left = await visits.openForEvent(ana, await video(ana, '2027-06-01T20:00:00Z'));
    await db.query(`update video_visit set status = 'open', started_at = '2027-06-01T20:00:00Z' where id = $1`, [left.id]);
    await visits.closeFinishedVisits(new Date('2027-06-01T20:40:00Z'));
    expect((await visits.visitView(ana, left.id)).status).toBe('open');
    await visits.closeFinishedVisits(new Date('2027-06-01T20:50:00Z'));
    const v = await visits.visitView(ana, left.id);
    expect(v.status).toBe('ended'); expect(v.outcome).toBeNull();
    expect(await kinds(left.id)).toContain('closed_automatically');
    const told = await db.query(`delete from notification where user_id = $1 and link = $2 returning id`, [ana.user.id, `/visits/${left.id}`]);
    expect(told).toHaveLength(1);
  });

  it('the care side: notes typed during the visit, one note filled from the visit and linked both ways, the follow-up task and the history', async () => {
    const care = await import('../../src/modules/visits/care.js');
    setNow('2027-04-12T17:00:00Z');
    const eventId = await video(ana, '2027-04-12T17:05:00Z');
    const { id } = await visits.openForEvent(ana, eventId);
    // Two seats that were in the visit together from 17:06 to 17:31: 25 minutes.
    const seat = (role: string, name: string, from: string, to: string, guest: string | null = null) => db.query(
      `insert into visit_seat (visit_id, agency_id, ticket, role, user_id, name, guest_role, state, how, admitted_at, left_at) values ($1,$2,$3,$4,$5,$6,$7,'left','video',$8,$9)`,
      [id, ana.agency.id, `zz-${role}-${name}-${Date.now()}-${Math.random()}`, role, role === 'host' ? ana.user.id : null, name, guest, from, to]);
    await seat('host', 'Ana Ortiz', '2027-04-12T17:04:00Z', '2027-04-12T17:31:00Z');
    await seat('member', 'Zed R.', '2027-04-12T17:06:00Z', '2027-04-12T17:32:00Z');
    await seat('guest', 'Luz Interpreter', '2027-04-12T17:07:00Z', '2027-04-12T17:30:00Z', 'Interpreter');
    await visits.saveChecks(ana, id, { location: { description: '12 Elm St, Santa Maria', state: 'CA', atHome: true }, identity: { identifiers: ['Full name', 'Date of birth'] }, consent: { note: 'Verbal consent given at the start' } });
    expect((await care.saveStaffNotes(ana, id, 'Reviewed blood sugar log. Wants help with pharmacy pickup.')).at).toBeTruthy();
    let v = await visits.visitView(ana, id);
    expect(v.note).toBeNull();
    expect(v.staffNotes.text).toMatch(/pharmacy pickup/);
    await visits.setOutcome(ana, id, { outcome: 'completed' });
    const started = await care.startVisitNote(ana, id);
    expect(started).toMatchObject({ status: 'draft', number: expect.stringMatching(/^N-/) });
    // Asking again returns the same note: one note per visit.
    expect((await care.startVisitNote(ana, id)).id).toBe(started.id);
    const note = await engine.getRecord(ana, 'note', started.id);
    expect(note).toMatchObject({ member_id: memberId, contact_method: 'video', place_of_service: '10', duration_minutes: null, start_time: null, encounter_status: 'completed', visit_id: id, narrative: 'Reviewed blood sugar log. Wants help with pharmacy pickup.' });
    // The connection times are kept with the visit; the note's times are typed by staff (CLIN-020).
    expect((note.visit_facts as { start_time: string }).start_time.slice(0, 5)).toBe('10:06');
    expect(note.end_time).toBeNull();
    expect(String(note.participants)).toMatch(/Luz Interpreter \(Interpreter\)/);
    expect((note.visit_facts as any).checks).toMatchObject({ consent: 'Verbal consent given at the start', location: { at_home: true, state: 'CA' } });
    v = await visits.visitView(ana, id);
    expect(v.note).toMatchObject({ id: started.id, status: 'draft' });
    await expect(care.saveStaffNotes(ana, id, 'more')).rejects.toThrow(/Write in the note/);
    // The history finds it by member, outcome and note status; someone with no access to the member does not see it.
    const found = await care.sessionHistory(ana, { memberId, outcome: 'completed', noteStatus: 'draft' });
    expect(found.sessions.find((x) => x.id === id)).toMatchObject({ minutes: 25, attendees: 3, outcome_label: 'Completed', note: { number: started.number } });
    expect((await care.sessionHistory(ana, { memberId, noteStatus: 'signed' })).sessions.find((x) => x.id === id)).toBeUndefined();
    // Another provider: only a host adds one, only from this agency; the person is told and the invitation is logged.
    const third = await video(ana, '2027-04-14T17:05:00Z');
    const joint = await visits.openForEvent(ana, third);
    await expect(care.inviteStaff(ben, joint.id, admin.user.id)).rejects.toThrow(/Only the staff on this appointment/);
    await expect(care.inviteStaff(ana, joint.id, outsider.user.id)).rejects.toThrow(/Select a user in this agency/);
    expect((await care.inviteStaff(ana, joint.id, ben.user.id)).invited).toBe('Ben Cho');
    expect((await db.query(`select 1 from visit_staff_invite where visit_id = $1 and user_id = $2`, [joint.id, ben.user.id]))).toHaveLength(1);
    expect(await kinds(joint.id)).toContain('staff_invited');
    // A visit that was interrupted makes one task to reschedule, and only one.
    const second = await video(ana, '2027-04-13T17:05:00Z');
    const other = await visits.openForEvent(ana, second);
    await visits.setOutcome(ana, other.id, { outcome: 'interrupted' });
    await visits.setOutcome(ana, other.id, { outcome: 'technical_failure', note: 'It was the connection.' });
    const tasks = await db.query<{ subject: string; assignee_id: string }>(`select subject, assignee_id from o_task where agency_id = $1 and source_key = $2`, [ana.agency.id, `visit:${other.id}:follow_up`]);
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toMatchObject({ subject: 'Reschedule video visit: interrupted', assignee_id: ana.user.id });
  });

  it('records sound for the note only with everyone’s consent, stops when someone new joins, and keeps a marked simulated transcript', async () => {
    const care = await import('../../src/modules/visits/care.js');
    setNow('2027-04-20T17:00:00Z');
    const eventId = await video(ana, '2027-04-20T17:05:00Z');
    const room = await roomOf(eventId);
    const { id } = await visits.openForEvent(ana, eventId);
    const host = await connect((await visits.staffSeat(ana, id)).ticket);
    await host.until((m) => m.t === 'welcome');
    const seat = await visits.publicJoin(room, { name: 'Zed R.' });
    const member = await connect(seat.ticket);
    await member.until((m) => m.t === 'welcome');
    host.send({ t: 'admit', seat: seat.seatId });
    await member.until((m) => m.t === 'welcome' && m.state === 'admitted');
    // Off for the agency: asking is refused.
    host.send({ t: 'recording_ask' });
    expect((await host.until((m) => m.t === 'error')).message).toMatch(/turned off/);
    await db.query(`update agency set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{visits}', '{"features": {"recording": true, "captions": true}, "speechToText": "simulator"}'::jsonb) where id = $1`, [ana.agency.id]);
    const on: Ctx = { ...ana, agency: { ...ana.agency, settings: { ...ana.agency.settings, visits: { features: { recording: true, captions: true }, speechToText: 'simulator' } } } };
    // Asked: the member is waited for, and a decline means no recording.
    host.send({ t: 'recording_ask' });
    expect(await member.until((m) => m.t === 'recording' && m.state === 'asking')).toMatchObject({ by: 'Ana Ortiz', waitingFor: ['Zed R.'] });
    member.send({ t: 'recording_answer', agree: false });
    expect(await host.until((m) => m.t === 'recording' && m.state === 'off' && m.reason === 'declined')).toMatchObject({ who: 'Zed R.' });
    await expect(care.saveRecording(on, id, { audio: Buffer.from('zz'), mime: 'audio/webm', seconds: 3, startedAt: null })).rejects.toThrow(/everyone’s consent/);
    // Asked again and agreed: recording is on, with both consents.
    host.got.length = 0; member.got.length = 0;
    host.send({ t: 'recording_ask' });
    await member.until((m) => m.t === 'recording' && m.state === 'asking');
    member.send({ t: 'recording_answer', agree: true });
    const started = await host.until((m) => m.t === 'recording' && m.state === 'on');
    expect(started.consents.map((c: { name: string; agreed: boolean }) => [c.name, c.agreed])).toEqual([['Ana Ortiz', true], ['Zed R.', true]]);
    // A third person is let in: recording stops, because they have not agreed.
    const guest = await visits.publicJoin(room, { name: 'Late Guest' });
    const late = await connect(guest.ticket);
    await late.until((m) => m.t === 'welcome');
    host.send({ t: 'admit', seat: guest.seatId });
    expect(await member.until((m) => m.t === 'recording' && m.state === 'off' && m.reason === 'joined')).toMatchObject({ who: 'Late Guest' });
    // The file is saved with the consents from the log, not from the browser; only sound is accepted.
    await expect(care.saveRecording(on, id, { audio: Buffer.from('zz'), mime: 'video/webm', seconds: 3, startedAt: null })).rejects.toThrow(/Only a sound recording/);
    const saved = await care.saveRecording(on, id, { audio: Buffer.from('ZZTEST not real audio'), mime: 'audio/webm', seconds: 42, startedAt: '2027-04-20T17:06:00Z' });
    let list = await care.recordings(on, id);
    expect(list.recordings[0]).toMatchObject({ id: saved.id, seconds: 42, transcript: null });
    expect(list.recordings[0]!.consents).toHaveLength(2);
    expect((await care.recordingAudio(on, id, saved.id)).bytes.toString()).toBe('ZZTEST not real audio');
    // Without a speech-to-text service there is no transcript; the simulator's text says it is not from the recording.
    await expect(care.transcribe(ana, id, saved.id)).rejects.toThrow(/No speech-to-text service is connected/);
    list = await care.transcribe(on, id, saved.id);
    expect(list.recordings[0]).toMatchObject({ transcript_source: 'simulator' });
    expect((list.recordings[0]!.transcript as any[])[0].text).toMatch(/does not come from the recording/);
    const note = await care.transcriptToNote(on, id, saved.id);
    expect(String((await engine.getRecord(ana, 'note', note.id)).narrative)).toMatch(/^Transcript \(simulated, not from the recording\)/);
    // Captions from the simulator are marked as a test.
    host.send({ t: 'captions', on: true });
    expect(await member.until((m) => m.t === 'captions' && m.on === true)).toMatchObject({ test: true });
    host.send({ t: 'captions', on: false });
    // Deleting removes the sound and the transcript; the log keeps the fact.
    await expect(care.deleteRecording(on, id, saved.id, '')).rejects.toThrow(/Reason is required/);
    expect((await care.deleteRecording(on, id, saved.id, 'ZZTEST member asked')).recordings).toHaveLength(0);
    expect((await db.query<{ size: number }>(`select octet_length(bytes) as size from visit_recording where id = $1`, [saved.id]))[0]!.size).toBe(0);
    expect(await kinds(id)).toEqual(expect.arrayContaining(['recording_asked', 'recording_declined', 'recording_agreed', 'recording_started', 'recording_stopped', 'recording_saved', 'transcript_made', 'recording_deleted']));
    await db.query(`update agency set settings = settings - 'visits' where id = $1`, [ana.agency.id]);
    host.close(); member.close(); late.close();
  });

  it('My day lists the person’s appointments, video visits and tasks for the day, and nobody else’s', async () => {
    const { myDay } = await import('../../src/modules/tasks/my-day.js');
    setNow('2027-04-12T15:00:00Z');
    await engine.createRecord(ana, 'task', { subject: 'ZZTEST call the pharmacy', due_date: '2027-04-12', due_time: '14:00', assignee_id: ana.user.id, member_id: memberId });
    await engine.createRecord(ana, 'task', { subject: 'ZZTEST overdue form', due_date: '2027-04-09', assignee_id: ana.user.id });
    await engine.createRecord(ana, 'task', { subject: 'ZZTEST later this week', due_date: '2027-04-15', assignee_id: ana.user.id });
    await engine.createRecord(ben, 'task', { subject: 'ZZTEST Ben’s task', due_date: '2027-04-12', assignee_id: ben.user.id });
    const day = await myDay(ana, '2027-04-12');
    // The video visit booked for 10:05 that morning, with its visit and note.
    const visit = day.appointments.find((a) => a.kind === 'video_visit')!;
    expect(visit).toMatchObject({ title: 'Check-in', member: { id: memberId }, visit: { outcome: 'completed' } });
    expect(visit.note_id).toBeTruthy();
    // Overdue first, then today's; a task due later in the week is not on the day. (An earlier test left Ana one more overdue task.)
    expect(day.tasks.filter((t) => String(t.subject).startsWith('ZZTEST')).map((t) => [t.subject, t.overdue])).toEqual([['ZZTEST overdue form', true], ['ZZTEST call the pharmacy', false]]);
    expect(day.counts).toMatchObject({ video_visits: 1, tasks_due: 1 });
    expect(day.counts.tasks_overdue).toBe(day.tasks.filter((t) => t.overdue).length);
    // Ben sees his own task and none of Ana's appointments.
    const bens = await myDay(ben, '2027-04-12');
    expect(bens.tasks.map((t) => t.subject)).toEqual(['ZZTEST Ben’s task']);
    expect(bens.appointments).toHaveLength(0);
    // With no date it is today in the agency's time zone.
    expect((await myDay(ana)).date).toBe('2027-04-12');
  });

  it('sends the link only when the member’s contact rules allow it', async () => {
    setNow('2027-03-08T17:00:00Z');
    const eventId = await video(ana, '2027-03-08T17:12:00Z');
    const { id } = await visits.openForEvent(ana, eventId);
    await expect(visits.sendInvite(ana, id, 'sms')).rejects.toThrow(/was not sent by text/);
    expect(await kinds(id)).toContain('invite_refused');
    expect(await db.query(`select 1 from outbox_message where agency_id = $1 and kind = 'visit_invite'`, [ana.agency.id])).toHaveLength(0);
  });

  it('lists today’s video visits with who is waiting, for the people who may see them', async () => {
    setNow('2027-03-09T17:00:00Z');
    const eventId = await video(ana, '2027-03-09T17:14:00Z');
    const room = await roomOf(eventId);
    const seat = await visits.publicJoin(room, { name: 'Zed R.' });
    const c = await connect(seat.ticket); await c.until((m) => m.t === 'welcome');
    const mine = (await visits.queue(ana)).visits.find((x) => x.eventRef === eventId)!;
    expect(mine).toMatchObject({ mine: true, memberName: 'Zztest Rivera', window: 'open', status: 'not_started' });
    expect((mine.waiting as Array<{ name: string }>).map((w) => w.name)).toEqual(['Zed R.']);
    expect((await visits.queue(outsider)).visits).toHaveLength(0);
    // The appointment's staff are told someone is waiting, with no health detail in the notification.
    const [note] = await db.query<{ title: string; body: string }>(`select title, body from notification where agency_id = $1 and user_id = $2 order by created_at desc limit 1`, [ana.agency.id, ana.user.id]);
    expect(`${note?.title} ${note?.body}`).toMatch(/Someone is waiting for a video visit/);
    expect(`${note?.title} ${note?.body}`).not.toMatch(/Rivera|Zed/);
    c.close();
  });
  it('lets a member join their own appointment from the member app, and nobody else\'s', async () => {
    setNow('2027-03-10T17:00:00Z');
    const eventId = await video(ana, '2027-03-10T17:05:00Z');
    const account = '11111111-1111-4111-8111-111111111111';
    const seat = await visits.portalJoin(ana.agency, { eventRef: eventId, memberId, accountId: account, name: 'Zztest Rivera' });
    expect(seat.role).toBe('member');
    // Opening it again from the app is the same seat, and it waits to be let in like anyone else.
    expect((await visits.portalJoin(ana.agency, { eventRef: eventId, memberId, accountId: account, name: 'Zztest Rivera' })).seatId).toBe(seat.seatId);
    const [row] = await db.query<{ state: string }>(`select state from visit_seat where id = $1`, [seat.seatId]);
    expect(row!.state).toBe('waiting');
    // A helper joins under their own name and is shown as a helper.
    expect((await visits.portalJoin(ana.agency, { eventRef: eventId, memberId, accountId: '22222222-2222-4222-8222-222222222222', name: 'Hana Helper', guestRole: 'Helper' })).role).toBe('guest');
    const other = (await engine.createRecord(ana, 'member', { first_name: 'Zztest', last_name: 'Other', date_of_birth: '1975-05-05', status: 'active' }, { system: true })).id;
    await expect(visits.portalJoin(ana.agency, { eventRef: eventId, memberId: other, accountId: account, name: 'Zztest Other' })).rejects.toThrow(/not valid/);
  });
});
