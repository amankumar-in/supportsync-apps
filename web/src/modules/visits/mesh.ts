// Sound and picture, sent directly between the devices in a visit (WebRTC, encrypted with DTLS-SRTP). Each device
// connects to every other one. The room only passes along the small messages that let two devices find each other.
//
// Two devices can start changing the connection at the same moment; the "polite" side (decided from the two seat
// ids, so both agree) gives way. That is the standard pattern for this.
export interface IceServer { urls: string[]; username?: string; credential?: string }
export type Quality = 'good' | 'fair' | 'poor';
export interface PeerMedia { camera: MediaStream | null; screen: MediaStream | null; state: RTCPeerConnectionState; quality: Quality | null; failedFor: number }

/** What carries sound and picture: straight between the devices (`Mesh`), or through a media server (`Sfu`). */
export interface Transport {
  media(id: string): PeerMedia | null; has(id: string): boolean; add(id: string): void; remove(id: string): void; signal(from: string, data: Record<string, unknown>): Promise<void>;
  setCamera(stream: MediaStream | null): void; setScreen(stream: MediaStream | null): void; watch?(ids: string[], large: string | null): void; close(): void;
}
interface Peer {
  id: string; pc: RTCPeerConnection; polite: boolean; makingOffer: boolean; ignoreOffer: boolean;
  streams: Map<string, MediaStream>; cameraId: string | null; screenId: string | null; senders: Map<string, RTCRtpSender>;
  quality: Quality | null; last: { lost: number; received: number } | null; failedSince: number | null; restartTimer: number | null;
  /** Messages from the other device are handled one at a time, in the order they came. */
  chain: Promise<void>;
}
type Signal = { description?: RTCSessionDescriptionInit; candidate?: RTCIceCandidateInit | null; meta?: { cameraId: string | null; screenId: string | null } };

export class Mesh implements Transport {
  private readonly peers = new Map<string, Peer>();
  private camera: MediaStream | null = null;
  private screen: MediaStream | null = null;
  private timer: number | null = null;
  private limited = false;

  constructor(private readonly opts: { selfId: string; iceServers: IceServer[]; send: (to: string, data: Signal) => void; onChange: () => void; onQuality: (worst: Quality | null) => void }) {
    this.timer = window.setInterval(() => void this.measure(), 3000);
  }

  media(id: string): PeerMedia | null {
    const p = this.peers.get(id);
    if (!p) return null;
    return { camera: (p.cameraId && p.streams.get(p.cameraId)) || null, screen: (p.screenId && p.streams.get(p.screenId)) || null, state: p.pc.connectionState, quality: p.quality, failedFor: p.failedSince ? Date.now() - p.failedSince : 0 };
  }

  has(id: string) { return this.peers.has(id); }

  /** For troubleshooting a visit: the state of each connection, with no content. */
  debug() {
    return [...this.peers.values()].map((p) => ({ id: p.id.slice(0, 6), polite: p.polite, connection: p.pc.connectionState, ice: p.pc.iceConnectionState, gathering: p.pc.iceGatheringState, signaling: p.pc.signalingState,
      transceivers: p.pc.getTransceivers().map((t) => `${t.mid}:${t.receiver.track.kind}:${t.direction}>${t.currentDirection}`), senders: [...p.senders.keys()], streams: [...p.streams.keys()].length, cameraId: Boolean(p.cameraId),
      localRoutes: (p.pc.localDescription?.sdp.match(/a=candidate:[^\r\n]+/g) ?? []).map((c) => c.split(' ').slice(2, 8).join(' ')), remoteRoutes: (p.pc.remoteDescription?.sdp.match(/a=candidate:[^\r\n]+/g) ?? []).map((c) => c.split(' ').slice(2, 8).join(' ')) }));
  }

