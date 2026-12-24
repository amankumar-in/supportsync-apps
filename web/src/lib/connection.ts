// Whether the server can be reached, for the whole app. The browser's own word (`online`) only says that there is some network, so the truth is what happened to the last request; while it failed we ask again.
import { useSyncExternalStore } from 'react';
import { API_URL } from '../config';

let reachable = navigator.onLine; let timer: number | undefined; let wait = 3000; const listeners = new Set<() => void>(); const back = new Set<() => void>();
const set = (next: boolean) => { if (reachable === next) return; reachable = next; listeners.forEach((l) => l()); if (next) back.forEach((l) => l()); };
async function ask() {
  try { const stop = new AbortController(); const late = setTimeout(() => stop.abort(), 8000); const r = await fetch(`${API_URL}/api/public/offline/reach`, { cache: 'no-store', signal: stop.signal }).finally(() => clearTimeout(late)); if (r.ok && (r.headers.get('content-type') ?? '').includes('json')) { reached(); return; } } catch { /* still away */ }
  again();
}
function again() { clearTimeout(timer); timer = setTimeout(() => void ask(), wait); wait = Math.min(wait * 1.6, 30_000); }
/** A request got an answer from the server. */
export function reached() { clearTimeout(timer); wait = 3000; set(true); }
/** A request found no server. Not for one that the page itself stopped. */
export function lost(error?: unknown) { if (error instanceof DOMException && error.name === 'AbortError') return; set(false); again(); }
export const isOnline = () => reachable;
export const useOnline = () => useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, isOnline);
/** Runs each time the connection is back. */
export const onReturn = (run: () => void) => { back.add(run); return () => { back.delete(run); }; };
/* Also read by code without a page, such as a test. */
if (typeof document !== 'undefined') {
  window.addEventListener('offline', () => lost()); window.addEventListener('online', () => { wait = 3000; void ask(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && !reachable) void ask(); });
}
if (!reachable) again();
