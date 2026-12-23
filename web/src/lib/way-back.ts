// A document (a form, a note, a care plan) is opened from many places. Its way back leads to where the person came from (lib/trail.ts, as on every page), and the menu marks that place.
import { useEffect, useState, useSyncExternalStore } from 'react';
import { useLocation } from 'react-router';
import { cameFrom } from './trail';

let marked: string | null = null; const listeners = new Set<() => void>();
const mark = (path: string | null) => { if (marked === path) return; marked = path; for (const l of listeners) l(); };
/** The place the menu marks instead of the address, while a document is open. */
export const useMarked = () => useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => marked);

export interface WayBack { to: string; label: string }
/** Where this document goes back to: the page it was opened from, and `otherwise` when it was opened by a link. `on` is false for a document shown inside another page. */
export function useWayBack(otherwise: WayBack, on = true): WayBack {
  const { pathname } = useLocation(); const [held, setHeld] = useState(() => ({ at: pathname, way: cameFrom(pathname) })); if (held.at !== pathname) setHeld({ at: pathname, way: cameFrom(pathname) });
  const way = held.way ?? otherwise; const place = way.to.split('?')[0]!;
  useEffect(() => { if (!on) return undefined; mark(place); return () => mark(null); }, [place, on]);
  return way;
}
