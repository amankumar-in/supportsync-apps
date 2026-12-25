// Would this step be refused? The assistant asks the step's own route before it shows a card, so the answer comes from the same check as the
// press of the button (R-3112). While it asks, nothing is done: the route ends at the first thing it would save, and at every door to the outside, to the
// file store, to an open video room and to later work. What comes back as a refusal is a refusal; everything else is left to the person's press.
import { AsyncLocalStorage } from 'node:async_hooks';
import { HttpError } from './errors.js';

const asking = new AsyncLocalStorage<{ over: boolean }>();
/** Runs a request that only asks. */
export const askFirst = <T>(run: () => Promise<T>): Promise<T> => asking.run({ over: false }, run);
export const onlyAsking = (): boolean => asking.getStore() !== undefined;
/** Something would really happen now, so the question has its answer: the step may be tried. From here on not even a read goes through, also when somebody catches this. */
export function endsAsking(): void { const at = asking.getStore(); if (!at) return; at.over = true; throw new HttpError(409, 'only_asked', 'Nothing was done.'); }
const WRITES = /\b(insert\s+into|update\s+(only\s+)?["\w.]+(\s+(as\s+)?\w+)?\s+set|delete\s+from|merge\s+into|truncate|nextval|setval|pg_notify|create|alter|drop|copy)\b/i;
/** Called for every question to the database. */
export function readsWhileAsking(text: string): void { const at = asking.getStore(); if (at && (at.over || !/^[\s(]*(select|with|show)\b/i.test(text) || WRITES.test(text))) endsAsking(); }
