import type { VisitView } from './api';
/** What every part of the visit page gets: the visit, how to put a new answer in place, and how to run something with its error shown. */
export interface Tools { v: VisitView; set: (next: VisitView) => void; refresh: () => void; run: <T>(work: () => Promise<T>, done?: string) => Promise<T | null>; busy: boolean }
