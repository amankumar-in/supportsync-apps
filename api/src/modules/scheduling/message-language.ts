// Dates, times and the language of messages to members.
import { spanishIn } from '../languages/review.js';

/** "el jue 24 de dic": no comma after the day of the week, as people write it. */
export const dayInSpanish = (words: string): string => words.replace(/^(\p{L}+\.?), /u, '$1 ');
export function formatWhen(start: Date, tz: string, allDay = false, lang: 'en' | 'es' = 'en', withZone = false): { date: string; time: string; text: string } {
  const locale = lang === 'es' ? 'es-US' : 'en-US';
  const day = new Intl.DateTimeFormat(locale, { timeZone: tz, weekday: 'short', month: 'short', day: 'numeric' }).format(start); const date = lang === 'es' ? dayInSpanish(day) : day;
  const clock = new Intl.DateTimeFormat(locale, { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(start);
  const time = allDay ? (lang === 'es' ? 'todo el día' : 'all day') : withZone ? `${clock} ${zoneName(start, tz, locale)}` : clock;
  return { date, time, text: allDay ? date : lang === 'es' ? `${date} a las ${time}` : `${date} at ${time}` };
}

/** The language a member's messages go out in: Spanish when they read Spanish, otherwise English (the only two the product ships wording for), and only once that wording is approved. */
export function messageLanguage(written: string | null | undefined): 'en' | 'es' {
  const v = (written ?? '').toLowerCase();
  return (v === 'es' || v.startsWith('span') || v.startsWith('espa')) && spanishIn('messages') ? 'es' : 'en';
}


/** The zone as people read it: "PST" for US zones, the long name ("India Standard Time") where the short one is only an offset. */
export function zoneName(at: Date, tz: string, locale = 'en-US'): string {
  const part = (style: 'short' | 'long') => new Intl.DateTimeFormat(locale, { timeZone: tz, timeZoneName: style }).formatToParts(at).find((p) => p.type === 'timeZoneName')?.value ?? tz;
  const short = part('short');
  return /^(GMT|UTC)[+-]/.test(short) ? part('long') : short;
}

/** Spanish times end in "p.m." and templates put a full stop after {time}; one stop is enough. */
export const tidyStops = (text: string) => text.replace(/([ap]\.\s?m\.)\./gi, '$1');

export type RequestOutcome = 'request_accepted' | 'request_proposed' | 'request_declined';
/** The words a requester gets. Members' texts and emails use the same ones (see notify.ts). */
export function requestWords(outcome: RequestOutcome, language: 'en' | 'es', agency: string, when: { date: string; time: string }, link: string | null) {
  const go = (what: string) => (link ? ` ${what}: ${link}` : '');
  if (language === 'es') {
    return outcome === 'request_accepted' ? { subject: `Su cita con ${agency}`, line: `su cita quedó programada para el ${when.date} a las ${when.time}.${go('Para cambiar o cancelar')}` }
      : outcome === 'request_proposed' ? { subject: `Un horario para su cita con ${agency}`, line: `podemos ofrecerle una cita el ${when.date} a las ${when.time}.${go('Para aceptar o rechazar')}` }
      : { subject: `Su solicitud de cita con ${agency}`, line: 'no podemos ofrecerle el horario que pidió. Llámenos para buscar otro.' };
  }
  return outcome === 'request_accepted' ? { subject: `Your appointment with ${agency}`, line: `your appointment is booked for ${when.date} at ${when.time}.${go('To change or cancel')}` }
    : outcome === 'request_proposed' ? { subject: `A time for your appointment with ${agency}`, line: `we can offer you an appointment on ${when.date} at ${when.time}.${go('To accept or decline')}` }
    : { subject: `Your appointment request with ${agency}`, line: 'we can’t offer the time you asked for. Please call us to find another.' };
}