  add(id: string): void {
    if (this.peers.has(id) || id === this.opts.selfId) return;
    const pc = new RTCPeerConnection({ iceServers: this.opts.iceServers });
    const peer: Peer = { id, pc, polite: this.opts.selfId > id, makingOffer: false, ignoreOffer: false, streams: new Map(), cameraId: null, screenId: null, senders: new Map(), quality: null, last: null, failedSince: null, restartTimer: null, chain: Promise.resolve() };
    this.peers.set(id, peer);
    pc.onicecandidate = (e) => this.opts.send(id, { candidate: e.candidate ? e.candidate.toJSON() : null });
    pc.onnegotiationneeded = async () => {
      try { peer.makingOffer = true; await pc.setLocalDescription(); if (pc.localDescription) this.opts.send(id, { description: pc.localDescription.toJSON() }); }
      catch { /* the next negotiation covers it */ }
      finally { peer.makingOffer = false; }
    };
    pc.ontrack = (e) => {
      for (const stream of e.streams) {
        peer.streams.set(stream.id, stream);
        stream.onremovetrack = () => { if (!stream.getTracks().length) peer.streams.delete(stream.id); this.opts.onChange(); };
      }
      e.track.onunmute = () => this.opts.onChange();
      this.opts.onChange();
    };
    pc.onconnectionstatechange = () => {
      const state = pc.connectionState;
      if (state === 'connected') { peer.failedSince = null; }
      if (state === 'failed' || state === 'disconnected') {
        peer.failedSince ??= Date.now();
        // A short gap often heals by itself; if not, the route between the devices is found again.
        if (peer.restartTimer) window.clearTimeout(peer.restartTimer);
        peer.restartTimer = window.setTimeout(() => { if (['failed', 'disconnected'].includes(pc.connectionState)) pc.restartIce(); }, state === 'failed' ? 0 : 4000);
      }
      this.opts.onChange();
    };
    this.attach(peer);
    this.sendMeta(peer);
  }

  remove(id: string): void {
    const peer = this.peers.get(id);
    if (!peer) return;
    if (peer.restartTimer) window.clearTimeout(peer.restartTimer);
    peer.pc.onicecandidate = null; peer.pc.ontrack = null; peer.pc.onnegotiationneeded = null; peer.pc.onconnectionstatechange = null;
    peer.pc.close();
    this.peers.delete(id);
    this.opts.onChange();
  }

  /** A message from another device. Each waits for the one before it: a route (candidate) that arrives while the
   *  description it belongs to is still being applied would otherwise be refused and lost, and the two devices
   *  would never find each other. */
  signal(from: string, data: Signal): Promise<void> {
    const peer = this.peers.get(from);
    if (!peer) return Promise.resolve();
    peer.chain = peer.chain.then(() => this.apply(peer, from, data));
    return peer.chain;
  }

  private async apply(peer: Peer, from: string, data: Signal): Promise<void> {
    if (this.peers.get(from) !== peer) return;
    const pc = peer.pc;
    try {
      if (data.meta) { peer.cameraId = data.meta.cameraId; peer.screenId = data.meta.screenId; this.opts.onChange(); }
      if (data.description) {
        const collision = data.description.type === 'offer' && (peer.makingOffer || pc.signalingState !== 'stable');
        peer.ignoreOffer = !peer.polite && collision;
        if (peer.ignoreOffer) return;
        await pc.setRemoteDescription(data.description);
        if (data.description.type === 'offer') { await pc.setLocalDescription(); if (pc.localDescription) this.opts.send(from, { description: pc.localDescription.toJSON() }); }
      } else if (data.candidate !== undefined) {
        try { await pc.addIceCandidate(data.candidate ?? undefined); } catch (e) { if (!peer.ignoreOffer) throw e; }
      }
    } catch { /* a failed step is repaired by the next negotiation or an ICE restart */ }
  }

