// The shared date field, walked by the table of how a day gets in or stays out. Each row is named by its number, so a failing row names itself.
// Fields that save by themselves (the due date in the task list and in the task panel) and a field of a form (an organization's next follow-up in its Edit drawer), with a mouse and by finger.
// It reads what the server holds, and again after a reload. It adds tasks and organizations named ZZTEST. Run: BASE=http://localhost:5183 API=http://localhost:4310 STATE=<signed-in browser state> node date-field.mjs
import { chromium } from 'playwright';
const BASE = process.env.BASE ?? 'http://localhost:5173'; const API = process.env.API ?? 'http://localhost:4000';
const browser = await chromium.launch(); let bad = 0;
const NAME = `ZZTEST date field ${Date.now()}`; const START = '2027-02-10';
const today = new Date(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(new Date()) + 'T00:00:00Z');
const nearest = (m, d) => [-1, 0, 1].map((n) => new Date(Date.UTC(today.getUTCFullYear() + n, m - 1, d))).sort((a, b) => Math.abs(a - today) - Math.abs(b - today))[0].toISOString().slice(0, 10);

async function walk(size, kind) {
  const phone = size === 'phone';
  const context = await browser.newContext({ storageState: process.env.STATE, viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 1000 }, hasTouch: phone, isMobile: phone, timezoneId: 'America/Los_Angeles' });
  const page = await context.newPage(); page.setDefaultTimeout(15000);
  const send = async (method, url, data) => { const r = await context.request.fetch(API + url, { method, data, headers: { origin: BASE } }); if (!r.ok()) throw new Error(`${method} ${url} ${r.status()} ${await r.text()}`); return r.json(); };
  const object = kind === 'form' ? 'organization' : 'task'; const key = kind === 'form' ? 'next_follow_up' : 'due_date'; const title = `${NAME} ${size} ${kind}`;
  const made = await send('POST', `/api/o/${object}`, { ...(kind === 'form' ? { name: title } : { subject: title }), [key]: START });
  const id = made.id ?? made.record?.id; const url = `/api/o/${object}/${id}`;
  const stored = async () => { const r = await send('GET', url); return (r.record ?? r)[key] ?? null; };
  let sent = 0; page.on('request', (r) => { if (r.method() === 'PATCH' && r.url().endsWith(url)) sent++; });
  const press = (l) => (phone ? l.tap() : l.click());
  const drawer = () => page.locator('.ant-drawer:visible');
  const box = () => (kind === 'list' ? page.getByRole('textbox', { name: `Due date for ${title}` }) : drawer().getByRole('textbox', { name: kind === 'form' ? /Next follow-up/ : /^Due( date)?$/ }).first());
  const open = async () => {
    await page.goto(kind === 'list' ? `${BASE}/tasks` : `${BASE}/o/${object}/${id}`);
    if (kind === 'form') await press(page.getByRole('button', { name: /^Edit/ }).first());
    await box().waitFor();
  };
  const away = async () => { if (phone) await page.touchscreen.tap(4, 300); else await page.mouse.click(kind === 'list' ? 720 : 1100, kind === 'panel' ? 35 : 20); };
  const type = async (text) => { await press(box()); await box().press('ControlOrMeta+A'); if (text) await box().pressSequentially(text, { delay: 10 }); else await box().press('Backspace'); };
  const calendar = async () => { await press(box()); if (phone) await press(box().locator('xpath=..').getByRole('button', { name: 'Open calendar' })); };
  const day = () => page.locator('.ant-picker-dropdown:visible .ant-picker-cell[title="2027-02-17"]');
  const messages = () => page.locator('.ss-date-told:visible').allInnerTexts();
  const list = kind !== 'form'; const cross = () => box().locator('xpath=..').locator('.ant-picker-clear');
  const rows = [
    ['1 typed, Enter', async () => { await type('03/17/2027'); await box().press('Enter'); }, '2027-03-17'],
    ['2 typed, Tab', async () => { await type('03/18/2027'); await box().press('Tab'); }, '2027-03-18'],
    ['3 typed, click elsewhere', async () => { await type('03/19/2027'); await away(); }, '2027-03-19'],
    ['4 typed without a year', async () => { await type('3/14'); await box().press('Tab'); }, nearest(3, 14)],
    ['5 words', async () => { await type('abc'); await box().press('Tab'); }, START, { told: true }],
    ['7 a day chosen', async () => { await calendar(); await press(day()); }, '2027-02-17'],
    ['8 typed, then a day chosen', async () => { await calendar(); await box().press('ControlOrMeta+A'); await box().pressSequentially('04/0'); await press(day()); }, '2027-02-17'],
    ...(list || phone ? [] : [
      ['11 cross', async () => { await box().hover(); await cross().click(); }, null],
      ['12 typed, then cross', async () => { await type('03/17/2027'); await box().hover(); await cross().click(); await away(); }, null],
    ]),
    ['22 typed, then the month arrow, leave', async () => { await calendar(); await box().press('ControlOrMeta+A'); await box().pressSequentially('03/20/2027'); await press(page.locator('.ant-picker-dropdown:visible .ant-picker-header-next-btn').first()); await away(); }, '2027-03-20'],
    ['22 typed, then the year, leave', async () => { await calendar(); await box().press('ControlOrMeta+A'); await box().pressSequentially('03/21/2027'); await press(page.locator('.ant-picker-dropdown:visible .ant-picker-year-btn').first()); await away(); }, '2027-03-21'],
    ['22 typed, then an empty part of the calendar, leave', async () => { await calendar(); await box().press('ControlOrMeta+A'); await box().pressSequentially('03/22/2027'); await press(page.locator('.ant-picker-dropdown:visible thead').first()); await away(); }, '2027-03-22'],
    ['22 emptied, Escape', async () => { await type(''); await box().press('Escape'); await away(); }, START],
    ['13 emptied, Tab', async () => { await type(''); await box().press('Tab'); }, kind === 'list' ? START : null, kind === 'list' ? { told: true } : {}],
    ['15 typed, Escape, leave', async () => { await type('03/17/2027'); await box().press('Escape'); await away(); }, START],
    ['16 passed over', async () => { await press(box()); await box().press('Tab'); await calendar(); await away(); }, START],
    ...(phone ? [] : [['17 pointer rests on a day, Tab', async () => { await calendar(); await day().hover(); await page.waitForTimeout(400); await box().press('Tab'); }, START]]),
    ['23 half a date', async () => { await type('12/3'); await away(); }, list ? nearest(12, 3) : nearest(12, 3)],
    ['23 half a date, no day', async () => { await type('12/'); await away(); }, START, { told: true }],
    ...(list ? [
      ['20 slow answer', async () => { await page.route(`**${url}`, async (r) => { if (r.request().method() === 'PATCH') await new Promise((done) => setTimeout(done, 2500)); await r.continue(); }); await calendar(); await press(day()); await away(); await page.waitForTimeout(900); const now = await box().inputValue(); if (!/Feb 17/.test(now)) throw new Error(`while waiting the field shows “${now}”`); await page.waitForTimeout(2500); }, '2027-02-17'],
      ['21 refused', async () => { await page.route(`**${url}`, (r) => (r.request().method() === 'PATCH' ? r.fulfill({ status: 422, contentType: 'application/json', body: '{"message":"Refused by the test"}' }) : r.continue())); await calendar(); await press(day()); await away(); }, START, { tried: true }],
    ] : []),
  ];
  // The task list on a phone has no calendar button (styles/tasks.css), so a day cannot be tapped there: the rows that need the calendar are walked in the panel.
  const needs = (name) => phone && kind === 'list' && /^(7|8|16|20|21) |month arrow|the year,|empty part/.test(name);
  for (const [name, act, want, is = {}] of rows) {
    if (needs(name)) { console.log('skip ', `${size} task list ${name}`); continue; }
    const label = `${size} ${{ list: 'task list', panel: 'task panel', form: 'in a form' }[kind]} ${name}`;
    try {
      await page.unrouteAll({ behavior: 'ignoreErrors' }); await send('PATCH', url, { [key]: START }); await open(); sent = 0;
      await act(); await page.waitForTimeout(900);
      const told = await messages();
      if (kind === 'form' && !told.length) { const save = page.locator('.ant-drawer:visible').getByRole('button', { name: /^(Save|Add )/ }); await press(save); await page.waitForTimeout(1200); }
      const shown = await box().inputValue().catch(() => ''); const after = await stored(); await page.unrouteAll({ behavior: 'ignoreErrors' }); await page.reload(); await page.waitForTimeout(700); const again = await stored();
      const wrong = [];
      if (after !== want || again !== want) wrong.push(`stored ${after}, after reload ${again}, expected ${want}`);
      if (is.told && !told.length) wrong.push('no message');
      if (list && sent !== (is.tried || want !== START ? 1 : 0) && !(want === null && sent === 1)) wrong.push(`${sent} saves`);
      if (list && want === START && !is.told && !/Feb 10/.test(shown)) wrong.push(`shows “${shown}”`);
      if (wrong.length) bad++; console.log(wrong.length ? 'WRONG' : 'ok   ', label, wrong.join('; '));
    } catch (e) { bad++; console.log('FAILED', label, e.message.split('\n')[0].slice(0, 160)); await page.screenshot({ path: `/tmp/date-${label.replace(/\W+/g, '-')}.png` }).catch(() => {}); }
  }
  await context.close();
}
const only = process.env.ONLY?.split(' ');
for (const [size, kind] of [['desktop', 'list'], ['desktop', 'panel'], ['desktop', 'form'], ['phone', 'list'], ['phone', 'panel'], ['phone', 'form']]) if (!only || (only[0] === size && only[1] === kind)) await walk(size, kind);
await browser.close(); console.log(bad ? `${bad} rows wrong` : 'all rows right'); process.exit(bad ? 1 : 0);
