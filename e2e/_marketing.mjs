// Marketing screens in a real browser: facts, library, a flagged post fixed and submitted, self-approval refused,
// approval by a second person, publishing, every screen at 1440 and 390 px. Prints what each step showed.
import { chromium } from 'playwright';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const base = 'http://localhost:5183';
const dir = '/private/tmp/claude-501/s/963864299358/scratchpad/marketing';
mkdirSync(dir, { recursive: true });
const approver = JSON.parse(readFileSync('/private/tmp/claude-501/s/963864299358/scratchpad/approver.json', 'utf8'));
const png = `${dir}/zztest-image.png`;
{ // a small solid PNG, made here so no file has to be supplied
  const w = 160, h = 120; const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 3 + 1)] = 0; for (let x = 0; x < w; x++) { const o = y * (w * 3 + 1) + 1 + x * 3; raw[o] = 40 + x; raw[o + 1] = 120; raw[o + 2] = 200 - y; } }
  const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  writeFileSync(png, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}

const browser = await chromium.launch();
const errors = [];
const results = [];
const tag = new Date().toISOString().slice(11, 19).replace(/:/g, '');
const fail = (m) => { results.push(`FAIL ${m}`); console.log('FAIL', m); };
const say = (m) => { console.log(m); };
const flat = (s, n = 400) => s.split('\n').filter(Boolean).join(' | ').slice(0, n);

async function open(user) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 950 } });
  const p = await ctx.newPage();
  p.setDefaultTimeout(9000);
  p.on('pageerror', (e) => errors.push(`pageerror ${String(e).slice(0, 200)}`));
  p.on('response', (r) => { const s = r.status(); if (s >= 400) errors.push(`${s} ${r.request().method()} ${new URL(r.url()).pathname.slice(0, 90)}`); });
  p.on('console', (m) => { if (m.type() === 'error') errors.push(`console ${m.text().slice(0, 160)}`); });
  await p.goto(`${base}/sign-in`);
  await p.getByLabel('Work email').fill(user.email);
  await p.getByLabel('Password').fill(user.password);
  await p.getByRole('button', { name: 'Sign in' }).click();
  await p.waitForURL((u) => !u.pathname.startsWith('/sign-in'));
  return p;
}
const admin = await open({ email: process.env.SEED_ADMIN_EMAIL, password: process.env.SEED_ADMIN_PASSWORD });
const shot = (p, n) => p.screenshot({ path: `${dir}/${n}.png`, fullPage: true });
async function step(name, fn) { try { await fn(); } catch (e) { fail(`${name}: ${String(e).split('\n')[0].slice(0, 220)}`); await shot(admin, `fail-${name.replace(/\W+/g, '-')}`).catch(() => {}); } }
const pick = async (p, label, option) => { await p.locator('.ant-modal:visible .ant-form-item', { has: p.locator('label', { hasText: new RegExp(`^${label}`) }) }).locator('.ant-select').first().click(); await p.locator('.ant-select-dropdown:visible').getByText(option, { exact: true }).first().click(); };
const dateIn = async (p, scope, label, digits) => { const i = scope.getByLabel(new RegExp(`^${label}`)).first(); await i.click(); await i.pressSequentially(digits, { delay: 50 }); await p.keyboard.press('Enter'); };
const modalError = async (p) => flat(await p.locator('.ant-modal .ant-alert-error').first().innerText().catch(() => ''));

// 1. Approved public fact
await step('fact', async () => {
  await admin.goto(`${base}/marketing/facts`);
  await admin.getByRole('button', { name: 'Add fact' }).click();
  const m = admin.locator('.ant-modal');
  await m.getByLabel('Statement').fill(`ZZTEST ${tag} The agency served 120 households in 2026`);
  await m.getByLabel('Source').first().fill('ZZTEST annual report');
  await dateIn(admin, m, 'Expiration date', '12312027');
  await m.getByRole('button', { name: 'Save' }).click();
  await admin.waitForSelector('.ant-modal', { state: 'detached' });
  await admin.getByText(`ZZTEST ${tag} The agency served`).first().waitFor();
  const row = admin.locator('tr', { hasText: `ZZTEST ${tag}` });
  say(`[fact added] ${flat(await row.innerText())}`);
  await row.getByRole('button', { name: /Actions for/ }).click();
  await admin.getByRole('menuitem', { name: 'Approve' }).click();
  await admin.waitForTimeout(800);
  say(`[fact approved] ${flat(await row.innerText())}`);
});

