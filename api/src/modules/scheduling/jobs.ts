// Background work for scheduling, once a minute: due reminders (in-app notifications for staff,
// queued texts and emails for members), snoozed reminders and the opt-in daily agenda email. Every 2 minutes the
// connected outside calendars; every 15 minutes subscribed iCal addresses and old trash.
// Not started when DISABLE_JOBS is set or under test.
import { button, hello, mailIn } from '../messaging/mail.js';
import { callFacts, memberName } from '../messaging/call-instead.js';
import { logFailure } from '../../lib/errors.js';
import { count } from '../../lib/words.js';
import { query } from '../../db/client.js';
import { type LockName, onOneServer } from '../../db/locks.js';
import { inAgency } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import type { AgencyRow } from '../../lib/context.js';
import { audit } from '../../platform/audit.js';
import { loadCalendars, publicBaseUrl, schedulingSettings, type CalendarRow } from './access.js';
import { systemCtx } from './booking.js';
import type { Reminder } from './event-rules.js';
import { resolveReminders } from './jobs-rules.js';
import { expandRows, loadRows, type EventRow, type Instance } from './events.js';
import { callReminder, voiceMode } from './voice.js';
import { askMembersForFeedback } from './feedback.js';
import { runGuestMessagesFor } from './guests.js';
import { refreshSubscription } from './interop.js';
import { eventLink, formatWhen, messageMember, notifyUsers } from './notify.js';
import { titleInEmail, titleOutside } from './access.js';
import { isCompanyAgency, staffPath } from '../platform-console/holdings.js';
import { askSafeContact } from '../programs/groups.js';
import { outsideRules } from './outside-rules.js';
import { runSnoozed } from './snooze.js';
import { emptyOldTrash } from './trash.js';
import { syncAll } from './sync/engine.js';
import { ensureSchedulingTables, queueOutbox } from './tables.js';
import { localDate, startOfDay, toLocal } from './tz.js';
import { every } from '../../lib/jobs.js';

/** Records that a reminder is being handled. False means it was handled before (never send twice). */
async function claim(agencyId: string, eventId: string, occurrence: string, reminder: string, recipient: string, outcome: string): Promise<boolean> {
  const rows = await query(`insert into calendar_reminder_log (agency_id, event_id, occurrence, reminder, recipient, outcome, created_at) values ($1,$2,$3,$4,$5,$6,$7) on conflict do nothing returning 1`, [agencyId, eventId, occurrence, reminder, recipient, outcome, now()]);
  return rows.length > 0;
}

export interface ReminderRun { in_app: number; queued: number; skipped: number }

