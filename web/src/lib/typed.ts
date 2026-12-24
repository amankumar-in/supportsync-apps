// What was typed stays when the session ends (WCAG 2.2.1; precedent: the draft that Gmail and GitHub bring back after signing in again). At that moment, and only
// then, the open forms put what the person changed into this browser tab, sealed with a key that the server gives to the same person after signing in
// (api/src/lib/typed-key.ts). The form fills in when it opens again. Signing out by oneself keeps nothing, and neither does a tab with a restricted record open.
import dayjs from 'dayjs';
import { useEffect, useRef } from 'react';
import { restrictedOpening } from './restricted';

const STORE = 'supportsync.typed'; const HELD = 'supportsync:typed-held'; const HOURS = 24;
/** Never kept: what proves who somebody is. */
const SECRET = /password|passcode|passphrase|secret|token|signature|^(pin|code|otp|ssn)$|recovery/i;
type Name = Array<string | number>;
export interface Part { name: Name; value: unknown }
interface Kept { where: string; id: string; parts: Part[] }
interface Source { id: string; read: () => Part[] }

let about = ''; let key: CryptoKey | null = null; let holds = '';
const sources = new Set<Source>(); let waiting: Kept[] = [];
const where = () => `${about}|${location.pathname}`;

/** Files and drawings stay behind: only words, numbers, choices and dates can be kept. */
const plain = (v: unknown): boolean => v === null || ['string', 'number', 'boolean'].includes(typeof v) || dayjs.isDayjs(v) || (Array.isArray(v) ? v.every(plain) : typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype && Object.values(v).every((x) => x === undefined || plain(x)));
const packed = (v: unknown): unknown => (dayjs.isDayjs(v) ? { $day: v.format('YYYY-MM-DDTHH:mm:ss.SSSZ') } : Array.isArray(v) ? v.map(packed) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, packed(x)])) : v);
const unpacked = (v: unknown): unknown => (Array.isArray(v) ? v.map(unpacked) : v && typeof v === 'object' ? ('$day' in v ? dayjs(String(v.$day)) : Object.fromEntries(Object.entries(v).map(([k, x]) => [k, unpacked(x)]))) : v);
const base64 = (b: Uint8Array) => btoa(Array.from(b, (x) => String.fromCharCode(x)).join('')); const bytes = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** The session is over: the open forms are put away. Read at once, before the page goes; the caller waits for the promise before leaving. */
export async function keepTyped(): Promise<void> {
  if (!key || restrictedOpening()) return;
  const at = where(); const kept: Kept[] = [];
  for (const s of sources) { const parts = s.read().filter((p) => !p.name.some((n) => SECRET.test(String(n))) && p.value !== undefined && plain(p.value)); if (parts.length) kept.push({ where: at, id: s.id, parts }); }
  if (!kept.length) return;
  try {
    const iv = crypto.getRandomValues(new Uint8Array(12)); const text = new TextEncoder().encode(JSON.stringify(packed([...waiting, ...kept])));
    const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, text));
    sessionStorage.setItem(STORE, JSON.stringify({ iv: base64(iv), words: base64(sealed), at: Date.now() }));
  } catch { /* A browser without room or without encryption keeps nothing. */ }
}
/** The person signed out, or left quickly: nothing stays. */
export function dropTyped() { waiting = []; key = null; holds = ''; sessionStorage.removeItem(STORE); }
export const hasTyped = (): boolean => sessionStorage.getItem(STORE) !== null;

/** Somebody is signed in, with their key and what they work for (the agency, or the member a helper acts for). What another person left is dropped unread. */
export async function holdTyped(secret: string, forWhom: string): Promise<void> {
  about = forWhom; if (holds === secret || !crypto.subtle) return; holds = secret; key = null;
  const mine = await crypto.subtle.importKey('raw', bytes(secret), 'AES-GCM', false, ['encrypt', 'decrypt']); if (holds !== secret) return; key = mine;
  const stored = sessionStorage.getItem(STORE); sessionStorage.removeItem(STORE); if (!stored) return;
  try {
    const { iv, words, at } = JSON.parse(stored) as { iv: string; words: string; at: number }; if (Date.now() - at > HOURS * 3_600_000) return;
    waiting = unpacked(JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes(iv) }, mine, bytes(words))))) as Kept[];
    window.dispatchEvent(new Event(HELD));
  } catch { /* Sealed for somebody else, or damaged. */ }
}

/** One open form or field. `match` finds what was kept for it on this page, `put` fills it in. */
export function watchTyped(source: Source, match: (id: string, parts: Part[]) => boolean, put: (parts: Part[]) => void): () => void {
  sources.add(source);
  const take = () => { const at = where(); const mine = waiting.find((k) => k.where === at && match(k.id, k.parts)); if (mine) { waiting = waiting.filter((k) => k !== mine); put(mine.parts); } };
  // A moment later, so that a page which fills its form with the record on file has done so.
  const timer = window.setTimeout(take, 150); const held = () => window.setTimeout(take, 150); window.addEventListener(HELD, held);
  return () => { window.clearTimeout(timer); window.removeEventListener(HELD, held); sources.delete(source); };
}
/** A text of its own, outside a form: `useTyped('note', note, setNote)`. */
export function useTyped(id: string, value: string, set: (value: string) => void) {
  const now = useRef({ value, set }); useEffect(() => { now.current = { value, set }; });
  useEffect(() => watchTyped({ id, read: () => (now.current.value.trim() ? [{ name: [id], value: now.current.value }] : []) }, (kept) => kept === id, ([part]) => { if (!now.current.value.trim() && typeof part?.value === 'string') now.current.set(part.value); }), [id]);
}
