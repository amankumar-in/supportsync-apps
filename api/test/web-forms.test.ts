// Every form on the web has a name of its own, so a label never points at the field of the same name on the page behind its dialog, and a message of the server goes when
// its field changes. Both come from web/src/ui/antd.tsx, which vite puts in the place of 'antd' (web/vite.config.ts, `oneForm`). This finds a form that goes past it.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const web = path.resolve(import.meta.dirname, '../../web'); const own = path.join('src', 'ui', 'antd.tsx');
const files = (dir: string): string[] => readdirSync(path.join(web, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [path.join(dir, e.name)] : []));
const all = files('src').filter((f) => f !== own).map((f) => ({ f, text: readFileSync(path.join(web, f), 'utf8') }));

describe('forms on the web', () => {
  it('takes every form from the one that names itself', () => {
    const past = all.filter(({ text }) => /from\s+['"](?:antd\/(?:es|lib)\/form|@rc-component\/form|rc-field-form|antd\/dist)/.test(text) || /import\(\s*['"]antd['"/]/.test(text)).map((x) => x.f); expect(past).toEqual([]);
    // <Form> is the library's by name in every file that draws one, and not a form of another kind.
    const strange = all.filter(({ text }) => /<Form[\s<>]/.test(text) && !/import\s*(?:type\s*)?\{[^}]*\bForm\b[^}]*\}\s*from\s*'antd'/.test(text)).map((x) => x.f); expect(strange).toEqual([]);
  });
  it('gives no two forms the same name by hand', () => {
    const names = all.flatMap(({ f, text }) => [...text.matchAll(/<Form(?=[\s<>])(?:[^>"'{]|"[^"]*"|'[^']*'|\{[^}]*\})*?\sname="([^"]+)"/g)].map((m) => ({ f, name: m[1]! }))); expect(names.filter((n) => names.filter((x) => x.name === n.name).length > 1)).toEqual([]);
  });
  it('puts it in the place of the library for our screens only', async () => {
    const text = readFileSync(path.join(web, 'vite.config.ts'), 'utf8'); expect(text).toMatch(/plugins: \[[^\]]*oneForm\(\)/);
    const one = readFileSync(path.join(web, own), 'utf8'); expect(one).toMatch(/name=\{name \?\? own\}/); expect(one).toMatch(/onValuesChange=\{changed\}/);
  });
  it('takes a date, a number and a list for a required field, and refuses one that is empty', async () => {
    const { waitsForSave } = await import(path.join(web, 'src/ui/required-rule.ts')); const lib = await import(path.join(web, 'node_modules/@rc-component/async-validator/lib/index.js')); const Schema = lib.default?.default ?? lib.default;
    const wrong = async (value: unknown, more: object = {}) => { try { await new Schema({ x: [waitsForSave({ required: true, message: 'X is required.', ...more })] }).validate({ x: value }, { suppressWarning: true }); return []; } catch (e) { return (e as { errors: Array<{ message: string }> }).errors.map((m) => m.message); } };
    for (const value of [new Date(), { $d: 1 }, 5, 0, ['a'], 'a', false]) expect(await wrong(value), String(value)).toEqual([]);
    for (const value of [undefined, null, '', []]) expect(await wrong(value), String(value)).toEqual(['X is required.']);
    expect(await wrong('  ', { whitespace: true })).toEqual(['X is required.']);
  });
});
