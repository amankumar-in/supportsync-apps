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

/** A few keys for a day counted from today: "t" is today, "+7" a week ahead, "-3" three days ago; w, m and y count weeks, months and years ("+2w", "t+1m"). Null when the text is none of these.
 *  `now` is the agency's clock. Precedent: the date fields of Epic and Quicken. */
export function dayShortcut(text: string, now: () => Dayjs): Dayjs | null {
  const at = /^(?:t|today|n|now)?\s*(?:([+-])\s*(\d{1,4})\s*([dwmy])?)?$/i.exec(text.trim()); if (!at || !text.trim()) return null;
  const by = at[2] ? Number(at[2]) * (at[1] === '-' ? -1 : 1) : 0; return now().add(by, ({ w: 'week', m: 'month', y: 'year' } as const)[at[3]?.toLowerCase() as 'w'] ?? 'day');
}

/** A box that shows the weekday ("Mon, Dec 28, 2026") reads its own writing. The weekday is dropped, not checked: whoever changes the day leaves the old one standing, and the box then shows the right one. */
const WEEKDAY = /^(mon|tue|wed|thu|fri|sat|sun)[a-z]*\.?,?\s+(?=\S)/i;

/** The date in a field that is being left, read from its finished text and only when the whole text is a date: with its full year, or a day without one, which is the nearest such day. */
export function typedDate(target: EventTarget | null, formats: string[], now?: () => Dayjs, /** A field for a day that lies behind (a birth, a start) takes no day without its year. */ needsYear = false): Dayjs | null {
  const text = target instanceof HTMLInputElement ? target.value.trim() : ''; if (!text) return null; const date = dayjs(text.replace(WEEKDAY, ''), formats.map((f) => f.replace(/^d{3,4},? /, '')), true); if (date.isValid()) return date; return twoDigits(text) ?? (now ? dayShortcut(text, now) ?? (needsYear ? null : nearestDay(text, now)) : null);
}

/** A day typed without its year ("Dec 30", "12/30") is the nearest such day, before or after today: that is how people type a day close by. The box then shows it with its year, so nobody saves a year they did not see. */
/** "12/30/26" is how most people type a year, and it means 2026. It is read only from the finished text, never while typing: on the way to 04/05/1977 the box passes "04/05/19". */
function twoDigits(text: string): Dayjs | null {
  const m = /^(\d{1,2})([/-])(\d{1,2})\2(\d{2})$/.exec(text.trim()); if (!m) return null;
  const day = dayjs(`${m[1]}/${m[3]}/20${m[4]}`, 'M/D/YYYY', true); return day.isValid() ? day : null;
}
/** Whether a text is a day without its year. */
export const lacksYear = (text: string): boolean => NO_YEAR.some((f) => dayjs(`${text.trim()} 2024`, `${f} YYYY`, true).isValid());
const NO_YEAR = ['M/D', 'MM/DD', 'M-D', 'MMM D', 'MMMM D'];
function nearestDay(text: string, now: () => Dayjs): Dayjs | null {
  const today = now().startOf('day'); let best: Dayjs | null = null;
  for (const year of [today.year() - 1, today.year(), today.year() + 1]) {
    const day = dayjs(`${text.replace(WEEKDAY, '')} ${year}`, NO_YEAR.map((f) => `${f} YYYY`), true);
    if (day.isValid() && (!best || Math.abs(day.diff(today, 'day')) < Math.abs(best.diff(today, 'day')))) best = day;
  }
  return best;
}
