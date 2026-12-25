import { useRef, useSyncExternalStore, type MouseEvent } from 'react';

/** The list on screen whose rows can be chosen by finger (platform/DataTable.tsx), so that the list's "…" menu can offer "Select". */
export interface Choosing { on: boolean; start: () => void; stop: () => void }
let current: { id: object; list: Choosing } | null = null; const heard = new Set<() => void>();
const tell = () => heard.forEach((f) => f());
export const offerChoosing = (id: object, list: Choosing) => { current = { id, list }; tell(); return () => { if (current?.id === id) { current = null; tell(); } }; };
export const useChoosing = () => useSyncExternalStore((f) => { heard.add(f); return () => heard.delete(f); }, () => current?.list ?? null);

/** Choosing by finger in a list that is no table, as platform/DataTable.tsx does it: hold a row, then a tap marks or unmarks it
 *  and opens nothing. `box` is the checkbox, which answers for itself. */
export function useHold(box: string) {
  const press = useRef<number | undefined>(undefined); const justHeld = useRef(false);
  return (choosing: boolean, hold: () => void, toggle: () => void) => {
    const end = () => window.clearTimeout(press.current);
    return {
      onTouchStart: () => { end(); justHeld.current = false; if (!choosing) press.current = window.setTimeout(() => { justHeld.current = true; hold(); }, 550); },
      onTouchEnd: end, onTouchMove: end, onTouchCancel: end,
      onContextMenu: (e: MouseEvent) => e.preventDefault(),
      onClickCapture: (e: MouseEvent) => {
        // The tap that ends the hold is not a second tap.
        if (justHeld.current) { justHeld.current = false; e.preventDefault(); e.stopPropagation(); return; }
        if (!choosing || (e.target as Element).closest(box)) return; e.preventDefault(); e.stopPropagation(); toggle();
      },
    };
  };
}
