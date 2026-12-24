// One person's place in a visit: the live room, the other people, the waiting room and the controls. Used by the
// staff screen and by the member's join page alike.
import { startSpeechCapture, type SpeechCapture } from './speechCapture';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { markActivity } from '../../lib/activity';
import type { LocalMedia } from './devices';
import { Live, type LiveStatus, type Msg } from './live';
import { Mesh, type IceServer, type PeerMedia, type Quality, type Transport } from './mesh';
import type { Sfu } from './sfu';

export const LEAVE_NOW = 'visit-leave-now';
export type Role = 'host' | 'staff' | 'member' | 'guest';
export interface RoomPeer { id: string; name: string; role: Role; guestRole: string | null; /** On the phone: sound only, no screen. */ phone: boolean; mic: boolean; cam: boolean; sharing: boolean; hand: number | null; audioOnly: boolean; quality: Quality | null; media: PeerMedia | null }
export interface WaitingPerson { id: string; name: string; role: string; since: string; consent: { accepted?: boolean; askedForStaff?: boolean } | null }
export interface ChatLine { id: number; from: string; name: string; text: string; at: string; mine: boolean; file: { id: string; name: string; mime: string; size: number } | null }
export interface Reaction { id: number; from: string; kind: string }
/** One line on the shared whiteboard. Points are x, y pairs as fractions of the board (0 to 1). */
export interface BoardStroke { id: string; by: string; color: string; width: number; points: number[] }
/** Breakout rooms as this person sees them: their own room, and (for a host) every room with who is in it. */
export interface BreakoutState { active: boolean; /** When the rooms close by themselves, on this device's clock. */ closes?: number; mine: { id: string; name: string } | null; rooms?: Array<{ id: string; name: string; seats: Array<{ id: string; name: string; host: boolean }> }> }
export interface BoardState { open: boolean; everyone: boolean; strokes: BoardStroke[] }
export type RoomStatus = 'connecting' | 'waiting' | 'in' | 'removed' | 'ended' | 'left' | 'invalid';
export interface Notice { id: number; kind: 'asked_mute' | 'asked_stop' | 'audio_only_self' | 'audio_only_peer' | 'error' | 'reconnected' | 'info' | 'withdrawn'; name?: string; text?: string }

interface PeerInfo { id: string; name: string; role: Role; guestRole: string | null; /** On the phone: sound only, no screen. */ phone: boolean; mic: boolean; cam: boolean; sharing: boolean; hand: number | null; audioOnly: boolean; quality: Quality | null }
const asPeer = (raw: Record<string, unknown>): PeerInfo => ({
  id: String(raw.id), name: String(raw.name ?? ''), role: (raw.role as Role) ?? 'guest', guestRole: (raw.guestRole as string | null) ?? null, phone: raw.phone === true, mic: raw.mic === true, cam: raw.cam === true, sharing: raw.sharing === true,
  hand: typeof raw.hand === 'number' ? raw.hand : null, audioOnly: raw.audioOnly === true, quality: (raw.quality as Quality | null) ?? null,
});

export interface RecordingState { state: 'off' | 'asking' | 'on' | 'paused'; id: string | null; by: string | null; hostSeat: string | null; /** Why people are asked again: somebody came in while it was on. */ why: 'host' | 'joined' | null; /** What is said is also written down. */ words: boolean; refusedBy: string[]; endedId: string | null; waitingFor: string[]; /** People on the phone, whose spoken answer the host writes down. */ onPhone: Array<{ id: string; name: string }>; consents: Array<{ name: string; role: string; agreed: boolean; at: string }>; reason?: string; who?: string }
export interface RoomOptions { ticket: string; seatId: string; iceServers: IceServer[]; media: LocalMedia; onEnded?: () => void }

