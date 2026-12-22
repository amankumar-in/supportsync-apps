// Live captions and transcripts from real speech, with two browsers: staff speak English and the member Spanish (both
// are sentences read by the Mac's speech voices, so nobody's real voice is used). Captions appear with the speaker's
// name, lines are saved while the visit is recorded, and the recording becomes a transcript afterwards.
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
const voice = (f) => readFileSync(`/private/tmp/claude-501/s/963864299358/scratchpad/${f}.wav`).toString('base64');
const live = process.argv.includes('--live'); const base = live ? process.env.LIVE_WEB_URL : 'http://localhost:5183';
// On this Mac the firewall refuses incoming traffic to the test browser on the network address, so the two pages
// are allowed to reach each other over the machine's own loopback address. Real devices are not affected by this.
const args = ['--autoplay-policy=no-user-gesture-required', '--disable-features=WebRtcHideLocalIpsWithMdns', '--allow-loopback-in-peer-connection'];
const b = await chromium.launch({ args });
// This Mac's headless browser cannot open a microphone (the system's own permission prompt has nowhere to show), so
// the pages are given a drawn picture and a generated tone in place of a camera and microphone. Everything after
// that (the connection between the two browsers, the room, the screens) is the product's own code.
const synthetic = () => {
  const make = (want) => {
    const tracks = [];
    if (want?.video) { const c = document.createElement('canvas'); c.width = 640; c.height = 480; const g = c.getContext('2d'); let n = 0; setInterval(() => { g.fillStyle = `hsl(${(n += 3) % 360} 60% 45%)`; g.fillRect(0, 0, 640, 480); g.fillStyle = '#fff'; g.font = '40px sans-serif'; g.fillText('Fictional camera ' + n, 60, 250); }, 100); tracks.push(...c.captureStream(15).getVideoTracks()); }
    if (want?.audio) {
      // A spoken sentence (made by the Mac's speech voice), then three seconds of quiet, again and again.
      const ctx = new AudioContext(); const dest = ctx.createMediaStreamDestination();
      const bytes = Uint8Array.from(atob(window.__speech), (c) => c.charCodeAt(0));
      void ctx.decodeAudioData(bytes.buffer).then((voice) => {
        const padded = ctx.createBuffer(1, voice.length + ctx.sampleRate * 3, ctx.sampleRate);
        padded.getChannelData(0).set(voice.getChannelData(0), Math.floor(ctx.sampleRate * 1));
        const src = ctx.createBufferSource(); src.buffer = padded; src.loop = true; src.connect(dest); src.start();
      });
      tracks.push(...dest.stream.getAudioTracks());
    }
    return new MediaStream(tracks);
  };
  navigator.mediaDevices.getUserMedia = async (want) => make(want);
  navigator.mediaDevices.enumerateDevices = async () => [{ deviceId: 'cam1', kind: 'videoinput', label: 'Fictional camera', groupId: 'g' }, { deviceId: 'mic1', kind: 'audioinput', label: 'Fictional microphone', groupId: 'g' }];
};
const errs = [];
const watch = (p, who) => { p.on('pageerror', (e) => errs.push(`${who}: ${e}`)); p.on('response', (r) => { if (r.status() >= 400 && !/sign-in|session/.test(r.url())) errs.push(`${who}: ${r.status()} ${r.url().replace(/^https?:\/\/[^/]+/, '')}`); }); };
const staffCtx = await b.newContext({ viewport: { width: 1440, height: 900 }, permissions: ['camera', 'microphone'] });
await staffCtx.addInitScript((b64) => { window.__speech = b64; }, voice('en'));
await staffCtx.addInitScript(synthetic);
const s = await staffCtx.newPage(); s.setDefaultTimeout(20000); watch(s, 'staff');
await s.goto(base + '/sign-in'); await s.getByLabel('Work email').fill(live ? process.env.LIVE_ADMIN_EMAIL : process.env.SEED_ADMIN_EMAIL); await s.getByLabel('Password').fill(live ? process.env.LIVE_ADMIN_PASSWORD : process.env.SEED_ADMIN_PASSWORD);
await s.getByRole('button', { name: 'Sign in' }).click(); await s.waitForURL((u) => !u.pathname.startsWith('/sign-in'), { timeout: 20000 });
// A fictional video appointment starting in a few minutes, for the signed-in person and a demo member.
const made = await s.evaluate(async ({ apiBase, wanted }) => {
  const agency = localStorage.getItem('supportsync.agencyId');
  const call = async (path, json) => { const r = await fetch(apiBase + path, { credentials: 'include', method: json ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...(agency ? { 'x-agency-id': agency } : {}) }, ...(json ? { body: JSON.stringify(json) } : {}) }); return { status: r.status, body: await r.json().catch(() => null) }; };
  const members = await call('/api/o/member/query', { pageSize: 5, q: 'ZZTEST' });
  const member = wanted ? (await call(`/api/o/member/${wanted}`)).body.record ?? (await call(`/api/o/member/${wanted}`)).body : (members.body.records ?? members.body.rows ?? [])[0];
  const start = new Date(Date.now() + 3 * 60000); const end = new Date(start.getTime() + 30 * 60000);
  const ev = await call('/api/calendar/events', { event: { title: 'ZZTEST video check-in', kind: 'appointment', member_id: member?.id, start_at: start.toISOString(), end_at: end.toISOString(), location_type: 'telehealth' }, override_reason: 'Fictional walk-through' });
  const event = ev.body?.event ?? ev.body;
  if (!event?.id) return { error: ev };
  const visit = await call('/api/visits/for-event', { event: event.instance_id ?? event.id });
  const view = await call(`/api/visits/${visit.body.id}`);
  return { visit: visit.body.id, url: view.body?.join?.url, member: member?._name, problem: visit.status >= 400 ? visit.body : null };
}, { apiBase: live ? process.env.LIVE_API_URL : '', wanted: process.argv.find((x) => x.startsWith('--member='))?.slice(9) ?? null });
console.log('made:', JSON.stringify({ ...made, url: made.url ? '(join link made)' : null, visit: made.visit ? '(visit made)' : null }).slice(0, 300));
if (!made.visit) { await b.close(); process.exit(1); }
const joinPath = new URL(made.url).pathname;

