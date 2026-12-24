// Messages that scheduling sends: in-app notifications for staff, and queued email / text
// messages (the outbox) for members and outside guests. Nothing is delivered here; another
// module sends what is queued. Member messages respect each member's contact permissions and
// quiet hours and carry the minimum necessary (no diagnosis, program or note content).
import { guestRefused } from '../portal/visibility.js';
import { openTags } from '../../db/scope.js';
import { discreetFor } from '../messaging/discreet.js';
import { appointmentLink, bookerMail, dayCard, intoCalendar, videoLink, withoutLink } from './appointment-mail.js';
import { button, hello, type Mail, mailOf, mailText, type MailBlock, text, withNumber } from '../messaging/mail.js';
import { calendarTitle, demoOf } from './demo-words.js';
import { tellInstead } from '../messaging/call-instead.js';
import { isOff } from '../messaging/notices.js';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { AgencyRow } from '../../lib/context.js';
import { notifyMany, registerNotificationEvent } from '../messaging/notify.js';
import { composeOutside, pickVariant, renderTemplate as fillTemplate, sensitiveSms } from '../messaging/rules.js';
import { isOurPage } from '../portal/links.js';
import { aboutPerson, neutralTitle, outsideDetailAllowed, publicBaseUrl, schedulingSettings, titleInEmail } from './access.js';
import type { EventRow } from './events.js';
import { REPLY, shortWords, tellsDetails, wordsFor } from './member-words.js';
import { messagingSettings, numberOf } from '../messaging/settings.js';
import { needsShortText } from '../messaging/agreements.js';
import { detailsAllowed } from '../messaging/text-details.js';
import { buildIcs, type IcsEvent } from './ics.js';
import { queueOutbox } from './tables.js';
import { dayIn } from '../../lib/agency-date.js';
import { safeContactProblem } from '../programs/groups.js';
import { isDvService } from '../programs/services-list.js';
import { addDays, fromLocal, localDate, parseTime, toLocal } from './tz.js';

registerNotificationEvent({ key: 'calendar.reminder', group: 'Calendar', label: 'A reminder I set is due', defaults: { push: true } });
registerNotificationEvent({ key: 'calendar.arrival', group: 'Calendar', label: 'A member arrives for my appointment', defaults: { push: true } });
registerNotificationEvent({ key: 'calendar.booking', group: 'Calendar', label: 'Someone books, confirms, moves or cancels online', defaults: { push: true } });
registerNotificationEvent({ key: 'calendar.change', group: 'Calendar', label: 'A colleague changes an event I’m on', defaults: { push: true } });
registerNotificationEvent({ key: 'calendar.outside', group: 'Calendar', label: 'Connected calendar has a sync error', defaults: { push: true } });
const EVENT_OF: Record<string, string> = { reminder: 'calendar.reminder', arrival: 'calendar.arrival', booking: 'calendar.booking', cancellation: 'calendar.booking', calendar: 'calendar.change' };

/** Each person hears about it the way they chose in Settings, Notifications: in the app, by email, or on their phone or browser. */
export async function notifyUsers(agencyId: string, userIds: Array<string | null | undefined>, n: { kind?: string; event?: string; title: string; body?: string | null; link?: string | null }): Promise<void> {
  const kind = n.kind ?? 'calendar';
  await notifyMany(agencyId, userIds, { kind, event: n.event ?? EVENT_OF[kind], title: n.title, body: n.body, link: n.link });
}

export { formatWhen, messageLanguage } from './message-language.js';
import { formatWhen, messageLanguage, tidyStops, type RequestOutcome } from './message-language.js';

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
export const locationText = (row: EventRow) => (row.location_type === 'telehealth' ? 'Video visit' : row.location_type === 'phone' ? 'Phone call' : (row.address as string | null) ?? null);

/** Emails staff guests and outside guests an invitation, update or cancellation with a calendar file attached. */
/** What an outside guest is told the entry is: "Appointment" for anything about a member, unless the agency's agreement allows more. */
export function guestTitle(agency: AgencyRow, row: EventRow): string {
  const hasMember = Boolean(row.member_id) || (row.member_ids ?? []).length > 0 || (row.roster ?? []).length > 0;
  const neutral = (hasMember && !outsideDetailAllowed(agency)) || isDvService(row.group_service) || Boolean((row.sensitive_tags as string[] | null)?.length);
  return neutral ? neutralTitle(row) : row.title;
}

