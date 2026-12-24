// The app is closed for planned maintenance: the server answers every request with 503 and says until when.
// The page underneath stays as it is, so nothing typed is lost, and comes back by itself (shell/Closed.tsx).
import { useSyncExternalStore } from 'react';

export interface ClosedFor { until: string }
let now: ClosedFor | null = null; const told = new Set<() => void>();
const tell = (next: ClosedFor | null) => { if (next?.until === now?.until) return; now = next; told.forEach((f) => f()); };
/** Called with every refused answer of the server. */
export const noteClosed = (status: number, body: { code?: string; until?: string } | null) => { if (status === 503 && body?.code === 'maintenance') tell({ until: body.until ?? '' }); };
export const reopened = () => tell(null);
export const useClosed = () => useSyncExternalStore((f) => { told.add(f); return () => { told.delete(f); }; }, () => now);
