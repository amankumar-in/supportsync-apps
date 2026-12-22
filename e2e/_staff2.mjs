// Staff screens (training, supervision, time off, onboarding, productivity, settings) in a browser as the admin.
// Walks every tab and the actions it can reach; prints what each step showed; collects page errors and 4xx/5xx
// responses (expected refusals are named in the output).
//   node --env-file=api/.env e2e/_staff2.mjs
import { chromium } from 'playwright';
const base = 'http://localhost:5183';
const dir = '/private/tmp/claude-501/s/963864299358/scratchpad/staff2';
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1440, height: 950 } });
p.setDefaultTimeout(15000);
const errs = [];
let expecting = null;
p.on('pageerror', (e) => errs.push(`pageerror ${String(e).slice(0, 200)}`));
p.on('response', (r) => { if (r.status() >= 400 && !/sign-in|session/.test(r.url())) { const line = `${r.status()} ${new URL(r.url()).pathname.slice(0, 100)}`; if (expecting && r.status() < 500) expected.push(line); else errs.push(line); } });
const expected = [];
const flat = (s, max = 500) => s.split('\n').map((l) => l.trim()).filter(Boolean).join(' | ').slice(0, max);
const said = async () => flat(await p.locator('.ant-message').innerText().catch(() => ''), 220);
const main = async (max = 600) => flat(await p.locator('.ant-tabs-tabpane-active').last().innerText().catch(() => p.locator('#ss-main').innerText()), max);
const page = async (max = 600) => flat(await p.locator('#ss-main').innerText(), max);
const shot = (name) => p.screenshot({ path: `${dir}/${name}.png`, fullPage: false });
const wait = (ms = 1500) => p.waitForTimeout(ms);
const step = (name, value) => console.log(`[${name}]`, value);
const tab = async (name) => { await p.getByRole('tab', { name, exact: false }).first().click(); await wait(2200); };
const go = async (path, ms = 3000) => { await p.goto(`${base}${path}`); await wait(ms); };
const clickBtn = async (name, scope = p) => { await scope.getByRole('button', { name, exact: false }).first().click(); await wait(700); };
// Expected refusals: the server's own message is the point.
const refusal = async (label, work) => { expecting = label; try { await work(); } finally { expecting = null; } };

await p.goto(`${base}/sign-in`);
await p.getByLabel('Work email').fill(process.env.SEED_ADMIN_EMAIL);
await p.getByLabel('Password').fill(process.env.SEED_ADMIN_PASSWORD);
await p.getByRole('button', { name: 'Sign in' }).click();
await p.waitForURL((u) => !u.pathname.startsWith('/sign-in'));

const phoneCheck = async (name) => {
  await p.setViewportSize({ width: 390, height: 800 }); await wait(800);
  await shot(`${name}-390`);
  step(`${name} 390 sideways`, await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2));
  await p.setViewportSize({ width: 1440, height: 950 }); await wait(500);
};


