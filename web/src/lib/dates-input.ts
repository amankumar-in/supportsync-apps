import dayjs, { type Dayjs } from 'dayjs';
import customParseFormat from 'dayjs/plugin/customParseFormat';

dayjs.extend(customParseFormat);

// The ways a person may type a date. The first is how it is shown; the rest are accepted and rewritten to it.
// No way with a two-digit year may stand here: the picker reads the text at every key, takes "04/05/19" for 2019 on the way to 04/05/1977, and keeps it.
export const DATE_FORMATS = ['MM/DD/YYYY', 'M/D/YYYY', 'MM-DD-YYYY', 'M-D-YYYY', 'MMDDYYYY', 'YYYY-MM-DD', 'MMM D, YYYY', 'MMMM D, YYYY'];
/** The same list for a picker that shows its date another way. */
export const dateFormats = (shown: string): string[] => [shown, ...DATE_FORMATS.filter((f) => f !== shown)];
export const DATETIME_FORMATS = ['MMM D, YYYY h:mm A', ...DATE_FORMATS.flatMap((d) => [`${d} h:mm A`, `${d} h:mm a`, `${d} hh:mm A`, `${d} hh:mm a`])];

/** The ways a person may type a time, always with AM or PM: the picker reads "9:15" on the way to "9:15 PM", and would finish it as AM. */
export const TIME_FORMATS = ['h:mm A', 'h:mm a', 'h:mmA', 'h:mma', 'h A', 'h a', 'hA', 'ha', 'hh:mm A', 'hh:mm a', 'hh:mmA', 'hh:mma'];

/** A few keys for a day counted from today: "t" is today, "+7" a week ahead, "-3" three days ago; w, m and y count weeks, months and years ("+2w", "t+1m"). Null when the text is none of these.
 *  `now` is the agency's clock. Precedent: the date fields of Epic and Quicken. */
export function dayShortcut(text: string, now: () => Dayjs): Dayjs | null {
  const at = /^(?:t|today|n|now)?\s*(?:([+-])\s*(\d{1,4})\s*([dwmy])?)?$/i.exec(text.trim()); if (!at || !text.trim()) return null;
  const by = at[2] ? Number(at[2]) * (at[1] === '-' ? -1 : 1) : 0; return now().add(by, ({ w: 'week', m: 'month', y: 'year' } as const)[at[3]?.toLowerCase() as 'w'] ?? 'day');
}

/** A box that shows the weekday ("Mon, Dec 28, 2026") reads its own writing. The weekday is dropped, not checked: whoever changes the day leaves the old one standing, and the box then shows the right one. */
const WEEKDAY = /^(mon|tue|wed|thu|fri|sat|sun)[a-z]*\.?,?\s+(?=\S)/i;

/** What a person typed into a date field: the whole date with its year; where `guess` allows it, a month and day mean the nearest such day. */
export function typedDate(typed: string, formats: string[], now?: () => Dayjs, guess = false): Dayjs | null {
  const text = typed.trim(); if (!text) return null; const date = dayjs(text.replace(WEEKDAY, ''), formats.map((f) => f.replace(/^d{3,4},? /, '')), true); return date.isValid() ? date : now && guess ? nearestDay(text, now) : null;
}
const NO_YEAR = ['M/D', 'MM/DD', 'M-D', 'MMM D', 'MMMM D'];
function nearestDay(text: string, now: () => Dayjs): Dayjs | null {
  const [, day, time] = /^(.+?)(?:,?\s+(\d{1,2}(?::\d{2})?\s*[ap]m))?$/i.exec(text.replace(WEEKDAY, '')) ?? []; const today = now().startOf('day'); let best: Dayjs | null = null;
  for (const year of [today.year() - 1, today.year(), today.year() + 1]) {
    const at = dayjs(`${day} ${year}`, NO_YEAR.map((f) => `${f} YYYY`), true);
    if (at.isValid() && (!best || Math.abs(at.diff(today, 'day')) < Math.abs(best.diff(today, 'day')))) best = at;
  }
  if (!best || !time) return best;
  const clock = dayjs(time.toUpperCase().replace(/\s/g, ''), ['h:mmA', 'hA'], true); return clock.isValid() ? best.hour(clock.hour()).minute(clock.minute()) : null;
}
