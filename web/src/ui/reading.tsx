// Settings read as text first (precedent: Stripe, Business details). A group of settings shows what is set as words and has
// one "Edit" button; pressing it turns the words into the controls, which save as before. Nothing changes by a stray press,
// and a page of settings reads like a list of what is set.
// A page of settings puts `GroupsEdit` around itself; every `Section` (ui/Page.tsx) inside is then such a group.
// A control asks `useReading()` and shows `Shown` instead of itself; what cannot say itself in words is shown as it is and cannot be pressed.
import { createContext, useContext, type ReactNode } from 'react';

/** Whether the group around a setting is being read (before "Edit" was pressed). */
export const Reading = createContext(false);
export const useReading = () => useContext(Reading);
/** Inside it every section is a group of settings. */
export const GroupsEdit = createContext(false);
/** A value of a setting as words. */
/** `empty`: nothing is set, so a row of several empty boxes says it once. `fixed`: this person may not change it, so a group of such values offers no Edit. */
/** Words that help only while something is typed: they are left out while the group is read. */
export function WhileEditing({ children }: { children: ReactNode }) { return useReading() ? null : <>{children}</>; }
export function Shown({ children, empty, fixed }: { children: ReactNode; empty?: boolean; fixed?: boolean }) { return <span className="pg-shown" data-shown data-empty={empty ? '' : undefined} data-fixed={fixed ? '' : undefined}>{children}</span>; }
