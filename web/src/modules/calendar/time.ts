// Dates and times for the calendar. Everything on screen is drawn in one chosen time zone (the
// person's, or the agency's), whatever the browser's own zone is. Days are 'YYYY-MM-DD' strings and
// moments are ISO instants; nothing here relies on the browser's local time.
import type { CalSettings, ViewKey } from './types';

export type Day = string;
const pad = (n: number) => String(n).padStart(2, '0');

const partsCache = new Map<string, Intl.DateTimeFormat>();
function partsFormat(tz: string): Intl.DateTimeFormat {
  let f = partsCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    partsCache.set(tz, f);
  }
  return f;
}
export interface Parts { y: number; m: number; d: number; h: number; mi: number; s: number }

/** The wall-clock reading of a moment in a time zone. */
export function zoned(instant: Date | string | number, tz: string): Parts {
  const out: Record<string, number> = {};
  for (const part of partsFormat(tz).formatToParts(new Date(instant))) if (part.type !== 'literal') out[part.type] = Number(part.value);
  return { y: out.year!, m: out.month!, d: out.day!, h: out.hour! % 24, mi: out.minute!, s: out.second! };
}
export const dayOf = (instant: Date | string | number, tz: string): Day => { const p = zoned(instant, tz); return `${p.y}-${pad(p.m)}-${pad(p.d)}`; };
export const minuteOf = (instant: Date | string | number, tz: string): number => { const p = zoned(instant, tz); return p.h * 60 + p.mi; };

/** The moment a wall-clock time happens in a zone. A time skipped by daylight saving moves forward to the next real time. */
export function instantAt(day: Day, minutes: number, tz: string): Date {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  const wanted = Date.UTC(y, m - 1, d, 0, minutes);
  let guess = wanted;
  for (let i = 0; i < 3; i++) {
    const p = zoned(guess, tz);
    const shown = Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi);
    if (shown === wanted) break;
    guess += wanted - shown;
  }
  return new Date(guess);
}
export const startOfDay = (day: Day, tz: string) => instantAt(day, 0, tz);

