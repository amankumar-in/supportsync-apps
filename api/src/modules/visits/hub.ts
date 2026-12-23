// The live room: who is connected to a visit right now, the waiting room, host actions and the messages that let
// two devices find each other. Sound and picture do not pass through here.
//
// One server process keeps the rooms in memory. Facts that must last (who joined and left, admits, removals, the
// switch to audio only) are written to the visit log as they happen.
import type { WebSocket } from 'ws';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { audit } from '../../platform/audit.js';
import { notify, registerNotificationEvent } from '../messaging/notify.js';
import { loadEventRow } from '../scheduling/events.js';
import { askerOf, pauseCapture, resumeCapture, sealBytes, sessionGate, startCapture, stopCapture, type Agreed } from './capture.js';
import { mediaProvider } from './media.js';
import { agencyOf, endVisit, refreshVisit, seatByTicket, touchSeat, writeLog, type SeatRow, type VisitRow } from './service.js';
import { visitSettings } from './settings.js';

registerNotificationEvent({ key: 'visit.waiting', group: 'Video visits', label: 'Someone is waiting for a video visit of mine', defaults: { push: true } });

interface Live { mic: boolean; cam: boolean; sharing: boolean; hand: number | null; audioOnly: boolean; quality: 'good' | 'fair' | 'poor' | null }
interface Conn { seat: SeatRow; socket: WebSocket; live: Live; alive: boolean }
/** One line drawn on the shared whiteboard. Points are fractions of the board's width and height, so every screen size shows the same drawing. */
interface Stroke { id: string; by: string; color: string; width: number; points: number[] }
/** The whiteboard lives only while the room does: it is never written to the database or the visit log. */
interface Board { open: boolean; everyone: boolean; strokes: Stroke[] }
/** Breakout rooms: the people of one visit split into smaller rooms. Someone with no place is in the main room. */
interface Breakout { active: boolean; rooms: Array<{ id: string; name: string }>; place: Map<string, string> }
/** Sound recording for the visit note. It runs only while every person in the visit has agreed: it waits when somebody new comes in, and
 *  ends when a person takes their agreement back. `id` is the run in visit_capture; `words` says that the devices also send speech for the transcript. */
interface Recording { state: 'off' | 'asking' | 'on' | 'paused'; id: string | null; by: string | null; bySeat: string | null; why: 'host' | 'joined' | null; words: boolean; answers: Map<string, Agreed> }
interface Room { visitId: string; agencyId: string; conns: Map<string, Conn>; spotlight: string | null; hands: number; board: Board; breakout: Breakout; recording: Recording; captions: NodeJS.Timeout | null; live: LiveCaptions | null; inFlight: Map<string, number>; language: string; vocabulary: string[]; /** Who took their agreement back and still says what happens to the part already recorded. */ asked: Map<string, string> }
/** Captions made from what people say: each person's device sends its own speech, so every line has a name. */
interface LiveCaptions { language: string }
const noRecording = (): Recording => ({ state: 'off', id: null, by: null, bySeat: null, why: null, words: false, answers: new Map() });
const missing = (room: Room) => admitted(room).filter((c) => !room.recording.answers.get(c.seat.id)?.agreed);
const recordingOut = (room: Room, extra: Record<string, unknown> = {}) => { const r = room.recording; return { t: 'recording', state: r.state, id: r.id, by: r.by, hostSeat: r.bySeat, why: r.why, words: r.words && r.state === 'on',
  waitingFor: ['asking', 'paused'].includes(r.state) ? admitted(room).filter((c) => !r.answers.has(c.seat.id)).map((c) => c.seat.name) : [], refusedBy: r.state === 'paused' ? admitted(room).filter((c) => r.answers.get(c.seat.id)?.agreed === false).map((c) => c.seat.name) : [], consents: [...r.answers.values()], ...extra }; };
const actor = (seat: SeatRow) => ({ id: seat.user_id, name: seat.name, device: seat.device });
const stopCaptions = (room: Room) => { if (room.captions || room.live) { if (room.captions) clearInterval(room.captions); room.captions = null; room.live = null; broadcast(room, { t: 'captions', on: false }); } };
const MAIN = 'main';
const groupOf = (room: Room, seatId: string) => (room.breakout.active ? room.breakout.place.get(seatId) ?? MAIN : MAIN);
const together = (room: Room, a: string, b: string) => groupOf(room, a) === groupOf(room, b);
const BOARD_COLORS = ['#1f2937', '#1d4ed8', '#b91c1c', '#15803d', '#b45309', '#7e22ce'];
const MAX_STROKES = 1500;
function readStroke(raw: unknown, by: string): Stroke | null {
  const s = (raw ?? {}) as Record<string, unknown>;
  const id = typeof s.id === 'string' && /^[A-Za-z0-9_-]{6,40}$/.test(s.id) ? s.id : null;
  const points = Array.isArray(s.points) ? s.points : null;
  if (!id || !points || points.length < 2 || points.length > 1200 || points.length % 2 !== 0) return null;
  if (!points.every((n) => typeof n === 'number' && Number.isFinite(n) && n >= -0.05 && n <= 1.05)) return null;
  return { id, by, color: BOARD_COLORS.includes(String(s.color)) ? String(s.color) : BOARD_COLORS[0]!, width: Math.min(12, Math.max(1, Number(s.width) || 3)), points: points.map((n) => Math.round((n as number) * 10000) / 10000) };
}
const rooms = new Map<string, Room>();

