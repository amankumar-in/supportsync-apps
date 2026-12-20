// Background work for scheduling, once a minute: due reminders (in-app notifications for staff,
// queued texts and emails for members), the opt-in daily agenda email, and every 15 minutes the
// outside calendars (Google / Microsoft sync, subscribed iCal addresses).
// Not started when DISABLE_JOBS is set or under test.
import { query, transaction } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { AgencyRow } from '../../lib/context.js';
import { loadCalendars, publicBaseUrl, schedulingSettings, type CalendarRow } from './access.js';
import { systemCtx } from './booking.js';
import type { Reminder } from './event-rules.js';
import { expandRows, loadRows, type EventRow, type Instance } from './events.js';
import { refreshSubscription } from './interop.js';
import { eventLink, formatWhen, messageMember, notifyUsers } from './notify.js';
import { syncAll } from './sync/engine.js';
import { ensureSchedulingTables, queueOutbox } from './tables.js';
import { localDate, startOfDay, toLocal } from './tz.js';

export interface ResolvedReminder extends Reminder { audience: 'staff' | 'member' }

/**
 * The reminders that apply to one entry. Its own list wins; otherwise staff get the calendar's
 * defaults and the member gets the appointment type's (or the agency's) reminders.
 */
export function resolveReminders(row: Pick<EventRow, 'reminders' | 'use_default_reminders' | 'kind' | 'member_id' | 'all_day'>, calendar: Pick<CalendarRow, 'default_reminders' | 'default_all_day_reminders'> | undefined, typeReminders: Reminder[] | null | undefined, agencyMemberReminders: Reminder[]): ResolvedReminder[] {
  const withMember = row.kind === 'appointment' && Boolean(row.member_id);
  const audienceOf = (r: Reminder): 'staff' | 'member' => r.audience ?? (r.channel === 'in_app' ? 'staff' : r.channel === 'sms' ? 'member' : withMember ? 'member' : 'staff');
  let list: Reminder[];
  if (row.reminders?.length || row.use_default_reminders === false) list = row.reminders ?? [];
  else {
    const staff = (row.all_day ? calendar?.default_all_day_reminders : calendar?.default_reminders) ?? [];
    const member = withMember ? (typeReminders?.length ? typeReminders : agencyMemberReminders) : [];
    list = [...staff.map((r) => ({ ...r, audience: r.audience ?? ('staff' as const) })), ...member.map((r) => ({ ...r, audience: r.audience ?? ('member' as const) }))];
  }
  const out: ResolvedReminder[] = [];
  for (const r of list) {
    const audience = audienceOf(r);
    if (audience === 'member' && (!withMember || r.channel === 'in_app')) continue;
    if (audience === 'staff' && r.channel === 'sms') continue;
    if (!out.some((x) => x.minutes === r.minutes && x.channel === r.channel && x.audience === audience)) out.push({ minutes: r.minutes, channel: r.channel, audience });
  }
  return out;
}

/** Records that a reminder is being handled. False means it was handled before (never send twice). */
async function claim(agencyId: string, eventId: string, occurrence: string, reminder: string, recipient: string, outcome: string): Promise<boolean> {
  const rows = await query(`insert into calendar_reminder_log (agency_id, event_id, occurrence, reminder, recipient, outcome, created_at) values ($1,$2,$3,$4,$5,$6,$7) on conflict do nothing returning 1`, [agencyId, eventId, occurrence, reminder, recipient, outcome, now()]);
  return rows.length > 0;
}

export interface ReminderRun { in_app: number; queued: number; skipped: number }