const utc = (day: Day) => { const [y, m, d] = day.split('-').map(Number) as [number, number, number]; return new Date(Date.UTC(y, m - 1, d)); };
const fromUtc = (date: Date): Day => `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
export const addDays = (day: Day, n: number): Day => { const d = utc(day); d.setUTCDate(d.getUTCDate() + n); return fromUtc(d); };
export function addMonths(day: Day, n: number): Day {
  const d = utc(day); const date = d.getUTCDate();
  d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + n);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(date, last));
  return fromUtc(d);
}
export const weekday = (day: Day): number => utc(day).getUTCDay();
export const diffDays = (a: Day, b: Day): number => Math.round((utc(b).getTime() - utc(a).getTime()) / 86_400_000);
export const startOfWeek = (day: Day, weekStart: number): Day => addDays(day, -((weekday(day) - weekStart + 7) % 7));
export const startOfMonth = (day: Day): Day => `${day.slice(0, 8)}01`;
export const daysInMonth = (day: Day): number => { const d = utc(day); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate(); };
export const today = (tz: string): Day => dayOf(Date.now(), tz);
export const isDay = (value: unknown): value is Day => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(utc(value).getTime());
export function daysFrom(start: Day, count: number): Day[] { return Array.from({ length: count }, (_, i) => addDays(start, i)); }

/** ISO week number (weeks start on Monday, week 1 holds the first Thursday). */
export function weekNumber(day: Day): number {
  const d = utc(day);
  d.setUTCDate(d.getUTCDate() + 4 - (d.getUTCDay() || 7));
  const yearStart = Date.UTC(d.getUTCFullYear(), 0, 1);
  return Math.ceil(((d.getTime() - yearStart) / 86_400_000 + 1) / 7);
}

// ----- Words -----
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const monthName = (day: Day, short = false) => { const name = MONTHS[Number(day.slice(5, 7)) - 1]!; return short ? name.slice(0, 3) : name; };
export const dayName = (day: Day, short = false) => { const name = DAYS[weekday(day)]!; return short ? name.slice(0, 3) : name; };
export const weekdayName = (index: number, short = false) => (short ? DAYS[index % 7]!.slice(0, 3) : DAYS[index % 7]!);
export const dayNumber = (day: Day) => Number(day.slice(8, 10));
export const yearOf = (day: Day) => Number(day.slice(0, 4));
/** "Tuesday, March 14, 2027" */
export const longDate = (day: Day) => `${dayName(day)}, ${monthName(day)} ${dayNumber(day)}, ${yearOf(day)}`;
/** "Tue, Mar 14" */
export const shortDate = (day: Day, withYear = false) => `${dayName(day, true)}, ${monthName(day, true)} ${dayNumber(day)}${withYear ? `, ${yearOf(day)}` : ''}`;

export type TimeFormat = '12h' | '24h';
/** Minutes after midnight as a clock time: "3 PM", "3:30 PM" or "15:30". */
export function clock(minutes: number, format: TimeFormat, compact = false): string {
  const m = ((Math.round(minutes) % 1440) + 1440) % 1440;
  const h = Math.floor(m / 60); const mi = m % 60;
  if (format === '24h') return `${pad(h)}:${pad(mi)}`;
  const h12 = h % 12 === 0 ? 12 : h % 12;
  const suffix = h < 12 ? 'AM' : 'PM';
  return compact ? `${h12}${mi ? `:${pad(mi)}` : ''}${suffix === 'AM' ? 'am' : 'pm'}` : `${h12}${mi ? `:${pad(mi)}` : ''} ${suffix}`;
}
export const timeOf = (instant: string | Date, tz: string, format: TimeFormat, compact = false) => clock(minuteOf(instant, tz), format, compact);
/** "3 – 4 PM", "11:30 AM – 12:15 PM", "15:00 – 16:00" */
export function timeRange(start: string | Date, end: string | Date, tz: string, format: TimeFormat): string {
  const a = minuteOf(start, tz); const b = minuteOf(end, tz);
  if (format === '24h') return `${clock(a, format)} – ${clock(b, format)}`;
  const sameHalf = a < 720 === b < 720 && dayOf(start, tz) === dayOf(end, tz);
  return `${sameHalf ? clock(a, format).replace(/ (AM|PM)$/, '') : clock(a, format)} – ${clock(b, format)}`;
}
/** A full, readable "when" for popovers and screen readers. */
export function whenText(event: { start_at: string; end_at: string; all_day?: boolean; start_date?: string | null; end_date?: string | null }, tz: string, format: TimeFormat): string {
  if (event.all_day) {
    const from = event.start_date ?? dayOf(event.start_at, tz); const to = event.end_date ?? from;
    return from === to ? longDate(from) : `${shortDate(from)} – ${shortDate(to, true)}`;
  }
  const from = dayOf(event.start_at, tz); const to = dayOf(new Date(new Date(event.end_at).getTime() - 1), tz);
  if (from === to) return `${longDate(from)} · ${timeRange(event.start_at, event.end_at, tz, format)}`;
  return `${shortDate(from)}, ${timeOf(event.start_at, tz, format)} – ${shortDate(to, true)}, ${timeOf(event.end_at, tz, format)}`;
}
export function durationText(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  if (minutes % 1440 === 0) return `${minutes / 1440} ${minutes === 1440 ? 'day' : 'days'}`;
  const h = Math.floor(minutes / 60); const m = minutes % 60;
  return m ? `${h} hr ${m} min` : `${h} ${h === 1 ? 'hour' : 'hours'}`;
}
export const minutesBetween = (a: string | Date, b: string | Date) => Math.round((new Date(b).getTime() - new Date(a).getTime()) / 60000);

/** Short zone label such as "PST" or "GMT-8", and the offset in minutes, at a moment. */
export function zoneLabel(tz: string, at: Date | string | number = Date.now()): string {
  try {
    const part = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'short' }).formatToParts(new Date(at)).find((p) => p.type === 'timeZoneName');
    return part?.value ?? tz;
  } catch { return tz; }
}
export function zoneOffset(tz: string, at: Date | string | number = Date.now()): number {
  const p = zoned(at, tz); const t = new Date(at);
  return Math.round((Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi) - Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate(), t.getUTCHours(), t.getUTCMinutes())) / 60000);
}
export const zoneCity = (tz: string) => tz.split('/').pop()!.replace(/_/g, ' ');
/** A time zone in words, said once: "Pacific Time (Los Angeles)". */
export function zoneName(tz: string, lang: 'en' | 'es' = 'en'): string {
  try {
    const name = new Intl.DateTimeFormat(lang === 'es' ? 'es-US' : 'en-US', { timeZone: tz, timeZoneName: 'longGeneric' }).formatToParts(new Date()).find((p) => p.type === 'timeZoneName')?.value;
    if (!name || name.startsWith('GMT')) return zoneCity(tz);
    const said = `${name.charAt(0).toUpperCase()}${name.slice(1)}`;
    return said.includes(zoneCity(tz)) ? said : `${said} (${zoneCity(tz)})`;
  } catch { return zoneCity(tz); }
}
const zoneLists = new Map<string, Array<{ value: string; label: string }>>();
export function zoneOptions(lang: 'en' | 'es' = 'en'): Array<{ value: string; label: string }> {
  const made = zoneLists.get(lang); if (made) return made;
  const common = ['America/Los_Angeles', 'America/Denver', 'America/Phoenix', 'America/Chicago', 'America/New_York', 'America/Anchorage', 'Pacific/Honolulu'];
  let all: string[] = common;
  try { all = [...common, ...(Intl as unknown as { supportedValuesOf: (k: string) => string[] }).supportedValuesOf('timeZone').filter((z) => !common.includes(z))]; } catch { /* older browsers: the common US zones */ }
  const list = all.map((z) => { const o = zoneOffset(z); const sign = o < 0 ? '-' : '+'; const abs = Math.abs(o); return { value: z, label: `(GMT${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}) ${zoneName(z, lang)}` }; });
  zoneLists.set(lang, list); return list;
}
export const browserZone = (): string => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { return 'America/Los_Angeles'; } };

/** Reads a typed date such as "3/14/2027", "Mar 14", "March 14 2027", "2027-03-14", "today" or "tomorrow". */
export function parseTypedDate(text: string, tz: string): Day | null {
  const t = text.trim().toLowerCase().replace(/,/g, ' ').replace(/\s+/g, ' ');
  if (!t) return null;
  const now = today(tz);
  if (t === 'today') return now;
  if (t === 'tomorrow') return addDays(now, 1);
  if (t === 'yesterday') return addDays(now, -1);
  const build = (y: number, m: number, d: number): Day | null => {
    if (y < 100) y += 2000;
    if (m < 1 || m > 12 || d < 1 || d > 31 || y < 1900 || y > 2200) return null;
    const day = `${y}-${pad(m)}-${pad(d)}`;
    return dayNumber(fromUtc(utc(day))) === d ? day : null;
  };
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t);
  if (m) return build(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2,4}))?$/.exec(t);
  if (m) return build(m[3] ? Number(m[3]) : yearOf(now), Number(m[1]), Number(m[2]));
  m = /^([a-z]{3,9})\.? (\d{1,2})(?:st|nd|rd|th)?(?: (\d{4}))?$/.exec(t) ?? null;
  if (m) { const index = MONTHS.findIndex((n) => n.toLowerCase().startsWith(m![1]!.slice(0, 3))); return index < 0 ? null : build(m[3] ? Number(m[3]) : yearOf(now), index + 1, Number(m[2])); }
  m = /^(\d{1,2})(?:st|nd|rd|th)? ([a-z]{3,9})\.?(?: (\d{4}))?$/.exec(t);
  if (m) { const index = MONTHS.findIndex((n) => n.toLowerCase().startsWith(m![2]!.slice(0, 3))); return index < 0 ? null : build(m[3] ? Number(m[3]) : yearOf(now), index + 1, Number(m[1])); }
  return null;
}

// ----- What each view shows -----
export const VIEW_LABELS: Record<ViewKey, string> = { day: 'Day', week: 'Week', work_week: 'Work week', month: 'Month', year: 'Year', schedule: 'Schedule', custom: 'Custom', staff: 'By staff', rooms: 'By room' };
export const isView = (value: unknown): value is ViewKey => typeof value === 'string' && value in VIEW_LABELS;

export interface ViewRange { days: Day[]; first: Day; last: Day; kind: 'grid' | 'month' | 'year' | 'schedule' | 'columns' }
export function viewRange(view: ViewKey, date: Day, settings: Pick<CalSettings, 'week_start' | 'show_weekends' | 'custom_view'>): ViewRange {
  const weekends = (days: Day[]) => (settings.show_weekends ? days : days.filter((d) => weekday(d) !== 0 && weekday(d) !== 6));
  switch (view) {
    case 'day': return { days: [date], first: date, last: date, kind: 'grid' };
    case 'staff': case 'rooms': return { days: [date], first: date, last: date, kind: 'columns' };
    case 'week': { const start = startOfWeek(date, settings.week_start); const days = weekends(daysFrom(start, 7)); return { days, first: start, last: addDays(start, 6), kind: 'grid' }; }
    case 'work_week': { const start = startOfWeek(date, 1); return { days: daysFrom(start, 5), first: start, last: addDays(start, 4), kind: 'grid' }; }
    case 'custom': {
      if (settings.custom_view.unit === 'weeks') {
        const start = startOfWeek(date, settings.week_start); const count = settings.custom_view.count * 7;
        return { days: weekends(daysFrom(start, count)), first: start, last: addDays(start, count - 1), kind: 'month' };
      }
      return { days: daysFrom(date, settings.custom_view.count), first: date, last: addDays(date, settings.custom_view.count - 1), kind: 'grid' };
    }
    case 'month': {
      const start = startOfWeek(startOfMonth(date), settings.week_start);
      const end = addDays(startOfWeek(addDays(startOfMonth(date), daysInMonth(date) - 1), settings.week_start), 6);
      return { days: weekends(daysFrom(start, diffDays(start, end) + 1)), first: start, last: end, kind: 'month' };
    }
    case 'year': { const first = `${date.slice(0, 4)}-01-01`; const last = `${date.slice(0, 4)}-12-31`; return { days: [], first, last, kind: 'year' }; }
    case 'schedule': return { days: daysFrom(date, 31), first: date, last: addDays(date, 30), kind: 'schedule' };
  }
}
/** Moves the anchor date by one screen in either direction. */
export function stepDate(view: ViewKey, date: Day, direction: 1 | -1, settings: Pick<CalSettings, 'custom_view' | 'show_weekends'>): Day {
  switch (view) {
    case 'day': case 'staff': case 'rooms': {
      let next = addDays(date, direction);
      if (!settings.show_weekends) while (weekday(next) === 0 || weekday(next) === 6) next = addDays(next, direction);
      return next;
    }
    case 'week': case 'work_week': return addDays(date, 7 * direction);
    case 'custom': return addDays(date, direction * settings.custom_view.count * (settings.custom_view.unit === 'weeks' ? 7 : 1));
    case 'month': return addMonths(startOfMonth(date), direction);
    case 'year': return addMonths(date, 12 * direction);
    case 'schedule': return addDays(date, 14 * direction);
  }
}
/** The heading over the calendar: "March 2027", "Mar 28 – Apr 3, 2027", "Tuesday, March 14, 2027". */
export function rangeTitle(view: ViewKey, range: ViewRange, date: Day, narrow = false): string {
  if (view === 'year') return String(yearOf(date));
  if (view === 'month') return `${monthName(date, narrow)} ${yearOf(date)}`;
  if (view === 'day' || view === 'staff' || view === 'rooms') return narrow ? shortDate(date, true) : longDate(date);
  const a = range.days[0] ?? range.first; const b = range.days[range.days.length - 1] ?? range.last;
  if (view === 'schedule') return `${monthName(a, narrow)} ${yearOf(a)}`;
  if (a.slice(0, 7) === b.slice(0, 7)) return narrow ? `${monthName(a, true)} ${dayNumber(a)} – ${dayNumber(b)}` : `${monthName(a)} ${dayNumber(a)} – ${dayNumber(b)}, ${yearOf(a)}`;
  if (yearOf(a) === yearOf(b)) return `${monthName(a, true)} ${dayNumber(a)} – ${monthName(b, true)} ${dayNumber(b)}${narrow ? '' : `, ${yearOf(a)}`}`;
  // Over New Year the short form names the year once, with the last day.
  return narrow ? `${monthName(a, true)} ${dayNumber(a)} – ${monthName(b, true)} ${dayNumber(b)}, ${yearOf(b)}` : `${monthName(a, true)} ${dayNumber(a)}, ${yearOf(a)} – ${monthName(b, true)} ${dayNumber(b)}, ${yearOf(b)}`;
}

/** Occurrence key of a series date: its original local start as YYYYMMDDTHHMMSS. */
export const sameDayEvent = (startDay: Day, endDay: Day) => startDay === endDay;
export const isoDay = (date: Date): Day => fromUtc(date);

/** The zone's everyday name, such as "Pacific Standard Time" or "India Standard Time". */
export function zoneLongName(tz: string, at: Date | string | number = Date.now()): string {
  try { return new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'long' }).formatToParts(new Date(at)).find((p) => p.type === 'timeZoneName')?.value ?? zoneCity(tz); }
  catch { return zoneCity(tz); }
}
