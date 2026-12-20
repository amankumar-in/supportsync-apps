// Dates, times and the language of messages to members. No imports, so it can be tested on its own.

export function formatWhen(start: Date, tz: string, allDay = false, lang: 'en' | 'es' = 'en'): { date: string; time: string; text: string } {
  const locale = lang === 'es' ? 'es-US' : 'en-US';
  const date = new Intl.DateTimeFormat(locale, { timeZone: tz, weekday: 'short', month: 'short', day: 'numeric' }).format(start);
  const time = allDay ? (lang === 'es' ? 'todo el día' : 'all day') : new Intl.DateTimeFormat(locale, { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(start);
  return { date, time, text: allDay ? date : lang === 'es' ? `${date} a las ${time}` : `${date} at ${time}` };
}

/** The language a member's messages go out in: Spanish when they read Spanish, otherwise English (the only two the product ships wording for). */
export function messageLanguage(written: string | null | undefined): 'en' | 'es' {
  const v = (written ?? '').toLowerCase();
  return v === 'es' || v.startsWith('span') || v.startsWith('espa') ? 'es' : 'en';
}