const send = (conn: Conn | undefined, message: Record<string, unknown>) => { if (conn && conn.socket.readyState === 1) conn.socket.send(JSON.stringify(message)); };
const isHost = (seat: SeatRow) => seat.role === 'host';
const admitted = (room: Room) => [...room.conns.values()].filter((c) => c.seat.state === 'admitted');
const peerOf = (c: Conn) => ({ id: c.seat.id, name: c.seat.name, role: c.seat.role, guestRole: c.seat.guest_role, ...c.live });
const waitingList = (room: Room) => [...room.conns.values()].filter((c) => c.seat.state === 'waiting').map((c) => ({ id: c.seat.id, name: c.seat.name, role: c.seat.guest_role ?? c.seat.role, since: c.seat.joined_at, consent: c.seat.consent ?? null }));
/** Only hosts learn who is waiting. People waiting never learn of each other. */
const tellHosts = (room: Room) => { const list = waitingList(room); for (const c of admitted(room)) if (isHost(c.seat)) send(c, { t: 'waiting', list }); };
const broadcast = (room: Room, message: Record<string, unknown>, except?: string) => { for (const c of admitted(room)) if (c.seat.id !== except) send(c, message); };
/** To the people who can see and hear this person: everyone, or their breakout room. */
const broadcastNear = (room: Room, from: Conn, message: Record<string, unknown>, includeSelf = true) => { for (const c of admitted(room)) if ((includeSelf || c.seat.id !== from.seat.id) && together(room, c.seat.id, from.seat.id)) send(c, message); };
/** What each person is told about breakout rooms: hosts see every room and who is in it; everyone else sees only their own. */
function tellBreakout(room: Room): void {
  const b = room.breakout;
  for (const c of admitted(room)) {
    const mine = groupOf(room, c.seat.id);
    const name = mine === MAIN ? 'Main room' : b.rooms.find((r) => r.id === mine)?.name ?? 'Room';
    send(c, { t: 'breakout', active: b.active, mine: b.active ? { id: mine, name } : null,
      rooms: b.active && isHost(c.seat) ? [{ id: MAIN, name: 'Main room' }, ...b.rooms].map((r) => ({ ...r, seats: admitted(room).filter((x) => groupOf(room, x.seat.id) === r.id).map((x) => ({ id: x.seat.id, name: x.seat.name, host: isHost(x.seat) })) })) : undefined });
  }
}
/** Applies a change to who is in which room, then connects and disconnects exactly the pairs it affects. */
function regroup(room: Room, change: () => void): void {
  const before = new Map(admitted(room).map((c) => [c.seat.id, groupOf(room, c.seat.id)]));
  change();
  const list = admitted(room);
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
    const a = list[i]!; const b = list[j]!;
    const was = before.get(a.seat.id) === before.get(b.seat.id); const now = together(room, a.seat.id, b.seat.id);
    if (was && !now) { send(a, { t: 'peer_left', id: b.seat.id }); send(b, { t: 'peer_left', id: a.seat.id }); }
    if (!was && now) { send(a, { t: 'peer_joined', peer: peerOf(b) }); send(b, { t: 'peer_joined', peer: peerOf(a) }); }
  }
  tellBreakout(room);
}

const text = (value: unknown, max: number) => (typeof value === 'string' ? value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, max) : '');

async function hostAudit(conn: Conn, visit: VisitRow, action: string, summary: string): Promise<void> {
  await audit({ agencyId: visit.agency_id, userId: conn.seat.user_id, userName: conn.seat.name, action: `visit.${action}`, object: 'calendar_event', recordId: visit.event_id, recordLabel: 'Video visit', summary, ip: 'visit', userAgent: conn.seat.device ?? 'visit' });
}

