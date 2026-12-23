import { query } from '../../db/client.js';
import { audit } from '../../platform/audit.js';
import { notify, registerNotificationEvent } from '../messaging/notify.js';
import { loadEventRow } from '../scheduling/events.js';
import { mediaProvider } from './media.js';
import { agencyOf, endVisit, refreshVisit, seatByTicket, touchSeat, writeLog } from './service.js';
import { visitSettings } from './settings.js';
registerNotificationEvent({ key: 'visit.waiting', group: 'Video visits', label: 'Someone is waiting for a video visit of mine', defaults: { push: true } });
const noRecording = () => ({ state: 'off', by: null, bySeat: null, answers: new Map() });
const recordingOut = (room, extra = {}) => ({ t: 'recording', state: room.recording.state, by: room.recording.by, hostSeat: room.recording.bySeat, waitingFor: room.recording.state === 'asking' ? admitted(room).filter((c) => !room.recording.answers.has(c.seat.id)).map((c) => c.seat.name) : [], consents: [...room.recording.answers.values()], ...extra });
const stopCaptions = (room) => { if (room.captions || room.live) {
    if (room.captions)
        clearInterval(room.captions);
    room.captions = null;
    room.live = null;
    broadcast(room, { t: 'captions', on: false });
} };
const MAIN = 'main';
const groupOf = (room, seatId) => (room.breakout.active ? room.breakout.place.get(seatId) ?? MAIN : MAIN);
const together = (room, a, b) => groupOf(room, a) === groupOf(room, b);
const BOARD_COLORS = ['#1f2937', '#1d4ed8', '#b91c1c', '#15803d', '#b45309', '#7e22ce'];
const MAX_STROKES = 1500;
function readStroke(raw, by) {
    const s = (raw ?? {});
    const id = typeof s.id === 'string' && /^[A-Za-z0-9_-]{6,40}$/.test(s.id) ? s.id : null;
    const points = Array.isArray(s.points) ? s.points : null;
    if (!id || !points || points.length < 2 || points.length > 1200 || points.length % 2 !== 0)
        return null;
    if (!points.every((n) => typeof n === 'number' && Number.isFinite(n) && n >= -0.05 && n <= 1.05))
        return null;
    return { id, by, color: BOARD_COLORS.includes(String(s.color)) ? String(s.color) : BOARD_COLORS[0], width: Math.min(12, Math.max(1, Number(s.width) || 3)), points: points.map((n) => Math.round(n * 10000) / 10000) };
}
const rooms = new Map();
const send = (conn, message) => { if (conn && conn.socket.readyState === 1)
    conn.socket.send(JSON.stringify(message)); };
const isHost = (seat) => seat.role === 'host';
const admitted = (room) => [...room.conns.values()].filter((c) => c.seat.state === 'admitted');
const peerOf = (c) => ({ id: c.seat.id, name: c.seat.name, role: c.seat.role, guestRole: c.seat.guest_role, ...c.live });
const waitingList = (room) => [...room.conns.values()].filter((c) => c.seat.state === 'waiting').map((c) => ({ id: c.seat.id, name: c.seat.name, role: c.seat.guest_role ?? c.seat.role, since: c.seat.joined_at, consent: c.seat.consent ?? null }));
/** Only hosts learn who is waiting. People waiting never learn of each other. */
const tellHosts = (room) => { const list = waitingList(room); for (const c of admitted(room))
    if (isHost(c.seat))
        send(c, { t: 'waiting', list }); };
const broadcast = (room, message, except) => { for (const c of admitted(room))
    if (c.seat.id !== except)
        send(c, message); };
/** To the people who can see and hear this person: everyone, or their breakout room. */
const broadcastNear = (room, from, message, includeSelf = true) => { for (const c of admitted(room))
    if ((includeSelf || c.seat.id !== from.seat.id) && together(room, c.seat.id, from.seat.id))
        send(c, message); };
