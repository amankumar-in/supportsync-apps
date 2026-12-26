// The room of a video visit, the same for staff and for the member: the people large, one row of controls with words, and one panel at the right that shows
// people, chat and what staff need for care. A question to a person (recording, an observer, a picture) stands alone in front, with a yes and a no of
// the same size. What a device can do without asking the others (layout, captions, camera) is in "More".
// Precedents: Zoom (controls and speaker view), Google Meet (one side panel), Doxy.me (nothing to learn for the member). Requirements: TELE-009 to 046.
import { Announce } from './Announce';
import { App, Badge, Button, Dropdown, Form, Input, Modal, Select, Switch, type MenuProps } from 'antd';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { formatClock, formatMoney } from '../../lib/format';
import { API_URL } from '../../config';
import { Choose } from '../../ui/Choose';
import { Icon, type IconName } from '../../ui/Icon';
import { Status } from '../../ui/Page';
import { useSize } from '../../ui/size';
import { api } from '../../lib/api';
import { act } from '../cards/data';
import { saveBytes } from '../documents/api';
import { Ask, errorText, needed, neededText } from './Ask';
import type { Features } from './api';
import { Breakouts } from './Breakouts';
import type { LocalMedia } from './devices';
import { DeviceChooser, Video } from './parts';
import { sayAloud } from './sound';
import type { Lang, VisitStrings } from './strings';
import type { CaptionLang, ChatLine, Room, RoomPeer, WaitingPerson } from './useRoom';
import { Whiteboard } from './Whiteboard';

export interface SideTab { key: string; label: string; icon: IconName; badge?: number; content: ReactNode; /** Also gets a button in the control row. The rest are in "More". */ inBar?: boolean }
export interface Trouble { title: string; text: ReactNode; actions: ReactNode }
interface Props {
  /** The agency's background pictures. */ backgrounds?: Array<{ url: string; name: string }>;
  room: Room; media: LocalMedia; t: VisitStrings; lang: Lang; features: Features; /** The seat's own pass, for sending files. */ ticket: string;
  staff?: boolean; visitId?: string; member?: { id: string; name: string } | null; tabs?: SideTab[]; header?: ReactNode; quickReplies?: string[];
  /** Who took part without having agreed to this kind of visit. Named to the host before the end. */ noConsent?: string[];
  /** What to do when this device cannot reach another person's device at all. */ unreachable?: (peer: RoomPeer) => Trouble; dropped?: Trouble | null;
  /** The recording that is made on this device. */ recorder?: { level: number | null; quiet: boolean; saving: boolean; problem: string | null; retry: () => void }; onLeave: () => void;
}
const NOBODY: WaitingPerson[] = [];
const REACTIONS: Array<{ kind: string; icon: IconName; label: [string, string] }> = [{ kind: 'thumbs_up', icon: 'good', label: ['Thumbs up', 'Pulgar arriba'] }, { kind: 'clap', icon: 'smile', label: ['Applause', 'Aplauso'] }, { kind: 'heart', icon: 'star', label: ['Thank you', 'Gracias'] }, { kind: 'yes', icon: 'check', label: ['Yes', 'Sí'] }, { kind: 'no', icon: 'close', label: ['No', 'No'] }];
const typing = (target: EventTarget | null) => target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(target.tagName));

/** Who is talking right now, from the loudness of each person's sound. Read on this device only. */
function useSpeaker(peers: RoomPeer[]): string | null {
  const [speaker, setSpeaker] = useState<string | null>(null); const key = peers.map((p) => `${p.id}:${p.media?.camera?.id ?? ''}`).join('|'); const latest = useRef(peers); useEffect(() => { latest.current = peers; });
  useEffect(() => {
    if (typeof AudioContext === 'undefined') return undefined;
    const ctx = new AudioContext(); const taps = latest.current.flatMap((p) => { const track = p.media?.camera?.getAudioTracks()[0]; if (!track) return []; const source = ctx.createMediaStreamSource(new MediaStream([track])); const analyser = ctx.createAnalyser(); analyser.fftSize = 256; source.connect(analyser); return [{ id: p.id, source, analyser, data: new Uint8Array(analyser.frequencyBinCount) }]; });
    const timer = window.setInterval(() => { let best: string | null = null; let loud = 14; for (const tap of taps) { tap.analyser.getByteTimeDomainData(tap.data); let peak = 0; for (const x of tap.data) peak = Math.max(peak, Math.abs(x - 128)); if (peak > loud) { loud = peak; best = tap.id; } } if (best) setSpeaker(best); }, 400);
    return () => { window.clearInterval(timer); taps.forEach((tap) => tap.source.disconnect()); void ctx.close(); };
  }, [key]);
  return speaker;
}

/** One control: an icon with its word below. */
function Control({ icon, label, onClick, on, off, disabled, badge, keys }: { icon: IconName; label: string; onClick?: () => void; /** Something is running. */ on?: boolean; /** Something of this person is switched off. */ off?: boolean; disabled?: boolean; badge?: number; keys?: string }) {
  return <button type="button" className={`vv-control${on ? ' is-on' : ''}${off ? ' is-off' : ''}`} disabled={disabled} aria-pressed={on} aria-keyshortcuts={keys} onClick={onClick}><Badge count={badge ?? 0} size="small"><Icon name={icon} size={24} on={on} /></Badge><span>{label}</span></button>;
}
/** A question that waits for this person. Yes and no have the same size and weight. */
function Question({ icon, title, children, actions }: { icon: IconName; title: string; children?: ReactNode; actions: ReactNode }) {
  const box = useRef<HTMLDivElement>(null); useEffect(() => { box.current?.focus(); }, [title]);
  return <div ref={box} className="vv-question" role="alertdialog" aria-label={title} tabIndex={-1}><Icon name={icon} size={24} /><div><h2>{title}</h2>{children}</div><footer>{actions}</footer></div>;
}

