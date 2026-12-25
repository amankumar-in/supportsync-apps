// Types letter by letter into every kind of box, in every place it can stand, and checks what stands in the box and what is saved.
// The boxes are those of web/boxes. Start the web development server, then:
//   node boxes.mjs                                   all cases against http://localhost:5201
//   BASE=… OUT=file.tsv ONLY=amount,form node boxes.mjs     (words that each case has: kind, place, way of leaving, entry)
// A new fault found by hand becomes a new line in CASES before it is repaired.
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
const { chromium } = createRequire(import.meta.url)('playwright');
const BASE = process.env.BASE ?? 'http://localhost:5201';
const PLACES = ['form', 'watched', 'outside', 'row', 'self', 'dialog'];
const LEAVES = ['Tab', 'Enter', 'click'];

// Steps: ['type', text] letter by letter, ['paste', text], ['clear'], ['leave'] (Tab, then back into the box), ['second'] (the other end of a range).
const t = (text) => [['type', text]];
const paste = (text) => [['paste', text]];
const emptied = (text) => [['type', text], ['leave'], ['clear']];
const corrected = (wrong, right) => [['type', wrong], ['leave'], ['clear'], ['type', right]];
// What is expected: taken(box, saved), refused(box) with nothing saved and the reason shown, or empty().
const taken = (box, saved) => ({ box, saved });
const refused = (box) => ({ box, refused: true });
const empty = { box: /^$/, saved: null };
const exact = (text) => new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`);

const CASES = [];
const add = (kind, name, steps, expect, start) => CASES.push({ kind, name, steps, expect, start });

for (const [kind, normal, box, value] of [['whole', '12', /^12$/, 12], ['decimal', '12.5', /^12\.5$/, 12.5], ['amount', '125', /^125\.00$/, 125], ['percent', '45', /^45$/, 45]]) {
  add(kind, 'a normal value', t(normal), taken(box, value));
  add(kind, 'pasted', paste(normal), taken(box, value));
  add(kind, 'emptied', emptied(normal), empty);
  add(kind, 'a wrong value', t('1o1'), refused(/^1o1$/));
  add(kind, 'a wrong value corrected', corrected('1o1', normal), taken(box, value));
  add(kind, 'comma for the point', t('12,50'), refused(/^12,50$/));
  add(kind, 'comma for the point, corrected', corrected('12,50', normal), taken(box, value));
  add(kind, 'comma for the point, pasted', paste('12,50'), refused(/^(12,50)?$/));
}
add('whole', 'with cents', t('12.50'), refused(/^12\.50$/));
add('decimal', 'with cents', t('12.50'), taken(/^12\.50?$/, 12.5));
add('amount', 'with cents', t('12.50'), taken(/^12\.50$/, 12.5));
add('amount', 'cents under one', t('0.05'), taken(/^0\.05$/, 0.05));
add('percent', 'with cents', t('12.50'), taken(/^12\.50?$/, 12.5));
for (const kind of ['whole', 'decimal']) for (const text of ['1,250', '1250']) add(kind, `thousands ${text}`, t(text), taken(/^1,?250$/, 1250));
for (const text of ['1,250', '1250', '1,250.00']) add('amount', `thousands ${text}`, t(text), taken(/^1,250\.00$/, 1250));
for (const text of ['1,250', '1250']) add('percent', `over the limit ${text}`, t(text), refused(exact(text)));
add('amount', 'pasted with $ and thousands', paste('$1,250.50'), taken(/^1,250\.50$/, 1250.5));
add('decimal', 'pasted with thousands', paste('1,250.5'), taken(/^1,?250\.5$/, 1250.5));
add('amount', 'too many decimals', t('40.005'), refused(/^40\.005$/));
add('amount', 'thousands, then one digit deleted', [['type', '1250'], ['leave'], ['key', 'End'], ['key', 'ArrowLeft'], ['key', 'ArrowLeft'], ['key', 'ArrowLeft'], ['key', 'Backspace']], taken(/^125\.00$/, 125));

// A limit that comes from the data, such as the credit left: what goes over it stays as typed and is not taken (Refund credit, Bill member).
add('left', 'a normal value', t('20'), taken(/^20\.00$/, 20));
add('left', 'more than there is', t('25'), refused(/^25$/));
add('left', 'nothing', t('0'), refused(/^0$/));
add('left', 'more than there is, pasted', paste('25'), refused(/^25$/));
add('left', 'more than there is, corrected', corrected('25', '20'), taken(/^20\.00$/, 20));
add('left', 'nothing, corrected', corrected('0', '0.01'), taken(/^0\.01$/, 0.01));

const day = (d) => (saved) => typeof saved === 'string' && saved.startsWith(d);
add('date', 'a normal value', t('12/20/2026'), taken(/^(12\/20\/2026|Dec 20, 2026)$/, day('2026-12-20')));
add('date', 'digits alone', t('12202026'), taken(/^(12\/20\/2026|Dec 20, 2026)$/, day('2026-12-20')));
add('date', 'pasted', paste('12/20/2026'), taken(/^(12\/20\/2026|Dec 20, 2026)$/, day('2026-12-20')));
add('date', 'emptied', emptied('12/20/2026'), empty);
add('date', 'a wrong value', t('13/45/2026'), refused(/^13\/45\/2026$/));
add('date', 'a day still to come', t('12/30/2030'), refused(/^(12\/30\/2030|Dec 30, 2030)$/));
add('date', 'a wrong value corrected', corrected('13/45/2026', '12/20/2026'), taken(/^(12\/20\/2026|Dec 20, 2026)$/, day('2026-12-20')));
add('date', 'a day still to come, corrected', corrected('12/30/2030', '12/20/2026'), taken(/^(12\/20\/2026|Dec 20, 2026)$/, day('2026-12-20')));

// A box that shows its date with the weekday (New appointment, Reschedule, a task's date) reads its own writing.
const monday = taken(/^(Mon, Dec 28, 2026|12\/28\/2026)$/, day('2026-12-28'));
add('weekday', 'a normal value', t('12/28/2026'), monday);
add('weekday', 'typed as it is shown', t('Mon, Dec 28, 2026'), monday);
add('weekday', 'left, then entered and left again', [['type', '12/28/2026'], ['leave']], monday);
add('weekday', 'another day under the old weekday', [['type', '12/28/2026'], ['leave'], ['clear'], ['type', 'Mon, Dec 29, 2026']], taken(/^(Tue, Dec 29, 2026|Mon, Dec 29, 2026)$/, day('2026-12-29')));
add('weekday', 'pasted', paste('12/28/2026'), monday);
add('weekday', 'a wrong value', t('13/45/2026'), refused(/^13\/45\/2026$/));
add('weekday', 'a day that is over', t('11/02/2026'), refused(/^(11\/02\/2026|Mon, Nov 2, 2026)$/));
add('weekday', 'a wrong value corrected', corrected('13/45/2026', '12/28/2026'), monday);

const at = (iso) => (saved) => typeof saved === 'string' && new Date(saved).getTime() === Date.parse(iso);
const morning = taken(/^(12\/20\/2026|Dec 20, 2026) 9:30 AM$/, at('2026-12-20T17:30:00Z'));
add('datetime', 'a normal value', t('12/20/2026 9:30 AM'), morning);
add('datetime', 'pasted', paste('12/20/2026 9:30 AM'), morning);
add('datetime', 'emptied', emptied('12/20/2026 9:30 AM'), empty);
add('datetime', 'a date without a time', t('12/20/2026'), refused(/^12\/20\/2026$/));
add('datetime', 'a wrong value', t('13/45/2026'), refused(/^13\/45\/2026$/));
add('datetime', 'a time still to come', t('12/30/2030 9:00 AM'), refused(/^(12\/30\/2030 9:00 AM|Dec 30, 2030 9:00 AM)$/));
add('datetime', 'a wrong value corrected', corrected('13/45/2026', '12/20/2026 9:30 AM'), morning);
add('datetime', 'a time still to come, corrected', corrected('12/30/2030 9:00 AM', '12/20/2026 9:30 AM'), morning);

const half = taken(/^9:30 AM$/, day('09:30'));
add('time', 'a normal value', t('9:30 AM'), half);
add('time', 'afternoon without a space', t('2:15pm'), taken(/^2:15 PM$/, day('14:15')));
add('time', 'pasted', paste('9:30 AM'), half);
add('time', 'emptied', emptied('9:30 AM'), empty);
add('time', 'a wrong value', t('25:00'), refused(/^25:00$/));
add('time', 'a wrong value corrected', corrected('25:00', '9:30 AM'), half);

const span = taken(/^(12\/01\/2026|Dec 1, 2026) \| (12\/20\/2026|Dec 20, 2026)$/, (saved) => Array.isArray(saved) && saved[0] === '2026-12-01' && saved[1] === '2026-12-20');
add('range', 'a normal value', [['type', '12/01/2026'], ['second'], ['type', '12/20/2026']], span);
add('range', 'digits alone', [['type', '12012026'], ['second'], ['type', '12202026']], span);
add('range', 'pasted', [['paste', '12/01/2026'], ['second'], ['paste', '12/20/2026']], span);
add('range', 'a wrong value', [['type', '13/45/2026']], refused(/^13\/45\/2026 \| /));
add('range', 'a wrong second end', [['type', '12/01/2026'], ['second'], ['type', '13/45/2026']], refused(/\| 13\/45\/2026$/));

const text = (shown) => taken(exact(shown), shown);
// A number with more digits than its kind has, or a letter in it, keeps every one of them; the server says what is wrong with it.
for (const [kind, normal, shown, pasted, wrongs, kept = wrongs] of [
  ['phone', '8055551234', '(805) 555-1234', '805-555-1234', ['805abc1234', '80555512345'], ['805abc1234', '(805) 555-12345']],
  ['zip', '93401', '93401', '93401', ['93a01']],
  ['ssn', '123456789', '123-45-6789', '123 45 6789', ['12345678x'], ['123-45-678x']]]) {
  add(kind, 'a normal value', t(normal), text(shown));
  add(kind, 'pasted', paste(pasted), text(shown));
  add(kind, 'emptied', emptied(normal), { box: /^$/, saved: (s) => s === '' || s === null });
  wrongs.forEach((w, i) => add(kind, `a wrong value ${w}`, t(w), text(kept[i])));
  add(kind, 'a wrong value corrected', corrected(wrongs[0], normal), text(shown));
}
add('zip', 'nine digits', t('934011234'), text('93401-1234'));

// A box that already holds a value, entered with Tab: what is typed replaces it, and what is taken out stays out. By keyboard, and by the x.
const nothing = { box: /^( \| )?$/, saved: (s) => s === null || s === '' || s === undefined };
for (const [kind, had, next, box, value] of [['whole', 12000, '13000', /^13,?000$/, 13000], ['decimal', 1250.5, '1300.5', /^1,?300\.5$/, 1300.5], ['amount', 10300, '1000.10', /^1,000\.10$/, 1000.1], ['percent', 45, '50', /^50$/, 50],
  ['date', '2026-12-01', '12/20/2026', /^(12\/20\/2026|Dec 20, 2026)$/, day('2026-12-20')], ['datetime', '2026-12-01T17:30:00Z', '12/20/2026 9:30 AM', /^(12\/20\/2026|Dec 20, 2026) 9:30 AM$/, at('2026-12-20T17:30:00Z')], ['time', '08:00', '9:30 AM', /^9:30 AM$/, day('09:30')], ['weekday', '2026-12-28', '12/29/2026', /^(Tue, Dec 29, 2026|12\/29\/2026)$/, day('2026-12-29')],
  ['phone', '8055550000', '8055551234', /^\(805\) 555-1234$/, '(805) 555-1234'], ['zip', '93400', '93401', /^93401$/, '93401'], ['ssn', '111111111', '123456789', /^123-45-6789$/, '123-45-6789']]) {
  add(kind, 'filled: typed over after Tab', [['enter'], ['type', next]], taken(box, value), had);
  // A day picker of the calendar always holds a day, so it has no emptying.
  if (kind === 'weekday') continue;
  for (const key of ['Delete', 'Backspace']) add(kind, `filled: chosen all and ${key}`, [['enter'], ['key', 'Control+a'], ['key', key]], nothing, had);
  if (['date', 'datetime', 'time'].includes(kind)) add(kind, 'filled: emptied by the x', [['x', '.ant-picker-clear']], nothing, had);
}
add('range', 'filled: emptied by the x', [['x', '.ant-picker-clear']], nothing, null);
add('range', 'filled: both ends chosen all and Delete', [['first'], ['clear'], ['second'], ['clear']], nothing, ['2026-12-01', '2026-12-20']);
add('range', 'filled: one end chosen all and Delete', [['first'], ['second'], ['clear']], { box: /^(12\/01\/2026|Dec 1, 2026) \| $/, refused: true }, ['2026-12-01', '2026-12-20']);
add('choice', 'chosen', [['type', 'Bet'], ['key', 'Enter']], { box: /^Beta$/, saved: 'b' });
add('choice', 'filled: emptied by the x', [['x', '.ant-select-clear']], { box: /^$/, saved: (s) => s === null || s === undefined }, 'a');

const only = (process.env.ONLY ?? '').split(',').filter(Boolean);
const wanted = (c) => only.every((o) => [c.kind, c.place, c.leave, c.name].includes(o));
const all = CASES.flatMap((c) => PLACES.flatMap((place) => LEAVES.map((leave) => ({ ...c, place, leave })))).filter(wanted);

let pasting = Promise.resolve();
async function run(page, c) {
  await page.evaluate(([p, k, s]) => window.show(p, k, s), [c.place, c.kind, c.start ?? (c.kind === 'range' && c.name === 'filled: emptied by the x' ? ['2026-12-01', '2026-12-20'] : undefined)]);
  const inputs = c.kind === 'range' ? page.locator('.ant-picker-range input') : page.locator(c.kind === 'choice' ? '.ant-select input, input.ant-select-input' : c.kind === 'time' ? '.ant-picker input' : '[aria-label="box"]:is(input), [aria-label="box"] input').first();
  await inputs.first().waitFor({ state: c.kind === 'choice' ? 'attached' : 'visible' });
  let box = inputs.first();
  const pause = (ms = 60) => page.waitForTimeout(ms);
  if (c.start === undefined && !c.name.startsWith('filled:')) { await (c.kind === 'choice' ? page.locator('.ant-select') : box).click(); await pause(); }
  for (const [step, value] of c.steps) {
    if (step === 'type') await box.pressSequentially(value, { delay: 5 });
    // The pages share one clipboard, so one pastes at a time.
    else if (step === 'paste') await (pasting = pasting.then(async () => { await page.evaluate((v) => navigator.clipboard.writeText(v), value); await page.keyboard.press('Control+V'); }));
    else if (step === 'key') await page.keyboard.press(value);
    // Into the box as a keyboard user comes: from the next field, backwards.
    else if (step === 'enter') {
      await page.locator('[aria-label="next"]').click({ force: true });
      // The x of a picker stands between: it is passed over, as with a second press of the key.
      for (let i = 0; i < 3; i++) { await page.keyboard.press('Shift+Tab'); await pause(100); if (await page.evaluate(() => document.activeElement?.tagName === 'INPUT')) break; }
      await pause(100);
    }
    else if (step === 'x') { await box.hover({ force: true }); await page.locator(value).first().click({ force: true }); await pause(150); }
    else if (step === 'clear') { await box.press('Control+a'); await box.press('Backspace'); }
    else if (step === 'leave') { await page.keyboard.press('Tab'); await pause(150); await box.click(); await pause(); }
    else if (step === 'first') { await box.click(); await pause(150); }
    else if (step === 'second') { box = inputs.nth(1); await box.click(); await pause(); }
    await pause();
  }
  if (c.leave === 'click') { const away = c.place === 'dialog' ? page.locator('.ant-modal-title') : page.locator('h1'); await away.click({ force: true }); } else await page.keyboard.press(c.leave);
  await pause(250);
  // A range is left when both of its ends are.
  if (c.kind === 'range' && c.leave !== 'click') { await page.locator('[aria-label="next"]').click({ force: true }); await pause(150); }
  // A calendar that stays open over the button is closed the way a person closes it: by pressing beside it.
  if (await page.locator('.ant-picker-dropdown:not(.ant-picker-dropdown-hidden), .ant-select-dropdown:not(.ant-select-dropdown-hidden)').count()) { await page.locator(c.place === 'dialog' ? '.ant-modal-title' : 'h1').click({ force: true }); await pause(150); }
  // With nothing to save beside it, Enter leaves somebody in the box, which writes itself out only when it is left.
  if (c.place === 'self' && c.leave === 'Enter' && c.kind !== 'choice') { await page.locator('[aria-label="next"]').click({ force: true }); await pause(150); }
  if (c.place !== 'self') { await page.locator('#save').click(); await pause(200); }
  const shown = c.kind === 'choice' ? (await page.locator('.ant-select-content-has-value, .ant-select-selection-item').allInnerTexts()).join('') : c.kind === 'range' ? (await inputs.evaluateAll((list) => list.map((i) => i.value))).join(' | ') : await inputs.first().inputValue();
  const said = await page.locator('.ss-number-wrong, .ss-date-told, .ant-form-item-explain-error').allInnerTexts();
  const saved = await page.evaluate(() => window.saved);
  const last = saved.length ? saved[saved.length - 1] : undefined;
  const wrong = [];
  if (!c.expect.box.test(shown)) wrong.push(`box shows "${shown}"`);
  if (c.expect.refused) {
    if (last !== undefined && last !== null) wrong.push(`saved ${JSON.stringify(last)}`);
    if (!said.length) wrong.push('no reason shown');
  } else {
    const want = c.expect.saved; const good = typeof want === 'function' ? want(last) : want === null ? last === null || (c.place === 'self' && last === undefined) : last === want;
    if (!good) wrong.push(`saved ${JSON.stringify(last)}`);
    if (said.length) wrong.push(`says "${said[0]}"`);
  }
  return wrong.join('; ');
}

const browser = await chromium.launch();
const rows = []; let next = 0;
await Promise.all(Array.from({ length: Number(process.env.PAGES ?? 4) }, async () => {
  const context = await browser.newContext({ timezoneId: 'America/Los_Angeles', locale: 'en-US', permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await context.newPage(); page.setDefaultTimeout(8000);
  const open = async () => { await page.goto(`${BASE}/boxes/index.html`); await page.waitForFunction(() => typeof window.show === 'function'); };
  await open();
  while (next < all.length) {
    const n = next++; const c = all[n];
    let wrong; try { wrong = await run(page, c); } catch (e) { wrong = `could not: ${String(e.message).split('\n')[0]}`; await open(); }
    rows[n] = [c.kind, c.name, c.place, c.leave, wrong ? 'fail' : 'pass', wrong].join('\t');
  }
  await context.close();
}));
await browser.close();
const failed = rows.filter((r) => r.split('\t')[4] === 'fail');
writeFileSync(process.env.OUT ?? 'boxes.tsv', `kind\tentry\tplace\tleft by\tresult\twhat is wrong\n${rows.join('\n')}\n`);
console.log(`${rows.length - failed.length} of ${rows.length} pass`);
process.exitCode = failed.length ? 1 : 0;