/** What each person is told about breakout rooms: hosts see every room and who is in it; everyone else sees only their own. */
function tellBreakout(room) {
    const b = room.breakout;
    for (const c of admitted(room)) {
        const mine = groupOf(room, c.seat.id);
        const name = mine === MAIN ? 'Main room' : b.rooms.find((r) => r.id === mine)?.name ?? 'Room';
        send(c, { t: 'breakout', active: b.active, mine: b.active ? { id: mine, name } : null,
            rooms: b.active && isHost(c.seat) ? [{ id: MAIN, name: 'Main room' }, ...b.rooms].map((r) => ({ ...r, seats: admitted(room).filter((x) => groupOf(room, x.seat.id) === r.id).map((x) => ({ id: x.seat.id, name: x.seat.name, host: isHost(x.seat) })) })) : undefined });
    }
}
/** Applies a change to who is in which room, then connects and disconnects exactly the pairs it affects. */
function regroup(room, change) {
    const before = new Map(admitted(room).map((c) => [c.seat.id, groupOf(room, c.seat.id)]));
    change();
    const list = admitted(room);
    for (let i = 0; i < list.length; i++)
        for (let j = i + 1; j < list.length; j++) {
            const a = list[i];
            const b = list[j];
            const was = before.get(a.seat.id) === before.get(b.seat.id);
            const now = together(room, a.seat.id, b.seat.id);
            if (was && !now) {
                send(a, { t: 'peer_left', id: b.seat.id });
                send(b, { t: 'peer_left', id: a.seat.id });
            }
            if (!was && now) {
                send(a, { t: 'peer_joined', peer: peerOf(b) });
                send(b, { t: 'peer_joined', peer: peerOf(a) });
            }
        }
    tellBreakout(room);
}
const text = (value, max) => (typeof value === 'string' ? value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, max) : '');
async function hostAudit(conn, visit, action, summary) {
    await audit({ agencyId: visit.agency_id, userId: conn.seat.user_id, userName: conn.seat.name, action: `visit.${action}`, object: 'calendar_event', recordId: visit.event_id, recordLabel: 'Video visit', summary, ip: 'visit', userAgent: conn.seat.device ?? 'visit' });
}
function welcome(room, conn, visit, waitingMessage) {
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
export function attach(socket, ticket) {
    let conn = null;
    let room = null;
    const queued = [];
    socket.on('message', (raw, isBinary) => {
        // A binary message is one stretch of a person's speech, for live captions.
        if (isBinary) {
            if (conn && room)
                void speech(room, conn, Buffer.isBuffer(raw) ? raw : Buffer.concat(raw)).catch(() => undefined);
            return;
        }
        const body = raw.toString();
        if (body.length > 64_000)
            return;
        if (!conn) {
            if (queued.length < 50)
                queued.push(body);
            return;
        }
        void handle(room, conn, body).catch(() => send(conn, { t: 'error', message: 'That did not work. Please try again.' }));
    });
    socket.on('close', () => { if (conn && room)
        void depart(room, conn, false).catch(() => undefined); });
    socket.on('pong', () => { if (conn)
        conn.alive = true; });
    void (async () => {
        const found = await seatByTicket(ticket);
        if (!found) {
            socket.send(JSON.stringify({ t: 'gone', reason: 'invalid' }));
            socket.close();
            return;
        }
        let { seat } = found;
        const { visit } = found;
        if (seat.state === 'removed') {
            socket.send(JSON.stringify({ t: 'removed' }));
            socket.close();
            return;
        }
        if (visit.status === 'ended') {
            socket.send(JSON.stringify({ t: 'ended' }));
            socket.close();
            return;
        }
        const agency = await agencyOf(visit.agency_id);
        const settings = visitSettings(agency ?? { settings: {} });
        room = rooms.get(visit.id) ?? { visitId: visit.id, agencyId: visit.agency_id, conns: new Map(), spotlight: null, hands: 0, board: { open: false, everyone: false, strokes: [] }, breakout: { active: false, rooms: [], place: new Map() }, recording: noRecording(), captions: null, live: null };
        rooms.set(visit.id, room);
        const earlier = room.conns.get(seat.id);
        if (earlier) {
            earlier.socket.removeAllListeners('close');
            try {
                earlier.socket.close();
            }
            catch { /* already closed */ }
        }
        // Back after a drop: the same seat, in the visit again without the waiting room.
        const wasIn = Boolean(seat.admitted_at);
        const returning = seat.state === 'left' || Boolean(seat.left_at);
        seat = await touchSeat(seat.id, { state: wasIn ? 'admitted' : 'waiting', back: true });
        conn = { seat, socket, live: earlier?.live ?? { mic: false, cam: false, sharing: false, hand: null, audioOnly: false, quality: null }, alive: true };
        room.conns.set(seat.id, conn);
        welcome(room, conn, visit, settings.waitingMessage[seat.language === 'es' ? 'es' : 'en']);
        if (seat.state === 'admitted') {
            broadcastNear(room, conn, { t: 'peer_joined', peer: peerOf(conn) }, false);
            if (room.breakout.active)
                tellBreakout(room);
            if (!earlier)
                await writeLog(visit, { kind: returning ? 'rejoined' : 'joined', seat });
        }
        else {
            tellHosts(room);
            if (!earlier && !returning)
                await arrived(visit, seat, room);
        }
        for (const body of queued.splice(0))
            await handle(room, conn, body).catch(() => undefined);
    })().catch(() => { try {
        socket.close();
    }
    catch { /* closed */ } });
}
/** A new arrival: the waiting list updates, and the appointment's staff get a notification with no health detail. */
async function arrived(visit, seat, room) {
    await writeLog(visit, { kind: 'waiting', seat });
    if (admitted(room).some((c) => isHost(c.seat)))
        return;
    const row = await loadEventRow(visit.agency_id, visit.event_id);
    const staff = [...new Set([visit.host_id, row?.staff_id, row?.organizer_id].filter((x) => Boolean(x)))];
    for (const userId of staff)
        await notify(visit.agency_id, userId, { event: 'visit.waiting', kind: 'calendar', title: 'Someone is waiting for a video visit', body: 'Open the visit to let them in.', link: `/visits/${visit.id}`, urgent: true }).catch(() => undefined);
}
async function depart(room, conn, chose) {
    if (room.conns.get(conn.seat.id) !== conn)
        return;
    room.conns.delete(conn.seat.id);
    const visit = await refreshVisit(room.visitId);
    if (conn.seat.state === 'admitted') {
        broadcast(room, { t: 'peer_left', id: conn.seat.id });
        if (room.breakout.active)
            tellBreakout(room);
        if (room.spotlight === conn.seat.id) {
            room.spotlight = null;
            broadcast(room, { t: 'spotlight', id: null });
        }
        await touchSeat(conn.seat.id, { state: 'left', left: true });
        if (visit)
            await writeLog(visit, { kind: chose ? 'left' : 'disconnected', seat: conn.seat });
    }
    else if (conn.seat.state === 'waiting') {
        await touchSeat(conn.seat.id, { state: 'left', left: true });
        if (visit)
            await writeLog(visit, { kind: 'left_waiting_room', seat: conn.seat });
        tellHosts(room);
    }
    // The person recording left, or the last person did: recording and captions end with them.
    if (room.recording.state !== 'off' && (room.recording.bySeat === conn.seat.id || !admitted(room).length)) {
        room.recording = noRecording();
        broadcast(room, recordingOut(room, { reason: 'left', who: conn.seat.name }));
        if (visit)
            await writeLog(visit, { kind: 'recording_stopped', seat: conn.seat, detail: { reason: 'the person recording left' } });
    }
    if (!room.conns.size) {
        stopCaptions(room);
        rooms.delete(room.visitId);
    }
}
// Text a speech model tends to write for silence or noise. A short stretch that is only this is dropped.
const NOISE = /^(thank you\.?|thanks for watching[.!]?|you|bye\.?|\.+|gracias\.?|subtítulos .*|\[.*\]|\(.*\))$/i;
const PCM_BYTES_PER_SECOND = 32_000;
/** One stretch of one person's speech (16 kHz mono 16-bit PCM) becomes a caption line for the people who can hear them. */
async function speech(room, conn, pcm) {
    const live = room.live;
    if (!live || conn.seat.state !== 'admitted')
        return;
    if (pcm.length < PCM_BYTES_PER_SECOND * 0.3 || pcm.length > PCM_BYTES_PER_SECOND * 13)
        return;
    // At most two stretches from one person at a time: a slow answer must not pile up behind someone who keeps talking.
    const running = live.inFlight.get(conn.seat.id) ?? 0;
    if (running >= 2)
        return;
    live.inFlight.set(conn.seat.id, running + 1);
    const at = new Date();
    try {
        const { transcribeLive } = await import('./speech.js');
        const heard = await transcribeLive(pcm, live.language);
        if (!heard || room.live !== live)
            return;
        if (NOISE.test(heard.text) && pcm.length < PCM_BYTES_PER_SECOND * 2.5)
            return;
        broadcastNear(room, conn, { t: 'caption', seat: conn.seat.id, name: conn.seat.name, text: heard.text, at: at.toISOString() });
        // Lines are kept for the note only while the visit is being recorded, which everyone agreed to.
        if (room.recording.state === 'on') {
            await query(`insert into visit_caption (visit_id, agency_id, at, seat_id, speaker, role, language, text) values ($1, $2, $3, $4, $5, $6, $7, $8)`, [room.visitId, room.agencyId, at, conn.seat.id, conn.seat.name, conn.seat.guest_role ?? conn.seat.role, heard.language, heard.text.slice(0, 2000)]);
        }
    }
    catch {
        // Busy or unreachable: this line is skipped. Captions are an aid; the visit goes on without them.
    }
    finally {
        const left = (live.inFlight.get(conn.seat.id) ?? 1) - 1;
        if (left > 0)
            live.inFlight.set(conn.seat.id, left);
        else
            live.inFlight.delete(conn.seat.id);
    }
}
async function handle(room, conn, body) {
    let m;
    try {
        m = JSON.parse(body);
    }
    catch {
        return;
    }
    const kind = String(m.t ?? '');
    if (kind === 'ping') {
        send(conn, { t: 'pong', at: m.at ?? null });
        return;
    }
    if (kind === 'leave') {
        await depart(room, conn, true);
        try {
            conn.socket.close();
        }
        catch { /* closed */ }
        return;
    }
    const inRoom = conn.seat.state === 'admitted';
    const host = inRoom && isHost(conn.seat);
    const target = typeof m.seat === 'string' ? room.conns.get(m.seat) : undefined;
    const visit = async () => (await refreshVisit(room.visitId));
    if (!inRoom)
        return; // a person waiting can only wait, leave, or be written to
    switch (kind) {
        case 'signal': {
            const to = typeof m.to === 'string' ? room.conns.get(m.to) : undefined;
            if (to && to.seat.state === 'admitted' && together(room, to.seat.id, conn.seat.id))
                send(to, { t: 'signal', from: conn.seat.id, data: m.data });
            return;
        }
        case 'state': {
            const before = conn.live;
            const next = { mic: m.mic === true, cam: m.cam === true, sharing: m.sharing === true, hand: m.hand === true ? before.hand ?? ++room.hands : null, audioOnly: m.audioOnly === true, quality: ['good', 'fair', 'poor'].includes(String(m.quality)) ? m.quality : null };
            conn.live = next;
            broadcast(room, { t: 'peer_state', id: conn.seat.id, ...next });
            // The switch to audio only is a fact for the log, shown to both sides, with the time.
            if (next.audioOnly !== before.audioOnly) {
                const seat = await touchSeat(conn.seat.id, { how: next.audioOnly ? 'audio_only' : 'video' });
                conn.seat = seat;
                await writeLog(await visit(), { kind: next.audioOnly ? 'audio_only' : 'video_restored', seat, detail: { reason: text(m.reason, 80) || null } });
            }
            if (next.sharing !== before.sharing)
                await writeLog(await visit(), { kind: next.sharing ? 'screen_share_started' : 'screen_share_stopped', seat: conn.seat });
            return;
        }
        case 'chat': {
            const message = text(m.text, 2000);
            if (message)
                broadcastNear(room, conn, { t: 'chat', from: conn.seat.id, name: conn.seat.name, text: message, at: new Date().toISOString() });
            return;
        }
        case 'breakout_help': {
            // Someone in a breakout room asks the host to come.
            if (!room.breakout.active)
                return;
            const where = room.breakout.rooms.find((r) => r.id === groupOf(room, conn.seat.id))?.name ?? 'Main room';
            for (const c of admitted(room))
                if (isHost(c.seat))
                    send(c, { t: 'breakout_help', from: conn.seat.id, name: conn.seat.name, room: where });
            return;
        }
        case 'board_stroke': {
            // Drawing is for the host, and for everyone once the host says so.
            if (!room.board.open || !(host || room.board.everyone))
                return;
            const stroke = readStroke(m.stroke, conn.seat.id);
            if (!stroke || room.board.strokes.some((s) => s.id === stroke.id))
                return;
            room.board.strokes.push(stroke);
            if (room.board.strokes.length > MAX_STROKES)
                room.board.strokes.splice(0, room.board.strokes.length - MAX_STROKES);
            broadcast(room, { t: 'board_stroke', stroke }, conn.seat.id);
            return;
        }
        case 'board_undo': {
            // Each person takes back only their own last line.
            const index = room.board.strokes.map((s) => s.by).lastIndexOf(conn.seat.id);
            if (index < 0)
                return;
            const [gone] = room.board.strokes.splice(index, 1);
            broadcast(room, { t: 'board_remove', id: gone.id });
            return;
        }
        case 'reaction': {
            const what = String(m.kind ?? '');
            if (['thumbs_up', 'clap', 'heart', 'yes', 'no'].includes(what))
                broadcastNear(room, conn, { t: 'reaction', from: conn.seat.id, kind: what });
            return;
        }
        case 'recording_answer': {
            if (room.recording.state !== 'asking' || room.recording.answers.has(conn.seat.id))
                return;
            const agreed = m.agree === true;
            const v = await visit();
            room.recording.answers.set(conn.seat.id, { name: conn.seat.name, role: conn.seat.guest_role ?? conn.seat.role, agreed, at: new Date().toISOString() });
            await writeLog(v, { kind: agreed ? 'recording_agreed' : 'recording_declined', seat: conn.seat });
            if (!agreed) {
                room.recording = noRecording();
                broadcast(room, recordingOut(room, { reason: 'declined', who: conn.seat.name }));
                return;
            }
            if (admitted(room).every((c) => room.recording.answers.get(c.seat.id)?.agreed)) {
                room.recording.state = 'on';
                await writeLog(v, { kind: 'recording_started', seat: conn.seat, detail: { consents: [...room.recording.answers.values()] } });
            }
            broadcast(room, recordingOut(room));
            return;
        }
        case 'recording_stop': {
            // The host stops it; so can anyone who agreed, by taking their agreement back.
            if (room.recording.state === 'off' || (!host && !room.recording.answers.has(conn.seat.id)))
                return;
            const was = room.recording.state;
            room.recording = noRecording();
            broadcast(room, recordingOut(room, { reason: host ? 'stopped' : 'withdrawn', who: conn.seat.name }));
            if (was === 'on')
                await writeLog(await visit(), { kind: 'recording_stopped', seat: conn.seat, detail: { reason: host ? 'stopped by the host' : 'agreement taken back' } });
            return;
        }
        default: break;
    }
    if (!host)
        return;
    switch (kind) {
        case 'breakout_start': {
            const wanted = Array.isArray(m.rooms) ? m.rooms.slice(0, 5) : [];
            if (!wanted.length)
                return;
            const rooms = wanted.map((r, i) => ({ id: `b${i + 1}`, name: text(r.name, 40) || `Room ${i + 1}` }));
            const place = new Map();
            wanted.forEach((r, i) => { for (const seat of Array.isArray(r.seats) ? r.seats : [])
                if (typeof seat === 'string' && room.conns.get(seat)?.seat.state === 'admitted')
                    place.set(seat, `b${i + 1}`); });
            // The whiteboard belongs to the whole visit, so it is closed while people are in separate rooms.
            if (room.board.open) {
                room.board = { ...room.board, open: false, everyone: false };
                broadcast(room, { t: 'board', open: false, everyone: false });
            }
            regroup(room, () => { room.breakout = { active: true, rooms, place }; });
            await writeLog(await visit(), { kind: 'breakout_started', seat: conn.seat, detail: { rooms: rooms.length } });
            return;
        }
        case 'breakout_move': {
            if (!room.breakout.active || !target || target.seat.state !== 'admitted')
                return;
            const to = String(m.room ?? MAIN);
            if (to !== MAIN && !room.breakout.rooms.some((r) => r.id === to))
                return;
            regroup(room, () => { if (to === MAIN)
                room.breakout.place.delete(target.seat.id);
            else
                room.breakout.place.set(target.seat.id, to); });
            return;
        }
        case 'breakout_broadcast': {
            const message = text(m.text, 300);
            if (message && room.breakout.active)
                broadcast(room, { t: 'host_note', text: message, from: conn.seat.name }, conn.seat.id);
            return;
        }
        case 'breakout_end': {
            if (!room.breakout.active)
                return;
            regroup(room, () => { room.breakout = { active: false, rooms: [], place: new Map() }; });
            await writeLog(await visit(), { kind: 'breakout_ended', seat: conn.seat });
            return;
        }
        case 'board_open': {
            if (room.breakout.active && m.on === true) {
                send(conn, { t: 'error', message: 'Bring everyone back to the main room before opening the whiteboard.' });
                return;
            }
            const on = m.on === true;
            const everyone = m.everyone === true;
            const changed = room.board.open !== on;
            room.board = { ...room.board, open: on, everyone: on && everyone };
            broadcast(room, { t: 'board', open: room.board.open, everyone: room.board.everyone });
            // The log says that a whiteboard was used and by whom. What was drawn is not kept.
            if (changed)
                await writeLog(await visit(), { kind: on ? 'whiteboard_opened' : 'whiteboard_closed', seat: conn.seat });
            return;
        }
        case 'recording_ask': {
            if (!host)
                return;
            const v = await visit();
            const owner = await agencyOf(v.agency_id);
            const settings = owner ? visitSettings(owner) : null;
            if (!settings?.features.recording) {
                send(conn, { t: 'error', message: 'Recording is turned off for this agency.' });
                return;
            }
            if (room.breakout.active) {
                send(conn, { t: 'error', message: 'Bring everyone back to the main room before recording.' });
                return;
            }
            if (room.recording.state !== 'off')
                return;
            room.recording = { state: 'asking', by: conn.seat.name, bySeat: conn.seat.id, answers: new Map([[conn.seat.id, { name: conn.seat.name, role: conn.seat.role, agreed: true, at: new Date().toISOString() }]]) };
            await writeLog(v, { kind: 'recording_asked', seat: conn.seat });
            // Alone in the visit: there is nobody else to ask.
            if (admitted(room).length === 1) {
                room.recording.state = 'on';
                await writeLog(v, { kind: 'recording_started', seat: conn.seat, detail: { consents: [...room.recording.answers.values()] } });
            }
            broadcast(room, recordingOut(room));
            return;
        }
        case 'captions': {
            if (!host)
                return;
            if (m.on !== true) {
                stopCaptions(room);
                return;
            }
            const v = await visit();
            const agency = await agencyOf(v.agency_id);
            if (!agency)
                return;
            const settings = visitSettings(agency);
            if (!settings.features.captions) {
                send(conn, { t: 'error', message: 'Captions are turned off for this agency.' });
                return;
            }
            const { captionSource } = await import('./speech.js');
            const source = captionSource(agency, settings);
            if (!source) {
                send(conn, { t: 'error', message: 'Captions need a speech-to-text service. None is connected.' });
                return;
            }
            stopCaptions(room);
            if (!source.test) {
                // Real captions: every device in the visit starts sending its own speech.
                room.live = { language: settings.speechLanguage, inFlight: new Map() };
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
        case 'admit':
        case 'admit_all': {
            const who = kind === 'admit_all' ? [...room.conns.values()].filter((c) => c.seat.state === 'waiting') : target && target.seat.state === 'waiting' ? [target] : [];
            const v = await visit();
            for (const c of who) {
                if (admitted(room).length >= mediaProvider().maxParticipants) {
                    send(conn, { t: 'error', message: `This visit holds ${mediaProvider().maxParticipants} people at once with the current video service. Nobody else can be let in.` });
                    break;
                }
                c.seat = await touchSeat(c.seat.id, { state: 'admitted', admitted: true });
                welcome(room, c, v, '');
                broadcastNear(room, c, { t: 'peer_joined', peer: peerOf(c) }, false);
                // Someone new has not agreed to be recorded: recording stops, and the host may ask everyone again.
                if (room.recording.state !== 'off') {
                    room.recording = noRecording();
                    broadcast(room, recordingOut(room, { reason: 'joined', who: c.seat.name }));
                    await writeLog(v, { kind: 'recording_stopped', seat: conn.seat, detail: { reason: `${c.seat.name} joined` } });
                }
                await writeLog(v, { kind: 'admitted', seat: c.seat, detail: { by: conn.seat.name } });
                await writeLog(v, { kind: 'joined', seat: c.seat });
                await hostAudit(conn, v, 'admit', `Let in: ${c.seat.name} (${c.seat.guest_role ?? c.seat.role})`);
            }
            tellHosts(room);
            if (room.breakout.active)
                tellBreakout(room);
            return;
        }
        case 'remove': {
            if (!target || target.seat.id === conn.seat.id)
                return;
            const v = await visit();
            const was = target.seat.state;
            target.seat = await touchSeat(target.seat.id, { state: 'removed', removed: true });
            send(target, { t: 'removed' });
            room.conns.delete(target.seat.id);
            target.socket.removeAllListeners('close');
            try {
                target.socket.close();
            }
            catch { /* closed */ }
            if (was === 'admitted')
                broadcast(room, { t: 'peer_left', id: target.seat.id });
            await writeLog(v, { kind: was === 'admitted' ? 'removed' : 'removed_from_waiting_room', seat: target.seat, detail: { by: conn.seat.name } });
            await hostAudit(conn, v, 'remove', `Removed: ${target.seat.name}`);
            tellHosts(room);
            return;
        }
        case 'waiting_message': {
            const message = text(m.text, 300);
            if (target && target.seat.state === 'waiting' && message) {
                send(target, { t: 'message', text: message, from: conn.seat.name });
                await writeLog(await visit(), { kind: 'message_to_waiting_room', seat: conn.seat, detail: { to: target.seat.name } });
            }
            return;
        }
        case 'host_mute':
            if (target && target.seat.state === 'admitted')
                send(target, { t: 'host_request', kind: 'mute', by: conn.seat.name });
            return;
        case 'host_stop_video':
            if (target && target.seat.state === 'admitted')
                send(target, { t: 'host_request', kind: 'stop_video', by: conn.seat.name });
            return;
        case 'rename': {
            const name = text(m.name, 80);
            if (!target || !name)
                return;
            const was = target.seat.name;
            target.seat = await touchSeat(target.seat.id, { name });
            broadcast(room, { t: 'renamed', id: target.seat.id, name });
            await writeLog(await visit(), { kind: 'renamed', seat: target.seat, detail: { was, by: conn.seat.name } });
            return;
        }
        case 'cohost': {
            // Only another staff member can be made a host. A member or guest never can.
            if (!target || target.seat.role !== 'staff' || target.seat.state !== 'admitted')
                return;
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
        case 'lower_hand':
            if (target) {
                target.live.hand = null;
                broadcast(room, { t: 'peer_state', id: target.seat.id, ...target.live });
            }
            return;
        case 'locked':
            broadcast(room, { t: 'locked', on: m.on === true });
            return;
        case 'end': {
            const v = await visit();
            await endVisit(v, conn.seat);
            await hostAudit(conn, v, 'end', 'Ended the visit for everyone');
            for (const c of [...room.conns.values()]) {
                send(c, { t: 'ended' });
                if (c.seat.state === 'admitted') {
                    await touchSeat(c.seat.id, { state: 'left', left: true });
                    await writeLog(v, { kind: 'left', seat: c.seat, detail: { endedForEveryone: true } });
                }
                c.socket.removeAllListeners('close');
                try {
                    c.socket.close();
                }
                catch { /* closed */ }
            }
            rooms.delete(room.visitId);
            return;
        }
        default: return;
    }
}
/** Drops connections that stopped answering, so a closed laptop does not sit in the visit forever. */
let sweep = null;
export function startHub() {
    if (sweep)
        return;
    sweep = setInterval(() => {
        for (const room of rooms.values())
            for (const conn of room.conns.values()) {
                if (!conn.alive) {
                    try {
                        conn.socket.terminate();
                    }
                    catch { /* closed */ }
                    continue;
                }
                conn.alive = false;
                try {
                    conn.socket.ping();
                }
                catch { /* closed */ }
            }
    }, 20_000);
    sweep.unref();
}
export const __rooms = rooms;
