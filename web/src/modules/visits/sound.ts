// The sound of a session on its way to the server. The browser records it, writes each stretch of it into its own store on this device, locked with a
// key that cannot leave the browser, and sends it when the recording stops. If the connection or the page is lost, it is sent later from that store.
// Nothing here starts a recording: it follows what the server says (everyone agreed, paused, stopped). Only sound is recorded, never a picture.
// Precedent: Abridge and Nuance DAX (recording goes on without a connection and uploads later). Requirements: TELE-082, 106, 126, 127.
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from '../../lib/api';
import { sendRecording } from './api';

const TYPES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'];
/** What this browser records in, or null. */
export const recordType = (): string | null => pickMime();
const pickMime = () => TYPES.find((m) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m)) ?? null;
export const canRecord = () => typeof AudioContext !== 'undefined' && pickMime() !== null;
/** One file stays well under what the server takes; a longer session is saved in parts. */
const PART_MINUTES = 50; const KEEP_MS = 24 * 3600_000;

// ---------- The store on this device ----------

interface Kept { id: string; visitId: string; capture: string; mime: string; seconds: number; touched: number }
interface Piece { run: string; n: number; iv: Uint8Array<ArrayBuffer>; data: ArrayBuffer }
const wait = <T,>(r: IDBRequest<T>) => new Promise<T>((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error ?? new Error('This browser couldn’t save the recording.')); });
let opened: Promise<{ db: IDBDatabase; key: CryptoKey }> | null = null;
const store = () => (opened ??= (async () => {
  const ask = indexedDB.open('visit-sound', 1);
  ask.onupgradeneeded = () => { ask.result.createObjectStore('key'); ask.result.createObjectStore('runs', { keyPath: 'id' }); ask.result.createObjectStore('pieces', { keyPath: ['run', 'n'] }); };
  const db = await wait(ask); const got = await wait(db.transaction('key').objectStore('key').get('key')) as CryptoKey | undefined; if (got) return { db, key: got };
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']); await wait(db.transaction('key', 'readwrite').objectStore('key').put(key, 'key')); return { db, key };
})());
const keepRun = async (r: Kept) => { const { db } = await store(); await wait(db.transaction('runs', 'readwrite').objectStore('runs').put(r)); };
const keepPiece = async (run: string, n: number, sound: Blob) => { const { db, key } = await store(); const iv = crypto.getRandomValues(new Uint8Array(12)); const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, await sound.arrayBuffer()); await wait(db.transaction('pieces', 'readwrite').objectStore('pieces').put({ run, n, iv, data } satisfies Piece)); };
const drop = async (id: string) => { const { db } = await store(); const t = db.transaction(['runs', 'pieces'], 'readwrite'); t.objectStore('runs').delete(id); t.objectStore('pieces').delete(IDBKeyRange.bound([id, 0], [id, Number.MAX_SAFE_INTEGER])); await new Promise<void>((ok, no) => { t.oncomplete = () => ok(); t.onerror = () => no(t.error ?? new Error('This browser couldn’t save the recording.')); }); };
const soundOf = async (r: Kept) => { const { db, key } = await store(); const pieces = await wait(db.transaction('pieces').objectStore('pieces').getAll(IDBKeyRange.bound([r.id, 0], [r.id, Number.MAX_SAFE_INTEGER]))) as Piece[]; const open = await Promise.all(pieces.map((p) => crypto.subtle.decrypt({ name: 'AES-GCM', iv: p.iv }, key, p.data))); return new Blob(open, { type: r.mime }); };
/** Recordings running in this window: they are not sent as left over. */
const running = new Set<string>();

/** Sends what an earlier page or a lost connection left behind for this visit. Answers how many parts still wait. */
export async function sendLeftOver(visitId: string): Promise<{ sent: number; waiting: number; problem: string | null }> {
  let sent = 0; let waiting = 0; let problem: string | null = null;
  try {
    const { db } = await store(); const all = await wait(db.transaction('runs').objectStore('runs').getAll()) as Kept[];
    for (const r of all) {
      if (Date.now() - r.touched > KEEP_MS) { await drop(r.id); continue; }
      // Another window may still be recording it: it writes every five seconds.
      if (r.visitId !== visitId || running.has(r.id) || Date.now() - r.touched < 15_000) continue;
      const sound = await soundOf(r); if (!sound.size) { await drop(r.id); continue; }
      try { await sendRecording(r.visitId, r.capture, r.seconds, sound, r.mime); await drop(r.id); sent++; } catch (e) { waiting++; problem = e instanceof ApiError ? e.message : 'The recording could not be sent.'; }
    }
  } catch { /* This browser keeps nothing between pages (a private window): there is nothing left over. */ }
  return { sent, waiting, problem };
}

