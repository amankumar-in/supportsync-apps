// This device's camera, microphone and speaker: asking for them, choosing between them, and checking them before a
// visit. Nothing here is sent anywhere; it only prepares what the visit will use.
import { blurSupported, hasEffect, loadBackground, startBlur, type BlurPipeline, type Effect } from './blur';
import { useCallback, useEffect, useRef, useState } from 'react';

export type MediaProblem = 'blocked' | 'none_found' | 'in_use' | 'unsupported' | 'other';
export interface DeviceChoice { id: string; label: string }
export interface LocalMedia {
  stream: MediaStream | null; mic: boolean; cam: boolean; hasMic: boolean; hasCam: boolean; problem: MediaProblem | null; asking: boolean;
  mics: DeviceChoice[]; cams: DeviceChoice[]; speakers: DeviceChoice[]; micId: string | null; camId: string | null; speakerId: string | null; canChooseSpeaker: boolean;
  noise: boolean; level: number;
  /** Picture effects: whether this browser can do them, what is behind the person ('none', 'blur' or a picture's address), the lift for dim rooms, and why an effect stopped. */
  blurAvailable: boolean; background: string; lowLight: boolean; blurStarting: boolean; blurProblem: string | null; setBackground: (background: string) => Promise<void>; setLowLight: (on: boolean) => Promise<void>;
  start: (want?: { audio?: boolean; video?: boolean }) => Promise<void>; setMic: (on: boolean) => void; setCam: (on: boolean) => void;
  chooseMic: (id: string) => Promise<void>; chooseCam: (id: string) => Promise<void>; chooseSpeaker: (id: string) => void; setNoise: (on: boolean) => Promise<void>; stop: () => void;
}

const problemOf = (error: unknown): MediaProblem => {
  const name = (error as { name?: string })?.name ?? '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'blocked';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'none_found';
  if (name === 'NotReadableError' || name === 'AbortError') return 'in_use';
  return 'other';
};
export const mediaSupported = () => typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia) && typeof RTCPeerConnection !== 'undefined';

const KEY = 'supportsync.visit.devices';
const remembered = (): { micId?: string; camId?: string; speakerId?: string; background?: string; lowLight?: string; blur?: string } => { try { return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, string>; } catch { return {}; } };
const remember = (patch: Record<string, string | null>) => { try { localStorage.setItem(KEY, JSON.stringify({ ...remembered(), ...patch })); } catch { /* private mode */ } };