/** A person rings where the product may not: one task per appointment, with the facts needed for the call. */
async function remindByHand(agency: AgencyRow, row: EventRow, start: Date, occurrence: string): Promise<void> {
  if (!row.member_id) return;
  const { createTask } = await import('../clinical/common.js');
  const { systemCtxFor } = await import('../workflow/store.js');
  await createTask(systemCtxFor(agency), { subject: `Call ${await memberName(agency.id, row.member_id)}: remind about the appointment on ${formatWhen(start, agency.timezone, row.all_day === true).text}`, lines: [['Why a call', 'The automatic reminder was not sent: no time is left inside their contact hours before the appointment, or a person has to make this call.'], ...await callFacts(agency.id, row.member_id)], assignee_id: row.staff_id ?? row.organizer_id ?? null, member_id: row.member_id, episode_id: row.episode_id as string | null, due_date: localDate(now(), agency.timezone), type: 'call', priority: 'high', source: 'Calendar', source_key: `reminder_skipped:${row.id}:${occurrence}` }).catch(logFailure('Task for a reminder that did not go out'));
}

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
  const gone = new Set((await query<{ user_id: string }>(`select user_id from membership where agency_id = $1 and status = 'deactivated'`, [agency.id])).map((m) => m.user_id));
  for (const instance of instances) {
    if (instance.start <= at) continue;
    const row = instance.row;
    const type = row.appointment_type_id ? types.get(row.appointment_type_id) : undefined;
    const reminders = resolveReminders(row, calendars.get(row.calendar_id), type?.default_reminders, settings.member_reminders);
    const occurrence = instance.key && !instance.exception ? instance.key : 'single';
    // Nobody on the visit can come: the staff member has left and no other staff member is on it.
    const nobody = Boolean(row.staff_id && gone.has(row.staff_id) && !(row.attendees ?? []).some((a) => a.user_id && a.rsvp !== 'no' && !gone.has(a.user_id)));
    for (const reminder of reminders) {
      const due = instance.start.getTime() - reminder.minutes * 60000;
      // Not due yet, or the entry was made after the reminder time had already passed.
      if (due > at.getTime() || row.created_at.getTime() > due + 60000) continue;
      const tag = `${reminder.minutes}:${reminder.channel}:${reminder.audience}`;
      // The member is not reminded of such a visit. The reminder is not marked as handled, so it goes once somebody is given the visit; from the day before, the task to hand the work over is urgent.
      if (reminder.audience === 'member' && nobody) {
        if (instance.start.getTime() - at.getTime() <= 86_400_000) await query(`update o_task set priority = 'urgent', updated_at = $3 where agency_id = $1 and source_key like $2 and priority is distinct from 'urgent' and deleted_at is null and status not in ('done', 'cancelled')`, [agency.id, `handover:${row.staff_id}:%`, at]);
        continue;
      }
      if (reminder.channel === 'call') {
        if (reminder.audience !== 'member' || !row.member_id || voiceMode(agency) === 'off') continue;
        if (!(await claim(agency.id, row.id, occurrence, tag, `member:${row.member_id}`, 'handled'))) continue;
        const called = await callReminder(agency, row, row.member_id, instance.start);
        // A person rings instead where the product may not: one task, which names no one.
        if (!called.placed && (called.reason === 'call_only' || called.reason === 'quiet_hours' || called.reason === 'failed')) await remindByHand(agency, row, instance.start, occurrence);
        if (called.placed) { run.queued++; await audit({ agencyId: agency.id, userName: 'SupportSync', action: 'send', object: 'calendar_event', recordId: row.id, recordLabel: row.title, summary: 'Reminder to the member by voice call' }); }
        else run.skipped++;
        continue;
      }
      if (reminder.audience === 'member') {
        if (!(await claim(agency.id, row.id, occurrence, tag, `member:${row.member_id}`, 'handled'))) continue;
        const sent = await messageMember(agency, row, row.member_id!, 'reminder', { channel: reminder.channel as 'sms' | 'email', start: instance.start, notAfter: instance.start });
        // No allowed contact time is left before the visit: a person is asked to reach the member instead. One task per appointment.
        if (!sent.queued && sent.reason === 'quiet_hours' && row.member_id) await remindByHand(agency, row, instance.start, occurrence);
        if (!sent.queued && sent.reason === 'safe_contact') { const { systemCtxFor } = await import('../workflow/store.js'); await askSafeContact(systemCtxFor(agency), row.member_id!, row.staff_id ?? row.organizer_id ?? null); }
        if (sent.queued) { run.queued++; await audit({ agencyId: agency.id, userName: 'SupportSync', action: 'send', object: 'calendar_event', recordId: row.id, recordLabel: row.title, summary: `Reminder to the member by ${reminder.channel === 'sms' ? 'text' : 'email'}` }); } else { run.skipped++; await query(`update calendar_reminder_log set outcome = $5 where event_id = $1 and occurrence = $2 and reminder = $3 and recipient = $4`, [row.id, occurrence, tag, `member:${row.member_id}`, `skipped:${sent.reason}`]); }
        continue;
      }
      const staff = [...new Set([row.staff_id, row.organizer_id, ...(row.attendees ?? []).filter((a) => a.user_id && a.rsvp !== 'no').map((a) => a.user_id)].filter((id): id is string => Boolean(id) && id !== 'system'))];
      const zone = row.time_zone || agency.timezone;
      const when = formatWhen(instance.start, zone, row.all_day === true, 'en', zone !== agency.timezone);
      for (const userId of staff) {
        if (!(await claim(agency.id, row.id, occurrence, tag, `user:${userId}`, 'handled'))) continue;
        if (reminder.channel === 'in_app') {
          await notifyUsers(agency.id, [userId], { kind: 'reminder', title: `${titleOutside(row)} · ${when.time === 'all day' ? when.date : when.time}`, body: reminder.minutes ? `Starts ${reminder.minutes >= 1440 ? when.text : `in ${count(reminder.minutes, 'minute')}`}` : 'Starting now', link: eventLink({ id: row.id, start_at: instance.start }, agency.timezone) });
          run.in_app++;
        } else {
          if (!emails.has(userId)) { const [u] = await query<{ name: string; email: string }>(`select u.name, u.email from "user" u join membership m on m.user_id = u.id and m.agency_id = $2 and m.status = 'active' where u.id = $1`, [userId, agency.id]); if (u) emails.set(userId, u); }
          const person = emails.get(userId);
          if (!person) { run.skipped++; continue; }
          // Email leaves the agency's systems, so it names the kind of entry and the time, never the member.
          const label = titleInEmail(row);
          await queueOutbox({ agencyId: agency.id, channel: 'email', to: person.email, subject: `Reminder: ${label} ${when.text}`, body: mailIn('en', `Reminder: ${label}`, `Coming up on your calendar: ${label}.`, { kind: 'day', start: instance.start.toISOString(), end: instance.end.toISOString(), zone, allDay: row.all_day === true }, button('Open in calendar', `${publicBaseUrl()}${staffPath(isCompanyAgency(agency), eventLink({ id: row.id, start_at: instance.start }, agency.timezone))}`)), eventId: row.id, userId, kind: 'staff_reminder', at });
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
    const items = todays.map((i) => ({ side: i.row.all_day ? 'All day' : formatWhen(i.start, tz).time, text: titleInEmail(i.row) }));
    await queueOutbox({ agencyId: agency.id, channel: 'email', to: person.email, subject: `Your day: ${formatWhen(from, tz, true).date}`, userId: person.user_id, kind: 'daily_agenda', at,
      body: mailIn('en', 'Your day', hello(person.name.split(' ')[0]), `You have ${count(todays.length, 'entry', 'entries')} on your calendar today.`, { kind: 'list', items }, button('Open your calendar', `${publicBaseUrl()}${staffPath(isCompanyAgency(agency), `/calendar?date=${day}`)}`)) });
    sent++;
  }
  return sent;
}

/** The appointment began and nobody answered the reminder that reached the phone: "No reply". It says nothing about whether the member came. */
export async function markNoReply(agency: AgencyRow, at: Date = now()): Promise<number> {
  return (await query(`update o_calendar_event e set confirmation_status = 'no_reply' where e.agency_id = $1 and e.deleted_at is null and e.kind = 'appointment' and e.rrule is null and e.status in ('scheduled', 'completed', 'no_show') and e.start_at <= $2 and e.start_at > $3
      and coalesce(e.confirmation_status, 'not_requested') in ('not_requested', 'requested')
      and exists (select 1 from outbox_message o where o.agency_id = e.agency_id and o.related_event_id = e.id and o.member_id = e.member_id and o.kind in ('member_reminder', 'member_confirm') and o.status = 'delivered' and coalesce(o.sent_at, o.created_at) < e.start_at) returning e.id`, [agency.id, at, new Date(at.getTime() - 3 * 86_400_000)])).length;
}

export async function activeAgencies(): Promise<AgencyRow[]> {
  return query<AgencyRow>(`select * from agency where status in ('active', 'read_only')`);
}

export async function runMinuteJobs(at: Date = now()): Promise<void> {
  await ensureSchedulingTables();
  for (const agency of await activeAgencies()) await inAgency(agency.id, async () => {
    try { await runRemindersFor(agency, at); await markNoReply(agency, at); await runGuestMessagesFor(agency, at); await askMembersForFeedback(agency); await runAgendaEmailsFor(agency, at); }
    catch (error) { console.error('Scheduling reminders failed for agency', agency.id, error); }
  });
  await runSnoozed(at).catch((error) => console.error('Snoozed reminders failed', error));
  await import('../crm/lead-response.js').then((m) => m.alertLateLeads(at)).catch((error) => console.error('Lead alerts failed', error));
  const [{ closeFinishedVisits }, { __rooms }] = await Promise.all([import('../visits/service.js'), import('../visits/hub.js')]);
  await closeFinishedVisits(at, (id) => (__rooms.get(id)?.conns.size ?? 0) > 0);
  await query(`delete from calendar_undo where created_at < $1`, [new Date(at.getTime() - 2 * 86_400_000)]);
}

export async function runOutsideCalendarJobs(): Promise<void> {
  await ensureSchedulingTables();
  await emptyOldTrash().catch((error) => console.error('Emptying the calendar trash failed', error));
  for (const agency of await activeAgencies()) await inAgency(agency.id, async () => {
    if (!outsideRules(agency).ics.on) return;
    const calendars = (await loadCalendars(agency.id)).filter((c) => c.type === 'external' && c.external_url && c.status !== 'inactive');
    for (const calendar of calendars) {
      if (calendar.external_synced_at && now().getTime() - calendar.external_synced_at.getTime() < schedulingSettings(agency).feed_refresh_minutes * 60000) continue;
      await refreshSubscription(systemCtx(agency, 'Calendar subscription', '', calendar.staff_id ?? calendar.owner_id ?? calendar.created_by), calendar).catch(logFailure('Refreshing a calendar subscription'));
    }
  });
}

let started = false;

/** Starts the timers. Only one server instance runs a tick at a time (a database lock decides which). */
export function startSchedulingJobs(log: { error: (o: object, m: string) => void }): void {
  if (started || process.env.NODE_ENV === 'test' || ['1', 'true', 'yes', 'on'].includes(String(process.env.DISABLE_JOBS ?? '').toLowerCase())) return;
  started = true;
  const guarded = (lock: LockName, work: () => Promise<void>) => async () => {
    try { await onOneServer(lock, work); } catch (error) { log.error({ err: String(error) }, 'Scheduling job failed'); }
  };
  every(guarded('calendar every minute', () => runMinuteJobs()), 60_000);
  every(guarded('safety check-ins', async () => { await (await import('./safety.js')).alertOverdueCheckins(); }), 60_000);
  every(guarded('calendar sync', async () => { await ensureSchedulingTables(); await syncAll(); }), 2 * 60_000);
  every(guarded('email logging', async () => { await (await import('../messaging/mail-log.js')).syncAllMail(); }), 5 * 60_000);
  every(guarded('outside calendars', () => runOutsideCalendarJobs()), 15 * 60_000);
  every(guarded('follow-ups', async () => { await import('../crm/follow-ups.js').then((m) => m.runFollowUps()); await import('../crm/retention.js').then((m) => m.removeOldLeadDetails()); await import('../crm/partners.js').then((m) => m.refreshVolume()); }), 15 * 60_000);
  every(guarded('required reports', async () => { const [{ remindRequiredReports }, { systemCtxFor }] = await Promise.all([import('../reports/required.js'), import('../workflow/store.js')]); for (const x of await activeAgencies()) await inAgency(x.id, async () => { if ((await query(`select 1 from required_report where agency_id = $1 and active limit 1`, [x.id])).length) await remindRequiredReports(systemCtxFor(x)).catch((e) => console.error('Required reports:', e)); }); }), 60 * 60_000);
  every(guarded('planned handovers', async () => { const { runPlannedHandovers } = await import('../casework/assignment.js'); for (const x of await activeAgencies()) await inAgency(x.id, () => runPlannedHandovers(x)).catch((e) => console.error('Planned handovers:', e)); }), 30 * 60_000);
  every(guarded('record copies', async () => { const { fileRecordCopies } = await import('../documents/record-copies.js'); for (const x of await activeAgencies()) await inAgency(x.id, async () => { await fileRecordCopies(typeof x === 'string' ? x : x.id); }); }), 60_000);
  every(guarded('own domains', async () => { await (await import('../messaging/own-domain.js')).recheckDomains(); }), 30 * 60_000);
  every(guarded('viewers', async () => { const { forgetViewers } = await import('../../platform/live.js'); for (const x of await activeAgencies()) await inAgency(x.id, () => forgetViewers()); }), 30 * 60_000);
  every(guarded('bulk changes', async () => { const { resumeBulk } = await import('../../platform/bulk.js'); for (const x of await activeAgencies()) await inAgency(x.id, () => resumeBulk(x.id)); }), 60_000);
  every(guarded('form reminders', async () => { const { runFormJobs } = await import('../forms/assign.js'); for (const x of await activeAgencies()) await inAgency(x.id, async () => { await runFormJobs(x.id).catch((e) => console.error('Form reminders:', e)); }); }), 60 * 60_000);
  every(guarded('rule documents', async () => { await import('../guidance/library.js').then((m) => m.allSources()); await import('../guidance/changed.js').then((m) => m.tellChanges()); }), 60 * 60_000);
  every(guarded('assistant drafts', async () => { await import('../ai/index.js').then((m) => m.prepareDraftsEverywhere()); await import('../visits/scribe.js').then((m) => m.draftsDue()); }), 3 * 60_000);
  every(guarded('visit recordings', async () => { await import('../visits/recordings.js').then((m) => m.tendRecordings()); await import('../visits/scribe.js').then((m) => m.tendDrafts()); await import('../visits/scribe-more.js').then((m) => m.tendDictations()); }), 3_600_000);
  every(guarded('single sign-on', async () => { const { tendSignOn } = await import('../security/single-sign-on.js'); for (const x of await activeAgencies()) await inAgency(x.id, () => tendSignOn(x)).catch((e) => console.error('Single sign-on:', e instanceof Error ? e.message : 'failed')); }), 12 * 3_600_000);
}
