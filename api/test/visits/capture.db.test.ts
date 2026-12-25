// Recording a session, against a real database and a real live room: what an agency needs before it can be turned on, who may be recorded,
// everyone's agreement, pause, a new person, a withdrawal, sealed sound and words, corrections, permissions, retention, legal hold, and the
// sessions outside the video room with spoken consent. Everyone here is fictional.
//   TEST_DATABASE_URL=postgres://localhost:5432/supportsync_test_main npx vitest run test/visits
import Fastify, { type FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { WebSocket } from 'ws';
import type { Ctx } from '../../src/lib/context.js';

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('recording a session', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let clock: typeof import('../../src/lib/clock.js'); let actions: typeof import('../../src/modules/scheduling/actions.js');
  let visits: typeof import('../../src/modules/visits/service.js'); let rec: typeof import('../../src/modules/visits/recordings.js'); let run: typeof import('../../src/platform/actions.js')['runAction'];
  let app: FastifyInstance; let admin: Ctx; let ana: Ctx; let ben: Ctx; let priya: Ctx; let tom: Ctx; let program: string;

  const setNow = (iso: string) => clock.setClockOffset(new Date(iso).getTime() - Date.now());
  const fresh = async (...list: Ctx[]) => { for (const c of list) c.agency = (await db.query<Ctx['agency']>(`select * from agency where id = $1`, [c.agency.id]))[0]!; };
  const connect = async (ticket: string) => {
    const got: Array<Record<string, any>> = []; const ws: WebSocket = await app.injectWS(`/api/visits/live?ticket=${ticket}`); ws.on('message', (d) => got.push(JSON.parse(d.toString())));
    const until = async (test: (m: Record<string, any>) => boolean, ms = 4000) => { const end = Date.now() + ms; while (Date.now() < end) { const i = got.findIndex(test); if (i >= 0) return got.splice(i, 1)[0]!; await new Promise((r) => setTimeout(r, 15)); } throw new Error(`No such message. Got: ${JSON.stringify(got).slice(0, 900)}`); };
    await until((m) => m.t === 'welcome'); return { got, until, send: (m: Record<string, unknown>) => ws.send(JSON.stringify(m)), close: () => ws.terminate() };
  };
  const member = async (more: Record<string, unknown> = {}, consents = ['telehealth_video', 'telehealth_audio', 'ai_assistance']) => {
    const m = await engine.createRecord(admin, 'member', { first_name: 'ZZTEST Zed', last_name: `Vega ${Math.random().toString(36).slice(2, 7)}`, date_of_birth: '1980-01-15', status: 'active', phone: '805-555-0142', care_manager_id: ana.user.id, ...more }, { system: true });
    for (const type of consents) await consent(m.id, type); return m.id;
  };
  const consent = (memberId: string, type: string) => engine.createRecord(admin, 'consent', { member_id: memberId, type, method: 'written', signed_on: '2027-03-01', signers: ['member'], signer_name: 'Zztest Vega' }, { system: true, skipHooks: true });
  const book = async (memberId: string, start: string, location = 'telehealth', ctx = ana) => { const at = new Date(start); return String((await actions.createEvent(ctx, { title: 'Check-in', kind: 'appointment', member_id: memberId, staff_id: ctx.user.id, start_at: at.toISOString(), end_at: new Date(at.getTime() + 30 * 60_000).toISOString(), location_type: location }, { force: true } as never)).event!.id); };
  /** A running video visit with the host and the member inside. */
  const inRoom = async (memberId: string, start: string) => {
    setNow(start); const event = await book(memberId, start); const { id } = await visits.openForEvent(ana, event); const [e] = await db.query<{ telehealth_room: string }>(`select telehealth_room from o_calendar_event where id = $1`, [event]);
    const host = await connect((await visits.staffSeat(ana, id)).ticket); const seat = await visits.publicJoin(e!.telehealth_room, { name: 'Zed R.' }); const guest = await connect(seat.ticket);
    host.send({ t: 'admit', seat: seat.seatId }); await guest.until((m) => m.t === 'welcome'); return { id, room: e!.telehealth_room, host, guest };
  };
  const state = (s: string, reason?: string) => (m: Record<string, any>) => m.t === 'recording' && m.state === s && (!reason || m.reason === reason);
  const kinds = async (id: string) => (await db.query<{ kind: string }>(`select kind from visit_log where visit_id = $1 order by at, id`, [id])).map((r) => r.kind);
  const trail = async (event: string) => (await db.query<{ action: string }>(`select action from audit_log where agency_id = $1 and action = $2`, [ana.agency.id, event])).length;
  const agree = async (r: Awaited<ReturnType<typeof inRoom>>) => { r.host.send({ t: 'recording_ask' }); await r.guest.until(state('asking')); r.guest.send({ t: 'recording_answer', agree: true }); const on = await r.host.until(state('on')); await r.guest.until(state('on')); return on; };

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true', PUBLIC_WEB_URL: 'https://app.example.test', CALENDAR_TOKEN_KEY: 'zztest-only-calendar-token-key-0123456789', MIGRATION_KEY: process.env.MIGRATION_KEY ?? 'zztest-only-migration-key-0123456789' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); clock = await import('../../src/lib/clock.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables(); await (await import('../../src/modules/scheduling/tables.js')).ensureSchedulingTables();
    actions = await import('../../src/modules/scheduling/actions.js'); visits = await import('../../src/modules/visits/service.js'); rec = await import('../../src/modules/visits/recordings.js'); run = (await import('../../src/platform/actions.js')).runAction;
    const access = await import('../../src/modules/scheduling/access.js'); const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js');
    const slug = `zztest-capture-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Capture Agency', slug, timezone: 'America/Los_Angeles' }); await (await import('../../src/modules/platform-console/tenant-info.js')).patchPlatformInfo(agency.id, { kind: 'demo' } as never); const [row] = await db.query<Ctx['agency']>(`select * from agency where id = $1`, [agency.id]);
    const person = async (name: string, key: string, all = false): Promise<Ctx> => {
      const id = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles[key]!, name, email: `${name.split(' ')[0]!.toLowerCase()}@${slug}.test`, password: 'violet-Harbor-lamp-1!' }); const [r] = await db.query<{ permissions: string[] }>(`select permissions from role where id = $1`, [agency.roles[key]]);
      const [m] = await db.query<{ id: string }>(`select id from membership where agency_id = $1 and user_id = $2`, [agency.id, id]); const permissions = new Set(r!.permissions);
      const ctx: Ctx = { user: { id, name, email: `${id}@x.test` }, agency: row!, membership: { id: m!.id, role_id: agency.roles[key]!, team_id: null, title: null, credentials: null, preferences: {} }, role: { id: agency.roles[key]!, key, name: key, record_access: all ? 'all' : 'team' }, permissions, can: (p: string) => permissions.has(p), ip: '127.0.0.1', userAgent: 'test' } as Ctx;
      await access.ensurePersonalCalendar(ctx); return ctx;
    };
    admin = await person('Avery Admin', 'agency_admin', true); ana = await person('Ana Ortiz', 'care_manager'); ben = await person('Ben Cho', 'care_manager'); priya = await person('Priya Privacy', 'privacy_officer', true); tom = await person('Tom Trainee', 'trainee', true);
    program = (await engine.createRecord(admin, 'program', { name: 'ZZTEST ECM', type: 'ecm' }, { system: true })).id;
    app = Fastify(); await app.register((await import('@fastify/websocket')).default); await app.register((await import('../../src/routes/visits.js')).visitRoutes); await app.ready(); setNow('2027-04-20T17:00:00Z');
  }, 180_000);
  afterAll(async () => { clock?.setClockOffset(0); await app?.close(); await new Promise((r) => setTimeout(r, 300)); await db?.pool.end(); });

  it('stays off until the agency has its answer, its consent form and a speech service, and says what is missing', async () => {
    const start = '2027-04-20T17:00:00Z'; const id = await member(); const r = await inRoom(id, start);
    r.host.send({ t: 'recording_ask' }); expect((await r.host.until((m) => m.t === 'error')).message).toMatch(/turned off/);
    await expect(run(admin, 'save_recording_rules', { recording: true })).rejects.toThrow(/onboarding question.*not answered.*No consent form in use asks for recording/);
    const { saveAnswer } = await import('../../src/modules/platform-console/readiness/questionnaire.js'); await saveAnswer(ana.agency.id, 'Q21', 'yes', { name: 'ZZTEST Owner', via: 'agency', userId: admin.user.id } as never);
    const { addStarterForms, allForms, saveForm } = await import('../../src/modules/consents/forms.js'); await addStarterForms(admin);
    // The starter form still has blanks, so it cannot be given to anybody, not even in a demo.
    await expect(run(admin, 'save_recording_rules', { recording: true })).rejects.toThrow(/fill|blank/i);
    const form = (await allForms(ana.agency.id)).find((f) => f.questions.some((q) => q.consent_type === 'recording'))!; const t = form.wording.english.texts; const fill = (s?: string) => (s ?? '').replace(/\[[\p{Lu}][^\]\p{Ll}]{2,}\]/gu, 'ZZTEST filled');
    await saveForm(admin, { form_key: form.key, name: form.name, consent_type: form.consent_type, valid_months: form.valid_months, body: fill(t.body), summary: fill(t.summary) || null, what_it_means: fill(t.what_it_means) || null, verbal_allowed: form.verbal_allowed, verbal_script: fill(t.verbal_script) || null, in_use: true, questions: form.questions.map((q) => ({ key: q.key, text: q.text, answers: q.answers, yes: q.yes, consent_type: q.consent_type })) } as never);
    await run(admin, 'save_recording_rules', { recording: true });
    await fresh(admin); await expect(run(admin, 'save_recording_rules', { transcription: true })).rejects.toThrow(/No speech-to-text service is connected/);
    await db.query(`update agency set settings = jsonb_set(settings, '{visits,speechToText}', '"simulator"') where id = $1`, [ana.agency.id]); await fresh(admin);
    await run(admin, 'save_recording_rules', { transcription: true }); await expect(run(ana, 'save_recording_rules', { recording: false })).rejects.toThrow();
    await fresh(admin, ana, ben, priya, tom); r.host.close(); r.guest.close();
  });

  it('records with everyone’s agreement, waits for a new person, pauses, and keeps sound and words sealed', async () => {
    const m = await member(); const r = await inRoom(m, '2027-04-21T17:00:00Z');
    expect((await agree(r)).consents.map((c: any) => [c.name, c.agreed])).toEqual([['Ana Ortiz', true], ['Zed R.', true]]);
    r.host.send({ t: 'recording_pause' }); expect(await r.guest.until(state('paused'))).toMatchObject({ why: 'host' }); r.host.send({ t: 'recording_resume' }); await r.guest.until(state('on'));
    // A new person: recording waits, and stays paused while somebody who said no is there.
    const late = await visits.publicJoin(r.room, { name: 'Late Guest' }); const g = await connect(late.ticket); r.host.send({ t: 'admit', seat: late.seatId });
    expect(await r.host.until(state('paused', 'joined'))).toMatchObject({ who: 'Late Guest', waitingFor: ['Late Guest'] }); expect(await r.guest.until(state('paused', 'joined'))).toMatchObject({ waitingFor: [], refusedBy: [] });
    g.send({ t: 'recording_answer', agree: false }); expect(await r.host.until(state('paused', 'new_declined'))).toMatchObject({ refusedBy: ['Late Guest'] }); expect(JSON.stringify(r.guest.got.filter((x) => x.t === 'recording'))).not.toMatch(/Late Guest/); r.host.send({ t: 'recording_resume' }); expect((await r.host.until((x) => x.t === 'error')).message).toMatch(/Late Guest has not agreed/);
    g.send({ t: 'leave' }); await r.host.until((x) => state('paused')(x) && !x.refusedBy.length); r.host.send({ t: 'recording_resume' }); await r.guest.until(state('on'));
    // Another one who agrees: it goes on by itself.
    const third = await visits.publicJoin(r.room, { name: 'Ivy Interpreter' }); const i = await connect(third.ticket); r.host.send({ t: 'admit', seat: third.seatId }); await r.guest.until(state('paused', 'joined')); i.send({ t: 'recording_answer', agree: true }); await r.guest.until(state('on'));
    r.host.send({ t: 'recording_stop' }); await r.guest.until(state('off', 'stopped'));
    await expect.poll(async () => (await db.query(`select 1 from visit_capture where visit_id = $1 and ended_at is not null`, [r.id])).length).toBe(1);
    const [c] = await db.query<{ consents: any[]; pauses: any[] }>(`select consents, pauses from visit_capture where visit_id = $1`, [r.id]); expect(c!.pauses).toHaveLength(3); expect(c!.pauses.every((p) => p.to)).toBe(true); expect(c!.consents.map((x) => x.name)).toContain('Ivy Interpreter');
    for (const a of ['start', 'pause', 'resume', 'stop']) expect(await trail(`visit.recording_${a}`)).toBeGreaterThan(0);

    await expect(rec.saveRecording(ana, r.id, { audio: Buffer.from('zz'), mime: 'video/webm', seconds: 3 })).rejects.toThrow(/Only an audio recording/);
    const saved = await rec.saveRecording(ana, r.id, { audio: Buffer.from('ZZTEST not real audio'), mime: 'audio/webm', seconds: 42 });
    const [raw] = await db.query<{ bytes: Buffer }>(`select convert_to(bytes, 'UTF8') as bytes from visit_recording where id = $1`, [saved.id]); expect(raw!.bytes.includes('ZZTEST')).toBe(false);
    const list = (await rec.recordings(ana, r.id)).recordings[0]!; expect(list).toMatchObject({ transcript_source: 'simulator', transcript_version: 1 }); expect(list.transcript![0]!.text).toMatch(/does not come from the recording/); expect(list.transcript!.map((s) => s.speaker)).toEqual(expect.arrayContaining(['Ana Ortiz', 'Zed R.']));
    expect((await db.query<{ sealed: Buffer }>(`select sealed from visit_transcript where recording_id = $1`, [saved.id]))[0]!.sealed.includes('pay stubs')).toBe(false);
    expect((await rec.recordingAudio(ana, r.id, saved.id!)).bytes.toString()).toBe('ZZTEST not real audio');
    // Corrected words are a new version; the machine's own stay.
    await run(ana, 'correct_session_transcript', { visit_id: r.id, recording_id: saved.id, version: 1, changes: [{ index: 2, text: 'Better than last month.' }, { index: 3, speaker: 'Zed R.' }] });
    await expect(run(ana, 'correct_session_transcript', { visit_id: r.id, recording_id: saved.id, version: 1, changes: [{ index: 2, text: 'Old copy' }] })).rejects.toThrow(/in the meantime/);
    const v = await rec.transcriptVersions(ana, r.id, saved.id!); expect(v.versions.map((x) => [x.version, x.by])).toEqual([[1, null], [2, 'Ana Ortiz']]); expect(v.versions[0]!.segments[2]!.text).toMatch(/six hours/);
    // Download, share and export are off for every role until they are given; a trainee never has them.
    await expect(rec.recordingAudio(admin, r.id, saved.id!, true)).rejects.toThrow(/does not allow you to download/); await expect(rec.exportTranscript(admin, r.id, saved.id!, 'txt')).rejects.toThrow(/does not allow you to export/);
    const all = (x: Ctx): Ctx => ({ ...x, can: (p) => ['recordings.download', 'recordings.share', 'transcripts.export'].includes(p) || x.can(p) });
    await expect(rec.recordingAudio(all(tom), r.id, saved.id!, true)).rejects.toThrow(); expect((await rec.recordingAudio(all(admin), r.id, saved.id!, true)).bytes.length).toBe(21);
    const txt = await rec.exportTranscript(all(admin), r.id, saved.id!, 'txt'); expect(txt.data.toString()).toMatch(/^Machine transcript\. Not a clinical record\./); expect((await rec.exportTranscript(all(admin), r.id, saved.id!, 'pdf')).data.subarray(0, 4).toString()).toBe('%PDF'); expect((await rec.exportTranscript(all(admin), r.id, saved.id!, 'docx')).data.subarray(0, 2).toString()).toBe('PK');
    // A colleague who is not on the visit learns nothing until it is shared, and only when they can open the member.
    await expect(rec.oneRecording(ben, r.id, saved.id!)).rejects.toThrow(/not found/i);
    const note = await rec.transcriptToNote(ana, r.id, saved.id!); expect(String((await engine.getRecord(ana, 'note', note.id)).narrative)).toMatch(/^Automated transcript|^Transcript \(simulated|Better than last month/);
    // A restricted note hides that a recording exists.
    await engine.updateRecord(ana, 'note', note.id, { sensitive: true, restriction_reason: 'other' }, { system: true }); const plain: Ctx = { ...admin, can: (p) => p !== 'phi.sensitive' && admin.can(p) };
    expect((await rec.recordings(plain, r.id)).recordings).toHaveLength(0); await engine.updateRecord(ana, 'note', note.id, { sensitive: false }, { system: true });
    // A legal hold stops deletion; afterwards sound and words can go one by one.
    const hold = await engine.createRecord(admin, 'legal_hold', { scope: 'member', ordered_by: 'ZZTEST Counsel', member_id: m, matter: 'ZZTEST hold', reason: 'ZZTEST' } as never, { system: true, skipHooks: true });
    await expect(rec.deleteRecording(ana, r.id, saved.id!, 'ZZTEST asked')).rejects.toThrow(/cannot be deleted. Ask your Privacy Officer/); await db.query(`update o_legal_hold set released_on = '2027-04-21' where id = $1`, [hold.id]);
    await expect(rec.deleteRecording(ana, r.id, saved.id!, '')).rejects.toThrow(/Reason is required/);
    expect((await rec.deleteRecording(ana, r.id, saved.id!, 'ZZTEST asked', 'audio')).recordings[0]).toMatchObject({ has_audio: false, transcript_version: 2 }); expect((await rec.deleteRecording(ana, r.id, saved.id!, 'ZZTEST asked', 'transcript')).recordings).toHaveLength(0);
    expect(await kinds(r.id)).toEqual(expect.arrayContaining(['recording_asked', 'recording_agreed', 'recording_started', 'recording_paused', 'recording_resumed', 'recording_declined', 'recording_stopped', 'recording_saved', 'transcript_made', 'recording_deleted', 'transcript_deleted']));
    for (const x of [r.host, r.guest, g, i]) x.close();
  });

  it('takes a no for the whole session, and asks what to do with the recorded part after a withdrawal', async () => {
    const r = await inRoom(await member(), '2027-04-22T17:00:00Z'); r.host.send({ t: 'recording_ask' }); await r.guest.until(state('asking')); r.guest.send({ t: 'recording_answer', agree: false }); await r.host.until(state('off', 'declined'));
    await expect.poll(async () => (await visits.refreshVisit(r.id))!.capture_declined?.name).toBe('Zed R.'); r.host.send({ t: 'recording_ask' }); expect((await r.host.until((m) => m.t === 'error')).message).toMatch(/declined recording/);
    await expect(rec.saveRecording(ana, r.id, { audio: Buffer.from('zz'), mime: 'audio/webm', seconds: 3 })).rejects.toThrow(/everyone’s consent/); r.host.close(); r.guest.close();
    const w = await inRoom(await member(), '2027-04-23T17:00:00Z'); await agree(w); w.guest.send({ t: 'recording_stop' }); await w.host.until(state('off', 'withdrawn')); await w.guest.until((m) => m.t === 'withdrawn_ask');
    const saved = await rec.saveRecording(ana, w.id, { audio: Buffer.from('ZZTEST part'), mime: 'audio/webm', seconds: 9 }); expect((await rec.recordings(ana, w.id)).recordings[0]).toMatchObject({ waits_for_member: true, transcript: null }); await expect(rec.recordingAudio(ana, w.id, saved.id!)).rejects.toThrow(/withdrew consent/);
    w.guest.send({ t: 'withdrawn_answer', choice: 'delete' }); await w.host.until((m) => m.t === 'withdrawn_done'); expect((await rec.recordings(ana, w.id)).recordings).toHaveLength(0); expect((await db.query<{ n: number }>(`select coalesce(octet_length(bytes), 0) as n from visit_recording where id = $1`, [saved.id]))[0]!.n).toBe(0);
    // The sound arrives after the answer: nothing is kept.
    expect(await rec.saveRecording(ana, w.id, { audio: Buffer.from('ZZTEST late'), mime: 'audio/webm', seconds: 9 })).toMatchObject({ id: null, discarded: true }); w.host.close(); w.guest.close();
  });

  it('refuses sensitive records and people who cannot agree themselves, and says why only to those who may know', async () => {
    const { sessionGate, askerOf } = await import('../../src/modules/visits/capture.js'); let day = 1;
    const gateOf = async (ctx: Ctx, memberId: string) => { const start = `2027-05-${String(++day).padStart(2, '0')}T17:00:00Z`; setNow(start); const { id } = await visits.openForEvent(ana, await book(memberId, start)); return sessionGate(ctx.agency, (await visits.refreshVisit(id))!, await askerOf(ctx.agency.id, ctx.user.id)); };
    expect((await gateOf(ana, await member())).transcription).toEqual([]);
    const held = await member({ safety_hold: true }); expect((await gateOf(ana, held)).recording.map((s) => s.text)).toEqual(['This session can’t be recorded. Write the note yourself.']); expect((await gateOf(priya, held)).recording[0]!.text).toMatch(/Safety hold/);
    await expect(run(admin, 'allow_recording_for_tag', { tag: 'part2', recording: true, ai: true, reason: 'ZZTEST' })).rejects.toThrow(); await expect(run(priya, 'allow_recording_for_tag', { tag: 'part2', recording: true, ai: true, reason: 'ZZTEST' })).rejects.toThrow(/Name the lawyer/);
    await run(priya, 'allow_recording_for_tag', { tag: 'safety_hold', recording: true, ai: false, reason: 'ZZTEST decided' }); await fresh(ana, admin, priya); const g = await gateOf(ana, held); expect(g.recording).toEqual([]); expect(g.transcription).toHaveLength(1);
    const child = await member({ date_of_birth: '2015-02-02' }); expect((await gateOf(ana, child)).recording[0]!.text).toMatch(/under 18, and no representative/);
    await engine.createRecord(admin, 'member_contact', { member_id: child, first_name: 'ZZTEST', last_name: 'Mother', relationship: 'parent', is_guardian: true, may_sign: true, authority_basis: 'Parent', authority_verified_on: '2027-03-01' }, { system: true, skipHooks: true });
    expect((await gateOf(ana, child)).recording[0]!.text).toMatch(/representative’s consent to recording is not on file/); await consent(child, 'recording'); expect((await gateOf(ana, child)).recording).toEqual([]);
    const noAi = await member({}, ['telehealth_video']); const n = await gateOf(ana, noAi); expect(n.recording).toEqual([]); expect(n.transcription[0]!.text).toMatch(/consent to AI note-taking is not on file/);
    await engine.createRecord(admin, 'consent', { member_id: noAi, type: 'ai_assistance', declined: true, declined_on: '2027-04-01' }, { system: true, skipHooks: true }); expect((await gateOf(ana, noAi)).transcription[0]!.text).toMatch(/said no to AI/);
    // Off for a role, then for the whole agency in one step.
    const role = ana.role.id; await run(admin, 'save_recording_rules', { except: { recording: { programs: [program], roles: [role], noteTypes: [] } } }); await fresh(ana, admin, priya); expect((await gateOf(ana, await member())).recording[0]!.text).toMatch(/turned off for your role/);
    await run(admin, 'save_recording_rules', { except: { recording: { programs: [], roles: [], noteTypes: [] } } }); await fresh(ana, admin, priya);
    const live = await inRoom(await member(), '2027-06-01T17:00:00Z'); await agree(live); await expect(run(ana, 'stop_all_recording', { reason: 'ZZTEST no' })).rejects.toThrow(); expect(await run(priya, 'stop_all_recording', { reason: 'ZZTEST review' })).toMatchObject({ ended: 1 }); await live.guest.until(state('off', 'stopped'));
    await fresh(ana, admin, priya); expect((await gateOf(ana, await member())).recording[0]!.text).toMatch(/stopped recording and AI notes for the whole agency/); await run(priya, 'allow_recording_again', { reason: 'ZZTEST done' }); await fresh(ana, admin, priya, ben, tom); live.host.close(); live.guest.close();
  });

  it('blocks telehealth without consent, runs a phone and an in-person session, and records with spoken answers', async () => {
    const m = await member({}, ['ai_assistance']); const start = '2027-06-10T17:00:00Z'; setNow(start); const video = await visits.openForEvent(ana, await book(m, start));
    await expect(visits.staffSeat(ana, video.id)).rejects.toMatchObject({ code: 'telehealth_consent' }); await visits.staffSeat(ana, video.id, null, true); await expect(visits.setOutcome(ana, video.id, { outcome: 'completed' })).rejects.toMatchObject({ code: 'telehealth_consent' });
    const spoken = { visit_id: video.id, agrees_video: true, agrees_audio: false, witness: 'Ben Cho', script_read: true }; await expect(run(ana, 'record_spoken_telehealth_consent', spoken)).rejects.toThrow();
    const { allForms, saveForm } = await import('../../src/modules/consents/forms.js'); const form = (await allForms(ana.agency.id)).find((f) => f.consent_type === 'telehealth_video')!; const t = form.wording.english.texts; const fill = (s?: string) => (s ?? '').replace(/\[[\p{Lu}][^\]\p{Ll}]{2,}\]/gu, 'ZZTEST filled');
    await saveForm(admin, { form_key: form.key, name: form.name, consent_type: form.consent_type, valid_months: form.valid_months, body: fill(t.body), summary: fill(t.summary) || null, what_it_means: fill(t.what_it_means) || null, verbal_allowed: true, verbal_script: fill(t.verbal_script) || null, in_use: true, questions: form.questions.map((q) => ({ key: q.key, text: q.text, answers: q.answers, yes: q.yes, consent_type: q.consent_type })) } as never);
    // The member's health plan has said that it accepts a recorded verbal consent (consents/verbal.ts).
    const plan = await engine.createRecord(admin, 'payer', { name: 'ZZTEST Verbal Plan', type: 'medi_cal_mcp', verbal_consent: 'yes', verbal_consent_ref: 'ZZTEST letter' } as never, { system: true, skipHooks: true }); await engine.createRecord(admin, 'coverage', { member_id: m, payer_id: plan.id, member_number: 'ZZ1', effective_date: '2027-01-01', status: 'active' } as never, { system: true, skipHooks: true });
    await run(ana, 'record_spoken_telehealth_consent', spoken); const view = await visits.visitView(ana, video.id); expect(view.checks.consent.missing).toEqual([]); expect(view.checks.consent.onFile).not.toBeNull(); await visits.setOutcome(ana, video.id, { outcome: 'completed' });

    // The member said yes to video and no to phone, so a phone visit is blocked for its own consent.
    setNow('2027-06-11T17:00:00Z'); const phone = await visits.openForEvent(ana, await book(m, '2027-06-11T17:00:00Z', 'phone')); await expect(run(ana, 'start_session', { visit_id: phone.id, people: [] })).rejects.toMatchObject({ code: 'telehealth_consent' }); await consent(m, 'telehealth_audio');
    await expect(run(ana, 'enter_phone_visit', { visit_id: phone.id, started_at: '2027-06-11T16:30:00Z', minutes: 45, phone: '805-555-0142', people: [{ name: 'Zztest Vega', role: 'Member' }] })).rejects.toThrow(/can’t be in the future/);
    await run(ana, 'enter_phone_visit', { visit_id: phone.id, started_at: '2027-06-11T16:30:00Z', minutes: 20, phone: '805-555-0142', people: [{ name: 'Zztest Vega', role: 'Member' }] }); expect(await kinds(phone.id)).toContain('entered_by_hand');
    const { startVisitNote } = await import('../../src/modules/visits/care.js'); const note = await engine.getRecord(ana, 'note', (await startVisitNote(ana, phone.id)).id); expect(note).toMatchObject({ contact_method: 'phone', duration_minutes: 20, start_time: '09:30:00', member_present: true });

    setNow('2027-06-12T17:00:00Z'); const home = await visits.openForEvent(ana, await book(m, '2027-06-12T17:00:00Z', 'member_home')); const people = [{ name: 'Zztest Vega', role: 'Member' }];
    await run(ana, 'start_session', { visit_id: home.id, people }); await expect(run(ana, 'start_session_recording', { visit_id: home.id, people: [] })).rejects.toThrow(/answer of each person/); expect(await run(ana, 'start_session_recording', { visit_id: home.id, people: [{ ...people[0], agreed: true }] })).toMatchObject({ recording: { state: 'on' }, declined: null });
    await run(ana, 'set_session_people', { visit_id: home.id, people: [...people, { name: 'Zztest Sister', role: 'Sister' }] }); expect((await visits.visitView(ana, home.id)).here).toMatchObject({ state: 'paused' }); await expect(run(ana, 'resume_session_recording', { visit_id: home.id, people: [] })).rejects.toThrow(/answer of Zztest Sister/);
    expect(await run(ana, 'resume_session_recording', { visit_id: home.id, people: [{ name: 'Zztest Sister', role: 'Sister', agreed: true }] })).toMatchObject({ recording: { state: 'on' } }); await run(ana, 'end_session', { visit_id: home.id }); expect((await visits.visitView(ana, home.id)).here).toBeNull();
    const saved = await rec.saveRecording(ana, home.id, { audio: Buffer.from('ZZTEST room'), mime: 'audio/webm', seconds: 30 }); expect(saved.id).toBeTruthy(); expect((await engine.getRecord(ana, 'note', (await startVisitNote(ana, home.id)).id))).toMatchObject({ contact_method: 'in_person', place_of_service: '12' });
  });

  it('deletes on schedule by the closest rule, counts from the signing, and waits for a legal hold', async () => {
    const { keepRule, dueAt } = await import('../../src/modules/visits/capture.js'); const rule = (days: number, program: string | null, noteType: string | null) => ({ what: 'audio' as const, from: 'signed' as const, days, program, noteType });
    expect(keepRule([rule(90, null, null), rule(30, 'p', null), rule(10, 'p', 'intake')], 'audio', 'p', 'intake')!.days).toBe(10); expect(keepRule([rule(90, null, null), rule(30, 'p', null)], 'audio', 'x', 'intake')!.days).toBe(90); expect(keepRule([], 'audio', null, null)).toBeNull(); expect(dueAt(rule(5, null, null), new Date(), null)).toBeNull();
    await run(admin, 'save_recording_rules', { keep: [{ what: 'audio', from: 'made', days: 30, program: null, noteType: null }, { what: 'transcript', from: 'signed', days: 0, program: null, noteType: null }] }); await fresh(ana, admin);
    const before = (await db.query(`select 1 from visit_recording where agency_id = $1 and deleted_at is null and audio_deleted_at is null`, [ana.agency.id])).length; expect(before).toBeGreaterThan(0); const s = await rec.storage(admin); expect(s).toMatchObject({ count: before, due: { audio: before } }); expect(s.bytes).toBeGreaterThan(0);
    expect(await rec.deleteDue(ana.agency, new Date('2027-06-20T00:00:00Z'))).toEqual({ audio: 0, transcripts: 0 }); const hold = await engine.createRecord(admin, 'legal_hold', { scope: 'agency', ordered_by: 'ZZTEST Counsel', matter: 'ZZTEST agency hold', reason: 'ZZTEST' } as never, { system: true, skipHooks: true });
    expect(await rec.deleteDue(ana.agency, new Date('2027-09-01T00:00:00Z'))).toEqual({ audio: 0, transcripts: 0 }); await db.query(`update o_legal_hold set released_on = '2027-06-21' where id = $1`, [hold.id]); expect((await rec.deleteDue(ana.agency, new Date('2027-09-01T00:00:00Z'))).audio).toBe(before);
  });

  it('puts names to the passages of the final transcript, and seals older rows', async () => {
    expect(rec.withSpeakers([{ at: 0, end: 4, speaker: '', text: 'Hello' }, { at: 5, end: 9, speaker: '', text: 'Hola' }, { at: 60, end: 62, speaker: '', text: 'far away' }], [{ at: 0, end: 4, speaker: 'Ana', role: 'host', language: 'en', text: '' }, { at: 5, end: 8, speaker: 'Zed', role: 'member', language: 'es', text: '' }])).toMatchObject([{ speaker: 'Ana' }, { speaker: 'Zed', language: 'es' }, { speaker: '' }]);
    const [v] = await db.query<{ id: string }>(`select id from video_visit where agency_id = $1 limit 1`, [ana.agency.id]); const [old] = await db.query<{ id: string }>(`insert into visit_recording (visit_id, agency_id, mime, bytes, size, recorded_by, created_at, transcript, transcript_source) values ($1, $2, 'audio/webm', $4, 10, $3, now(), '[{"at":0,"speaker":"","text":"ZZTEST words"}]', 'self_hosted') returning id`, [v!.id, ana.agency.id, ana.user.id, await (await import('../../src/platform/kept-files.js')).keepFile(ana.agency.id, Buffer.from('ZZTEST old'))]);
    expect(await rec.sealOld(ana.agency.id)).toBeGreaterThan(0); const [now_] = await db.query<{ sealed: boolean; transcript: unknown; bytes: Buffer }>(`select sealed, transcript, convert_to(bytes, 'UTF8') as bytes from visit_recording where id = $1`, [old!.id]); expect(now_).toMatchObject({ sealed: true, transcript: null }); expect(now_!.bytes.includes('ZZTEST')).toBe(false); expect((await rec.wordsOf(ana.agency.id, old!.id))!.segments[0]!.text).toBe('ZZTEST words');
  });
});