type Dialog = { kind: 'leave' | 'devices' | 'share' | 'react' | 'captions' | 'view' } | { kind: 'rename' | 'remove' | 'task'; peer: RoomPeer } | { kind: 'message' | 'refuse'; peer: WaitingPerson } | null;
export function RoomView({ room, media, t, lang, features, ticket, staff, visitId, member, tabs = [], header, quickReplies = [], unreachable, dropped, recorder, onLeave, backgrounds, noConsent = [] }: Props) {
  const { message } = App.useApp(); const { actions } = room; const size = useSize(); const small = size === 'phone'; const host = room.me.role === 'host'; const i = lang === 'es' ? 1 : 0;
  const [paper, setPaper] = useState<{ url: string; title: string } | null>(null);
  const [chosen, setView] = useState<'gallery' | 'speaker' | null>(null); // With one other person, that person is large and the own picture small.
  const view = chosen ?? (room.peers.length === 1 ? 'speaker' : 'gallery'); const [pinned, setPinned] = useState<string | null>(null); const [panel, setPanel] = useState<string | null>(null); const [hideSelf, setHideSelf] = useState(false); const [full, setFull] = useState(false); const [dialog, setDialog] = useState<Dialog>(null);
  const root = useRef<HTMLDivElement>(null); const talking = useRef(false); const speaker = useSpeaker(room.peers); const close = () => setDialog(null); const rec = room.recording;

  // The time left in breakout rooms, in whole minutes, on this device's running clock.
  const closes = room.breakout.active ? room.breakout.closes : undefined; const [clock, setClock] = useState(() => Date.now()); useEffect(() => { if (!closes) return undefined; const read = () => setClock(Date.now()); const first = window.setTimeout(read, 0); const id = window.setInterval(read, 5000); return () => { window.clearTimeout(first); window.clearInterval(id); }; }, [closes]);
  const left = closes ? Math.max(0, Math.ceil((closes - clock - 1000) / 60_000)) : null;
  const fileBoard = (picture: Blob) => api(`/api/visits/${visitId}/whiteboard`, { method: 'POST', body: picture, headers: { 'Content-Type': 'application/octet-stream' } }).then(() => { void message.success('Whiteboard saved to documents'); }, (e: unknown) => { void message.error(errorText(e)); });

  // Each person answers once. A new recording, or one that somebody joins, asks again.
  const [gave, setGave] = useState(false); if (gave && !['asking', 'paused'].includes(rec.state)) setGave(false); const answer = (yes: boolean) => { setGave(true); actions.recordingAnswer(yes); };
  // Keys people already know: hold Space to talk while muted; Alt or Cmd with A for the microphone, with V for the camera.
  useEffect(() => {
    const down = (e: KeyboardEvent) => { if (typing(e.target)) return; if (e.code === 'Space' && !e.repeat && !media.mic && media.hasMic) { e.preventDefault(); media.setMic(true); talking.current = true; } if ((e.altKey || e.metaKey) && e.code === 'KeyA') { e.preventDefault(); media.setMic(!media.mic); } if ((e.altKey || e.metaKey) && e.code === 'KeyV') { e.preventDefault(); media.setCam(!media.cam); } };
    const up = (e: KeyboardEvent) => { if (e.code === 'Space' && talking.current) { media.setMic(false); talking.current = false; } };
    window.addEventListener('keydown', down); window.addEventListener('keyup', up); return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); };
  }, [media]);
  useEffect(() => { const change = () => setFull(Boolean(document.fullscreenElement)); document.addEventListener('fullscreenchange', change); return () => document.removeEventListener('fullscreenchange', change); }, []);
  useEffect(() => { actions.setChatOpen(panel === 'chat'); }, [actions, panel]);
  // Everyone hears that a recording begins, not only those who look at the screen.
  const was = useRef(rec.state); useEffect(() => { if (rec.state === 'on' && was.current !== 'on') sayAloud(t.recSaid, lang); was.current = rec.state; }, [rec.state, t, lang]);

  const share = async () => { if (!(await actions.shareScreen())) void message.info(t.shareBlocked); };
  const pip = async () => { const el = root.current?.querySelector<HTMLVideoElement>('.vv-stage-main video, .vv-tile:not(.vv-self) video'); try { if (document.pictureInPictureElement) await document.exitPictureInPicture(); else await el?.requestPictureInPicture(); } catch { /* the browser refused */ } };
  const fullScreen = () => { if (document.fullscreenElement) void document.exitFullscreen(); else void root.current?.requestFullscreen?.().catch(() => undefined); };
  const captions = (choice: 'off' | CaptionLang) => (choice === 'off' ? actions.captions(false) : actions.captions(true, choice));

  // What is large: something kept in view here, else what the host shows to everyone, else a shared screen, else (speaker view) whoever is talking.
  const sharer = room.peers.find((p) => p.sharing && p.media?.screen); const focusId = pinned ?? room.spotlight ?? (sharer ? `screen:${sharer.id}` : view === 'speaker' ? speaker ?? room.peers[0]?.id ?? null : null);
  const focusPeer = focusId && !focusId.startsWith('screen:') ? room.peers.find((p) => p.id === focusId) : null; const focusScreen = focusId?.startsWith('screen:') ? room.peers.find((p) => `screen:${p.id}` === focusId) : null; const focused = Boolean(focusPeer || focusScreen);
  const roleLabel = (p: { role: string; guestRole: string | null }) => p.guestRole ?? (p.role === 'host' ? t.host : p.role === 'staff' ? t.staff : p.role === 'guest' ? t.guest : null);

  // A large group is shown page by page; everybody is heard on every page. Pictures of people on other pages are not asked for.
  const rest = focusScreen ? room.peers : focused || room.board.open ? room.peers.filter((p) => p.id !== focusPeer?.id || room.board.open) : room.peers;
  const perPage = focused || room.board.open ? (small ? 6 : 8) : (small ? 6 : size === 'web' ? 16 : 9) - (hideSelf ? 0 : 1); const pages = Math.max(1, Math.ceil(rest.length / perPage)); const [page, setPage] = useState(0); const at = Math.min(page, pages - 1);
  const shown = rest.slice(at * perPage, (at + 1) * perPage); const away = rest.filter((p) => !shown.includes(p)); const watched = [...(focusPeer ? [focusPeer.id] : []), ...shown.map((p) => p.id)].join('|'); const largeId = focusPeer?.id ?? null;
  useEffect(() => { actions.watch(watched ? watched.split('|') : [], largeId); }, [actions, watched, largeId]);

  const personMenu = (p: RoomPeer): MenuProps => ({ items: [
    { key: 'pin', icon: <Icon name="pin" />, label: pinned === p.id ? t.unpin : t.pin, onClick: () => setPinned(pinned === p.id ? null : p.id) },
    ...(host ? [
      { key: 'spot', icon: <Icon name="view" />, label: room.spotlight === p.id ? 'Stop showing to everyone' : 'Show to everyone', onClick: () => actions.spotlight(room.spotlight === p.id ? null : p.id) }, ...(p.hand !== null ? [{ key: 'hand', icon: <Icon name="hand" />, label: 'Lower hand', onClick: () => actions.lowerHand(p.id) }] : []),
      ...(p.role === 'member' && visitId ? [{ type: 'divider' as const }, { key: 'task', icon: <Icon name="signature" />, label: 'Send document, form, or payment', onClick: () => setDialog({ kind: 'task', peer: p }) }, ...(features.snapshots ? [{ key: 'picture', icon: <Icon name="camera" />, label: 'Request snapshot', disabled: !p.cam, onClick: () => { actions.snapshotAsk(p.id); void message.info(`${p.name} is asked`); } }] : [])] : []),
      { type: 'divider' as const }, { key: 'mute', icon: <Icon name="micOff" />, label: p.phone && !p.mic ? 'Unmute' : 'Mute', disabled: !p.mic && !p.phone, onClick: () => actions.hostMute(p.id) }, ...(p.phone ? [] : [{ key: 'stop', icon: <Icon name="videoOff" />, label: 'Turn off camera', disabled: !p.cam, onClick: () => actions.hostStopVideo(p.id) }]),
      { key: 'rename', icon: <Icon name="edit" />, label: 'Rename', onClick: () => setDialog({ kind: 'rename', peer: p }) }, ...(p.role === 'staff' ? [{ key: 'cohost', icon: <Icon name="staff" />, label: 'Make co-host', onClick: () => actions.cohost(p.id) }] : []),
      { type: 'divider' as const }, { key: 'remove', icon: <Icon name="signout" />, danger: true, label: 'Remove from visit', onClick: () => setDialog({ kind: 'remove', peer: p }) },
    ] : []),
  ] });
  const reactionsOf = (id: string) => <div className="vv-reactions" aria-live="polite">{room.reactions.filter((r) => r.from === id).map((r) => { const x = REACTIONS.find((y) => y.kind === r.kind); return x && <span key={r.id} className="vv-reaction"><Icon name={x.icon} size={24} on label={x.label[i]} /></span>; })}</div>;

  const tile = (p: RoomPeer, large = false) => {
    const lost = p.media && ['failed', 'disconnected'].includes(p.media.state); const picture = p.cam && p.media?.camera && p.media.camera.getVideoTracks().length > 0;
    return (
      <div key={p.id} className={`vv-tile${large ? ' vv-large' : ''}${speaker === p.id ? ' vv-speaking' : ''}`} data-peer={p.id}>
        {/* Sound always plays from here, with or without a picture. */}
        <Video stream={p.media?.camera ?? null} speakerId={media.speakerId} className={picture ? '' : 'vv-hidden'} label={p.name} />
        {!picture && <div className="vv-avatar"><Icon name={p.phone ? 'phone' : 'person'} size={24} /><span>{p.audioOnly ? t.audioOnly : t.cameraOff}</span></div>}{lost && <div className="vv-lost">{(p.media?.failedFor ?? 0) > 20000 ? t.cannotReach(p.name) : t.lostWith(p.name)}</div>}
        <div className="vv-name">{!p.mic && <Icon name="micOff" label={t.muted} />}<b>{p.name}</b>{roleLabel(p) && <span>{roleLabel(p)}</span>}{p.hand !== null && <Icon name="hand" on label={t.raiseHand} />}{room.spotlight === p.id && <span>{t.spotlighted}</span>}{p.quality && p.quality !== 'good' && <span>{p.quality === 'poor' ? t.qualityPoor : t.qualityFair}</span>}</div>
        {reactionsOf(p.id)}<Dropdown menu={personMenu(p)} trigger={['click']}><button type="button" className="vv-tile-menu" aria-label={`${t.more}: ${p.name}`}><Icon name="more" size={20} /></button></Dropdown>
      </div>
    );
  };
  const selfTile = hideSelf ? null : <div key="self" className="vv-tile vv-self">{media.cam && media.hasCam ? <Video stream={media.stream} muted mirror label={t.you} /> : <div className="vv-avatar"><Icon name="person" size={24} /><span>{room.audioOnly ? t.audioOnly : t.cameraOff}</span></div>}<div className="vv-name">{!media.mic && <Icon name="micOff" label={t.muted} />}<b>{t.you}</b>{room.hand && <Icon name="hand" on label={t.raiseHand} />}</div>{reactionsOf(room.me.id)}</div>;
  const screenTile = (p: RoomPeer) => <div key={`screen:${p.id}`} className="vv-tile vv-large vv-screen"><Video stream={p.media?.screen ?? null} contain muted label={`${p.name}: ${t.sharing}`} /><div className="vv-name"><Icon name="screen" /><b>{p.name}</b><span>{t.sharing}</span></div></div>;

  const marks = (mic: boolean, cam: boolean) => <span className="vv-marks"><Icon name={mic ? 'mic' : 'micOff'} label={mic ? undefined : t.muted} /><Icon name={cam ? 'video' : 'videoOff'} label={cam ? undefined : t.cameraOff} /></span>;
  const people = (
    <div className="vv-people">
      {host && <section><header><h3>Waiting room{room.waiting.length > 0 && ` (${room.waiting.length})`}</h3>{room.waiting.length > 1 && <Button size="small" onClick={() => actions.admitAll()}>Let everyone in</Button>}</header>
        {!room.waiting.length && <p className="vv-quiet">Waiting room is empty</p>}
        {room.waiting.map((w) => <div key={w.id} className="vv-arrival"><div><b>{w.name}</b><small>{w.role === 'member' ? 'Member' : w.role === 'staff' ? 'Staff' : w.role}, since {formatClock(w.since)}</small>{w.consent?.askedForStaff && <Status tone="warn">Wants to discuss consent</Status>}{w.consent?.accepted && <Status tone="good">Consented to telehealth</Status>}</div>
          <div className="vv-row"><Button size="small" type="primary" onClick={() => actions.admit(w.id)}>Let in</Button><Dropdown trigger={['click']} menu={{ items: [...quickReplies.map((q) => ({ key: q, label: q, onClick: () => { actions.messageWaiting(w.id, q); void message.success(`Sent to ${w.name}`); } })), ...(quickReplies.length ? [{ type: 'divider' as const }] : []), { key: 'own', label: 'Write a message', onClick: () => setDialog({ kind: 'message', peer: w }) }] }}><Button size="small">Message</Button></Dropdown><Button size="small" type="text" danger onClick={() => setDialog({ kind: 'refuse', peer: w })}>Remove</Button></div></div>)}</section>}
      <section><header><h3>{t.people}{!room.hideList && ` (${room.peers.length + 1})`}</h3></header>
        <div className="vv-person"><div><b>{room.me.name}</b><small>{[t.you, roleLabel(room.me)].filter(Boolean).join(', ')}</small></div>{marks(media.mic, media.cam)}</div>
        {room.peers.filter((p) => !room.hideList || p.role === 'host' || p.role === 'staff').sort((a, b) => (a.hand ?? Infinity) - (b.hand ?? Infinity)).map((p) => <div key={p.id} className="vv-person"><div><b>{p.name}</b><small>{[roleLabel(p), p.hand !== null && t.raiseHand, p.audioOnly && t.audioOnly, p.sharing && t.sharing].filter(Boolean).join(', ')}</small></div>{marks(p.mic, p.cam)}<Dropdown menu={personMenu(p)} trigger={['click']}><Button size="small" type="text" icon={<Icon name="more" />} aria-label={`${t.more}: ${p.name}`} /></Dropdown></div>)}</section>
    </div>
  );
  const allTabs: SideTab[] = [{ key: 'people', label: t.people, icon: 'group', badge: host ? room.waiting.length : 0, content: people, inBar: true }, ...(features.chat ? [{ key: 'chat', label: t.chat, icon: 'chat' as const, badge: room.unread, content: <Chat room={room} t={t} lang={lang} ticket={ticket} files={features.files} />, inBar: true }] : []), ...tabs, ...(host && features.breakouts ? [{ key: 'breakout', label: 'Breakout rooms', icon: 'columns' as const, content: <Breakouts room={room} /> }] : [])];
  const open = allTabs.find((x) => x.key === panel); const inRow = allTabs.filter((x) => x.inBar && (!small || ['people', 'chat'].includes(x.key))); const canShare = features.screenShare && typeof navigator.mediaDevices?.getDisplayMedia === 'function';

  const lines: Array<{ key: string; icon: IconName; bad?: boolean; title: ReactNode; text?: ReactNode; actions?: ReactNode }> = [
    // Whoever waits is named on the picture itself, with the answer beside the name. A wish to talk about consent first is read before the door opens.
    ...(host && !(panel === 'people') ? room.waiting.filter((w) => room.observe?.seat !== w.id).slice(0, 2).map((w) => ({ key: `at-${w.id}`, icon: 'arrived' as const, title: `${w.name} is waiting`, text: w.consent?.askedForStaff ? 'Wants to discuss consent' : undefined, actions: <Button size="small" type="primary" onClick={() => actions.admit(w.id)}>Let in</Button> })) : []),
    ...(room.link === 'reconnecting' ? [{ key: 'link', icon: 'sync' as const, bad: true, title: t.reconnecting }] : []), ...(unreachable ? room.peers.filter((p) => (p.media?.failedFor ?? 0) > 20000).map((p) => { const x = unreachable(p); return { key: `lost${p.id}`, icon: 'warning' as const, bad: true, ...x }; }) : []), ...(dropped ? [{ key: 'dropped', icon: 'phone' as const, bad: true, ...dropped }] : []),
    ...(recorder?.problem ? [{ key: 'rec-problem', icon: 'warning' as const, bad: true, title: recorder.problem, actions: <Button size="small" onClick={recorder.retry}>Try again</Button> }] : []), ...(recorder?.quiet && rec.state === 'on' ? [{ key: 'quiet', icon: 'micOff' as const, title: 'No audio detected in the recording. Check the microphones.' }] : []),
    ...(rec.state === 'paused' && (rec.waitingFor.length || rec.refusedBy.length) ? [{ key: 'paused', icon: 'pause' as const, title: rec.refusedBy.length ? t.recRefused(rec.refusedBy.join(', ')) : t.recPausedFor(rec.waitingFor.join(', ')), actions: host ? <Button size="small" onClick={() => actions.recordingStop()}>{t.recStop}</Button> : undefined }] : []),
    ...(host ? rec.onPhone.map((p) => ({ key: `phone${p.id}`, icon: 'phone' as const, title: `Ask ${p.name} if they agree to be recorded`, actions: <><Button size="small" onClick={() => actions.recordingAnswer(true, p.id)}>Agreed</Button><Button size="small" onClick={() => actions.recordingAnswer(false, p.id)}>Declined</Button></> })) : []),
    ...(rec.state === 'asking' && (rec.hostSeat === room.me.id || gave) && rec.waitingFor.length ? [{ key: 'asking', icon: 'clock' as const, title: t.recWaiting(rec.waitingFor.join(', ')), actions: host ? <Button size="small" onClick={() => actions.recordingStop()}>{t.cancel}</Button> : undefined }] : []),
    ...(room.observe && room.observe.state !== 'asking' ? [{ key: 'observe', icon: 'view' as const, title: room.observe.state === 'waiting' ? t.observeWait(room.observe.name) : room.observe.state === 'agreed' ? t.observeYes(room.observe.name) : t.observeNo(room.observe.name), actions: <Button size="small" type="text" onClick={() => actions.clearObserve()}>{t.close}</Button> }] : []),
    ...(room.audioOnly ? [{ key: 'weak', icon: 'videoOff' as const, title: t.audioOnlyWhy, actions: <Button size="small" onClick={() => media.setCam(true)}>{t.startVideo}</Button> }] : []), ...(room.screen ? [{ key: 'share', icon: 'screen' as const, title: t.sharing, actions: <Button size="small" onClick={() => actions.stopShare()}>{t.stopShare}</Button> }] : []),
    ...(room.breakout.active ? [host ? { key: 'rooms', icon: 'columns' as const, title: `Breakout rooms are open. Current room: ${room.breakout.mine?.name ?? 'Main room'}${left === null ? '' : `. ${t.closesIn(left)}`}`, actions: <Button size="small" onClick={() => setPanel('breakout')}>Rooms</Button> } : { key: 'rooms', icon: 'columns' as const, title: `${t.inRoom} ${room.breakout.mine?.name ?? ''}`, text: left === null ? t.inRoomWhy : `${t.inRoomWhy} ${t.closesIn(left)}.`, actions: <Button size="small" onClick={() => { actions.breakoutHelp(); void message.success(t.askedHost); }}>{t.askHost}</Button> }] : []),
    ...(rec.state === 'off' && rec.reason && !['left', 'ended'].includes(rec.reason) ? [{ key: 'rec-off', icon: 'stop' as const, title: ['declined', 'new_declined'].includes(rec.reason) ? t.recOffDeclined(rec.who ?? '') : rec.reason === 'joined' ? t.recOffJoined(rec.who ?? '') : t.recOffStopped }] : []),
    ...room.notices.map((n) => ({ key: `n${n.id}`, icon: n.kind === 'error' ? 'warning' as const : 'info' as const, bad: n.kind === 'error', title: n.kind === 'asked_mute' ? t.askedMute(n.name ?? '') : n.kind === 'asked_stop' ? t.askedStop(n.name ?? '') : n.kind === 'audio_only_peer' ? t.audioOnlyThem(n.name ?? '') : n.kind === 'audio_only_self' ? t.audioOnlyWhy : n.kind === 'reconnected' ? t.reconnected : n.kind === 'withdrawn' ? (n.name ? t.withdrew(n.name, n.text === 'keep') : n.text === 'keep' ? t.keptDone : t.deletedDone) : n.text, actions: <Button size="small" type="text" onClick={() => actions.dismiss(n.id)}>{t.close}</Button> })),
  ];

  // One question at a time: what stops a recording first, then who may watch, then pictures and tasks.
  const mustAnswer = (rec.state === 'asking' || rec.state === 'paused') && rec.waitingFor.includes(room.me.name) && rec.hostSeat !== room.me.id && !gave; const task = room.tasks[0];
  const question = room.withdrawn ? <Question icon="record" title={t.keepAsk} actions={<><Button onClick={() => actions.withdrawnAnswer('keep')}>{t.keepIt}</Button><Button onClick={() => actions.withdrawnAnswer('delete')}>{t.deleteIt}</Button></>}><p>{t.keepWhy}</p></Question>
    : mustAnswer ? <Question icon="record" title={t.recQuestion(rec.by ?? '')} actions={<><Button onClick={() => answer(true)}>{t.yes}</Button><Button onClick={() => answer(false)}>{t.no}</Button></>}><p>{t.recWhy} {rec.words && t.recWords}</p></Question>
    : room.observe?.state === 'asking' ? <Question icon="view" title={t.observeAsk(room.observe.name)} actions={<><Button onClick={() => actions.observeAnswer(room.observe!.seat, true)}>{t.yes}</Button><Button onClick={() => actions.observeAnswer(room.observe!.seat, false)}>{t.no}</Button></>}><p>{t.observeWhy}</p></Question>
    : room.snapshotAsk ? <Question icon="camera" title={t.pictureAsk(room.snapshotAsk.by)} actions={<><Button onClick={() => actions.snapshotAnswer(room.snapshotAsk!.id, true)}>{t.yes}</Button><Button onClick={() => actions.snapshotAnswer(room.snapshotAsk!.id, false)}>{t.no}</Button></>}><p>{t.pictureWhy}</p></Question>
    : task ? <Question icon={task.kind === 'sign' ? 'signature' : task.kind === 'form' ? 'assessment' : 'billing'} title={task.kind === 'sign' ? t.signAsk(task.from) : task.kind === 'form' ? t.formAsk(task.from) : t.payAsk(task.from)} actions={<><Button onClick={() => { if (task.kind !== 'pay') setPaper({ url: `${task.url}${task.url.includes('?') ? '&' : '?'}lang=${lang}`, title: task.title }); else window.open(task.url, '_blank', 'noopener'); actions.taskDone(task.id); }}>{t.openTask}</Button><Button type="text" onClick={() => actions.taskDone(task.id)}>{t.laterTask}</Button></>}><p>{task.title}</p></Question> : null;

  const agreed = rec.consents.some((c) => c.name === room.me.name && c.agreed);
  const more: MenuProps['items'] = [
    ...allTabs.filter((x) => !inRow.includes(x)).map((x) => ({ key: `tab:${x.key}`, icon: <Icon name={x.icon} />, label: x.badge ? `${x.label} (${x.badge})` : x.label, onClick: () => setPanel(x.key) })), ...(allTabs.length > inRow.length ? [{ type: 'divider' as const }] : []),
    ...(host && features.recording ? (rec.state === 'off' ? [{ key: 'record', icon: <Icon name="record" />, label: t.recStart, disabled: room.isPrivate, onClick: () => actions.recordingAsk() }] : [...(rec.state === 'on' ? [{ key: 'pause', icon: <Icon name="pause" />, label: t.recPause, onClick: () => actions.recordingPause() }] : rec.state === 'paused' ? [{ key: 'resume', icon: <Icon name="record" />, label: t.recResume, onClick: () => actions.recordingResume() }] : []), { key: 'stop', icon: <Icon name="stop" />, label: t.recStop, onClick: () => actions.recordingStop() }]) : !host && agreed && ['on', 'paused'].includes(rec.state) ? [{ key: 'take', icon: <Icon name="stop" />, label: t.recTake, onClick: () => actions.recordingStop() }] : []),
    ...(small && canShare ? [{ key: 'share', icon: <Icon name="screen" />, label: room.screen ? t.stopShare : t.share, onClick: () => (room.screen ? actions.stopShare() : staff ? setDialog({ kind: 'share' }) : void share()) }] : []), ...(small || staff ? [{ key: 'hand', icon: <Icon name="hand" />, label: room.hand ? t.lowerHand : t.raiseHand, onClick: () => actions.toggleHand() }] : []),
    ...(features.reactions ? [{ key: 'react', icon: <Icon name="smile" />, label: t.react, onClick: () => setDialog({ kind: 'react' }) }] : []),
    ...(features.captions && !room.isPrivate ? [{ key: 'captions', icon: <Icon name="captions" />, label: t.captions, onClick: () => setDialog({ kind: 'captions' }) }] : []),
    ...(host && features.whiteboard ? [{ key: 'board', icon: <Icon name="whiteboard" />, label: room.board.open ? 'Close whiteboard' : 'Open whiteboard', onClick: () => actions.boardOpen(!room.board.open, false) }] : []),
    ...(host && (room.isPrivate || room.peers.length === 1) ? [{ key: 'private', icon: <Icon name={room.isPrivate ? 'unlock' : 'lock'} />, label: room.isPrivate ? 'End private visit' : 'Start private visit', disabled: !room.isPrivate && rec.state !== 'off', onClick: () => actions.setPrivate(!room.isPrivate) }] : []), { type: 'divider' as const },
    { key: 'view', icon: <Icon name="board" />, label: t.view, onClick: () => setDialog({ kind: 'view' }) }, { key: 'devices', icon: <Icon name="settings" />, label: staff ? 'Camera and audio' : t.effects, onClick: () => setDialog({ kind: 'devices' }) },
  ];

  return (
    <div ref={root} className={`vv-room${open ? ' vv-with-panel' : ''}`}>
      <h1 className="ss-sr-only">{t.title}</h1>
      <Announce peers={room.peers} waiting={host ? room.waiting : NOBODY} t={t} />
      {/* A document is read and signed over the picture: sound and camera go on. A payment opens at the payment service, in a window of its own. */}
      {paper && <section className="vv-paper" aria-label={paper.title}><header><h2>{paper.title}</h2><Button onClick={() => setPaper(null)}>{t.backToVisit}</Button></header><iframe src={paper.url} title={paper.title} /></section>}
      <div className="vv-main">
        <div className="vv-top">{header}
          {(rec.state === 'on' || rec.state === 'paused') && <span className={`vv-mark l-mid l-iflex l-strong l-g4 is-${rec.state}`} role="status"><Icon name={rec.state === 'on' ? 'record' : 'pause'} on />{rec.state === 'on' ? t.recording : t.recPausedWord}{recorder?.level !== null && recorder?.level !== undefined && rec.state === 'on' && <progress className="vv-loud" max={100} value={recorder.level} aria-label="Microphone level" />}</span>}
          {recorder?.saving && <span role="status">Saving the recording…</span>}{room.isPrivate && <span className="vv-mark l-mid l-iflex l-strong l-g4" title={t.privateOn}><Icon name="lock" />{t.privateMark}</span>}{room.locked && <span className="vv-mark l-mid l-iflex l-strong l-g4"><Icon name="lock" />{t.locked}</span>}
          {room.quality && room.quality !== 'good' && <span className="vv-mark l-mid l-iflex l-strong l-g4 is-weak"><Icon name="warning" />{room.quality === 'fair' ? t.qualityFair : t.qualityPoor}</span>}</div>
        {lines.length > 0 && <ul className="vv-says" aria-live="assertive">{lines.slice(0, 3).map((l) => <li key={l.key} className={l.bad ? 'is-bad' : undefined}><Icon name={l.icon} size={20} /><span><b>{l.title}</b>{l.text && <small>{l.text}</small>}</span>{l.actions}</li>)}</ul>}
        <div className={`vv-stage${focused || room.board.open ? ' vv-focused' : ''}`} data-count={Math.min(shown.length + (hideSelf ? 0 : 1), 16)}>
          {room.board.open ? <><div className="vv-stage-main"><Whiteboard t={t} board={room.board} me={room.me.id} host={host} onStroke={actions.boardStroke} onUndo={actions.boardUndo} onClear={actions.boardClear} onClose={() => actions.boardOpen(false, false)} onEveryone={(on) => actions.boardOpen(true, on)} onFile={host && visitId && member ? fileBoard : undefined} /></div><div className="vv-strip">{shown.map((p) => tile(p))}{selfTile}</div></>
            : focused ? <><div className="vv-stage-main">{focusScreen ? screenTile(focusScreen) : tile(focusPeer!, true)}</div><div className="vv-strip">{shown.map((p) => tile(p))}{selfTile}</div></> : <>{shown.map((p) => tile(p))}{selfTile}</>}
          <div hidden>{away.map((p) => <Video key={p.id} stream={p.media?.camera ?? null} speakerId={media.speakerId} />)}</div>
          {!(small && open) && question}
        </div>
        {pages > 1 && <nav className="vv-pages" aria-label={t.people}><button type="button" disabled={at === 0} aria-label={t.pageBefore} onClick={() => setPage(at - 1)}><Icon name="left" size={20} /></button><span aria-live="polite">{t.pageOf(at + 1, pages)}</span><button type="button" disabled={at >= pages - 1} aria-label={t.pageAfter} onClick={() => setPage(at + 1)}><Icon name="right" size={20} /></button></nav>}
        {room.captions.on && room.captions.mine && <div className="vv-captions" aria-live="polite">{room.captions.test && <small>{t.captionsTest}</small>}{room.captions.lines.map((l) => <p key={l.id} lang={l.language ?? undefined}>{l.name && <b>{l.name}</b>}{l.text}{l.translated && <small>{t.translated}</small>}</p>)}</div>}
        <div className="vv-controls" role="toolbar" aria-label={t.title}>
          <Control icon={media.mic ? 'mic' : 'micOff'} off={!media.mic} disabled={!media.hasMic} label={media.mic ? t.mute : t.unmute} keys="Alt+A" onClick={() => media.setMic(!media.mic)} /><Control icon={media.cam ? 'video' : 'videoOff'} off={!media.cam} disabled={!media.hasCam} label={media.cam ? t.stopVideo : t.startVideo} keys="Alt+V" onClick={() => media.setCam(!media.cam)} />
          {!small && canShare && <Control icon="screen" on={Boolean(room.screen)} label={room.screen ? t.stopShare : t.share} onClick={() => (room.screen ? actions.stopShare() : staff ? setDialog({ kind: 'share' }) : void share())} />}{!small && !staff && <Control icon="hand" on={room.hand} label={room.hand ? t.lowerHand : t.raiseHand} onClick={() => actions.toggleHand()} />}
          {inRow.map((x) => <Control key={x.key} icon={x.icon} on={panel === x.key} badge={x.badge} label={x.label} onClick={() => setPanel(panel === x.key ? null : x.key)} />)}
          <Dropdown trigger={['click']} placement="topRight" getPopupContainer={() => root.current ?? document.body} menu={{ items: more }}><button type="button" className="vv-control"><Icon name="more" size={24} /><span>{t.more}</span></button></Dropdown>
          <button type="button" className="vv-control is-leave" onClick={() => setDialog({ kind: 'leave' })}><Icon name="hangUp" size={24} on /><span>{t.leave}</span></button>
        </div>
      </div>
      {open && <aside className="vv-panel" aria-label={open.label}><header><h2>{open.label}</h2><Button type="text" icon={<Icon name="close" />} aria-label={t.close} onClick={() => setPanel(null)} /></header><div>{open.content}</div></aside>}
      {/* On a phone the panel covers the picture, so a question stands above the panel. */}
      {small && open && question && <div className="vv-over">{question}</div>}

      {dialog?.kind === 'leave' && <Modal open title={t.leaveSure} onCancel={close} footer={<div className="vv-leave"><Button onClick={close}>{t.cancel}</Button><Button type={host ? 'default' : 'primary'} onClick={() => { close(); actions.leave(); onLeave(); }}>{t.leave}</Button>{host && <Button type="primary" danger onClick={() => { close(); actions.end(); onLeave(); }}>End for everyone</Button>}</div>}>{host ? <><p>If you leave, the visit continues. If you end it, no one can rejoin.</p>{noConsent.length > 0 && <p className="vv-late">{noConsent.join(', ')} {noConsent.length === 1 ? 'has' : 'have'} not agreed to this kind of visit yet. Record the verbal consent before you end the visit, or it stays open for them.</p>}</> : null}</Modal>}
      {dialog?.kind === 'devices' && <Modal open title={staff ? 'Camera and audio' : t.effects} onCancel={close} footer={<Button onClick={close}>{t.close}</Button>}><DeviceChooser media={media} t={t} backgrounds={backgrounds} /></Modal>}
      {dialog?.kind === 'react' && <Modal open title={t.react} width={480} onCancel={close} footer={<Button onClick={close}>{t.close}</Button>}><div className="vv-picks">{REACTIONS.map((r) => <Button key={r.kind} icon={<Icon name={r.icon} />} onClick={() => { actions.react(r.kind); close(); }}>{r.label[i]}</Button>)}</div></Modal>}
      {dialog?.kind === 'captions' && <Modal open title={t.captions} width={480} onCancel={close} footer={<Button onClick={close}>{t.close}</Button>}><Choose label={t.captions} options={[{ value: 'off', label: t.capOff }, { value: 'spoken', label: t.capSpoken }, { value: 'en', label: t.capEn, note: t.translated }, { value: 'es', label: t.capEs, note: t.translated }]} value={room.captions.mine ?? 'off'} onChange={(k: 'off' | CaptionLang) => { captions(k); close(); }} /></Modal>}
      {dialog?.kind === 'view' && <Modal open title={t.view} width={480} onCancel={close} footer={<Button onClick={close}>{t.close}</Button>}><div className="vv-stack"><Choose label={t.view} options={[{ value: 'speaker', label: t.speakerView }, { value: 'gallery', label: t.gallery }]} value={view} onChange={(v: 'speaker' | 'gallery') => { setView(v); setPinned(null); }} /><label className="vv-line"><Switch checked={!hideSelf} onChange={(on) => setHideSelf(!on)} aria-label={t.showSelf} />{t.showSelf}</label><div className="vv-picks">{document.pictureInPictureEnabled && <Button icon={<Icon name="copy" />} onClick={() => { close(); void pip(); }}>{t.pip}</Button>}{document.fullscreenEnabled && <Button icon={<Icon name="full" />} onClick={() => { close(); fullScreen(); }}>{full ? t.exitFullScreen : t.fullScreen}</Button>}</div></div></Modal>}
      {dialog?.kind === 'share' && <Ask title={t.share} ok={t.share} onClose={close} onOk={async () => { window.setTimeout(() => void share(), 0); }}><p>{t.shareBefore}</p></Ask>}
      {dialog?.kind === 'rename' && <Ask title="Rename" ok="Rename" start={{ name: dialog.peer.name }} onClose={close} onOk={async (x: { name?: string }) => { actions.rename(dialog.peer.id, x.name!.trim()); }}><Form.Item name="name" label="Name" rules={neededText('Name')}><Input maxLength={80} /></Form.Item></Ask>}
      {dialog?.kind === 'remove' && <Ask title={`Remove ${dialog.peer.name}`} ok="Remove from visit" danger onClose={close} onOk={async () => { actions.remove(dialog.peer.id); }}><p>They leave now and can’t rejoin with the same link.</p></Ask>}
      {dialog?.kind === 'refuse' && <Ask title={`Remove ${dialog.peer.name}`} ok="Remove from waiting room" danger onClose={close} onOk={async () => { actions.remove(dialog.peer.id); }}><p>They see that they are no longer in the visit.</p></Ask>}
      {dialog?.kind === 'message' && <Ask title={`Message to ${dialog.peer.name}`} ok="Send message" onClose={close} onOk={async (x: { text?: string }) => { actions.messageWaiting(dialog.peer.id, x.text!.trim()); }}><Form.Item name="text" rules={neededText('Message')}><Input.TextArea autoSize={{ minRows: 3 }} maxLength={300} aria-label="Message" /></Form.Item></Ask>}
      {dialog?.kind === 'task' && visitId && <GiveTask visitId={visitId} seat={dialog.peer.id} name={member?.name ?? dialog.peer.name} onClose={close} />}
    </div>
  );
}