export async function emailGuests(agency: AgencyRow, actor: { id: string; name: string; email: string }, row: EventRow, what: 'invited' | 'updated' | 'cancelled', note?: string | null): Promise<number> {
  const attendees = row.attendees ?? [];
  const staffIds = attendees.filter((a) => a.user_id && a.user_id !== actor.id).map((a) => a.user_id!);
  const staff = staffIds.length ? await query<{ id: string; name: string; email: string }>(`select u.id, u.name, u.email from "user" u join membership m on m.user_id = u.id where m.agency_id = $1 and u.id = any($2::text[])`, [agency.id, staffIds]) : [];
  const people = [
    ...staff.map((s) => ({ email: s.email, name: s.name, outside: false, a: attendees.find((x) => x.user_id === s.id)! })),
    ...attendees.filter((a) => a.type === 'guest' && a.email).map((a) => ({ email: a.email!, name: a.name ?? a.email!, outside: true, a })),
  ];
  // A helper on file is invited only when the one visibility check lets them hear of it (PORT-057); whoever invited them reads why not.
  if (what !== 'cancelled') for (const p of people.filter((x) => x.outside)) {
    const why = await guestRefused(agency.id, [...new Set([row.member_id, ...(row.member_ids ?? [])].filter((x): x is string => Boolean(x)))], p.email, (row.episode_id as string | null | undefined) ?? null); if (!why) continue;
    people.splice(people.indexOf(p), 1); await notifyUsers(agency.id, [actor.id], { title: 'One guest was not invited', body: why, link: eventLink(row, agency.timezone) });
  }
  if (!people.length) return 0;
  const tz = row.time_zone || agency.timezone;
  // A time kept in another zone than the agency's is said with the zone's name.
  const when = formatWhen(row.start_at, tz, row.all_day === true, 'en', tz !== agency.timezone);
  const subjectFor = (title: string) => (what === 'cancelled' ? `Canceled: ${title} (${when.text})` : what === 'updated' ? `Updated: ${title} (${when.text})` : `Invitation: ${title} (${when.text})`);
  // An appointment with a member leaves the agency as "Appointment" and its time: no member, program or service name and no notes,
  // unless the agency has recorded the agreement that allows fuller detail.
  const hasMember = Boolean(row.member_id) || (row.member_ids ?? []).length > 0 || (row.roster ?? []).length > 0;
  const neutralOutside = hasMember && !outsideDetailAllowed(agency);
  const seeGuests = row.guest_permissions?.see_guests !== false;
  let sent = 0;
  for (const person of people) {
    const neutral = (person.outside ? neutralOutside : aboutPerson(row)) || isDvService(row.group_service) || Boolean((row.sensitive_tags as string[] | null)?.length);
    const title = !neutral ? row.title : person.outside ? neutralTitle(row) : titleInEmail(row);
    // An entry about a person: only its kind and time, also to staff. Names, place and notes stay in the product; the link opens them.
    const ics = buildIcs([toIcsEvent(row, agency.timezone, {
      minimal: neutral, title, organizer: { name: actor.name, email: actor.email },
      attendees: (seeGuests && !neutral ? people : [person]).map((p) => ({ email: p.email, name: p.name, rsvp: p.a.rsvp, optional: p.a.optional })),
    })], { method: what === 'cancelled' ? 'CANCEL' : 'REQUEST', now: now() });
    const place = !person.outside && !neutral ? locationText(row) : null; const off = what === 'cancelled'; const instant = { start: row.start_at.toISOString(), end: row.end_at.toISOString(), zone: tz };
    const facts = [...(place ? [{ label: 'Where', value: place }] : []), { label: 'From', value: actor.name }];
    const go: MailBlock[] = !person.outside ? [button(off ? 'Open calendar' : 'View in calendar', `${publicBaseUrl()}${eventLink(row, tz)}`)] : off ? [] : [button('Accept or decline', (await import('./guest-rsvp.js')).rsvpLink(row.id, person.email))];
    const mail: Mail = { lang: 'en', title, preview: when.text, blocks: [text(off ? `${actor.name} canceled this event.` : what === 'updated' ? `${actor.name} changed this event. Here are the updated details.` : `${actor.name} invited you to this event.`), { kind: 'day', ...instant, ...(row.all_day ? { allDay: true } : {}), ...(off ? { off: true } : {}), facts }, ...(note && !neutral ? [text(note)] : []), ...go] };
    await queueOutbox({ agencyId: agency.id, channel: 'email', to: person.email, subject: subjectFor(title), body: mail, eventId: row.id, userId: person.a.user_id ?? null, kind: `event_${what}`,
      attachments: [{ filename: 'invite.ics', content_type: `text/calendar; method=${what === 'cancelled' ? 'CANCEL' : 'REQUEST'}`, content: ics }], at: now() });
    sent++;
  }
  return sent;
}

