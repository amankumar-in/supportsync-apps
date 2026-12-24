// Stops new hand-typed sizes, colors and widths. Sizes and colors have names in src/styles/tokens.css and theme.ts; a screen uses
// those. What was typed before this rule is counted per file in style-baseline.json: a count may only go down, and a new file starts
// at zero. After moving a screen run `npm run style:lower`, which writes the lower counts and never a higher one.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('..', import.meta.url)); const file = path.join(root, 'scripts/style-baseline.json');
const NAMED = new Set(['src/styles/tokens.css', 'src/theme.ts']);
const RULES = {
  size: { in: /\.css$/, find: /font(?:-size)?:[^;{}]*?\b\d*\.?\d+(?:px|rem|pt)\b/g, use: 'var(--ss-text-title, -lead, -section, -body, -small or -tag)' },
  color: { in: /\.(css|tsx?)$/, find: /#[0-9a-fA-F]{3,8}\b(?=[\s;,)'"`]|$)|\brgba?\(\s*\d/g, use: 'var(--ss-…) from tokens.css or var(--ant-color-…)' },
  width: { in: /\.css$/, find: /(?<![-\w])(?:min-|max-)?width:\s*(?:min\(|max\()?\d{3,}px/g, use: 'the page frame (ui/Page.tsx) or a width from tokens.css' },
  capitals: { in: /\.css$/, find: /text-transform:\s*uppercase/g, use: 'sentence case' },
};
const files = (dir) => readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(`${dir}/${e.name}`) : [`${dir}/${e.name}`]));
const now = {};
for (const name of files('src')) {
  if (NAMED.has(name) || !/\.(css|tsx?)$/.test(name)) continue;
  const text = readFileSync(path.join(root, name), 'utf8').replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '').replace(/@media[^{]*\{/g, '{');
  for (const [rule, r] of Object.entries(RULES)) { const n = r.in.test(name) ? (text.match(r.find) ?? []).length : 0; if (n) (now[name] ??= {})[rule] = n; }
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
  if (n > was) { bad += 1; console.error(`${name}: ${n - was} new hand-typed ${rule}${n - was === 1 ? '' : 's'}. Use ${RULES[rule].use}.`); }
}
// A name that nobody defined drops the color or size without a word, in dark mode too.
const whole = files('src').filter((n) => /\.(css|tsx?)$/.test(n)).map((n) => [n, readFileSync(path.join(root, n), 'utf8')]);
const made = new Set(whole.flatMap(([, text]) => [...text.matchAll(/(--ss-[\w-]+)['"]?\s*[:,]/g)].filter((m) => !/var\(\s*$/.test(text.slice(0, m.index).slice(-6))).map((m) => m[1])));
for (const [name, text] of whole) for (const [, used] of text.matchAll(/var\(\s*(--ss-[\w]+(?:-[\w]+)*)\s*[,)]/g)) if (!made.has(used)) { bad += 1; console.error(`${name}: ${used} is defined nowhere. The names are in src/styles/tokens.css.`); }
if (bad) process.exit(1);
console.log(`Style check passed. Still typed by hand: ${Object.entries(sum).map(([k, n]) => `${k} ${n}`).join(', ')}.`);
