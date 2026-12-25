import type { FormInstance } from 'antd';
import { displayTimeZone } from '../lib/format';
import { createContext, useContext, useEffect } from 'react';
import { STRINGS, type Lang, type Strings } from './strings';

export interface PortalValue { lang: Lang; /** What the person chose. English is shown while the Spanish is not approved. */ wanted: Lang; t: Strings; setLang: (lang: Lang) => void }
export const PortalContext = createContext<PortalValue>({ lang: 'en', wanted: 'en', t: STRINGS.en, setLang: () => undefined });
export const usePortal = () => useContext(PortalContext);

/** A message that is already under a field is said again in the new language (R-015). */
export function useSameLanguage(form: FormInstance): void {
  const { lang } = usePortal();
  useEffect(() => {
    const wrong = form.getFieldsError().filter((f) => f.errors.length).map((f) => f.name);
    if (wrong.length) void form.validateFields(wrong).catch(() => {});
  }, [form, lang]);
}

/** "el jueves 24 de diciembre": no comma after the day of the week, as people write it. */
export const dayInSpanish = (words: string): string => words.replace(/^(\p{L}+\.?), /u, '$1 ');

/** Dates in the person's language, without a time zone surprise for a plain date. */
/** A date in words. For a moment in time, pass the time zone its clock time is shown in, so the day and the time agree:
 *  a visit at 10:30 in the morning in California is on that California day wherever the phone is. */
export function longDate(value: string | null | undefined, lang: Lang, timeZone?: string, /** A date that spans years, like coverage, always says its year. */ withYear = false): string {
  if (!value) return '';
  const plain = /^\d{4}-\d{2}-\d{2}$/.test(value);
  const date = plain ? new Date(`${value}T12:00:00`) : new Date(value);
  // The day of the week helps with a near date, not with a birthday or a consent signed years ago.
  const near = Math.abs(date.getTime() - new Date().getTime()) < 300 * 86_400_000;
  const words = date.toLocaleDateString(lang === 'es' ? 'es-US' : 'en-US', { weekday: near ? 'long' : undefined, month: 'long', day: 'numeric', year: !withYear && date.getFullYear() === new Date().getFullYear() ? undefined : 'numeric', ...(!plain ? { timeZone: timeZone ?? displayTimeZone() } : {}) });
  return lang === 'es' ? dayInSpanish(words) : words;
}
export function clockTime(value: string, lang: Lang, timeZone?: string): string {
  return new Date(value).toLocaleTimeString(lang === 'es' ? 'es-US' : 'en-US', { hour: 'numeric', minute: '2-digit', ...(/Z$|[+-]\d\d:?\d\d$/.test(value) ? { timeZone: timeZone ?? displayTimeZone() } : {}) });
}
