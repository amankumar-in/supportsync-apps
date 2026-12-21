// The live room: who is connected to a visit right now, the waiting room, host actions and the messages that let
// two devices find each other. Sound and picture do not pass through here.
//
// One server process keeps the rooms in memory. Facts that must last (who joined and left, admits, removals, the
// switch to audio only) are written to the visit log as they happen.
import type { WebSocket } from 'ws';
import { audit } from '../../platform/audit.js';
import { notify, registerNotificationEvent } from '../messaging/notify.js';
import { loadEventRow } from '../scheduling/events.js';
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
interface Room { visitId: string; agencyId: string; conns: Map<string, Conn>; spotlight: string | null; hands: number; board: Board }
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

const text = (value: unknown, max: number) => (typeof value === 'string' ? value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, max) : '');

async function hostAudit(conn: Conn, visit: VisitRow, action: string, summary: string): Promise<void> {
  await audit({ agencyId: visit.agency_id, userId: conn.seat.user_id, userName: conn.seat.name, action: `visit.${action}`, object: 'calendar_event', recordId: visit.event_id, recordLabel: 'Video visit', summary, ip: 'visit', userAgent: conn.seat.device ?? 'visit' });
}

function welcome(room: Room, conn: Conn, visit: VisitRow, waitingMessage: string): void {
  const inRoom = conn.seat.state === 'admitted';
  send(conn, {
    t: 'welcome', you: { id: conn.seat.id, name: conn.seat.name, role: conn.seat.role, guestRole: conn.seat.guest_role }, state: conn.seat.state, locked: visit.locked, modality: visit.modality,
    peers: inRoom ? admitted(room).filter((c) => c.seat.id !== conn.seat.id).map(peerOf) : [], spotlight: inRoom ? room.spotlight : null,
    waiting: inRoom && isHost(conn.seat) ? waitingList(room) : undefined, waitingMessage: inRoom ? undefined : waitingMessage,
    topology: mediaProvider().topology, maxParticipants: mediaProvider().maxParticipants,
    board: inRoom ? room.board : undefined,
  });
}

/** Connects one seat. The message listener is attached before any waiting, so nothing sent early is lost. */
export function attach(socket: WebSocket, ticket: string): void {
  let conn: Conn | null = null; let room: Room | null = null;
  const queued: string[] = [];
  socket.on('message', (raw) => {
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
    room = rooms.get(visit.id) ?? { visitId: visit.id, agencyId: visit.agency_id, conns: new Map(), spotlight: null, hands: 0, board: { open: false, everyone: false, strokes: [] } };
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
      broadcast(room, { t: 'peer_joined', peer: peerOf(conn) }, seat.id);
      if (!earlier) await writeLog(visit, { kind: returning ? 'rejoined' : 'joined', seat });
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
    if (room.spotlight === conn.seat.id) { room.spotlight = null; broadcast(room, { t: 'spotlight', id: null }); }
    await touchSeat(conn.seat.id, { state: 'left', left: true });
    if (visit) await writeLog(visit, { kind: chose ? 'left' : 'disconnected', seat: conn.seat });
  } else if (conn.seat.state === 'waiting') {
    await touchSeat(conn.seat.id, { state: 'left', left: true });
    if (visit) await writeLog(visit, { kind: 'left_waiting_room', seat: conn.seat });
    tellHosts(room);
  }
  if (!room.conns.size) rooms.delete(room.visitId);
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
      if (to && to.seat.state === 'admitted') send(to, { t: 'signal', from: conn.seat.id, data: m.data });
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
      if (message) broadcast(room, { t: 'chat', from: conn.seat.id, name: conn.seat.name, text: message, at: new Date().toISOString() });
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
      if (['thumbs_up', 'clap', 'heart', 'yes', 'no'].includes(what)) broadcast(room, { t: 'reaction', from: conn.seat.id, kind: what });
      return;
    }
    default: break;
  }
  if (!host) return;
  switch (kind) {
    case 'board_open': {
      const on = m.on === true; const everyone = m.everyone === true;
      const changed = room.board.open !== on;
      room.board = { ...room.board, open: on, everyone: on && everyone };
      broadcast(room, { t: 'board', open: room.board.open, everyone: room.board.everyone });
      // The log says that a whiteboard was used and by whom. What was drawn is not kept.
      if (changed) await writeLog(await visit(), { kind: on ? 'whiteboard_opened' : 'whiteboard_closed', seat: conn.seat });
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
        broadcast(room, { t: 'peer_joined', peer: peerOf(c) }, c.seat.id);
        await writeLog(v, { kind: 'admitted', seat: c.seat, detail: { by: conn.seat.name } });
        await writeLog(v, { kind: 'joined', seat: c.seat });
        await hostAudit(conn, v, 'admit', `Let in: ${c.seat.name} (${c.seat.guest_role ?? c.seat.role})`);
      }
      tellHosts(room);
      return;
    }
    case 'remove': {
      if (!target || target.seat.id === conn.seat.id) return;
      const v = await visit(); const was = target.seat.state;
      target.seat = await touchSeat(target.seat.id, { state: 'removed', removed: true });
      send(target, { t: 'removed' });
      room.conns.delete(target.seat.id);
      target.socket.removeAllListeners('close'); try { target.socket.close(); } catch { /* closed */ }
      if (was === 'admitted') broadcast(room, { t: 'peer_left', id: target.seat.id });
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
