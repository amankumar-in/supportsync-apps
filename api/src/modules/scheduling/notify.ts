// Messages that scheduling sends: in-app notifications for staff, and queued email / text
// messages (the outbox) for members and outside guests. Nothing is delivered here; another
// module sends what is queued. Member messages respect each member's contact permissions and
// quiet hours and carry the minimum necessary (no diagnosis, program or note content).
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { AgencyRow } from '../../lib/context.js';
import { notifyMany, registerNotificationEvent } from '../messaging/notify.js';
import { composeOutside, pickVariant, renderTemplate as fillTemplate, sensitiveSms } from '../messaging/rules.js';
import { DEFAULT_TEMPLATES, DEFAULT_TEMPLATES_ES, neutralTitle, outsideDetailAllowed, publicBaseUrl, schedulingSettings } from './access.js';
import type { EventRow } from './events.js';
import { buildIcs, type IcsEvent } from './ics.js';
import { queueOutbox } from './tables.js';
import { dayIn } from '../../lib/agency-date.js';
import { safeContactProblem } from '../programs/groups.js';
import { isDvService } from '../programs/services-list.js';
import { addDays, fromLocal, localDate, parseTime, toLocal } from './tz.js';

registerNotificationEvent({ key: 'calendar.reminder', group: 'Calendar', label: 'A reminder I set is due', defaults: { push: true } });
registerNotificationEvent({ key: 'calendar.arrival', group: 'Calendar', label: 'A member arrives for my appointment', defaults: { push: true } });
registerNotificationEvent({ key: 'calendar.booking', group: 'Calendar', label: 'Someone books, confirms, moves or cancels online', defaults: { push: true } });
registerNotificationEvent({ key: 'calendar.change', group: 'Calendar', label: 'A colleague changes an entry I am on', defaults: { push: true } });
registerNotificationEvent({ key: 'calendar.outside', group: 'Calendar', label: 'My outside calendar needs attention', defaults: { push: true } });
const EVENT_OF: Record<string, string> = { reminder: 'calendar.reminder', arrival: 'calendar.arrival', booking: 'calendar.booking', cancellation: 'calendar.booking', calendar: 'calendar.change' };

/** Each person hears about it the way they chose in Settings, Notifications: in the app, by email, or on their phone or browser. */
export async function notifyUsers(agencyId: string, userIds: Array<string | null | undefined>, n: { kind?: string; event?: string; title: string; body?: string | null; link?: string | null }): Promise<void> {
  const kind = n.kind ?? 'calendar';
  await notifyMany(agencyId, userIds, { kind, event: n.event ?? EVENT_OF[kind], title: n.title, body: n.body, link: n.link });
}

export { formatWhen, messageLanguage } from './message-language.js';
import { formatWhen, messageLanguage, requestWords, tidyStops, type RequestOutcome } from './message-language.js';

export const renderTemplate = (template: string, fields: Record<string, string>) => tidyStops(template.replace(/\{(\w+)\}/g, (whole, key: string) => (key in fields ? fields[key]! : whole)));

export const eventLink = (row: Pick<EventRow, 'id' | 'start_at'>, tz: string) => `/calendar?date=${localDate(row.start_at, tz)}&event=${row.id}`;

/** The calendar-file form of an event. `minimal` leaves out names and details (used for feeds and anything that leaves the agency). */
export function toIcsEvent(row: EventRow, agencyTz: string, options: { minimal?: boolean; title?: string; start?: Date; end?: Date; recurrenceId?: Date | null; organizer?: { name?: string; email: string } | null; attendees?: IcsEvent['attendees'] } = {}): IcsEvent {
  const tz = row.time_zone || agencyTz;
  const start = options.start ?? row.start_at;
  const end = options.end ?? row.end_at;
  const cancelled = row.status.startsWith('cancelled') || row.status === 'rescheduled';
  return {
    uid: row.ics_uid ?? `${row.id}@supportsync`, title: options.title ?? (options.minimal ? 'Busy' : row.title),
    description: options.minimal ? null : stripHtml(row.description as string | null), location: options.minimal ? null : locationText(row),
    start, end, allDay: row.all_day ? { start: localDate(start, tz), endExclusive: localDate(end, tz) } : null, timeZone: tz,
    rrule: options.recurrenceId || options.start ? null : row.rrule, exdates: options.recurrenceId || options.start ? [] : row.exdates ?? [],
    recurrenceId: options.recurrenceId ?? null, status: cancelled ? 'CANCELLED' : row.status === 'requested' ? 'TENTATIVE' : 'CONFIRMED',
    transparent: row.show_as === 'free', private: row.visibility === 'private', sequence: Number(row.sequence ?? 0), updatedAt: row.updated_at, createdAt: row.created_at,
    url: options.minimal ? null : (row.telehealth_url as string | null) ?? (row.location_type === 'telehealth' && row.telehealth_room ? `${publicBaseUrl()}/visit/${String(row.telehealth_room)}` : null), organizer: options.organizer ?? null, attendees: options.attendees ?? [],
  };
}

