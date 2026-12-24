// Every address the menu, a record type or a screen links to has a page. A link without one opens "Page not found".
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const web = path.resolve(import.meta.dirname, '../../web/src'); const api = path.resolve(import.meta.dirname, '../src');
const walk = (dir: string): string[] => readdirSync(dir).flatMap((n) => { const f = path.join(dir, n); return statSync(f).isDirectory() ? walk(f) : /\.tsx?$/.test(n) ? [f] : []; });
const read = (files: string[]) => files.map((f) => ({ f, text: readFileSync(f, 'utf8') }));
const screens = read(walk(web)); const slash = (p: string) => `/${p.replace(/^\//, '').replace(/\/$/, '')}`;
/** The member website, the console and the public site have their own addresses. */
const OTHER = /[\\/](portal[\\/](?!staff)|console[\\/]|public[\\/]|site[\\/])/;
const pages = [
  ...screens.filter((x) => !OTHER.test(x.f)).flatMap((x) => [...x.text.matchAll(/\{\s*path: ['`"]([^'`"]+)['`"],\s*element:/g)].map((m) => slash(m[1]!))),
  ...screens.filter((x) => /[\\/](App|AppShell)\.tsx$/.test(x.f)).flatMap((x) => [...x.text.matchAll(/<Route(?: key=\S+)? path="([^"]+)"/g)].map((m) => slash(m[1]!)).filter((p) => p !== '/*')), '/',
];
const patterns = pages.map((p) => new RegExp(`^${p.replace(/\/\*$/, '(/.*)?').replace(/:[^/]+/g, '[^/]+')}$`));
const known = (address: string) => { const at = slash(address.split(/[?#]/)[0]!); return patterns.some((r) => r.test(at)); };
/** An address with parts filled in while it runs: each part stands for one piece. */
const plain = (a: string) => a.replace(/\$\{[^{}]*(\{[^{}]*\}[^{}]*)*\}/g, 'x');

describe('links inside the product', () => {
  it('finds the pages', () => { expect(pages.length).toBeGreaterThan(200); expect(known('/documents')).toBe(true); expect(known('/no-such-page')).toBe(false); });
  it('every record type opens a list that exists', () => {
    const routes = read(walk(path.join(api, 'objects'))).flatMap((x) => [...x.text.matchAll(/\broute: '(\/[^']+)'/g)].map((m) => m[1]!));
    expect(routes.length).toBeGreaterThan(40); expect(routes.filter((r) => !known(r))).toEqual([]);
  });
  it('every link of the menu and the screens has a page', () => {
    const lost = new Set<string>();
    for (const { f, text } of screens) { if (OTHER.test(f)) continue; for (const m of text.matchAll(/(?:\bto=\{?|\bto: |\bpath: |navigate\(|\bhref: |\bgo\()(?:\(\) => )?(['"`])(\/[^'"`]*)\1/g)) { const a = plain(m[2]!); if (a.startsWith('/api') || a.startsWith('/my')) continue; if (!known(a)) lost.add(`${path.basename(f)} ${m[2]}`); } }
    expect([...lost]).toEqual([]);
  });
  it('every link the server writes has a page', () => {
    const lost = new Set<string>();
    for (const { f, text } of read(walk(path.join(api, 'modules')))) { if (/portal|platform-console|assistant[\\/]catalog/.test(f)) continue; for (const m of text.matchAll(/(?:\bpath: |\bto: |\blink: |\bopen: '[^']+', to: )(['"`])(\/[^'"`]*)\1/g)) { const a = plain(m[2]!); if (a.startsWith('/api') || a.startsWith('/my')) continue; if (!known(a)) lost.add(`${path.basename(f)} ${m[2]}`); } }
    expect([...lost]).toEqual([]);
  });
});