// ---------- A second person (ZZTEST Trainee), made through the product's own invitation route ----------
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
const credFile = '/private/tmp/claude-501/s/963864299358/scratchpad/zztest-trainee.json';
const API = 'http://localhost:4310';
const api = async (method, path, data) => { const r = await p.context().request.fetch(`${API}${path}`, { method, ...(data !== undefined ? { data } : {}) }); let body = null; try { body = await r.json(); } catch { /* no body */ } return { status: r.status(), body }; };
let trainee = existsSync(credFile) ? JSON.parse(readFileSync(credFile, 'utf8')) : null;
let tp = null; let adminId = null; let traineeId = null;
async function setup() {
  const users = (await api('GET', '/api/setup/users')).body.users;
  adminId = users.find((u) => u.email === process.env.SEED_ADMIN_EMAIL)?.user_id;
  let t = users.find((u) => u.name === 'ZZTEST Trainee');
  if (!t) {
    const roles = (await api('GET', '/api/setup/roles')).body.roles;
    trainee = { email: 'zztest.trainee@demo.supportsync.test', password: randomBytes(12).toString('base64url') + 'aA1!' };
    writeFileSync(credFile, JSON.stringify(trainee));
    const inv = await api('POST', '/api/setup/invitations', { email: trainee.email, name: 'ZZTEST Trainee', roleId: roles.find((r) => r.key === 'trainee').id });
    const acc = await b.newPage(); const res = await acc.request.post(`${API}/api/invitations/${inv.body.token}/accept`, { data: { name: 'ZZTEST Trainee', password: trainee.password } }); await acc.close();
    step('setup: trainee created', res.status());
    t = (await api('GET', '/api/setup/users')).body.users.find((u) => u.name === 'ZZTEST Trainee');
  }
  traineeId = t.user_id;
  const dir = (await api('GET', '/api/workforce/directory')).body.people;
  const me = dir.find((x) => x.user_id === adminId);
  if (!me.can_supervise) step('setup: admin may supervise', (await api('PATCH', `/api/o/staff_profile/${me.profile_id}`, { can_supervise: true, _version: undefined })).status);
  const ctx2 = await b.newContext({ viewport: { width: 1440, height: 950 } }); tp = await ctx2.newPage(); tp.setDefaultTimeout(15000);
  tp.on('pageerror', (e) => errs.push(`trainee pageerror ${String(e).slice(0, 200)}`));
  tp.on('response', (r) => { if (r.status() >= 400 && !/sign-in|session/.test(r.url())) { const line = `trainee ${r.status()} ${new URL(r.url()).pathname.slice(0, 100)}`; if (expecting && r.status() < 500) expected.push(line); else errs.push(line); } });
  await tp.goto(`${base}/sign-in`); await tp.getByLabel('Work email').fill(trainee.email); await tp.getByLabel('Password').fill(trainee.password);
  await tp.getByRole('button', { name: 'Sign in' }).click(); await tp.waitForURL((u) => !u.pathname.startsWith('/sign-in'));
}
const tmain = async (max = 700) => flat(await tp.locator('.ant-tabs-tabpane-active').last().innerText().catch(() => tp.locator('#ss-main').innerText()), max);
const tsaid = async () => flat(await tp.locator('.ant-message').innerText().catch(() => ''), 220);
const tgo = async (path) => { await tp.goto(`${base}${path}`); await tp.waitForTimeout(3000); };
const pickUser = async (scope, label, text) => {
  await scope.getByLabel(label, { exact: true }).first().click(); await scope.page().keyboard.type(text); await wait(1000);
  await scope.page().locator('.ant-select-dropdown:visible .ant-select-item-option', { hasText: text }).first().click(); await wait(400);
};

const drawer = () => p.locator('.ant-drawer-content-wrapper:visible, .ant-drawer-section:visible').last();
const choose = async (scope, label, option) => {
  await scope.getByLabel(label, { exact: true }).first().click(); await wait(500);
  await p.locator('.ant-select-dropdown:visible .ant-select-item-option', { hasText: option }).first().click(); await wait(400);
};
const lookup = async (placeholder, text) => {
  await p.locator('.ant-drawer .ant-select', { hasText: placeholder }).first().click(); await p.keyboard.type(text); await wait(1500);
  await p.locator('.ant-select-dropdown:visible .ant-select-item-option', { hasText: text }).first().click(); await wait(400);
};
const saveDrawer = async () => { await p.getByRole('button', { name: 'Save', exact: true }).last().click(); await wait(1800); };
const only = process.env.ONLY?.split(',');
const section = async (name, work) => { if (only && name !== 'setup' && !only.includes(name)) return; try { await work(); } catch (e) { errs.push(`SCRIPT ${name}: ${String(e).split('\n')[0].slice(0, 220)}`); await shot(`fail-${name}`).catch(() => null); } };

