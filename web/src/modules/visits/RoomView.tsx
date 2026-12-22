// The visit screen itself: everyone's picture, the controls, chat and the list of people. The member's join page and
// the staff screen both use it; staff also get the waiting room and the host's tools.
//
// Laid out the way people already know from other video meeting products: pictures in a grid or one large with a
// strip beside it, a row of round controls along the bottom, a panel on the right for chat and people.
import {
  AppstoreOutlined, AudioMutedOutlined, AudioOutlined, CheckOutlined, CloseOutlined, CompressOutlined, DesktopOutlined, EllipsisOutlined, ExpandOutlined, EyeInvisibleOutlined, EyeOutlined,
  HeartOutlined, LikeOutlined, MessageOutlined, PhoneOutlined, PushpinFilled, PushpinOutlined, SettingOutlined, SmileOutlined, SwitcherOutlined, TeamOutlined, UserOutlined, VideoCameraAddOutlined,
  VideoCameraOutlined, WifiOutlined, EditOutlined, ApartmentOutlined, FontSizeOutlined } from '@ant-design/icons';
import { Alert, App, Badge, Button, Dropdown, Input, Popover, Segmented, Space, Tag, Tooltip, Typography } from 'antd';
import { Whiteboard } from './Whiteboard';
import { Breakouts } from './Breakouts';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { formatClock } from '../../lib/format';
import type { LocalMedia } from './devices';
import { DeviceChooser, Video } from './parts';
import type { VisitStrings } from './strings';
import type { Room, RoomPeer } from './useRoom';

export interface SideTab { key: string; label: string; icon: ReactNode; badge?: number; content: ReactNode; /** Also gets a button in the control row. The rest are reached from the panel's own tabs. */ inBar?: boolean }
interface Props {
  room: Room; media: LocalMedia; t: VisitStrings; features: { chat: boolean; screenShare: boolean; reactions: boolean; whiteboard?: boolean; breakouts?: boolean; recording?: boolean; captions?: boolean };
  /** Staff are reminded to share one window before a screen share starts. */
  staff?: boolean; tabs?: SideTab[]; header?: ReactNode; quickReplies?: string[];
  /** Shown when this device cannot reach another person's device at all: the documented fallback. */
  unreachable?: (peer: RoomPeer) => ReactNode;
  onLeave: () => void;
}

const REACTIONS: Array<{ kind: string; icon: ReactNode; label: string }> = [
  { kind: 'thumbs_up', icon: <LikeOutlined />, label: 'Thumbs up' }, { kind: 'clap', icon: <SmileOutlined />, label: 'Applause' }, { kind: 'heart', icon: <HeartOutlined />, label: 'Heart' },
  { kind: 'yes', icon: <CheckOutlined />, label: 'Yes' }, { kind: 'no', icon: <CloseOutlined />, label: 'No' },
];
const typing = (target: EventTarget | null) => target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));

/** Who is talking right now, from the loudness of each person's sound. Read on this device only. */
function useSpeaker(peers: RoomPeer[]): string | null {
  const [speaker, setSpeaker] = useState<string | null>(null);
  const key = peers.map((p) => `${p.id}:${p.media?.camera?.id ?? ''}`).join('|');
  const latest = useRef(peers);
  useEffect(() => { latest.current = peers; });
  useEffect(() => {
    if (typeof AudioContext === 'undefined') return undefined;
    const ctx = new AudioContext();
    const taps = latest.current.flatMap((p) => {
      const track = p.media?.camera?.getAudioTracks()[0];
      if (!track) return [];
      const source = ctx.createMediaStreamSource(new MediaStream([track])); const analyser = ctx.createAnalyser(); analyser.fftSize = 256; source.connect(analyser);
      return [{ id: p.id, source, analyser, data: new Uint8Array(analyser.frequencyBinCount) }];
    });
    const timer = window.setInterval(() => {
      let best: string | null = null; let loud = 14;
      for (const tap of taps) { tap.analyser.getByteTimeDomainData(tap.data); let peak = 0; for (const v of tap.data) peak = Math.max(peak, Math.abs(v - 128)); if (peak > loud) { loud = peak; best = tap.id; } }
      if (best) setSpeaker(best);
    }, 400);
    return () => { window.clearInterval(timer); taps.forEach((tap) => tap.source.disconnect()); void ctx.close(); };
  }, [key]);
  return speaker;
}