const recordingOf = (m: Record<string, unknown>): RecordingState => ({ state: (m.state as RecordingState['state']) ?? 'off', id: (m.id as string | null) ?? null, by: (m.by as string | null) ?? null, hostSeat: (m.hostSeat as string | null) ?? null, why: (m.why as RecordingState['why']) ?? null, words: m.words === true, refusedBy: (m.refusedBy as string[]) ?? [], endedId: (m.endedId as string | null) ?? null, waitingFor: (m.waitingFor as string[]) ?? [], onPhone: (m.onPhone as RecordingState['onPhone']) ?? [], consents: (m.consents as RecordingState['consents']) ?? [], reason: m.reason as string | undefined, who: m.who as string | undefined });
/** What this person sees under the picture: what was said, or its translation. */
export type CaptionLang = 'spoken' | 'en' | 'es';
export interface CaptionState { on: boolean; test: boolean; live: boolean; /** This person's own choice, or null when they have captions off. */ mine: CaptionLang | null; lines: Array<{ id: string; name: string; text: string; translated: boolean; language: string | null; shown: number }> }
const mineOf = (x: unknown): CaptionLang | null => (x === 'spoken' || x === 'en' || x === 'es' ? x : null);
export interface Observe { state: 'asking' | 'waiting' | 'agreed' | 'declined'; seat: string; name: string }
export interface VisitTask { id: number; kind: 'sign' | 'form' | 'pay'; url: string; title: string; from: string }
export interface Closing { next: { start: string; timeZone: string; video: boolean } | null; feedback: string | null; todos: string | null }

