// The emails about an appointment, for somebody who booked online and for a member. All have the same parts: what happened, the day and time, where, one button, a way to put it into the
// own calendar and a way to change it. Neutral as everywhere: "your appointment", never which kind. Only our own demo says that it is one. Precedent: the emails of Cal.com and Calendly.
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { AgencyRow } from '../../lib/context.js';
import { phoneText } from '../../lib/words.js';
import { button, calendarLinks, type Fact, hello, type Mail, type MailBlock, type MailLang, shortWhen, text } from '../messaging/mail.js';
import { messagingSettings } from '../messaging/settings.js';
import { isDvService } from '../programs/services-list.js';
import { apiBaseUrl, publicBaseUrl } from './access.js';
import { calendarTitle, demoOf } from './demo-words.js';
import type { EventRow } from './events.js';
import { localDate } from './tz.js';

/** What these emails read of an appointment. */
export type Booked = Pick<EventRow, 'start_at' | 'end_at'> & { confirm_token?: string | null; time_zone?: unknown; staff_id?: string | null; location_type: string | null; telehealth_url?: unknown; telehealth_room?: unknown; site_id?: string | null; group_service?: unknown; sensitive_tags?: unknown; all_day?: boolean | null };

/** Where a member opens a video visit: the agency's own link, else ours. A random value only. */
export const videoLink = (row: { location_type: string | null; telehealth_url?: unknown; telehealth_room?: unknown }): string | null => (row.location_type !== 'telehealth' ? null : row.telehealth_url ? String(row.telehealth_url) : row.telehealth_room ? `${publicBaseUrl()}/visit/${String(row.telehealth_room)}` : null);
/** The office to get directions to. A home visit or another address is never put behind a link that needs no sign-in. */
export async function officeAddress(agencyId: string, row: Pick<Booked, 'location_type' | 'site_id' | 'sensitive_tags'>): Promise<string | null> {
  if (row.location_type !== 'site' || !row.site_id || (row.sensitive_tags as string[] | null)?.length) return null;
  const [site] = await query<{ line: string | null; city: string | null; state: string | null; zip: string | null }>(`select street as line, city, state, zip from o_site where agency_id = $1 and id = $2 and deleted_at is null`, [agencyId, row.site_id]);
  return site?.line ? [site.line, site.city, [site.state, site.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ') : null;
}

/** Where somebody sees, confirms or cancels the appointment. Null for an entry without an address of its own. */
export const appointmentLink = (row: { confirm_token?: string | null }): string | null => (row.confirm_token ? `${publicBaseUrl()}/appointment/${row.confirm_token}` : null);
const LINK = '{{link.appointment}}';
/** The words of a template without the sentence that gives the link to the appointment. */
export const withoutLink = (body: string): string => body.split('\n').map((line) => (line.includes(LINK) ? line.split(/(?<=[.!?]) +/).filter((sentence) => !sentence.includes(LINK)).join(' ') : line)).join('\n').replace(/\n{3,}/g, '\n\n').trim();

/** Video, phone or the office. Nothing for an agency that writes under a neutral name or for a service whose place must stay secret. */
async function where(agency: AgencyRow, row: Booked, lang: MailLang): Promise<Fact[]> {
  const es = lang === 'es'; const label = es ? 'Dónde' : 'Where';
  if (row.location_type === 'telehealth') return [{ label, value: es ? 'Videollamada' : 'Video call' }];
  if (row.location_type === 'phone') return [{ label, value: es ? 'Por teléfono' : 'Phone call' }];
  if (isDvService(row.group_service as string | null) || messagingSettings(agency).displayName !== agency.name) return [];
  if (row.location_type === 'member_home') return [{ label, value: es ? 'En su casa' : 'Your home' }];
  const place = await officeAddress(agency.id, row); return place ? [{ label, value: place, url: `https://www.google.com/maps/search/?${new URLSearchParams({ api: '1', query: place })}` }] : [];
}
/** Who the person will see, by first name only. Not told where the place is not told either: a restricted case, a service that must stay secret, a neutral sender. */
export async function staffFirstName(agency: AgencyRow, row: Booked): Promise<string | null> {
  if (!row.staff_id || (row.sensitive_tags as string[] | null)?.length || isDvService(row.group_service as string | null) || messagingSettings(agency).displayName !== agency.name) return null;
  const [staff] = await query<{ name: string }>(`select name from "user" where id = $1`, [row.staff_id]);
  return staff?.name.split(/\s+/).find((word) => !word.endsWith('.')) ?? null;
}
/** Day, time, who and where, in the way that somebody reads who has to be there. */
export async function dayCard(agency: AgencyRow, row: Booked, o: { lang: MailLang; zone: string; start?: Date; host?: string | null; off?: boolean; said?: boolean }): Promise<MailBlock> {
  const start = o.start ?? row.start_at; const end = new Date(start.getTime() + (row.end_at.getTime() - row.start_at.getTime()));
  const host = o.host ?? (o.off ? null : await staffFirstName(agency, row));
  const facts = [...(host ? [{ label: o.lang === 'es' ? 'Con' : 'With', value: host }] : []), ...(o.off ? [] : await where(agency, row, o.lang))];
  return { kind: 'day', start: start.toISOString(), end: end.toISOString(), zone: o.zone, ...(row.all_day ? { allDay: true } : {}), ...(o.off ? { off: true } : {}), ...(o.said ? { said: true } : {}), ...(facts.length ? { facts } : {}) };
}
/** The entry it makes is named without a word of what it is about, as in the calendar file. */
export const intoCalendar = (row: Booked, title: string, start = row.start_at): MailBlock => calendarLinks({ title, start, end: new Date(start.getTime() + (row.end_at.getTime() - row.start_at.getTime())), file: row.confirm_token ? `${apiBaseUrl()}/api/public/appointment/${row.confirm_token}/ics` : null });

export type BookerNews = 'booked' | 'requested' | 'moved' | 'canceled' | 'reminder' | 'accepted' | 'proposed' | 'declined' | 'follow_up' | 'missed';
interface Page { slug: string; status?: string | null; calendar_title: string | null; allow_reschedule: boolean | null; allow_cancel: boolean | null }

/** An email to somebody who booked on a booking page and has no record as a member. `note`: words the agency wrote for this page. */
export async function bookerMail(agency: AgencyRow, row: EventRow, news: BookerNews, o: { name?: string | null; lang: MailLang; zone: string; note?: string | null; feedback?: string | null; /** What to fill in before the visit, for the forms that open without a sign-in. */ forms?: Array<{ title: string; url: string | null }> }): Promise<{ subject: string; mail: Mail }> {
  const { lang } = o; const es = lang === 'es'; const base = publicBaseUrl(); const manage = appointmentLink(row);
  const [page] = row.booking_page_id ? await query<Page>(`select slug, calendar_title, allow_reschedule, allow_cancel from o_booking_page where id = $1 and agency_id = $2`, [row.booking_page_id, agency.id]) : [];
  const demo = await demoOf(agency, page?.slug, row); const join = videoLink(row); const when = shortWhen(row.start_at, o.zone, lang); const again = page ? `${base}/book/${agency.slug}/${page.slug}` : null;
  // "your demo", "your appointment with Harbor Community Care": the kind of appointment is never named, except for our own demo.
  const [what, full] = demo ? (es ? (demo.call ? ['su llamada', 'su llamada con SupportSync'] : ['su demostración', 'su demostración de SupportSync']) : demo.call ? ['your call', 'your call with SupportSync'] : ['your demo', 'your SupportSync demo']) : es ? ['su cita', `su cita con ${agency.name}`] : ['your appointment', `your appointment with ${agency.name}`];
  const What = what.charAt(0).toUpperCase() + what.slice(1); const Full = full.charAt(0).toUpperCase() + full.slice(1);
  const card = (more: { off?: boolean } = {}) => dayCard(agency, row, { lang, zone: o.zone, host: demo?.host ?? null, ...more });
  const enter = join ? [button(es ? 'Entrar a la videollamada' : 'Join the video call', join)] : [];
  const calendar = () => intoCalendar(row, page?.calendar_title || (demo ? calendarTitle(demo, es) : es ? 'Cita' : 'Appointment'));
  const move = page?.allow_reschedule !== false; const drop = page?.allow_cancel !== false;
  const change: MailBlock[] = !manage || (!move && !drop) ? [] : [{ kind: 'link', before: es ? '¿Necesita hacer un cambio?' : 'Need to make a change?', label: es ? (move ? (drop ? 'Cambiar o cancelar' : 'Cambiar la hora') : 'Cancelar') : move ? (drop ? 'Reschedule or cancel' : 'Reschedule') : 'Cancel', url: manage }];
  const note = o.note?.trim() ? [text(o.note.trim())] : []; const hi = hello(o.name, lang); const call = agency.phone ? phoneText(agency.phone) : null;
  const open = (o.forms ?? []).filter((f) => f.url); const papers: MailBlock[] = open.length ? [text(es ? 'Complete antes de su cita:' : 'Please fill in before your visit:'), ...open.map((f): MailBlock => ({ kind: 'link', before: '', label: f.title, url: f.url! }))] : [];
  const make = (subject: string, title: string, preview: string | undefined, ...blocks: MailBlock[]) => ({ subject, mail: { lang, title, ...(preview ? { preview } : {}), blocks: [hi, ...blocks] } });
  const see = demo ? (es ? 'Será un gusto conocerle.' : 'We look forward to meeting you.') : es ? 'Será un gusto atenderle.' : 'We look forward to seeing you.';
  const talk = demo?.call ? (es ? 'Será un gusto hablar con usted.' : 'We look forward to talking with you.') : see;
  switch (news) {
    case 'booked': case 'accepted': return make(`${Full}: ${when}`, es ? `${What} está programada` : `${What} is booked`, when, text(demo ? (es ? `Gracias por programar ${full}. ${talk}` : `Thank you for booking ${demo.call ? 'a call with SupportSync' : 'a demo of SupportSync'}. ${talk}`) : es ? `${Full} está confirmada. ${talk}` : `${Full} is confirmed. ${talk}`), await card(), ...note, ...papers, ...enter, calendar(), ...change);
    case 'requested': return make(es ? `Recibimos su solicitud de cita: ${agency.name}` : `We received your appointment request: ${agency.name}`, es ? 'Recibimos su solicitud' : 'We received your request', when, text(es ? `Gracias por comunicarse con ${agency.name}. Le escribiremos en cuanto confirmemos esta hora.` : `Thank you for contacting ${agency.name}. We’ll email you as soon as this time is confirmed.`), await card(), ...note, ...papers, ...change);
    case 'moved': return make(es ? `Nueva hora de ${full}: ${when}` : `New time for ${full}: ${when}`, es ? `${What} tiene una nueva hora` : `${What} has a new time`, when, text(es ? `Cambiamos la hora de ${full}. Estos son los nuevos datos.` : `We moved ${full} to a new time. Here are the updated details.`), await card(), ...enter, calendar(), ...change);
    case 'canceled': return make(es ? `Cancelada: ${full}` : `Canceled: ${full}`, es ? `${What} fue cancelada` : `${What} was canceled`, undefined, text(es ? `${Full} fue cancelada. Lamentamos el cambio.` : `${Full} was canceled. We’re sorry for the change.`), await card({ off: true }), ...(again ? [text(es ? 'Si desea otra hora, puede elegirla en línea cuando guste.' : 'If you’d like another time, you can choose one online whenever it suits you.'), button(es ? 'Elegir otra hora' : 'Choose another time', again)] : call ? [text(es ? `Si desea otra hora, llámenos al ${call}.` : `If you’d like another time, please call us at ${call}.`)] : []));
    case 'reminder': {
      const day = (d: Date) => Date.parse(localDate(d, o.zone)) / 86_400_000; const days = day(row.start_at) - day(now()); const soon = days === 0 ? (es ? `${What} es hoy` : `${What} is today`) : days === 1 ? (es ? `${What} es mañana` : `${What} is tomorrow`) : es ? `${What} se acerca` : `${What} is coming up`;
      return make(es ? `Recordatorio: ${full}, ${when}` : `Reminder: ${full}, ${when}`, soon, when, text(es ? `Le recordamos ${full}. ${talk}` : `This is a friendly reminder of ${full}. ${talk}`), await card(), ...enter, calendar(), ...change);
    }
    case 'proposed': return make(es ? `Un horario para ${full}` : `A time for ${full}`, es ? '¿Le funciona esta hora?' : 'Does this time work for you?', when, text(es ? `Podemos ofrecerle esta hora para ${full}.` : `We can offer you this time for ${full}.`), await card(), manage ? button(es ? 'Aceptar o rechazar' : 'Accept or decline', manage) : text(es ? `Llámenos${call ? ` al ${call}` : ''} para decirnos si le funciona.` : `Please call us${call ? ` at ${call}` : ''} to let us know.`));
    case 'declined': return make(es ? `Su solicitud de cita con ${agency.name}` : `Your appointment request with ${agency.name}`, es ? 'Sobre su solicitud de cita' : 'About your appointment request', undefined, text(es ? `Gracias por su solicitud. Lamentablemente, la hora que pidió no está disponible. ${call ? `Llámenos al ${call}` : 'Llámenos'} y con gusto buscaremos otra que le funcione.` : `Thank you for your request. Unfortunately, the time you asked for isn’t available. Please call us${call ? ` at ${call}` : ''}, and we’ll be happy to find one that works for you.`));
    case 'follow_up': return make(es ? `Gracias por su tiempo: ${agency.name}` : `Thank you for your time: ${agency.name}`, es ? 'Gracias por su tiempo' : 'Thank you for your time', undefined, ...note, ...(o.feedback ? [...(note.length ? [] : [text(es ? 'Nos gustaría saber cómo le fue. Solo toma un minuto.' : 'We’d love to hear how it went. It only takes a minute.')]), button(es ? 'Contarnos cómo le fue' : 'Tell us how it went', o.feedback)] : []));
    case 'missed': return make(es ? `No pudimos vernos: ${full}` : `We missed you: ${full}`, es ? 'No pudimos vernos' : 'Sorry we missed you', undefined, ...(note.length ? note : [text(es ? 'Lamentamos no haber podido vernos. Puede elegir otra hora cuando guste.' : 'We’re sorry we missed each other. You can choose another time whenever it suits you.')]), ...(again ? [button(es ? 'Elegir otra hora' : 'Choose another time', again)] : []));
  }
}
/** The thank-you for a message that was sent instead of booking a time. */
export const contactMail = (agency: string, name: string, lang: MailLang, words: string | null | undefined): { subject: string; mail: Mail } => {
  const es = lang === 'es'; const title = es ? 'Gracias por escribirnos' : 'Thank you for your message';
  return { subject: `${title}: ${agency}`, mail: { lang, title, blocks: [hello(name, lang), text(words?.trim() || (es ? `Recibimos su mensaje. Alguien de ${agency} se comunicará con usted pronto.` : `We received your message. Someone from ${agency} will be in touch with you soon.`))] } };
};
