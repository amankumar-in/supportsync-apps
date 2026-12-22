// How the time picker and the pages around it write a day and a chosen time, in English and Spanish.
import { dayOf, minuteOf, type Day, type TimeFormat } from '../modules/calendar/time';

export type PickerLang = 'en' | 'es';
const TO = { en: 'to', es: 'a' };
const pad = (n: number) => String(n).padStart(2, '0');
export const half = (minute: number) => (minute < 720 ? 'AM' : 'PM');
export const hm = (minute: number, format: TimeFormat) => (format === '24h' ? `${pad(Math.floor(minute / 60))}:${pad(minute % 60)}` : `${Math.floor(minute / 60) % 12 || 12}:${pad(minute % 60)}`);
export const written = (day: Day, lang: PickerLang, parts: Intl.DateTimeFormatOptions) => { const v = new Intl.DateTimeFormat(lang === 'es' ? 'es-US' : 'en-US', { timeZone: 'UTC', ...parts }).format(new Date(`${day}T12:00:00Z`)); return v.charAt(0).toUpperCase() + v.slice(1); };
export const longDay = (day: Day, lang: PickerLang) => written(day, lang, { weekday: 'long', month: 'long', day: 'numeric' });
/** The chosen time in words: "10:30 to 11:15 AM" and "Wednesday, December 23". */
export function slotWords(slot: { start: string; end: string }, tz: string, lang: PickerLang, format: TimeFormat): { time: string; day: string } {
  const a = minuteOf(slot.start, tz); const b = minuteOf(slot.end, tz); const same = half(a) === half(b);
  return { time: format === '24h' ? `${hm(a, format)} ${TO[lang]} ${hm(b, format)}` : `${hm(a, format)}${same ? '' : ` ${half(a)}`} ${TO[lang]} ${hm(b, format)} ${half(b)}`, day: longDay(dayOf(slot.start, tz), lang) };
}
