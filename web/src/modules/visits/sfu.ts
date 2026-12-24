// Sound and picture through a media server (LiveKit, on our own machine): each device sends once and the server passes it on, so that a group of 50
// can meet and somebody on the phone can be heard. It does the same work as `Mesh`, with the same functions, so the room does not know which one runs.
//
// The visit room decides who hears and sees whom (`add` and `remove`). This device then tells the media server that exactly those people may receive its
// sound and picture, and asks for theirs. So nobody in the waiting room or in another breakout room receives anything, whatever their own device does.
// Precedents: Zoom and Google Meet send small pictures for a grid and none for people who are not on the screen.
import { ConnectionQuality, ConnectionState, Room, RoomEvent, Track, VideoQuality, type LocalTrackPublication, type RemoteParticipant, type RemoteTrackPublication } from 'livekit-client';
import type { PeerMedia, Quality, Transport } from './mesh';

interface Peer { camera: MediaStream | null; screen: MediaStream | null; tracks: string; since: number | null }
type Slot = 'camera:video' | 'camera:audio' | 'screen:video' | 'screen:audio';
const SOURCE: Record<Slot, Track.Source> = { 'camera:video': Track.Source.Camera, 'camera:audio': Track.Source.Microphone, 'screen:video': Track.Source.ScreenShare, 'screen:audio': Track.Source.ScreenShareAudio };

export class Sfu implements Transport {
  private readonly room = new Room({ adaptiveStream: false, dynacast: true, stopLocalTrackOnUnpublish: false });
  private readonly peers = new Map<string, Peer>();
  private readonly sent = new Map<Slot, { track: MediaStreamTrack; pub: LocalTrackPublication }>();
  private camera: MediaStream | null = null; private screen: MediaStream | null = null;
  private seen: Set<string> | null = null; private large: string | null = null;
  private timer: number; private retry: number | null = null; private tries = 0; private closed = false;
  /** Changes of what is sent are made one after another. */
  private chain: Promise<void> = Promise.resolve();

  constructor(private readonly opts: { ask: () => void; onChange: () => void; onQuality: (worst: Quality | null) => void }) {
    const r = this.room; const look = () => this.look();
    r.on(RoomEvent.ParticipantConnected, () => { this.permit(); look(); }).on(RoomEvent.ParticipantDisconnected, look).on(RoomEvent.ParticipantAttributesChanged, () => { this.permit(); look(); })
      .on(RoomEvent.TrackPublished, look).on(RoomEvent.TrackUnpublished, look).on(RoomEvent.TrackSubscribed, look).on(RoomEvent.TrackUnsubscribed, look).on(RoomEvent.TrackSubscriptionPermissionChanged, look)
      .on(RoomEvent.ConnectionStateChanged, look).on(RoomEvent.ConnectionQualityChanged, () => this.opts.onChange())
      .on(RoomEvent.Disconnected, () => { this.sent.clear(); look(); this.again(); });
    this.timer = window.setInterval(() => this.opts.onQuality(this.peers.size ? this.own() : null), 3000);
  }

  /** Enters the media server with the pass the visit room gave. */
  async open(url: string, token: string): Promise<void> {
    if (this.closed || this.room.state !== ConnectionState.Disconnected) return;
    try {
      await this.room.connect(url, token, { autoSubscribe: false });
      if (this.closed) { void this.room.disconnect(false); return; }
      this.tries = 0; this.permit(); this.publish(); this.look();
    } catch { this.look(); this.again(); }
  }
  /** The connection is gone for good, or never came: a new pass, a little later each time. */
  private again(): void {
    if (this.closed || this.retry !== null) return;
    this.retry = window.setTimeout(() => { this.retry = null; if (!this.closed) this.opts.ask(); }, Math.min(15_000, 1000 * 2 ** this.tries++));
  }

  /** Somebody on the phone is known to the media server by a name of its own; the seat stands in their details. */
  private find(id: string): RemoteParticipant | undefined { return this.room.remoteParticipants.get(id) ?? [...this.room.remoteParticipants.values()].find((p) => p.attributes.seat === id); }
  has(id: string) { return this.peers.has(id); }
  add(id: string): void { if (this.peers.has(id)) return; this.peers.set(id, { camera: null, screen: null, tracks: '', since: Date.now() }); this.permit(); this.look(); }
  remove(id: string): void {
    if (!this.peers.delete(id)) return;
    this.permit(); this.find(id)?.trackPublications.forEach((p) => (p as RemoteTrackPublication).setSubscribed(false)); this.opts.onChange();
  }
  /** Devices do not talk to each other here. */
  signal(): Promise<void> { return Promise.resolve(); }

