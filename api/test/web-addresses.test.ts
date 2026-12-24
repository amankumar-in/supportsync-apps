// Every address the web app asks for exists on the server, with that method, and every named action it calls too. A list asked at an address that was gone
// said "No open tasks" beside a conversation, and the secure summary found nobody to send to.
import { beforeAll, describe, expect, it, vi } from 'vitest';
vi.hoisted(() => { Object.assign(process.env, { DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgres://localhost/none', BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' }); });
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { allActions } from '../src/platform/actions.js';

/** Reads the text that starts at a quote. What the code fills in becomes `*`. */
function textAt(s: string, start: number): { text: string; end: number } {
  const quote = s[start]!; let text = ''; let i = start + 1;
  for (; i < s.length && s[i] !== quote; i += 1) {
    if (quote === '`' && s.startsWith('${', i)) { let depth = 1; i += 2; for (; i < s.length; i += 1) { if (s[i] === '`' || s[i] === "'" || s[i] === '"') { i = textAt(s, i).end; continue; } if (s[i] === '{') depth += 1; if (s[i] === '}') { depth -= 1; if (!depth) break; } } text += '*'; } else text += s[i];
  }
  return { text, end: i };
}
/** The options that follow an address, up to the bracket that ends the call. */
function restOf(s: string, from: number): string { let depth = 0; for (let i = from; i < s.length; i += 1) { if ('`\'"'.includes(s[i]!)) { i = textAt(s, i).end; continue; } if ('([{'.includes(s[i]!)) depth += 1; if (')]}'.includes(s[i]!)) { if (!depth) return s.slice(from, i); depth -= 1; } } return ''; }

describe('the addresses the web app asks for', () => {
  const src = join(import.meta.dirname, '../../web/src'); const files = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f)).map((f) => ({ f: f.replaceAll('\\', '/'), s: readFileSync(join(src, f), 'utf8') }));
  const routes: Array<{ method: string; parts: string[] }> = [];
  beforeAll(async () => { await buildApp({ logger: false }); /* Loads every action. */ for (const r of JSON.parse(readFileSync(join(import.meta.dirname, '../src/modules/assistant/route-inputs.json'), 'utf8')) as Array<{ method: string; path: string }>) routes.push({ method: r.method, parts: r.path.split('/') }); }, 60_000);
  const known = (path: string, method: string | null) => {
    // An address whose end the code fills in may go on over several parts.
    const open = /^(.*[^/])\*$/.exec(path.split('?')[0]!)?.[1]; if (open && !path.includes('?') && routes.some((r) => (!method || r.method === method) && r.parts.join('/').startsWith(open))) return true;
    const parts = path.split('?')[0]!.replace(/\*$/, (m, at: number, all: string) => (all[at - 1] === '/' ? m : '')).split('/'); return routes.some((r) => (!method || r.method === method || r.method === 'ALL') && (r.parts.length === parts.length || r.parts.at(-1) === '*') && r.parts.every((p, i) => p === '*' || p.startsWith(':') || parts[i] === '*' || parts[i] === p || (parts[i]?.includes('*') && new RegExp(`^${parts[i]!.replace(/[.+^$()|[\]\\]/g, '\\$&').replaceAll('*', '.*')}$`).test(p)))); };
  it('are all there', () => {
    const missing: string[] = []; let asked = 0;
    for (const { f, s } of files) for (const m of s.matchAll(/\b(api|papi|cal)(?:<(?:[^<>()]|<[^<>]*>|\([^)]*\))*>)?\((?=['"`]\/api\/)/g)) {
      const at = m.index + m[0].length; const { text, end } = textAt(s, at); const rest = restOf(s, end + 1); asked += 1;
      const method = /\bmethod:\s*'([A-Z]+)'/.exec(rest)?.[1] ?? (/^\s*,?\s*$/.test(rest) ? (m[1] === 'cal' ? null : 'GET') : null);
      if (!known(text, method) && !text.startsWith('/api/auth/')) missing.push(`${f}: ${method ?? 'any'} ${text}`);
    }
    expect(asked).toBeGreaterThan(500); expect([...new Set(missing)]).toEqual([]);
  });
  it('and so are the named actions', () => {
    const names = new Set(allActions().map((a) => a.name)); const missing = files.flatMap(({ f, s }) => [...s.matchAll(/\bact(?:<(?:[^<>()]|<[^<>]*>|\([^)]*\))*>)?\(\s*'([a-z]+_[a-z_]+)'/g), ...s.matchAll(/\/api\/actions\/([a-z_]+)[`']/g)].filter((m) => !names.has(m[1]!)).map((m) => `${f}: ${m[1]}`));
    expect([...new Set(missing)]).toEqual([]);
  });
});