async function training() {
  await go('/workforce/training');
  step('training: tabs', flat(await p.getByRole('tab').allInnerTexts().then((t) => t.join(' / ')), 200));
  step('training: my training (empty)', await main(500)); await shot('training-mine-1440');
  await tab('Courses and requirements');
  step('courses tab', await main(700));
  if (!(await p.getByText('ZZTEST Privacy basics').count())) {
    await clickBtn('Add course'); await wait(900);
    await p.getByLabel('Title', { exact: true }).fill('ZZTEST Privacy basics');
    await p.getByLabel('Duration (hours)').fill('1');
    await saveDrawer();
    step('course added', `${await said()} | ${await main(400)}`);
  }
  if (!(await p.locator('.ant-card', { hasText: 'Requirements' }).first().getByText('ZZTEST Privacy basics').count())) {
  await clickBtn('Add requirement'); await wait(900);
  await lookup('Search course catalog', 'ZZTEST Privacy');
  await p.locator('.ant-drawer').getByText('Yes', { exact: true }).first().click(); await wait(300);
  await saveDrawer();
  step('requirement added (recommended)', `${await said()} | ${flat(await p.locator('.ant-card', { hasText: 'Requirements' }).first().innerText(), 400)}`);
  await shot('training-courses-1440');
  // Make it Required: edit the row, give the source, and have someone else named as the checker.
  await p.getByRole('button', { name: 'Edit', exact: true }).first().click(); await wait(1000);
  await choose(p, 'Requirement', 'Required');
  await choose(p, 'Source type', 'Agency policy');
  await p.getByLabel('Source title').fill('ZZTEST privacy policy');
  await p.getByLabel('Source section').fill('Section 2');
  await p.getByLabel('Source reference').fill('ZZTEST policy binder, page 4');
  await p.getByLabel('Source check date').click(); await wait(400); await p.locator('.ant-picker-dropdown:visible').getByRole('button', { name: 'Today' }).click(); await wait(400);
  await choose(p, 'Source checked by', 'Sam Supervisor');
  await saveDrawer();
  step('requirement now Required', `${await said()} | ${flat(await p.locator('.ant-card', { hasText: 'Requirements' }).first().innerText(), 400)}`);
  await p.getByRole('button', { name: 'Verify source' }).first().click(); await wait(1500);
  step('verify source', `${await said()} | ${flat(await p.locator('.ant-card', { hasText: 'Requirements' }).first().innerText(), 300)}`);
  }
  await p.getByRole('button', { name: 'Install pack' }).click(); await wait(2000);
  step('install pack', await said());
  await p.getByRole('button', { name: 'Install pack' }).click(); await wait(2000);
  step('install pack again', await said());
  await tab('Team');
  await p.getByRole('button', { name: 'Sync assignments' }).click(); await wait(2500);
  step('sync assignments', await said());
  step('team matrix', await main(900)); await shot('training-team-1440');
  const dl = p.waitForEvent('download', { timeout: 8000 }).catch(() => null);
  await p.getByRole('button', { name: 'Export CSV' }).click(); const file = await dl;
  step('team csv', file ? file.suggestedFilename() : 'no download');
  await p.getByRole('combobox', { name: 'Role' }).click(); await wait(300); await p.locator('.ant-select-dropdown:visible .ant-select-item-option').first().click(); await wait(1500);
  step('team filtered by role', await main(300));
  await tab('My training');
  step('my training (assigned)', await main(900)); await shot('training-mine-assigned-1440');
  await p.getByRole('button', { name: 'Record completion' }).first().click(); await wait(800);
  await p.getByRole('dialog').getByRole('button', { name: 'Save' }).click(); await wait(600);
  step('record: attestation must be confirmed', await p.getByText('Confirm the statement to continue.').count());
  await p.getByRole('dialog').getByRole('checkbox').check();
  await p.getByRole('dialog').getByRole('button', { name: 'Save' }).click(); await wait(2000);
  step('record completion', `${await said()} | ${await main(600)}`);
  await shot('training-mine-done-1440');
  const dl2 = p.waitForEvent('download', { timeout: 8000 }).catch(() => null);
  await p.getByRole('button', { name: 'Export CSV' }).click(); const f2 = await dl2;
  step('transcript csv', f2 ? f2.suggestedFilename() : 'no download');
  // Certificate by reference: waits for someone else to verify.
  await p.getByRole('button', { name: 'Record external training' }).click(); await wait(800);
  await p.getByLabel('Course title').fill('ZZTEST outside workshop');
  await p.getByLabel('Provider').fill('ZZTEST Training Co');
  await p.getByRole('dialog').getByRole('button', { name: 'Save' }).click(); await wait(2000);
  step('external training', `${await said()} | ${await main(500)}`);
  await tab('To verify');
  step('to verify', await main(500));
  await go('/workforce/training?person=63284c78-48e0-479e-929a-3a69d05939bd');
  step('person param (self)', await main(200));
  await go('/workforce/training?person=45081802-4ce5-422e-83bd-23c994c7ca1d');
  step('person param (other)', await main(500));
  await phoneCheck('training');
  await go('/workforce/training?tab=team'); await phoneCheck('training-team');
}


