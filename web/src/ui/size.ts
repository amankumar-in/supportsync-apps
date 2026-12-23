import { useSyncExternalStore } from 'react';

/** The four sizes of the page frame (styles/tokens.css). Use a CSS media query where that is enough; use this when a part must not exist at a size. */
export type Size = 'web' | 'tablet' | 'upright' | 'phone';
const QUERIES = ['(max-width: 600px)', '(max-width: 900px)', '(max-width: 1220px)'].map((q) => window.matchMedia(q));
const read = (): Size => (QUERIES[0]!.matches ? 'phone' : QUERIES[1]!.matches ? 'upright' : QUERIES[2]!.matches ? 'tablet' : 'web');
const listen = (changed: () => void) => { QUERIES.forEach((q) => q.addEventListener('change', changed)); return () => QUERIES.forEach((q) => q.removeEventListener('change', changed)); };
export const useSize = () => useSyncExternalStore(listen, read);
