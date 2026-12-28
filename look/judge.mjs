// Shows every page that looks different to somebody who has never seen this project, in a row of real apps, and writes down what they say.
//   node look/judge.mjs <pictures of the camera> <folder of real screens> <folder of the record>       leaves 0 when every page may go online, 1 when one may not, 2 when nobody could be asked
// The person who looks knows neither whose page it is nor why it is asked. They get the question in judge.md and the pictures under neutral names, in another order each time.
// A page passes when two of them, each alone, would put it in front of customers as it is. When they also turn down half of the real apps, their mood is not a measure, and another one is asked.
// Every page that changed gets its answer in one run, all at the same time. Whoever finds no room on this computer or at the account waits and is asked again, so none is left out.
// What was refused stays refused, and what passed stays passed: nearly the same picture gets the same answer and is not asked about again. Many small changes count together, from the last picture that was looked at.
import { createRequire } from 'node:module';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { print, apart } from './compare.mjs';
const { chromium } = createRequire(process.env.PLAYWRIGHT_FROM ?? import.meta.url)('playwright');

const [shots, real, record] = process.argv.slice(2); const MODEL = 'claude-opus-5-6'; const ASK = fs.readFileSync(new URL('./judge.md', import.meta.url), 'utf8');
// Several computers share the pages. A part that is missing would be a page nobody looked at.
const lists = fs.readdirSync(shots).filter((f) => /^seen-\d+-of-\d+\.json$/.test(f)); if (!lists.length || lists.length !== Number(/of-(\d+)/.exec(lists[0])[1])) throw new Error(`Only ${lists.length} parts of the pictures arrived.`);
const seen = lists.flatMap((f) => JSON.parse(fs.readFileSync(path.join(shots, f), 'utf8'))); const book = path.join(record, 'record.json'); const said = fs.existsSync(book) ? JSON.parse(fs.readFileSync(book, 'utf8')) : { refused: [], last: {} }; said.passed ??= [];
/** Written after every answer, so that a run that is cut off loses none. */
const keep = () => { fs.mkdirSync(record, { recursive: true }); said.refused = said.refused.slice(-600); said.passed = said.passed.slice(-1200); fs.writeFileSync(`${book}.new`, JSON.stringify(said)); fs.renameSync(`${book}.new`, book); };
const browser = await chromium.launch({ channel: process.env.BROWSER }); const tab = await browser.newPage(); const shuffle = (a) => a.map((x) => [Math.random(), x]).sort((x, y) => x[0] - y[0]).map((x) => x[1]);
/** Each picture is made smaller once, however many people look at it. */
const small = new Map(); const resize = async (file, width, to) => { const id = `${width} ${file}`; if (!small.has(id)) small.set(id, shrink(file, width)); fs.writeFileSync(to, await small.get(id)); };
const shrink = async (file, width) => Buffer.from(await tab.evaluate(async ([s, type, w]) => {
  const i = new Image(); i.src = `data:${type};base64,${s}`; await i.decode(); const h = Math.round((i.height * w) / i.width); const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(i, 0, 0, w, h); return c.toDataURL('image/png').split(',')[1];
}, [fs.readFileSync(file).toString('base64'), file.endsWith('.webp') ? 'image/webp' : 'image/png', width]), 'base64');

