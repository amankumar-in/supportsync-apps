import { useSyncExternalStore } from 'react';

/** The four sizes of the page frame (styles/design.css). Use a CSS media query where that is enough; use this when a part must not exist at a size. */
export type Size = 'web' | 'tablet' | 'upright' | 'phone';
const QUERIES = ['(max-width: 600px)', '(max-width: 900px)', '(max-width: 1220px)'].map((q) => window.matchMedia(q));
const read = (): Size => (QUERIES[0]!.matches ? 'phone' : QUERIES[1]!.matches ? 'upright' : QUERIES[2]!.matches ? 'tablet' : 'web');
const listen = (changed: () => void) => { QUERIES.forEach((q) => q.addEventListener('change', changed)); return () => QUERIES.forEach((q) => q.removeEventListener('change', changed)); };
export const useSize = () => useSyncExternalStore(listen, read);

/** How a short form or list opens: from the right on a computer, and on a phone from below, only as high as what is in it, with the page still visible behind it (`ss-from-below`). Long ones, such as an open task, keep the whole screen. */
export function useShortPanel(width: number): { placement: 'right' | 'bottom'; size: number | 'auto'; className: string } {
  const phone = useSize() === 'phone';
  return phone ? { placement: 'bottom', size: 'auto', className: 'ss-from-below' } : { placement: 'right', size: width, className: '' };
}