async function supervision() {
  await go('/workforce/supervision');
  step('supervision: tabs', (await p.getByRole('tab').allInnerTexts()).join(' / '));
  step('supervision: my hours (admin)', await main(500)); await shot('supervision-mine-1440');
  // A supervisor of record is added through the screen.
  await tab('Supervisors of record');
  step('supervisors of record (before)', await main(300));
  if (!(await p.locator('.ant-tabs-tabpane-active').getByText('ZZTEST Trainee').count())) {
    await clickBtn('Add supervisor of record'); await wait(900);
    await pickUser(p.locator('.ant-drawer'), 'Supervisee', 'ZZTEST Trainee');
    await pickUser(p.locator('.ant-drawer'), 'Supervisor', 'Avery Admin');
    await choose(p, 'Supervisee type', 'MFT trainee');
    await saveDrawer();
    step('supervisor of record added', `${await said()} | ${await main(400)}`);
  }
  // The trainee logs hours and sends the week.
  await tgo('/workforce/supervision');
  step('trainee: my hours', await tmain(400));
  const d = tp.locator('.ant-drawer');
  await tp.getByRole('button', { name: 'Add hours' }).click(); await tp.waitForTimeout(900);
  await tp.locator('.ant-drawer .ant-select', { hasText: 'Select' }).first().click().catch(() => null);
  await tp.keyboard.press('Escape');
  await tp.getByLabel('Category', { exact: true }).click(); await tp.waitForTimeout(400); await tp.locator('.ant-select-dropdown:visible .ant-select-item-option', { hasText: 'Direct client contact' }).click();
  await d.getByLabel('Hours', { exact: true }).fill('3');
  await tp.getByRole('button', { name: 'Save', exact: true }).last().click(); await tp.waitForTimeout(2000);
  step('trainee: hours added', `${await tsaid()} | ${await tmain(500)}`);
  await tp.getByRole('button', { name: 'Add hours' }).click(); await tp.waitForTimeout(900);
  await tp.getByLabel('Category', { exact: true }).click(); await tp.waitForTimeout(400); await tp.locator('.ant-select-dropdown:visible .ant-select-item-option', { hasText: 'Individual or triadic supervision' }).click();
  await d.getByLabel('Hours', { exact: true }).fill('1');
  await tp.getByLabel('Supervisor', { exact: true }).first().click(); await tp.keyboard.type('Avery'); await tp.waitForTimeout(1000); await tp.locator('.ant-select-dropdown:visible .ant-select-item-option', { hasText: 'Avery Admin' }).first().click();
  await tp.getByRole('button', { name: 'Save', exact: true }).last().click(); await tp.waitForTimeout(2000);
  step('trainee: supervision hours added', `${await tsaid()} | ${await tmain(600)}`);
  await tp.screenshot({ path: `${dir}/supervision-trainee-1440.png` });
  await tp.getByRole('button', { name: 'Submit week' }).click(); await tp.waitForTimeout(2000);
  step('trainee: submitted', `${await tsaid()} | ${await tmain(300)}`);
  // Refusals the server gives, shown as its own sentences.
  await refusal('self-approval', async () => step('refused: trainee approves own hours', JSON.stringify((await (async () => { const r = await tp.context().request.post(`${API}/api/workforce/supervision/hours/decide`, { data: { userId: traineeId, week: new Date().toISOString().slice(0, 10), approve: true } }); return { s: r.status(), m: (await r.json()).message }; })()))));
  await refusal('non-supervisor', async () => step('refused: admin approves hours of someone they do not supervise', JSON.stringify(await (async () => { const others = (await api('GET', '/api/setup/users')).body.users; const r = await p.context().request.post(`${API}/api/workforce/supervision/hours/decide`, { data: { userId: others.find((u) => u.name === 'Blake Biller').user_id, week: '2026-12-21', approve: true } }); return { s: r.status(), m: (await r.json()).message }; })())));
  // Admin: returns the week with a note, the trainee fixes and sends again, admin approves.
  await go('/workforce/supervision?tab=approve');
  step('admin: to approve', await main(500)); await shot('supervision-approve-1440');
  await p.getByRole('button', { name: 'Return' }).first().click(); await wait(600);
  await p.getByRole('dialog').getByRole('button', { name: 'Return' }).click(); await wait(500);
  step('return needs comments', await p.getByText('Comments is required.').count());
  await p.getByLabel('Comments').fill('ZZTEST please add the date of the case conference'); await p.getByRole('dialog').getByRole('button', { name: 'Return' }).click(); await wait(2000);
  step('admin: returned', `${await said()} | ${await main(300)}`);
  await tgo('/workforce/supervision');
  step('trainee: sees returned', await tmain(700));
  await tp.getByRole('button', { name: 'Submit week' }).click(); await tp.waitForTimeout(2000);
  step('trainee: resubmitted', await tsaid());
  await go('/workforce/supervision?tab=approve');
  await p.getByRole('button', { name: 'Approve' }).first().click(); await wait(2000);
  step('admin: approved', `${await said()} | ${await main(300)}`);
  await tab('Supervisees');
  step('supervisees', await main(700)); await shot('supervision-supervisees-1440');
  await go(`/workforce/supervision?person=${traineeId}`);
  step('person param: trainee log', await main(700)); await shot('supervision-person-1440');
  await go('/workforce/supervision');
  await p.getByRole('button', { name: 'Add hours' }).click(); await wait(900);
  await choose(p, 'Category', 'Non-clinical work'); await p.locator('.ant-drawer').getByLabel('Hours', { exact: true }).fill('2'); await saveDrawer();
  step('admin: hours added (own log)', `${await said()} | ${await main(400)}`);
  await p.getByRole('button', { name: 'Submit week' }).click(); await wait(1500);
  step('admin: submit own week', await said());
  await phoneCheck('supervision');
}

