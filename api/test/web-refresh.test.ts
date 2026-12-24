// Asking is not a change (web/src/lib/refresh.ts): what only reads, and what an open screen asks again and again by itself, must not reload the page. An open draft
// once asked who is writing every few seconds, and each answer reloaded everything. For named actions the server says it, so that no list of names can fall behind.
import { beforeAll, describe, expect, it, vi } from 'vitest';
vi.hoisted(() => { Object.assign(process.env, { DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgres://localhost/none', BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' }); });
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { announceChange } from '../../web/src/lib/refresh.js';
import { allActions, onlyAsks } from '../src/platform/actions.js';
import { buildApp } from '../src/app.js';

const read2 = (f: string) => readFileSync(join(import.meta.dirname, f), 'utf8');
describe('what reloads the page', () => {
  let changes = 0; beforeAll(async () => { await buildApp({ logger: false }); /* Loads every action. */ vi.stubGlobal('window', { dispatchEvent: (e: Event) => { if (e.type === 'supportsync:changed') changes += 1; return true; } }); }, 60_000);
  const reloads = (path: string, method = 'POST') => { changes = 0; announceChange(path, method); return changes > 0; };
  it('the server says of every reading action, and of what a page asks by itself, that nothing changed', () => {
    const all = allActions(); expect(all.filter((a) => a.effect === 'read').length).toBeGreaterThan(50); expect(all.filter((a) => onlyAsks(a.name) !== (a.effect === 'read' || ['hold_pen', 'release_pen', 'remember_record', 'remember_search'].includes(a.name))).map((a) => a.name)).toEqual([]);
    const read = (f: string) => readFileSync(join(import.meta.dirname, f), 'utf8'); expect(read('../src/routes/actions.ts')).toContain("reply.header('x-unchanged', '1')"); expect(read('../src/app.ts')).toMatch(/exposedHeaders: \[[^\]]*'x-unchanged'/); expect(read('../../web/src/lib/api.ts')).toContain("!response.headers.get('x-unchanged')");
  });
  it('every other action reloads, whatever its name', () => { expect(allActions().filter((a) => !reloads(`/api/actions/${a.name}`)).map((a) => a.name)).toEqual([]); });
  // A query that asks with POST and counts as a change reloads the page, which asks it again, for ever. A wrong password on the secure email page was lost that way.
  it('no query of the web app asks in a way that counts as a change', () => {
    const src = join(import.meta.dirname, '../../web/src'); const files = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f) && !/^portal/.test(f)); const bad: string[] = [];
    for (const f of files) for (const [seg] of readFileSync(join(src, f), 'utf8').matchAll(/queryFn:[^\n]{0,400}/g)) if (seg!.includes('json')) for (const [, path] of seg!.matchAll(/\bapi(?:<[^(]*>)?\(\s*[`']([^`']+)[`']/g)) {
      // Named actions say it themselves (above); the dry run of a workflow move says it in its route.
      if (!path!.startsWith('/api/actions/') && !path!.endsWith('/apply') && reloads(path!)) bad.push(`${f} ${path}`);
    }
    expect(bad).toEqual([]); expect(reloads('/api/public/secure-email/x')).toBe(false); expect(read2('../src/routes/workflow.ts')).toContain("reply.header('x-unchanged', '1')");
  });
  it('a save reloads, an autosave does not', () => {
    for (const [path, method, yes] of [['/api/o/task/1', 'PATCH', true], ['/api/clinical/notes/1/sign', 'POST', true], ['/api/clinical/notes/1/draft', 'PATCH', false], ['/api/o/task/query', 'POST', false], ['/api/o/task/1', 'GET', false]] as const) expect(reloads(path, method), `${method} ${path}`).toBe(yes);
  });
  it('a question that fills a panel never reloads the page, also when it is sent as a POST; a save does', async () => {
    for (const store of ['localStorage', 'sessionStorage']) vi.stubGlobal(store, { getItem: () => null, setItem: () => undefined, removeItem: () => undefined }); vi.stubGlobal('fetch', async () => new Response('{}', { status: 200 }));
    let listener = () => {}; let heard = 0; vi.stubGlobal('window', { dispatchEvent: (e: Event) => { if (e.type === 'supportsync:changed') { heard += 1; listener(); } return true; }, addEventListener: (_: string, run: () => void) => { listener = run; }, setTimeout, clearTimeout });
    const { QueryClient, QueryObserver } = await import('../../web/node_modules/@tanstack/react-query/build/modern/index.js'); const { api } = await import('../../web/src/lib/api.js'); const { refreshOnChange } = await import('../../web/src/lib/refresh.js');
    const client = new QueryClient(); refreshOnChange(client); let asked = 0;
    const panel = new QueryObserver(client, { queryKey: ['a panel'], queryFn: () => { asked += 1; return api('/api/some/question', { json: {} }); } }); const stop = panel.subscribe(() => undefined);
    await expect.poll(() => asked).toBe(1); await new Promise((r) => setTimeout(r, 500)); expect([asked, heard]).toEqual([1, 0]);
    await api('/api/some/save', { json: {} }); expect(heard).toBe(1); await expect.poll(() => asked).toBe(2); await new Promise((r) => setTimeout(r, 500)); expect(asked).toBe(2); stop(); client.clear();
  });
});