/** Tells someone who booked on a booking page that staff moved or canceled their time. The words say the kind of appointment and nothing else. */
export async function emailBooker(agency: AgencyRow, row: EventRow, what: 'updated' | 'cancelled'): Promise<void> {
  const asked = row.booking_answers as { contact?: { first_name?: string; email?: string } | null; language?: string | null; time_zone?: string | null } | null | undefined;
  const who = asked?.contact;
  if (!who?.email) return;
  const lang = asked?.language === 'es' ? 'es' : 'en'; const { subject, mail } = await bookerMail(agency, row, what === 'cancelled' ? 'canceled' : 'moved', { name: who.first_name, lang, zone: asked?.time_zone || (row.time_zone as string | null) || agency.timezone });
  const [from] = row.booking_page_id ? await query<{ slug: string }>(`select slug from o_booking_page where id = $1 and agency_id = $2`, [row.booking_page_id, agency.id]) : []; const demo = await demoOf(agency, from?.slug, row);
  const ics = buildIcs([toIcsEvent(row, agency.timezone, { minimal: true, title: demo ? calendarTitle(demo, lang === 'es') : lang === 'es' ? 'Cita' : 'Appointment' })], { method: what === 'cancelled' ? 'CANCEL' : 'PUBLISH', now: now() });
  await queueOutbox({ agencyId: agency.id, channel: 'email', to: who.email, eventId: row.id, kind: `booking_${what === 'cancelled' ? 'canceled' : 'moved'}`, at: now(), subject, body: mail, attachments: [{ filename: 'appointment.ics', content_type: 'text/calendar', content: ics }] });
}

export interface MemberContact { id: string; first_name: string; last_name?: string | null; preferred_name: string | null; phone: string | null; safe_phone?: string | null; email: string | null; ok_text: boolean | null; unsafe_to_text?: boolean | null; ok_email: boolean | null; written_language: string | null; reminder_channel?: string | null; reminders_exempt?: boolean | null; staff_assisted?: boolean | null; notices_off?: string[] | null; quiet_start: string | null; quiet_end: string | null; safety_hold: boolean | null; safety_flags?: string[] | null; confidential_address?: boolean | null; is_minor_consent?: boolean | null }

export async function loadMemberContact(agencyId: string, memberId: string): Promise<MemberContact | null> {
  const rows = await query<MemberContact>(`select id, first_name, last_name, preferred_name, phone, safe_phone, email, ok_text, unsafe_to_text, ok_email, written_language, reminder_channel, reminders_exempt, staff_assisted, notices_off, quiet_start, quiet_end, safety_hold, safety_flags, confidential_address, is_minor_consent from o_member where agency_id = $1 and id = $2 and deleted_at is null`, [agencyId, memberId]);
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
  ? { subject: null, body: sensitiveSms(agencyName, lang) }
  : { subject: lang === 'es' ? 'Nueva notificación' : 'New notification', body: lang === 'es' ? `Por favor llame a ${agencyName}.` : `Please call ${agencyName}.` });

type NotSent = 'exempt' | 'no_permission' | 'no_contact_details' | 'safety_hold' | 'quiet_hours' | 'member_not_found' | 'call_only' | 'template_incomplete' | 'text_details' | 'safe_contact' | 'staff_assisted' | 'own_choice' | /** A sending rule of messaging stops it; `why` is its sentence. */ 'sending_rules';
export type MemberMessageResult = { queued: true; channel: 'sms' | 'email'; send_after: Date | null } | { queued: false; reason: NotSent; why?: string };
export type MemberMessagePurpose = 'reminder' | 'confirm' | 'created' | 'changed' | 'cancelled' | 'slot_offer' | 'slot_filled' | 'feedback' | RequestOutcome;
export interface MemberMessageOptions {
  channel?: 'sms' | 'email'; /** Only these channels may be used; the member's preferred one comes first. */ channels?: Array<'sms' | 'email'>;
  start?: Date; link?: string; notAfter?: Date; staffName?: string | null; /** An approved message template to use instead of the standard wording. */ templateId?: string;
}
export type ComposedMessage = { ok: true; channel: 'sms' | 'email'; to: string; subject: string | null; body: string; language: 'en' | 'es'; send_after: Date | null; /** An email in its parts. */ mail?: Mail; /** Only "Please call us". */ call_us?: true } | { ok: false; reason: NotSent; why?: string };

