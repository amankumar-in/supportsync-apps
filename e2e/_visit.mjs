// A video visit end to end with two browsers and test cameras: staff start it from the appointment, a member joins
// from the link with no sign-in, waits, is let in, both see and hear each other, chat, checks, outcome. Fictional data.
import { chromium } from 'playwright';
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
    if (want?.audio) { const ctx = new AudioContext(); const osc = ctx.createOscillator(); const gain = ctx.createGain(); gain.gain.value = 0.2; const dest = ctx.createMediaStreamDestination(); osc.connect(gain); gain.connect(dest); osc.start(); tracks.push(...dest.stream.getAudioTracks()); }
    return new MediaStream(tracks);
  };
  navigator.mediaDevices.getUserMedia = async (want) => make(want);
  navigator.mediaDevices.enumerateDevices = async () => [{ deviceId: 'cam1', kind: 'videoinput', label: 'Fictional camera', groupId: 'g' }, { deviceId: 'mic1', kind: 'audioinput', label: 'Fictional microphone', groupId: 'g' }];
};
const errs = [];
const watch = (p, who) => { p.on('pageerror', (e) => errs.push(`${who}: ${e}`)); p.on('response', (r) => { if (r.status() >= 400 && !/sign-in|session/.test(r.url())) errs.push(`${who}: ${r.status()} ${r.url().replace(/^https?:\/\/[^/]+/, '')}`); }); };
const staffCtx = await b.newContext({ viewport: { width: 1440, height: 900 }, permissions: ['camera', 'microphone'] });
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
await s.evaluate(async (apiBase) => { const agency = localStorage.getItem('supportsync.agencyId'); await fetch(apiBase + '/api/visits/settings', { method: 'PATCH', credentials: 'include', headers: { 'content-type': 'application/json', ...(agency ? { 'x-agency-id': agency } : {}) }, body: JSON.stringify({ speechToText: 'simulator' }) }); }, live ? process.env.LIVE_API_URL : '');
// Staff: the waiting list, then the visit's get-ready screen.
await s.goto(base + '/visits'); await s.getByRole('heading', { name: 'Video visits' }).waitFor();
await s.locator('tr', { hasText: 'Not started' }).first().waitFor({ timeout: 15000 });
await s.screenshot({ path: 'shots/_visit_queue.png' });
await s.goto(`${base}/visits/${made.visit}`); await s.getByRole('button', { name: 'Turn on camera and microphone' }).click();
await s.getByText('Your camera works.').waitFor({ timeout: 15000 });
await s.screenshot({ path: 'shots/_visit_ready.png' });

// Member: opens the link in another browser, no sign-in.
const memberCtx = await b.newContext({ viewport: { width: 390, height: 800 }, permissions: ['camera', 'microphone'], isMobile: true, hasTouch: true });
await memberCtx.addInitScript(synthetic);
const m = await memberCtx.newPage(); m.setDefaultTimeout(20000); watch(m, 'member');
await m.goto(base + joinPath); await m.getByLabel('Your name').fill('Zed R.');
const pageText = await m.locator('body').innerText();
console.log('join page names the member:', /Rivera|ZZTEST|check-in/i.test(pageText));
await m.screenshot({ path: 'shots/_visit_join.png' });
await m.getByRole('button', { name: 'Continue' }).click();
await m.getByRole('button', { name: 'Turn on camera and microphone' }).click(); await m.getByText('Your camera works.').waitFor({ timeout: 15000 });
// Background blur on the member's side, before joining: it starts, stays on, and reports no failure.
if (await m.getByLabel('Blur background').count()) {
  await m.getByLabel('Blur background').check(); await m.waitForTimeout(6000);
  console.log('blur: on =', await m.getByLabel('Blur background').isChecked(), '| failure shown =', await m.getByText('background blur is not working').count());
} else console.log('blur: the control is not offered on this screen');
await m.screenshot({ path: 'shots/_visit_precall_m.png', fullPage: true });
await m.getByRole('button', { name: 'Join visit' }).click();
await m.getByText('You are in the waiting room').waitFor({ timeout: 15000 });
await m.screenshot({ path: 'shots/_visit_waiting.png' });