export function useLocalMedia(): LocalMedia {
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [mic, setMicOn] = useState(true);
  const [cam, setCamOn] = useState(true);
  const [problem, setProblem] = useState<MediaProblem | null>(null);
  const [asking, setAsking] = useState(false);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [micId, setMicId] = useState<string | null>(remembered().micId ?? null);
  const [camId, setCamId] = useState<string | null>(remembered().camId ?? null);
  const [speakerId, setSpeakerId] = useState<string | null>(remembered().speakerId ?? null);
  const [noise, setNoiseOn] = useState(true);
  const [level, setLevel] = useState(0);
  const ref = useRef<MediaStream | null>(null);
  const flags = useRef({ mic: true, cam: true });
  // Background blur. `raw` is the camera's own track; while blur is on, the stream carries the blurred track instead.
  const [blurAvailable] = useState(() => blurSupported());
  const [background, setBackgroundState] = useState(() => (blurSupported() ? remembered().background ?? (remembered().blur === 'on' ? 'blur' : 'none') : 'none'));
  const [lowLight, setLowLightState] = useState(() => blurSupported() && remembered().lowLight === 'on');
  const [blurStarting, setBlurStarting] = useState(false);
  const [blurProblem, setBlurProblem] = useState<string | null>(null);
  const raw = useRef<MediaStreamTrack | null>(null);
  const pipeline = useRef<BlurPipeline | null>(null);
  const wanted = useRef({ background, lowLight });

  const list = useCallback(async () => { try { setDevices(await navigator.mediaDevices.enumerateDevices()); } catch { /* not allowed yet */ } }, []);
  const audioWants = useCallback((id: string | null, suppress: boolean): MediaTrackConstraints => ({ ...(id ? { deviceId: { exact: id } } : {}), echoCancellation: true, noiseSuppression: suppress, autoGainControl: true }), []);
  const videoWants = useCallback((id: string | null): MediaTrackConstraints => ({ ...(id ? { deviceId: { exact: id } } : { facingMode: 'user' }), width: { ideal: 1280 }, height: { ideal: 720 } }), []);

  const adopt = useCallback((next: MediaStream) => {
    for (const t of next.getAudioTracks()) t.enabled = flags.current.mic;
    for (const t of next.getVideoTracks()) t.enabled = flags.current.cam;
    if (raw.current) raw.current.enabled = flags.current.cam;
    ref.current = next; setStream(next);
  }, []);

  const endBlur = useCallback(() => { pipeline.current?.stop(); pipeline.current = null; }, []);
  /**
   * Takes a stream straight from the camera and returns the one to send: the same stream, or with the picture blurred.
   * If blur is wanted and cannot start, the picture is sent without it and a notice says so.
   */
  const dress = useCallback(async (fromCamera: MediaStream): Promise<MediaStream> => {
    endBlur();
    const camera = fromCamera.getVideoTracks()[0] ?? null;
    if (raw.current && raw.current !== camera) raw.current.stop();
    raw.current = camera;
    const device = camera?.getSettings().deviceId;
    if (device) setCamId(device);
    if (!camera || (wanted.current.background === 'none' && !wanted.current.lowLight)) return fromCamera;
    setBlurStarting(true);
    const off = (why: string) => { wanted.current = { background: 'none', lowLight: false }; setBackgroundState('none'); setLowLightState(false); setBlurProblem(why); };
    try {
      const { background: behind, lowLight: lift } = wanted.current;
      const effect: Effect = { background: behind === 'none' || behind === 'blur' ? behind : await loadBackground(behind), lowLight: lift };
      if (!hasEffect(effect)) return fromCamera;
      const made = await startBlur(camera, (why) => {
        // The effect stopped mid-visit. A clinical visit keeps its picture: the camera stays on without it, and the person is told.
        off(why);
        const current = ref.current;
        pipeline.current?.stop(); pipeline.current = null;
        if (current) { const next = new MediaStream([...current.getAudioTracks(), camera]); for (const t of next.getVideoTracks()) t.enabled = flags.current.cam; ref.current = next; setStream(next); }
      }, effect);
      pipeline.current = made; setBlurProblem(null);
      return new MediaStream([...fromCamera.getAudioTracks(), made.track]);
    } catch (e) {
      // The effect could not start: the picture goes out without it, and the person is told.
      off(e instanceof Error ? e.message : 'The picture effect could not start.');
      return fromCamera;
    } finally { setBlurStarting(false); }
  }, [endBlur]);

  const start = useCallback(async (want: { audio?: boolean; video?: boolean } = {}) => {
    if (!mediaSupported()) { setProblem('unsupported'); return; }
    setAsking(true); setProblem(null);
    const wantAudio = want.audio !== false; const wantVideo = want.video !== false;
    const ask = async (audio: boolean, video: boolean, exact: boolean): Promise<MediaStream | { failed: MediaProblem }> => {
      try { return await navigator.mediaDevices.getUserMedia({ audio: audio ? audioWants(exact ? micId : null, noise) : false, video: video ? videoWants(exact ? camId : null) : false }); }
      catch (e) { return { failed: problemOf(e) }; }
    };
    try {
      let got = await ask(wantAudio, wantVideo, true);
      // A remembered device that is no longer there: any device will do.
      if (!(got instanceof MediaStream) && got.failed !== 'blocked') got = await ask(wantAudio, wantVideo, false);
      let why: MediaProblem | null = null;
      // Only one of the two is missing or blocked: take the other, and say which is missing.
      if (!(got instanceof MediaStream) && wantAudio && wantVideo) {
        why = got.failed;
        const soundOnly = await ask(true, false, false);
        got = soundOnly instanceof MediaStream ? soundOnly : await ask(false, true, false);
      }
      if (got instanceof MediaStream) {
        ref.current?.getTracks().forEach((t) => t.stop());
        adopt(await dress(got)); setProblem(why);
        await list();
      } else setProblem(why ?? got.failed);
    }
    finally { setAsking(false); }
  }, [adopt, audioWants, camId, dress, list, micId, noise, videoWants]);

  const setMic = useCallback((on: boolean) => { flags.current.mic = on; setMicOn(on); ref.current?.getAudioTracks().forEach((t) => { t.enabled = on; }); }, []);
  const setCam = useCallback((on: boolean) => { flags.current.cam = on; setCamOn(on); if (raw.current) raw.current.enabled = on; ref.current?.getVideoTracks().forEach((t) => { t.enabled = on; }); }, []);

  /** Swaps one track for another device's, keeping the same stream so the visit goes on without a break. */
  const swap = useCallback(async (kind: 'audio' | 'video', constraints: MediaTrackConstraints) => {
    const fresh = await navigator.mediaDevices.getUserMedia(kind === 'audio' ? { audio: constraints } : { video: constraints });
    const track = kind === 'audio' ? fresh.getAudioTracks()[0] : fresh.getVideoTracks()[0];
    if (!track) return;
    const current = ref.current ?? new MediaStream();
    if (kind === 'video') {
      // The new camera goes through the same blur as the old one.
      const sent = current.getVideoTracks();
      const next = await dress(new MediaStream([...current.getAudioTracks(), track]));
      sent.forEach((t) => t.stop());
      adopt(next);
      return;
    }
    const next = new MediaStream([...current.getTracks().filter((t) => t.kind !== kind), track]);
    current.getTracks().filter((t) => t.kind === kind).forEach((t) => t.stop());
    adopt(next);
  }, [adopt, dress]);
  /** Changes what happens to the picture without interrupting the visit. */
  const redress = useCallback(async () => {
    setBlurProblem(null);
    const current = ref.current; const camera = raw.current;
    if (!current || !camera || camera.readyState !== 'live') return;
    const sent = current.getVideoTracks().filter((t) => t !== camera);
    const next = await dress(new MediaStream([...current.getAudioTracks(), camera]));
    sent.forEach((t) => t.stop());
    adopt(next);
  }, [adopt, dress]);
  const setBackground = useCallback(async (next: string) => { wanted.current = { ...wanted.current, background: next }; setBackgroundState(next); remember({ background: next }); await redress(); }, [redress]);
  const setLowLight = useCallback(async (on: boolean) => { wanted.current = { ...wanted.current, lowLight: on }; setLowLightState(on); remember({ lowLight: on ? 'on' : 'off' }); await redress(); }, [redress]);
  const chooseMic = useCallback(async (id: string) => { try { await swap('audio', audioWants(id, noise)); setMicId(id); remember({ micId: id }); setProblem(null); } catch (e) { setProblem(problemOf(e)); } }, [audioWants, noise, swap]);
  const chooseCam = useCallback(async (id: string) => { try { await swap('video', videoWants(id)); setCamId(id); remember({ camId: id }); setProblem(null); } catch (e) { setProblem(problemOf(e)); } }, [swap, videoWants]);
  const chooseSpeaker = useCallback((id: string) => { setSpeakerId(id); remember({ speakerId: id }); }, []);
  const setNoise = useCallback(async (on: boolean) => {
    setNoiseOn(on);
    const track = ref.current?.getAudioTracks()[0];
    if (!track) return;
    try { await track.applyConstraints({ noiseSuppression: on }); } catch { try { await swap('audio', audioWants(micId, on)); } catch { /* keep the current microphone */ } }
  }, [audioWants, micId, swap]);
  const stop = useCallback(() => { endBlur(); raw.current?.stop(); raw.current = null; ref.current?.getTracks().forEach((t) => t.stop()); ref.current = null; setStream(null); }, [endBlur]);

  useEffect(() => {
    if (!mediaSupported()) return undefined;
    const changed = () => void list();
    navigator.mediaDevices.addEventListener('devicechange', changed);
    return () => navigator.mediaDevices.removeEventListener('devicechange', changed);
  }, [list]);
  useEffect(() => () => { pipeline.current?.stop(); raw.current?.stop(); ref.current?.getTracks().forEach((t) => t.stop()); }, []);

  // How loud the microphone is right now, for the level bar. Read locally; nothing is recorded.
  useEffect(() => {
    const track = stream?.getAudioTracks()[0];
    if (!track || typeof AudioContext === 'undefined') { setLevel(0); return undefined; }
    const ctx = new AudioContext(); const source = ctx.createMediaStreamSource(new MediaStream([track])); const analyser = ctx.createAnalyser();
    analyser.fftSize = 256; source.connect(analyser);
    const data = new Uint8Array(analyser.frequencyBinCount);
    const timer = window.setInterval(() => {
      analyser.getByteTimeDomainData(data);
      let peak = 0; for (const v of data) peak = Math.max(peak, Math.abs(v - 128));
      setLevel(track.enabled ? Math.min(100, Math.round((peak / 128) * 160)) : 0);
    }, 120);
    return () => { window.clearInterval(timer); source.disconnect(); void ctx.close(); };
  }, [stream]);

  const pick = (kind: MediaDeviceKind) => devices.filter((d) => d.kind === kind && d.deviceId).map((d, i) => ({ id: d.deviceId, label: d.label || `${kind === 'audioinput' ? 'Microphone' : kind === 'videoinput' ? 'Camera' : 'Speaker'} ${i + 1}` }));
  const audioTrack = stream?.getAudioTracks()[0]; const videoTrack = stream?.getVideoTracks()[0];
  return {
    stream, mic: mic && Boolean(audioTrack), cam: cam && Boolean(videoTrack), hasMic: Boolean(audioTrack), hasCam: Boolean(videoTrack), problem, asking,
    mics: pick('audioinput'), cams: pick('videoinput'), speakers: pick('audiooutput'),
    micId: audioTrack?.getSettings().deviceId ?? micId, camId: videoTrack?.getSettings().deviceId || camId, speakerId,
    canChooseSpeaker: typeof HTMLMediaElement !== 'undefined' && 'setSinkId' in HTMLMediaElement.prototype,
    noise, level, blurAvailable, background, lowLight, blurStarting, blurProblem, setBackground, setLowLight, start, setMic, setCam, chooseMic, chooseCam, chooseSpeaker, setNoise, stop,
  };
}