/**
 * Writes one message to a member about an appointment, if they allow it. Nothing is sent.
 * `channel` limits it to text or email; without it, text is tried first, then email.
 * `notAfter`: refused if quiet hours would push the message past this instant (for reminders).
 */
export async function composeMemberMessage(agency: AgencyRow, row: EventRow, memberId: string, purpose: MemberMessagePurpose, options: MemberMessageOptions = {}): Promise<ComposedMessage> {
  const member = await loadMemberContact(agency.id, memberId);
  if (!member) return { ok: false, reason: 'member_not_found' };
  if (member.staff_assisted) return { ok: false, reason: 'staff_assisted' };
  if (member.safety_hold) return { ok: false, reason: 'safety_hold' };
  if (await safeContactProblem(agency.id, member.id, dayIn(agency.timezone, now()))) return { ok: false, reason: 'safe_contact' };
  // A member who asked for no reminders gets none, from the automatic run or a staff-run one.
  if ((purpose === 'reminder' || purpose === 'confirm') && member.reminders_exempt === true) return { ok: false, reason: 'exempt' };
  // The kinds of notices the member turned off, for texts and for email.
  const noText = isOff(member.notices_off, 'appointment', 'sms'); const noEmail = isOff(member.notices_off, 'appointment', 'email');
  // The most sensitive members get “Please call us” on their safe number only.
  const phone = mostSensitive(member) ? member.safe_phone : member.phone;
  const canText = member.ok_text === true && member.unsafe_to_text !== true && Boolean(phone) && !noText;
  const canEmail = member.ok_email === true && Boolean(member.email) && !noEmail;
  // The member's own choice of channel wins where they allow that kind of contact; otherwise the reminder's own channel is used.
  const preferred = member.reminder_channel === 'text_message' ? 'sms' : member.reminder_channel === 'email' ? 'email' : null;
  const allowed = options.channels?.length ? options.channels : null; const can = (c: 'sms' | 'email') => (c === 'sms' ? canText : canEmail);
  const channel = (purpose === 'reminder' || purpose === 'confirm') && preferred && can(preferred) && (!allowed || allowed.includes(preferred)) ? preferred
    : allowed ? allowed.find(can) ?? allowed[0]! : options.channel ?? (canText ? 'sms' : 'email');
  if (channel === 'sms' ? !canText : !canEmail) {
    const agreed = channel === 'sms' ? member.ok_text === true && member.unsafe_to_text !== true : member.ok_email === true;
    return { ok: false, reason: !agreed ? 'no_permission' : (channel === 'sms' ? noText : noEmail) ? 'own_choice' : 'no_contact_details' };
  }
  if (await safeContactProblem(agency.id, member.id, dayIn(agency.timezone, now()), channel === 'sms' ? phone : member.email)) return { ok: false, reason: 'safe_contact' };
  const at = now();
  // A member's own quiet hours, or outside the agency's contact hours when they set none.
  const hours = schedulingSettings(agency);
  const sendAfter = quietUntil(member.quiet_start && member.quiet_end ? member : { quiet_start: hours.contact_to, quiet_end: hours.contact_from }, at, agency.timezone);
  if (sendAfter && options.notAfter && sendAfter >= options.notAfter) return { ok: false, reason: 'quiet_hours' };
  const tz = (row.time_zone as string | null) || agency.timezone;
  const start = options.start ?? row.start_at;
  const lang = messageLanguage(member.written_language);
  const when = formatWhen(start, tz, row.all_day === true, lang, tz !== agency.timezone);
  const to = channel === 'sms' ? phone! : member.email!;
  // A visit of a case tagged sensitive, substance use or minor consent is told the same way (PORT-183). The answer is only used to choose the words.
  const taggedCase = (row.sensitive_tags as string[] | null | undefined)?.length ? true : row.episode_id ? (await openTags('case privacy', () => query(`select 1 from o_episode where agency_id = $1 and id = $2 and sensitive_tags is not null`, [agency.id, row.episode_id]))).length > 0 : false;
  if (mostSensitive(member) || taggedCase) {
    // An offer or a "taken" notice makes no sense without its time: staff call instead.
    if (purpose === 'slot_offer' || purpose === 'slot_filled' || purpose === 'request_proposed' || purpose === 'feedback') return { ok: false, reason: 'call_only' };
    return { ok: true, channel, to, language: lang, send_after: sendAfter, call_us: true, ...callUsWords(agency.name, lang, channel) };
  }
  const link = options.link ?? appointmentLink(row);
  const join = videoLink(row); const video = join && ['reminder', 'confirm', 'created', 'changed'].includes(purpose) ? (lang === 'es' ? `Para entrar a la visita por video: ${join}` : `To join the video visit: ${join}`) : null;
  const details = channel === 'email' || await detailsAllowed(agency, memberId);
  const person = { first_name: member.preferred_name || member.first_name, preferred_name: member.preferred_name || member.first_name };
  // Reminders that run by themselves do not name the person, so it is read here.
  const staffName = options.staffName ?? (row.staff_id ? (await query<{ name: string }>(`select name from "user" where id = $1`, [row.staff_id]))[0]?.name : null);
  const sender = messagingSettings(agency).displayName; const long = (text: string, l: 'en' | 'es') => composeOutside('sms', 'operational', text, { agencyName: sender, lang: l }).body.length >= 160;
  const fill = (text: string) => { const r = fillTemplate(text, { person, member: person, agency: { name: sender, phone: agency.phone ?? '' }, me: {}, link: { appointment: link ?? '', video: join ?? '' }, appointment: { date: when.date, time: when.time, staff: staffName ?? '', location: isDvService(row.group_service) ? '' : locationText(row) ?? '' } }); return { ...r, text: tidyStops(r.text) }; };
  let chosen: { subject: string | null; body: string; lang: 'en' | 'es'; templateId: string | null };
  if (options.templateId) {
    // The one that staff chose for this run of reminders.
    const all = await query<MessageTemplateRow>(`select id, language, variant_of_id, active, approved, subject, body from o_message_template where agency_id = $1 and deleted_at is null and approved = true`, [agency.id]);
    const { template } = pickVariant(all, options.templateId, member.written_language); if (!template) return { ok: false, reason: 'template_incomplete' };
    if (!details && tellsDetails(template.body)) return { ok: false, reason: 'text_details' };
    chosen = { subject: template.subject, body: template.body, lang: messageLanguage(template.language), templateId: template.id };
  } else chosen = await wordsFor(agency.id, purpose, channel, { lang, language: member.written_language }, details);
  // One day of a repeating appointment cannot be named by a "1".
  if (channel === 'sms' && row.rrule) chosen = { ...chosen, body: chosen.body.replace(` ${REPLY[chosen.lang]}`, '') };
  // An entry that has no address of its own is told without one: never a button that opens nothing.
  if (!link) chosen = { ...chosen, body: withoutLink(chosen.body) };
  let body = fill(chosen.body); const subject = fill(chosen.subject ?? '');
  if (body.missing.length || subject.missing.length || !body.text.trim()) return { ok: false, reason: 'template_incomplete' };
  // Without a written agreement a text stays under 160 characters: the shortest words then, which also stand in for a longer template of the agency.
  const brief = channel === 'sms' && (long(body.text, chosen.lang) || (video && !body.text.includes(join!) && long(`${body.text} ${video}`, chosen.lang))) && await needsShortText(agency.id, memberId, to);
  if (brief && long(body.text, chosen.lang)) { const least = row.rrule ? shortWords(purpose, lang, details).replace(` ${REPLY[lang]}`, '') : shortWords(purpose, lang, details); body = fill(link ? least : withoutLink(least)); }
  // The member's own link into a video visit stands in every message that tells its time. Where one short text cannot hold both the
  // usual words and the link, the link goes: without it the member cannot get into the visit.
  const linked = brief && video && long(`${body.text} ${video}`, chosen.lang) ? `${sender}: ${lang === 'es' ? 'visita por video' : 'video visit'}${details ? ` ${when.date}, ${when.time}` : ''}: ${join}` : null;
  if (linked && !long(linked, chosen.lang)) body = { ...body, text: linked };
  const withVideo = !video || body.text.includes(join!) || (brief && long(`${body.text} ${video}`, chosen.lang)) ? body.text : channel === 'sms' ? `${body.text} ${video}` : /\n\n[^\n]*$/.test(body.text) ? body.text.replace(/\n\n([^\n]*)$/, (_m, last: string) => `\n\n${video}\n\n${last}`) : `${body.text}\n\n${video}`;
  // The agency's name and notice under an email are added as it leaves (decide), so they do not stand in the words here.
  const mail = channel === 'email' ? await memberMail(agency, row, purpose, withVideo, chosen.lang, chosen.templateId ? tellsDetails(chosen.body) : true, start, tidyStops(`${when.date} ${chosen.lang === 'es' ? 'a las' : 'at'} ${when.time}`)) : null;
  const words = mail ? { subject: subject.text || (chosen.lang === 'es' ? `Un mensaje de ${sender}` : `A message from ${sender}`), body: mailText(mail), mail } : chosen.templateId ? composeOutside(channel, 'operational', withVideo, { agencyName: sender, lang: chosen.lang }) : { subject: null, body: withVideo };
  const quiet = await discreetFor(agency, memberId, channel, withVideo, chosen.lang); if (quiet === null) return channel === 'sms' && canEmail && !options.channel && !options.channels?.length ? composeMemberMessage(agency, row, memberId, purpose, { ...options, channel: 'email' }) : { ok: false, reason: 'call_only' };
  const made = { ok: true as const, channel, to, language: chosen.lang, send_after: sendAfter, ...(quiet ?? words) };
  // One check for every text and email: the rules that Messages asks, and that the last door asks again as the message leaves, are asked here too.
  // Without it a reminder was offered and queued for a number that has no agreement, and stopped only later.
  const stop = await sendingStop(agency, memberId, channel, purpose, made.body, made.subject, Boolean((made as { call_us?: true }).call_us), sendAfter ?? at);
  if (stop) return channel === 'sms' && canEmail && (options.channels?.length ? options.channels.includes('email') : !options.channel) ? composeMemberMessage(agency, row, memberId, purpose, { ...options, channel: 'email', channels: ['email'] }) : { ok: false, reason: 'sending_rules', why: stop };
  return made;
}
/** The first sentence of messaging's own rules that stops this message, or null. Asked with the same facts as the last door (`sender.ts`); nothing is recorded. */
export async function sendingStop(agency: AgencyRow, memberId: string, channel: 'sms' | 'email', purpose: MemberMessagePurpose, body: string, subject: string | null, callUs: boolean, at: Date): Promise<string | null> {
  const { decide } = await import('../messaging/service.js'); const { loadPerson } = await import('../messaging/people.js');
  const person = await loadPerson(agency.id, 'member', memberId); if (!person) return null;
  const built = await decide(agency, { person, channel, purpose: callUs ? 'sensitive' : 'operational', body, subject, fromApprovedTemplate: true, typed: false, at, use: 'appointment', ...(ANSWERS.includes(purpose) ? { answer: true } : {}) });
  return built.decision.outcome === 'block' ? built.decision.reasons[0] ?? 'A sending rule stops this message.' : null;
}
const TITLES: Record<MemberMessagePurpose, { en: string; es: string }> = { reminder: { en: 'Your appointment is coming up', es: 'Su cita se acerca' }, confirm: { en: 'Please confirm your appointment', es: 'Confirme su cita' }, created: { en: 'Your appointment is booked', es: 'Su cita está programada' }, changed: { en: 'Your appointment has changed', es: 'Su cita cambió' }, cancelled: { en: 'Your appointment was canceled', es: 'Su cita fue cancelada' },
  slot_offer: { en: 'An earlier time is available', es: 'Hay un horario disponible' }, slot_filled: { en: 'That time has been taken', es: 'Ese horario ya fue tomado' }, request_accepted: { en: 'Your appointment is booked', es: 'Su cita está programada' }, request_proposed: { en: 'Does this time work for you?', es: '¿Le funciona esta hora?' }, request_declined: { en: 'About your appointment request', es: 'Sobre su solicitud de cita' }, feedback: { en: 'How was your visit?', es: '¿Cómo estuvo su visita?' } };
