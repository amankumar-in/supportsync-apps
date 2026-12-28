import { displayTimeZone } from '../lib/format';
import { createContext, useContext } from 'react';
import { STRINGS, type Lang, type Strings } from './strings';

export interface PortalValue { lang: Lang; /** What the person chose. English is shown while the Spanish is not approved. */ wanted: Lang; t: Strings; setLang: (lang: Lang) => void }
export const PortalContext = createContext<PortalValue>({ lang: 'en', wanted: 'en', t: STRINGS.en, setLang: () => undefined });
export const usePortal = () => useContext(PortalContext);

/** "el jueves 24 de diciembre": no comma after the day of the week, as people write it. */
export const dayInSpanish = (words: string): string => words.replace(/^(\p{L}+\.?), /u, '$1 ');

/** Dates in the person's language, without a time zone surprise for a plain date. */
/** A date in words. For a moment in time, pass the time zone its clock time is shown in, so the day and the time agree:
 *  a visit at 10:30 in the morning in California is on that California day wherever the phone is. */
export function longDate(value: string | null | undefined, lang: Lang, timeZone?: string): string {
  if (!value) return '';
  const plain = /^\d{4}-\d{2}-\d{2}$/.test(value);
  const date = plain ? new Date(`${value}T12:00:00`) : new Date(value);
  // The day of the week helps with a near date, not with a birthday or a consent signed years ago.
  const near = Math.abs(date.getTime() - new Date().getTime()) < 300 * 86_400_000;
  const words = date.toLocaleDateString(lang === 'es' ? 'es-US' : 'en-US', { weekday: near ? 'long' : undefined, month: 'long', day: 'numeric', year: date.getFullYear() === new Date().getFullYear() ? undefined : 'numeric', ...(!plain ? { timeZone: timeZone ?? displayTimeZone() } : {}) });
  return lang === 'es' ? dayInSpanish(words) : words;
}
/** A day in few letters ("Jan 4") for a line with several facts; the year stands only when it is not the next one or this one. */
export function shortDate(value: string, lang: Lang): string {
  const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T12:00:00` : value); const near = Math.abs(date.getTime() - new Date().getTime()) < 300 * 86_400_000;
  return date.toLocaleDateString(lang === 'es' ? 'es-US' : 'en-US', { month: 'short', day: 'numeric', year: near ? undefined : 'numeric' });
}
export function clockTime(value: string, lang: Lang, timeZone?: string): string {
  return new Date(value).toLocaleTimeString(lang === 'es' ? 'es-US' : 'en-US', { hour: 'numeric', minute: '2-digit', ...(/Z$|[+-]\d\d:?\d\d$/.test(value) ? { timeZone: timeZone ?? displayTimeZone() } : {}) });
}

/** "By December 28", or "Was due December 20" once the day has passed in the agency's day, so that a late to-do does not read like one still ahead. */
export function dueWords(day: string, lang: Lang, t: { due: (d: string) => string; wasDue: (d: string) => string }): string {
  const today = new Date().toLocaleDateString('en-CA', { timeZone: displayTimeZone() }); return (day.slice(0, 10) < today ? t.wasDue : t.due)(longDate(day, lang));
}
