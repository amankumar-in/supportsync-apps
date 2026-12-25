// Whether the server can be reached, for the whole app. The browser's own word (`online`) only says that there is some network, so the truth is what happened to the last request; while it failed we ask again.
// When a new version starts, no server answers for some seconds while this device has its connection: the pages of the app still load. Then nothing fails. Every request waits for the new server and goes by itself, and one quiet line
// says so (`Updating` in shell/Service.tsx). Precedent: Linear and Google Docs, which keep what was typed and go on when the server is back.
import { useSyncExternalStore } from 'react';
import { API_URL } from '../config';

declare global { interface RequestInit { /** False: whoever asks keeps the words on this device by itself and wants to hear at once that no server answered. */ hold?: boolean } }

let reachable = navigator.onLine; let timer: number | undefined; let wait = 3000; let updating = false; const listeners = new Set<() => void>(); const back = new Set<() => void>();
/** The browser's own way of asking, also after `waitForServer`. */
let plain: typeof fetch = (...a) => fetch(...a);
/** Longer than any start of the server. After that it is a fault, and the page says so. */
const LONGEST = 4 * 60_000; let since = 0;
const set = (next: boolean) => { if (reachable === next && !(next && updating)) return; reachable = next; if (next) updating = false; listeners.forEach((l) => l()); if (next) back.forEach((l) => l()); };
/** The app's own pages come from another place than its server. When they answer, the connection is fine and only the server is away. Asked with HEAD, which no copy on this device answers. */
let looking: Promise<boolean> | null = null;
const siteAnswers = () => (looking ??= (async () => {
  if (!navigator.onLine) return false; const stop = new AbortController(); const late = setTimeout(() => stop.abort(), 5000);
  try { return (await plain(`/favicon.svg?${Date.now()}`, { method: 'HEAD', cache: 'no-store', signal: stop.signal })).ok; } catch { return false; } finally { clearTimeout(late); }
})().finally(() => { looking = null; }));
async function ask() {
  try { const stop = new AbortController(); const late = setTimeout(() => stop.abort(), 8000); const r = await plain(`${API_URL}/api/public/offline/reach`, { cache: 'no-store', signal: stop.signal }).finally(() => clearTimeout(late)); if (r.ok && (r.headers.get('content-type') ?? '').includes('json')) { reached(); return; } } catch { /* still away */ }
  if (updating && (Date.now() - since > LONGEST || !(await siteAnswers()))) { updating = false; listeners.forEach((l) => l()); }
  again();
}
function again() { clearTimeout(timer); timer = setTimeout(() => void ask(), wait); wait = updating ? 2000 : Math.min(wait * 1.6, 30_000); }
/** A request got an answer from the server. */
export function reached() { clearTimeout(timer); wait = 3000; set(true); }
/** A request found no server. Not for one that the page itself stopped. */
export function lost(error?: unknown) { if (error instanceof DOMException && error.name === 'AbortError') return; set(false); again(); }
export const isOnline = () => reachable;
export const useOnline = () => useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, isOnline);
/** Runs each time the connection is back. */
export const onReturn = (run: () => void) => { back.add(run); return () => { back.delete(run); }; };
export const isUpdating = () => updating;
export const useUpdating = () => useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, isUpdating);

/** Waits while a new version starts. Answers false when that is not what happened, or when it takes too long. */
async function newServer(signal?: AbortSignal | null): Promise<boolean> {
  if (!updating) { if (!(await siteAnswers())) return false; if (!reachable && !updating) { updating = true; since = Date.now(); listeners.forEach((l) => l()); again(); } }
  while (!reachable) { if (!updating || signal?.aborted) return false; await new Promise((done) => setTimeout(done, 250)); }
  // Not all windows at the same moment: the new server has just begun.
  await new Promise((done) => setTimeout(done, Math.random() * 600)); return !signal?.aborted;
}
/** For what does not go through `fetch`, a file with a progress bar: waits for the new version, and answers false when the server is not being replaced. */
export const serverBack = (signal?: AbortSignal | null) => { lost(); return newServer(signal); };
/** An answer of the way to the server, not of the server itself. */
export const nobody = (r: Response) => [502, 503, 504].includes(r.status) && !(r.headers.get('content-type') ?? '').includes('json');
/** Whether it may go a second time after it went and nobody answered: a question, or a change with its key, which the server does once (api/src/platform/request-keys.ts). */
const mayRepeat = (init: RequestInit) => /^(GET|HEAD)$/i.test(init.method ?? 'GET') || new Headers(init.headers).has('x-request-key');

/** Every request to our server goes through here, whoever makes it (sign-in, files, public pages), so no screen has to know about a new version. Put in place once, before the first request. */
export function waitForServer(): void {
  plain = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init: RequestInit = {}) => {
    if (typeof input !== 'string' || !input.startsWith(`${API_URL}/api/`) || init.keepalive || init.hold === false) return plain(input, init);
    if (updating) await newServer(init.signal);
    for (let tries = 0; ; tries++) {
      let answer: Response | null = null; let error: unknown;
      try { answer = await plain(input, init); } catch (e) { error = e; if (init.signal?.aborted) throw e; }
      if (answer && !nobody(answer)) { reached(); return answer; }
      lost(error); if (tries < 5 && mayRepeat(init) && await newServer(init.signal)) continue;
      if (answer) return answer; throw error;
    }
  };
}
/* Also read by code without a page, such as a test. */
if (typeof document !== 'undefined') {
  window.addEventListener('offline', () => lost()); window.addEventListener('online', () => { wait = 3000; void ask(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && !reachable) void ask(); });
}
if (!reachable) again();
