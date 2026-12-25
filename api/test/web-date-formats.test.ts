// A date picker reads the text at every key. With a two-digit year in its list, "04/05/19" on the way to 04/05/1977 became 2019 and stayed.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';

const src = path.resolve(import.meta.dirname, '../../web/src'); const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [path.join(dir, e.name)] : []));
it('no date picker accepts a two-digit year while a person is typing', () => {
  const shared = readFileSync(path.join(src, 'lib/dates-input.ts'), 'utf8'); const list = /DATE_FORMATS = \[([^\]]*)\]/.exec(shared)![1]!.match(/'[^']+'/g)!.map((f) => f.slice(1, -1)); expect(list.length).toBeGreaterThan(4); expect(list.filter((f) => !f.includes('YYYY'))).toEqual([]);
  const wrong = files(src).filter((f) => /<(DatePicker|DatePicker\.RangePicker)[^>]*format=\{?\[?['"][^'"]*(?<!Y)YY(?!Y)/.test(readFileSync(f, 'utf8'))).map((f) => path.relative(src, f)); expect(wrong).toEqual([]);
});
it('every screen uses the shared pickers, where a typed date counts as soon as the field is left', () => {
  const own = files(src).filter((f) => !f.endsWith(path.join('platform', 'pickers.tsx')) && /import\s*\{[^}]*\b(DatePicker|TimePicker)\b[^}]*\}\s*from 'antd'/.test(readFileSync(f, 'utf8'))).map((f) => path.relative(src, f)); expect(own).toEqual([]);
});
it('a time is never finished before AM or PM is typed', () => {
  const shared = readFileSync(path.join(src, 'lib/dates-input.ts'), 'utf8'); const times = /TIME_FORMATS = \[([^\]]*)\]/g; const lists = [...shared.matchAll(times)].map((m) => m[1]!); expect(lists.length).toBe(2); expect(lists.join(',')).not.toMatch(/H:mm|HH/);
});
it('a date field reads only what a person typed, never what its box shows', () => {
  const pickers = readFileSync(path.join(src, 'platform/pickers.tsx'), 'utf8'); const reads = [...pickers.matchAll(/typedDate\(([^,()]+(\([^()]*\))?)/g)].map((m) => m[1]!);
  expect(reads.length).toBeGreaterThan(2); expect(reads.filter((what) => !/^said\b/.test(what))).toEqual([]);
});
it('a day or a time that the pointer only rests on never stands in the box, and Escape and the cross forget what was typed', () => {
  const pickers = readFileSync(path.join(src, 'platform/pickers.tsx'), 'utf8'); const drawn = [...pickers.matchAll(/<Ant(Date|Time)(\.RangePicker)?\s+previewValue=\{false\}/g)].length;
  expect(drawn).toBe(3); expect(pickers).toContain("e.key === 'Escape'"); expect(pickers).toContain('.ant-picker-clear');
});
it('a field that saves by itself is never emptied by words that are no date', () => {
  const pickers = readFileSync(path.join(src, 'platform/pickers.tsx'), 'utf8'); expect(pickers).toContain('(value && inForm)'); expect(pickers).toContain('(half && value && inForm)');
});