interface Todo { to_sign: Array<{ request_id: string; signer_id: string; title: string; signer: string; status: string }>; forms: Array<{ assignment_id: string; name: string }>; more_forms: Array<{ form_id: string; name: string }>; owes: number | string | null }
/** A document, a form or a payment on the member's own screen. The member signs, answers or pays, never staff. */
function GiveTask({ visitId, seat, name, onClose }: { visitId: string; seat: string; name: string; onClose: () => void }) {
  const [data, setData] = useState<Todo | null>(null); const [problem, setProblem] = useState<string | null>(null); const { message } = App.useApp(); const load = useCallback(() => { setProblem(null); act<Todo>('list_visit_member_tasks', { visit_id: visitId }).then(setData, (e) => setProblem(errorText(e))); }, [visitId]); useEffect(() => { load(); }, [load]);
  const owes = Number(data?.owes ?? 0); const waiting = useMemo(() => [...(data?.to_sign ?? []).map((x) => ({ value: `s:${x.request_id}:${x.signer_id}`, label: `Sign: ${x.title} (${x.signer})` })), ...(data?.forms ?? []).map((x) => ({ value: `a:${x.assignment_id}`, label: `Form: ${x.name}` })), ...(owes > 0 ? [{ value: 'pay', label: `Pay ${formatMoney(owes)}` }] : [])], [data, owes]);
  const more = (data?.more_forms ?? []).map((x) => ({ value: `f:${x.form_id}`, label: x.name })); const any = waiting.length + more.length > 0;
  const give = async (x: { what?: string }) => { const [kind, id, signer] = x.what!.split(':'); await act('give_visit_task', { visit_id: visitId, seat, ...(kind === 'pay' ? { amount: owes } : kind === 'a' ? { assignment_id: id } : kind === 'f' ? { form_id: id } : { request_id: id, signer_id: signer }) }); void message.success(`Sent to ${name}`); };
  return (
    <Ask title="Send document, form, or payment" ok={any ? 'Send to member' : undefined} onClose={onClose} onOk={give}>
      {problem ? <p className="vv-late">{problem} <Button size="small" onClick={load}>Try again</Button></p> : !data ? <p>Loading…</p> : !any ? <p>{name} has no documents to sign, no forms, and no open balance.</p>
        : <Form.Item name="what" initialValue={waiting.length === 1 ? waiting[0]!.value : undefined} label={`Opens on ${name}’s screen`} rules={needed('Item')}><Select showSearch={{ optionFilterProp: 'label' }} placeholder="Select" options={[...(waiting.length ? [{ label: 'Waiting for the member', options: waiting }] : []), ...(more.length ? [{ label: waiting.length ? 'Other forms' : 'Forms', options: more }] : [])]} /></Form.Item>}
    </Ask>
  );
}