const SHAPE = { type: 'object', required: ['pictures'], properties: { pictures: { type: 'array', items: { type: 'object', required: ['picture', 'proud', 'why'], properties: { picture: { type: 'string' }, proud: { type: 'boolean' }, why: { type: 'string' } } } } } };
/** One fresh pair of eyes: an empty folder with the pictures, no project files, no settings, no memory, and only the right to open a picture. */
const once = (folder, question) => new Promise((done, fail) => {
  const p = spawn('claude', ['-p', '--safe-mode', '--restricted', '--strict-mcp-config', '--no-session-persistence', '--model', MODEL, '--tools', 'Read', '--allowedTools', 'Read', '--system-prompt', 'You look at pictures of software and say how they look and feel.', '--output-format', 'json', '--json-schema', JSON.stringify(SHAPE)], { cwd: folder, timeout: 480_000, stdio: ['pipe', 'pipe', 'pipe'] }); looking.add(p); most = Math.max(most, looking.size); p.stdin.on('error', () => {});
  let out = '', err = ''; p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { err += d; }); p.on('error', (e) => { looking.delete(p); fail(e); }); p.stdin.end(question);
  p.on('close', () => { looking.delete(p); try { const r = JSON.parse(out); if (r.is_error || !r.structured_output) throw new Error(String(r.result ?? 'no answer').slice(0, 200)); done(r.structured_output.pictures); } catch (e) { fail(new Error(`${e.message} ${err.slice(0, 200)}`)); } });
});
// Everybody looks at the same time, as far as there is memory: the system says how much of it is free, and those who started a moment ago have not taken theirs yet.
const looking = new Set(); let most = 0; let started = []; let heard = Date.now(); let answers = 0; let over = null; const ONE = 200e6, SPARE = 0.12 * os.totalmem(); const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let read = [0, 0]; const free = () => { if (Date.now() - read[0] > 300) read = [Date.now(), unused()]; return read[1]; };
const unused = () => { try { return process.platform === 'darwin' ? (Number(execFileSync('sysctl', ['-n', 'kern.memorystatus_level'], { encoding: 'utf8' })) / 100) * os.totalmem() : Number(/MemAvailable:\s+(\d+)/.exec(fs.readFileSync('/proc/meminfo', 'utf8'))[1]) * 1024; } catch { return os.freemem(); } };
const room = () => { started = started.filter((t) => Date.now() - t < 5000); return !looking.size || free() - started.length * ONE > SPARE + ONE; };
process.on('exit', () => { for (const p of looking) p.kill(); }); for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => process.exit(2)); const parent = process.ppid; setInterval(() => { if (process.ppid !== parent) process.exit(2); }, 2000).unref();
/** Asks until there is an answer. Only when nobody has answered anything for ten minutes, or nobody is signed in, is it given up for all. */
const look = async (folder, question) => {
  for (let i = 0; ; i++) {
    while (!over && !room()) await wait(300 + Math.random() * 400); if (over) throw new Error(over); started.push(Date.now());
    try { const answer = await once(folder, question); heard = Date.now(); answers++; return answer; } catch (e) { if ((!answers && i > 0 && /log ?in|not signed in|authenticat|ENOENT/i.test(e.message)) || Date.now() - heard > 600_000) over ??= `Nobody could be asked: ${e.message}`; }
    if (!over) await wait(Math.min(20_000, 3000 * 2 ** i) * (0.5 + Math.random()));
  }
};
const others = (kind, size) => { const list = (k) => (fs.existsSync(path.join(real, k)) ? fs.readdirSync(path.join(real, k)).filter((f) => f.includes(size === 'phone' ? '_phone.' : '_desktop.')).map((f) => path.join(real, k, f)) : []); const own = shuffle(list(kind)); return [...own, ...shuffle(list('plain-list'))].slice(0, Math.max(3, Math.min(4, own.length))); };
/** How many of the real apps passed: the measure of whoever looked. */
const known = { yes: 0, all: 0 };
const ask = async (x) => {
  for (let i = 0; i < 3; i++) {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'pictures-')); let answer; const ours = path.join(shots, x.file); const row = shuffle([ours, ...others(x.kind, x.size)]); const name = (n) => `${'abcdefgh'[n]}.png`;
    try { for (const [n, file] of row.entries()) await resize(file, x.size === 'phone' ? 780 : 1440, path.join(folder, name(n)));
    const what = x.what + (x.size === 'phone' ? ', on a phone' : '') + (x.view > 1 ? ' (one of them is scrolled down)' : '');
    answer = await look(folder, ASK.replace('{{WHAT}}', what).replace('{{FILES}}', row.map((_, n) => name(n)).join(', '))); } finally { fs.rmSync(folder, { recursive: true, force: true }); } const of = (n) => answer.find((a) => path.basename(a.picture) === name(n));
    if (row.some((_, n) => !of(n))) continue; const good = row.filter((f, n) => f !== ours && of(n).proud).length; if (good * 2 <= row.length - 1) continue; known.yes += good; known.all += row.length - 1; return of(row.indexOf(ours));
  }
  throw new Error('Nobody could be asked: three answers in a row were no measure.');
};

