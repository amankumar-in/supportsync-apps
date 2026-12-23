import dayjs, { type Dayjs } from 'dayjs';
import customParseFormat from 'dayjs/plugin/customParseFormat';

dayjs.extend(customParseFormat);

// The ways a person may type a date. The first is how it is shown; the rest are accepted and rewritten to it.
// No way with a two-digit year may stand here: the picker reads the text at every key, takes "04/05/19" for 2019 on the way to 04/05/1977, and keeps it.
export const DATE_FORMATS = ['MM/DD/YYYY', 'M/D/YYYY', 'MM-DD-YYYY', 'M-D-YYYY', 'MMDDYYYY', 'YYYY-MM-DD', 'MMM D, YYYY', 'MMMM D, YYYY'];
/** The same list for a picker that shows its date another way. */
export const dateFormats = (shown: string): string[] => [shown, ...DATE_FORMATS.filter((f) => f !== shown)];
export const DATETIME_FORMATS = ['MMM D, YYYY h:mm A', ...DATE_FORMATS.flatMap((d) => [`${d} h:mm A`, `${d} h:mm a`])];

/** The ways a person may type a time, always with AM or PM: the picker reads "9:15" on the way to "9:15 PM", and would finish it as AM. */
export const TIME_FORMATS = ['h:mm A', 'h:mm a', 'h:mmA', 'h:mma', 'h A', 'h a', 'hA', 'ha'];

/** The date in a field that is being left, read from its finished text and only when the whole text is a date with its full year. */
export function typedDate(target: EventTarget | null, formats: string[]): Dayjs | null {
  const text = target instanceof HTMLInputElement ? target.value.trim() : ''; if (!text) return null; const date = dayjs(text, formats, true); return date.isValid() ? date : null;
}
