// Which pages of members may be in Spanish. The server says so with every answer (x-spanish): "any" where the records are made up, else the parts whose Spanish a named person read and approved (api languages/review.ts).
// A part that is not approved stands in English as a whole, never half in each language.
import { useSyncExternalStore } from 'react';

export type SpanishPart = 'site' | 'signin' | 'rights' | 'consents' | 'messages' | 'booking' | 'video' | 'forms' | 'billing' | 'public';
let heard: string | null = null; const listeners = new Set<() => void>();
/** `weak`: an answer that belongs to no agency counts only until one of an agency came. */
export function hearSpanish(response: Response, weak = false): void {
  const said = response.headers.get('x-spanish'); if (!said || said === heard || (weak && heard !== null)) return; heard = said; listeners.forEach((l) => l());
}
const may = (part: SpanishPart): boolean => heard === null || heard === 'any' || heard.split(' ').includes(part);
export const useSpanishIn = (part: SpanishPart): boolean => useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, () => may(part));
/** The language to show: the wanted one, or English where the Spanish of this part is not approved. */
export function useSpanish<L extends string>(part: SpanishPart, wanted: L): L { const ok = useSpanishIn(part); return wanted === 'es' && !ok ? 'en' as L : wanted; }