const stripHtml = (value: string | null | undefined) => (value ? value.replace(/<br\s*\/?>(?=.)/gi, '\n').replace(/<\/p>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').trim() || null : null);
/** Where a member opens a video visit: the agency's own link, else ours. A random value only. */
export const videoLink = (row: { location_type: string | null; telehealth_url?: unknown; telehealth_room?: unknown }): string | null => (row.location_type !== 'telehealth' ? null : row.telehealth_url ? String(row.telehealth_url) : row.telehealth_room ? `${publicBaseUrl()}/visit/${String(row.telehealth_room)}` : null);
const locationText = (row: EventRow) => (row.location_type === 'telehealth' ? 'Video visit' : row.location_type === 'phone' ? 'Phone call' : (row.address as string | null) ?? null);

/** Emails staff guests and outside guests an invitation, update or cancellation with a calendar file attached. */
export async function emailGuests(agency: AgencyRow, actor: { id: string; name: string; email: string }, row: EventRow, what: 'invited' | 'updated' | 'cancelled', note?: string | null): Promise<number> {
  const attendees = row.attendees ?? [];
  const staffIds = attendees.filter((a) => a.user_id && a.user_id !== actor.id).map((a) => a.user_id!);
  const staff = staffIds.length ? await query<{ id: string; name: string; email: string }>(`select u.id, u.name, u.email from "user" u join membership m on m.user_id = u.id where m.agency_id = $1 and u.id = any($2::text[])`, [agency.id, staffIds]) : [];
  const people = [
    ...staff.map((s) => ({ email: s.email, name: s.name, outside: false, a: attendees.find((x) => x.user_id === s.id)! })),
    ...attendees.filter((a) => a.type === 'guest' && a.email).map((a) => ({ email: a.email!, name: a.name ?? a.email!, outside: true, a })),
  ];
  if (!people.length) return 0;
  const tz = row.time_zone || agency.timezone;
  const when = formatWhen(row.start_at, tz, row.all_day === true);
  const subjectFor = (title: string) => (what === 'cancelled' ? `Canceled: ${title} (${when.text})` : what === 'updated' ? `Updated: ${title} (${when.text})` : `Invitation: ${title} (${when.text})`);
  // An appointment with a member leaves the agency as "Appointment" and its time: no member, program or service name and no notes,
  // unless the agency has recorded the agreement that allows fuller detail.
  const hasMember = Boolean(row.member_id) || (row.member_ids ?? []).length > 0 || (row.roster ?? []).length > 0;
  const neutralOutside = row.kind === 'appointment' && hasMember && !outsideDetailAllowed(agency);
  const seeGuests = row.guest_permissions?.see_guests !== false;
  let sent = 0;
  for (const person of people) {
    const neutral = (person.outside && neutralOutside) || isDvService(row.group_service);
    const title = neutral ? neutralTitle(row) : row.title;
    // Outside guests get the title and time only; member names and notes stay inside the agency.
    const ics = buildIcs([toIcsEvent(row, agency.timezone, {
      minimal: neutral, title, organizer: { name: actor.name, email: actor.email },
      attendees: (seeGuests && !neutral ? people : [person]).map((p) => ({ email: p.email, name: p.name, rsvp: p.a.rsvp, optional: p.a.optional })),
    })], { method: what === 'cancelled' ? 'CANCEL' : 'REQUEST', now: now() });
    const lines = [what === 'cancelled' ? `${actor.name} canceled this event.` : what === 'updated' ? `${actor.name} changed this event.` : `${actor.name} invited you.`, '', title, when.text + (row.all_day ? '' : ` (${tz})`)];
    if (!person.outside && locationText(row)) lines.push(locationText(row)!);
    if (note && !neutral) lines.push('', note);
    if (!person.outside) lines.push('', `${publicBaseUrl()}${eventLink(row, tz)}`);
    await queueOutbox({ agencyId: agency.id, channel: 'email', to: person.email, subject: subjectFor(title), body: lines.join('\n'), eventId: row.id, userId: person.a.user_id ?? null, kind: `event_${what}`,
      attachments: [{ filename: 'invite.ics', content_type: `text/calendar; method=${what === 'cancelled' ? 'CANCEL' : 'REQUEST'}`, content: ics }], at: now() });
    sent++;
  }
  return sent;
}

export interface MemberContact { id: string; first_name: string; last_name?: string | null; preferred_name: string | null; phone: string | null; email: string | null; ok_text: boolean | null; ok_email: boolean | null; written_language: string | null; reminder_channel?: string | null; reminders_exempt?: boolean | null; quiet_start: string | null; quiet_end: string | null; safety_hold: boolean | null; safety_flags?: string[] | null; confidential_address?: boolean | null; is_minor_consent?: boolean | null }

export async function loadMemberContact(agencyId: string, memberId: string): Promise<MemberContact | null> {
  const rows = await query<MemberContact>(`select id, first_name, last_name, preferred_name, phone, email, ok_text, ok_email, written_language, reminder_channel, reminders_exempt, quiet_start, quiet_end, safety_hold, safety_flags, confidential_address, is_minor_consent from o_member where agency_id = $1 and id = $2 and deleted_at is null`, [agencyId, memberId]);
  return rows[0] ?? null;
}

/** If `at` falls inside the member's quiet hours (agency time zone), the instant the quiet hours end; otherwise null. */
export function quietUntil(member: Pick<MemberContact, 'quiet_start' | 'quiet_end'>, at: Date, tz: string): Date | null {
  if (!member.quiet_start || !member.quiet_end || member.quiet_start === member.quiet_end) return null;
  const s = parseTime(member.quiet_start); const e = parseTime(member.quiet_end);
  const local = toLocal(at, tz);
  const t = local.h * 60 + local.mi; const start = s.h * 60 + s.mi; const end = e.h * 60 + e.mi;
  const inside = start < end ? t >= start && t < end : t >= start || t < end;
  if (!inside) return null;
  const endDay = start < end || t < end ? local : addDays(local, 1);
  return fromLocal({ ...endDay, h: e.h, mi: e.mi, s: 0 }, tz);
}

/** The most sensitive members: a confidential address, a domestic violence concern, or a minor who consents to their own care.
 *  What leaves the agency for them says only "Please call us": no date, no time, no link. */
export const mostSensitive = (m: Pick<MemberContact, 'safety_flags' | 'confidential_address' | 'is_minor_consent'>) =>
  m.is_minor_consent === true || m.confidential_address === true || (m.safety_flags ?? []).some((f) => f === 'domestic_violence_concern' || f === 'confidential_address');

/** All that leaves the agency for the most sensitive members. */
export const callUsWords = (agencyName: string, lang: 'en' | 'es', channel: 'sms' | 'email'): { subject: string | null; body: string } => (channel === 'sms'
  ? { subject: null, body: lang === 'es' ? `${agencyName}: Por favor llámenos. Responda STOP para no recibir más mensajes.` : sensitiveSms(agencyName) }
  : { subject: lang === 'es' ? 'Nueva notificación' : 'New notification', body: lang === 'es' ? `Por favor llame a ${agencyName}.` : `Please call ${agencyName}.` });

type NotSent = 'exempt' | 'no_permission' | 'no_contact_details' | 'safety_hold' | 'quiet_hours' | 'member_not_found' | 'call_only' | 'template_incomplete' | 'safe_contact';
export type MemberMessageResult = { queued: true; channel: 'sms' | 'email'; send_after: Date | null } | { queued: false; reason: NotSent };
export type MemberMessagePurpose = 'reminder' | 'confirm' | 'created' | 'changed' | 'cancelled' | 'slot_offer' | 'slot_filled' | 'feedback' | RequestOutcome;
export interface MemberMessageOptions {
  channel?: 'sms' | 'email'; /** Only these channels may be used; the member's preferred one comes first. */ channels?: Array<'sms' | 'email'>;
  start?: Date; link?: string; notAfter?: Date; staffName?: string | null; /** An approved message template to use instead of the standard wording. */ templateId?: string;
}
export type ComposedMessage = { ok: true; channel: 'sms' | 'email'; to: string; subject: string | null; body: string; language: 'en' | 'es'; send_after: Date | null; /** Only "Please call us". */ call_us?: true } | { ok: false; reason: NotSent };

/**
 * Writes one message to a member about an appointment, if they allow it. Nothing is sent.
 * `channel` limits it to text or email; without it, text is tried first, then email.
 * `notAfter`: refused if quiet hours would push the message past this instant (for reminders).
 */
export async function composeMemberMessage(agency: AgencyRow, row: EventRow, memberId: string, purpose: MemberMessagePurpose, options: MemberMessageOptions = {}): Promise<ComposedMessage> {
  const member = await loadMemberContact(agency.id, memberId);
  if (!member) return { ok: false, reason: 'member_not_found' };
  if (member.safety_hold) return { ok: false, reason: 'safety_hold' };
  if (await safeContactProblem(agency.id, member.id, dayIn(agency.timezone, now()))) return { ok: false, reason: 'safe_contact' };
  // A member who asked for no reminders gets none, from the automatic run or a staff-run one.
  if ((purpose === 'reminder' || purpose === 'confirm') && member.reminders_exempt === true) return { ok: false, reason: 'exempt' };
  const canText = member.ok_text === true && Boolean(member.phone);
  const canEmail = member.ok_email === true && Boolean(member.email);
  // The member's own choice of channel wins where they allow that kind of contact; otherwise the reminder's own channel is used.
  const preferred = member.reminder_channel === 'text_message' ? 'sms' : member.reminder_channel === 'email' ? 'email' : null;
  const allowed = options.channels?.length ? options.channels : null; const can = (c: 'sms' | 'email') => (c === 'sms' ? canText : canEmail);
  const channel = (purpose === 'reminder' || purpose === 'confirm') && preferred && can(preferred) && (!allowed || allowed.includes(preferred)) ? preferred
    : allowed ? allowed.find(can) ?? allowed[0]! : options.channel ?? (canText ? 'sms' : 'email');
  if (channel === 'sms' ? !canText : !canEmail) {
    const agreed = channel === 'sms' ? member.ok_text === true : member.ok_email === true;
    return { ok: false, reason: agreed ? 'no_contact_details' : 'no_permission' };
  }
  if (await safeContactProblem(agency.id, member.id, dayIn(agency.timezone, now()), channel === 'sms' ? member.phone : member.email)) return { ok: false, reason: 'safe_contact' };
  const at = now();
  // A member's own quiet hours, or outside the agency's contact hours when they set none.
  const hours = schedulingSettings(agency);
  const sendAfter = quietUntil(member.quiet_start && member.quiet_end ? member : { quiet_start: hours.contact_to, quiet_end: hours.contact_from }, at, agency.timezone);
  if (sendAfter && options.notAfter && sendAfter >= options.notAfter) return { ok: false, reason: 'quiet_hours' };
  const tz = agency.timezone;
  const start = options.start ?? row.start_at;
  const lang = messageLanguage(member.written_language);
  const when = formatWhen(start, tz, row.all_day === true, lang);
  const to = channel === 'sms' ? member.phone! : member.email!;
  if (mostSensitive(member)) {
    // An offer or a "taken" notice makes no sense without its time: staff call instead.
    if (purpose === 'slot_offer' || purpose === 'slot_filled' || purpose === 'request_proposed' || purpose === 'feedback') return { ok: false, reason: 'call_only' };
    return { ok: true, channel, to, language: lang, send_after: sendAfter, call_us: true, ...callUsWords(agency.name, lang, channel) };
  }
  const settings = schedulingSettings(agency);
  const templates = { ...(lang === 'es' ? DEFAULT_TEMPLATES_ES : DEFAULT_TEMPLATES), ...settings.reminder_templates[lang] };
  const link = options.link ?? `${publicBaseUrl()}/appointment/${row.confirm_token}`;
  const join = videoLink(row); const video = join && ['reminder', 'confirm', 'created', 'changed'].includes(purpose) ? (lang === 'es' ? `Para entrar a la visita por video: ${join}` : `To join the video visit: ${join}`) : null;
  const fields = { first_name: member.preferred_name || member.first_name, date: when.date, time: when.time, agency: agency.name, link, staff: options.staffName ?? '', location: isDvService(row.group_service) ? '' : locationText(row) ?? '' };
  if (options.templateId) {
    const all = await query<MessageTemplateRow>(`select id, language, variant_of_id, active, approved, subject, body from o_message_template where agency_id = $1 and deleted_at is null and approved = true`, [agency.id]);
    const { template } = pickVariant(all, options.templateId, member.written_language);
    if (!template) return { ok: false, reason: 'template_incomplete' };
    const person = { first_name: member.first_name, preferred_name: member.preferred_name || member.first_name };
    const data = { person, member: person, agency: { name: agency.name, phone: agency.phone ?? '' }, me: {}, link: { appointment: link, video: join ?? '' }, appointment: { date: when.date, time: when.time, staff: options.staffName ?? '' } };
    const text = fillTemplate(template.body, data); const subject = fillTemplate(template.subject ?? '', data);
    if (text.missing.length || subject.missing.length) return { ok: false, reason: 'template_incomplete' };
    const made = composeOutside(channel, 'operational', video && !text.text.includes(join!) ? `${text.text}${channel === 'sms' ? ' ' : '\n\n'}${video}` : text.text, { agencyName: agency.name, subject: subject.text || null });
    return { ok: true, channel, to, language: messageLanguage(template.language), send_after: sendAfter, ...made };
  }
  if (purpose === 'feedback') {
    const line = lang === 'es' ? `¿cómo estuvo su visita? Cuéntenos aquí: ${link}` : `how was your visit? Tell us here: ${link}`;
    const sentence = line.charAt(0) === '¿' ? `¿C${line.slice(2)}` : line.charAt(0).toUpperCase() + line.slice(1);
    return { ok: true, channel, to, language: lang, send_after: sendAfter, subject: channel === 'email' ? (lang === 'es' ? `Su visita con ${agency.name}` : `Your visit with ${agency.name}`) : null,
      body: channel === 'sms' ? `${agency.name}: ${line}` : lang === 'es' ? `Hola ${fields.first_name}:\n\n${sentence}\n\nGracias.` : `Hello ${fields.first_name},\n\n${sentence}\n\nThank you.` };
  }
  if (purpose === 'request_accepted' || purpose === 'request_proposed' || purpose === 'request_declined') {
    const words = requestWords(purpose, lang, agency.name, when, link);
    const sentence = words.line.charAt(0).toUpperCase() + words.line.slice(1);
    return { ok: true, channel, to, language: lang, send_after: sendAfter, subject: channel === 'email' ? words.subject : null,
      body: channel === 'sms' ? `${agency.name}: ${words.line}` : lang === 'es' ? `Hola ${fields.first_name}:\n\n${sentence}\n\nGracias.` : `Hello ${fields.first_name},\n\n${sentence}\n\nThank you.` };
  }
  const w = lang === 'es' ? {
    created: 'Nueva cita', changed: 'Su cita cambió', cancelled: 'Su cita fue cancelada', slot_offer: 'Se abrió un horario para una cita', slot_filled: 'El horario ya fue tomado',
    smsCancelled: `${agency.name}: su cita del ${when.date} a las ${when.time} fue cancelada. Llámenos para programar otra.`,
    smsOffer: `${agency.name}: se abrió un horario el ${when.date} a las ${when.time}. Para tomarlo: ${link}`,
    smsFilled: `${agency.name}: el horario del ${when.date} a las ${when.time} ya fue tomado. Sigue en nuestra lista de espera.`,
    smsOther: (lead: string) => `${agency.name}: ${lead.toLowerCase()}: ${when.date} a las ${when.time}. Detalles: ${link}`,
    hello: `Hola ${fields.first_name}:`, thanks: 'Gracias.',
    mailCancelled: `Su cita con ${agency.name} del ${when.date} a las ${when.time} fue cancelada. Comuníquese con nosotros para programar otra.`,
    mailFilled: `El horario del ${when.date} a las ${when.time} ya fue tomado por otra persona. Sigue en nuestra lista de espera y le avisaremos cuando se abra otro.`,
    mailOffer: `Se abrió un horario con ${agency.name} el ${when.date} a las ${when.time}. La primera persona que lo acepte se lo queda.\n\nPara tomarlo, abra este enlace: ${link}`,
    mailOther: (lead: string) => `${lead}: ${when.date} a las ${when.time} con ${agency.name}.\n\nPara confirmar o cancelar, abra este enlace: ${link}`,
  } : {
    created: 'New appointment', changed: 'Your appointment changed', cancelled: 'Your appointment was canceled', slot_offer: 'An appointment time has opened', slot_filled: 'The appointment time has been taken',
    smsCancelled: `${agency.name}: your appointment on ${when.date} at ${when.time} was canceled. Please call us to rebook.`,
    smsOffer: `${agency.name}: a time has opened on ${when.date} at ${when.time}. To take it: ${link}`,
    smsFilled: `${agency.name}: the time on ${when.date} at ${when.time} has been taken. You are still on our waitlist.`,
    smsOther: (lead: string) => `${agency.name}: ${lead.toLowerCase()}: ${when.date} at ${when.time}. Details: ${link}`,
    hello: `Hello ${fields.first_name},`, thanks: 'Thank you.',
    mailCancelled: `Your appointment with ${agency.name} on ${when.date} at ${when.time} was canceled. Please contact us to rebook.`,
    mailFilled: `The appointment time on ${when.date} at ${when.time} has been taken by someone else. You are still on our waitlist and we will contact you when another time opens.`,
    mailOffer: `An appointment time has opened with ${agency.name} on ${when.date} at ${when.time}. The first person to accept gets it.\n\nTo take it, open this link: ${link}`,
    mailOther: (lead: string) => `${lead}: ${when.date} at ${when.time} with ${agency.name}.\n\nTo confirm or cancel, open this link: ${link}`,
  };
  const lead = purpose === 'created' ? w.created : purpose === 'changed' ? w.changed : purpose === 'cancelled' ? w.cancelled : purpose === 'slot_offer' ? w.slot_offer : purpose === 'slot_filled' ? w.slot_filled : null;
  let subject: string | null = null;
  let body: string;
  if (channel === 'sms') {
    body = purpose === 'reminder' ? renderTemplate(templates.sms, fields) : purpose === 'confirm' ? renderTemplate(templates.confirm_sms, fields)
      : purpose === 'cancelled' ? w.smsCancelled : purpose === 'slot_offer' ? w.smsOffer : purpose === 'slot_filled' ? w.smsFilled : w.smsOther(lead ?? '');
  } else {
    subject = purpose === 'reminder' || purpose === 'confirm' ? renderTemplate(templates.email_subject, fields) : `${lead} — ${agency.name}`;
    body = purpose === 'reminder' || purpose === 'confirm' ? renderTemplate(templates.email_body, fields)
      : `${w.hello}\n\n${purpose === 'cancelled' ? w.mailCancelled : purpose === 'slot_filled' ? w.mailFilled : purpose === 'slot_offer' ? w.mailOffer : w.mailOther(lead ?? '')}\n\n${w.thanks}`;
  }
  // The member's own link into a video visit stands in every message that tells its time.
  if (video && !body.includes(join!)) body = channel === 'sms' ? `${body} ${video}` : body.replace(/\n\n([^\n]*)$/, (_m, last: string) => `\n\n${video}\n\n${last}`);
  return { ok: true, channel, to, subject, body, language: lang, send_after: sendAfter };
}
interface MessageTemplateRow { id: string; language: string | null; variant_of_id: string | null; active: boolean | null; approved: boolean; subject: string | null; body: string }

/** Tells the member what became of a booking, a change or a request. Reminders, offers and surveys are ours to start, so the limits hold them. */
const ANSWERS: MemberMessagePurpose[] = ['created', 'changed', 'cancelled', 'slot_filled', 'request_accepted', 'request_proposed', 'request_declined'];
/** Writes and queues one message to a member about an appointment, if they allow it. */
export async function messageMember(agency: AgencyRow, row: EventRow, memberId: string, purpose: MemberMessagePurpose, options: MemberMessageOptions = {}): Promise<MemberMessageResult> {
  const made = await composeMemberMessage(agency, row, memberId, purpose, options);
  if (!made.ok) return { queued: false, reason: made.reason };
  await queueOutbox({ agencyId: agency.id, channel: made.channel, to: made.to, subject: made.subject, body: made.body, eventId: row.id, memberId, kind: `member_${purpose}`, sendAfter: made.send_after, at: now(),
    // Every sending rule of messaging is checked when it leaves; what may not go becomes a task to call.
    meta: { recheck: true, use: 'appointment', ...(ANSWERS.includes(purpose) ? { answer: true } : {}), person_object: 'member', person_id: memberId, purpose: made.call_us ? 'sensitive' : 'operational', staff_body: made.body, staff_subject: made.subject, from_template: true } });
  return { queued: true, channel: made.channel, send_after: made.send_after };
}
