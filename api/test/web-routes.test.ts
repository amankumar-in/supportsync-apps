// Two pages registered under one address: the first one always wins and the other can never open. So every address of the web app is registered once.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const src = path.resolve(import.meta.dirname, '../../web/src');
const files = (dir: string): string[] => readdirSync(path.join(src, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [path.join(dir, e.name)] : []));
/** The member website, the console and the public site have address spaces of their own under their first word. */
const inner = /^(portal|console|public)\//;
/** `/a/:x` and `/a/:y` are the same address. */
const shape = (route: string) => route.replace(/:[A-Za-z_]+/g, ':').replace(/\/$/, '');

describe('addresses of the web app', () => {
  it('registers each of them once', () => {
    const routes = files('').filter((f) => !inner.test(f)).flatMap((f) => {
      const text = readFileSync(path.join(src, f), 'utf8');
      return [...text.matchAll(/<Route path="(\/[^"]+)"|\bpath:\s*'(\/[^']*)',\s*element\b/g)].map((m) => ({ f, route: shape(m[1] ?? m[2]!) }));
    });
    expect(routes.length).toBeGreaterThan(200);
    const twice = routes.filter((r) => routes.filter((x) => x.route === r.route).length > 1);
    expect(twice).toEqual([]);
  });
});