/** Plays a short tone so a person can check they hear sound from this device. */
export async function playTestTone(speakerId: string | null): Promise<void> {
  const ctx = new AudioContext();
  const sinkable = ctx as AudioContext & { setSinkId?: (id: string) => Promise<void> };
  if (speakerId && sinkable.setSinkId) await sinkable.setSinkId(speakerId).catch(() => undefined);
  const gain = ctx.createGain(); gain.gain.value = 0.15; gain.connect(ctx.destination);
  for (const [i, hz] of [523, 659, 784].entries()) {
    const osc = ctx.createOscillator(); osc.frequency.value = hz; osc.connect(gain);
    osc.start(ctx.currentTime + i * 0.25); osc.stop(ctx.currentTime + i * 0.25 + 0.22);
  }
  await new Promise((r) => setTimeout(r, 900));
  await ctx.close();
}

/** Whether this network lets the device reach others directly: it tries to discover a route the way a visit would. */
export async function checkConnection(iceServers: RTCIceServer[]): Promise<{ ok: boolean; kind: 'direct' | 'local_only' | 'none' }> {
  if (typeof RTCPeerConnection === 'undefined') return { ok: false, kind: 'none' };
  const pc = new RTCPeerConnection({ iceServers });
  const kinds = new Set<string>();
  try {
    pc.createDataChannel('check');
    const done = new Promise<void>((resolve) => {
      const timer = window.setTimeout(resolve, 3500);
      pc.onicecandidate = (e) => { if (!e.candidate) { window.clearTimeout(timer); resolve(); } else if (e.candidate.type) kinds.add(e.candidate.type); };
    });
    await pc.setLocalDescription(await pc.createOffer());
    await done;
  } catch { /* reported as none below */ } finally { pc.close(); }
  if (kinds.has('srflx') || kinds.has('relay')) return { ok: true, kind: 'direct' };
  if (kinds.has('host')) return { ok: true, kind: 'local_only' };
  return { ok: false, kind: 'none' };
}

