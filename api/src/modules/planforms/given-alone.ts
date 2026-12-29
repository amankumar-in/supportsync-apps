// Which filled plan forms hold something that a young person said in private: the answer to a question that is asked without a parent (substance use, safety at home, pregnancy). Between 12 and 17 such a form
// stays closed to parents and helpers wherever they get papers (`formAloneSql` in documents/minor-rules.ts). It makes no difference who filled the box in, or whether it was typed by hand.
import { now } from '../../lib/clock.js';
import { ageOn, toDay } from '../clinical/rules.js';
import { isMinorAge, underOwnAge } from '../documents/minor-rules.js';
import * as formH from './own-to-form-h.js';

type Filled = { text?: Record<string, string>; checks?: Record<string, string>; assessment?: { alone?: string[] } };
const BOXES = new Map<string, readonly string[]>([[formH.sha256, formH.ALONE]]);

/** The same question as `formAloneSql`, for a record that is already read. */
export const closedToParents = (form: Record<string, unknown>, born: unknown): boolean => {
  if (!(form.private_answers ?? form.form_kind === 'assessment')) return false; if (!born) return true; const age = ageOn(toDay(born as string | Date)!, toDay((form.created_at as string | Date | null) ?? now())!); return isMinorAge(age) && !underOwnAge(age);
};
export function holdsPrivate(blank: unknown, entries: Filled | null | undefined): boolean {
  return [...(BOXES.get(String(blank)) ?? []), ...(entries?.assessment?.alone ?? [])].some((name) => Boolean(entries?.text?.[name]?.trim() || entries?.checks?.[name]));
}
