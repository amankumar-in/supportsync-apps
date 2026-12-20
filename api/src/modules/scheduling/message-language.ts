// Dates, times and the language of messages to members. No imports, so it can be tested on its own.

export function formatWhen(start: Date, tz: string, allDay = false, lang: 'en' | 'es' = 'en', withZone = false): { date: string; time: string; text: string } {
  const locale = lang === 'es' ? 'es-US' : 'en-US';
  const date = new Intl.DateTimeFormat(locale, { timeZone: tz, weekday: 'short', month: 'short', day: 'numeric' }).format(start);
  const clock = new Intl.DateTimeFormat(locale, { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(start);
  const time = allDay ? (lang === 'es' ? 'todo el día' : 'all day') : withZone ? `${clock} ${zoneName(start, tz, locale)}` : clock;
  return { date, time, text: allDay ? date : lang === 'es' ? `${date} a las ${time}` : `${date} at ${time}` };
}

/** The language a member's messages go out in: Spanish when they read Spanish, otherwise English (the only two the product ships wording for). */
export function messageLanguage(written: string | null | undefined): 'en' | 'es' {
  const v = (written ?? '').toLowerCase();
  return v === 'es' || v.startsWith('span') || v.startsWith('espa') ? 'es' : 'en';
}


/** The zone as people read it: "PST" for US zones, the long name ("India Standard Time") where the short one is only an offset. */
export function zoneName(at: Date, tz: string, locale = 'en-US'): string {
  const part = (style: 'short' | 'long') => new Intl.DateTimeFormat(locale, { timeZone: tz, timeZoneName: style }).formatToParts(at).find((p) => p.type === 'timeZoneName')?.value ?? tz;
  const short = part('short');
  return /^(GMT|UTC)[+-]/.test(short) ? part('long') : short;
}

/** Spanish times end in "p.m." and templates put a full stop after {time}; one stop is enough. */
export const tidyStops = (text: string) => text.replace(/([ap]\.\s?m\.)\./gi, '$1');
