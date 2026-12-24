// Background blur, a picture behind the person and a lift for dim rooms, done on the person's own device. Each frame is split into person and background by a
// segmentation model that the app serves itself (see scripts/copy-mediapipe.mjs); no frame leaves the device for this.
// The person is drawn sharp over a blurred copy of the frame, and the result is sent in place of the camera.

interface Results { segmentationMask: CanvasImageSource; image: CanvasImageSource }
interface Segmenter { setOptions(o: { modelSelection: 0 | 1; selfieMode?: boolean }): void; onResults(cb: (r: Results) => void): void; send(input: { image: HTMLVideoElement }): Promise<void>; close(): Promise<void>; initialize(): Promise<void> }
declare global { interface Window { SelfieSegmentation?: new (config: { locateFile: (file: string) => string }) => Segmenter } }

const BASE = '/mediapipe/selfie';
let loading: Promise<void> | null = null;
const loadScript = (): Promise<void> => {
  if (window.SelfieSegmentation) return Promise.resolve();
  loading ??= new Promise<void>((resolve, reject) => {
    const el = document.createElement('script');
    el.src = `${BASE}/selfie_segmentation.js`; el.async = true;
    el.onload = () => (window.SelfieSegmentation ? resolve() : reject(new Error('The segmentation script did not load.')));
    el.onerror = () => { loading = null; reject(new Error('The segmentation script could not be loaded.')); };
    document.head.appendChild(el);
  });
  return loading;
};

/** Blur needs canvas filters and a captured canvas stream. Safari's canvas has no filter, so blur is not offered there. */
export function blurSupported(): boolean {
  if (typeof document === 'undefined' || typeof WebAssembly === 'undefined') return false;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  return Boolean(ctx && 'filter' in ctx && typeof canvas.captureStream === 'function');
}

export interface BlurPipeline { track: MediaStreamTrack; stop: () => void }
/** What to do with the picture: keep it, blur behind the person or put an image there, and brighten it. */
export interface Effect { background: 'none' | 'blur' | HTMLImageElement; lowLight: boolean }
export const hasEffect = (e: Effect) => e.background !== 'none' || e.lowLight;
/** An agency's picture, loaded so that drawing it does not stop the camera picture from being sent. */
export function loadBackground(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => { const image = new Image(); image.crossOrigin = 'anonymous'; image.onload = () => resolve(image); image.onerror = () => reject(new Error('The background picture could not be loaded.')); image.src = url; });
}
const LIFT = 'brightness(1.35) contrast(1.05) saturate(1.05)';
/** The picture cropped to fill the frame. */
const cover = (ctx: CanvasRenderingContext2D, image: HTMLImageElement, width: number, height: number) => { const scale = Math.max(width / image.naturalWidth, height / image.naturalHeight); const w = image.naturalWidth * scale; const h = image.naturalHeight * scale; ctx.drawImage(image, (width - w) / 2, (height - h) / 2, w, h); };

/**
 * Starts blurring a camera track. Resolves once the first blurred frame is drawn, so an unblurred frame is never sent
 * while blur is on. If frames stop being produced, `onFail` is called and the caller decides what to send instead.
 */
export async function startBlur(source: MediaStreamTrack, onFail: (why: string) => void, effect: Effect = { background: 'blur', lowLight: false }): Promise<BlurPipeline> {
  await loadScript();
  const settings = source.getSettings();
  // Work at a modest size: the mask is coarse anyway, and this keeps older laptops and phones smooth.
  const width = Math.min(640, settings.width ?? 640);
  const height = Math.round(width * ((settings.height ?? 360) / (settings.width ?? 640)));
  const video = document.createElement('video');
  video.muted = true; video.playsInline = true; video.srcObject = new MediaStream([source]);
  await video.play();
  const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('This browser cannot change the camera picture.');
  const segmenter = new window.SelfieSegmentation!({ locateFile: (file) => `${BASE}/${file}` });
  segmenter.setOptions({ modelSelection: 1 });
  let stopped = false; let drawn = 0; let failed = false;
  const lift = effect.lowLight ? LIFT : 'none';
  segmenter.onResults((r) => {
    if (stopped) return;
    ctx.save();
    ctx.clearRect(0, 0, width, height);
    if (effect.background === 'none') {
      ctx.filter = lift; ctx.drawImage(r.image, 0, 0, width, height);
    } else {
      // 1. Keep only the person: the mask, then the frame drawn where the mask is.
      ctx.filter = 'blur(3px)';
      ctx.drawImage(r.segmentationMask, 0, 0, width, height);
      ctx.filter = lift;
      ctx.globalCompositeOperation = 'source-in';
      ctx.drawImage(r.image, 0, 0, width, height);
      // 2. Behind the person: the agency's picture, or the same frame blurred.
      ctx.globalCompositeOperation = 'destination-over';
      if (effect.background === 'blur') { ctx.filter = 'blur(14px)'; ctx.drawImage(r.image, 0, 0, width, height); }
      else { ctx.filter = 'none'; cover(ctx, effect.background, width, height); }
    }
    ctx.restore();
    drawn += 1;
  });
  await segmenter.initialize();
  const fail = (why: string) => { if (failed || stopped) return; failed = true; onFail(why); };
  let busy = false;
  const timer = window.setInterval(() => {
    if (stopped || busy || video.readyState < 2) return;
    busy = true;
    segmenter.send({ image: video }).catch((e: Error) => fail(e.message || 'The background could not be separated.')).finally(() => { busy = false; });
  }, 1000 / 24);
  // Wait for the first blurred frame before handing the track over.
  const began = Date.now();
  while (!drawn) {
    if (failed) throw new Error('The picture effect could not start on this device.');
    if (Date.now() - began > 15000) { stopped = true; window.clearInterval(timer); void segmenter.close(); throw new Error('The picture effect took too long to start on this device.'); }
    await new Promise((r) => setTimeout(r, 50));
  }
  const out = canvas.captureStream(24).getVideoTracks()[0];
  if (!out) throw new Error('This browser cannot send the changed picture.');
  // A watchdog: if no frame has been drawn for three seconds while the camera is on, say so instead of sending a frozen picture.
  let last = drawn;
  const watchdog = window.setInterval(() => { if (stopped) return; if (drawn === last && source.enabled && source.readyState === 'live' && document.visibilityState === 'visible') fail('The picture effect stopped working.'); last = drawn; }, 3000);
  const stop = () => {
    if (stopped) return;
    stopped = true; window.clearInterval(timer); window.clearInterval(watchdog);
    out.stop(); video.pause(); video.srcObject = null; void segmenter.close().catch(() => undefined);
  };
  source.addEventListener('ended', stop);
  return { track: out, stop };
}