export function RoomView({ room, media, t, features, staff, tabs = [], header, quickReplies = [], unreachable, onLeave }: Props) {
  const { modal, message } = App.useApp();
  const { actions } = room;
  const host = room.me.role === 'host';
  const [view, setView] = useState<'gallery' | 'speaker'>('gallery');
  const [pinned, setPinned] = useState<string | null>(null);
  const [panel, setPanel] = useState<string | null>(null);
  // Whether this person has answered the current request to record. A new request asks again.
  const [answered, setAnswered] = useState(false);
  const asking = room.recording.state === 'asking';
  const iAsked = room.recording.hostSeat === room.me.id;
  useEffect(() => { setAnswered(asking && iAsked); }, [asking, iAsked]);
  const [hideSelf, setHideSelf] = useState(false);
  const [full, setFull] = useState(false);
  const [draft, setDraft] = useState('');
  const [talking, setTalking] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const chatEnd = useRef<HTMLDivElement>(null);
  const speaker = useSpeaker(room.peers);

  // Keys people already know: hold Space to talk while muted; Alt or Cmd with A for the microphone, with V for the camera.
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (typing(e.target)) return;
      if (e.code === 'Space' && !e.repeat && !media.mic && media.hasMic) { e.preventDefault(); media.setMic(true); setTalking(true); }
      if ((e.altKey || e.metaKey) && e.code === 'KeyA') { e.preventDefault(); media.setMic(!media.mic); }
      if ((e.altKey || e.metaKey) && e.code === 'KeyV') { e.preventDefault(); media.setCam(!media.cam); }
    };
    const up = (e: KeyboardEvent) => { if (e.code === 'Space' && talking) { media.setMic(false); setTalking(false); } };
    window.addEventListener('keydown', down); window.addEventListener('keyup', up);
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); };
  }, [media, talking]);
  useEffect(() => { const change = () => setFull(Boolean(document.fullscreenElement)); document.addEventListener('fullscreenchange', change); return () => document.removeEventListener('fullscreenchange', change); }, []);
  useEffect(() => { actions.setChatOpen(panel === 'chat'); }, [actions, panel]);
  useEffect(() => { if (panel === 'chat') chatEnd.current?.scrollIntoView({ block: 'end' }); }, [panel, room.chat.length]);

  const share = useCallback(async () => {
    if (room.screen) { actions.stopShare(); return; }
    const go = async () => { if (!(await actions.shareScreen())) void message.info(t.shareBlocked); };
    if (staff) modal.confirm({ title: t.share, content: t.shareBefore, okText: t.share, onOk: go });
    else await go();
  }, [actions, message, modal, room.screen, staff, t]);
  const pip = useCallback(async () => {
    const el = root.current?.querySelector<HTMLVideoElement>('.vv-stage-main video, .vv-tile:not(.vv-self) video');
    try { if (document.pictureInPictureElement) await document.exitPictureInPicture(); else await el?.requestPictureInPicture(); } catch { /* the browser refused */ }
  }, []);
  const fullScreen = useCallback(() => { if (document.fullscreenElement) void document.exitFullscreen(); else void root.current?.requestFullscreen?.().catch(() => undefined); }, []);
  const leave = useCallback(() => {
    if (host) {
      const ask = modal.confirm({
        title: t.leaveSure, content: 'Leave and let the others carry on, or end the visit for everyone.', closable: true, maskClosable: true,
        footer: (
          <div className="vv-leave-actions">
            <Button onClick={() => ask.destroy()}>Stay</Button>
            <Button onClick={() => { ask.destroy(); actions.leave(); onLeave(); }}>Just leave</Button>
            <Button danger type="primary" onClick={() => { ask.destroy(); actions.end(); onLeave(); }}>End for everyone</Button>
          </div>
        ),
      });
    }
    else modal.confirm({ title: t.leaveSure, okText: t.leave, okButtonProps: { danger: true }, onOk: () => { actions.leave(); onLeave(); } });
  }, [actions, host, modal, onLeave, t]);

  // What is shown large: something kept in view here, else what the host shows to everyone, else a shared screen, else (speaker view) whoever is talking.
  const sharer = room.peers.find((p) => p.sharing && p.media?.screen);
  const focusId = pinned ?? room.spotlight ?? (sharer ? `screen:${sharer.id}` : view === 'speaker' ? speaker ?? room.peers[0]?.id ?? null : null);
  const hands = useMemo(() => room.peers.filter((p) => p.hand !== null).sort((a, b) => (a.hand ?? 0) - (b.hand ?? 0)), [room.peers]);
  const roleLabel = (p: { role: string; guestRole: string | null }) => p.guestRole ?? (p.role === 'host' ? t.host : p.role === 'staff' ? t.staff : p.role === 'guest' ? t.guest : null);

  const hostMenu = (p: RoomPeer) => ({
    items: [
      { key: 'pin', icon: pinned === p.id ? <PushpinFilled /> : <PushpinOutlined />, label: pinned === p.id ? t.unpin : t.pin, onClick: () => setPinned(pinned === p.id ? null : p.id) },
      ...(host ? [
        { key: 'spot', icon: <EyeOutlined />, label: room.spotlight === p.id ? 'Stop showing to everyone' : 'Show to everyone', onClick: () => actions.spotlight(room.spotlight === p.id ? null : p.id) },
        { type: 'divider' as const },
        { key: 'mute', icon: <AudioMutedOutlined />, label: 'Mute', disabled: !p.mic, onClick: () => actions.hostMute(p.id) },
        { key: 'stop', icon: <VideoCameraAddOutlined />, label: 'Turn off their camera', disabled: !p.cam, onClick: () => actions.hostStopVideo(p.id) },
        ...(p.hand !== null ? [{ key: 'hand', label: 'Lower their hand', onClick: () => actions.lowerHand(p.id) }] : []),
        { key: 'rename', label: 'Change the name shown', onClick: () => { let name = p.name; modal.confirm({ title: 'Change the name shown', icon: null, content: <Input defaultValue={p.name} maxLength={80} onChange={(e) => { name = e.target.value; }} aria-label="Name shown" />, okText: 'Save', onOk: () => { if (name.trim()) actions.rename(p.id, name.trim()); } }); } },
        ...(p.role === 'staff' ? [{ key: 'cohost', label: 'Make co-host', onClick: () => actions.cohost(p.id) }] : []),
        { type: 'divider' as const },
        { key: 'remove', danger: true, label: 'Remove from the visit', onClick: () => modal.confirm({ title: `Remove ${p.name} from the visit?`, content: 'They cannot come back on the same link seat. This is written to the visit log.', okText: 'Remove', okButtonProps: { danger: true }, onOk: () => actions.remove(p.id) }) },
      ] : []),
    ],
  });

  const tile = (p: RoomPeer, large = false) => {
    const lost = p.media && ['failed', 'disconnected'].includes(p.media.state);
    const showVideo = p.cam && p.media?.camera && p.media.camera.getVideoTracks().length > 0;
    return (
      <div key={p.id} className={`vv-tile${large ? ' vv-large' : ''}${speaker === p.id ? ' vv-speaking' : ''}`} data-peer={p.id}>
        {/* Sound always plays from here, with or without a picture. */}
        <Video stream={p.media?.camera ?? null} speakerId={media.speakerId} className={showVideo ? '' : 'vv-hidden'} label={p.name} />
        {!showVideo && <div className="vv-avatar"><UserOutlined /><span>{p.audioOnly ? t.audioOnly : t.cameraOff}</span></div>}
        {lost && <div className="vv-lost">{(p.media?.failedFor ?? 0) > 20000 ? t.cannotReach(p.name) : t.lostWith(p.name)}</div>}
        <div className="vv-name">
          {!p.mic && <AudioMutedOutlined aria-label={t.muted} />}
          <span>{p.name}</span>
          {roleLabel(p) && <Tag variant="filled">{roleLabel(p)}</Tag>}
          {p.hand !== null && <Tag color="gold" variant="solid">{t.raiseHand}</Tag>}
          {room.spotlight === p.id && <Tag color="blue" variant="solid">{t.spotlighted}</Tag>}
          {p.quality && p.quality !== 'good' && <Tooltip title={p.quality === 'poor' ? t.qualityPoor : t.qualityFair}><WifiOutlined className={p.quality === 'poor' ? 'vv-bad' : 'vv-warn'} /></Tooltip>}
        </div>
        <div className="vv-reactions" aria-live="polite">{room.reactions.filter((r) => r.from === p.id).map((r) => <span key={r.id} className="vv-reaction">{REACTIONS.find((x) => x.kind === r.kind)?.icon}</span>)}</div>
        <Dropdown menu={hostMenu(p)} trigger={['click']}><Button className="vv-tile-menu" size="small" shape="circle" icon={<EllipsisOutlined />} aria-label={`Options for ${p.name}`} /></Dropdown>
      </div>
    );
  };
  const selfTile = hideSelf ? null : (
    <div key="self" className="vv-tile vv-self">
      {media.cam && media.hasCam ? <Video stream={media.stream} muted mirror label={t.you} /> : <div className="vv-avatar"><UserOutlined /><span>{room.audioOnly ? t.audioOnly : t.cameraOff}</span></div>}
      <div className="vv-name">{!media.mic && <AudioMutedOutlined aria-label={t.muted} />}<span>{room.me.name} ({t.you})</span>{room.hand && <Tag color="gold" variant="solid">{t.raiseHand}</Tag>}</div>
      <div className="vv-reactions">{room.reactions.filter((r) => r.from === room.me.id).map((r) => <span key={r.id} className="vv-reaction">{REACTIONS.find((x) => x.kind === r.kind)?.icon}</span>)}</div>
    </div>
  );
  const screenTile = (p: RoomPeer) => (
    <div key={`screen:${p.id}`} className="vv-tile vv-large vv-screen"><Video stream={p.media?.screen ?? null} contain muted label={`${p.name}: ${t.sharing}`} /><div className="vv-name"><DesktopOutlined /><span>{p.name}: {t.sharing}</span></div></div>
  );

  const focusPeer = focusId && !focusId.startsWith('screen:') ? room.peers.find((p) => p.id === focusId) : null;
  const focusScreen = focusId?.startsWith('screen:') ? room.peers.find((p) => `screen:${p.id}` === focusId) : null;
  const focused = Boolean(focusPeer || focusScreen);
  const others = room.peers.filter((p) => p.id !== focusPeer?.id);
  const count = room.peers.length + (hideSelf ? 0 : 1);
  const unreached = unreachable ? room.peers.filter((p) => (p.media?.failedFor ?? 0) > 20000) : [];

  const people = (
    <div className="vv-people">
      {host && (
        <section>
          <div className="vv-panel-head"><Typography.Text strong>Waiting room ({room.waiting.length})</Typography.Text>{room.waiting.length > 1 && <Button size="small" type="primary" onClick={() => actions.admitAll()}>Let everyone in</Button>}</div>
          {room.waiting.length === 0 && <Typography.Text type="secondary">Nobody is waiting.</Typography.Text>}
          {room.waiting.map((w) => (
            <div key={w.id} className="vv-person vv-waiting-person">
              <div className="vv-person-main"><Typography.Text strong>{w.name}</Typography.Text><Typography.Text type="secondary">{w.role === 'member' ? 'Member' : w.role === 'staff' ? 'Staff' : w.role} · waiting since {formatClock(w.since)}</Typography.Text>
                {w.consent?.askedForStaff && <Tag color="orange">Asked to speak to staff about consent first</Tag>}
                {w.consent?.accepted && <Tag color="green">Accepted the consent wording on the join page</Tag>}
              </div>
              <Space wrap>
                <Button size="small" type="primary" onClick={() => actions.admit(w.id)}>Let in</Button>
                <Dropdown trigger={['click']} menu={{ items: [...quickReplies.map((q) => ({ key: q, label: q, onClick: () => { actions.messageWaiting(w.id, q); void message.success(`Sent to ${w.name}`); } })), { type: 'divider' as const }, { key: 'own', label: 'Write a message…', onClick: () => { let text = ''; modal.confirm({ title: `Message to ${w.name}`, icon: null, content: <Input.TextArea rows={3} maxLength={300} onChange={(e) => { text = e.target.value; }} aria-label="Message" />, okText: 'Send', onOk: () => { if (text.trim()) actions.messageWaiting(w.id, text.trim()); } }); } }] }}><Button size="small">Message</Button></Dropdown>
                <Button size="small" danger onClick={() => modal.confirm({ title: `Remove ${w.name} from the waiting room?`, content: 'They see a neutral message. This is written to the visit log.', okText: 'Remove', okButtonProps: { danger: true }, onOk: () => actions.remove(w.id) })}>Remove</Button>
              </Space>
            </div>
          ))}
        </section>
      )}
      <section>
        <div className="vv-panel-head"><Typography.Text strong>In the visit ({room.peers.length + 1})</Typography.Text></div>
        <div className="vv-person"><div className="vv-person-main"><Typography.Text strong>{room.me.name} ({t.you})</Typography.Text>{roleLabel(room.me) && <Typography.Text type="secondary">{roleLabel(room.me)}</Typography.Text>}</div><Space>{media.mic ? <AudioOutlined /> : <AudioMutedOutlined />}{media.cam ? <VideoCameraOutlined /> : <VideoCameraAddOutlined />}</Space></div>
        {room.peers.map((p) => (
          <div key={p.id} className="vv-person">
            <div className="vv-person-main"><Typography.Text strong>{p.name}</Typography.Text><Typography.Text type="secondary">{[roleLabel(p), p.audioOnly ? t.audioOnly : null, p.sharing ? t.sharing : null].filter(Boolean).join(' · ')}</Typography.Text></div>
            <Space>{p.hand !== null && <Tag color="gold">{t.raiseHand}</Tag>}{p.mic ? <AudioOutlined /> : <AudioMutedOutlined />}{p.cam ? <VideoCameraOutlined /> : <VideoCameraAddOutlined />}<Dropdown menu={hostMenu(p)} trigger={['click']}><Button size="small" type="text" icon={<EllipsisOutlined />} aria-label={`Options for ${p.name}`} /></Dropdown></Space>
          </div>
        ))}
        {hands.length > 0 && host && <Typography.Paragraph type="secondary" className="vv-hands">Hands raised, in order: {hands.map((p) => p.name).join(', ')}</Typography.Paragraph>}
      </section>
    </div>
  );
  const chat = (
    <div className="vv-chat">
      <Typography.Text type="secondary" className="vv-chat-note">{t.chatNote}</Typography.Text>
      <div className="vv-chat-lines" aria-live="polite">
        {room.chat.length === 0 && <Typography.Text type="secondary">{t.chatEmpty}</Typography.Text>}
        {room.chat.map((c) => <div key={c.id} className={`vv-chat-line${c.mine ? ' vv-mine' : ''}`}><Typography.Text type="secondary">{c.mine ? t.you : c.name} · {formatClock(c.at)}</Typography.Text><div>{c.text}</div></div>)}
        <div ref={chatEnd} />
      </div>
      <form className="vv-chat-form" onSubmit={(e) => { e.preventDefault(); const text = draft.trim(); if (text) { actions.sendChat(text); setDraft(''); } }}>
        <Input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={t.chatPlaceholder} maxLength={2000} aria-label={t.chatPlaceholder} />
        <Button type="primary" htmlType="submit" disabled={!draft.trim()}>{t.send}</Button>
      </form>
    </div>
  );
  const allTabs: SideTab[] = [
    { key: 'people', label: t.people, icon: <TeamOutlined />, badge: host ? room.waiting.length : 0, content: people, inBar: true },
    ...(features.chat ? [{ key: 'chat', label: t.chat, icon: <MessageOutlined />, badge: room.unread, content: chat, inBar: true }] : []),
    ...tabs,
    ...(host && features.breakouts !== false ? [{ key: 'breakout', label: 'Breakout rooms', icon: <ApartmentOutlined />, content: <Breakouts room={room} />, inBar: false }] : []),
  ];
  const open = allTabs.find((x) => x.key === panel);

  return (
    <div ref={root} className={`vv-room${open ? ' vv-with-panel' : ''}`}>
      <div className="vv-main">
        <div className="vv-top">
          <div className="vv-top-left">{header}{room.quality && <Tooltip title={room.quality === 'good' ? t.qualityGood : room.quality === 'fair' ? t.qualityFair : t.qualityPoor}><span className={`vv-quality vv-q-${room.quality}`}><WifiOutlined /> {room.quality === 'good' ? t.qualityGood : room.quality === 'fair' ? t.qualityFair : t.qualityPoor}</span></Tooltip>}{room.locked && <Tag color="gold">{t.locked}</Tag>}</div>
          <Segmented size="small" value={view} onChange={(v) => { setView(v as 'gallery' | 'speaker'); setPinned(null); }} options={[{ value: 'gallery', label: t.gallery, icon: <AppstoreOutlined /> }, { value: 'speaker', label: t.speakerView, icon: <UserOutlined /> }]} aria-label="Layout" />
        </div>
        <div className="vv-notices" aria-live="assertive">
          {room.link === 'reconnecting' && <Alert type="warning" showIcon title={t.reconnecting} />}
          {room.audioOnly && <Alert type="warning" showIcon title={t.audioOnly} description={t.audioOnlyWhy} action={<Button size="small" onClick={() => media.setCam(true)}>{t.startVideo}</Button>} />}
          {room.breakout.active && !host && <Alert type="info" showIcon title={`${t.inRoom} ${room.breakout.mine?.name ?? ''}`} description={t.inRoomWhy} action={<Button size="small" onClick={() => { actions.breakoutHelp(); void message.success(t.askedHost); }}>{t.askHost}</Button>} />}
          {room.breakout.active && host && <Alert type="info" showIcon title={`Breakout rooms are open. You are in ${room.breakout.mine?.name ?? 'the main room'}.`} action={<Button size="small" onClick={() => setPanel('breakout')}>Manage rooms</Button>} />}
          {room.recording.state === 'on' && <Alert type="error" showIcon title={t.recOn} action={<Button size="small" onClick={() => actions.recordingStop()}>{host ? t.recStop : t.recWithdraw}</Button>} />}
          {room.recording.state === 'asking' && (answered
            ? <Alert type="info" showIcon title={t.recWaiting(room.recording.waitingFor.join(', '))} action={host ? <Button size="small" onClick={() => actions.recordingStop()}>{t.recStop}</Button> : undefined} />
            : <Alert type="warning" showIcon title={t.recAsk(room.recording.by ?? '')} action={<Space><Button size="small" type="primary" onClick={() => { setAnswered(true); actions.recordingAnswer(true); }}>{t.recAgree}</Button><Button size="small" onClick={() => { setAnswered(true); actions.recordingAnswer(false); }}>{t.recDecline}</Button></Space>} />)}
          {room.recording.state === 'off' && room.recording.reason && room.recording.reason !== 'left' && <Alert type="info" showIcon title={room.recording.reason === 'declined' ? t.recOffDeclined(room.recording.who ?? '') : room.recording.reason === 'joined' ? t.recOffJoined(room.recording.who ?? '') : t.recOffStopped} />}
          {room.screen && <Alert type="info" showIcon title={t.sharing} action={<Button size="small" onClick={() => actions.stopShare()}>{t.stopShare}</Button>} />}
          {room.notices.map((n) => (
            <Alert key={n.id} closable onClose={() => actions.dismiss(n.id)} showIcon type={n.kind === 'error' ? 'error' : n.kind === 'reconnected' ? 'success' : 'info'}
              title={n.kind === 'asked_mute' ? t.askedMute(n.name ?? '') : n.kind === 'asked_stop' ? t.askedStop(n.name ?? '') : n.kind === 'audio_only_peer' ? t.audioOnlyThem(n.name ?? '') : n.kind === 'audio_only_self' ? t.audioOnlyWhy : n.kind === 'reconnected' ? t.reconnected : n.text} />
          ))}
          {unreached.map((p) => <div key={p.id}>{unreachable!(p)}</div>)}
        </div>
        {room.captions.on && <div className="vv-captions" aria-live="polite">{room.captions.test && <span className="vv-captions-tag">{t.captionsTest}</span>}{room.captions.line ? room.captions.line.text : ''}</div>}
        <div className={`vv-stage${focused || room.board.open ? ' vv-focused' : ''}`} data-count={Math.min(count, 9)}>
          {room.board.open ? (
            <>
              <div className="vv-stage-main"><Whiteboard board={room.board} me={room.me.id} host={host} onStroke={actions.boardStroke} onUndo={actions.boardUndo} onClear={actions.boardClear} onClose={() => actions.boardOpen(false, false)} onEveryone={(on) => actions.boardOpen(true, on)} /></div>
              <div className="vv-strip">{room.peers.map((p) => tile(p))}{selfTile}</div>
            </>
          ) : focused ? (
            <>
              <div className="vv-stage-main">{focusScreen ? screenTile(focusScreen) : tile(focusPeer!, true)}</div>
              <div className="vv-strip">{focusScreen ? room.peers.map((p) => tile(p)) : others.map((p) => tile(p))}{selfTile}</div>
            </>
          ) : (<>{room.peers.map((p) => tile(p))}{selfTile}</>)}
        </div>
        {!media.mic && media.hasMic && <div className="vv-hint">{t.holdSpace}</div>}
        <div className="vv-controls" role="toolbar" aria-label="Visit controls">
          <Tooltip title={`${media.mic ? t.mute : t.unmute} (Alt+A)`}><Button size="large" shape="circle" danger={!media.mic} type={media.mic ? 'default' : 'primary'} disabled={!media.hasMic} icon={media.mic ? <AudioOutlined /> : <AudioMutedOutlined />} aria-label={media.mic ? t.mute : t.unmute} aria-pressed={!media.mic} onClick={() => media.setMic(!media.mic)} /></Tooltip>
          <Tooltip title={`${media.cam ? t.stopVideo : t.startVideo} (Alt+V)`}><Button size="large" shape="circle" danger={!media.cam} type={media.cam ? 'default' : 'primary'} disabled={!media.hasCam} icon={media.cam ? <VideoCameraOutlined /> : <VideoCameraAddOutlined />} aria-label={media.cam ? t.stopVideo : t.startVideo} aria-pressed={!media.cam} onClick={() => media.setCam(!media.cam)} /></Tooltip>
          {features.screenShare && typeof navigator.mediaDevices?.getDisplayMedia === 'function' && <Tooltip title={room.screen ? t.stopShare : t.share}><Button size="large" shape="circle" type={room.screen ? 'primary' : 'default'} icon={<DesktopOutlined />} aria-label={room.screen ? t.stopShare : t.share} aria-pressed={Boolean(room.screen)} onClick={() => void share()} /></Tooltip>}
          <Tooltip title={room.hand ? t.lowerHand : t.raiseHand}><Button size="large" shape="circle" type={room.hand ? 'primary' : 'default'} icon={<LikeOutlined rotate={270} />} aria-label={room.hand ? t.lowerHand : t.raiseHand} aria-pressed={room.hand} onClick={() => actions.toggleHand()} /></Tooltip>
          {features.reactions && <Popover trigger="click" content={<Space>{REACTIONS.map((r) => <Tooltip key={r.kind} title={r.label}><Button shape="circle" icon={r.icon} aria-label={r.label} onClick={() => actions.react(r.kind)} /></Tooltip>)}</Space>}><Tooltip title={t.react}><Button size="large" shape="circle" icon={<SmileOutlined />} aria-label={t.react} /></Tooltip></Popover>}
          <span className="vv-controls-gap" />
          {allTabs.filter((tab) => tab.inBar).map((tab) => <Tooltip key={tab.key} title={tab.label}><Badge count={tab.badge ?? 0} size="small"><Button size="large" shape="circle" type={panel === tab.key ? 'primary' : 'default'} icon={tab.icon} aria-label={tab.label} aria-pressed={panel === tab.key} onClick={() => setPanel(panel === tab.key ? null : tab.key)} /></Badge></Tooltip>)}
          <Popover trigger="click" placement="topRight" title={t.settings} content={<div className="vv-popover"><DeviceChooser media={media} t={t} /></div>}><Tooltip title={t.settings}><Button size="large" shape="circle" icon={<SettingOutlined />} aria-label={t.settings} /></Tooltip></Popover>
          <Dropdown trigger={['click']} placement="topRight" menu={{ items: [
            ...allTabs.filter((tab) => !tab.inBar).map((tab) => ({ key: `tab:${tab.key}`, icon: tab.icon, label: tab.label, onClick: () => setPanel(tab.key) })),
            ...(allTabs.some((tab) => !tab.inBar) ? [{ type: 'divider' as const }] : []),
            ...(host && features.recording ? [{ key: 'record', icon: <AudioOutlined />, label: room.recording.state === 'off' ? 'Record for the note' : 'Stop recording', onClick: () => (room.recording.state === 'off' ? actions.recordingAsk() : actions.recordingStop()) }] : []),
            ...(host && features.captions ? [{ key: 'captions', icon: <FontSizeOutlined />, label: room.captions.on ? 'Turn off captions' : 'Turn on captions', onClick: () => actions.captions(!room.captions.on) }] : []),
            ...(host && features.whiteboard !== false ? [{ key: 'board', icon: <EditOutlined />, label: room.board.open ? 'Close the whiteboard' : 'Open a whiteboard', onClick: () => actions.boardOpen(!room.board.open, false) }] : []),
            { key: 'self', icon: hideSelf ? <EyeOutlined /> : <EyeInvisibleOutlined />, label: hideSelf ? t.showSelf : t.hideSelf, onClick: () => setHideSelf(!hideSelf) },
            ...(document.pictureInPictureEnabled ? [{ key: 'pip', icon: <SwitcherOutlined />, label: t.pip, onClick: () => void pip() }] : []),
            { key: 'full', icon: full ? <CompressOutlined /> : <ExpandOutlined />, label: full ? t.exitFullScreen : t.fullScreen, onClick: fullScreen },
          ] }}><Tooltip title={t.more}><Button size="large" shape="circle" icon={<EllipsisOutlined />} aria-label={t.more} /></Tooltip></Dropdown>
          <Button size="large" danger type="primary" shape="round" icon={<PhoneOutlined rotate={225} />} onClick={leave}>{host ? 'Leave or end' : t.leave}</Button>
        </div>
      </div>
      {open && (
        <aside className="vv-panel" aria-label={open.label}>
          <div className="vv-panel-title"><Typography.Title level={5}>{open.label}</Typography.Title><Button type="text" icon={<CloseOutlined />} aria-label="Close panel" onClick={() => setPanel(null)} /></div>
          <div className="vv-panel-body">{open.content}</div>
        </aside>
      )}
    </div>
  );
}
