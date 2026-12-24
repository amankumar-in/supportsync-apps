// A number stands with one noun, right for one: never "1 item items", "1 items" or "2 copys".
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';

const root = path.resolve(import.meta.dirname, '../..');
const walk = (dir: string): string[] => readdirSync(dir).flatMap((n) => { const f = path.join(dir, n); return statSync(f).isDirectory() ? walk(f) : /\.tsx?$/.test(n) ? [f] : []; });
const files = ['web/src', 'api/src'].flatMap((d) => walk(path.join(root, d))).filter((f) => !/[\\/]scripts[\\/]|reports[\\/]library|sales[\\/]reports/.test(f));  // There, count(…) makes a measure of a report.
/** Every call of the word helpers with a fixed noun: the noun, its plural when named, and what follows on the screen. */
const calls = (text: string) => [...text.matchAll(/\b(?:count|plural)\(/g)].flatMap((m) => {
  let at = m.index + m[0].length; for (let deep = 1; deep && at < text.length && at < m.index + 300; at++) deep += text[at] === '(' ? 1 : text[at] === ')' ? -1 : 0;
  const found = /, '([a-z][^'_]*)'(?:, '([^']+)')?\)$/.exec(text.slice(m.index, at)); return found ? [{ one: found[1]!, many: found[2], next: /^\}(?:<\/\w+>)? ([a-z]+)/.exec(text.slice(at, at + 40))?.[1], line: text.slice(0, m.index).split('\n').length }] : [];
});
it('says a noun once, with its own plural', () => {
  const wrong = files.flatMap((f) => calls(readFileSync(f, 'utf8')).filter((c) => { const last = c.one.split(' ').at(-1)!; return c.next === last || c.next === `${last}s` || (!c.many && /(?:s|x|ch|sh|[^aeiou]y)$/.test(c.one)) || (!c.many && /\b(?:person|child)$/.test(c.one)); }).map((c) => `${path.basename(f)}:${c.line} ${c.one} ${c.next ?? ''}`));
  expect(wrong).toEqual([]);
});
it('has a word for one wherever a list is counted', () => {
  const wrong = files.flatMap((f) => { const text = readFileSync(f, 'utf8'); return [...text.matchAll(/(?<!of )\$\{[\w.!?]+\.(?:length|size)\} ([a-z]{3,}s)\b(?! *\$\{)/g)].filter((m) => !/=== 1|> [1-9]|< 2/.test(text.slice(Math.max(0, m.index - 160), m.index)) && !['was', 'has', 'does', 'characters'].includes(m[1]!)).map((m) => `${path.basename(f)}:${text.slice(0, m.index).split('\n').length} ${m[0]}`); });
  expect(wrong).toEqual([]);
});
