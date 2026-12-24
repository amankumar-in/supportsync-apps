// What people hand to each other in a visit, who may watch, personal links, and what follows a visit.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { visitHarness } from './harness.js';

const url = process.env.TEST_DATABASE_URL;
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
describe.skipIf(!url)('together in a visit', () => {
  let h: Awaited<ReturnType<typeof visitHarness>>; let share: typeof import('../../src/modules/visits/share.js');
  const settings = async (patch: Record<string, unknown>) => { await h.db.query(`update agency set settings = jsonb_set(settings, '{visits}', coalesce(settings->'visits', '{}'::jsonb) || $2::jsonb) where id = $1`, [h.ana.agency.id, JSON.stringify(patch)]); await h.fresh(h.admin, h.ana, h.ben); };
  const eventOf = async (id: string) => (await h.db.query<{ event_id: string }>(`select event_id from video_visit where id = $1`, [id]))[0]!.event_id;
  beforeAll(async () => { h = await visitHarness(url!); share = await import('../../src/modules/visits/share.js'); }, 180_000);
  afterAll(async () => { await h?.close(); });

  it('puts the way into a video visit in the messages that tell its time, once, in the member’s language', async () => {
    h.setNow('2027-05-03T16:00:00Z'); const { composeMemberMessage } = await import('../../src/modules/scheduling/notify.js'); const { loadEventRow } = await import('../../src/modules/scheduling/events.js');
    for (const [language, words] of [['english', 'To join the video visit: '], ['spanish', 'Para entrar a la visita por video: ']] as const) {
      const m = await h.member({ ok_text: true, ok_email: true, email: 'zz@example.test', written_language: language, spoken_language: language });
      // Without a written agreement a text stays under 160 characters and leaves the link out.
      await (await import('../../src/modules/messaging/agreements.js')).addAgreement(h.ana.agency.id, { object: 'member', id: m, memberId: m }, { channel: 'sms', address: '+18055550142', basis: 'written', topics: ['appointments'], how: 'website', agreedOn: '2027-05-01', by: null });
      const row = (await loadEventRow(h.ana.agency.id, await h.book(m, `2027-05-0${language === 'english' ? 5 : 7}T17:00:00Z`)))!; const made = await composeMemberMessage(h.ana.agency, row, m, 'reminder');
      expect(made.ok, JSON.stringify(made)).toBe(true); const body = (made as { body: string }).body; const link = `https://app.example.test/visit/${String(row.telehealth_room)}`;
      expect(body).toContain(`${words}${link}`); expect(body.split(link)).toHaveLength(2); expect(body).toContain('/appointment/');
      const there = (await loadEventRow(h.ana.agency.id, await h.book(m, `2027-05-${language === 'english' ? '06' : '10'}T17:00:00Z`, 'phone')))!; const other = await composeMemberMessage(h.ana.agency, there, m, 'reminder'); expect((other as { body: string }).body).not.toContain('/visit/');
    }
  });

  it('leads a personal link to the visit that is open now, and names no member when there are several', async () => {
    h.setNow('2027-05-11T14:00:00Z'); expect(await h.visits.myRoom(h.ana)).toEqual({ on: false, url: null }); await settings({ personalRooms: true });
    const first = (await h.visits.myRoom(h.ana)).url!; expect((await h.visits.myRoom(h.ana)).url).toBe(first); const token = first.split('/visit/')[1]!;
    expect(await h.visits.publicInfo(token)).toMatchObject({ state: 'personal', withName: 'Ana Ortiz', open: [] });
    const m = await h.member(); await h.book(m, '2027-05-11T14:05:00Z'); const other = await h.member({ care_manager_id: h.ben.user.id }); await h.book(other, '2027-05-11T14:45:00Z', 'telehealth', h.ben);
    const one = await h.visits.publicInfo(token); expect(one.state === 'personal' && one.open).toHaveLength(1); expect(JSON.stringify(one)).not.toMatch(/Zed|Vega|Check-in/);
    expect(await h.visits.publicInfo((one as { open: Array<{ room: string }> }).open[0]!.room)).toMatchObject({ state: 'open' });
    const next = (await h.visits.myRoom(h.ana, true)).url!; expect(next).not.toBe(first); await expect(h.visits.publicInfo(token)).rejects.toThrow();
    await settings({ personalRooms: false }); await expect(h.visits.publicInfo(next.split('/visit/')[1]!)).rejects.toThrow();
  });

  it('lets somebody observe only after the member says yes on their own screen', async () => {
    const r = await h.inRoom(await h.member(), '2027-05-11T16:00:00Z'); const care = await import('../../src/modules/visits/care.js'); await care.inviteStaff(h.ana, r.id, h.ben.user.id, 'observe');
    const seat = await h.visits.staffSeat(h.ben, r.id); const ben = await h.connect(seat.ticket); r.host.send({ t: 'admit', seat: seat.seatId });
    expect(await r.guest.until((m) => m.t === 'observe')).toMatchObject({ state: 'asking', name: 'Ben Cho' }); expect(ben.got.some((m) => m.t === 'welcome')).toBe(false);
    r.guest.send({ t: 'observe_answer', seat: seat.seatId, agree: false }); expect(await r.host.until((m) => m.t === 'observe' && m.state === 'declined')).toMatchObject({ name: 'Ben Cho' }); await ben.until((m) => m.t === 'message');
    r.host.send({ t: 'admit', seat: seat.seatId }); await r.guest.until((m) => m.t === 'observe' && m.state === 'asking'); r.guest.send({ t: 'observe_answer', seat: seat.seatId, agree: true });
    expect(await ben.until((m) => m.t === 'welcome')).toMatchObject({ state: 'admitted' }); expect((await r.guest.until((m) => m.t === 'peer_joined')).peer).toMatchObject({ guestRole: 'Observing for supervision' });
    expect(await h.kinds(r.id)).toEqual(expect.arrayContaining(['observer_asked', 'observer_declined', 'observer_agreed'])); ben.close(); r.host.close(); r.guest.close();
  });

  it('shares files only inside the visit, and files the chat with the member when the agency keeps it', async () => {
    await settings({ saveChat: true }); const m = await h.member(); const r = await h.inRoom(m, '2027-05-12T16:00:00Z'); const seats = await h.db.query<{ id: string; ticket: string; role: string }>(`select id, ticket, role from visit_seat where visit_id = $1`, [r.id]);
    const ticket = (role: string) => seats.find((s) => s.role === role)!.ticket; const post = (t: string, name: string, data: Buffer) => h.app.inject({ method: 'POST', url: `/api/visits/seat/files?name=${encodeURIComponent(name)}`, headers: { 'content-type': 'application/octet-stream', 'x-visit-ticket': t }, payload: data });
    const sent = await post(ticket('member'), 'ZZTEST letter.png', PNG); expect(sent.statusCode, sent.body).toBe(200); const file = (await r.host.until((x) => x.t === 'chat' && x.file)).file as { id: string; name: string }; expect(file.name).toBe('ZZTEST letter.png');
    const got = await h.app.inject({ method: 'GET', url: `/api/visits/seat/files/${file.id}`, headers: { 'x-visit-ticket': ticket('host') } }); expect(got.rawPayload.equals(PNG)).toBe(true);
    expect((await post(ticket('member'), 'run.exe', PNG)).statusCode).toBe(400); expect((await post(ticket('member'), 'false.pdf', PNG)).statusCode).toBe(400);
    const [row] = await h.db.query<{ sealed: Buffer }>(`select sealed from visit_file where id = $1`, [file.id]); expect(row!.sealed.includes(PNG.subarray(0, 8))).toBe(false);
    const late = await h.inRoom(await h.member(), '2027-05-12T17:00:00Z'); const [stranger] = await h.db.query<{ ticket: string }>(`select ticket from visit_seat where visit_id = $1 and role = 'member'`, [late.id]);
    expect((await h.app.inject({ method: 'GET', url: `/api/visits/seat/files/${file.id}`, headers: { 'x-visit-ticket': stranger!.ticket } })).statusCode).toBe(404);
    r.guest.send({ t: 'chat', text: 'ZZTEST my new address is on the letter' }); await r.host.until((x) => x.t === 'chat' && !x.file); r.host.send({ t: 'end' }); await r.guest.until((x) => x.t === 'ended');
    await expect.poll(async () => (await h.db.query<{ name: string }>(`select name from o_document where member_id = $1 order by name`, [m])).map((d) => d.name)).toEqual(['Visit chat 2027-05-12.pdf', 'ZZTEST letter.png']);
    expect(await h.db.query(`select 1 from visit_chat where visit_id = $1`, [r.id])).toHaveLength(0); expect((await h.db.query<{ sealed: Buffer | null }>(`select sealed from visit_file where id = $1`, [file.id]))[0]!.sealed).toBeNull();
    // Nothing is kept when the agency does not keep it.
    await settings({ saveChat: false }); const m2 = await h.member(); const q = await h.inRoom(m2, '2027-05-12T18:00:00Z'); q.guest.send({ t: 'chat', text: 'ZZTEST gone' }); await q.host.until((x) => x.t === 'chat'); q.host.send({ t: 'end' }); await q.guest.until((x) => x.t === 'ended');
    expect(await h.db.query(`select 1 from visit_chat where visit_id = $1`, [q.id])).toHaveLength(0); expect(await h.db.query(`select 1 from o_document where member_id = $1`, [m2])).toHaveLength(0); late.host.close(); late.guest.close();
  });

  it('closes breakout rooms when their time is up, and files the whiteboard with the member', async () => {
    const m = await h.member(); const r = await h.inRoom(m, '2027-06-15T17:00:00Z'); const [seat] = await h.db.query<{ id: string }>(`select id from visit_seat where visit_id = $1 and role = 'member'`, [r.id]);
    const { document_id } = await share.saveWhiteboard(h.ana, r.id, PNG); expect(await h.db.query(`select 1 from o_document where id = $1 and member_id = $2`, [document_id, m])).toHaveLength(1);
    r.host.send({ t: 'breakout_start', rooms: [{ name: 'Room 1', seats: [seat!.id] }], minutes: 0.01 }); const open = await r.guest.until((x) => x.t === 'breakout' && x.active === true); expect(open.seconds).toBeLessThanOrEqual(1); await r.guest.until((x) => x.t === 'breakout' && x.active === false);
    await expect.poll(async () => (await h.db.query(`select 1 from visit_log where visit_id = $1 and kind = 'breakout_ended' and detail->>'timer' = 'true'`, [r.id])).length).toBe(1); r.host.close(); r.guest.close();
  });

  it('saves a picture only with the person’s yes, once, and puts the yes on the document', async () => {
    const m = await h.member(); const r = await h.inRoom(m, '2027-05-13T16:00:00Z'); const [seat] = await h.db.query<{ id: string }>(`select id from visit_seat where visit_id = $1 and role = 'member'`, [r.id]);
    r.host.send({ t: 'snapshot_ask', seat: seat!.id }); const first = await r.guest.until((x) => x.t === 'snapshot_ask'); await expect(share.saveSnapshot(h.ana, r.id, { grant: first.id as string, image: PNG })).rejects.toThrow(/hasn’t agreed/);
    r.guest.send({ t: 'snapshot_answer', id: first.id, agree: false }); await r.host.until((x) => x.t === 'snapshot' && x.state === 'declined'); await expect(share.saveSnapshot(h.ana, r.id, { grant: first.id as string, image: PNG })).rejects.toThrow(/hasn’t agreed/);
    r.host.send({ t: 'snapshot_ask', seat: seat!.id }); const ask = await r.guest.until((x) => x.t === 'snapshot_ask'); r.guest.send({ t: 'snapshot_answer', id: ask.id, agree: true }); await r.host.until((x) => x.t === 'snapshot' && x.state === 'agreed');
    const jpg = await (await import('sharp').catch(() => null))?.default(PNG).jpeg().toBuffer() ?? Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0]), Buffer.alloc(64)]);
    const { document_id } = await share.saveSnapshot(h.ana, r.id, { grant: ask.id as string, image: jpg }); await expect(share.saveSnapshot(h.ana, r.id, { grant: ask.id as string, image: jpg })).rejects.toThrow(/hasn’t agreed/);
    const [doc] = await h.db.query<{ member_id: string; description: string }>(`select member_id, description from o_document where id = $1`, [document_id]); expect(doc).toMatchObject({ member_id: m, description: expect.stringContaining('agreed on screen') }); r.host.close(); r.guest.close();
  });

  it('keeps a private visit to two people with nothing recorded, and gives captions to those who ask for them', async () => {
    const r = await h.inRoom(await h.member(), '2027-05-14T16:00:00Z'); r.host.send({ t: 'private', on: true }); expect(await r.guest.until((x) => x.t === 'private')).toMatchObject({ on: true });
    r.guest.send({ t: 'captions', on: true }); expect((await r.guest.until((x) => x.t === 'error')).message).toMatch(/end-to-end/); r.host.send({ t: 'recording_ask' }); await r.host.until((x) => x.t === 'error');
    const { sessionGate, askerOf } = await import('../../src/modules/visits/capture.js'); const gate = await sessionGate(h.ana.agency, (await h.visits.refreshVisit(r.id))!, await askerOf(h.ana.agency.id, h.ana.user.id)); expect(gate.recording.map((s) => s.key)).toContain('private');
    r.host.send({ t: 'private', on: false }); await r.guest.until((x) => x.t === 'private' && !x.on); await settings({ features: { captions: true }, speechToText: 'simulator' });
    r.guest.send({ t: 'captions', on: true }); expect(await r.guest.until((x) => x.t === 'captions')).toMatchObject({ on: true, mine: 'spoken' }); expect(await r.host.until((x) => x.t === 'captions')).toMatchObject({ on: true, mine: null });
    r.guest.send({ t: 'captions', on: true, lang: 'es' }); expect((await r.guest.until((x) => x.t === 'error')).message).toMatch(/AI service/); r.guest.send({ t: 'captions', on: false }); await r.host.until((x) => x.t === 'captions' && !x.on); r.host.close(); r.guest.close();
  });

  it('asks an interpreter service without naming the member, and tells the member what comes next at the end', async () => {
    const m = await h.member(); await h.book(m, '2027-05-25T17:00:00Z'); const r = await h.inRoom(m, '2027-05-17T16:00:00Z'); await expect(share.askInterpreter(h.ana, r.id, 'Mixteco')).rejects.toThrow(/No interpreter service/);
    await settings({ interpreter: { name: 'ZZTEST Language Line', phone: '805-555-0199', email: 'zz-interp@example.test', instructions: 'Give the agency code.' } }); expect(await share.askInterpreter(h.ana, r.id, 'Mixteco')).toMatchObject({ sent: true, service: { name: 'ZZTEST Language Line' } });
    const [mail] = await h.db.query<{ body: string; subject: string }>(`select body, subject from outbox_message where agency_id = $1 and kind = 'interpreter_request'`, [h.ana.agency.id]); expect(mail!.body).toMatch(/Language: Mixteco[\s\S]*\/visit\//); expect(`${mail!.subject}${mail!.body}`).not.toMatch(/Zed|Vega/);
    r.host.send({ t: 'end' }); expect(await r.guest.until((x) => x.t === 'ended')).toMatchObject({ next: { start: '2027-05-25T17:00:00.000Z', video: true } });
    const event = await eventOf(r.id); await expect.poll(async () => (await h.db.query<{ session_state: string }>(`select session_state from o_calendar_event where id = $1`, [event]))[0]!.session_state).toBe('ended');
    // A member whose appointments must not show on a screen gets none.
    const quiet = await h.member({ safety_hold: true }); await h.book(quiet, '2027-05-26T17:00:00Z'); const s = await h.inRoom(quiet, '2027-05-17T18:00:00Z'); s.host.send({ t: 'end' }); expect((await s.guest.until((x) => x.t === 'ended')).next ?? null).toBeNull();
  });

  it('asks for a program’s own number of identifiers and shows its own waiting room', async () => {
    const { identifiersFor, visitSettings, waitingFor } = await import('../../src/modules/visits/settings.js'); await settings({ identifiersRequired: 1, identifiersByProgram: { [h.program]: 2 }, waiting: [{ for: 'program', id: h.program, en: 'ZZTEST ECM hello', es: 'ZZTEST hola', mediaId: null, alt: '' }] });
    const s = visitSettings(h.ana.agency); expect([identifiersFor(s, h.program), identifiersFor(s, null)]).toEqual([2, 1]); expect(waitingFor(s, h.program, h.ana.user.id).message.en).toBe('ZZTEST ECM hello'); expect(waitingFor(s, null, h.ana.user.id).message).toEqual(s.waitingMessage);
    const media = await share.addWaitingMedia(h.admin, { name: 'garden.png', data: PNG }); expect((await h.app.inject({ method: 'GET', url: `/api/visits/media/${media.id}` })).headers['content-type']).toBe('image/png'); await expect(share.addWaitingMedia(h.ana, { name: 'garden.png', data: PNG })).rejects.toThrow();
  });

  it('offers a number to call only as the member allows it, and says what to know first', async () => {
    const { numberToCall } = await import('../../src/modules/visits/call.js'); const of = async (values: Record<string, unknown>) => numberToCall(h.ana, await h.engine.getRecord(h.admin, 'member', await h.member(values)));
    expect(await of({ phone: '805-555-0142', ok_voicemail: false, confidential_phone: true })).toMatchObject({ phone: expect.stringContaining('0142'), notes: ['No voicemail', 'Confidential'], why: null });
    expect(await of({ phone: '805-555-0142', phone_no_calls: true, phone_alt: '805-555-0155' })).toMatchObject({ phone: expect.stringContaining('0155'), notes: [] });
    expect(await of({ phone: '805-555-0142', phone_no_calls: true })).toEqual({ phone: null, notes: [], why: 'The number on file is marked “Do not call”.' });
  });

  it('counts each person once in the attendance, with all their time, also after they came back', async () => {
    const r = await h.inRoom(await h.member(), '2027-06-28T17:00:00Z'); h.setNow('2027-06-28T17:10:00Z'); r.guest.close(); await expect.poll(async () => (await h.kinds(r.id)).includes('disconnected')).toBe(true);
    const again = await h.visits.publicJoin(r.room, { name: 'Zed R.' }); const back = await h.connect(again.ticket); r.host.send({ t: 'admit', seat: again.seatId }); await back.until((m) => m.t === 'welcome'); h.setNow('2027-06-28T17:15:00Z'); back.close();
    await expect.poll(async () => (await h.visits.visitView(h.ana, r.id)).times.find((t) => t.role === 'member')?.inside).toBe(false); const { times } = await h.visits.visitView(h.ana, r.id);
    expect(times.map((t) => t.role).sort()).toEqual(['host', 'member']); expect(times.find((t) => t.role === 'member')!.seconds).toBeGreaterThanOrEqual(900); expect(times.find((t) => t.role === 'member')!.seconds).toBeLessThan(960); r.host.close();
  });

  it('confirms each member of a group for themselves, holds the group for nobody, and hands attendance to the roll call and the group note', async () => {
    h.setNow('2027-06-29T17:00:00Z'); const zed = await h.member({ last_name: 'Vega Group' }); const nova = await h.member({ first_name: 'ZZTEST Nova', last_name: 'Quist' }, []); const late = await h.member({ first_name: 'ZZTEST Lou', last_name: 'Late' });
    const at = new Date('2027-06-29T17:00:00Z'); const event = String((await h.actions.createEvent(h.ana, { title: 'Cooking group', kind: 'appointment', is_group: true, capacity: 5, roster: [zed, nova, late].map((member_id) => ({ member_id, status: 'enrolled' })), staff_id: h.ana.user.id, start_at: at.toISOString(), end_at: new Date(at.getTime() + 45 * 60_000).toISOString(), location_type: 'telehealth' } as never, { override_reason: 'Test' } as never)).event!.id);
    const { id } = await h.visits.openForEvent(h.ana, event); const [e] = await h.db.query<{ telehealth_room: string }>(`select telehealth_room from o_calendar_event where id = $1`, [event]); const view = () => h.visits.visitView(h.ana, id);
    // Nova has not consented: the group starts, and it stands on Nova's line only.
    const host = await h.connect((await h.visits.staffSeat(h.ana, id)).ticket); let v = await view(); expect(v.late).toBe(false); expect(v.group!.members.map((m) => [m.name, m.consent, m.came])).toEqual([['ZZTEST Lou Late', 'on_file', false], ['ZZTEST Nova Quist', 'missing', false], ['ZZTEST Zed Vega Group', 'on_file', false]]);
    const seats = []; const people = []; for (const name of ['Zed', 'N.']) { const s = await h.visits.publicJoin(e!.telehealth_room, { name }); const c = await h.connect(s.ticket); host.send({ t: 'admit', seat: s.seatId }); await c.until((m) => m.t === 'welcome'); seats.push(s); people.push(c); }
    expect((await view()).group!.unknown.map((u) => u.name)).toEqual(['Zed', 'N.']); const confirm = (member_id: string, seat_id: string | null, more = {}) => h.run(h.ana, 'confirm_group_member', { visit_id: id, member_id, seat_id, identifiers: v.checks.identity.options.slice(0, 2), ...more } as never);
    await expect(confirm(await h.member(), seats[0]!.seatId)).rejects.toThrow(/roster/); await expect(confirm(zed, seats[0]!.seatId, { identifiers: [] })).rejects.toThrow(/identi/i); await expect(confirm(zed, seats[0]!.seatId, { place: 'Library' })).rejects.toThrow(/State/);
    await confirm(zed, seats[0]!.seatId, { place: 'Library, Lompoc', state: 'ca' }); await expect(confirm(nova, seats[0]!.seatId)).rejects.toThrow(/already confirmed/); await confirm(nova, seats[1]!.seatId);
    v = await view(); expect(v.group!.unknown).toEqual([]); expect(v.group!.members.find((m) => m.id === zed)).toMatchObject({ as: 'Zed', inside: true, location: { description: 'Library, Lompoc', state: 'CA' } });
    // Zed drops out and comes back under the same name: still Zed.
    h.setNow('2027-06-29T17:10:00Z'); people[0]!.close(); await expect.poll(async () => (await view()).group!.members.find((m) => m.id === zed)!.inside).toBe(false); const again = await h.visits.publicJoin(e!.telehealth_room, { name: 'Zed' }); const back = await h.connect(again.ticket); host.send({ t: 'admit', seat: again.seatId }); await back.until((m) => m.t === 'welcome');
    expect((await view()).group).toMatchObject({ unknown: [] });
    // Somebody who came without consent holds the end, somebody who never came does not.
    h.setNow('2027-06-29T17:40:00Z'); await expect(h.visits.setOutcome(h.ana, id, { outcome: 'completed' })).rejects.toThrow(/Nova/); await h.consent(nova, 'telehealth_video'); await h.visits.setOutcome(h.ana, id, { outcome: 'completed' });
    await import('../../src/modules/clinical/group-notes.js'); v = await view(); expect(v.group!.members.find((m) => m.id === zed)!.minutes).toBeGreaterThanOrEqual(39);
    await h.run(h.ana, 'confirm_group_roll_call', { event_id: v.group!.eventRef, topic: 'Soup', started_at: new Date(v.startedAt!).toISOString(), marks: [{ member_id: zed, attendance: 'attended', evidence: 'remote_identity' }, { member_id: nova, attendance: 'left_early' }, { member_id: late, attendance: 'absent' }] } as never);
    const note = await h.run(h.ana, 'start_group_note', { visit_id: id } as never) as { id: string }; expect(await h.run(h.ana, 'start_group_note', { visit_id: id } as never)).toEqual(note);
    const g = await h.run(h.ana, 'get_group_notes', { id: note.id } as never) as { time: { start: string | null }; people: Array<{ member_id: string; came: boolean; attendance: string }> };
    expect(g.time.start).toBeNull(); expect(g.people.find((x) => x.member_id === late)).toMatchObject({ came: false, attendance: 'absent' }); expect((await view()).group!.session).toMatchObject({ id: note.id }); for (const c of [host, people[1]!, back]) c.close();
  });

  it('keeps one visit for a date of a repeating group, also after the date got a calendar row of its own', async () => {
    h.setNow('2027-07-05T16:00:00Z'); const one = await h.member({ last_name: 'Weekly' }); const at = new Date('2027-07-05T17:00:00Z');
    const event = String((await h.actions.createEvent(h.ana, { title: 'Weekly walk', kind: 'appointment', is_group: true, capacity: 5, class_topic: 'Walking', roster: [{ member_id: one, status: 'enrolled' }], staff_id: h.ana.user.id, start_at: at.toISOString(), end_at: new Date(at.getTime() + 45 * 60_000).toISOString(), rrule: 'FREQ=WEEKLY;COUNT=4', location_type: 'telehealth' } as never, { override_reason: 'Test' } as never)).event!.id).split('_')[0]!;
    const { expandRows, loadEventRow } = await import('../../src/modules/scheduling/events.js'); const row = (await loadEventRow(h.ana.agency.id, event))!; const { instances } = await expandRows(h.ana.agency.id, [row], new Date(at.getTime() - 1000), new Date(at.getTime() + 60_000), h.ana.agency.timezone); const ref = `${event}_${instances[0]!.key}`;
    h.setNow('2027-07-05T17:00:00Z'); const { id } = await h.visits.openForEvent(h.ana, ref); const view = await h.visits.visitView(h.ana, id); expect(view.group!.eventRef).toBe(ref);
    await h.run(h.ana, 'confirm_group_roll_call', { event_id: ref, topic: 'Walking', marks: [{ member_id: one, attendance: 'attended' }] } as never); const [own] = await h.db.query<{ id: string }>(`select id from o_calendar_event where series_id = $1`, [event]);
    expect(await h.visits.openForEvent(h.ana, ref)).toEqual({ id }); expect(await h.visits.openForEvent(h.ana, own!.id)).toEqual({ id }); const after = await h.visits.visitView(h.ana, id); expect(after.group!.members[0]).toMatchObject({ attendance: 'attended' }); expect(after.group!.eventRef).toBe(own!.id);
    const joined = await h.visits.publicJoin(String(row.telehealth_room), { name: 'Wes' }); expect((await h.db.query<{ visit_id: string }>(`select visit_id from visit_seat where id = $1`, [joined.seatId]))[0]!.visit_id).toBe(id);
    // Next week is a visit of its own, under the same link.
    h.setNow('2027-07-12T17:00:00Z'); const next = await h.visits.publicJoin(String(row.telehealth_room), { name: 'Wes' }); expect((await h.db.query<{ visit_id: string }>(`select visit_id from visit_seat where id = $1`, [next.seatId]))[0]!.visit_id).not.toBe(id);
  });

  it('asks a member who joins later about an observer who is already there, and tells only staff about a no', async () => {
    const r = await h.inRoom(await h.member(), '2027-06-30T16:00:00Z'); const care = await import('../../src/modules/visits/care.js'); await care.inviteStaff(h.ana, r.id, h.ben.user.id, 'observe'); const seat = await h.visits.staffSeat(h.ben, r.id); const ben = await h.connect(seat.ticket);
    r.host.send({ t: 'admit', seat: seat.seatId }); await r.guest.until((m) => m.t === 'observe' && m.state === 'asking'); r.guest.send({ t: 'observe_answer', seat: seat.seatId, agree: true }); await ben.until((m) => m.t === 'welcome' && m.state === 'admitted');
    const late = await h.visits.publicJoin(r.room, { name: 'Late L.' }); const lou = await h.connect(late.ticket); r.host.send({ t: 'admit', seat: late.seatId }); expect(await lou.until((m) => m.t === 'observe')).toMatchObject({ state: 'asking', name: 'Ben Cho' });
    expect(await ben.until((m) => m.t === 'welcome')).toMatchObject({ state: 'waiting' }); await r.guest.until((m) => m.t === 'peer_left' && m.id === seat.seatId);
    lou.send({ t: 'observe_answer', seat: seat.seatId, agree: false }); await r.host.until((m) => m.t === 'observe' && m.state === 'declined'); await ben.until((m) => m.t === 'message' && /declined/.test(m.text)); expect(r.guest.got.some((m) => m.t === 'observe' && m.state === 'declined')).toBe(false);
    for (const c of [ben, lou, r.host, r.guest]) c.close();
  });

  it('puts a document to sign on the member’s own screen, only after staff confirmed who they are', async () => {
    const esign = await import('../../src/modules/documents/esign.js'); const m = await h.member(); const r = await h.inRoom(m, '2027-05-18T16:00:00Z');
    const request = await esign.createRequest(h.admin, { memberId: m, name: 'ZZTEST release', text: { title: 'ZZTEST release', body: 'ZZTEST I agree.', footer: 'ZZTEST' }, signers: [{ kind: 'member', name: 'Zztest Vega', member_id: m }] } as never); await esign.sendRequest(h.admin, request.id, { quiet: true });
    const tasks = await share.memberTasks(h.ana, r.id); expect(tasks.to_sign).toMatchObject([{ request_id: request.id, title: 'ZZTEST release 2027-05-18', signer: 'Zztest Vega' }]);
    const [seat] = await h.db.query<{ id: string }>(`select id from visit_seat where visit_id = $1 and role = 'member'`, [r.id]); const [host] = await h.db.query<{ id: string }>(`select id from visit_seat where visit_id = $1 and role = 'host'`, [r.id]);
    const give = (to: string) => share.giveTask(h.ana, r.id, { seat: to, request_id: request.id, signer_id: tasks.to_sign[0]!.signer_id }); await expect(give(seat!.id)).rejects.toThrow(/Confirm who the member is/);
    await h.visits.saveChecks(h.ana, r.id, { identity: { identifiers: (await import('../../src/modules/visits/settings.js')).visitSettings(h.ana.agency).identifiers.slice(0, 2) } }); await expect(give(host!.id)).rejects.toThrow(/not in the visit/); await give(seat!.id);
    const task = await r.guest.until((x) => x.t === 'task'); expect(task).toMatchObject({ kind: 'sign', title: 'ZZTEST release 2027-05-18' }); const token = String(task.url).split('/sign/')[1]!; await esign.publicSample(token, 'test'); expect(await esign.publicConsent(token, true, '', 'test')).toBeTruthy();
    expect(r.host.got.some((x) => x.t === 'task')).toBe(false); r.host.close(); r.guest.close();
  });

  it('gives the member a form on their own screen, keeps a link sent before, and gives it to nobody else (TELE-041)', async () => {
    const forms = await import('../../src/modules/clinical/forms.js'); const { assign, assignmentLink } = await import('../../src/modules/forms/assign.js'); const m = await h.member(); const r = await h.inRoom(m, '2027-05-19T16:00:00Z');
    const made = async (key: string, who: string[]) => { const f = (await forms.createForm(h.admin, { key, name: `ZZTEST ${key}`, definition: { schema: 1, key, title: `ZZTEST ${key}`, languages: ['en'], pages: [{ key: 'p1', sections: [{ key: 's1', fields: [{ key: 'story', type: 'short_text', label: 'Story', required: true }] }] }], settings: { whoMayFill: who } } } as never)).form; await forms.publishForm(h.admin, f.id); return f.id; };
    const own = await made('zz_visit_form', ['member', 'staff']); const inside = await made('zz_staff_form', ['staff']);
    const list = await share.memberTasks(h.ana, r.id); expect(list.forms).toEqual([]); expect(list.more_forms.map((f) => f.form_id)).toContain(own); expect(list.more_forms.map((f) => f.form_id)).not.toContain(inside);
    const seat = async (role: string) => (await h.db.query<{ id: string }>(`select id from visit_seat where visit_id = $1 and role = $2`, [r.id, role]))[0]!.id; const to = await seat('member');
    await expect(share.giveTask(h.ana, r.id, { seat: to, form_id: own })).rejects.toThrow(/Confirm who the member is/);
    await h.visits.saveChecks(h.ana, r.id, { identity: { identifiers: (await import('../../src/modules/visits/settings.js')).visitSettings(h.ana.agency).identifiers.slice(0, 2) } });
    await expect(share.giveTask(h.ana, r.id, { seat: await seat('host'), form_id: own })).rejects.toThrow(/Only the member|not in the visit/); expect((await share.memberTasks(h.ana, r.id)).forms).toEqual([]);
    await share.giveTask(h.ana, r.id, { seat: to, form_id: own }); const task = await r.guest.until((x) => x.t === 'task'); expect(task).toMatchObject({ kind: 'form', title: 'ZZTEST zz_visit_form' }); expect(task.url).toMatch(/^\/form\/[\w-]{40,}$/);
    // Asked again, it is the same assignment, and what was sent before still opens.
    const [waits] = (await share.memberTasks(h.ana, r.id)).forms; await share.giveTask(h.ana, r.id, { seat: to, assignment_id: waits!.assignment_id }); await r.guest.until((x) => x.t === 'task'); expect((await share.memberTasks(h.ana, r.id)).forms).toHaveLength(1);
    expect((await h.db.query(`select 1 from form_link where target_id = $1`, [waits!.assignment_id])).length).toBe(2); expect(await h.kinds(r.id)).toContain('form_offered');
    const other = await assign(h.admin, { memberId: await h.member(), formId: own, send: 'none' }); await expect(share.giveTask(h.ana, r.id, { seat: to, assignment_id: other.assignment.id })).rejects.toThrow(); expect((await assignmentLink(h.ana, waits!.assignment_id)).path).toMatch(/^\/form\//);
    r.host.close(); r.guest.close();
  });
});
