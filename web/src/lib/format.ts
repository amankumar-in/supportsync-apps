import dayjs from 'dayjs';
import relativeTime from 'dayjs/plugin/relativeTime';
import customParseFormat from 'dayjs/plugin/customParseFormat';
import utc from 'dayjs/plugin/utc';
import timezone from 'dayjs/plugin/timezone';

dayjs.extend(relativeTime);
dayjs.extend(customParseFormat);
dayjs.extend(utc);
dayjs.extend(timezone);

export const formatDate = (value: unknown) => {
  if (!value) return '';
  const text = value instanceof Date ? value.toISOString() : String(value);
  // A moment (with a T) is shown on the agency's calendar day, the same day every other screen counts from; a plain date is shown as written.
  if (!text.includes('T')) return dayjs(text.slice(0, 10)).format('MMM D, YYYY');
  const moment = new Date(text);
  if (Number.isNaN(moment.getTime())) return '';
  return new Intl.DateTimeFormat('en-US', { timeZone: displayZone, month: 'short', day: 'numeric', year: 'numeric' }).format(moment);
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
const dateTimeFormat = () => new Intl.DateTimeFormat('en-US', { timeZone: clockZone, month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', ...(zoneNamed ? { timeZoneName: 'short' as const } : {}) });
export const formatDateTime = (value: unknown) => {
  if (!value) return '';
  const d = new Date(String(value));
  if (Number.isNaN(d.getTime())) return '';
  return dateTimeFormat().format(d).replace(/, (\d{1,2}:\d{2})/, ' $1').replace(' at ', ' ');
};
/** A moment in the zone of the times on screen (the agency's, or the person's own), for a pattern of its own ("ddd h:mm A") or a comparison of days. Never format a moment with `dayjs(value)` alone: that is the computer's clock. */
export const zoned = (value?: unknown) => { const d = value === undefined ? dayjs() : dayjs(value as string); return clockZone && d.isValid() ? d.tz(clockZone) : d; };
/** The time of day alone, in the same zone as every other time on the screen. */
export const formatClock = (value: unknown) => {
  if (!value) return '';
  const d = new Date(String(value));
  return Number.isNaN(d.getTime()) ? '' : new Intl.DateTimeFormat('en-US', { timeZone: clockZone, hour: 'numeric', minute: '2-digit', ...(zoneNamed ? { timeZoneName: 'short' as const } : {}) }).format(d);
};
export const formatTime = (value: unknown) => (value ? dayjs(String(value), 'HH:mm').format('h:mm A') : '');
export const fromNow = (value: unknown) => (value ? dayjs(String(value)).fromNow() : '');
export const formatMoney = (value: unknown) => (value === null || value === undefined || value === '' ? '' : Number(value).toLocaleString('en-US', { style: 'currency', currency: 'USD' }));
/** Minutes as people say them: 1 h 30 min. */
export const formatMinutes = (value: unknown) => { const n = Math.round(Number(value)); const h = Math.floor(Math.abs(n) / 60); const m = Math.abs(n) % 60; return `${n < 0 ? '−' : ''}${[h ? `${h} h` : '', m || !h ? `${m} min` : ''].filter(Boolean).join(' ')}`; };
/** A number with a fixed count of decimals. */
export const formatDecimals = (value: unknown, decimals: number) => Number(value).toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
export const formatNumber = (value: unknown) => (value === null || value === undefined || value === '' ? '' : Number(value).toLocaleString('en-US', { maximumFractionDigits: 2 }));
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
export const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
