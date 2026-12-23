// Asking is not a change (web/src/lib/refresh.ts): what only reads, and what an open screen asks again and again by itself, must not reload the page. An open draft
// once asked who is writing every few seconds, and each answer reloaded everything.
import { beforeAll, describe, expect, it, vi } from 'vitest';
vi.hoisted(() => { Object.assign(process.env, { DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgres://localhost/none', BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' }); });
import { announceChange } from '../../web/src/lib/refresh.js';
import { allActions } from '../src/platform/actions.js';
import { buildApp } from '../src/app.js';

describe('what reloads the page', () => {
  let changes = 0; beforeAll(async () => { await buildApp({ logger: false }); /* Loads every action. */ vi.stubGlobal('window', { dispatchEvent: () => { changes += 1; return true; } }); }, 60_000);
  const reloads = (name: string) => { changes = 0; announceChange(`/api/actions/${name}`, 'POST'); return changes > 0; };
  it('no action that only reads, and not the question who is writing', () => {
    const reads = allActions().filter((a) => a.effect === 'read').map((a) => a.name); expect(reads.length).toBeGreaterThan(50); expect(reads.filter(reloads)).toEqual([]); expect(['hold_pen', 'release_pen'].filter(reloads)).toEqual([]);
  });
  it('every action that changes something', () => {
    const quiet = allActions().filter((a) => a.effect !== 'read' && !['hold_pen', 'release_pen'].includes(a.name) && !reloads(a.name)).map((a) => a.name); expect(quiet).toEqual([]);
  });
  it('a save reloads, an autosave does not', () => {
    for (const [path, method, yes] of [['/api/o/task/1', 'PATCH', true], ['/api/clinical/notes/1/sign', 'POST', true], ['/api/clinical/notes/1/draft', 'PATCH', false], ['/api/o/task/query', 'POST', false], ['/api/o/task/1', 'GET', false]] as const) { changes = 0; announceChange(path, method); expect(changes > 0, `${method} ${path}`).toBe(yes); }
  });
});
