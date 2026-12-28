// A document (a form, a note, a care plan) belongs to a place on its member. Its way back leads there (lib/trail.ts), and the menu marks the area it was opened from.
import { useEffect, useState, useSyncExternalStore } from 'react';
import { useLocation } from 'react-router';
import { levelUp, type Crumb } from './trail';

let marked: string | null = null; const listeners = new Set<() => void>();
const mark = (path: string | null) => { if (marked === path) return; marked = path; for (const l of listeners) l(); };
/** The place the menu marks instead of the address, while a document is open. */
export const useMarked = () => useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => marked);

export interface WayBack extends Crumb { above?: Crumb[] }
/** Marks in the menu where this document belongs: the queue it was opened from, or the list of the page it stands under. `on` is false for a document shown inside another page. */
export function useWayBack(parent: WayBack, on = true): WayBack {
  const { pathname } = useLocation(); const find = () => { const up = levelUp(pathname, parent); return (up.queue ? up.to : parent.to).split('?')[0]!; };
  const [held, setHeld] = useState(() => ({ at: `${pathname} ${parent.to}`, place: find() })); if (held.at !== `${pathname} ${parent.to}`) setHeld({ at: `${pathname} ${parent.to}`, place: find() });
  const place = held.place;
  useEffect(() => { if (!on) return undefined; mark(place); return () => mark(null); }, [place, on]);
  return parent;
}
