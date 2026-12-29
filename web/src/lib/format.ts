import dayjs from 'dayjs';
import relativeTime from 'dayjs/plugin/relativeTime';
import customParseFormat from 'dayjs/plugin/customParseFormat';
import utc from 'dayjs/plugin/utc';
import timezone from 'dayjs/plugin/timezone';

dayjs.extend(relativeTime);
dayjs.extend(customParseFormat);
dayjs.extend(utc);
dayjs.extend(timezone);

/** How dates and numbers read, by the person's choice or the agency's. What is typed stays MM/DD/YYYY, and what is printed keeps its form. */
const DATE_LOOKS: Record<string, (y: string, m: string, d: string, name: string) => string> = { words: (y, _m, d, name) => `${name} ${Number(d)}, ${y}`, numbers: (y, m, d) => `${m}/${d}/${y}`, day_first: (y, _m, d, name) => `${Number(d)} ${name} ${y}`, iso: (y, m, d) => `${y}-${m}-${d}` };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
let dateLook = 'words'; let numberLook = 'us';
export const setFormats = (f: { date: string; number: string } | undefined) => { dateLook = f && f.date in DATE_LOOKS ? f.date : 'words'; numberLook = f?.number ?? 'us'; };
/** The pattern of the chosen date format, for a day that is formatted with dayjs. */
export const dateLooks = () => ({ words: 'MMM D, YYYY', numbers: 'MM/DD/YYYY', day_first: 'D MMM YYYY', iso: 'YYYY-MM-DD' })[dateLook] ?? 'MMM D, YYYY';
const dayWords = (iso: string): string => { const [y, m, d] = iso.split('-'); return DATE_LOOKS[dateLook]!(y!, m!, d!, MONTHS[Number(m) - 1] ?? ''); };
const inLook = (text: string) => (numberLook === 'us' ? text : text.replace(/[,.]/g, (c) => (c === ',' ? (numberLook === 'eu' ? '.' : '\u00a0') : ',')));