// 2. Library item with an image
await step('library', async () => {
  await admin.goto(`${base}/marketing/library`);
  await admin.getByRole('button', { name: 'Add item' }).click();
  const m = admin.locator('.ant-modal');
  await m.getByLabel('Name', { exact: true }).fill(`ZZTEST ${tag} image`);
  await pick(admin, 'Kind', 'Image');
  await m.getByLabel('Image description').or(m.getByLabel('Image alt text')).first().fill('ZZTEST blue gradient');
  await m.getByLabel('Right to use confirmed').check();
  await m.locator('input[type=file]').setInputFiles(png);
  await m.getByRole('button', { name: 'Save' }).click();
  await admin.waitForSelector('.ant-modal', { state: 'detached' }).catch(async () => say(`[library modal] ${await modalError(admin)}`));
  const row = admin.locator('tr', { hasText: `ZZTEST ${tag} image` });
  await row.waitFor();
  say(`[library added] ${flat(await row.innerText())}`);
  await row.getByRole('button', { name: /Actions for/ }).click();
  await admin.getByRole('menuitem', { name: 'Approve' }).click();
  await admin.waitForTimeout(1200);
  say(`[library approved] ${flat(await row.innerText())}`);
});

// 3. A post the check flags
let postUrl = '';
await step('post', async () => {
  await admin.goto(`${base}/marketing`);
  await admin.getByRole('button', { name: 'New post' }).click();
  const m = admin.locator('.ant-modal');
  await m.getByLabel('Title').fill(`ZZTEST ${tag} open house`);
  await pick(admin, 'Audience', 'The community');
  await pick(admin, 'Channels', 'Facebook');
  await admin.keyboard.press('Escape');
  await m.getByRole('button', { name: 'Create post' }).click();
  await admin.waitForURL(/\/marketing\/posts\//);
  postUrl = admin.url();
  await admin.getByLabel('Post text').fill('ZZTEST Join our open house. Member ID: ZZ12345 and DOB: 01/02/1980 were on the sign-in sheet. We served 120 households in 2026.');
  await admin.waitForTimeout(1500);
  say(`[check flagged] ${flat(await admin.locator('.wf-mkt-side .ant-card').first().innerText(), 600)}`);
  await shot(admin, 'editor-flagged-1440');
  await admin.getByLabel('Post text').fill('ZZTEST Join our open house on January 15. We served 120 households in 2026.');
  await admin.waitForTimeout(1500);
  say(`[check fixed] ${flat(await admin.locator('.wf-mkt-side .ant-card').first().innerText(), 600)}`);
  // image from the library
  await admin.locator('.ant-form-item', { has: admin.locator('label', { hasText: 'Image from library' }) }).locator('.ant-select').click();
  await admin.locator('.ant-select-dropdown:visible').getByText(`ZZTEST ${tag} image`).first().click();
  await admin.waitForTimeout(800);
  await admin.getByRole('button', { name: 'Save' }).click();
  await admin.getByText('Post saved').waitFor();
  say(`[image on post] preview shown: ${await admin.locator('.wf-mkt-picked img').count()} | ${flat(await admin.locator('.wf-mkt-picked').innerText().catch(() => 'none'), 200)}`);
  say(`[saved] ${flat(await admin.locator('.wf-mkt-actionbar').innerText())}`);
  await admin.getByRole('button', { name: 'Submit for approval' }).click();
  await admin.getByText('Submitted for approval').first().waitFor();
  await admin.waitForTimeout(800);
  say(`[submitted] ${flat(await admin.locator('.ss-page-head').innerText())} | ${flat(await admin.locator('.wf-mkt-actionbar').innerText())}`);
});

// 4. The author cannot approve their own post
await step('self-approval', async () => {
  await admin.getByRole('button', { name: 'Approve' }).first().click();
  const m = admin.locator('.ant-modal');
  await m.getByLabel('I have read this post').check();
  await m.getByRole('button', { name: 'Approve' }).click();
  await admin.waitForTimeout(800);
  say(`[self-approval] ${await modalError(admin)}`);
  await shot(admin, 'self-approval-1440');
  await m.getByRole('button', { name: 'Cancel' }).click();
});

// 5. A second person approves; the author marks it published
await step('second-person', async () => {
  const other = await open(approver);
  await other.goto(postUrl);
  await other.getByRole('button', { name: 'Approve' }).first().waitFor();
  await other.getByRole('button', { name: 'Approve' }).first().click();
  const m = other.locator('.ant-modal');
  await m.getByLabel('I have read this post').check();
  await m.getByRole('button', { name: 'Approve' }).click();
  await other.getByText('Post approved').first().waitFor();
  say(`[approved by second person] ${flat(await other.locator('.ant-alert').first().innerText())}`);
  await other.context().close();
  await admin.reload();
  await admin.getByRole('button', { name: 'Mark as published' }).click();
  await admin.locator('.ant-modal').getByLabel('Post link').fill('not a link');
  await admin.locator('.ant-modal').getByRole('button', { name: 'Mark as published' }).click();
  await admin.waitForTimeout(600);
  say(`[bad link] ${await modalError(admin)}`);
  await admin.locator('.ant-modal').getByLabel('Post link').fill('https://example.test/zztest-post');
  await admin.locator('.ant-modal').getByRole('button', { name: 'Mark as published' }).click();
  await admin.getByText('Post marked as published').first().waitFor();
  await admin.waitForTimeout(600);
  say(`[published] ${flat(await admin.locator('.wf-mkt-page').innerText(), 700)}`);
  await shot(admin, 'editor-published-1440');
});

// 5b. A claim that needs counsel, a returned post, a withdrawn post
await step('counsel-return-withdraw', async () => {
  await admin.goto(`${base}/marketing`);
  await admin.getByRole('button', { name: 'New post' }).click();
  const m = admin.locator('.ant-modal');
  await m.getByLabel('Title').fill(`ZZTEST ${tag} counsel`);
  await pick(admin, 'Audience', 'The community');
  await pick(admin, 'Channels', 'Instagram');
  await admin.keyboard.press('Escape');
  await m.getByRole('button', { name: 'Create post' }).click();
  await admin.waitForURL(/\/marketing\/posts\//);
  await admin.getByLabel('Post text').fill('ZZTEST We guarantee a warm welcome at every visit.');
  await admin.waitForTimeout(1500);
  say(`[counsel finding] ${flat(await admin.locator('.wf-mkt-side .ant-card').first().innerText(), 400)}`);
  await admin.getByRole('button', { name: 'Submit for approval' }).click();
  await admin.getByText('Submitted for approval').first().waitFor();
  await admin.waitForTimeout(800);
  say(`[after submit] ${flat(await admin.locator('.ss-page-head').innerText())}`);
  await admin.getByRole('button', { name: 'Record decision' }).click();
  const d = admin.locator('.ant-modal');
  await d.locator('.ant-select').first().click();
  await admin.locator('.ant-select-dropdown:visible').getByText('May be used', { exact: true }).click();
  await d.getByLabel(/Decided by/).fill('ZZTEST counsel review, no objection');
  await d.getByRole('button', { name: 'Record decision' }).click();
  await admin.getByText('Decision recorded').first().waitFor();
  await admin.waitForTimeout(800);
  say(`[after decision] ${flat(await admin.locator('.ss-page-head').innerText())} | ${flat(await admin.locator('.wf-mkt-finding').first().innerText(), 300)}`);
  await admin.getByRole('button', { name: 'Return' }).click();
  await admin.locator('.ant-modal').getByLabel('Changes needed').fill('ZZTEST shorten the text');
  await admin.locator('.ant-modal').getByRole('button', { name: 'Return' }).click();
  await admin.getByText('Post returned').first().waitFor();
  await admin.waitForTimeout(800);
  say(`[returned] ${flat(await admin.locator('.wf-mkt-page .ant-alert').first().innerText())}`);
  await shot(admin, 'editor-returned-1440');
  await admin.getByRole('button', { name: 'More actions' }).click();
  await admin.getByRole('menuitem', { name: 'Withdraw' }).click();
  await admin.locator('.ant-modal').getByLabel('Reason').fill('ZZTEST not needed');
  await admin.locator('.ant-modal').getByRole('button', { name: 'Withdraw' }).click();
  await admin.getByText('Post withdrawn').first().waitFor();
  await admin.waitForTimeout(800);
  say(`[withdrawn] ${flat(await admin.locator('.ss-page-head').innerText())} | ${flat(await admin.locator('.wf-mkt-page .ant-alert').first().innerText())}`);
});

// 6. Every screen at 1440 and 390
for (const [w, h] of [[1440, 950], [1024, 800], [390, 844]]) {
  await admin.setViewportSize({ width: w, height: h });
  for (const [name, path] of [['posts', '/marketing'], ['calendar', '/marketing?view=calendar'], ['editor', postUrl.replace(base, '')], ['library', '/marketing/library'], ['facts', '/marketing/facts'], ['consents', '/marketing/consents']]) {
    await step(`${name}-${w}`, async () => {
      await admin.goto(`${base}${path}`);
      await admin.waitForTimeout(1800);
      const wide = await admin.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
      say(`[${name} @${w}] wider than screen: ${wide} | ${flat(await admin.locator('.wf-mkt-page').innerText(), 260)}`);
      await shot(admin, `${name}-${w}`);
    });
  }
}
await admin.setViewportSize({ width: 1440, height: 950 });

// 6b. Filters, sorting and the calendar with a scheduled post
await step('filters', async () => {
  const when = await admin.evaluate(async (t) => {
    const at = new Date(); at.setUTCDate(at.getUTCDate() + 2); at.setUTCHours(18, 0, 0, 0);
    const r = await fetch('/api/o/marketing_post', { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: `ZZTEST ${t} scheduled`, audience: 'community', channels: ['instagram'], scheduled_at: at.toISOString(), body: 'ZZTEST scheduled text' }) });
    return `${r.status} ${at.toISOString().slice(0, 10)}`;
  }, tag);
  say(`[scheduled post created] ${when}`);
  await admin.goto(`${base}/marketing`);
  await admin.waitForTimeout(1500);
  const rows = async () => (await admin.locator('.wf-mkt-table tbody tr.ant-table-row').allInnerTexts()).map((t) => flat(t, 70));
  say(`[all] ${(await rows()).length} rows`);
  await admin.locator('.wf-mkt-statusbar').getByText(/^Draft \(/).click(); await admin.waitForTimeout(1200);
  say(`[status=Draft] ${JSON.stringify(await rows())}`);
  await admin.locator('.wf-mkt-statusbar').getByText(/^All/).click(); await admin.waitForTimeout(800);
  await admin.getByLabel('Channel').click(); await admin.locator('.ant-select-dropdown:visible').getByText('Instagram', { exact: true }).click(); await admin.keyboard.press('Escape'); await admin.waitForTimeout(1200);
  say(`[channel=Instagram] ${JSON.stringify(await rows())}`);
  await admin.getByLabel('Channel').click(); await admin.keyboard.press('Escape');
  await admin.goto(`${base}/marketing`); await admin.waitForTimeout(1200);
  await admin.getByRole('columnheader', { name: 'Title' }).click(); await admin.waitForTimeout(1000);
  const asc = await rows();
  await admin.getByRole('columnheader', { name: 'Title' }).click(); await admin.waitForTimeout(1000);
  const desc = await rows();
  say(`[sort title] first asc: ${asc[0]} | first desc: ${desc[0]}`);
  await admin.getByPlaceholder('Search posts').fill('scheduled'); await admin.keyboard.press('Enter'); await admin.waitForTimeout(1200);
  say(`[search scheduled] ${JSON.stringify(await rows())}`);
  await admin.goto(`${base}/marketing?view=calendar`); await admin.waitForTimeout(1800);
  say(`[calendar chips] ${await admin.locator('.wf-mkt-chip').count()} ${flat(await admin.locator('.wf-mkt-chip').first().innerText().catch(() => 'none'))}`);
  await shot(admin, 'calendar-with-post-1440');
  await admin.getByRole('button', { name: 'Next month' }).click(); await admin.waitForTimeout(800);
  say(`[next month] ${flat(await admin.locator('.wf-mkt-cal-month').innerText())} chips ${await admin.locator('.wf-mkt-chip').count()}`);
  await admin.setViewportSize({ width: 390, height: 844 });
  await admin.goto(`${base}/marketing?view=calendar`); await admin.waitForTimeout(1800);
  say(`[calendar agenda @390] ${flat(await admin.locator('.wf-mkt-agenda').innerText().catch(() => 'none'), 200)}`);
  await shot(admin, 'calendar-with-post-390');
  await admin.setViewportSize({ width: 1440, height: 950 });
  await admin.goto(`${base}/marketing/facts`); await admin.waitForTimeout(1200);
  await admin.getByLabel('Expiration', { exact: true }).click(); await admin.locator('.ant-select-dropdown:visible').getByText('Expired', { exact: true }).click(); await admin.waitForTimeout(1200);
  say(`[facts expired] ${flat(await admin.locator('.wf-mkt-table').innerText(), 120)}`);
  await admin.goto(`${base}/marketing/library`); await admin.waitForTimeout(1200);
  await admin.getByLabel('Type', { exact: true }).first().click(); await admin.locator('.ant-select-dropdown:visible').getByText('Text', { exact: true }).click(); await admin.waitForTimeout(1200);
  say(`[library type=Text] ${flat(await admin.locator('.wf-mkt-table').innerText(), 120)}`);
});

// 7. Consent: add, and the constraint line
await step('consent', async () => {
  await admin.goto(`${base}/marketing/consents`);
  await admin.getByRole('button', { name: 'Add consent' }).click();
  const m = admin.locator('.ant-modal');
  say(`[consent dialog] ${flat(await m.innerText(), 400)}`);
  await m.getByLabel(/^Request number/).fill(`ZZTEST-REQ-${tag}`);
  await pick(admin, 'Permitted use', 'Facebook');
  await admin.keyboard.press('Escape');
  await dateIn(admin, m, 'Signed date', '12012026');
  await dateIn(admin, m, 'Expiration date', '12012027');
  await m.getByLabel(/^Authorization reference/).fill('ZZTEST-FORM-1');
  await m.getByRole('button', { name: 'Save' }).click();
  await admin.waitForSelector('.ant-modal', { state: 'detached' }).catch(async () => say(`[consent modal] ${await modalError(admin)}`));
  say(`[consent added] ${flat(await admin.locator('tr', { hasText: `ZZTEST-REQ-${tag}` }).innerText())}`);
  // a name is refused
  await admin.getByRole('button', { name: 'Add consent' }).click();
  await m.getByLabel(/^Request number/).fill(`ZZTEST-REQ-${tag}b`);
  await m.getByLabel(/^Notes/).fill('DOB: 01/02/1980');
  await m.getByRole('button', { name: 'Save' }).click();
  await admin.waitForTimeout(700);
  say(`[consent refused] ${await modalError(admin)}`);
  await m.getByRole('button', { name: 'Cancel' }).click();
});

console.log('---');
console.log('steps failed:', results.length ? results.join(' || ') : 'none');
console.log('errors:', [...new Set(errors)].join(' | ') || 'none');
await browser.close();
