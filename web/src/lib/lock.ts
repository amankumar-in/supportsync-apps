// The lock of the staff screen after 15 minutes without use (or what the agency set below that), or when the person locks it. The page stays as it is under the lock, with everything
// that was typed; it is hidden and nothing can be reached. The server refuses every request until the person unlocks (api/src/auth/sessions.ts). Precedent: the lock screens of Epic and Windows.
import { useSyncExternalStore } from 'react';
import { API_URL } from '../config';

const KEY = 'supportsync.locked'; const HAND = 'supportsync.lockedByHand';
let locked = localStorage.getItem(KEY) === '1'; const listeners = new Set<() => void>(); let waiting: Array<() => void> = [];
function set(next: boolean) { if (locked === next) return; locked = next; if (!next) { const w = waiting; waiting = []; w.forEach((f) => f()); } listeners.forEach((l) => l()); }
// Every tab locks and unlocks together: they share one sign-in.
window.addEventListener('storage', (e) => { if (e.key === KEY) set(e.newValue === '1'); });

/** What is being typed is kept before the server closes: once it is locked, nothing can be saved. */
const last = new Set<() => Promise<unknown>>();
export const beforeLock = (keep: () => Promise<unknown>) => { last.add(keep); return () => { last.delete(keep); }; };

/** The person pressed Lock; otherwise the time ran out. */
export const lockedByHand = () => localStorage.getItem(HAND) === '1';
export const isLocked = () => locked;
export const useLocked = () => useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, isLocked);
/** `tell`: the server is told too. It locks by itself when it was the one to say so. */
export function lockScreen(tell = true, byHand = false): void {
  localStorage.setItem(KEY, '1'); if (byHand) localStorage.setItem(HAND, '1'); else localStorage.removeItem(HAND); set(true);
  if (tell) void Promise.race([Promise.allSettled([...last].map((keep) => keep())), new Promise((done) => setTimeout(done, 1500))]).then(() => fetch(`${API_URL}/api/session/lock`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: '{}', keepalive: true })).catch(() => undefined);
}
export function screenUnlocked(): void { localStorage.removeItem(KEY); set(false); }
/** A request that met the lock waits here and is sent again afterwards. */
export function whenUnlocked(): Promise<void> { if (!locked) lockScreen(false); return new Promise((done) => waiting.push(done)); }
