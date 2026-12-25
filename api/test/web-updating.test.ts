// While a new version starts no server answers for some seconds. The web app then waits and sends again by itself (web/src/lib/connection.ts); a change goes twice only with its key, so it is done once.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Asked = { url: string; init: RequestInit }; let up = true; let site = true; let asked: Asked[] = [];
const server = async (input: unknown, init: RequestInit = {}) => {
  const url = String(input); if (url.startsWith('/favicon.svg')) { if (!site) throw new TypeError('Failed to fetch'); return new Response(null, { status: 200 }); }
  asked.push({ url, init }); if (!up) throw new TypeError('Failed to fetch'); return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
};
const sent = (part: string) => asked.filter((a) => a.url.includes(part)).length;
describe('a new version starts', () => {
  let connection: typeof import('../../web/src/lib/connection.js');
  beforeEach(async () => {
    vi.resetModules(); vi.useFakeTimers(); up = true; site = true; asked = []; const window = { fetch: server, location: { href: 'https://app.example.test/', hostname: 'app.example.test' } };
    vi.stubGlobal('window', window); vi.stubGlobal('fetch', (...a: Parameters<typeof fetch>) => window.fetch(...a)); vi.stubGlobal('navigator', { onLine: true }); vi.stubEnv('VITE_API_URL', ''); connection = await import('../../web/src/lib/connection.js'); connection.waitForServer();
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
  const ask = (path: string, init?: RequestInit) => { const run = window.fetch(path, init).then((r) => r.status, () => 'failed'); return run; };
  it('waits with a question and a change that has its key, and says so', async () => {
    up = false; const a = ask('/api/one'); const b = ask('/api/two', { method: 'POST', headers: { 'x-request-key': 'k'.repeat(20) } }); await vi.advanceTimersByTimeAsync(5000);
    expect(connection.isUpdating()).toBe(true); const late = ask('/api/three', { method: 'POST' }); await vi.advanceTimersByTimeAsync(1000); expect(sent('three')).toBe(0);
    up = true; await vi.advanceTimersByTimeAsync(5000); expect(await Promise.all([a, b, late])).toEqual([200, 200, 200]); expect(connection.isUpdating()).toBe(false); expect([sent('one'), sent('two'), sent('three')]).toEqual([2, 2, 1]);
  });
  it('never sends a change without a key twice, and lets a page that keeps its own words hear at once', async () => {
    up = false; const a = ask('/api/one', { method: 'POST' }); await vi.advanceTimersByTimeAsync(100); expect(await a).toBe('failed'); expect(sent('one')).toBe(1);
    const b = ask('/api/two', { hold: false } as RequestInit); await vi.advanceTimersByTimeAsync(100); expect(await b).toBe('failed');
  });
  it('is no update when this device has no connection, or when it lasts longer than any start', async () => {
    up = false; site = false; const a = ask('/api/one'); await vi.advanceTimersByTimeAsync(100); expect(await a).toBe('failed'); expect(connection.isUpdating()).toBe(false);
    site = true; const b = ask('/api/two'); await vi.advanceTimersByTimeAsync(6 * 60_000); expect(await b).toBe('failed'); expect(connection.isUpdating()).toBe(false);
  });
});
