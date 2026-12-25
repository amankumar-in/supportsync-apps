// The audit trail and the files of a record that has a page of its own open in a side panel on that page (RecordPanels.tsx, mounted once in the shell).
// A page offers them with `historyItem` and `filesItem` (FieldValue.tsx) and adds nothing else.
export interface Shown { what: 'history' | 'files'; object: string; id: string }
let shown: Shown | null = null; const heard = new Set<() => void>();
export const showRecordPanel = (next: Shown | null) => { shown = next; heard.forEach((f) => f()); };
export const recordPanel = () => shown;
export const onRecordPanel = (f: () => void) => { heard.add(f); return () => { heard.delete(f); }; };
