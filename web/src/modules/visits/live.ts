// The connection to a visit's live room. It carries small messages only (who is here, the waiting room, chat, and
// the messages that let two devices find each other). It reconnects by itself with the same seat.
import { API_URL } from '../../config';

export type Msg = Record<string, unknown> & { t: string };
export type LiveStatus = 'connecting' | 'open' | 'reconnecting' | 'closed';

const roomUrl = (ticket: string) => {
  const base = API_URL ? API_URL.replace(/^http/, 'ws') : `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}`;
  return `${base}/api/visits/live?ticket=${encodeURIComponent(ticket)}`;
};

export class Live {
  private socket: WebSocket | null = null;
  private tries = 0;
  private timer: number | null = null;
  private beat: number | null = null;
  private stopped = false;
  private leaving = false;
  /** Round trip to the server in milliseconds, from the last answered ping. */
  rtt: number | null = null;

  constructor(private readonly ticket: string, private readonly onMessage: (m: Msg) => void, private readonly onStatus: (s: LiveStatus) => void) {}

  connect(): void {
    if (this.stopped) return;
    this.onStatus(this.tries ? 'reconnecting' : 'connecting');
    const socket = new WebSocket(roomUrl(this.ticket));
    this.socket = socket;
    socket.onopen = () => { this.tries = 0; this.onStatus('open'); this.beat = window.setInterval(() => this.send({ t: 'ping', at: Date.now() }), 10_000); };
    socket.onmessage = (event) => {
      let m: Msg;
      try { m = JSON.parse(String(event.data)) as Msg; } catch { return; }
      if (m.t === 'pong') { if (typeof m.at === 'number') this.rtt = Date.now() - m.at; return; }
      // After these the seat is over: do not come back.
      if (m.t === 'removed' || m.t === 'ended' || m.t === 'gone') this.stopped = true;
      this.onMessage(m);
      if (m.t === 'closing' && this.leaving) this.finish();
    };
    socket.onclose = () => {
      if (this.beat) { window.clearInterval(this.beat); this.beat = null; }
      if (this.socket !== socket) return;
      this.socket = null;
      if (this.stopped) { this.onStatus('closed'); return; }
      this.onStatus('reconnecting');
      this.tries += 1;
      this.timer = window.setTimeout(() => this.connect(), Math.min(8000, 500 * 2 ** Math.min(this.tries, 4)));
    };
    socket.onerror = () => { try { socket.close(); } catch { /* already closing */ } };
  }

  send(message: Record<string, unknown>): void {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(message));
  }

  /** One stretch of this person's speech, for live captions. */
  sendSound(pcm: ArrayBuffer): void {
    if (this.socket?.readyState === WebSocket.OPEN && this.socket.bufferedAmount < 1_000_000) this.socket.send(pcm);
  }

  /** Leaves on purpose. A closed tab or lost network is not this: the seat can come back for a while. */
  leave(): void {
    this.stopped = true;
    if (this.timer) window.clearTimeout(this.timer);
    if (this.leaving) return;
    this.leaving = true; this.send({ t: 'leave' });
    // The answer says what comes next (the following appointment, where to say how it went).
    window.setTimeout(() => this.finish(), 1500);
  }
  private finish(): void { try { this.socket?.close(); } catch { /* closed */ } }

  /** Stops without telling the room, so the seat can return (page unload). */
  stop(): void {
    this.stopped = true;
    if (this.timer) window.clearTimeout(this.timer);
    try { this.socket?.close(); } catch { /* closed */ }
  }
}