/** Everybody agreed: the recording starts, or goes on after somebody new came in. */
async function goOn(room: Room, visit: VisitRow, seat: SeatRow): Promise<void> {
  const r = room.recording;
  if (missing(room).length) return;
  const consents = [...r.answers.values()];
  if (r.state === 'asking') {
    r.id = await startCapture(visit, actor(seat), consents);
    // Somebody may have come in or gone while the start was written.
    if (room.recording !== r) { await stopCapture(visit, r.id, actor(seat), 'ended before it began'); return; }
    if (missing(room).length) { r.state = 'paused'; r.why = 'joined'; await pauseCapture(visit, r.id, actor(seat), 'somebody joined'); return; }
    r.state = 'on'; await writeLog(visit, { kind: 'recording_started', seat, detail: { consents } });
  } else if (r.state === 'paused' && r.id) {
    r.state = 'on'; r.why = null; await resumeCapture(visit, r.id, actor(seat), consents); await writeLog(visit, { kind: 'recording_resumed', seat });
  }
}
/** Ends a recording for everybody. The words are said to all of them. */
async function endRecording(room: Room, visit: VisitRow | null, seat: SeatRow, reason: 'stopped' | 'left' | 'withdrawn' | 'ended', why: string, withdrawn: Parameters<typeof stopCapture>[4] = null): Promise<void> {
  const was = room.recording; if (was.state === 'off') return;
  room.recording = noRecording(); broadcast(room, recordingOut(room, { reason, who: seat.name, endedId: was.id }));
  if (!visit || !was.id) return;
  // Every answer given so far stays with the recording, also one that came in at this very moment.
  await query(`update visit_capture set consents = $2 where id = $1`, [was.id, JSON.stringify([...was.answers.values()])]);
  await stopCapture(visit, was.id, actor(seat), why, withdrawn);
  await writeLog(visit, { kind: 'recording_stopped', seat, detail: { reason: why } });
}
/** Somebody is in the visit who was never asked: a running recording waits until they answer. */
async function askNewcomer(room: Room, visit: VisitRow, c: Conn): Promise<void> {
  const r = room.recording; if (r.state === 'off' || r.answers.has(c.seat.id)) return;
  const ran = r.state === 'on'; if (ran) { r.state = 'paused'; r.why = 'joined'; }
  broadcast(room, recordingOut(room, { reason: 'joined', who: c.seat.name }));
  if (ran && r.id) { await pauseCapture(visit, r.id, actor(c.seat), `${c.seat.name} joined`); await writeLog(visit, { kind: 'recording_paused', seat: c.seat, detail: { reason: `${c.seat.name} joined` } }); }
}
/** The Privacy Officer stopped recording for the agency: every running one ends now. */
export async function stopAgencyRecordings(agencyId: string, who: { id: string; name: string }): Promise<number> {
  let n = 0;
  for (const room of rooms.values()) if (room.agencyId === agencyId && room.recording.state !== 'off') {
    const was = room.recording; const visit = await refreshVisit(room.visitId); n++;
    room.recording = noRecording(); broadcast(room, recordingOut(room, { reason: 'stopped', who: who.name, endedId: was.id }));
    if (visit && was.id) { await stopCapture(visit, was.id, who, 'stopped for the whole agency'); await writeLog(visit, { kind: 'recording_stopped', label: who.name, userId: who.id, detail: { reason: 'stopped for the whole agency' } }); }
  }
  return n;
}

function welcome(room: Room, conn: Conn, visit: VisitRow, waitingMessage: string): void {
  const inRoom = conn.seat.state === 'admitted';
  send(conn, {
    t: 'welcome', you: { id: conn.seat.id, name: conn.seat.name, role: conn.seat.role, guestRole: conn.seat.guest_role }, state: conn.seat.state, locked: visit.locked, modality: visit.modality,
    peers: inRoom ? admitted(room).filter((c) => c.seat.id !== conn.seat.id && together(room, c.seat.id, conn.seat.id)).map(peerOf) : [], spotlight: inRoom ? room.spotlight : null,
    waiting: inRoom && isHost(conn.seat) ? waitingList(room) : undefined, waitingMessage: inRoom ? undefined : waitingMessage,
    topology: mediaProvider().topology, maxParticipants: mediaProvider().maxParticipants,
    board: inRoom ? room.board : undefined, recording: inRoom ? recordingOut(room) : undefined,
    captions: inRoom && (room.live || room.captions) ? { on: true, test: !room.live, live: Boolean(room.live) } : undefined,
  });
}