// ---------- Recording ----------

/** Records the sound of several people into one file. People can come and go while it runs. */
class Recorder {
  private readonly ctx = new AudioContext(); private readonly out = this.ctx.createMediaStreamDestination(); private readonly meter = this.ctx.createAnalyser(); private readonly inputs = new Map<string, MediaStreamAudioSourceNode>();
  private rec: MediaRecorder | null = null; private run: Kept | null = null; private n = 0; private since = 0; private done = 0; private quietSince = Date.now(); private stopped = false;
  constructor(private readonly visitId: string, private readonly capture: string, private readonly mime: string, private readonly out_: { saved: () => void; saving: (n: number) => void; failed: (why: string) => void }) { this.meter.fftSize = 1024; }
  tracks(tracks: MediaStreamTrack[]): void {
    for (const [id, node] of this.inputs) if (!tracks.some((t) => t.id === id)) { node.disconnect(); this.inputs.delete(id); }
    for (const t of tracks) if (!this.inputs.has(t.id)) { const node = this.ctx.createMediaStreamSource(new MediaStream([t])); node.connect(this.out); node.connect(this.meter); this.inputs.set(t.id, node); }
  }
  private seconds(): number { return Math.round((this.done + (this.since ? Date.now() - this.since : 0)) / 1000); }
  start(): void {
    void this.ctx.resume(); const run: Kept = { id: crypto.randomUUID(), visitId: this.visitId, capture: this.capture, mime: this.mime.split(';')[0]!, seconds: 0, touched: Date.now() }; const pieces: Blob[] = []; const saving: Array<Promise<unknown>> = [];
    this.run = run; this.n = 0; this.done = 0; this.since = Date.now(); this.quietSince = Date.now(); running.add(run.id);
    const rec = new MediaRecorder(this.out.stream, { mimeType: this.mime, audioBitsPerSecond: 32_000 }); this.rec = rec;
    rec.ondataavailable = (e) => { if (!e.data.size) return; pieces.push(e.data); const n = ++this.n; run.seconds = this.seconds(); run.touched = Date.now(); saving.push(Promise.all([keepRun({ ...run }), keepPiece(run.id, n, e.data)]).catch(() => undefined)); if (run.seconds > PART_MINUTES * 60 && rec.state === 'recording') { rec.stop(); this.start(); } };
    rec.onstop = () => { void this.send(run, pieces, saving); };
    rec.start(5000);
  }
  private async send(run: Kept, pieces: Blob[], saving: Array<Promise<unknown>>): Promise<void> {
    await Promise.all(saving); const sound = new Blob(pieces, { type: run.mime }); if (!sound.size) { running.delete(run.id); return; }
    this.out_.saving(1);
    try { await sendRecording(run.visitId, run.capture, Math.max(1, run.seconds), sound, run.mime); running.delete(run.id); await drop(run.id).catch(() => undefined); this.out_.saved(); }
    catch (e) { running.delete(run.id); await keepRun({ ...run, touched: Date.now() - 15_000 }).catch(() => undefined); this.out_.failed(e instanceof ApiError && e.status !== 0 ? e.message : 'No connection. The recording is kept on this device, locked, and is sent when the connection is back.'); }
    finally { this.out_.saving(-1); }
  }
  pause(): void { if (this.rec?.state === 'recording') { this.rec.pause(); this.done += Date.now() - this.since; this.since = 0; } }
  resume(): void { if (this.rec?.state === 'paused') { this.rec.resume(); this.since = Date.now(); this.quietSince = Date.now(); } }
  /** How loud it is, 0 to 100, and for how many seconds nothing was heard. */
  level(): { level: number; quiet: number } {
    const data = new Uint8Array(this.meter.fftSize); this.meter.getByteTimeDomainData(data); const top = data.reduce((m, x) => Math.max(m, Math.abs(x - 128)), 0); if (top > 3 || this.rec?.state !== 'recording') this.quietSince = Date.now();
    return { level: Math.min(100, Math.round((top / 64) * 100)), quiet: Math.round((Date.now() - this.quietSince) / 1000) };
  }
  stop(): void { if (this.stopped) return; this.stopped = true; if (this.since) { this.done += Date.now() - this.since; this.since = 0; } if (this.run) this.run.seconds = this.seconds(); if (this.rec && this.rec.state !== 'inactive') this.rec.stop(); void this.ctx.close(); }
}