const result = []; const open = []; const jobs = [];
for (const x of seen) {
  const key = `${x.who} ${x.page} ${x.size} ${x.view}`; if (x.broken) { result.push({ ...x, ok: false, why: 'The page did not open for the camera.' }); continue; } if (!x.part) continue;
  const now = await print(tab, fs.readFileSync(path.join(shots, x.file))); const last = said.last[key]; if (!x.changed && (!last || apart(last, now) < 0.03)) { said.last[key] ??= now; continue; }
  const again = said.refused.find((r) => r.key === key && apart(r.print, now) < 0.004); if (again) { result.push({ ...x, ok: false, why: `${again.why} (Said on ${again.at.slice(0, 10)}; the page still looks the same.)` }); continue; }
  const before = said.passed.findLast((r) => r.key === key && apart(r.print, now) < 0.004); if (before) { result.push({ ...x, ok: true, why: `${before.why} (Said on ${before.at.slice(0, 10)}; the page still looks the same.)` }); said.last[key] = before.print; continue; }
  jobs.push({ ...x, key, now });
}
keep(); const from = Date.now();
await Promise.all(jobs.map(async (x) => {
  const two = await Promise.allSettled([ask(x), ask(x)]); const told = two.filter((y) => y.status === 'fulfilled').map((y) => y.value); const a = told.find((y) => !y.proud) ?? told[1];
  if (!a) { open.push({ ...x, why: two.find((y) => y.reason).reason.message }); return; }
  result.push({ ...x, ok: a.proud, why: a.why }); const word = { key: x.key, print: x.now, why: a.why, at: new Date().toISOString() }; if (a.proud) { said.last[x.key] = x.now; said.passed.push(word); } else said.refused.push(word); keep();
})); await browser.close(); const took = Math.round((Date.now() - from) / 1000);

const name = (x) => `${x.page.replace('first:', 'a record of ')}${x.who === 'admin' ? '' : ` (${x.who.replace('_', ' ')})`}, ${x.size}${x.view > 1 ? `, screen ${x.view}` : ''}`; const bad = result.filter((x) => !x.ok); const good = result.filter((x) => x.ok).map((x) => `- ${name(x)}: ${x.why}`);
const lines = open.length && !bad.length ? ['**Nobody could look at some pages, so nothing goes online.** What the others got is on record: run it again and only these are asked about.'] : bad.length ? ['**Not good enough to go online.** Somebody who does not know the project saw these pages beside real apps:', '', ...bad.map((x) => `- **${name(x)}**: ${x.why}`)]
  : [result.length ? `**Looks good.** ${result.length} changed views passed beside real apps.` : '**Nothing looks different on the pages the camera opened.**', '', ...good];
if (good.length && (bad.length || open.length)) lines.push('', `**These ${good.length} passed,** and are not asked about again while they look the same:`, ...good);
if (open.length) lines.push('', '**Nobody could be asked about:**', ...open.map((x) => `- ${name(x)}: ${x.why}`));
// Pages that the change reaches and the camera does not open. They are told by name, so that nobody takes silence for a yes.
const away = path.join(shots, 'unseen.json'); const unseen = fs.existsSync(away) ? JSON.parse(fs.readFileSync(away, 'utf8')) : []; if (unseen.length) lines.push('', `**Not looked at:** ${unseen.slice(0, 12).map((x) => `\`${x}\``).join(', ')}${unseen.length > 12 ? ` and ${unseen.length - 12} more` : ''}. This change reaches ${unseen.length === 1 ? 'this page, and' : 'these pages, and'} the camera does not open ${unseen.length === 1 ? 'it' : 'them'}. Look at ${unseen.length === 1 ? 'it' : 'them'} yourself.`);
if (known.all) lines.push('', `Of the real apps beside them, ${known.yes} of ${known.all} passed. ${jobs.length} views were looked at in ${took} seconds, by up to ${most} people at the same time.`);
fs.writeFileSync(path.join(shots, 'answer.md'), `${lines.join('\n')}\n`); console.log(lines.join('\n')); process.exit(bad.length ? 1 : open.length ? 2 : 0);
