// Joining a video visit by phone and calling a guest into it: who gets in, who hears what, and what is written down (TELE-012, 032, 036, 078).
import { createHmac } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { visitHarness } from './harness.js';

const url = process.env.TEST_DATABASE_URL; const KEYS = { SPEECH_TOKEN: 'zztest-speech-token-0123456789', VISIT_MEDIA_PROVIDER: 'livekit', LIVEKIT_URL: 'wss://media.example.test', LIVEKIT_API_KEY: 'zztestkey', LIVEKIT_API_SECRET: 'zztest-media-secret-0123456789', LIVEKIT_SIP_HOST: 'sip.example.test', TWILIO_AUTH_TOKEN: 'zztest-twilio', DEEPSEEK_API_KEY: 'stand-in-key' };
describe.skipIf(!url)('a video visit by phone', () => {
  let h: Awaited<ReturnType<typeof visitHarness>>; let dial: typeof import('../../src/modules/visits/dial-in.js'); let day = 3; const real = globalThis.fetch;
  const asked: Array<{ method: string; body: Record<string, unknown> }> = [];
  const media = vi.fn(async (address: unknown, init?: RequestInit) => { if (!String(address).startsWith('https://media.example.test/')) return real(address as string, init); const method = String(address).split('/').pop()!; asked.push({ method, body: JSON.parse(String(init!.body)) as Record<string, unknown> });
    return new Response(JSON.stringify(method === 'ListParticipants' ? { participants: [{ identity: 'sip_random', attributes: { seat: caller }, tracks: [{ sid: 'TR_1' }] }] } : {}), { status: 200 }); });
  let caller = '';
  const inRoom = async (more: Record<string, unknown> = {}) => h.inRoom(await h.member(more), `2027-06-${String(day++).padStart(2, '0')}T17:00:00Z`);
  const seatOf = (xml: string) => /X-Seat=([0-9a-f-]{36})/.exec(xml)?.[1] ?? /agree\/([0-9a-f-]{36})/.exec(xml)?.[1] ?? '';
  const phone = (visit: { id: string }) => h.db.query<{ dial_pin: string }>(`select dial_pin from video_visit where id = $1`, [visit.id]).then((r) => r[0]!.dial_pin);
  const setting = async (patch: Record<string, unknown>) => { await h.db.query(`update agency set settings = jsonb_set(settings, '{visits}', coalesce(settings->'visits', '{}'::jsonb) || $2::jsonb) where id = $1`, [h.ana.agency.id, JSON.stringify(patch)]); await h.fresh(h.admin, h.ana, h.ben); };
  beforeAll(async () => { Object.assign(process.env, KEYS); h = await visitHarness(url!); dial = await import('../../src/modules/visits/dial-in.js'); await setting({ phoneLine: '(805) 555-0100' }); vi.stubGlobal('fetch', media); }, 180_000);
  beforeEach(() => { asked.length = 0; });
  afterAll(async () => { vi.unstubAllGlobals(); await h?.close(); for (const k of Object.keys(KEYS)) delete process.env[k]; });

  it('gives a pass to the media server to people in the visit, and none to somebody who waits', async () => {
    const r = await inRoom(); r.guest.send({ t: 'media' }); const pass = await r.guest.until((m) => m.t === 'media'); expect(pass.url).toBe('wss://media.example.test');
    const [head, body, sign] = String(pass.token).split('.'); expect(sign).toBe(createHmac('sha256', KEYS.LIVEKIT_API_SECRET).update(`${head}.${body}`).digest('base64url'));
    const claims = JSON.parse(Buffer.from(body!, 'base64url').toString()) as { sub: string; exp: number; nbf: number; video: Record<string, unknown> }; expect(claims.video).toMatchObject({ room: r.id, roomJoin: true }); expect(claims.video.roomAdmin).toBeUndefined(); expect(claims.exp - claims.nbf).toBeLessThan(700);
    const waiting = await h.visits.publicJoin(r.room, { name: 'ZZTEST Late' }); const w = await h.connect(waiting.ticket); w.send({ t: 'media' }); await new Promise((x) => setTimeout(x, 200)); expect(JSON.stringify(w.got)).not.toContain('token');
    r.host.send({ t: 'private', on: true }); expect((await r.host.until((m) => m.t === 'private')).media).toBeUndefined();
  });

  it('takes the PIN of the visit only, and lets the caller wait until the host opens', async () => {
    const r = await inRoom(); const shown = await h.visits.publicInfo(r.room) as { dialIn: { number: string; pin: string } }; const pin = await phone(r); expect(shown.dialIn).toEqual({ number: '(805) 555-0100', pin });
    expect(await dial.pinEntered('+18055550100', pin === '111111' ? '222222' : '111111')).toContain('was not found'); expect(await dial.pinEntered('+18055550177', pin)).toContain('was not found');
    const xml = await dial.pinEntered('+18055550100', pin); caller = seatOf(xml); expect(xml).toContain(`sip:${r.id}@sip.example.test`); expect(xml).not.toMatch(/Zed|Vega|Capture/);
    await dial.lineChanged(caller, 'in-progress'); const list = await r.host.until((m) => m.t === 'waiting' && m.list.some((p: { id: string }) => p.id === caller)); expect(list.list.find((p: { id: string }) => p.id === caller).name).toBe('Phone');
    r.host.send({ t: 'admit', seat: caller }); const joined = await r.host.until((m) => m.t === 'peer_joined' && m.peer.id === caller); expect(joined.peer).toMatchObject({ name: 'Phone', guestRole: 'Audio only', phone: true, audioOnly: true, cam: false });
    r.host.send({ t: 'host_mute', seat: caller }); await r.guest.until((m) => m.t === 'peer_state' && m.id === caller && m.mic === false); expect(asked.at(-1)).toMatchObject({ method: 'MutePublishedTrack', body: { identity: 'sip_random', muted: true } });
    await dial.lineChanged(caller, 'completed'); await r.guest.until((m) => m.t === 'peer_left' && m.id === caller);
    const log = await h.db.query<{ kind: string; how: string }>(`select kind, how from visit_log where seat_id = $1 order by at, id`, [caller]); expect(log.map((l) => l.kind)).toEqual(expect.arrayContaining(['waiting', 'admitted', 'joined', 'left'])); expect(log.every((l) => l.how === 'audio_only')).toBe(true);
  });

  it('takes a removed caller off the line, and does not take them back', async () => {
    const r = await inRoom(); await h.visits.publicInfo(r.room); caller = seatOf(await dial.pinEntered('+18055550100', await phone(r))); await dial.lineChanged(caller, 'in-progress'); r.host.send({ t: 'admit', seat: caller }); await r.host.until((m) => m.t === 'peer_joined' && m.peer.id === caller);
    r.host.send({ t: 'remove', seat: caller }); await r.host.until((m) => m.t === 'peer_left' && m.id === caller); await vi.waitFor(() => expect(asked.map((a) => a.method)).toContain('RemoveParticipant')); expect(await dial.phoneAgreed(caller, '1')).toContain('has ended');
  });

  it('calls a guest from a running visit only, simulated here, and rings nobody whose number is not one', async () => {
    const r = await inRoom(); await expect(dial.callGuest(h.ana, r.id, { phone: '555-0199', role: 'Interpreter' })).rejects.toMatchObject({ fields: [expect.objectContaining({ path: 'phone' })] });
    expect(await dial.callGuest(h.ana, r.id, { phone: '805-555-0199', role: 'Interpreter' })).toEqual({ called: false, simulated: true });
    const [seat] = await h.db.query<{ id: string; state: string }>(`select id, state from visit_seat where visit_id = $1 and name = 'Interpreter'`, [r.id]); expect(await dial.guestAnswered(seat!.id, '')).toContain('Hangup'); caller = seat!.id;
    expect(await dial.guestAnswered(seat!.id, '1')).toContain(`X-Seat=${seat!.id}`); await dial.lineChanged(seat!.id, 'in-progress'); expect((await r.guest.until((m) => m.t === 'peer_joined' && m.peer.id === seat!.id)).peer).toMatchObject({ name: 'Interpreter', phone: true });
    const log = await h.db.query<{ detail: unknown }>(`select detail from visit_log where visit_id = $1`, [r.id]); expect(JSON.stringify(log)).not.toContain('0199');
    await expect(dial.callGuest(h.ben, r.id, { phone: '805-555-0199', role: 'Interpreter' })).rejects.toThrow();
  });

  it('asks a caller about recording: by keypad before they come in, or aloud with the host writing the answer down', async () => {
    await h.openGate(); await setting({ consentText: { en: 'ZZTEST recording notice.', es: '' }, consentApprovedBy: 'ZZTEST Lawyer', consentApprovedOn: '2027-01-01' }); const { visitSettings } = await import('../../src/modules/visits/settings.js');
    const r = await inRoom(); await h.visits.publicInfo(r.room); const first = await dial.pinEntered('+18055550100', await phone(r)); caller = seatOf(first); const asks = visitSettings(h.ana.agency).features.recording; expect(asks).toBe(true); expect(first).toContain('ZZTEST recording notice.'); expect(first).toContain('Press 1 to agree');
    // Said yes by keypad: the running recording goes on when they come in.
    expect(await dial.phoneAgreed(caller, '1')).toContain('X-Seat'); await h.agree(r); await dial.lineChanged(caller, 'in-progress'); r.host.send({ t: 'admit', seat: caller }); const on = await r.host.until((m) => m.t === 'recording' && m.consents.some((c: { name: string }) => c.name === 'Phone')); expect(on.state).toBe('on');
    // A guest who was called pressed nothing about recording: it waits for what they say, and only the host may write it down.
    await dial.callGuest(h.ana, r.id, { phone: '805-555-0199', role: 'Interpreter' }); const [seat] = await h.db.query<{ id: string }>(`select id from visit_seat where visit_id = $1 and name = 'Interpreter'`, [r.id]); await dial.lineChanged(seat!.id, 'in-progress');
    const paused = await r.host.until((m) => m.t === 'recording' && m.state === 'paused'); expect(paused.onPhone).toEqual([{ id: seat!.id, name: 'Interpreter' }]); r.guest.send({ t: 'recording_answer', agree: true, seat: seat!.id }); await new Promise((x) => setTimeout(x, 150)); expect(r.host.got.some((m) => m.t === 'recording' && m.state === 'on')).toBe(false);
    r.host.send({ t: 'recording_answer', agree: true, seat: seat!.id }); const again = await r.host.until((m) => m.t === 'recording' && m.state === 'on'); expect(again.consents.find((c: { name: string }) => c.name === 'Interpreter')).toMatchObject({ agreed: true, spoken: true });
  });

  it('takes nothing about a line from a caller who cannot sign as the phone service', async () => {
    const send = (signature: string) => h.app.inject({ method: 'POST', url: `/api/public/visit-dial/line/${caller}`, headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-twilio-signature': signature }, payload: 'CallStatus=completed' }); expect((await send('wrong')).statusCode).toBe(403);
    const { publicApiUrl } = await import('../../src/modules/messaging/service.js'); expect((await send(createHmac('sha1', KEYS.TWILIO_AUTH_TOKEN).update(`${publicApiUrl()}/api/public/visit-dial/line/${caller}CallStatuscompleted`).digest('base64'))).statusCode).toBe(200);
  });

  it('offers no phone and no captions in a visit about a sensitive service while those companies keep data outside California (TELE-062)', async () => {
    const { captionProblem } = await import('../../src/modules/visits/speech.js'); const { patchPlatformInfo } = await import('../../src/modules/platform-console/tenant-info.js'); const { approveService } = await import('../approve-service.js');
    const r = await inRoom(); const visit = (await h.visits.refreshVisit(r.id))!; const pin = await phone(r); await approveService('texting', 'twilio'); await approveService('speech', 'self_hosted'); const { visitSettings } = await import('../../src/modules/visits/settings.js'); await setting({ speechToText: 'self_hosted' }); await approveService('media', 'livekit');
    const plain = await h.db.query<{ settings: unknown }>(`select settings from agency where id = $1`, [h.ana.agency.id]); await patchPlatformInfo(h.ana.agency.id, { kind: 'production', baaReference: 'ZZTEST BAA', baaRecordedAt: '2026-11-01' } as never); await h.fresh(h.ana);
    expect((await h.visits.publicInfo(r.room) as { dialIn: unknown }).dialIn).toBeTruthy();
    const { inAgency } = await import('../../src/db/scope.js'); await inAgency(h.ana.agency.id, () => h.db.query(`update o_calendar_event set sensitive_tags = '{sensitive_service}' where id = $1`, [visit.event_id]));
    expect((await h.visits.publicInfo(r.room) as { dialIn: unknown }).dialIn ?? null).toBeNull(); expect(await dial.pinEntered('+18055550100', pin)).not.toContain('sip:'); await expect(dial.callGuest(h.ana, r.id, { phone: '805-555-0199', role: 'Interpreter' })).rejects.toThrow(/number|phone|line/i);
    expect(await captionProblem(h.ana.agency, visitSettings(h.ana.agency), visit)).toBe('Captions are not available in this visit.');
    await h.db.query(`update pc_processor set in_california = true`); expect((await h.visits.publicInfo(r.room) as { dialIn: unknown }).dialIn).toBeTruthy();
    await h.db.query(`update agency set settings = $2 where id = $1`, [h.ana.agency.id, plain[0]!.settings]); await h.fresh(h.ana); r.host.close(); r.guest.close();
  });
});
