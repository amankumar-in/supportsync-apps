import { useSyncExternalStore } from 'react';

/** The list on screen whose rows can be chosen by finger (platform/DataTable.tsx), so that the list's "…" menu can offer "Select". */
export interface Choosing { on: boolean; start: () => void; stop: () => void }
let current: { id: object; list: Choosing } | null = null; const heard = new Set<() => void>();
const tell = () => heard.forEach((f) => f());
export const offerChoosing = (id: object, list: Choosing) => { current = { id, list }; tell(); return () => { if (current?.id === id) { current = null; tell(); } }; };
export const useChoosing = () => useSyncExternalStore((f) => { heard.add(f); return () => heard.delete(f); }, () => current?.list ?? null);