async function timeoff() {
  await go('/workforce/time-off');
  step('time off: tabs', (await p.getByRole('tab').allInnerTexts()).join(' / '));
  step('time off: mine (empty)', await main(400)); await shot('timeoff-mine-1440');
  const pickDates = async (page, a, b2) => { await page.getByPlaceholder('Start date').click(); await page.keyboard.type(a); await page.keyboard.press('Enter'); await page.waitForTimeout(300); await page.keyboard.type(b2); await page.keyboard.press('Enter'); await page.waitForTimeout(500); };
  // Admin requests and cancels.
  await p.getByRole('button', { name: 'Request time off' }).click(); await wait(800);
  await p.getByRole('dialog').getByRole('button', { name: 'Submit request' }).click(); await wait(600);
  step('request: required fields', await p.getByText(/is required\./).allInnerTexts().then((t) => t.join(' / ')));
  await choose(p.getByRole('dialog'), 'Type', 'Personal');
  await pickDates(p, '03/01/2027', '03/02/2027');
  await p.getByRole('dialog').getByLabel('Reason').fill('ZZTEST appointment');
  await p.getByRole('dialog').getByRole('button', { name: /Submit request|Save/ }).click(); await wait(2000);
  step('admin: requested', `${await said()} | ${await main(400)}`); await shot('timeoff-mine-requested-1440');
  await p.getByRole('button', { name: 'Cancel', exact: true }).first().click(); await wait(500);
  await p.getByRole('button', { name: 'Cancel request' }).click(); await wait(1800);
  step('admin: cancelled', `${await said()} | ${await main(400)}`);
  // Trainee requests two.
  await tgo('/workforce/time-off');
  step('trainee: tabs', (await tp.getByRole('tab').allInnerTexts()).join(' / '));
  for (const [a, b2, why] of [['02/08/2027', '02/09/2027', 'ZZTEST family event'], ['02/22/2027', '02/23/2027', 'ZZTEST medical visit']]) {
    await tp.getByRole('button', { name: 'Request time off' }).click(); await tp.waitForTimeout(800);
    await tp.getByRole('dialog').getByLabel('Type', { exact: true }).click(); await tp.waitForTimeout(300); await tp.locator('.ant-select-dropdown:visible .ant-select-item-option', { hasText: 'Vacation' }).click();
    await tp.getByPlaceholder('Start date').click(); await tp.keyboard.type(a); await tp.keyboard.press('Enter'); await tp.waitForTimeout(300); await tp.keyboard.type(b2); await tp.keyboard.press('Enter'); await tp.waitForTimeout(500);
    await tp.getByRole('dialog').getByLabel('Reason').fill(why);
    await tp.getByRole('dialog').getByRole('button', { name: 'Submit request' }).click(); await tp.waitForTimeout(2000);
    step('trainee: requested', await tsaid());
  }
  // A request over the same days is refused by the server.
  await tp.getByRole('button', { name: 'Request time off' }).click(); await tp.waitForTimeout(800);
  await tp.getByRole('dialog').getByLabel('Type', { exact: true }).click(); await tp.waitForTimeout(300); await tp.locator('.ant-select-dropdown:visible .ant-select-item-option', { hasText: 'Sick' }).click();
  await tp.getByPlaceholder('Start date').click(); await tp.keyboard.type('02/09/2027'); await tp.keyboard.press('Enter'); await tp.waitForTimeout(300); await tp.keyboard.type('02/10/2027'); await tp.keyboard.press('Enter'); await tp.waitForTimeout(500);
  await refusal('overlap', async () => { await tp.getByRole('dialog').getByRole('button', { name: 'Submit request' }).click(); await tp.waitForTimeout(1800); step('refused: overlapping request', await tsaid()); });
  await tp.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click(); await tp.waitForTimeout(400);
  await tp.screenshot({ path: `${dir}/timeoff-trainee-1440.png` });
  // Admin decides.
  await go('/workforce/time-off?tab=decide');
  step('admin: to decide', await main(500)); await shot('timeoff-decide-1440');
  await p.getByRole('button', { name: 'Deny' }).first().click(); await wait(600);
  await p.getByRole('dialog').getByRole('button', { name: 'Deny' }).click(); await wait(500);
  step('deny needs comments', await p.getByText('Comments is required.').count());
  await p.getByLabel('Comments').fill('ZZTEST coverage needed that week'); await p.getByRole('dialog').getByRole('button', { name: 'Deny' }).click(); await wait(2000);
  step('admin: denied', await said());
  await p.getByRole('button', { name: 'Approve' }).first().click(); await wait(600);
  await p.getByRole('dialog').getByRole('button', { name: 'Approve' }).click(); await wait(2000);
  step('admin: approved', `${await said()} | ${await main(300)}`);
  await tab('Team calendar');
  await p.getByText('12 weeks').click(); await wait(800);
  step('team calendar', await main(500)); await shot('timeoff-calendar-1440');
  await tab('All requests');
  step('all requests', await main(700)); await shot('timeoff-all-1440');
  await p.getByRole('combobox', { name: 'Status' }).click(); await wait(300); await p.locator('.ant-select-dropdown:visible .ant-select-item-option', { hasText: 'Approved' }).click(); await wait(800);
  step('all requests: approved only', await main(400));
  await tgo('/workforce/time-off');
  step('trainee: sees decisions', await tmain(700));
  await tp.getByRole('button', { name: 'Cancel', exact: true }).first().click(); await tp.waitForTimeout(500);
  await tp.getByRole('button', { name: 'Cancel request' }).click(); await tp.waitForTimeout(1800);
  step('trainee: cancelled approved request', `${await tsaid()} | ${await tmain(300)}`);
  await phoneCheck('timeoff');
}