  /** Sets (or replaces) the camera and microphone being sent. Replacing a track needs no new negotiation. */
  setCamera(stream: MediaStream | null): void {
    this.camera = stream;
    for (const peer of this.peers.values()) { this.attach(peer); this.sendMeta(peer); }
  }
  setScreen(stream: MediaStream | null): void {
    this.screen = stream;
    for (const peer of this.peers.values()) { this.attach(peer); this.sendMeta(peer); }
  }

  private sendMeta(peer: Peer): void { this.opts.send(peer.id, { meta: { cameraId: this.camera?.id ?? null, screenId: this.screen?.id ?? null } }); }

  /** Makes what is being sent to one device match the current camera, microphone and shared screen. */
  private attach(peer: Peer): void {
    const want = new Map<string, { track: MediaStreamTrack; stream: MediaStream }>();
    for (const track of this.camera?.getTracks() ?? []) want.set(`camera:${track.kind}`, { track, stream: this.camera! });
    for (const track of this.screen?.getTracks() ?? []) want.set(`screen:${track.kind}`, { track, stream: this.screen! });
    for (const [key, sender] of peer.senders) {
      const next = want.get(key);
      if (!next) { try { peer.pc.removeTrack(sender); } catch { /* connection closed */ } peer.senders.delete(key); }
      else if (sender.track !== next.track) void sender.replaceTrack(next.track).catch(() => undefined);
    }
    for (const [key, next] of want) if (!peer.senders.has(key)) { try { peer.senders.set(key, peer.pc.addTrack(next.track, next.stream)); } catch { /* connection closed */ } }
  }

  /** On a weaker connection the picture is sent smaller so the sound stays clear. */
  private async limit(on: boolean): Promise<void> {
    if (this.limited === on) return;
    this.limited = on;
    for (const peer of this.peers.values()) {
      const sender = peer.senders.get('camera:video');
      if (!sender) continue;
      const params = sender.getParameters();
      if (!params.encodings?.length) continue;
      params.encodings[0]!.maxBitrate = on ? 250_000 : undefined as unknown as number;
      params.encodings[0]!.scaleResolutionDownBy = on ? 2 : 1;
      if (!on) delete (params.encodings[0] as { maxBitrate?: number }).maxBitrate;
      await sender.setParameters(params).catch(() => undefined);
    }
  }

  private async measure(): Promise<void> {
    let worst: Quality | null = null;
    for (const peer of this.peers.values()) {
      // Not connected is not a weak connection: it is shown on that person's picture, and the picture is not turned off for it.
      if (peer.pc.connectionState !== 'connected') { if (peer.quality !== null) { peer.quality = null; this.opts.onChange(); } continue; }
      let rtt = 0; let lost = 0; let received = 0;
      try {
        const stats = await peer.pc.getStats();
        stats.forEach((report: Record<string, unknown>) => {
          if (report.type === 'candidate-pair' && report.state === 'succeeded' && report.nominated && typeof report.currentRoundTripTime === 'number') rtt = Math.max(rtt, report.currentRoundTripTime);
          if (report.type === 'inbound-rtp') { lost += Number(report.packetsLost ?? 0); received += Number(report.packetsReceived ?? 0); }
        });
      } catch { continue; }
      const before = peer.last; peer.last = { lost, received };
      const dLost = before ? Math.max(0, lost - before.lost) : 0; const dAll = before ? Math.max(0, received - before.received) + dLost : 0;
      const loss = dAll > 20 ? dLost / dAll : 0;
      const quality: Quality = loss > 0.1 || rtt > 0.8 ? 'poor' : loss > 0.03 || rtt > 0.35 ? 'fair' : 'good';
      if (quality !== peer.quality) { peer.quality = quality; this.opts.onChange(); }
      if (!worst || quality === 'poor' || (quality === 'fair' && worst === 'good')) worst = quality;
    }
    await this.limit(worst === 'fair' || worst === 'poor');
    this.opts.onQuality(worst);
  }

  close(): void {
    if (this.timer) window.clearInterval(this.timer);
    for (const id of [...this.peers.keys()]) this.remove(id);
  }
}
