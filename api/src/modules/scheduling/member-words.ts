// The words of every message to a member about an appointment. SupportSync ships them in English and Spanish; an agency replaces one with its own message template ("Sent for" on the template,
// approved like any other). With "details by text" off (messaging/text-details.ts), a text says only that there is something about an appointment, and the link leads to the rest.
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { mergeFieldsIn, pickVariant } from '../messaging/rules.js';

export type AppointmentUse = 'reminder' | 'confirm' | 'created' | 'changed' | 'cancelled' | 'slot_offer' | 'slot_filled' | 'request_accepted' | 'request_proposed' | 'request_declined' | 'feedback';
/** The value of "Sent for" on a message template (picklist template_use). */
export const USE_KEY: Record<AppointmentUse, string> = {
  reminder: 'appointment_reminder', confirm: 'appointment_confirm', created: 'appointment_created', changed: 'appointment_changed', cancelled: 'appointment_cancelled', slot_offer: 'appointment_offer', slot_filled: 'appointment_taken',
  request_accepted: 'appointment_accepted', request_proposed: 'appointment_proposed', request_declined: 'appointment_declined', feedback: 'appointment_feedback',
};
interface Words { sms: string; /** The text without the date, the time or anything else about the appointment. */ plain: string; /** The same two for a number without a written agreement, where a text must stay under 160 characters with the way to opt out. */ short?: string; shortPlain?: string; subject: string; email: string }
/** How a reminder is answered by text (memberTextReply). Left out for a repeating appointment, where 1 would not say which day. */
export const REPLY = { en: 'Reply 1 to confirm, 2 to change.', es: 'Responda 1 para confirmar, 2 para cambiar.' } as const;
// In an email the day and time stand on a line of their own: the email draws them as a calendar page there (memberMail in notify.ts).
const A = '{{agency.name}}'; const D = '{{appointment.date}}'; const T = '{{appointment.time}}'; const L = '{{link.appointment}}';
const en = (line: string) => `Hi {{person.preferred_name}},\n\n${line}`; const es = (line: string) => `Hola, {{person.preferred_name}}:\n\n${line}`;