export interface Sound { /** This window is recording. */ on: boolean; level: number; /** Seconds without any sound. */ quiet: number; saving: boolean; problem: string | null; retry: () => void }
/** Records `tracks` while `run` is on and this window is the one that records, pauses with it, and sends the sound when it stops. */
export function useSound({ visitId, run, state, tracks, onSaved }: { visitId: string; run: string | null; state: 'on' | 'paused'; tracks: MediaStreamTrack[]; onSaved: () => void }): Sound {
  const rec = useRef<Recorder | null>(null); const saved = useRef(onSaved); const now = useRef(tracks); useEffect(() => { saved.current = onSaved; now.current = tracks; });
  const [on, setOn] = useState(false); const [saving, setSaving] = useState(0); const [problem, setProblem] = useState<string | null>(null); const [heard, setHeard] = useState({ level: 0, quiet: 0 });
  const retry = useCallback(() => { void sendLeftOver(visitId).then((r) => { if (r.sent) saved.current(); if (r.sent || r.waiting) setProblem(r.waiting ? r.problem : null); }); }, [visitId]);
  useEffect(() => { const first = window.setTimeout(retry, 0); const later = window.setTimeout(retry, 20_000); window.addEventListener('online', retry); return () => { window.clearTimeout(first); window.clearTimeout(later); window.removeEventListener('online', retry); }; }, [retry]);
  useEffect(() => {
    if (!run) return undefined; const mime = pickMime(); if (!mime) { const t = window.setTimeout(() => setProblem('This browser can’t record sound. Use a current version of Chrome, Edge, Firefox or Safari.'), 0); return () => window.clearTimeout(t); }
    const r = new Recorder(visitId, run, mime, { saved: () => { setProblem(null); saved.current(); }, saving: (n) => setSaving((x) => x + n), failed: setProblem }); rec.current = r; r.tracks(now.current); r.start();
    const first = window.setTimeout(() => setOn(true), 0); const meter = window.setInterval(() => setHeard(r.level()), 500);
    // The screen stays on while a session is recorded; phones stop the microphone of a page behind a locked screen.
    let lock: WakeLockSentinel | null = null; const awake = () => { if (document.visibilityState === 'visible') void navigator.wakeLock?.request('screen').then((l) => { lock = l; }, () => undefined); }; awake(); document.addEventListener('visibilitychange', awake);
    if ('mediaSession' in navigator) navigator.mediaSession.metadata = new MediaMetadata({ title: 'Recording a session' });
    return () => { window.clearTimeout(first); window.clearInterval(meter); document.removeEventListener('visibilitychange', awake); void lock?.release(); if ('mediaSession' in navigator) navigator.mediaSession.metadata = null; r.stop(); rec.current = null; setOn(false); };
  }, [run, visitId]);
  const key = tracks.map((t) => t.id).join(); useEffect(() => { rec.current?.tracks(now.current); }, [key]);
  useEffect(() => { if (state === 'paused') rec.current?.pause(); else rec.current?.resume(); }, [state, run]);
  return { on, ...heard, saving: saving > 0, problem, retry };
}
/** The microphone of this device, for a session in the room or on the phone. */
export async function openMicrophone(): Promise<MediaStream> {
  try { return await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: true, autoGainControl: true } }); }
  catch (e) { throw new Error((e as Error).name === 'NotAllowedError' ? 'The microphone is blocked for this page. Allow it in the browser’s address bar and try again.' : 'No microphone was found on this device.', { cause: e }); }
}
/** Says something aloud on this device, when it can. */
export function sayAloud(words: string, lang: 'en' | 'es'): void { if (!('speechSynthesis' in window)) return; const u = new SpeechSynthesisUtterance(words); u.lang = lang === 'es' ? 'es-US' : 'en-US'; window.speechSynthesis.cancel(); window.speechSynthesis.speak(u); }
