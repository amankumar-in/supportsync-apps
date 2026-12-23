// A date picker reads the text at every key. With a two-digit year in its list, "04/05/19" on the way to 04/05/1977 became 2019 and stayed.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';

const src = path.resolve(import.meta.dirname, '../../web/src'); const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [path.join(dir, e.name)] : []));
it('no date picker accepts a two-digit year while a person is typing', () => {
  const shared = readFileSync(path.join(src, 'lib/dates-input.ts'), 'utf8'); const list = /DATE_FORMATS = \[([^\]]*)\]/.exec(shared)![1]!.match(/'[^']+'/g)!.map((f) => f.slice(1, -1)); expect(list.length).toBeGreaterThan(4); expect(list.filter((f) => !f.includes('YYYY'))).toEqual([]);
  const wrong = files(src).filter((f) => /<(DatePicker|DatePicker\.RangePicker)[^>]*format=\{?\[?['"][^'"]*(?<!Y)YY(?!Y)/.test(readFileSync(f, 'utf8'))).map((f) => path.relative(src, f)); expect(wrong).toEqual([]);
});
