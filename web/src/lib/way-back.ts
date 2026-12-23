// A document (a form, a note, a care plan) is opened from many places. Its way back leads to where the person came from, and the menu marks that place.
import { useEffect, useState, useSyncExternalStore } from 'react';
import { useLocation } from 'react-router';

let before: string | null = null; let current: string | null = null;
let marked: string | null = null; const listeners = new Set<() => void>();
const mark = (path: string | null) => { if (marked === path) return; marked = path; for (const l of listeners) l(); };
/** Called by the frame at each change of page. */
export function useTrail() { const { pathname, search } = useLocation(); useEffect(() => { const here = pathname + search; if (current === here) return; if (current?.split('?')[0] !== pathname) before = current; current = here; }, [pathname, search]); }
/** The place the menu marks instead of the address, while a document is open. */
export const useMarked = () => useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => marked);

export interface WayBack { to: string; label: string }
const PLACES: Array<[RegExp, string]> = [[/^\/$/, 'Home'], [/^\/o\/member\/[^/]+$/, 'Member'], [/^\/forms$/, 'Assessments'], [/^\/forms\/responses$/, 'Form responses'], [/^\/notes$/, 'Notes'], [/^\/notes\/groups\/[^/]+$/, 'Group session'], [/^\/care-plans$/, 'Care plans'], [/^\/tasks$/, 'Tasks'], [/^\/calendar(\/|$)/, 'Calendar'], [/^\/approvals$/, 'Approvals'], [/^\/supervision$/, 'Supervision'], [/^\/orders$/, 'Orders and results'], [/^\/medications$/, 'Medications']];
const placeOf = (address: string | null): WayBack | null => { const path = address?.split('?')[0]; const known = path && PLACES.find(([is]) => is.test(path)); return known ? { to: address!, label: known[1] } : null; };
const KEY = 'supportsync.from';

/** Where this document goes back to: the page it was opened from, also after a reload, and `otherwise` when it was opened by a link. `on` is false for a document shown inside another page. */
export function useWayBack(otherwise: WayBack, on = true): WayBack {
  const { pathname } = useLocation();
  const find = (): { at: string; way: WayBack | null } => {
    const from = placeOf(current?.split('?')[0] === pathname ? before : current); if (from) { sessionStorage.setItem(KEY, JSON.stringify({ at: pathname, way: from })); return { at: pathname, way: from }; }
    try { const kept = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as { at: string; way: WayBack } | null; return { at: pathname, way: kept?.at === pathname ? kept.way : null }; } catch { return { at: pathname, way: null }; }
  };
  const [held, setHeld] = useState(find); if (held.at !== pathname) setHeld(find());
  const way = held.way ?? otherwise; const place = way.to.split('?')[0]!;
  useEffect(() => { if (!on) return undefined; mark(place); return () => mark(null); }, [place, on]);
  return way;
}