async function verifyTraining() {
  // The trainee sends a certificate by reference: it waits for someone else.
  await tgo('/workforce/training');
  step('trainee: training tabs', (await tp.getByRole('tab').allInnerTexts()).join(' / '));
  for (const title of ['ZZTEST certificate A', 'ZZTEST certificate B']) {
    await tp.getByRole('button', { name: 'Record external training' }).click(); await tp.waitForTimeout(800);
    await tp.getByLabel('Course title').fill(title); await tp.getByLabel('Provider').fill('ZZTEST Training Co');
    await tp.getByRole('dialog').getByRole('button', { name: 'Save' }).click(); await tp.waitForTimeout(2200);
    step('trainee: external training', `${await tsaid()}`);
  }
  step('trainee: transcript', await tmain(500));
  await go('/workforce/training?tab=verify');
  step('admin: to verify', await main(700)); await shot('training-verify-1440');
  await p.getByRole('button', { name: 'Accept' }).first().click(); await wait(2000);
  step('admin: accepted', `${await said()} | ${await main(300)}`);
  await p.getByRole('button', { name: 'Reject' }).first().click(); await wait(600);
  await p.getByRole('dialog').getByRole('button', { name: 'Reject' }).click(); await wait(500);
  step('reject needs a reason', await p.getByText('Reason is required.').count());
  await p.getByLabel('Reason').fill('ZZTEST certificate is not legible'); await p.getByRole('dialog').getByRole('button', { name: 'Reject' }).click(); await wait(2000);
  step('admin: rejected', `${await said()} | ${await main(300)}`);
  // Correct an entry from a person's transcript.
  await go(`/workforce/training?person=${traineeId}`);
  step('admin: trainee transcript', await main(600));
  await p.getByRole('button', { name: 'Correct' }).first().click(); await wait(600);
  await p.getByRole('dialog').getByRole('button', { name: 'Save correction' }).click(); await wait(500);
  step('correct needs a reason', await p.getByText('Reason is required.').count());
  await p.getByRole('dialog').getByLabel('Hours').fill('2'); await p.getByRole('dialog').getByLabel('Reason').fill('ZZTEST hours were entered wrong'); await p.getByRole('dialog').getByRole('button', { name: 'Save correction' }).click(); await wait(2000);
  step('admin: corrected', `${await said()} | ${await main(500)}`);
  await tgo('/workforce/training');
  step('trainee: sees result', await tmain(700));
}