/** The email to a member: the words of the template, with the day and time drawn above the first button when the words tell them (`tells`), and a way to put it into the member's calendar. */
async function memberMail(agency: AgencyRow, row: EventRow, purpose: MemberMessagePurpose, words: string, lang: 'en' | 'es', tells: boolean, start: Date, whenLine: string): Promise<Mail> {
  const mail = mailOf(words, isOurPage); const blocks = [...mail.blocks]; const zone = (row.time_zone as string | null) || agency.timezone;
  if (tells && purpose !== 'request_declined' && purpose !== 'feedback' && purpose !== 'slot_filled') {
    const first = blocks.findIndex((b) => b.kind === 'button'); const last = blocks.findLastIndex((b) => b.kind === 'button');
    const calendar = ['reminder', 'confirm', 'created', 'changed', 'request_accepted'].includes(purpose) && !row.all_day ? [intoCalendar(row, lang === 'es' ? 'Cita' : 'Appointment', start)] : [];
    if (last >= 0) blocks.splice(last + 1, 0, ...calendar);
    // A line that holds only the day and time becomes the calendar page. Words that tell them in a sentence keep it, and the page stands above the first button.
    const line = blocks.findIndex((b) => b.kind === 'text' && b.text === whenLine); const card = await dayCard(agency, row, { lang, zone, start, ...(line < 0 ? { said: true } : {}), ...(purpose === 'cancelled' ? { off: true } : {}) });
    if (line >= 0) blocks.splice(line, 1, card); else blocks.splice(first >= 0 ? first : Math.min(2, blocks.length), 0, card);
  }
  return withNumber({ ...mail, lang, title: TITLES[purpose][lang], blocks }, numberOf(agency));
}
interface MessageTemplateRow { id: string; language: string | null; variant_of_id: string | null; active: boolean | null; approved: boolean; subject: string | null; body: string }