export function useRoom({ ticket, seatId, iceServers, media, onEnded }: RoomOptions) {
  const [status, setStatus] = useState<RoomStatus>('connecting');
  // Somebody in a call is there, also without touching a key: the screen does not lock under a visit.
  useEffect(() => { if (status !== 'in') return; const t = window.setInterval(markActivity, 30_000); return () => window.clearInterval(t); }, [status]);
  const [link, setLink] = useState<LiveStatus>('connecting');
  const [me, setMe] = useState<{ id: string; name: string; role: Role; guestRole: string | null }>({ id: seatId, name: '', role: 'member', guestRole: null });
  const [peers, setPeers] = useState<PeerInfo[]>([]);
  const [waiting, setWaiting] = useState<WaitingPerson[]>([]);
  const [chat, setChat] = useState<ChatLine[]>([]);
  const [unread, setUnread] = useState(0);
  const [waitingMessage, setWaitingMessage] = useState('');
  const [staffMessages, setStaffMessages] = useState<Array<{ id: number; from: string; text: string }>>([]);
  const [spotlight, setSpotlight] = useState<string | null>(null); const [hideList, setHideList] = useState(false);
  const [board, setBoard] = useState<BoardState>({ open: false, everyone: false, strokes: [] });
  const [breakout, setBreakout] = useState<BreakoutState>({ active: false, mine: null });
  const [recording, setRecording] = useState<RecordingState>(() => recordingOf({}));
  const [captions, setCaptions] = useState<CaptionState>({ on: false, test: false, live: false, mine: null, lines: [] });
  const [isPrivate, setPrivate] = useState(false); const [savesChat, setSavesChat] = useState(false); const [observe, setObserve] = useState<Observe | null>(null); const [snapshotAsk, setSnapshotAsk] = useState<{ id: string; by: string } | null>(null); const [snapshot, setSnapshot] = useState<{ id: string; seat: string; name: string; agreed: boolean } | null>(null);
  const [tasks, setTasks] = useState<VisitTask[]>([]); const [dropped, setDropped] = useState<{ seat: string; name: string; member: boolean } | null>(null); const [withdrawn, setWithdrawn] = useState<string | null>(null); const [closing, setClosing] = useState<Closing | null>(null);
  const [locked, setLocked] = useState(false);
  const [hand, setHand] = useState(false);
  const [screen, setScreen] = useState<MediaStream | null>(null);
  const [audioOnly, setAudioOnly] = useState(false);
  const [quality, setQuality] = useState<Quality | null>(null);
  const [notices, setNotices] = useState<Notice[]>([]);
  const [reactions, setReactions] = useState<Reaction[]>([]);
  const [capacity, setCapacity] = useState(6);
  const [streams, setStreams] = useState<Record<string, PeerMedia | null>>({});

  const live = useRef<Live | null>(null);
  const mesh = useRef<Transport | null>(null); const seen = useRef<[string[], string | null] | null>(null); const screenRef = useRef<MediaStream | null>(null);
  const seq = useRef(0);
  const poor = useRef(0);
  const chatOpen = useRef(false);
  // The room's message handler lives as long as the seat, so it reads the latest values through these.
  const mediaRef = useRef(media);
  const peersRef = useRef<PeerInfo[]>([]);
  const statusRef = useRef<RoomStatus>('connecting');
  const endedRef = useRef(onEnded);
  useEffect(() => { mediaRef.current = media; screenRef.current = screen; peersRef.current = peers; statusRef.current = status; endedRef.current = onEnded; });
  const wasReconnecting = useRef(false);

  const note = useCallback((n: Omit<Notice, 'id'>) => { const id = ++seq.current; setNotices((all) => [...all.slice(-3), { ...n, id }]); window.setTimeout(() => setNotices((all) => all.filter((x) => x.id !== id)), 9000); }, []);

  useEffect(() => {
    const onChange = () => setStreams(Object.fromEntries(peersRef.current.map((p) => [p.id, m.media(p.id)])));
    const onQuality = (worst: Quality | null) => {
      setQuality(worst);
      // Three poor readings in a row (about ten seconds): the picture is turned off so the sound stays clear.
      poor.current = worst === 'poor' ? poor.current + 1 : 0;
      if (poor.current >= 3 && mediaRef.current.cam) { mediaRef.current.setCam(false); setAudioOnly(true); note({ kind: 'audio_only_self' }); poor.current = 0; }
    };
    const direct = () => new Mesh({ selfId: seatId, iceServers, send: (to, data) => live.current?.send({ t: 'signal', to, data }), onChange, onQuality });
    let m: Transport = direct(); let server: Sfu | null = null; let turn = 0; let over = false;
    const switchTo = (next: Transport) => {
      if (next !== m) { m.close(); m = next; }
      mesh.current = m; m.setCamera(mediaRef.current.stream); m.setScreen(screenRef.current); if (seen.current) m.watch?.(...seen.current);
      if (import.meta.env.DEV) (window as unknown as { __vvMesh?: Transport }).__vvMesh = m;
    };
    switchTo(m);
    // With a pass, sound and picture go through the media server; without one, straight between the devices.
    const carry = async (pass: { url: string; token: string } | undefined) => {
      const mine = ++turn;
      if (!pass) { if (server) { server = null; switchTo(direct()); } return; }
      if (!server) { const made = await import('./sfu').catch(() => null); if (mine !== turn || over) return; if (!made) { note({ kind: 'error', text: 'The video part of this page did not load. Reload the page.' }); return; } server = new made.Sfu({ ask: () => live.current?.send({ t: 'media' }), onChange, onQuality }); switchTo(server); for (const p of peersRef.current) server.add(p.id); }
      void server.open(pass.url, pass.token);
    };
    const handle = (msg: Msg) => {
      switch (msg.t) {
        case 'welcome': {
          const you = msg.you as { id: string; name: string; role: Role; guestRole: string | null };
          setMe(you); setLocked(msg.locked === true); setCapacity(Number(msg.maxParticipants ?? 6));
          if (msg.recording) setRecording(recordingOf(msg.recording as Record<string, unknown>)); setPrivate(msg.private === true); setHideList(msg.hideList === true); setSavesChat(msg.saveChat === true); setDropped(null);
          if (msg.captions) { const c = msg.captions as { on?: boolean; test?: boolean; live?: boolean; mine?: unknown }; setCaptions({ on: c.on === true, test: c.test === true, live: c.live === true, mine: mineOf(c.mine), lines: [] }); }
          const inRoom = msg.state === 'admitted';
          setStatus(inRoom ? 'in' : 'waiting');
          if (typeof msg.waitingMessage === 'string') setWaitingMessage(msg.waitingMessage);
          // A fresh welcome (first entry, or after the connection came back): the other devices start again with this one.
          for (const p of peersRef.current) m.remove(p.id);
          const list = ((msg.peers as Array<Record<string, unknown>>) ?? []).map(asPeer);
          peersRef.current = list; setPeers(list); setSpotlight((msg.spotlight as string | null) ?? null);
          if (Array.isArray(msg.waiting)) setWaiting(msg.waiting as WaitingPerson[]);
          if (msg.board) setBoard(msg.board as BoardState);
          void carry(inRoom ? msg.media as { url: string; token: string } | undefined : undefined);
          if (inRoom && (!msg.media || server)) for (const p of list) m.add(p.id);
          if (inRoom && wasReconnecting.current) note({ kind: 'reconnected' });
          wasReconnecting.current = false;
          return;
        }
        case 'peer_joined': { const p = asPeer(msg.peer as Record<string, unknown>); peersRef.current = [...peersRef.current.filter((x) => x.id !== p.id), p]; setPeers(peersRef.current); m.remove(p.id); m.add(p.id); setDropped((d) => (d?.seat === p.id ? null : d)); return; }
        case 'peer_left': { const id = String(msg.id); peersRef.current = peersRef.current.filter((x) => x.id !== id); setPeers(peersRef.current); m.remove(id); return; }
        case 'peer_state': {
          const next = asPeer(msg as Record<string, unknown>);
          const before = peersRef.current.find((x) => x.id === next.id);
          if (before && !before.audioOnly && next.audioOnly) note({ kind: 'audio_only_peer', name: before.name });
          setPeers((all) => all.map((x) => (x.id === next.id ? { ...x, mic: next.mic, cam: next.cam, sharing: next.sharing, hand: next.hand, audioOnly: next.audioOnly, quality: next.quality } : x)));
          return;
        }
        case 'peer_role': setPeers((all) => all.map((x) => (x.id === msg.id ? { ...x, role: msg.role as Role } : x))); if (msg.id === seatId) setMe((x) => ({ ...x, role: msg.role as Role })); return;
        case 'renamed': setPeers((all) => all.map((x) => (x.id === msg.id ? { ...x, name: String(msg.name) } : x))); if (msg.id === seatId) setMe((x) => ({ ...x, name: String(msg.name) })); return;
        case 'signal': void m.signal(String(msg.from), msg.data as Record<string, unknown>); return;
        case 'waiting': setWaiting((msg.list as WaitingPerson[]) ?? []); return;
        case 'message': setStaffMessages((all) => [...all, { id: ++seq.current, from: String(msg.from ?? ''), text: String(msg.text ?? '') }]); return;
        case 'chat': {
          setChat((all) => [...all, { id: ++seq.current, from: String(msg.from), name: String(msg.name), text: String(msg.text), at: String(msg.at), mine: msg.from === seatId, file: (msg.file as ChatLine['file']) ?? null }]);
          if (!chatOpen.current && msg.from !== seatId) setUnread((n) => n + 1);
          return;
        }
        case 'reaction': { const id = ++seq.current; setReactions((all) => [...all, { id, from: String(msg.from), kind: String(msg.kind) }]); window.setTimeout(() => setReactions((all) => all.filter((r) => r.id !== id)), 4000); return; }
        case 'spotlight': setSpotlight((msg.id as string | null) ?? null); return;
        case 'breakout': setBreakout({ active: msg.active === true, mine: (msg.mine as BreakoutState['mine']) ?? null, closes: typeof msg.seconds === 'number' ? Date.now() + msg.seconds * 1000 : undefined, rooms: msg.rooms as BreakoutState['rooms'] }); return;
        case 'host_note': note({ kind: 'info', text: `${String(msg.from ?? 'The host')}: ${String(msg.text ?? '')}` }); return;
        case 'breakout_help': note({ kind: 'info', text: `${String(msg.name ?? 'Someone')} is asking you to join ${String(msg.room ?? 'a room')}.` }); return;
        case 'recording': setRecording(recordingOf(msg)); return;
        case 'withdrawn_ask': setWithdrawn(String(msg.id)); return;
        case 'withdrawn_done': setWithdrawn(null); note({ kind: 'withdrawn', name: msg.who ? String(msg.who) : undefined, text: String(msg.choice ?? '') }); return;
        case 'observe': setObserve({ state: msg.state as Observe['state'], seat: String(msg.seat), name: String(msg.name ?? '') }); return;
        case 'snapshot_ask': setSnapshotAsk({ id: String(msg.id), by: String(msg.by ?? '') }); return;
        case 'snapshot': setSnapshot({ id: String(msg.id), seat: String(msg.seat), name: String(msg.name ?? ''), agreed: msg.state === 'agreed' }); return;
        case 'media': void carry(msg as unknown as { url: string; token: string }); return;
        case 'private': setPrivate(msg.on === true); { const before = m; void carry(msg.media as { url: string; token: string } | undefined); if (m !== before) for (const p of peersRef.current) m.add(p.id); } return;
        case 'task': setTasks((all) => [...all, { id: ++seq.current, kind: msg.kind as VisitTask['kind'], url: String(msg.url), title: String(msg.title ?? ''), from: String(msg.from ?? '') }]); return;
        case 'dropped': setDropped({ seat: String(msg.seat), name: String(msg.name ?? ''), member: msg.role === 'member' }); return;
        case 'closing': setClosing({ next: (msg.next as Closing['next']) ?? null, feedback: (msg.feedback as string | null) ?? null, todos: (msg.todos as string | null) ?? null }); return;
        case 'captions': setCaptions((c) => ({ on: msg.on === true, test: msg.test === true, live: msg.live === true, mine: mineOf(msg.mine), lines: msg.on === true ? c.lines : [] })); return;
        case 'caption': setCaptions((c) => ({ ...c, lines: [...c.lines, { id: `${String(msg.at ?? '')}-${String(msg.seat ?? '')}-${c.lines.length}`, name: String(msg.name ?? ''), text: String(msg.text ?? ''), translated: msg.translated === true, language: (msg.language as string | null) ?? null, shown: Date.now() }].slice(-3) })); return;
        case 'board': setBoard((b) => ({ ...b, open: msg.open === true, everyone: msg.everyone === true })); return;
        case 'board_stroke': setBoard((b) => ({ ...b, strokes: [...b.strokes.filter((x) => x.id !== (msg.stroke as BoardStroke).id), msg.stroke as BoardStroke] })); return;
        case 'board_remove': setBoard((b) => ({ ...b, strokes: b.strokes.filter((x) => x.id !== msg.id) })); return;
        case 'board_clear': setBoard((b) => ({ ...b, strokes: [] })); return;
        case 'locked': setLocked(msg.on === true); return;
        case 'host_request':
          if (msg.kind === 'mute') { mediaRef.current.setMic(false); note({ kind: 'asked_mute', name: String(msg.by ?? '') }); }
          if (msg.kind === 'stop_video') { mediaRef.current.setCam(false); note({ kind: 'asked_stop', name: String(msg.by ?? '') }); }
          return;
        case 'error': note({ kind: 'error', text: String(msg.message ?? '') }); return;
        case 'removed': setStatus('removed'); m.close(); return;
        case 'ended': if (msg.next !== undefined || msg.feedback !== undefined) setClosing({ next: (msg.next as Closing['next']) ?? null, feedback: (msg.feedback as string | null) ?? null, todos: (msg.todos as string | null) ?? null }); setStatus('ended'); m.close(); endedRef.current?.(); return;
        case 'gone': setStatus('invalid'); m.close(); return;
        default:
      }
    };
    const l = new Live(ticket, handle, (s) => { setLink(s); if (s === 'reconnecting') wasReconnecting.current = true; });
    live.current = l;
    l.connect();
    // Closing the tab is not leaving: the seat can come back for a while.
    const unload = () => l.stop();
    window.addEventListener('pagehide', unload);
    // "Leave quickly": the others see that this person left, not that the connection broke, so nobody calls them back.
    const quick = () => l.leave(); window.addEventListener(LEAVE_NOW, quick);
    return () => { window.removeEventListener('pagehide', unload); window.removeEventListener(LEAVE_NOW, quick); if (statusRef.current === 'in' || statusRef.current === 'waiting') l.leave(); else l.stop(); over = true; m.close(); };
    // The seat does not change for the life of this screen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ticket, seatId]);

  // What this device sends: the camera and microphone, and a shared screen when there is one.
  useEffect(() => { mesh.current?.setCamera(media.stream); }, [media.stream]);
  useEffect(() => { mesh.current?.setScreen(screen); }, [screen]);
  // Turning the camera on again by hand ends "sound only".
  useEffect(() => { if (media.cam && audioOnly) setAudioOnly(false); }, [media.cam, audioOnly]);
  // Everyone sees the same facts about this person: muted, camera, sharing, hand, sound only, connection.
  useEffect(() => {
    if (status !== 'in' || link !== 'open') return;
    live.current?.send({ t: 'state', mic: media.mic, cam: media.cam, sharing: Boolean(screen), hand, audioOnly, quality, reason: audioOnly ? 'weak connection' : undefined });
  }, [status, link, media.mic, media.cam, screen, hand, audioOnly, quality]);

  const send = useCallback((m: Record<string, unknown>) => live.current?.send(m), []);

  // Live captions: while they are on, this device sends each stretch of its own speech to be written down.
  const captionsLive = captions.on && captions.live;
  useEffect(() => {
    if (!captionsLive || !media.stream) return;
    let capture: SpeechCapture | null = null; let stopped = false;
    void startSpeechCapture(media.stream, (pcm) => live.current?.sendSound(pcm)).then((c) => { if (stopped) c?.stop(); else capture = c; });
    return () => { stopped = true; capture?.stop(); };
  }, [captionsLive, media.stream]);
  // A caption stays for a few seconds after it was said, then clears.
  useEffect(() => {
    if (!captions.lines.length) return;
    const timer = window.setInterval(() => setCaptions((c) => { const lines = c.lines.filter((l) => Date.now() - l.shown < 9000); return lines.length === c.lines.length ? c : { ...c, lines }; }), 1000);
    return () => window.clearInterval(timer);
  }, [captions.lines.length]);
  const stopShare = useCallback(() => { setScreen((s) => { s?.getTracks().forEach((t) => t.stop()); return null; }); }, []);
  const shareScreen = useCallback(async (): Promise<boolean> => {
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
      stream.getVideoTracks()[0]?.addEventListener('ended', () => setScreen((s) => (s === stream ? null : s)));
      setScreen((s) => { s?.getTracks().forEach((t) => t.stop()); return stream; });
      return true;
    } catch { return false; }
  }, []);
  useEffect(() => () => { screen?.getTracks().forEach((t) => t.stop()); }, [screen]);

  const actions = useMemo(() => ({
    watch: (ids: string[], large: string | null) => { seen.current = [ids, large]; mesh.current?.watch?.(ids, large); },
    toggleHand: () => setHand((h) => !h),
    shareScreen, stopShare,
    sendChat: (text: string) => send({ t: 'chat', text }),
    react: (kind: string) => send({ t: 'reaction', kind }),
    setChatOpen: (open: boolean) => { chatOpen.current = open; if (open) setUnread(0); },
    admit: (seat: string) => send({ t: 'admit', seat }), admitAll: () => send({ t: 'admit_all' }),
    remove: (seat: string) => send({ t: 'remove', seat }),
    messageWaiting: (seat: string, text: string) => send({ t: 'waiting_message', seat, text }),
    hostMute: (seat: string) => send({ t: 'host_mute', seat }), hostStopVideo: (seat: string) => send({ t: 'host_stop_video', seat }),
    rename: (seat: string, name: string) => send({ t: 'rename', seat, name }), cohost: (seat: string) => send({ t: 'cohost', seat }),
    breakoutStart: (rooms: Array<{ name: string; seats: string[] }>, minutes: number) => send({ t: 'breakout_start', rooms, minutes }),
    breakoutMove: (seat: string, room: string) => send({ t: 'breakout_move', seat, room }),
    breakoutSay: (text: string) => send({ t: 'breakout_broadcast', text }),
    breakoutHelp: () => send({ t: 'breakout_help' }),
    breakoutEnd: () => send({ t: 'breakout_end' }),
    // The whiteboard: a line shows at once for the person drawing it and is sent to everyone else.
    boardStroke: (stroke: BoardStroke) => { setBoard((b) => ({ ...b, strokes: [...b.strokes, stroke] })); send({ t: 'board_stroke', stroke }); },
    boardUndo: () => send({ t: 'board_undo' }),
    boardOpen: (on: boolean, everyone: boolean) => send({ t: 'board_open', on, everyone }),
    boardClear: () => send({ t: 'board_clear' }),
    // Recording for the visit note: the host asks, each person answers, and anyone who agreed can take it back.
    recordingAsk: () => send({ t: 'recording_ask' }), recordingAnswer: (agree: boolean, /** Somebody on the phone, whose spoken answer the host writes down. */ seat?: string) => send({ t: 'recording_answer', agree, seat }), recordingStop: () => send({ t: 'recording_stop' }),
    recordingPause: () => send({ t: 'recording_pause' }), recordingResume: () => send({ t: 'recording_resume' }), withdrawnAnswer: (choice: 'keep' | 'delete') => { send({ t: 'withdrawn_answer', choice }); setWithdrawn(null); },
    captions: (on: boolean, lang: CaptionLang = 'spoken') => send({ t: 'captions', on, lang }),
    observeAnswer: (seat: string, agree: boolean) => { send({ t: 'observe_answer', seat, agree }); setObserve(null); }, clearObserve: () => setObserve(null), clearDropped: () => setDropped(null),
    snapshotAsk: (seat: string) => send({ t: 'snapshot_ask', seat }), snapshotAnswer: (id: string, agree: boolean) => { send({ t: 'snapshot_answer', id, agree }); setSnapshotAsk(null); }, clearSnapshot: () => setSnapshot(null),
    setPrivate: (on: boolean) => send({ t: 'private', on }), taskDone: (id: number) => setTasks((all) => all.filter((x) => x.id !== id)),
    spotlight: (seat: string | null) => send({ t: 'spotlight', seat }), lowerHand: (seat: string) => send({ t: 'lower_hand', seat }),
    tellLocked: (on: boolean) => { setLocked(on); send({ t: 'locked', on }); },
    end: () => send({ t: 'end' }),
    leave: () => { live.current?.leave(); mesh.current?.close(); stopShare(); setStatus('left'); },
    dismiss: (id: number) => setNotices((all) => all.filter((n) => n.id !== id)),
  }), [send, shareScreen, stopShare]);

  const withMedia: RoomPeer[] = peers.map((p) => ({ ...p, media: streams[p.id] ?? null }));
  return { isPrivate, savesChat, observe, snapshotAsk, snapshot, tasks, dropped, withdrawn, closing, board, breakout, recording, captions, status, link, me, peers: withMedia, waiting, chat, unread, waitingMessage, staffMessages, spotlight, hideList, locked, hand, screen, audioOnly, quality, notices, reactions, capacity, actions };
}
export type Room = ReturnType<typeof useRoom>;
