// Which urgent safety tasks the page in front of the person already shows, so that the red line of the shell does not say the same thing twice (shell/CalendarAlerts.tsx).
import { useEffect, useSyncExternalStore } from 'react';

const shown = new Map<string, number>(); const listeners = new Set<() => void>(); let list = '';
const tell = () => { const next = [...shown.keys()].sort().join(); if (next === list) return; list = next; for (const l of listeners) l(); };
/** The page shows these tasks as long as the caller stands on it. */
export function useSaidHere(taskIds: string[]): void {
  const key = taskIds.join();
  useEffect(() => {
    const ids = key ? key.split(',') : []; for (const id of ids) shown.set(id, (shown.get(id) ?? 0) + 1); tell();
    return () => { for (const id of ids) { const n = (shown.get(id) ?? 1) - 1; if (n) shown.set(id, n); else shown.delete(id); } tell(); };
  }, [key]);
}
/** The task IDs, joined with commas. */
export const useShownHere = (): string => useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => list);