const sizeWord = (n: number) => (n < 1_000_000 ? `${Math.max(1, Math.round(n / 1000))} KB` : `${(n / 1_000_000).toFixed(1)} MB`);
/** Messages and files between the people in the room. A file is read by the server before anyone can open it. */
function Chat({ room, t, lang, ticket, files }: { lang: Lang; room: Room; t: VisitStrings; ticket: string; files: boolean }) {
  const { message } = App.useApp(); const [draft, setDraft] = useState(''); const [busy, setBusy] = useState(false); const end = useRef<HTMLDivElement>(null); const pick = useRef<HTMLInputElement>(null); const n = room.chat.length; useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [n]);
  const call = async (path: string, init: RequestInit = {}) => { const r = await fetch(`${API_URL}/api/visits/seat/files${path}`, { ...init, headers: { 'x-visit-ticket': ticket, ...(init.headers ?? {}) } }); if (!r.ok) throw new Error((await r.json().catch(() => null) as { message?: string } | null)?.message ?? ''); return r; };
  const send = async (file: File) => { setBusy(true); try { await call(`?name=${encodeURIComponent(file.name)}`, { method: 'POST', body: file, headers: { 'Content-Type': 'application/octet-stream' } }); } catch (e) { void message.error((e as Error).message || t.fileBad); } finally { setBusy(false); } };
  const open = async (f: NonNullable<ChatLine['file']>) => { try { const r = await call(`/${f.id}`); await saveBytes(await r.arrayBuffer(), f.mime, f.name); } catch (e) { void message.error((e as Error).message || t.fileOpenBad); } };
  return (
    <div className="vv-chat"><p className="vv-quiet">{room.savesChat ? t.chatSaved : t.chatNote}</p>
      <div className="vv-chat-lines" aria-live="polite">{!n && <p className="vv-quiet">{t.chatEmpty}</p>}{room.chat.map((c) => <div key={c.id} className={`vv-chat-line${c.mine ? ' is-mine' : ''}`}><small>{c.mine ? t.you : c.name}, {formatClock(c.at, lang)}</small>{c.file ? <button type="button" className="vv-chat-file" onClick={() => void open(c.file!)}><Icon name="file" size={20} /><span><b>{c.file.name}</b><small>{sizeWord(c.file.size)}</small></span><Icon name="download" /></button> : <p>{c.text}</p>}</div>)}<div ref={end} /></div>
      <form onSubmit={(e) => { e.preventDefault(); const text = draft.trim(); if (text) { room.actions.sendChat(text); setDraft(''); } }}>{files && <><input ref={pick} type="file" hidden accept=".pdf,.png,.jpg,.jpeg,.heic,.webp,.gif,.txt,.doc,.docx,.xls,.xlsx" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void send(f); }} /><Button type="text" loading={busy} icon={<Icon name="attach" />} aria-label={t.sendFile} onClick={() => pick.current?.click()} /></>}<Input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={t.chatPlaceholder} maxLength={2000} aria-label={t.chatPlaceholder} /><Button htmlType="submit" disabled={!draft.trim()}>{t.send}</Button></form>
    </div>
  );
}