async function onboarding() {
  await go('/workforce/onboarding');
  step('onboarding: tabs', (await p.getByRole('tab').allInnerTexts()).join(' / '));
  step('onboarding: runs', await main(300));
  await tab('Templates');
  step('templates', await main(500)); await shot('onboarding-templates-1440');
  // Offboarding: the warnings show before it starts.
  await clickBtn('Start checklist'); await wait(800);
  await p.getByRole('dialog').getByLabel('Staff member').click(); await p.keyboard.type('Avery'); await wait(700); await p.locator('.ant-select-dropdown:visible .ant-select-item-option', { hasText: 'Avery Admin' }).first().click(); await wait(300);
  await p.getByRole('dialog').getByLabel('Template').click(); await wait(400); await p.locator('.ant-select-dropdown:visible .ant-select-item-option', { hasText: 'Staff member leaving' }).click(); await wait(2000);
  step('start dialog: offboarding warnings', flat(await p.getByRole('dialog').innerText(), 600)); await shot('onboarding-start-offboarding-1440');
  await p.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click(); await wait(500);
  // Onboarding for the ZZTEST trainee.
  await clickBtn('Start checklist'); await wait(800);
  await p.getByRole('dialog').getByRole('button', { name: 'Start checklist' }).click(); await wait(500);
  step('start: required fields', await p.getByText(/is required\./).allInnerTexts().then((t) => t.join(' / ')));
  await p.getByRole('dialog').getByLabel('Staff member').click(); await p.keyboard.type('ZZTEST Trainee'); await wait(700); await p.locator('.ant-select-dropdown:visible .ant-select-item-option', { hasText: 'ZZTEST Trainee' }).first().click(); await wait(300);
  await p.getByRole('dialog').getByLabel('Template').click(); await wait(400); await p.locator('.ant-select-dropdown:visible .ant-select-item-option', { hasText: 'New staff member' }).click(); await wait(500);
  await p.getByRole('dialog').getByRole('button', { name: 'Start checklist' }).click(); await wait(3000);
  step('started', `${await said()} | ${await main(400)}`);
  await tab('Checklists');
  await p.locator('.ant-table-row-expand-icon').first().click(); await wait(600);
  step('run with items', await main(900)); await shot('onboarding-runs-1440');
  await tab('Templates');
  await p.getByRole('button', { name: 'Edit items' }).first().click(); await wait(800);
  step('items editor', flat(await p.getByRole('dialog').innerText(), 300)); await shot('onboarding-items-1440');
  await p.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click(); await wait(400);
  await clickBtn('Add template'); await wait(900);
  await p.getByLabel('Template name').fill('ZZTEST short checklist'); await saveDrawer();
  step('template added opens items', `${await said()} | ${flat(await p.getByRole('dialog').innerText().catch(() => ''), 200)}`);
  await p.getByRole('dialog').getByRole('button', { name: 'Add item' }).click(); await wait(400);
  await p.getByRole('dialog').getByLabel('Item').first().fill('ZZTEST badge photo');
  await p.getByRole('dialog').getByLabel('Owner').first().click(); await wait(300); await p.locator('.ant-select-dropdown:visible .ant-select-item-option', { hasText: 'HR' }).click();
  await p.getByRole('dialog').getByRole('button', { name: 'Save items' }).click(); await wait(2000);
  step('items saved', `${await said()} | ${await main(500)}`);
  await refusal('trainee has no access to checklists', async () => { await tgo('/workforce/onboarding'); step('refused: trainee opens onboarding', flat(await tp.locator('#ss-main').innerText(), 300)); }); await tp.screenshot({ path: `${dir}/onboarding-trainee-1440.png` });
  await phoneCheck('onboarding');
}