/** Tells the member what became of a booking, a change or a request. Reminders, offers and surveys are ours to start, so the limits hold them. */
const ANSWERS: MemberMessagePurpose[] = ['created', 'changed', 'cancelled', 'slot_filled', 'request_accepted', 'request_proposed', 'request_declined'];
const TELL: Record<MemberMessagePurpose, string> = { reminder: 'an upcoming appointment', confirm: 'confirming an appointment', created: 'a new appointment', changed: 'a changed appointment', cancelled: 'a canceled appointment', slot_offer: 'an earlier appointment time', slot_filled: 'an appointment time that is now taken',
  request_accepted: 'their accepted appointment request', request_proposed: 'a new time for their appointment request', request_declined: 'their declined appointment request', feedback: 'a survey' };
/** Writes and queues one message to a member about an appointment, if they allow it. */
export async function messageMember(agency: AgencyRow, row: EventRow, memberId: string, purpose: MemberMessagePurpose, options: MemberMessageOptions = {}): Promise<MemberMessageResult> {
  const made = await composeMemberMessage(agency, row, memberId, purpose, options);
  if (!made.ok) {
    // Staff tell a staff-assisted member themselves. A survey is not worth a call.
    if (made.reason === 'staff_assisted' && purpose !== 'feedback') { const start = options.start ?? row.start_at; await tellInstead(agency.id, memberId, { what: TELL[purpose], key: `${row.id}:${start.toISOString()}:${purpose === 'confirm' ? 'reminder' : purpose}`, detail: `Appointment: ${formatWhen(start, agency.timezone, row.all_day === true).text}`, episodeId: (row.episode_id as string | null) ?? null, fallback: row.staff_id ?? row.organizer_id ?? null, before: purpose === 'reminder' || purpose === 'confirm' ? dayIn(agency.timezone, start) : null }); }
    return { queued: false, reason: made.reason, ...(made.why ? { why: made.why } : {}) };
  }
  await queueOutbox({ agencyId: agency.id, channel: made.channel, to: made.to, subject: made.subject, body: made.mail ?? made.body, eventId: row.id, memberId, kind: `member_${purpose}`, sendAfter: made.send_after, at: now(),
    // Every sending rule of messaging is checked when it leaves; what may not go becomes a task to call.
    meta: { recheck: true, use: 'appointment', ...(ANSWERS.includes(purpose) ? { answer: true } : {}), person_object: 'member', person_id: memberId, purpose: made.call_us ? 'sensitive' : 'operational', staff_body: made.body, staff_subject: made.subject, from_template: true } });
  return { queued: true, channel: made.channel, send_after: made.send_after };
}
