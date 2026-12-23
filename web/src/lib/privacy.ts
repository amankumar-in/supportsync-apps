// Privacy mode for a screen others can see: member names stand as initials until a row is opened. One setting for My Work
// and the member list, kept in this browser.
import { useSyncExternalStore } from 'react';

const KEY = 'ss.privacy';
const listeners = new Set<() => void>();
const read = () => { try { return localStorage.getItem(KEY) === '1'; } catch { return false; } };
const subscribe = (fn: () => void) => { listeners.add(fn); window.addEventListener('storage', fn); return () => { listeners.delete(fn); window.removeEventListener('storage', fn); }; };
export function setPrivacy(on: boolean) { try { localStorage.setItem(KEY, on ? '1' : '0'); } catch { /* private window: the setting lasts until reload */ } listeners.forEach((fn) => fn()); }
export const usePrivacy = (): [boolean, (on: boolean) => void] => [useSyncExternalStore(subscribe, read), setPrivacy];
/** "A. B." for a person whose name is not to be read over a shoulder. */
export const initials = (first: unknown, last: unknown) => [first, last].map((v) => String(v ?? '').trim().charAt(0)).filter(Boolean).map((c) => `${c.toUpperCase()}.`).join(' ');