export const formatDate = (value: unknown) => {
  if (!value) return '';
  const text = value instanceof Date ? value.toISOString() : String(value);
  // A moment (with a T) is shown on the agency's calendar day, the same day every other screen counts from; a plain date is shown as written.
  if (!text.includes('T')) return dayjs(text.slice(0, 10)).isValid() ? dayWords(dayjs(text.slice(0, 10)).format('YYYY-MM-DD')) : 'Invalid Date';
  const moment = new Date(text);
  if (Number.isNaN(moment.getTime())) return '';
  return dayWords(new Intl.DateTimeFormat('en-CA', { timeZone: displayZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(moment));
};
/** Two days as people write them: the month and the year are said once where they are the same ("Dec 1–31, 2026"). */
/** A sentence whose dates stay whole: "Jan 24, 2027" goes to the next line in one piece. For words on screen only. */
export const wholeDates = (text: string) => text.replace(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) (\d{1,2})\b(, (\d{4}))?/g, (_, m: string, d: string, y?: string, year?: string) => `${m}\u00a0${d}${y ? `,\u00a0${year}` : ''}`);
export const formatSpan = (from: string, to: string): string => {
  const [a, b] = [formatDate(from), formatDate(to)]; if (from.slice(0, 10) === to.slice(0, 10)) return a; if (dateLook !== 'words' || from.slice(0, 4) !== to.slice(0, 4)) return `${a} – ${b}`;
  const start = a.replace(/, \d{4}$/, ''); return from.slice(0, 7) === to.slice(0, 7) ? `${start}–${b.replace(/^\D+/, '')}` : `${start} – ${b}`;
};
/** Times are shown in the agency's time zone everywhere (set once the agency is known), so the same visit reads the same on every screen. */
let displayZone: string | undefined;
/** Where people in different places compare times (the console), each time names its zone. */
let zoneNamed = false;
export const setDisplayTimeZone = (tz: string | undefined, named = false) => {
  displayZone = tz; clockZone = tz; zoneNamed = named;
  // Date pickers take "today" from here too, so the day they mark is the agency's day wherever the person is sitting.
  try { if (tz) dayjs.tz.setDefault(tz); else dayjs.tz.setDefault(); } catch { /* an unknown zone leaves the browser's own */ }
};
/** A network address as people know it: an IPv4 address without the prefix servers put before it, and nothing for what is no address (work of the system). */
export const formatIp = (value: string | null | undefined): string | null => (value && /[.:]/.test(value) ? value.replace(/^::ffff:(?=\d+\.)/i, '') : null);
/** The zone that moments are shown in; undefined until the agency is known. */
export const displayTimeZone = () => displayZone;
/** A person who works from another place sees the time of day in their own zone, and each time then names it. Days (today, a due date, the day of a visit) stay the agency's. */
let clockZone: string | undefined;
export const setOwnTimeZone = (tz: string | null | undefined) => { if (tz && tz !== displayZone) { clockZone = tz; zoneNamed = true; } };
/** The agency's day as a date object (midnight), for date pickers, default dates and day comparisons. */
export const agencyDay = () => dayjs(agencyToday());
/** The hour of the day (0 to 23) at the agency. */
export const agencyHour = (): number => {
  try { return Number(new Intl.DateTimeFormat('en-US', { timeZone: displayZone, hour: 'numeric', hourCycle: 'h23' }).format(new Date())); }
  catch { return new Date().getHours(); }
};
const timeOfDay = () => new Intl.DateTimeFormat('en-US', { timeZone: clockZone, hour: 'numeric', minute: '2-digit', ...(zoneNamed ? { timeZoneName: 'short' as const } : {}) });
export const formatDateTime = (value: unknown) => {
  if (!value) return '';
  const d = new Date(String(value));
  if (Number.isNaN(d.getTime())) return '';
  return `${dayWords(new Intl.DateTimeFormat('en-CA', { timeZone: clockZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d))} ${timeOfDay().format(d).replace(/\s(?=[AP]M)/, '\u00a0')}`;
};
/** A moment in the zone of the times on screen (the agency's, or the person's own), for a pattern of its own ("ddd h:mm A") or a comparison of days. Never format a moment with `dayjs(value)` alone: that is the computer's clock. */
export const zoned = (value?: unknown) => { const d = value === undefined ? dayjs() : dayjs(value as string); return clockZone && d.isValid() ? d.tz(clockZone) : d; };
/** The day (2026-12-28) of what may be a day already or a moment: a call at ten in the evening belongs to that evening, not to the day it already is in London. */
export const dayIn = (value: unknown): string => { const v = String(value ?? ''); return /^\d{4}-\d{2}-\d{2}(T00:00:00(\.000)?Z?)?$/.test(v) ? v.slice(0, 10) : displayZone ? dayjs(v).tz(displayZone).format('YYYY-MM-DD') : dayjs(v).format('YYYY-MM-DD'); };
/** The time of day alone, in the same zone as every other time on the screen. */
export const formatClock = (value: unknown, lang: 'en' | 'es' = 'en') => {
  if (!value) return '';
  const d = new Date(String(value));
  return Number.isNaN(d.getTime()) ? '' : new Intl.DateTimeFormat(lang === 'es' ? 'es-US' : 'en-US', { timeZone: clockZone, hour: 'numeric', minute: '2-digit', ...(zoneNamed ? { timeZoneName: 'short' as const } : {}) }).format(d);
};
/** Words that name a time of day keep it on one line: never “8:00” and under it “AM”. */
export const timesWhole = (text: unknown) => String(text ?? '').replace(/(\d) (?=[AP]M\b)/g, '$1\u00a0');
export const formatTime = (value: unknown) => (value ? dayjs(String(value), 'HH:mm').format('h:mm A') : '');
/** How long ago. A moment that this clock has not reached yet (a server a little ahead) is "just now", never "in 3 minutes" for something that happened. */
/** Words that hold days ("Dec 23, 2026 3:00 PM"): a day within half a year of today needs no year, and a day or a time never breaks over two lines. */
export const nearDays = (text: string) => text
  .replace(/\b([A-Z][a-z]{2}) (\d{1,2}), (\d{4})\b/g, (_all, m: string, d: string, y: string) => { const day = dayjs(`${m} ${d}, ${y}`); return day.isValid() && Math.abs(day.diff(agencyDay(), 'day')) < 183 ? `${m}\u00a0${d}` : `${m}\u00a0${d}, ${y}`; })
  .replace(/(\d{1,2}:\d{2}) ([AP]M)\b/g, '$1\u00a0$2');
export const fromNow = (value: unknown) => (!value ? '' : dayjs(String(value)).isAfter(dayjs()) ? 'just now' : dayjs(String(value)).fromNow());
/** When a piece of work is due, in the same words on every page: "Late, due Dec 23" (red), "Today", else the day. Nothing when it has no date.
 * A row of a list is `short` ("Late, Dec 23"), so that the work beside it keeps its room. */
export function dueWords(due: string | null | undefined, today: string, short = false): { words: string; look: '' | 'is-late' | 'is-today' } {
  if (!due) return { words: '', look: '' };
  // The year is said only when the day is more than about ten months away, in either direction.
  const far = Math.abs(Date.parse(`${due.slice(0, 10)}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) > 300 * 86400000;
  const day = formatDate(due).replace(/, \d{4}$/, far ? `, ${due.slice(0, 4)}` : ''); const next = new Date(Date.parse(`${today}T12:00:00Z`) + 86400000).toISOString().slice(0, 10);
  return due < today ? { words: short ? `Late, ${day}` : `Late, due ${day}`, look: 'is-late' } : due === today ? { words: 'Today', look: 'is-today' } : { words: due.slice(0, 10) === next ? 'Tomorrow' : day, look: '' };
}
export const formatMoney = (value: unknown) => (value === null || value === undefined || value === '' ? '' : Number(value).toLocaleString('en-US', { style: 'currency', currency: 'USD' }));
/** Minutes as people say them: 1 h 30 min. */
export const formatMinutes = (value: unknown) => { const n = Math.round(Number(value)); const h = Math.floor(Math.abs(n) / 60); const m = Math.abs(n) % 60; return `${n < 0 ? '−' : ''}${[h ? `${h} h` : '', m || !h ? `${m} min` : ''].filter(Boolean).join(' ')}`; };
/** A number with a fixed count of decimals. */
export const formatDecimals = (value: unknown, decimals: number) => inLook(Number(value).toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals }));
export const formatNumber = (value: unknown) => (value === null || value === undefined || value === '' ? '' : inLook(Number(value).toLocaleString('en-US', { maximumFractionDigits: 2 })));
/** Whole dollars, for sums and cards where cents say nothing. */
export const formatDollars = (value: unknown) => Number(value ?? 0).toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
export function formatPhone(value: unknown): string {
  const digits = String(value ?? '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
  return digits.length === 10 ? `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}` : String(value ?? '');
}
export function ageFrom(dob: unknown): number | null {
  if (!dob) return null;
  return agencyDay().diff(dayjs(String(dob).slice(0, 10)), 'year');
}
export const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join('');

/** Whether a birth date makes somebody younger than this many years today, on the agency's day. */
export function youngerThan(born: unknown, years: number): boolean {
  if (!born) return false;
  const day = typeof born === 'string' ? born.slice(0, 10) : (born as { format: (f: string) => string }).format('YYYY-MM-DD');
  const today = agencyToday();
  return day > `${Number(today.slice(0, 4)) - years}${today.slice(4)}`;
}

/** Today's date (YYYY-MM-DD) in the agency's time zone: the day the agency's deadlines and "today" checks count from, wherever the person is sitting. */
export function agencyToday(): string {
  try { return new Intl.DateTimeFormat('en-CA', { timeZone: displayZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()); }
  catch { return new Date().toISOString().slice(0, 10); }
}

/** A number with its word: "1 day", "3 days". */
export const count = (n: number, one: string, many = `${one}s`) => `${inLook(n.toLocaleString('en-US'))} ${n === 1 ? one : many}`;