export async function runRemindersFor(agency: AgencyRow, at: Date = now()): Promise<ReminderRun> {
  const run: ReminderRun = { in_app: 0, queued: 0, skipped: 0 };
  const settings = schedulingSettings(agency);
  const calendars = new Map((await loadCalendars(agency.id)).map((c) => [c.id, c]));
  const types = new Map((await query<{ id: string; name: string; default_reminders: Reminder[] | null }>(`select id, name, default_reminders from o_appointment_type where agency_id = $1 and deleted_at is null`, [agency.id])).map((t) => [t.id, t]));
  // Look only as far ahead as the longest reminder anyone has set.
  const [longest] = await query<{ m: number | null }>(
    `select max((r->>'minutes')::int) as m from o_calendar_event t, jsonb_array_elements(case when jsonb_typeof(t.reminders) = 'array' then t.reminders else '[]'::jsonb end) r where t.agency_id = $1 and t.deleted_at is null and (t.end_at > $2 or t.rrule is not null)`, [agency.id, at]);
  const defaults = [...calendars.values()].flatMap((c) => [...(c.default_reminders ?? []), ...(c.default_all_day_reminders ?? [])]).concat(settings.member_reminders, [...types.values()].flatMap((t) => t.default_reminders ?? []));
  const horizonMin = Math.max(0, Number(longest?.m ?? 0), ...defaults.map((r) => Number(r.minutes) || 0));
  if (!horizonMin && !defaults.length && !longest?.m) return run;
  const to = new Date(at.getTime() + (horizonMin + 1) * 60000);
  const rows = await loadRows(agency.id, at, to, { where: `t.status in ('requested', 'scheduled', 'confirmed') and coalesce(t.external_source, '') <> 'ical' and not (t.kind = 'out_of_office')` });
  const { instances } = await expandRows(agency.id, rows, at, to, agency.timezone);
  const emails = new Map<string, { name: string; email: string }>();
  for (const instance of instances) {
    if (instance.start <= at) continue;
    const row = instance.row;
    const type = row.appointment_type_id ? types.get(row.appointment_type_id) : undefined;
    const reminders = resolveReminders(row, calendars.get(row.calendar_id), type?.default_reminders, settings.member_reminders);
    const occurrence = instance.key && !instance.exception ? instance.key : 'single';
    for (const reminder of reminders) {
      const due = instance.start.getTime() - reminder.minutes * 60000;
      // Not due yet, or the entry was made after the reminder time had already passed.
      if (due > at.getTime() || row.created_at.getTime() > due + 60000) continue;
      const tag = `${reminder.minutes}:${reminder.channel}:${reminder.audience}`;
      if (reminder.audience === 'member') {
        if (!(await claim(agency.id, row.id, occurrence, tag, `member:${row.member_id}`, 'handled'))) continue;
        const sent = await messageMember(agency, row, row.member_id!, 'reminder', { channel: reminder.channel as 'sms' | 'email', start: instance.start, notAfter: instance.start });
        if (sent.queued) run.queued++; else { run.skipped++; await query(`update calendar_reminder_log set outcome = $5 where event_id = $1 and occurrence = $2 and reminder = $3 and recipient = $4`, [row.id, occurrence, tag, `member:${row.member_id}`, `skipped:${sent.reason}`]); }
        continue;
      }
      const staff = [...new Set([row.staff_id, row.organizer_id, ...(row.attendees ?? []).filter((a) => a.user_id && a.rsvp !== 'no').map((a) => a.user_id)].filter((id): id is string => Boolean(id) && id !== 'system'))];
      const when = formatWhen(instance.start, agency.timezone, row.all_day === true);
      for (const userId of staff) {
        if (!(await claim(agency.id, row.id, occurrence, tag, `user:${userId}`, 'handled'))) continue;
        if (reminder.channel === 'in_app') {
          await notifyUsers(agency.id, [userId], { kind: 'reminder', title: `${row.title} · ${when.time === 'all day' ? when.date : when.time}`, body: reminder.minutes ? `Starts ${reminder.minutes >= 1440 ? when.text : `in ${reminder.minutes} minutes`}` : 'Starting now', link: eventLink({ id: row.id, start_at: instance.start }, agency.timezone) });
          run.in_app++;
        } else {
          if (!emails.has(userId)) { const [u] = await query<{ name: string; email: string }>(`select u.name, u.email from "user" u join membership m on m.user_id = u.id and m.agency_id = $2 and m.status = 'active' where u.id = $1`, [userId, agency.id]); if (u) emails.set(userId, u); }
          const person = emails.get(userId);
          if (!person) { run.skipped++; continue; }
          // Email leaves the agency's systems, so it names the kind of entry and the time, never the member.
          const label = row.kind === 'appointment' ? type?.name ?? 'Appointment' : 'Calendar entry';
          await queueOutbox({ agencyId: agency.id, channel: 'email', to: person.email, subject: `Reminder: ${label} ${when.text}`, body: `${label}\n${when.text}\n\nOpen it: ${publicBaseUrl()}${eventLink({ id: row.id, start_at: instance.start }, agency.timezone)}`, eventId: row.id, userId, kind: 'staff_reminder', at });
          run.queued++;
        }
      }
    }
  }
  return run;
}

