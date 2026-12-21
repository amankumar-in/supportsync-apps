import { createContext, useContext } from 'react';
import { STRINGS, type Lang, type Strings } from './strings';

export interface PortalValue { lang: Lang; t: Strings; setLang: (lang: Lang) => void }
export const PortalContext = createContext<PortalValue>({ lang: 'en', t: STRINGS.en, setLang: () => undefined });
export const usePortal = () => useContext(PortalContext);

/** Dates in the person's language, without a time zone surprise for a plain date. */
export function longDate(value: string | null | undefined, lang: Lang): string {
  if (!value) return '';
  const date = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T12:00:00`) : new Date(value);
  return date.toLocaleDateString(lang === 'es' ? 'es-US' : 'en-US', { weekday: 'long', month: 'long', day: 'numeric', year: date.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
}
export function clockTime(value: string, lang: Lang, timeZone?: string): string {
  return new Date(value).toLocaleTimeString(lang === 'es' ? 'es-US' : 'en-US', { hour: 'numeric', minute: '2-digit', ...(timeZone ? { timeZone } : {}) });
}
