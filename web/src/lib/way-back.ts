// A document (a form, a note, a care plan) belongs to a place on its member. Its way back leads there (lib/trail.ts), and the menu marks the area it was opened from.
import { useEffect, useSyncExternalStore } from 'react';
import type { Crumb } from './trail';

let marked: readonly string[] = []; const listeners = new Set<() => void>();
const mark = (paths: readonly string[]) => { if (marked.join() === paths.join()) return; marked = paths; for (const l of listeners) l(); };
/** The places an open document stands under, the nearest first. */
export const useMarked = () => useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => marked);

export interface WayBack extends Crumb { above?: Crumb[] }
/** Tells the menu where this document stands (`standing` in shell/nav.tsx decides what it marks). `on` is false for a document shown inside another page. */
export function useWayBack<T extends WayBack>(parent: T, on = true): T {
  const places = [parent, ...(parent.above ?? [])].map((c) => c.to.split('?')[0]!).join();
  useEffect(() => { if (!on) return undefined; mark(places.split(',')); return () => mark([]); }, [places, on]);
  return parent;
}