export const APPOINTMENT_WORDS: Record<AppointmentUse, { en: Words; es: Words }> = {
  reminder: {
    en: { sms: `${A}: reminder of your appointment on ${D} at ${T}. ${REPLY.en} Details: ${L}`, plain: `${A}: you have an appointment coming up. ${REPLY.en} Details: ${L}`, short: `${A}: appointment ${D}, ${T}. ${REPLY.en}`, shortPlain: `${A}: you have an appointment coming up. ${REPLY.en}`, subject: `Appointment reminder from ${A}`, email: en(`This is a friendly reminder of your appointment with ${A}. We look forward to seeing you.\n\n${D} at ${T}\n\nTo confirm or cancel, open this link: ${L}`) },
    es: { sms: `${A}: le recordamos su cita el ${D} a las ${T}. ${REPLY.es} Detalles: ${L}`, plain: `${A}: tiene una cita próxima. ${REPLY.es} Detalles: ${L}`, short: `${A}: cita ${D}, ${T}. ${REPLY.es}`, shortPlain: `${A}: tiene una cita. ${REPLY.es}`, subject: `Recordatorio de cita de ${A}`, email: es(`Le recordamos su cita con ${A}. Será un gusto atenderle.\n\n${D} a las ${T}\n\nPara confirmar o cancelar, abra este enlace: ${L}`) },
  },
  confirm: {
    en: { sms: `${A}: please confirm your appointment on ${D} at ${T}. ${REPLY.en} Details: ${L}`, plain: `${A}: please confirm your appointment. ${REPLY.en} Details: ${L}`, short: `${A}: appointment ${D}, ${T}. ${REPLY.en}`, shortPlain: `${A}: please confirm your appointment. ${REPLY.en}`, subject: `Appointment reminder from ${A}`, email: en(`Please let us know if you can come to your appointment with ${A}.\n\n${D} at ${T}\n\nTo confirm or cancel, open this link: ${L}`) },
    es: { sms: `${A}: por favor confirme su cita el ${D} a las ${T}. ${REPLY.es} Detalles: ${L}`, plain: `${A}: por favor confirme su cita. ${REPLY.es} Detalles: ${L}`, short: `${A}: cita ${D}, ${T}. ${REPLY.es}`, shortPlain: `${A}: confirme su cita. ${REPLY.es}`, subject: `Recordatorio de cita de ${A}`, email: es(`Por favor díganos si puede venir a su cita con ${A}.\n\n${D} a las ${T}\n\nPara confirmar o cancelar, abra este enlace: ${L}`) },
  },
  created: {
    en: { sms: `${A}: new appointment: ${D} at ${T}. Details: ${L}`, plain: `${A}: you have a new appointment. Details: ${L}`, short: `${A}: new appointment ${D}, ${T}.`, shortPlain: `${A}: new appointment: ${L}`, subject: `New appointment with ${A}`, email: en(`Your appointment with ${A} is booked. We look forward to seeing you.\n\n${D} at ${T}\n\nTo confirm or cancel, open this link: ${L}`) },
    es: { sms: `${A}: nueva cita: ${D} a las ${T}. Detalles: ${L}`, plain: `${A}: tiene una nueva cita. Detalles: ${L}`, short: `${A}: nueva cita ${D}, ${T}.`, shortPlain: `${A}: nueva cita: ${L}`, subject: `Nueva cita con ${A}`, email: es(`Su cita con ${A} está programada. Será un gusto atenderle.\n\n${D} a las ${T}\n\nPara confirmar o cancelar, abra este enlace: ${L}`) },
  },
  changed: {
    en: { sms: `${A}: your appointment changed: ${D} at ${T}. Details: ${L}`, plain: `${A}: your appointment changed. Details: ${L}`, short: `${A}: appointment changed: ${D}, ${T}.`, shortPlain: `${A}: appointment changed: ${L}`, subject: `Your appointment with ${A} changed`, email: en(`Your appointment with ${A} has a new time.\n\n${D} at ${T}\n\nTo confirm or cancel, open this link: ${L}`) },
    es: { sms: `${A}: su cita cambió: ${D} a las ${T}. Detalles: ${L}`, plain: `${A}: su cita cambió. Detalles: ${L}`, short: `${A}: su cita cambió: ${D}, ${T}.`, shortPlain: `${A}: su cita cambió: ${L}`, subject: `Su cita con ${A} cambió`, email: es(`Su cita con ${A} tiene una nueva hora.\n\n${D} a las ${T}\n\nPara confirmar o cancelar, abra este enlace: ${L}`) },
  },
  cancelled: {
    en: { sms: `${A}: your appointment on ${D} at ${T} was canceled. Please call us to rebook.`, plain: `${A}: your appointment was canceled. Please call us to rebook.`, short: `${A}: appointment ${D}, ${T} was canceled. Please call us.`, shortPlain: `${A}: your appointment was canceled. Please call us.`, subject: `Your appointment with ${A} was canceled`, email: en(`Your appointment with ${A} was canceled. We’re sorry for the change.\n\n${D} at ${T}\n\nPlease call us and we’ll be happy to find you another time.`) },
    es: { sms: `${A}: su cita del ${D} a las ${T} fue cancelada. Llámenos para programar otra.`, plain: `${A}: su cita fue cancelada. Llámenos para programar otra.`, short: `${A}: cita del ${D}, ${T} cancelada. Llámenos.`, shortPlain: `${A}: su cita fue cancelada. Llámenos.`, subject: `Su cita con ${A} fue cancelada`, email: es(`Su cita con ${A} fue cancelada. Lamentamos el cambio.\n\n${D} a las ${T}\n\nLlámenos y con gusto le buscaremos otra hora.`) },
  },
  slot_offer: {
    en: { sms: `${A}: a time has opened on ${D} at ${T}. To take it: ${L}`, plain: `${A}: an appointment time has opened. To see it: ${L}`, short: `${A}: open time: ${L}`, shortPlain: `${A}: open time: ${L}`, subject: `An appointment time has opened with ${A}`, email: en(`An appointment time has opened with ${A}. If you’d like it, please accept soon: we offered it to others on our waitlist too.\n\n${D} at ${T}\n\nTo take this time, open this link: ${L}`) },
    es: { sms: `${A}: se abrió un horario el ${D} a las ${T}. Para tomarlo: ${L}`, plain: `${A}: se abrió un horario para una cita. Para verlo: ${L}`, short: `${A}: horario libre: ${L}`, shortPlain: `${A}: horario libre: ${L}`, subject: `Se abrió un horario con ${A}`, email: es(`Se abrió un horario con ${A}. Si lo desea, acéptelo pronto: también lo ofrecimos a otras personas de nuestra lista de espera.\n\n${D} a las ${T}\n\nPara tomar este horario, abra este enlace: ${L}`) },
  },
  slot_filled: {
    en: { sms: `${A}: the time on ${D} at ${T} has been taken. You are still on our waitlist.`, plain: `${A}: the appointment time has been taken. You are still on our waitlist.`, short: `${A}: that time was taken. You are still on our waitlist.`, shortPlain: `${A}: that time was taken. You are still on our waitlist.`, subject: `The appointment time with ${A} has been taken`, email: en(`The time on ${D} at ${T} has already been taken. You’re still on our waitlist, and we’ll let you know as soon as another time opens.`) },
    es: { sms: `${A}: el horario del ${D} a las ${T} ya fue tomado. Sigue en nuestra lista de espera.`, plain: `${A}: el horario ya fue tomado. Sigue en nuestra lista de espera.`, short: `${A}: ese horario ya fue tomado. Sigue en nuestra lista.`, shortPlain: `${A}: ese horario ya fue tomado. Sigue en nuestra lista.`, subject: `El horario con ${A} ya fue tomado`, email: es(`El horario del ${D} a las ${T} ya fue tomado. Sigue en nuestra lista de espera y le avisaremos en cuanto se abra otro.`) },
  },
  request_accepted: {
    en: { sms: `${A}: your appointment is booked for ${D} at ${T}. To change or cancel: ${L}`, plain: `${A}: the appointment you asked for is booked. Details: ${L}`, short: `${A}: appointment booked: ${D}, ${T}.`, shortPlain: `${A}: appointment booked: ${L}`, subject: `Your appointment with ${A}`, email: en(`Your appointment with ${A} is booked. We look forward to seeing you.\n\n${D} at ${T}\n\nTo confirm or cancel, open this link: ${L}`) },
    es: { sms: `${A}: su cita quedó programada para el ${D} a las ${T}. Para cambiar o cancelar: ${L}`, plain: `${A}: la cita que pidió quedó programada. Detalles: ${L}`, short: `${A}: cita programada: ${D}, ${T}.`, shortPlain: `${A}: cita programada: ${L}`, subject: `Su cita con ${A}`, email: es(`Su cita con ${A} está programada. Será un gusto atenderle.\n\n${D} a las ${T}\n\nPara confirmar o cancelar, abra este enlace: ${L}`) },
  },
  request_proposed: {
    en: { sms: `${A}: we can offer you an appointment on ${D} at ${T}. To accept or decline: ${L}`, plain: `${A}: we can offer you another appointment time. To accept or decline: ${L}`, short: `${A}: time offered: ${L}`, shortPlain: `${A}: time offered: ${L}`, subject: `A time for your appointment with ${A}`, email: en(`Thank you for your request. We can offer you this time for your appointment:\n\n${D} at ${T}\n\nTo accept or decline, open this link: ${L}`) },
    es: { sms: `${A}: podemos ofrecerle una cita el ${D} a las ${T}. Para aceptar o rechazar: ${L}`, plain: `${A}: podemos ofrecerle otro horario para su cita. Para aceptar o rechazar: ${L}`, short: `${A}: horario ofrecido: ${L}`, shortPlain: `${A}: horario ofrecido: ${L}`, subject: `Un horario para su cita con ${A}`, email: es(`Gracias por su solicitud. Podemos ofrecerle esta hora para su cita:\n\n${D} a las ${T}\n\nPara aceptar o rechazar, abra este enlace: ${L}`) },
  },
  request_declined: {
    en: { sms: `${A}: we can’t offer the time you asked for. Please call us to find another.`, plain: `${A}: we can’t offer the time you asked for. Please call us to find another.`, subject: `Your appointment request with ${A}`, email: en('Thank you for your request. Unfortunately, the time you asked for isn’t available. Please call us and we’ll be happy to find one that works for you.') },
    es: { sms: `${A}: no podemos ofrecerle el horario que pidió. Llámenos para buscar otro.`, plain: `${A}: no podemos ofrecerle el horario que pidió. Llámenos para buscar otro.`, subject: `Su solicitud de cita con ${A}`, email: es('Gracias por su solicitud. Lamentablemente, la hora que pidió no está disponible. Llámenos y con gusto buscaremos otra que le funcione.') },
  },
  feedback: {
    en: { sms: `${A}: how was your visit? Tell us here: ${L}`, plain: `${A}: how was your visit? Tell us here: ${L}`, short: `${A}: how was your visit? ${L}`, shortPlain: `${A}: how was your visit? ${L}`, subject: `Your visit with ${A}`, email: en(`Thank you for coming in. We’d like to hear how it went. It only takes a minute.\n\nTell us how it went: ${L}`) },
    es: { sms: `${A}: ¿cómo estuvo su visita? Cuéntenos aquí: ${L}`, plain: `${A}: ¿cómo estuvo su visita? Cuéntenos aquí: ${L}`, short: `${A}: ¿cómo estuvo su visita? ${L}`, shortPlain: `${A}: ¿cómo estuvo su visita? ${L}`, subject: `Su visita con ${A}`, email: es(`Gracias por su visita. Nos gustaría saber cómo le fue. Solo toma un minuto.\n\nCuéntenos cómo le fue: ${L}`) },
  },
};

