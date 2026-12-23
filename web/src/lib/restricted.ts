// The restricted records that this person opened with a reason, for this browser tab only. Every request of the tab names the opening, and the server decides
// each time whether it still counts (api/src/platform/sensitive.ts). Another tab, or a new visit, starts closed.
import { useSyncExternalStore } from 'react';

const KEY = 'supportsync.restricted';
/** What was opened: everything restricted on a member, or one record by itself, such as a referral of somebody who is no member yet. */
export type About = { member_id: string } | { object: string; record_id: string };
export const sameAbout = (a: About | undefined, b: About) => JSON.stringify(a) === JSON.stringify(b);
export interface Opened { id: string; about: About; endsAt: string }
const read = (): Opened | null => { try { const o = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as Opened | null; return o?.about ? o : null; } catch { return null; } };
let current = read();
const listeners = new Set<() => void>();
export const restrictedOpening = (): Opened | null => current;
export function setRestrictedOpening(next: Opened | null) {
  current = next; if (next) sessionStorage.setItem(KEY, JSON.stringify(next)); else sessionStorage.removeItem(KEY); listeners.forEach((l) => l());
}
export const useRestrictedOpening = (): Opened | null => useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, restrictedOpening);

export const restrictedHeader = (): Record<string, string> => (current ? { 'x-restricted-open': current.id } : {});
/** For an address that the browser opens by itself (a picture, a file in a new tab), where no header can go along. */
export const withRestricted = (url: string): string => (current ? `${url}${url.includes('?') ? '&' : '?'}restricted_open=${current.id}` : url);
