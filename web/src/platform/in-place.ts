import { createContext } from 'react';

/** Starts a new record of another type from inside a form, in the same drawer. Null where no form can hold one. `words`: what was typed in the search. */
export type StartInPlace = (object: string, words: string, done: (record: { id: string; name: string }) => void) => void;
export const InPlace = createContext<StartInPlace | null>(null);