// Staff see the arrival before starting, then start and let the member in.
await s.getByText(/Zed R\. is in the waiting room/).waitFor({ timeout: 15000 });
await s.getByRole('button', { name: 'Start visit' }).click();
await s.locator('.vv-room').waitFor({ timeout: 15000 });
await s.getByRole('button', { name: 'People' }).click();
await s.getByRole('button', { name: 'Message' }).click(); await s.getByRole('menuitem', { name: /running about 5 minutes late/ }).click();
await m.getByText('I am running about 5 minutes late.').waitFor({ timeout: 8000 }); console.log('waiting-room message reached the member: true');
await s.getByRole('button', { name: 'Let in', exact: true }).click();
await m.locator('.vv-room').waitFor({ timeout: 15000 });
// Both sides get the other's live picture: a playing video with real dimensions.
const playing = (p) => p.waitForFunction(() => [...document.querySelectorAll('.vv-tile:not(.vv-self) video')].some((v) => v.videoWidth > 0 && !v.paused && v.readyState >= 2), null, { timeout: 40000 }).then(() => true, () => false);
const t0 = Date.now(); const both = await Promise.all([playing(s), playing(m)]);
console.log('staff sees member picture:', both[0], '| member sees staff picture:', both[1], '| seconds to both pictures:', ((Date.now() - t0) / 1000).toFixed(1));
const audio = (p) => p.evaluate(() => [...document.querySelectorAll('.vv-tile:not(.vv-self) video')].some((v) => v.srcObject && v.srcObject.getAudioTracks().some((t) => t.readyState === 'live')));
console.log('staff hears member:', await audio(s), '| member hears staff:', await audio(m));
// Chat both ways.
await m.getByRole('button', { name: 'Chat' }).click(); await m.getByPlaceholder('Write a message').fill('Hello, can you hear me?'); await m.getByRole('button', { name: 'Send' }).click();
await s.getByRole('button', { name: 'Chat' }).click(); await s.getByText('Hello, can you hear me?').waitFor({ timeout: 8000 }); console.log('chat reached staff: true');
// Mute shows on the other side.
await m.getByRole('button', { name: 'Chat' }).click();
await m.getByRole('button', { name: 'Mute', exact: true }).click();
await s.locator('.vv-tile:not(.vv-self) [aria-label="Muted"]').waitFor({ timeout: 8000 }); console.log('member mute shown to staff: true');
await s.screenshot({ path: 'shots/_visit_room_staff.png' }); await m.screenshot({ path: 'shots/_visit_room_member.png' });
// Recording for the note: the host asks, the member is asked and agrees, it records, the host stops it and it is saved.
await s.getByRole('button', { name: 'More' }).click(); await s.getByRole('menuitem', { name: 'Start recording' }).click();
await m.getByText(/wants to record the sound of this visit/).waitFor({ timeout: 8000 });
await m.getByRole('button', { name: 'Agree' }).click();
await s.getByText('Recording', { exact: true }).first().waitFor({ timeout: 8000 }); await m.getByText('Recording', { exact: true }).first().waitFor({ timeout: 8000 });
console.log('recording: on for both after the member agreed: true');
await s.waitForTimeout(6000);
await s.getByRole('button', { name: 'Stop recording' }).first().click(); await s.waitForTimeout(4000);
await s.getByRole('button', { name: 'More' }).click(); await s.getByRole('menuitem', { name: 'Recordings' }).click(); await s.waitForTimeout(2500);
const recPanel = s.locator('section[aria-label="Recordings"]').first();
console.log('recording saved:', (await recPanel.innerText()).split('\n').filter(Boolean).join(' | ').slice(0, 260));
await recPanel.getByRole('button', { name: 'Transcribe' }).click(); await s.waitForTimeout(2500);
console.log('transcript:', (await recPanel.locator('.vv-transcript').innerText().catch(() => 'none')).split('\n').filter(Boolean).join(' | ').slice(0, 200));
// Whiteboard: the host opens it and draws; the member sees the line, cannot draw until the host allows it, then can.
const ink = (p) => p.evaluate(() => { const c = document.querySelector('.vv-board-canvas'); if (!c) return -1; const g = c.getContext('2d'); const d = g.getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 16) if (d[i] < 200 || d[i + 1] < 200 || d[i + 2] < 200) n++; return n; });
const drawOn = async (p, y) => { const box = await p.locator('.vv-board-canvas').boundingBox(); await p.mouse.move(box.x + box.width * 0.2, box.y + box.height * y); await p.mouse.down(); await p.mouse.move(box.x + box.width * 0.7, box.y + box.height * (y + 0.1), { steps: 14 }); await p.mouse.up(); await p.waitForTimeout(700); };
await s.getByRole('button', { name: 'More' }).click(); await s.getByRole('menuitem', { name: 'Open whiteboard' }).click();
await m.locator('.vv-board-canvas').waitFor({ timeout: 8000 }); await s.locator('.vv-board-canvas').waitFor();
await drawOn(s, 0.3);
const afterHost = [await ink(s), await ink(m)];
await m.mouse.move(100, 300); const before = await ink(s); await drawOn(m, 0.6).catch(() => undefined); const blocked = (await ink(s)) === before;
await s.getByLabel('Everyone can draw').click(); await m.waitForTimeout(600); await drawOn(m, 0.6);
const afterMember = [await ink(s), await ink(m)];
console.log('whiteboard: host line seen by both:', afterHost[0] > 0 && afterHost[1] > 0, '| member blocked until allowed:', blocked, '| member line seen by host:', afterMember[0] > afterHost[0]);
await s.screenshot({ path: 'shots/_visit_board_staff.png' }); await m.screenshot({ path: 'shots/_visit_board_member.png' });
await s.getByRole('button', { name: 'Close whiteboard' }).click(); await m.locator('.vv-board-canvas').waitFor({ state: 'detached', timeout: 8000 }); console.log('whiteboard closed for both: true');
// Breakout rooms: the member goes to Room 1 alone; neither side sees the other; the member asks for the host; the host goes; everyone comes back.
const others = (p) => p.locator('.vv-tile:not(.vv-self)').count();
await s.getByRole('button', { name: 'More' }).click(); await s.getByRole('menuitem', { name: 'Breakout rooms' }).click();
await s.getByLabel('Room for Zed R.').click({ force: true }); await s.locator('.ant-select-dropdown:visible .ant-select-item-option').filter({ hasText: 'Room 1' }).click();
await s.getByRole('button', { name: 'Open rooms' }).click();
await m.getByText(/You are in Room 1/).waitFor({ timeout: 8000 }); await s.waitForTimeout(1200);
console.log('breakout: apart, staff sees', await others(s), 'others and member sees', await others(m));
await m.getByRole('button', { name: 'Ask the host to come' }).click(); await s.getByText(/Zed R\. in Room 1 is asking you to come/).waitFor({ timeout: 8000 }); console.log('breakout: the request reached the host: true');
await s.locator('.vv-breakout-room', { hasText: 'Room 1' }).getByRole('button', { name: 'Join room' }).click();
console.log('breakout: host joined the room, pictures both ways:', (await Promise.all([playing(s), playing(m)])).join(' '));
await s.getByPlaceholder('Message to all rooms').fill('Two more minutes.'); await s.getByRole('button', { name: 'Send' }).last().click(); await m.getByText(/Two more minutes/).waitFor({ timeout: 8000 }); console.log('breakout: the message to every room arrived: true');
await s.screenshot({ path: 'shots/_visit_breakout_staff.png' }); await m.screenshot({ path: 'shots/_visit_breakout_member.png' });
await s.getByRole('button', { name: 'End breakout rooms' }).click(); await m.getByText(/You are in Room 1/).waitFor({ state: 'detached', timeout: 8000 });
console.log('breakout: everyone back, pictures both ways:', (await Promise.all([playing(s), playing(m)])).join(' '));
await s.getByRole('button', { name: 'Close panel' }).click().catch(() => undefined);
// Start-of-visit checks beside the picture.
await s.getByRole('button', { name: 'Visit checks' }).click();
await s.getByLabel('Member location').fill('At home in Santa Maria'); await s.locator('.vv-panel').getByRole('button', { name: 'Confirm' }).nth(1).click();
await s.getByText(/At home in Santa Maria, CA/).waitFor({ timeout: 8000 });
await s.screenshot({ path: 'shots/_visit_checks.png' });
await s.getByRole('button', { name: 'Member and safety' }).click(); await s.getByText('Emergency: call 911').waitFor(); await s.screenshot({ path: 'shots/_visit_member_panel.png' });
await s.getByRole('button', { name: 'More' }).click(); await s.getByRole('menuitem', { name: 'Visit log' }).click(); await s.locator('.vv-log').waitFor(); await s.screenshot({ path: 'shots/_visit_log_panel.png' });
// A dropped connection: the member reloads and comes back without the waiting room.
await m.reload(); await m.getByRole('button', { name: 'Turn on camera and microphone' }).click(); await m.getByText('Your camera works.').waitFor({ timeout: 15000 });
await m.getByRole('button', { name: 'Join visit' }).click(); await m.locator('.vv-room').waitFor({ timeout: 15000 });
console.log('member came back without the waiting room: true | picture again:', await playing(s));
// End for everyone, then the outcome.
await s.getByRole('button', { name: 'Leave or end' }).click(); await s.getByRole('button', { name: 'End for everyone' }).click();
await m.getByText('This visit has ended.').waitFor({ timeout: 10000 }); console.log('member saw the visit end: true');
await s.getByText('Set outcome').first().waitFor({ timeout: 10000 });
await s.getByText('Completed', { exact: true }).click(); await s.getByRole('button', { name: 'Save outcome' }).click();
await s.getByText(/Completed · /).first().waitFor({ timeout: 10000 }); console.log('ended visit shows the outcome line and note status:', await s.getByText('Not started').count() > 0);
await s.screenshot({ path: 'shots/_visit_done.png', fullPage: true });
console.log('log:', (await s.locator('.vv-log .vv-log-line').allInnerTexts()).map((x) => x.replace(/\n+/g, ' ').replace(/ [A-Z][a-z]{2} \d+, \d{4}.*$/, '')).join(' | ').slice(0, 1500));
console.log('errors:', [...new Set(errs)].slice(0, 8));
await Promise.race([b.close(), new Promise((r) => setTimeout(r, 4000))]);
process.exit(0);