/** Sends the day's agenda to staff who asked for it, at the time they chose (07:00 unless they set another). */
export async function runAgendaEmailsFor(agency: AgencyRow, at: Date = now()): Promise<number> {
  const people = await query<{ user_id: string; name: string; email: string; prefs: { daily_agenda_email?: boolean; daily_agenda_time?: string; time_zone?: string } | null }>(
    `select m.user_id, u.name, u.email, m.preferences->'calendar' as prefs from membership m join "user" u on u.id = m.user_id where m.agency_id = $1 and m.status = 'active' and (m.preferences->'calendar'->>'daily_agenda_email') = 'true'`, [agency.id]);
  let sent = 0;
  for (const person of people) {
    const tz = person.prefs?.time_zone || agency.timezone;
    const local = toLocal(at, tz);
    const [h, mi] = (person.prefs?.daily_agenda_time ?? '07:00').split(':').map(Number);
    const minutesPast = local.h * 60 + local.mi - ((h ?? 7) * 60 + (mi ?? 0));
    if (minutesPast < 0 || minutesPast > 180) continue;
    const day = localDate(at, tz);
    if (!(await claim(agency.id, agency.id, day, 'agenda', `user:${person.user_id}`, 'handled'))) continue;
    const from = startOfDay(day, tz);
    const to = new Date(from.getTime() + 26 * 3_600_000);
    const rows = await loadRows(agency.id, from, to, { staffIds: [person.user_id], where: `t.status not in ('cancelled_by_member', 'cancelled_by_agency', 'rescheduled')` });
    const todays = (await expandRows(agency.id, rows, from, to, agency.timezone)).instances.filter((i: Instance) => localDate(i.start, tz) === day || (i.start < from && i.end > from));
    if (!todays.length) continue;
    const types = new Map((await query<{ id: string; name: string }>(`select id, name from o_appointment_type where agency_id = $1`, [agency.id])).map((t) => [t.id, t.name]));
    const lines = todays.map((i) => `${i.row.all_day ? 'All day' : formatWhen(i.start, tz).time}  ${i.row.kind === 'appointment' ? (i.row.appointment_type_id && types.get(i.row.appointment_type_id)) || 'Appointment' : i.row.title}`);
    await queueOutbox({ agencyId: agency.id, channel: 'email', to: person.email, subject: `Your day: ${formatWhen(from, tz, true).date}`, userId: person.user_id, kind: 'daily_agenda', at,
      body: `Hello ${person.name.split(' ')[0]},\n\nYou have ${todays.length === 1 ? '1 entry' : `${todays.length} entries`} today:\n\n${lines.join('\n')}\n\nOpen your calendar: ${publicBaseUrl()}/calendar?date=${day}` });
    sent++;
  }
  return sent;
}

async function activeAgencies(): Promise<AgencyRow[]> {
  return query<AgencyRow>(`select * from agency where status <> 'suspended'`);
}

export async function runMinuteJobs(at: Date = now()): Promise<void> {
  await ensureSchedulingTables();
  for (const agency of await activeAgencies()) {
    try { await runRemindersFor(agency, at); await runAgendaEmailsFor(agency, at); }
    catch (error) { console.error('Scheduling reminders failed for agency', agency.id, error); }
  }
  await query(`delete from calendar_undo where created_at < $1`, [new Date(at.getTime() - 2 * 86_400_000)]);
}

export async function runOutsideCalendarJobs(): Promise<void> {
  await ensureSchedulingTables();
  await syncAll();
  for (const agency of await activeAgencies()) {
    const calendars = (await loadCalendars(agency.id)).filter((c) => c.type === 'external' && c.external_url && c.status !== 'inactive');
    for (const calendar of calendars) {
      if (calendar.external_synced_at && now().getTime() - calendar.external_synced_at.getTime() < 30 * 60000) continue;
      await refreshSubscription(systemCtx(agency, 'Calendar subscription'), calendar).catch(() => undefined);
    }
  }
}

let started = false;

/** Starts the timers. Only one server instance runs a tick at a time (a database lock decides which). */
export function startSchedulingJobs(log: { error: (o: object, m: string) => void }): void {
  if (started || process.env.NODE_ENV === 'test' || ['1', 'true', 'yes', 'on'].includes(String(process.env.DISABLE_JOBS ?? '').toLowerCase())) return;
  started = true;
  const guarded = (lock: number, work: () => Promise<void>) => async () => {
    try {
      await transaction(async (q) => {
        const [got] = await q<{ ok: boolean }>(`select pg_try_advisory_xact_lock($1) as ok`, [lock]);
        if (got?.ok) await work();
      });
    } catch (error) { log.error({ err: String(error) }, 'Scheduling job failed'); }
  };
  setInterval(guarded(81501, () => runMinuteJobs()), 60_000).unref();
  setInterval(guarded(81502, () => runOutsideCalendarJobs()), 15 * 60_000).unref();
}