async function productivity() {
  await go('/workforce/productivity');
  step('productivity (empty)', await main(500));
  await clickBtn('Add target'); await wait(900);
  await choose(p, 'Metric', 'Notes signed'); await p.locator('.ant-drawer').getByLabel('Target', { exact: true }).fill('10');
  await choose(p.locator('.ant-drawer'), 'Role', 'Agency Admin'); await p.locator('.ant-drawer').getByLabel('Note').fill('ZZTEST target'); await saveDrawer();
  step('target added', `${await said()} | ${await main(700)}`); await shot('productivity-1440');
  await p.getByRole('combobox', { name: 'Role' }).click(); await wait(300); await p.keyboard.press('Escape');
  await p.getByPlaceholder('Search staff').fill('Avery'); await wait(600);
  step('productivity: search', await main(300));
  await tgo('/workforce/productivity');
  step('trainee: productivity', flat(await tp.locator('#ss-main').innerText(), 300));
  await phoneCheck('productivity');
}

async function widths() {
  for (const width of [1024, 1440, 390]) {
    await p.setViewportSize({ width, height: 900 });
    for (const path of ['/workforce/training', '/workforce/training?tab=team', '/workforce/training?tab=courses', '/workforce/supervision', '/workforce/time-off', '/workforce/onboarding', '/workforce/productivity', '/workforce/settings']) {
      await go(path, 2500);
      const over = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      step(`width ${width} ${path}`, over > 2 ? `SIDEWAYS by ${over}px` : 'fits');
      if (width === 1024) await shot(`w1024-${path.replace(/[^a-z]+/g, '-')}`);
    }
  }
  await p.setViewportSize({ width: 1440, height: 950 });
}

await section('setup', setup);
await section('training', training);
await section('verify-training', verifyTraining);
await section('supervision', supervision);
await section('timeoff', timeoff);
await section('onboarding', onboarding);
await section('productivity', productivity);
await section('widths', widths);
await section('settings', async () => {
  // ---------- Settings ----------
  await go('/workforce/settings');
  step('settings', await main(900)); await shot('settings-1440');
  const days = p.getByLabel('Days between exclusion checks');
  await days.fill('31'); await days.press('Enter'); await wait(1200);
  step('settings: change saved', await said());
  await go('/workforce/settings');
  step('settings: value after reload', await p.getByLabel('Days between exclusion checks').inputValue());
  await p.getByLabel('Days between exclusion checks').fill('30'); await p.getByLabel('Days between exclusion checks').press('Enter'); await wait(1200);
  await p.getByRole('button', { name: 'Confirm' }).first().click(); await wait(600);
  await p.getByRole('button', { name: 'Confirm' }).last().click(); await wait(500);
  step('settings: confirm needs a source', await p.getByText('Source is required.').count());
  await p.getByLabel('Source').fill('ZZTEST agency policy binder, page 3'); await p.getByRole('dialog').getByRole('button', { name: 'Confirm' }).click(); await wait(1500);
  step('settings: confirmed', `${await said()} | ${flat(await p.locator('.wf-setting').first().innerText(), 200)}`);
  await p.getByRole('combobox', { name: 'Professional license rule' }).click(); await wait(400);
  await p.locator('.ant-select-item-option', { hasText: 'Block scheduling' }).click(); await wait(1200);
  step('settings: credential rule', await said());
  await p.getByRole('combobox', { name: 'Professional license rule' }).click(); await wait(400);
  await p.locator('.ant-select-item-option', { hasText: /^Warn$/ }).click(); await wait(1200);
  await shot('settings-1440b');
  await phoneCheck('settings');
});

console.log('errors', errs.length ? errs : 'none'); console.log('expected refusals', expected.length ? expected : 'none');
await b.close();
