// What the app does when a screen fails in the browser.
//
// After a release, a tab that was already open can ask for a file of the old build. The server keeps the old files
// for a while (scripts/carry-assets.mjs), so this is rare; when it does happen the page reloads once to pick up the new
// build. Every other failure is sent to the server, so a broken screen is known about without a report from a person.
import { API_URL } from '../config';

const RELOAD_KEY = 'ss.reloadedAt';
const RELOAD_GAP_MS = 60_000;
const MAX_REPORTS = 8;
const sent = new Set<string>();

/** True when the failure is a file of the build that could not be loaded (a script chunk or its style sheet). */
export function isChunkError(error: unknown): boolean {
  const text = error instanceof Error ? `${error.name} ${error.message}` : String(error ?? '');
  return /dynamically imported module|Importing a module script failed|Unable to preload CSS|ChunkLoadError|error loading dynamically imported/i.test(text);
}

/** Reloads the page, at most once a minute, so a file that is really missing cannot cause a reload loop. */
export function reloadOnce(): boolean {
  try {
    const last = Number(sessionStorage.getItem(RELOAD_KEY) ?? 0);
    if (Date.now() - last < RELOAD_GAP_MS) return false;
    sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
  } catch {
    return false; // No session storage: showing the error screen is safer than a reload that cannot be counted.
  }
  window.location.reload();
  return true;
}

export type ErrorKind = 'render' | 'script' | 'promise' | 'chunk';

/** The number of an error, as the server writes them (platform-console/health.ts). */
const SIGNS = 'ABCDEFGHJKMNPQRSTVWXYZ23456789';
const newNumber = () => { const s = [...crypto.getRandomValues(new Uint8Array(8))].map((b) => SIGNS[b % SIGNS.length]).join(''); return `${s.slice(0, 4)}-${s.slice(4)}`; };
const numbers = new Map<string, string>();

/** Sends one failure to the server and answers with its number. The address is sent without its query string. */
export function reportError(kind: ErrorKind, error: unknown, extra?: string): string {
  const message = (error instanceof Error ? `${error.name}: ${error.message}` : String(error ?? 'Unknown error')).slice(0, 500);
  const known = numbers.get(message); if (known) return known;
  const reference = newNumber(); numbers.set(message, reference);
  if (sent.size >= MAX_REPORTS) return reference;
  sent.add(message);
  const stack = [error instanceof Error ? error.stack : '', extra].filter(Boolean).join('\n').slice(0, 6000);
  const body = JSON.stringify({ kind, message, reference, stack: stack || undefined, path: window.location.pathname, release: document.documentElement.dataset.release });
  void fetch(`${API_URL}/api/client-errors`, { method: 'POST', headers: { 'content-type': 'application/json' }, body, keepalive: true, credentials: 'include' }).catch(() => undefined);
  return reference;
}

/** Starts listening for failures outside the screens React draws. Called once, before the app is drawn. */
export function installCrashHandlers(): void {
  window.addEventListener('vite:preloadError', (event) => {
    reportError('chunk', (event as Event & { payload?: unknown }).payload ?? 'A file of the app could not be loaded');
    if (reloadOnce()) event.preventDefault();
  });
  window.addEventListener('error', (event) => {
    if (!event.error) return; // A failed image or a browser extension, not the app.
    reportError(isChunkError(event.error) ? 'chunk' : 'script', event.error);
  });
  window.addEventListener('unhandledrejection', (event) => {
    if (isChunkError(event.reason)) { reportError('chunk', event.reason); return; }
    if (event.reason instanceof Error && event.reason.name !== 'ApiError' && event.reason.name !== 'AbortError') reportError('promise', event.reason);
  });
}