/** The shortest words of the product for one text. */
export const shortWords = (use: AppointmentUse, lang: 'en' | 'es', details: boolean): string => { const w = APPOINTMENT_WORDS[use][lang]; return (details ? w.short ?? w.sms : w.shortPlain ?? w.plain); };

/** Whether the words tell something about the appointment: its day, time, person or place. */
export const tellsDetails = (text: string): boolean => mergeFieldsIn(text).some((f) => f.startsWith('appointment.'));

interface Row { id: string; language: string | null; variant_of_id: string | null; active: boolean | null; approved: boolean; subject: string | null; body: string; channel: string }
export interface ChosenWords { subject: string | null; body: string; lang: 'en' | 'es'; /** The agency's own template, or null for SupportSync's words. */ templateId: string | null }
/** The words for one message: the agency's approved template in the person's language, else SupportSync's. Without `details`, a text never tells the day, time, person or place. */
export async function wordsFor(agencyId: string, use: AppointmentUse, channel: 'sms' | 'email', person: { lang: 'en' | 'es'; language: string | null }, details: boolean): Promise<ChosenWords> {
  const own = await query<Row>(
    `select t.id, t.language, t.variant_of_id, t.active, t.approved, t.subject, t.body, t.channel from o_message_template t left join o_message_template r on r.id = t.variant_of_id
      where t.agency_id = $1 and t.deleted_at is null and t.approved = true and coalesce(t.active, true) and coalesce(r.used_for, t.used_for) = $2 and coalesce(r.channel, t.channel) in ($3, 'any') and (r.id is null or (coalesce(r.active, true) and r.deleted_at is null)) order by (coalesce(r.channel, t.channel) = $3) desc`, [agencyId, USE_KEY[use], channel]);
  const root = own.find((t) => !t.variant_of_id); const shipped = APPOINTMENT_WORDS[use][person.lang]; const standard: ChosenWords = { subject: channel === 'email' ? shipped.subject : null, body: channel === 'email' ? shipped.email : details ? shipped.sms : shipped.plain, lang: person.lang, templateId: null };
  if (!root) return standard;
  const { template, usedFallback } = pickVariant(own, root.id, person.language ?? 'english');
  // Our Spanish is better for a person who reads Spanish than the agency's English.
  if (!template || (usedFallback && person.lang === 'es') || (channel === 'sms' && !details && tellsDetails(template.body))) return standard;
  return { subject: channel === 'email' ? template.subject || shipped.subject : null, body: template.body, lang: /^span|^es/i.test(template.language ?? '') ? 'es' : 'en', templateId: template.id };
}

