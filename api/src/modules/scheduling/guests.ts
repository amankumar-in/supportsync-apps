// Messages to a person who booked online and is not a member: a prospect, a partner, someone asking for help. They get a
// reminder before the visit, a follow-up after it, and a way to rebook when they missed it. Each goes out once.
import { demoOf, withHost, yours } from './demo-words.js';
import { bookingWords } from '../../lib/booking-language.js';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { AgencyRow } from '../../lib/context.js';
import { quietHours } from '../messaging/rules.js';
import { messagingSettings } from '../messaging/settings.js';
import { publicBaseUrl } from './access.js';
import { formatWhen, tidyStops } from './message-language.js';
import { queueOutbox } from './tables.js';
import { isValidTimeZone } from './tz.js';

export interface GuestReminder { minutes: number; channel: 'email' | 'sms' }
export const DEFAULT_GUEST_REMINDERS: GuestReminder[] = [{ minutes: 1440, channel: 'email' }, { minutes: 60, channel: 'sms' }];
export function normalizeGuestReminders(raw: unknown): GuestReminder[] {
  const out: GuestReminder[] = [];
  for (const r of Array.isArray(raw) ? raw : []) {
    const minutes = Math.round(Number((r as GuestReminder).minutes)); const channel = (r as GuestReminder).channel === 'sms' ? 'sms' as const : 'email' as const;
    if (minutes >= 5 && minutes <= 20160 && !out.some((x) => x.minutes === minutes && x.channel === channel)) out.push({ minutes, channel });
  }
  return out.slice(0, 5);
}

interface GuestRow {
  staff_id: string | null;
  id: string; status: string; start_at: Date; end_at: Date; created_at: Date; confirm_token: string; time_zone: string | null; telehealth_url: string | null; telehealth_room: string | null; location_type: string | null; type_name: string | null;
  booking_answers: { contact?: { first_name?: string; email?: string; phone?: string } | null; ok_text?: boolean; time_zone?: string | null; language?: string | null } | null;
  page_slug: string; guest_reminders: GuestReminder[] | null; follow_up_message: string | null; follow_up_hours: number | null; no_show_message: string | null; ask_feedback: boolean | null; translations: unknown; appointment_type_id: string | null;
}

/** True the first time only, whichever server gets here first. */
async function claim(agencyId: string, row: GuestRow, what: string): Promise<boolean> {
  return (await query(`insert into calendar_reminder_log (agency_id, event_id, occurrence, reminder, recipient, outcome, created_at) values ($1,$2,$3,$4,'guest','handled',$5) on conflict do nothing returning 1`, [agencyId, row.id, row.start_at.toISOString(), what, now()])).length > 0;
}

