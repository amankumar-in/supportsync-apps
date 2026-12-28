// One file says what the look is made of: src/styles/design.css (colors, fonts, eight type sizes, spaces, corners, shadows, layers, movement, columns,
// cards and the parts every page uses). This check refuses any of these written anywhere else. What was typed before the rule is counted per file in
// style-baseline.json: a count may only go down, and a new file starts at zero. After moving a screen run `npm run style:lower`, which writes the lower
// counts and never a higher one.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('..', import.meta.url)); const file = path.join(root, 'scripts/style-baseline.json');
const DESIGN = 'src/styles/design.css';
const SIZES = [12, 13, 14, 16, 20, 26, 30, 44]; // tag, small, body, section, lead, title, greeting, hero
const BREAKS = [600, 601, 900, 901, 1220, 1221]; // phone, tablet upright, tablet sideways
const PART = /\.ant-(btn|input|input-number|select|picker|table|tabs|tag|modal|drawer|alert|empty|card|pagination|form-item|segmented|switch|checkbox|radio)(?![\w])[-\w]*(:[-\w]+(\([^()]*\))?|\.[-\w]+|\[[^\]]*\])*$/;
const LOOK = /^(color|background(-color)?|border(-[a-z]+)?|font-size|font-weight|box-shadow|(min-|max-)?height|padding(-[a-z-]+)?)$/;
const CSS = /\.css$/;
const match = (find) => ({ in: CSS, count: (text) => (text.match(find) ?? []).length });
/** Every `selector { declarations }` of a style sheet. */
const rules = (text) => [...text.replace(/@(media|supports|keyframes|container)[^{]*\{/g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => ({
  subjects: selector.trim().split(/,(?![^()]*\))/).map((x) => x.trim()),
  declared: body.split(';').map((d) => d.slice(0, d.indexOf(':')).trim()).filter(Boolean),
}));
/** Declarations of a property whose value is typed: it has a number of its own, not only names. */
const typed = (property, number) => ({ in: CSS, count: (text) => [...text.matchAll(new RegExp(`(?<![-\\w])(?:${property})\\s*:([^;{}]+)`, 'g'))].filter(([, value]) => number.test(value.replace(/var\([^()]*\)/g, ''))).length });

// `own`: design.css is where this is defined, so it is not counted there.
const RULES = {
  color: { in: /\.(css|tsx?)$/, count: (text) => (text.match(/#[0-9a-fA-F]{3,8}\b(?=[\s;,)'"`]|$)|\brgba?\(\s*\d/g) ?? []).length, use: 'a color name from styles/design.css: var(--ss-…) or var(--ant-color-…)' },
  size: { ...match(/(?<![-\w])font(?:-size)?:[^;{}]*?\b\d*\.?\d+(?:px|rem|pt)\b/g), use: 'var(--ss-text-tag, -small, -body, -section, -lead, -title, -greeting or -hero)' },
  typeScale: { in: CSS, only: DESIGN, count: (text) => [...text.matchAll(/--ss-text-[\w-]+\s*:\s*(\d*\.?\d+)px/g)].filter(([, n]) => !SIZES.includes(Number(n))).length, use: `one of the eight type sizes (${SIZES.join(', ')} px)` },
  family: { in: /\.(css|tsx?)$/, count: (text) => (text.match(/(?<![-\w])font-family\s*:(?!\s*(?:var\(|inherit))|\bfontFamily\s*:\s*['"`]/g) ?? []).length, use: 'var(--ss-font)' },
  weight: { ...typed('font-weight', /\d/), use: 'var(--ss-weight-plain, -medium, -strong or -bold)' },
  corner: { ...typed('border(?:-[a-z]+){0,2}-radius', /[1-9]\d*(px|rem)/), use: 'var(--ss-radius, -radius-card, -radius-pill, -radius-mark, -radius-tight, -radius-box or -radius-panel)' },
  space: { ...typed('(?:row-|column-)?gap|padding(?:-[a-z-]+)?|margin(?:-[a-z-]+)?', /[1-9]\d*(px|rem)/), use: 'var(--ss-2, -4, -8, -12, -16, -20, -24, -32 or -48)' },
  shadow: { ...typed('box-shadow', /\d(px)?\s+-?\d/), use: 'var(--ss-shadow, -shadow-card or -shadow-lift)' },
  layer: { ...typed('z-index', /\d/), use: 'var(--ss-layer-…)' },
  motion: { ...typed('transition(?:-duration)?|animation(?:-duration)?', /\d(ms|s)\b/), use: 'var(--ss-motion-quick, -motion or -motion-slow)' },
  width: { ...match(/(?<![-\w])(?:min-|max-)?width:\s*(?:min\(|max\()?\d{3,}px/g), own: true, use: 'the page frame (ui/Page.tsx) or var(--ss-w-…) from styles/design.css' },
  columns: { ...match(/(?<![-\w])grid-template-columns\s*:(?!\s*var\(--ss-cols-)/g), own: true, use: 'var(--ss-cols-…) from styles/design.css or a layout word (l-one, l-two)' },
  screen: { in: CSS, raw: true, count: (text) => [...text.matchAll(/@media[^{]*/g)].flatMap(([q]) => [...q.matchAll(/(?:min|max)-width:\s*(\d+)px/g)]).filter(([, n]) => !BREAKS.includes(Number(n))).length, use: 'the screen sizes 600, 900 and 1220 px' },
  name: { in: CSS, own: true, count: (text) => (text.match(/--ss-[\w-]+\s*:/g) ?? []).length, use: 'styles/design.css, where names are given their values' },
  part: { in: CSS, own: true, count: (text) => rules(text).filter((r) => r.subjects.some((x) => PART.test(x)) && r.declared.some((d) => LOOK.test(d))).length, use: 'the shared part as it is; a change of its look belongs in styles/design.css' },
  card: { in: CSS, own: true, count: (text) => rules(text).filter((r) => r.subjects.some((x) => /\.[-\w]*card[-\w]*(?![^\s>+~]*[\s>+~])/.test(x)) && r.declared.some((d) => /^(border(-radius)?|box-shadow|background)$/.test(d))).length, use: 'a card of styles/design.css' },
  capitals: { ...match(/text-transform:\s*uppercase/g), use: 'sentence case' },
};
const files = (dir) => readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(`${dir}/${e.name}`) : [`${dir}/${e.name}`]));
// A screen may keep a style of its own where a shared value makes it worse, or where it truly needs one: the line says so and why,
// `/* own: the dose grid needs 11 px to fit a week */`. Such a line is not counted; a line without the mark and a reason still is.
// The mark never excuses a type size in design.css: the steps there stay eight.
const OWN = /\/\*\s*own:\s*[^*\s][^*]{7,}\*\//;
let marked = 0;
const unmarked = (text) => text.split('\n').map((line) => (OWN.test(line) ? (marked += 1, '') : line)).join('\n');
const now = {};
for (const name of files('src')) {
  if (!/\.(css|tsx?)$/.test(name)) continue;
  const whole = readFileSync(path.join(root, name), 'utf8');
  const raw = unmarked(whole).replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '');
  let text = raw.replace(/@media[^{]*\{/g, '@media{');
  for (const [rule, r] of Object.entries(RULES)) {
    if (!r.in.test(name) || (r.only && r.only !== name) || (r.own && name === DESIGN)) continue;
    // In design.css the lines that give a name its value are the definitions themselves.
    const look = name === DESIGN && rule !== 'typeScale' ? text.replace(/--ss-[\w-]+\s*:\s*(?:url\("[^"]*"\)|[^;{}])+;?/g, '') : text;
    const n = r.count(rule === 'typeScale' ? whole : r.raw ? raw : look); if (n) (now[name] ??= {})[rule] = n;
  }
}
const before = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
if (process.argv.includes('--lower') || !before) {
  const next = {};
  for (const [name, counts] of Object.entries(now)) for (const [rule, n] of Object.entries(counts)) { const was = before ? before[name]?.[rule] ?? 0 : n; if (Math.min(was, n)) (next[name] ??= {})[rule] = Math.min(was, n); }
  writeFileSync(file, `${JSON.stringify(next, null, 1)}\n`);
}
const allowed = JSON.parse(readFileSync(file, 'utf8')); let bad = 0; const sum = {};
for (const [name, counts] of Object.entries(now)) for (const [rule, n] of Object.entries(counts)) {
  sum[rule] = (sum[rule] ?? 0) + n; const was = allowed[name]?.[rule] ?? 0;
  if (n > was) { bad += 1; console.error(`${name}: ${n - was} new hand-typed ${rule}${n - was === 1 ? '' : 's'}. Use ${RULES[rule].use}. If this screen needs its own, say why on the same line: /* own: … */.`); }
}
// A name that nobody defined drops the color or size without a word, in dark mode too.
const whole = files('src').filter((n) => /\.(css|tsx?)$/.test(n)).map((n) => [n, readFileSync(path.join(root, n), 'utf8')]);
const made = new Set(whole.flatMap(([, text]) => [...text.matchAll(/(--ss-[\w-]+)['"]?\s*[:,]/g)].filter((m) => !/var\(\s*$/.test(text.slice(0, m.index).slice(-6))).map((m) => m[1])));
for (const [name, text] of whole) for (const [, used] of text.matchAll(/var\(\s*(--ss-[\w]+(?:-[\w]+)*)\s*[,)]/g)) if (!made.has(used)) { bad += 1; console.error(`${name}: ${used} is defined nowhere. The names are in src/styles/design.css.`); }
if (bad) process.exit(1);
console.log(`Style check passed. Still typed by hand: ${Object.entries(sum).map(([k, n]) => `${k} ${n}`).join(', ')}. Lines marked as a screen's own: ${marked}.`);
