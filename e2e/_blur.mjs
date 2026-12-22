// Background blur with a fake camera: the model loads from our own site only, blurred frames are produced, and the
// picture is less sharp than the camera's. Local dev server only (it imports the module straight from Vite).
import { chromium } from 'playwright';

const base = 'http://localhost:5183';
const b = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
const c = await b.newContext({ viewport: { width: 1000, height: 700 }, permissions: ['camera', 'microphone'] });
const p = await c.newPage();
p.setDefaultTimeout(60000);
const hosts = new Set();
const errs = [];
p.on('request', (r) => hosts.add(new URL(r.url()).host));
p.on('pageerror', (e) => errs.push(String(e).slice(0, 200)));
p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text().slice(0, 200)); });
await p.goto(`${base}/sign-in`);
const result = await p.evaluate(async () => {
  const { startBlur, blurSupported } = await import('/src/modules/visits/blur.ts');
  if (!blurSupported()) return { supported: false };
  // A picture with a lot of fine detail and no person in it: every part of it should come out blurred.
  const src = document.createElement('canvas');
  src.width = 640; src.height = 360;
  const sx = src.getContext('2d');
  const paint = () => { for (let y = 0; y < 360; y += 8) for (let x = 0; x < 640; x += 8) { sx.fillStyle = (x / 8 + y / 8) % 2 ? '#111' : '#eee'; sx.fillRect(x, y, 8, 8); } sx.fillStyle = '#c00'; sx.fillRect((performance.now() / 10) % 600, 10, 20, 20); };
  paint(); const painter = setInterval(paint, 40);
  const stream = src.captureStream(24);
  const camera = stream.getVideoTracks()[0];
  const began = performance.now();
  const made = await startBlur(camera, (why) => { window.__blurFail = why; });
  const startMs = Math.round(performance.now() - began);
  const grab = async (track) => {
    const v = document.createElement('video');
    v.muted = true; v.srcObject = new MediaStream([track]);
    await v.play();
    await new Promise((r) => setTimeout(r, 1200));
    const cv = document.createElement('canvas');
    cv.width = 320; cv.height = 180;
    const x = cv.getContext('2d');
    x.drawImage(v, 0, 0, 320, 180);
    const d = x.getImageData(0, 0, 320, 180).data;
    // Sharpness: the mean difference between neighbouring pixels. Blur lowers it.
    let edge = 0; let lit = 0;
    for (let i = 0; i < d.length - 4; i += 4) { edge += Math.abs(d[i] - d[i + 4]) + Math.abs(d[i + 1] - d[i + 5]) + Math.abs(d[i + 2] - d[i + 6]); lit += d[i] + d[i + 1] + d[i + 2]; }
    return { edge: Math.round(edge / (d.length / 4) * 100) / 100, brightness: Math.round(lit / (d.length / 4)), time: v.currentTime };
  };
  const raw = await grab(camera);
  const blurred = await grab(made.track);
  const later = await grab(made.track);
  made.stop();
  const afterStop = made.track.readyState;
  clearInterval(painter); stream.getTracks().forEach((t) => t.stop());
  return { supported: true, startMs, raw, blurred, framesAdvance: later.time > 0, afterStop, fail: window.__blurFail ?? null };
});
console.log('[blur]', JSON.stringify(result));
console.log('[hosts]', [...hosts].join(', '));
console.log('errors', errs.join(' | ') || 'none');
await b.close();