export async function runGuestMessagesFor(agency: AgencyRow, at: Date = now()): Promise<number> {
  const rows = await query<GuestRow>(
    `select e.id, e.status, e.start_at, e.end_at, e.created_at, e.confirm_token, e.time_zone, e.telehealth_url, e.telehealth_room, e.location_type, e.staff_id, t.name as type_name, e.booking_answers,
            p.slug as page_slug, p.guest_reminders, p.follow_up_message, p.follow_up_hours, p.no_show_message, p.ask_feedback, p.translations, e.appointment_type_id
       from o_calendar_event e join o_booking_page p on p.id = e.booking_page_id left join o_appointment_type t on t.id = e.appointment_type_id
      where e.agency_id = $1 and e.deleted_at is null and e.booked_online and e.member_id is null and e.start_at < $2 and e.end_at > $3
        and (e.status in ('scheduled', 'confirmed') and e.start_at > $4 or e.status in ('completed', 'no_show'))`,
    [agency.id, new Date(at.getTime() + 15 * 86_400_000), new Date(at.getTime() - 14 * 86_400_000), at]);
  let queued = 0;
  for (const row of rows) {
    const who = row.booking_answers?.contact;
    if (!who) continue;
    const es = row.booking_answers?.language === 'es';
    const tz = isValidTimeZone(row.booking_answers?.time_zone) ? row.booking_answers!.time_zone! : row.time_zone || agency.timezone;
    const when = formatWhen(row.start_at, tz, false, es ? 'es' : 'en', true);
    const said = bookingWords(row.translations, es ? 'es' : 'en');
    // A kind of appointment can tell what care it is, so it never stands in a message that leaves.
    // Except our own demo, which says so and with whom.
    const demo = await demoOf(agency, row.page_slug, row);
    const what = demo ? yours(demo, es) : es ? 'su cita' : 'your appointment';
    const hello = es ? `Hola ${who.first_name ?? ''}:` : `Hello ${who.first_name ?? ''},`;
    const manage = `${publicBaseUrl()}/appointment/${row.confirm_token}`;
    const send = async (channel: 'email' | 'sms', kind: string, subject: string, lines: string[], short: string) => {
      const to = channel === 'sms' ? (row.booking_answers?.ok_text === true ? who.phone : null) : who.email;
      if (!to) return;
      // The agency's contact hours hold these as they hold member reminders: one that would arrive at night waits, and a reminder that would then be late is not sent.
      const hours = messagingSettings(agency); const quiet = quietHours(at, tz, hours.quietStart, hours.quietEnd);
      if (quiet.quiet && kind === 'guest_reminder' && quiet.allowedAt >= row.start_at) return;
      await queueOutbox({ agencyId: agency.id, channel, to, eventId: row.id, kind, at: now(), ...(quiet.quiet ? { sendAfter: quiet.allowedAt } : {}), language: es ? 'es' : 'en', ...(channel === 'email' ? { subject } : {}), body: channel === 'sms' ? tidyStops(short) : lines.map(tidyStops).join('\n') });
      queued++;
    };
    if (row.start_at > at) {
      const join = row.telehealth_url ?? (row.location_type === 'telehealth' && row.telehealth_room ? `${publicBaseUrl()}/visit/${row.telehealth_room}` : null);
      for (const r of row.guest_reminders ?? DEFAULT_GUEST_REMINDERS) {
        const due = row.start_at.getTime() - r.minutes * 60000;
        if (due > at.getTime() || row.created_at.getTime() > due) continue;
        if (!(await claim(agency.id, row, `guest:${r.minutes}:${r.channel}`))) continue;
        await send(r.channel, 'guest_reminder', es ? `Recordatorio: ${what}, ${when.text}` : `Reminder: ${what}, ${when.text}`,
          [hello, '', es ? `Le recordamos: ${what}${demo ? withHost(demo, es) : ` con ${agency.name}`}, ${when.text}.` : `This is a reminder of ${what}${demo ? withHost(demo, es) : ` with ${agency.name}`} on ${when.text}.`,
            ...(join ? ['', es ? `Para entrar a la videollamada: ${join}` : `To join by video: ${join}`] : []), '', es ? `Para cambiar o cancelar: ${manage}` : `To change or cancel: ${manage}`],
          es ? `${agency.name}: le recordamos ${what}, ${when.text}. ${manage}` : `${agency.name}: reminder of ${what}, ${when.text}. ${manage}`);
      }
    } else {
      const missed = row.status === 'no_show';
      const rate = !missed && row.ask_feedback ? (es ? `Cuéntenos cómo le fue: ${publicBaseUrl()}/feedback/${row.confirm_token}` : `Tell us how it went: ${publicBaseUrl()}/feedback/${row.confirm_token}`) : null;
      const text = missed ? said.no_show_message || row.no_show_message : said.follow_up_message || row.follow_up_message;
      if (!(text?.trim() || rate) || row.end_at.getTime() + Number(row.follow_up_hours ?? 2) * 3_600_000 > at.getTime()) continue;
      if (!(await claim(agency.id, row, missed ? 'guest:no_show' : 'guest:follow_up'))) continue;
      const again = `${publicBaseUrl()}/book/${agency.slug}/${row.page_slug}`;
      await send('email', missed ? 'guest_no_show' : 'guest_follow_up', missed ? (es ? `No pudimos vernos: ${what}` : `We missed you: ${what}`) : es ? `Gracias por su tiempo: ${agency.name}` : `Thank you for your time: ${agency.name}`,
        [hello, '', ...(text?.trim() ? [text.trim()] : []), ...(rate ? ['', rate] : []), ...(missed ? ['', es ? `Para elegir otra hora: ${again}` : `To choose another time: ${again}`] : [])], '');
    }
  }
  return queued;
}