/** Connects one seat. The message listener is attached before any waiting, so nothing sent early is lost. */
export function attach(socket: WebSocket, ticket: string): void {
  let conn: Conn | null = null; let room: Room | null = null;
  const queued: string[] = [];
  socket.on('message', (raw, isBinary) => {
    // A binary message is one stretch of a person's speech, for live captions.
    if (isBinary) { if (conn && room) void speech(room, conn, Buffer.isBuffer(raw) ? raw : Buffer.concat(raw as Buffer[])).catch(() => undefined); return; }
    const body = raw.toString();
    if (body.length > 64_000) return;
    if (!conn) { if (queued.length < 50) queued.push(body); return; }
    void handle(room!, conn, body).catch(() => send(conn!, { t: 'error', message: 'That did not work. Please try again.' }));
  });
  socket.on('close', () => { if (conn && room) void depart(room, conn, false).catch(() => undefined); });
  socket.on('pong', () => { if (conn) conn.alive = true; });
  void (async () => {
    const found = await seatByTicket(ticket);
    if (!found) { socket.send(JSON.stringify({ t: 'gone', reason: 'invalid' })); socket.close(); return; }
    let { seat } = found; const { visit } = found;
    if (seat.state === 'removed') { socket.send(JSON.stringify({ t: 'removed' })); socket.close(); return; }
    if (visit.status === 'ended') { socket.send(JSON.stringify({ t: 'ended' })); socket.close(); return; }
    const agency = await agencyOf(visit.agency_id);
    const settings = visitSettings(agency ?? { settings: {} });
    room = rooms.get(visit.id) ?? { visitId: visit.id, agencyId: visit.agency_id, conns: new Map(), spotlight: null, hands: 0, board: { open: false, everyone: false, strokes: [] }, breakout: { active: false, rooms: [], place: new Map() }, recording: noRecording(), captions: null, live: null, inFlight: new Map(), language: settings.speechLanguage, vocabulary: settings.capture.vocabulary, asked: new Map() };
    rooms.set(visit.id, room);
    const earlier = room.conns.get(seat.id);
    if (earlier) { earlier.socket.removeAllListeners('close'); try { earlier.socket.close(); } catch { /* already closed */ } }
    // Back after a drop: the same seat, in the visit again without the waiting room.
    const wasIn = Boolean(seat.admitted_at); const returning = seat.state === 'left' || Boolean(seat.left_at);
    seat = await touchSeat(seat.id, { state: wasIn ? 'admitted' : 'waiting', back: true });
    conn = { seat, socket, live: earlier?.live ?? { mic: false, cam: false, sharing: false, hand: null, audioOnly: false, quality: null }, alive: true };
    room.conns.set(seat.id, conn);
    welcome(room, conn, visit, settings.waitingMessage[seat.language === 'es' ? 'es' : 'en']);
    if (seat.state === 'admitted') {
      broadcastNear(room, conn, { t: 'peer_joined', peer: peerOf(conn) }, false);
      if (room.breakout.active) tellBreakout(room);
      if (!earlier) await writeLog(visit, { kind: returning ? 'rejoined' : 'joined', seat });
      await askNewcomer(room, visit, conn);
    } else {
      tellHosts(room);
      if (!earlier && !returning) await arrived(visit, seat, room);
    }
    for (const body of queued.splice(0)) await handle(room, conn, body).catch(() => undefined);
  })().catch(() => { try { socket.close(); } catch { /* closed */ } });
}

/** A new arrival: the waiting list updates, and the appointment's staff get a notification with no health detail. */
async function arrived(visit: VisitRow, seat: SeatRow, room: Room): Promise<void> {
  await writeLog(visit, { kind: 'waiting', seat });
  if (admitted(room).some((c) => isHost(c.seat))) return;
  const row = await loadEventRow(visit.agency_id, visit.event_id);
  const staff = [...new Set([visit.host_id, row?.staff_id, row?.organizer_id].filter((x): x is string => Boolean(x)))];
  for (const userId of staff) await notify(visit.agency_id, userId, { event: 'visit.waiting', kind: 'calendar', title: 'Someone is waiting for a video visit', body: 'Open the visit to let them in.', link: `/visits/${visit.id}`, urgent: true }).catch(() => undefined);
}

async function depart(room: Room, conn: Conn, chose: boolean): Promise<void> {
  if (room.conns.get(conn.seat.id) !== conn) return;
  room.conns.delete(conn.seat.id);
  const visit = await refreshVisit(room.visitId);
  if (conn.seat.state === 'admitted') {
    broadcast(room, { t: 'peer_left', id: conn.seat.id });
    if (room.breakout.active) tellBreakout(room);
    if (room.spotlight === conn.seat.id) { room.spotlight = null; broadcast(room, { t: 'spotlight', id: null }); }
    await touchSeat(conn.seat.id, { state: 'left', left: true });
    if (visit) await writeLog(visit, { kind: chose ? 'left' : 'disconnected', seat: conn.seat });
  } else if (conn.seat.state === 'waiting') {
    await touchSeat(conn.seat.id, { state: 'left', left: true });
    if (visit) await writeLog(visit, { kind: 'left_waiting_room', seat: conn.seat });
    tellHosts(room);
  }
  // The person recording left, or the last person did: recording and captions end with them.
  if (room.recording.state !== 'off') {
    if (room.recording.bySeat === conn.seat.id || !admitted(room).length) await endRecording(room, visit, conn.seat, 'left', 'the person recording left');
    else if (visit && conn.seat.state === 'admitted') {
      // The one whose answer was missing is gone: a first question is then settled; a paused recording goes on when the host says so.
      if (room.recording.state === 'asking') await goOn(room, visit, conn.seat);
      broadcast(room, recordingOut(room));
    }
  }
  if (!room.conns.size) { stopCaptions(room); rooms.delete(room.visitId); }
}

// Text a speech model tends to write for silence or noise. A short stretch that is only this is dropped.
const NOISE = /^(thank you\.?|thanks for watching[.!]?|you|bye\.?|\.+|gracias\.?|subtítulos .*|\[.*\]|\(.*\))$/i;
const PCM_BYTES_PER_SECOND = 32_000;

