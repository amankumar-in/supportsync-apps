// What an email consists of: a title, sentences, a large code, a day with its time and place, facts, a button. The plain text and the page with the logo are both made from
// it, so the two always say the same. The page is drawn in email-html.ts. No imports of data here, so it can be tested on its own.
// Precedents: sign-in codes of Plaid, Slack and AWS (one large code), bookings of Cal.com and Calendly (day, time, who, where, add to calendar, a way to change), invitations of
// Vercel (who invites whom to what, one button), receipts of Apple and Postmark (amount first, then the facts).
import { formatWhen, tidyStops, zoneName } from '../scheduling/message-language.js';

export type MailLang = 'en' | 'es';
export interface Fact { label: string; value: string; url?: string }
export type MailBlock =
  | { kind: 'text'; text: string }
  /** One number to type in somewhere. */ | { kind: 'code'; code: string }
  /** A day with its time, who and where. `said`: the sentences before it name the day already, so the plain text does not repeat it. `off`: it no longer takes place. */
  | { kind: 'day'; start: string; end: string | null; zone: string; allDay?: boolean; off?: boolean; said?: boolean; facts?: Fact[] }
  /** `copy`: the address stands at the end too, for a reader whose program shows no buttons. */ | { kind: 'button'; label: string; url: string; copy?: boolean }
  /** A second thing to do, in a quiet line: "Need a different time? Reschedule or cancel". */ | { kind: 'link'; before: string; label: string; url: string }
  | { kind: 'calendar'; google: string; outlook: string; file: string | null }
  /** An amount or a count that is what the email is about, and what belongs to it. */ | { kind: 'amount'; label: string; amount: string }
  | { kind: 'facts'; facts: Fact[] }
  /** The name over a part of a longer email, such as one place in a list of places. */ | { kind: 'heading'; text: string }
  /** Lines of a list with what stands at their side: a time or a count. */ | { kind: 'list'; items: Array<{ side: string; text: string; url?: string }> }
  | { kind: 'small'; text: string };
export interface Mail { lang: MailLang; title?: string; /** What the list of emails shows beside the subject. */ preview?: string; blocks: MailBlock[] }

export const text = (t: string): MailBlock => ({ kind: 'text', text: t });
export const small = (t: string): MailBlock => ({ kind: 'small', text: t });
/** An email in one go: sentences as they are, parts as parts, and what is not there is left out. */
export const mailIn = (lang: MailLang, title: string, ...blocks: Array<MailBlock | string | null | undefined | false>): Mail => ({ lang, title, blocks: blocks.flatMap((b) => (!b ? [] : typeof b === 'string' ? [text(b)] : [b])) });
/** Every word of the email through `say`, for an agency's own names of things. Codes, addresses, times and values stay. */
export async function eachWord(m: Mail, say: (words: string) => Promise<string>): Promise<Mail> {
  const facts = (list: Fact[]) => Promise.all(list.map(async (f) => ({ ...f, label: await say(f.label) })));
  const blocks = await Promise.all(m.blocks.map(async (b): Promise<MailBlock> => (b.kind === 'text' || b.kind === 'small' || b.kind === 'heading' ? { ...b, text: await say(b.text) } : b.kind === 'button' ? { ...b, label: await say(b.label) } : b.kind === 'link' ? { ...b, before: await say(b.before), label: await say(b.label) } : b.kind === 'facts' ? { ...b, facts: await facts(b.facts) } : b.kind === 'day' && b.facts ? { ...b, facts: await facts(b.facts) } : b)));
  return { ...m, ...(m.title ? { title: await say(m.title) } : {}), blocks };
}
/** "Please call us" with the number beside it, the first time that it stands in the email, unless the email tells the number already. */
export function withNumber(m: Mail, number: string | null): Mail {
  const digits = number?.replace(/\D/g, ''); if (!digits || JSON.stringify(m.blocks).replace(/\D/g, '').includes(digits)) return m;
  let done = false; const say = (t: string) => (done ? t : t.replace(/\b(call us)\b(?! (?:at|on)\b)|(ll[áa]menos)(?! al\b)/i, (found, en?: string) => { done = true; return `${found} ${en ? 'at' : 'al'} ${number}`; }));
  return { ...m, blocks: m.blocks.map((b) => (b.kind === 'text' || b.kind === 'small' ? { ...b, text: say(b.text) } : b)) };
}
export const button = (label: string, url: string, copy = false): MailBlock => ({ kind: 'button', label, url, ...(copy ? { copy } : {}) });
/** "Hi Dana," and "Hola, Dana:" */
export const hello = (name: string | null | undefined, lang: MailLang = 'en'): MailBlock => { const n = name?.trim(); return text(lang === 'es' ? (n ? `Hola, ${n}:` : 'Hola:') : n ? `Hi ${n},` : 'Hello,'); };

const locale = (lang: MailLang) => (lang === 'es' ? 'es-US' : 'en-US');
/** The day and the time as the email shows them: "Monday, December 28", "10:00 – 10:30 AM PST". */
export function dayWords(b: Extract<MailBlock, { kind: 'day' }>, lang: MailLang): { month: string; number: string; weekday: string; day: string; time: string } {
  const start = new Date(b.start); const f = (o: Intl.DateTimeFormatOptions, at = start) => new Intl.DateTimeFormat(locale(lang), { timeZone: b.zone, ...o }).format(at);
  const clock = new Intl.DateTimeFormat(locale(lang), { timeZone: b.zone, hour: 'numeric', minute: '2-digit' }); const range = b.end && b.end > b.start ? clock.formatRange(start, new Date(b.end)) : clock.format(start);
  const long = f({ weekday: 'long', month: 'long', day: 'numeric' }).replace(/^(\p{L}+), /u, lang === 'es' ? '$1 ' : '$1, ');
  return { month: f({ month: 'short' }).replace('.', ''), number: f({ day: 'numeric' }), weekday: f({ weekday: 'short' }).replace('.', ''), day: long.charAt(0).toUpperCase() + long.slice(1), time: b.allDay ? (lang === 'es' ? 'Todo el día' : 'All day') : `${range.replace(/[\u2009\u202f]/g, ' ')} ${zoneName(start, b.zone, locale(lang))}` };
}