  /** Who may receive what this device sends. */
  private permit(): void {
    if (this.room.state !== ConnectionState.Connected) return;
    this.room.localParticipant.setTrackSubscriptionPermissions(false, [...this.peers.keys()].flatMap((id) => { const p = this.find(id); return p ? [{ participantIdentity: p.identity, allowAll: true }] : []; }));
  }

  /** Takes the sound of everybody in the room, and the picture of whoever is on this screen, as large as it is shown. */
  private look(): void {
    const connected = this.room.state === ConnectionState.Connected;
    for (const [id, peer] of this.peers) {
      const who = this.find(id); peer.since = connected && who ? null : peer.since ?? Date.now();
      const pubs = [...(who?.trackPublications.values() ?? [])] as RemoteTrackPublication[];
      for (const pub of pubs) {
        if (!pub.isDesired) pub.setSubscribed(true);
        if (pub.source !== Track.Source.Camera || !pub.isSubscribed) continue;
        const on = !this.seen || this.seen.has(id); if (pub.isEnabled !== on) pub.setEnabled(on);
        const few = (this.seen?.size ?? this.peers.size); if (on) pub.setVideoQuality(this.large === id || few <= 2 ? VideoQuality.HIGH : few <= 9 ? VideoQuality.MEDIUM : VideoQuality.LOW);
      }
      const of = (...sources: Track.Source[]) => pubs.flatMap((p) => (sources.includes(p.source) && p.track ? [p.track.mediaStreamTrack] : []));
      // A caller's sound has no source of its own.
      const camera = of(Track.Source.Camera, Track.Source.Microphone, Track.Source.Unknown); const screen = of(Track.Source.ScreenShare, Track.Source.ScreenShareAudio); const tracks = `${camera.map((t) => t.id).join()}|${screen.map((t) => t.id).join()}`;
      if (tracks !== peer.tracks) { peer.tracks = tracks; peer.camera = camera.length ? new MediaStream(camera) : null; peer.screen = screen.length ? new MediaStream(screen) : null; }
    }
    this.opts.onChange();
  }
  /** Which people are on this screen now, and who is shown large. The others are heard, and their picture is not sent here. */
  watch(ids: string[], large: string | null): void { this.seen = new Set(ids); this.large = large; this.look(); }

  private own(): Quality | null { const q = this.room.localParticipant.connectionQuality; return q === ConnectionQuality.Lost ? 'poor' : q === ConnectionQuality.Poor ? 'fair' : q === ConnectionQuality.Unknown ? null : 'good'; }
  media(id: string): PeerMedia | null {
    const p = this.peers.get(id); if (!p) return null; const who = this.find(id); const q = who?.connectionQuality;
    return { camera: p.camera, screen: p.screen, state: p.since === null ? 'connected' : Date.now() - p.since > 6000 ? 'disconnected' : 'connecting', quality: q === ConnectionQuality.Poor || q === ConnectionQuality.Lost ? 'poor' : q === ConnectionQuality.Unknown || !q ? null : 'good', failedFor: p.since ? Date.now() - p.since : 0 };
  }

  setCamera(stream: MediaStream | null): void { this.camera = stream; this.publish(); }
  setScreen(stream: MediaStream | null): void { this.screen = stream; this.publish(); }
  /** Makes what the server gets match the current camera, microphone and shared screen. */
  private publish(): void {
    this.chain = this.chain.then(async () => {
      if (this.closed || this.room.state !== ConnectionState.Connected) return;
      const want = new Map<Slot, MediaStreamTrack>();
      for (const t of this.camera?.getTracks() ?? []) want.set(`camera:${t.kind as 'audio' | 'video'}`, t);
      for (const t of this.screen?.getTracks() ?? []) want.set(`screen:${t.kind as 'audio' | 'video'}`, t);
      for (const [slot, was] of [...this.sent]) if (want.get(slot) !== was.track) { this.sent.delete(slot); await this.room.localParticipant.unpublishTrack(was.track, false); }
      for (const [slot, track] of want) if (!this.sent.has(slot) && track.readyState === 'live') this.sent.set(slot, { track, pub: await this.room.localParticipant.publishTrack(track, { source: SOURCE[slot], simulcast: slot === 'camera:video', dtx: true }) });
    }).catch(() => { /* the next change, or the next connection, sends it again */ });
  }

  close(): void {
    this.closed = true; window.clearInterval(this.timer); if (this.retry !== null) window.clearTimeout(this.retry);
    this.peers.clear(); void this.room.disconnect(false);
  }
}