// Recording for the note and the speech-to-text simulator are switched on for this (fictional) agency.
await s.goto(base + '/admin/video-visits'); await s.waitForTimeout(3000);
{ const sw = s.getByLabel('Recording', { exact: true }); if ((await sw.getAttribute('aria-checked')) !== 'true') { await sw.click(); await s.waitForTimeout(1200); } }
await s.evaluate(async (apiBase) => { const agency = localStorage.getItem('supportsync.agencyId'); await fetch(apiBase + '/api/visits/settings', { method: 'PATCH', credentials: 'include', headers: { 'content-type': 'application/json', ...(agency ? { 'x-agency-id': agency } : {}) }, body: JSON.stringify({ speechToText: 'self_hosted', speechLanguage: 'auto', features: { chat: true, screenShare: true, guests: true, reactions: true, whiteboard: true, breakouts: true, recording: true, captions: true } }) }); }, live ? process.env.LIVE_API_URL : '');
// Staff: the waiting list, then the visit's get-ready screen.
await s.goto(base + '/visits'); await s.getByRole('heading', { name: 'Video visits' }).waitFor();
await s.locator('tr', { hasText: 'Not started' }).first().waitFor({ timeout: 15000 });
await s.screenshot({ path: 'shots/_visit_queue.png' });
await s.goto(`${base}/visits/${made.visit}`); await s.getByRole('button', { name: 'Turn on camera and microphone' }).click();
await s.getByText('Your camera works.').waitFor({ timeout: 15000 });
await s.screenshot({ path: 'shots/_visit_ready.png' });

// Member: opens the link in another browser, no sign-in.
const memberCtx = await b.newContext({ viewport: { width: 390, height: 800 }, permissions: ['camera', 'microphone'], isMobile: true, hasTouch: true });
await memberCtx.addInitScript((b64) => { window.__speech = b64; }, voice('es'));
await memberCtx.addInitScript(synthetic);
const m = await memberCtx.newPage(); m.setDefaultTimeout(20000); watch(m, 'member');
await m.goto(base + joinPath); await m.getByLabel('Your name').fill('Zed R.');
const pageText = await m.locator('body').innerText();
console.log('join page names the member:', /Rivera|ZZTEST|check-in/i.test(pageText));
await m.screenshot({ path: 'shots/_visit_join.png' });
await m.getByRole('button', { name: 'Continue' }).click();
await m.getByRole('button', { name: 'Turn on camera and microphone' }).click(); await m.getByText('Your camera works.').waitFor({ timeout: 15000 });
await m.screenshot({ path: 'shots/_visit_precall_m.png', fullPage: true });
await m.getByRole('button', { name: 'Join visit' }).click();
await m.getByText('You are in the waiting room').waitFor({ timeout: 15000 });
await m.screenshot({ path: 'shots/_visit_waiting.png' });