const CALENDAR = { en: 'Add to calendar', es: 'Agregar al calendario' } as const;
export const calendarWords = (lang: MailLang): string => CALENDAR[lang];
export const copyWords = (lang: MailLang): string => (lang === 'es' ? '¿El botón no funciona? Copie esta dirección en su navegador:' : 'Button not working? Copy this address into your browser:');

/** The same email in plain text. The title is left out: the subject says it. */
export function mailText(m: Mail): string {
  const facts = (list: Fact[]) => list.map((f) => `${f.label}: ${f.value}`);
  return m.blocks.flatMap((b): string[] => {
    switch (b.kind) {
      case 'text': case 'small': case 'heading': return [b.text];
      case 'code': return [b.code];
      case 'day': { const w = dayWords(b, m.lang); const lines = [...(b.said ? [] : [w.day, w.time]), ...facts(b.facts ?? [])]; return lines.length ? [lines.join('\n')] : []; }
      case 'button': return [`${b.label}: ${b.url}`];
      case 'link': return [`${b.before ? `${b.before} ` : ''}${b.label}: ${b.url}`];
      case 'calendar': return b.file ? [`${CALENDAR[m.lang]}: ${b.file}`] : [];
      case 'amount': return [`${b.label}: ${b.amount}`];
      case 'facts': return [facts(b.facts).join('\n')];
      case 'list': return [b.items.map((i) => `${i.side}  ${i.text}`).join('\n')];
    }
  }).map((t) => t.trim()).filter(Boolean).join('\n\n');
}

/** Links that put the time into the reader's own calendar. The entry says no more than `title`: a shared calendar is read by others. */
export function calendarLinks(e: { title: string; start: Date; end: Date; file: string | null }): MailBlock {
  const stamp = (d: Date) => d.toISOString().replace(/[-:]|\.\d{3}/g, '');
  return { kind: 'calendar', google: `https://calendar.google.com/calendar/render?${new URLSearchParams({ action: 'TEMPLATE', text: e.title, dates: `${stamp(e.start)}/${stamp(e.end)}` })}`,
    outlook: `https://outlook.live.com/calendar/0/action/compose?${new URLSearchParams({ rru: 'addevent', subject: e.title, startdt: e.start.toISOString(), enddt: e.end.toISOString() })}`, file: e.file };
}

// ---------- An email that somebody wrote as plain text, such as an agency's own template ----------
const URLS = /https?:\/\/[^\s<>"]+/; const SPANISH = /[¿¡ñáéíóú]|\b(su|para|tiene|cita|abra|usted)\b/i;
export const isSpanish = (t: string): boolean => SPANISH.test(t);
/** A full stop or bracket after an address is not part of it. */
export const firstAddress = (t: string) => { const m = URLS.exec(t); if (!m) return null; const url = m[0].replace(/[.,;:!?)]+$/, ''); return { before: t.slice(0, m.index), url, after: t.slice(m.index + url.length) }; };
/** The words before the colon become the button: "To confirm or cancel, open this link:" is the button "Confirm or cancel". A sentence too long for a button stays above one that says "Open". */
export function buttonWords(before: string): { text: string; label: string } {
  const line = before.trimEnd(); const open = SPANISH.test(line) ? 'Abrir' : 'Open'; if (!line) return { text: '', label: open };
  const start = Math.max(...['. ', '? ', '! ', '\n'].map((s) => { const i = line.lastIndexOf(s); return i < 0 ? 0 : i + s.length; })); const lead = line.slice(start); const rest = line.slice(0, start).trimEnd();
  const words = lead.replace(/\s*:$/, '').replace(/,? (open this link|abra este enlace)$/i, '').replace(/^(To|Para) (?=\p{L})/u, '').trim(); const label = words.charAt(0).toUpperCase() + words.slice(1);
  if (!lead.endsWith(':') || label.length > 36 || /^(you have|you can|tiene|puede)\b|[,“”]/i.test(words)) return { text: line.replace(/\s*:$/, '.'), label: open };
  return { text: rest, label };
}
/** Plain text as an email: an address of our own pages (`mine`) is a button, any other stands in its sentence. */
export function mailOf(words: string, mine: (url: string) => boolean): Mail {
  const parts = (t: string): MailBlock[] => { let from = 0; for (;;) { const f = firstAddress(t.slice(from)); if (!f) return t.trim() ? [text(t.trim())] : []; if (!mine(f.url)) { from += f.before.length + f.url.length; continue; }
    const w = buttonWords(t.slice(0, from) + f.before); return [...(w.text.trim() ? [text(w.text.trim())] : []), button(w.label, f.url, true), ...parts(f.after.replace(/^[.,;:!?)]+(?=\s|$)/, ''))]; } };
  return { lang: SPANISH.test(words) ? 'es' : 'en', blocks: words.trim().split(/\n{2,}/).flatMap(parts) };
}

// ---------- Times ----------
/** The line for a subject: "Tue, Jan 5 at 10:00 AM PST". */
export const shortWhen = (start: Date, zone: string, lang: MailLang, withZone = true) => tidyStops(formatWhen(start, zone, false, lang, withZone).text);