/** Once: reminder wording that agencies typed into the calendar settings becomes message templates. It was in use, so it stays approved; the old place is emptied. */
export async function moveReminderWords(): Promise<void> {
  const NAMES: Record<string, string> = { first_name: 'person.preferred_name', date: 'appointment.date', time: 'appointment.time', staff: 'appointment.staff', location: 'appointment.location', agency: 'agency.name', link: 'link.appointment' };
  const words = (t: string) => t.replace(/\{(\w+)\}/g, (whole, k: string) => (NAMES[k] ? `{{${NAMES[k]}}}` : whole)).trim();
  type Saved = Record<string, { sms?: string; confirm_sms?: string; email_subject?: string; email_body?: string }>;
  const agencies = await query<{ id: string; saved: Saved }>(`select id, settings #> '{scheduling,reminder_templates}' as saved from agency where settings #> '{scheduling,reminder_templates}' is not null`);
  for (const a of agencies) {
    for (const [use, channel, key] of [['reminder', 'sms', 'sms'], ['confirm', 'sms', 'confirm_sms'], ['reminder', 'email', 'email_body'], ['confirm', 'email', 'email_body']] as const) {
      const label = `${use === 'reminder' ? 'Appointment reminder' : 'Request to confirm an appointment'} (${channel === 'sms' ? 'text' : 'email'})`; let root: string | null = null;
      if ((await query(`select 1 from o_message_template where agency_id = $1 and used_for = $2 and channel = $3 and deleted_at is null`, [a.id, USE_KEY[use], channel])).length) continue;
      const mine = (lang: 'en' | 'es') => { const v = a.saved?.[lang]?.[key]?.trim(); return v ? words(v) : null; }; if (!mine('en') && !mine('es')) continue;
      for (const lang of ['en', 'es'] as const) {
        const own = mine(lang); if (!own && (lang === 'es' || !mine('es'))) continue; const shipped = APPOINTMENT_WORDS[use][lang];
        const [row]: Array<{ id: string }> = await query<{ id: string }>(`insert into o_message_template (agency_id, name, channel, purpose, language, variant_of_id, folder, scope, used_for, subject, body, approved, active, use_count, created_at, updated_at) values ($1,$2,$3,'operational',$4,$5,'appointments','team',$6,$7,$8,true,true,0,$9,$9) returning id`,
          [a.id, label, channel, lang === 'es' ? 'spanish' : 'english', root, USE_KEY[use], channel === 'email' ? words(a.saved?.[lang]?.email_subject?.trim() || shipped.subject) : null, own ?? (channel === 'sms' ? shipped.sms : shipped.email), now()]); root ??= row!.id;
      }
    }
    await query(`update agency set settings = settings #- '{scheduling,reminder_templates}' where id = $1`, [a.id]);
  }
}