/** One stretch of one person's speech (16 kHz mono 16-bit PCM) becomes a caption line for the people who can hear them. */
async function speech(room: Room, conn: Conn, pcm: Buffer): Promise<void> {
  const live = room.live; const run = room.recording.state === 'on' && room.recording.words ? room.recording : null;
  if ((!live && !run) || conn.seat.state !== 'admitted') return;
  if (pcm.length < PCM_BYTES_PER_SECOND * 0.3 || pcm.length > PCM_BYTES_PER_SECOND * 13) return;
  // At most two stretches from one person at a time: a slow answer must not pile up behind someone who keeps talking.
  const running = room.inFlight.get(conn.seat.id) ?? 0;
  if (running >= 2) return;
  room.inFlight.set(conn.seat.id, running + 1);
  const at = now();
  try {
    const { transcribeLive } = await import('./speech.js');
    const heard = await transcribeLive(pcm, room.language, room.vocabulary);
    if (!heard) return;
    if (NOISE.test(heard.text) && pcm.length < PCM_BYTES_PER_SECOND * 2.5) return;
    if (live && room.live === live) broadcastNear(room, conn, { t: 'caption', seat: conn.seat.id, name: conn.seat.name, text: heard.text, at: at.toISOString() });
    // Lines are kept for the note only while the visit is being recorded and its words may be written down, which everyone agreed to.
    if (run?.id && room.recording === run) {
      await query(`insert into visit_caption (visit_id, agency_id, at, seconds, seat_id, speaker, role, language, text, sealed, capture_id) values ($1, $2, $3, $4, $5, $6, $7, $8, '', $9, $10)`,
        [room.visitId, room.agencyId, at, pcm.length / PCM_BYTES_PER_SECOND, conn.seat.id, conn.seat.name, conn.seat.guest_role ?? conn.seat.role, heard.language, await sealBytes(room.agencyId, Buffer.from(heard.text.slice(0, 2000))), run.id]);
    }
  } catch {
    // Busy or unreachable: this line is skipped. Captions are an aid; the visit goes on without them.
  } finally {
    const left = (room.inFlight.get(conn.seat.id) ?? 1) - 1;
    if (left > 0) room.inFlight.set(conn.seat.id, left); else room.inFlight.delete(conn.seat.id);
  }
}

