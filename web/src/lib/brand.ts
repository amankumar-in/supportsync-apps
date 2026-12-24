// The agency's color and browser icon, for pages outside the staff app: the member website and the sign-in page. The staff app takes them from the agency itself (App.tsx).
import { createContext, useContext, useEffect } from 'react';

export const BrandContext = createContext<(color: string | undefined) => void>(() => undefined);

/** The picture in the browser tab and on a phone's home screen; null puts the usual one back. */
export function setPageIcon(url: string | null | undefined): void {
  for (const link of document.querySelectorAll<HTMLLinkElement>('link[rel="icon"], link[rel="apple-touch-icon"]')) {
    const usual = link.dataset.usual ?? (link.dataset.usual = `${link.type}|${link.getAttribute('href')}`); const cut = usual.indexOf('|');
    link.type = url ? 'image/png' : usual.slice(0, cut); link.href = url || usual.slice(cut + 1);
  }
}
/** Shows the page in this color and with this icon. Nothing changes while they are not known; null is an agency without one, or no agency. */
export function useBrand(color: string | null | undefined, icon?: string | null): void {
  const set = useContext(BrandContext); useEffect(() => { if (color !== undefined) set(color ?? undefined); }, [color, set]);
  useEffect(() => { if (color !== undefined || icon !== undefined) setPageIcon(icon); }, [color, icon]);
}