/** Fix-it steps for a blocked camera or microphone, for the browser and device in use. */
export function permissionHelp(lang: 'en' | 'es'): string[] {
  const ua = navigator.userAgent; const es = lang === 'es';
  const ios = /iPhone|iPad|iPod/.test(ua); const android = /Android/.test(ua);
  if (ios) return es
    ? ['Abra la app Ajustes del teléfono.', 'Baje hasta Safari (o el navegador que usa).', 'Toque Cámara y elija Permitir. Haga lo mismo con Micrófono.', 'Vuelva a esta página y recárguela.']
    : ['Open the Settings app on your phone.', 'Scroll to Safari (or the browser you are using).', 'Tap Camera and choose Allow. Do the same for Microphone.', 'Come back to this page and reload it.'];
  if (android) return es
    ? ['Toque el candado junto a la dirección de la página.', 'Toque Permisos.', 'Active Cámara y Micrófono.', 'Recargue la página.']
    : ['Tap the lock next to the page address.', 'Tap Permissions.', 'Turn on Camera and Microphone.', 'Reload the page.'];
  if (/Firefox\//.test(ua)) return es
    ? ['Haga clic en el icono de permisos, a la izquierda de la dirección.', 'Quite el bloqueo de Cámara y de Micrófono.', 'Recargue la página y elija Permitir.']
    : ['Click the permissions icon to the left of the address.', 'Remove the block on Camera and on Microphone.', 'Reload the page and choose Allow.'];
  if (/Safari\//.test(ua) && !/Chrome\//.test(ua)) return es
    ? ['En el menú Safari, elija Ajustes para este sitio web.', 'Ponga Cámara y Micrófono en Permitir.', 'Recargue la página.']
    : ['In the Safari menu, choose Settings for This Website.', 'Set Camera and Microphone to Allow.', 'Reload the page.'];
  return es
    ? ['Haga clic en el icono junto a la dirección de la página (un candado o unos controles).', 'Ponga Cámara y Micrófono en Permitir.', 'Recargue la página.']
    : ['Click the icon next to the page address (a lock or sliders).', 'Set Camera and Microphone to Allow.', 'Reload the page.'];
}
