// Files the server is still preparing: after a moment the person sees that it goes on and can stop it (shell/BulkBar.tsx draws the line).
import { useSyncExternalStore } from 'react';

export interface Waiting { id: number; since: number; stop: () => void }
let list: Waiting[] = []; let next = 0; const hearers = new Set<() => void>();
const set = (to: Waiting[]) => { list = to; hearers.forEach((h) => h()); };
/** Says that something is on its way once it has taken longer than a moment. Returns the end of it. */
export function waitFor(stop: () => void): () => void {
  const id = ++next; const since = Date.now(); const t = window.setTimeout(() => set([...list, { id, since, stop }]), 1200);
  return () => { window.clearTimeout(t); if (list.some((w) => w.id === id)) set(list.filter((w) => w.id !== id)); };
}
export const useWaiting = (): Waiting[] => useSyncExternalStore((h) => { hearers.add(h); return () => hearers.delete(h); }, () => list);
