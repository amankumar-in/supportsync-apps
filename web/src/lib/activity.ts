// The person's last real use of the app (keys, clicks, touches, scrolling). Sent with every request
// as x-activity-at so background refreshes do not keep a session alive (see api/src/auth/sessions.ts).
const KEY = 'supportsync.lastActivity';
let last = Number(localStorage.getItem(KEY)) || Date.now();
let wired = false;

export const IDLE_MINUTES = 30;
export const WARN_BEFORE_SECONDS = 120;

export function markActivity() {
  last = Date.now();
  // Shared between tabs, so working in one tab keeps the others signed in.
  localStorage.setItem(KEY, String(last));
}
export function lastActivity(): number {
  const shared = Number(localStorage.getItem(KEY));
  return Math.max(last, Number.isFinite(shared) ? shared : 0);
}
/** Names this open window. The server lets one window at a time write in a document (ui/document/pen.tsx). A window that is loaded again keeps its name: it is
 * left behind on leaving and taken up on arrival, so a copied tab gets a name of its own. */
const WINDOW = 'supportsync.window'; const was = sessionStorage.getItem(WINDOW); sessionStorage.removeItem(WINDOW);
export const WINDOW_ID: string = was ?? crypto.randomUUID();
window.addEventListener('pagehide', () => sessionStorage.setItem(WINDOW, WINDOW_ID)); window.addEventListener('pageshow', () => sessionStorage.removeItem(WINDOW));
export function activityHeader(): Record<string, string> {
  return { 'x-activity-at': new Date(lastActivity()).toISOString(), 'x-window': WINDOW_ID };
}
export function watchActivity() {
  if (wired) return;
  wired = true;
  let throttled = 0;
  const onUse = () => { const t = Date.now(); if (t - throttled > 5000) { throttled = t; markActivity(); } };
  for (const name of ['keydown', 'pointerdown', 'wheel', 'touchstart', 'scroll'] as const) window.addEventListener(name, onUse, { passive: true, capture: true });
}
/** Where to send someone after a sign-out, with the reason shown on the sign-in page. */
export const signInUrl = (reason?: string) => `/sign-in?${new URLSearchParams({ next: location.pathname + location.search, ...(reason ? { reason } : {}) })}`;

/** Set in this tab when the person signs in, so that what belongs right after signing in (the time clock's question) is asked once. */
export const SIGNED_IN = 'supportsync.signed-in';