async function handle(room: Room, conn: Conn, body: string): Promise<void> {
  let m: Record<string, unknown>;
  try { m = JSON.parse(body) as Record<string, unknown>; } catch { return; }
  const kind = String(m.t ?? '');
  if (kind === 'ping') { send(conn, { t: 'pong', at: m.at ?? null }); return; }
  if (kind === 'leave') { await depart(room, conn, true); try { conn.socket.close(); } catch { /* closed */ } return; }
  const inRoom = conn.seat.state === 'admitted';
  const host = inRoom && isHost(conn.seat);
  const target = typeof m.seat === 'string' ? room.conns.get(m.seat) : undefined;
  const visit = async () => (await refreshVisit(room.visitId))!;

  if (!inRoom) return; // a person waiting can only wait, leave, or be written to
  switch (kind) {
    case 'signal': {
      const to = typeof m.to === 'string' ? room.conns.get(m.to) : undefined;
      if (to && to.seat.state === 'admitted' && together(room, to.seat.id, conn.seat.id)) send(to, { t: 'signal', from: conn.seat.id, data: m.data });
      return;
    }
    case 'state': {
      const before = conn.live;
      const next: Live = { mic: m.mic === true, cam: m.cam === true, sharing: m.sharing === true, hand: m.hand === true ? before.hand ?? ++room.hands : null, audioOnly: m.audioOnly === true, quality: ['good', 'fair', 'poor'].includes(String(m.quality)) ? (m.quality as Live['quality']) : null };
      conn.live = next;
      broadcast(room, { t: 'peer_state', id: conn.seat.id, ...next });
      // The switch to audio only is a fact for the log, shown to both sides, with the time.
      if (next.audioOnly !== before.audioOnly) {
        const seat = await touchSeat(conn.seat.id, { how: next.audioOnly ? 'audio_only' : 'video' }); conn.seat = seat;
        await writeLog(await visit(), { kind: next.audioOnly ? 'audio_only' : 'video_restored', seat, detail: { reason: text(m.reason, 80) || null } });
      }
      if (next.sharing !== before.sharing) await writeLog(await visit(), { kind: next.sharing ? 'screen_share_started' : 'screen_share_stopped', seat: conn.seat });
      return;
    }
    case 'chat': {
      const message = text(m.text, 2000);
      if (message) broadcastNear(room, conn, { t: 'chat', from: conn.seat.id, name: conn.seat.name, text: message, at: new Date().toISOString() });
      return;
    }
    case 'breakout_help': {
      // Someone in a breakout room asks the host to come.
      if (!room.breakout.active) return;
      const where = room.breakout.rooms.find((r) => r.id === groupOf(room, conn.seat.id))?.name ?? 'Main room';
      for (const c of admitted(room)) if (isHost(c.seat)) send(c, { t: 'breakout_help', from: conn.seat.id, name: conn.seat.name, room: where });
      return;
    }
    case 'board_stroke': {
      // Drawing is for the host, and for everyone once the host says so.
      if (!room.board.open || !(host || room.board.everyone)) return;
      const stroke = readStroke(m.stroke, conn.seat.id);
      if (!stroke || room.board.strokes.some((s) => s.id === stroke.id)) return;
      room.board.strokes.push(stroke);
      if (room.board.strokes.length > MAX_STROKES) room.board.strokes.splice(0, room.board.strokes.length - MAX_STROKES);
      broadcast(room, { t: 'board_stroke', stroke }, conn.seat.id);
      return;
    }
    case 'board_undo': {
      // Each person takes back only their own last line.
      const index = room.board.strokes.map((s) => s.by).lastIndexOf(conn.seat.id);
      if (index < 0) return;
      const [gone] = room.board.strokes.splice(index, 1);
      broadcast(room, { t: 'board_remove', id: gone!.id });
      return;
    }
    case 'reaction': {
      const what = String(m.kind ?? '');
      if (['thumbs_up', 'clap', 'heart', 'yes', 'no'].includes(what)) broadcastNear(room, conn, { t: 'reaction', from: conn.seat.id, kind: what });
      return;
    }
    case 'recording_answer': {
      const r = room.recording;
      if (!['asking', 'paused'].includes(r.state) || r.answers.has(conn.seat.id)) return;
      const agreed = m.agree === true; const first = r.state === 'asking';
      r.answers.set(conn.seat.id, { name: conn.seat.name, role: conn.seat.guest_role ?? conn.seat.role, agreed, at: now().toISOString() });
      const v = await visit();
      await writeLog(v, { kind: agreed ? 'recording_agreed' : 'recording_declined', seat: conn.seat });
      if (!agreed && first) {
        // No means no for this whole session. The host goes on without recording and writes the note by hand.
        room.recording = noRecording(); broadcast(room, recordingOut(room, { reason: 'declined', who: conn.seat.name }));
        await query(`update video_visit set capture_declined = $2 where id = $1`, [v.id, JSON.stringify({ name: conn.seat.name, at: now().toISOString() })]);
        return;
      }
      if (agreed && (first || r.why === 'joined')) await goOn(room, v, conn.seat);
      broadcast(room, recordingOut(room, agreed ? {} : { reason: 'new_declined', who: conn.seat.name }));
      return;
    }
    case 'recording_stop': {
      // The host stops it; anyone else who agreed ends it by taking their agreement back.
      const r = room.recording;
      if (r.state === 'off' || (!host && !r.answers.get(conn.seat.id)?.agreed)) return;
      if (host) { await endRecording(room, await visit(), conn.seat, 'stopped', 'stopped by the host'); return; }
      const v = await visit(); const owner = await agencyOf(v.agency_id); const rule = visitSettings(owner ?? { settings: {} }).capture.onWithdraw; const run = r.id;
      if (run && rule === 'ask') room.asked.set(conn.seat.id, run);
      await query(`update video_visit set capture_declined = $2 where id = $1`, [v.id, JSON.stringify({ name: conn.seat.name, at: now().toISOString() })]);
      await endRecording(room, v, conn.seat, 'withdrawn', 'agreement taken back', { name: conn.seat.name, at: now().toISOString(), choice: null });
      if (!run) return;
      if (rule === 'ask') send(conn, { t: 'withdrawn_ask', id: run }); else { const { settleWithdrawn } = await import('./recordings.js'); await settleWithdrawn(v, run, rule, actor(conn.seat)); }
      return;
    }
    case 'withdrawn_answer': {
      const run = room.asked.get(conn.seat.id); const choice = m.choice === 'keep' ? 'keep' : m.choice === 'delete' ? 'delete' : null;
      if (!run || !choice) return;
      room.asked.delete(conn.seat.id); const { settleWithdrawn } = await import('./recordings.js'); await settleWithdrawn(await visit(), run, choice, actor(conn.seat));
      send(conn, { t: 'withdrawn_done', choice }); for (const c of admitted(room)) if (isHost(c.seat)) send(c, { t: 'withdrawn_done', choice, who: conn.seat.name });
      return;
    }
    default: break;
  }
  if (!host) return;
  switch (kind) {
    case 'breakout_start': {
      const wanted = Array.isArray(m.rooms) ? (m.rooms as Array<Record<string, unknown>>).slice(0, 5) : [];
      if (!wanted.length) return;
      const rooms = wanted.map((r, i) => ({ id: `b${i + 1}`, name: text(r.name, 40) || `Room ${i + 1}` }));
      const place = new Map<string, string>();
      wanted.forEach((r, i) => { for (const seat of Array.isArray(r.seats) ? r.seats : []) if (typeof seat === 'string' && room.conns.get(seat)?.seat.state === 'admitted') place.set(seat, `b${i + 1}`); });
      // The whiteboard belongs to the whole visit, so it is closed while people are in separate rooms.
      if (room.board.open) { room.board = { ...room.board, open: false, everyone: false }; broadcast(room, { t: 'board', open: false, everyone: false }); }
      regroup(room, () => { room.breakout = { active: true, rooms, place }; });
      await writeLog(await visit(), { kind: 'breakout_started', seat: conn.seat, detail: { rooms: rooms.length } });
      return;
    }
    case 'breakout_move': {
      if (!room.breakout.active || !target || target.seat.state !== 'admitted') return;
      const to = String(m.room ?? MAIN);
      if (to !== MAIN && !room.breakout.rooms.some((r) => r.id === to)) return;
      regroup(room, () => { if (to === MAIN) room.breakout.place.delete(target.seat.id); else room.breakout.place.set(target.seat.id, to); });
      return;
    }
    case 'breakout_broadcast': {
      const message = text(m.text, 300);
      if (message && room.breakout.active) broadcast(room, { t: 'host_note', text: message, from: conn.seat.name }, conn.seat.id);
      return;
    }
    case 'breakout_end': {
      if (!room.breakout.active) return;
      regroup(room, () => { room.breakout = { active: false, rooms: [], place: new Map() }; });
      await writeLog(await visit(), { kind: 'breakout_ended', seat: conn.seat });
      return;
    }
    case 'board_open': {
      if (room.breakout.active && m.on === true) { send(conn, { t: 'error', message: 'Bring everyone back to the main room before opening the whiteboard.' }); return; }
      const on = m.on === true; const everyone = m.everyone === true;
      const changed = room.board.open !== on;
      room.board = { ...room.board, open: on, everyone: on && everyone };
      broadcast(room, { t: 'board', open: room.board.open, everyone: room.board.everyone });
      // The log says that a whiteboard was used and by whom. What was drawn is not kept.
      if (changed) await writeLog(await visit(), { kind: on ? 'whiteboard_opened' : 'whiteboard_closed', seat: conn.seat });
      return;
    }
    case 'recording_ask': {
      const v = await visit(); const owner = await agencyOf(v.agency_id);
      if (!owner || room.recording.state !== 'off') return;
      if (room.breakout.active) { send(conn, { t: 'error', message: 'Bring everyone back to the main room before recording.' }); return; }
      const gate = await sessionGate(owner, v, await askerOf(v.agency_id, conn.seat.user_id));
      if (gate.recording.length) { send(conn, { t: 'error', message: gate.recording[0]!.text }); return; }
      if (room.recording.state !== 'off') return;
      const { captionSource } = await import('./speech.js'); const source = captionSource(owner, visitSettings(owner));
      room.recording = { ...noRecording(), state: 'asking', by: conn.seat.name, bySeat: conn.seat.id, words: !gate.transcription.length && Boolean(source && !source.test), answers: new Map([[conn.seat.id, { name: conn.seat.name, role: conn.seat.role, agreed: true, at: now().toISOString() }]]) };
      await writeLog(v, { kind: 'recording_asked', seat: conn.seat });
      // Alone in the visit: there is nobody else to ask.
      await goOn(room, v, conn.seat);
      broadcast(room, recordingOut(room));
      return;
    }
    case 'recording_pause': {
      const r = room.recording; if (r.state !== 'on' || !r.id) return;
      r.state = 'paused'; r.why = 'host'; broadcast(room, recordingOut(room, { who: conn.seat.name }));
      const v = await visit(); await pauseCapture(v, r.id, actor(conn.seat), 'paused by the host'); await writeLog(v, { kind: 'recording_paused', seat: conn.seat });
      return;
    }
    case 'recording_resume': {
      const r = room.recording; if (r.state !== 'paused') return;
      const no = missing(room); if (no.length) { send(conn, { t: 'error', message: `${no.map((c) => c.seat.name).join(', ')} ${no.length === 1 ? 'has' : 'have'} not agreed to be recorded.` }); return; }
      await goOn(room, await visit(), conn.seat); broadcast(room, recordingOut(room));
      return;
    }
    case 'captions': {
      if (!host) return;
      if (m.on !== true) { stopCaptions(room); return; }
      const v = await visit(); const agency = await agencyOf(v.agency_id);
      if (!agency) return;
      const settings = visitSettings(agency);
      if (!settings.features.captions) { send(conn, { t: 'error', message: 'Captions are turned off for this agency.' }); return; }
      const { captionSource } = await import('./speech.js');
      const source = captionSource(agency, settings);
      if (!source) { send(conn, { t: 'error', message: 'Captions need a speech-to-text service. None is connected.' }); return; }
      stopCaptions(room);
      if (!source.test) {
        // Real captions: every device in the visit starts sending its own speech.
        room.live = { language: settings.speechLanguage };
        broadcast(room, { t: 'captions', on: true, test: false, live: true });
        await writeLog(v, { kind: 'captions_on', seat: conn.seat });
        return;
      }
      let n = 0;
      broadcast(room, { t: 'captions', on: true, test: source.test });
      room.captions = setInterval(() => { n += 1; broadcast(room, { t: 'caption', name: source.label, text: source.line(n), at: new Date().toISOString() }); }, 4000);
      room.captions.unref();
      return;
    }
    case 'board_clear': {
      room.board.strokes = [];
      broadcast(room, { t: 'board_clear', by: conn.seat.name });
      return;
    }
    case 'admit': case 'admit_all': {
      const who = kind === 'admit_all' ? [...room.conns.values()].filter((c) => c.seat.state === 'waiting') : target && target.seat.state === 'waiting' ? [target] : [];
      const v = await visit();
      for (const c of who) {
        if (admitted(room).length >= mediaProvider().maxParticipants) { send(conn, { t: 'error', message: `This visit holds ${mediaProvider().maxParticipants} people at once with the current video service. Nobody else can be let in.` }); break; }
        c.seat = await touchSeat(c.seat.id, { state: 'admitted', admitted: true });
        welcome(room, c, v, '');
        broadcastNear(room, c, { t: 'peer_joined', peer: peerOf(c) }, false);
        // Someone new has not agreed to be recorded: recording waits for their answer.
        await askNewcomer(room, v, c);
        await writeLog(v, { kind: 'admitted', seat: c.seat, detail: { by: conn.seat.name } });
        await writeLog(v, { kind: 'joined', seat: c.seat });
        await hostAudit(conn, v, 'admit', `Let in: ${c.seat.name} (${c.seat.guest_role ?? c.seat.role})`);
      }
      tellHosts(room);
      if (room.breakout.active) tellBreakout(room);
      return;
    }
    case 'remove': {
      if (!target || target.seat.id === conn.seat.id) return;
      const v = await visit(); const was = target.seat.state;
      target.seat = await touchSeat(target.seat.id, { state: 'removed', removed: true });
      send(target, { t: 'removed' });
      room.conns.delete(target.seat.id);
      target.socket.removeAllListeners('close'); try { target.socket.close(); } catch { /* closed */ }
      if (was === 'admitted') { broadcast(room, { t: 'peer_left', id: target.seat.id }); if (room.recording.state === 'asking') await goOn(room, v, conn.seat); if (room.recording.state !== 'off') broadcast(room, recordingOut(room)); }
      await writeLog(v, { kind: was === 'admitted' ? 'removed' : 'removed_from_waiting_room', seat: target.seat, detail: { by: conn.seat.name } });
      await hostAudit(conn, v, 'remove', `Removed: ${target.seat.name}`);
      tellHosts(room);
      return;
    }
    case 'waiting_message': {
      const message = text(m.text, 300);
      if (target && target.seat.state === 'waiting' && message) { send(target, { t: 'message', text: message, from: conn.seat.name }); await writeLog(await visit(), { kind: 'message_to_waiting_room', seat: conn.seat, detail: { to: target.seat.name } }); }
      return;
    }
    case 'host_mute': if (target && target.seat.state === 'admitted') send(target, { t: 'host_request', kind: 'mute', by: conn.seat.name }); return;
    case 'host_stop_video': if (target && target.seat.state === 'admitted') send(target, { t: 'host_request', kind: 'stop_video', by: conn.seat.name }); return;
    case 'rename': {
      const name = text(m.name, 80);
      if (!target || !name) return;
      const was = target.seat.name;
      target.seat = await touchSeat(target.seat.id, { name });
      broadcast(room, { t: 'renamed', id: target.seat.id, name });
      await writeLog(await visit(), { kind: 'renamed', seat: target.seat, detail: { was, by: conn.seat.name } });
      return;
    }
    case 'cohost': {
      // Only another staff member can be made a host. A member or guest never can.
      if (!target || target.seat.role !== 'staff' || target.seat.state !== 'admitted') return;
      target.seat = await touchSeat(target.seat.id, { role: 'host' });
      broadcast(room, { t: 'peer_role', id: target.seat.id, role: 'host' });
      send(target, { t: 'waiting', list: waitingList(room) });
      const v = await visit();
      await writeLog(v, { kind: 'made_cohost', seat: target.seat, detail: { by: conn.seat.name } });
      await hostAudit(conn, v, 'cohost', `Made co-host: ${target.seat.name}`);
      return;
    }
    case 'spotlight': {
      room.spotlight = target && target.seat.state === 'admitted' ? target.seat.id : null;
      broadcast(room, { t: 'spotlight', id: room.spotlight });
      return;
    }
    case 'lower_hand': if (target) { target.live.hand = null; broadcast(room, { t: 'peer_state', id: target.seat.id, ...target.live }); } return;
    case 'locked': broadcast(room, { t: 'locked', on: m.on === true }); return;
    case 'end': {
      const v = await visit();
      await endRecording(room, v, conn.seat, 'ended', 'the visit ended');
      await endVisit(v, conn.seat);
      await hostAudit(conn, v, 'end', 'Ended the visit for everyone');
      for (const c of [...room.conns.values()]) {
        send(c, { t: 'ended' });
        if (c.seat.state === 'admitted') { await touchSeat(c.seat.id, { state: 'left', left: true }); await writeLog(v, { kind: 'left', seat: c.seat, detail: { endedForEveryone: true } }); }
        c.socket.removeAllListeners('close'); try { c.socket.close(); } catch { /* closed */ }
      }
      rooms.delete(room.visitId);
      return;
    }
    default: return;
  }
}

/** Drops connections that stopped answering, so a closed laptop does not sit in the visit forever. */
let sweep: NodeJS.Timeout | null = null;
export function startHub(): void {
  if (sweep) return;
  sweep = setInterval(() => {
    for (const room of rooms.values()) for (const conn of room.conns.values()) {
      if (!conn.alive) { try { conn.socket.terminate(); } catch { /* closed */ } continue; }
      conn.alive = false; try { conn.socket.ping(); } catch { /* closed */ }
    }
  }, 20_000);
  sweep.unref();
}
export const __rooms = rooms;
