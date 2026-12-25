/** A box that holds something its field does not take keeps it, and the field of the form around it refuses the save with the box's own
 *  words (ui/antd.tsx, 13). Number boxes, date and time pickers and the date of birth report here. */
import { createContext, useContext, useEffect, useId, useLayoutEffect } from 'react';

export const FieldProblem = createContext<((id: string, problem: string | null | undefined) => void) | null>(null);

/** Tells the field around this box what is wrong with it, or null. Told only when it changes: telling on every drawing would draw the field again, without end. */
export function useFieldProblem(problem: string | null) {
  const id = useId(); const field = useContext(FieldProblem);
  useLayoutEffect(() => { field?.(id, problem); }, [field, id, problem]);
  useEffect(() => () => { field?.(id, undefined); }, [field, id]);
  return { id, inForm: field !== null };
}