await s.getByText(/Zed R\. is in the waiting room/).waitFor({ timeout: 15000 });
await s.getByRole('button', { name: 'Start visit' }).click();
await s.locator('.vv-room').waitFor({ timeout: 15000 });
await s.getByRole('button', { name: 'People' }).click();
await s.getByRole('button', { name: 'Let in', exact: true }).click();
await m.locator('.vv-room').waitFor({ timeout: 15000 });
await s.getByRole('button', { name: 'People' }).click().catch(() => undefined);

// Captions on: each side's own speech is written down and shown to both with the speaker's name.
const seen = { s: new Set(), m: new Set() };
const collect = async (p, into) => { for (const line of await p.locator('.vv-caption-line').allInnerTexts()) into.add(line.replace(/\s+/g, ' ').trim()); };
const t0 = Date.now();
await s.getByRole('button', { name: 'More' }).click(); await s.getByRole('menuitem', { name: 'Turn on captions' }).click();
let first = null;
for (let i = 0; i < 45; i++) { await s.waitForTimeout(1000); await collect(s, seen.s); await collect(m, seen.m); if (!first && (seen.s.size || seen.m.size)) first = ((Date.now() - t0) / 1000).toFixed(1); if (i > 30 && seen.s.size >= 2 && seen.m.size >= 2) break; }
console.log('seconds until the first caption:', first);
console.log('captions on the staff screen:'); for (const l of seen.s) console.log('   ', l);
console.log('captions on the member screen:'); for (const l of seen.m) console.log('   ', l);
await s.screenshot({ path: '/private/tmp/claude-501/s/963864299358/scratchpad/speech-staff.png' }); await m.screenshot({ path: '/private/tmp/claude-501/s/963864299358/scratchpad/speech-member.png' });

const call = (path, json) => s.evaluate(async ({ apiBase, path, json }) => { const agency = localStorage.getItem('supportsync.agencyId'); const r = await fetch(apiBase + path, { credentials: 'include', method: json ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...(agency ? { 'x-agency-id': agency } : {}) }, ...(json ? { body: JSON.stringify(json) } : {}) }); return { status: r.status, body: await r.json().catch(() => null) }; }, { apiBase: live ? process.env.LIVE_API_URL : '', path, json });
console.log('lines saved before recording (none expected):', (await call(`/api/visits/${made.visit}/live-transcript`)).body?.lines?.length);

// Recording with consent: from here the lines are kept, and the sound is saved for the post-call transcript.
await s.getByRole('button', { name: 'More' }).click(); await s.getByRole('menuitem', { name: 'Start recording' }).click();
await m.getByText(/wants to record the sound of this visit/).waitFor({ timeout: 8000 });
await m.getByRole('button', { name: 'Agree' }).click();
await s.getByText('Recording', { exact: true }).first().waitFor({ timeout: 8000 });
await s.waitForTimeout(32000);
await s.getByRole('button', { name: 'Stop recording' }).first().click(); await s.waitForTimeout(5000);
const saved = (await call(`/api/visits/${made.visit}/live-transcript`)).body?.lines ?? [];
console.log('live transcript lines saved while recording:', saved.length); for (const l of saved.slice(0, 8)) console.log('   ', `${l.speaker}: ${l.text}`);

// The visit ends, so captions stop. The post-call transcript of the recording is then made in the background by the larger model.
await s.getByRole('button', { name: 'Leave or end' }).click().catch(() => undefined); await s.getByRole('menuitem', { name: 'End for everyone' }).click().catch(() => undefined);
await s.waitForTimeout(3000);
const recs = (await call(`/api/visits/${made.visit}/recordings`)).body;
const rec = recs?.recordings?.[0];
console.log('recording saved:', rec ? `${rec.seconds}s, speech service ${recs.speech.label}` : 'NONE');
if (rec) {
  const started = Date.now();
  await call(`/api/visits/${made.visit}/recordings/${rec.id}/transcribe`, {});
  let done = null;
  for (let i = 0; i < 80 && !done; i++) { await s.waitForTimeout(3000); const r = (await call(`/api/visits/${made.visit}/recordings`)).body.recordings.find((x) => x.id === rec.id); if (r.transcript || r.transcript_status === 'failed') done = r; }
  console.log('post-call transcript:', done?.transcript ? `ready after ${((Date.now() - started) / 1000).toFixed(0)}s from ${done.transcript_source}` : `FAILED ${done?.transcript_error ?? 'timed out'}`);
  for (const l of (done?.transcript ?? []).slice(0, 8)) console.log('   ', `[${l.at}s] ${l.text}`);
  const note = await call(`/api/visits/${made.visit}/live-transcript/to-note`, {});
  console.log('live transcript added to the visit note:', note.status === 200 ? note.body?.number ?? 'yes' : JSON.stringify(note.body).slice(0, 160));
}
console.log('errors:', errs);
await b.close();
