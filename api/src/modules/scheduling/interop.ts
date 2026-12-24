// Calendar files and feeds: download one event as .ics, the secret subscription feed per calendar
// (for Google, Outlook and Apple Calendar), importing an .ics file, and subscribing to an outside
// calendar by its iCal address.
import { outsideRules } from './outside-rules.js';
import { randomBytes } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { query } from '../../db/client.js';
import { enterAgency, openTags } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import type { AgencyRow, Ctx } from '../../lib/context.js';
import { badRequest, forbidden, notFound } from '../../lib/errors.js';
import { createRecord, deleteRecord, updateRecord } from '../../platform/engine.js';
import { rowOpened } from '../../platform/sensitive.js';
import { audit } from '../../platform/audit.js';
import { calendarLevel, loadCalendars, neutralTitle, outsideDetailAllowed, publicBaseUrl, requireCalendar, type CalendarRow } from './access.js';
import { asInstance, findOccurrence, loadEventRow, overrideKey, presentAll, TABLE, type EventRow } from './events.js';
import { buildIcs, parseIcs, type IcsEvent, type ParsedIcsEvent } from './ics.js';
import { toIcsEvent } from './notify.js';
import { isDvService } from '../programs/services-list.js';
import { fromLocal, parseLocalKey } from './tz.js';

/** One event (or one occurrence of a series) as a calendar file, for a person who may see its details. */
export async function eventIcs(ctx: Ctx, id: string, occurrence?: string | null): Promise<{ filename: string; body: string }> {
  const row = await loadEventRow(ctx.agency.id, id);
  if (!row) throw notFound('Calendar entry');
  const [calendar] = await loadCalendars(ctx.agency.id, [row.calendar_id]);
  if (!calendar || (await presentAll(ctx, [asInstance(row)]))[0]?.access !== 'details') throw notFound('Calendar entry');
  const one = occurrence && row.rrule ? findOccurrence(row, occurrence, ctx.agency.timezone) : null;
  if (occurrence && row.rrule && !one) throw notFound('That occurrence of the repeating entry');
  const staff = (row.attendees ?? []).filter((a) => a.user_id).map((a) => a.user_id!);
  const emails = new Map((staff.length ? await query<{ id: string; name: string; email: string }>(`select id, name, email from "user" where id = any($1::text[])`, [staff]) : []).map((u) => [u.id, u]));
  const attendees: IcsEvent['attendees'] = (row.attendees ?? []).flatMap((a) => {
    const email = a.email ?? (a.user_id ? emails.get(a.user_id)?.email : undefined);
    return email ? [{ email, name: a.name ?? (a.user_id ? emails.get(a.user_id)?.name : undefined), rsvp: a.rsvp, optional: a.optional }] : [];
  });
  const reminders = (row.reminders ?? []).map((r) => r.minutes);
  const event = { ...toIcsEvent(row, ctx.agency.timezone, one ? { start: one.start, end: one.end, attendees } : { attendees }), alarms: reminders };
  return { filename: `${row.title.replace(/[^\w -]+/g, '').trim().slice(0, 60) || 'event'}.ics`, body: buildIcs([event], { now: now() }) };
}

/** Calendar apps fetch the feed straight from the API, so the address uses the API's own public address. */
export const feedUrl = (token: string) => `${(process.env.PUBLIC_API_URL || process.env.BETTER_AUTH_URL || publicBaseUrl()).replace(/\/$/, '')}/api/public/calendar/feed/${token}.ics`;

/** Creates or replaces the secret address of a calendar's feed. Replacing it cuts off everyone who had the old one. */
export async function resetFeedToken(ctx: Ctx, calendarId: string, remove = false): Promise<{ feed_url: string | null }> {
  const calendar = await requireCalendar(ctx, calendarId, 'manage');
  const token = remove ? null : randomBytes(32).toString('base64url');
  await updateRecord(ctx, 'calendar', calendar.id, { feed_token: token }, { system: true, reason: remove ? 'Turned off the subscription link' : 'New subscription link' });
  return { feed_url: token ? feedUrl(token) : null };
}

/**
 * The subscription feed. Anyone holding the address can read it, so by default it carries only
 * times and "Busy"/the appointment type: no member names, notes, addresses or guests.
 */
/** When a person is deactivated or leaves the agency: their outside calendar connections end and the published links of their
 *  own calendars stop working, the same day, with no manual step. */
export async function revokeCalendarAccessOf(agencyId: string, userId: string, by: { id: string | null; name: string; ip?: string | null }): Promise<{ connections: number; links: number }> {
  const connections = await query<{ id: string }>(`delete from calendar_connection where agency_id = $1 and user_id = $2 returning id`, [agencyId, userId]);
  const links = await query<{ id: string }>(`update o_calendar set feed_token = null, updated_at = $3 where agency_id = $1 and staff_id = $2 and feed_token is not null returning id`, [agencyId, userId, now()]);
  if (connections.length || links.length) await audit({ agencyId, userId: by.id, userName: by.name, action: 'calendar.access_revoked', object: 'user', recordId: userId, summary: `Deactivated: ${connections.length} outside calendar ${connections.length === 1 ? 'connection' : 'connections'} ended and ${links.length} published calendar ${links.length === 1 ? 'link' : 'links'} turned off`, ip: by.ip });
  return { connections: connections.length, links: links.length };
}

export async function feedIcs(token: string, ip?: string): Promise<string | null> {
  if (!/^[A-Za-z0-9_-]{40,100}$/.test(token)) return null;
  const [calendar] = await query<CalendarRow>(`select * from o_calendar where feed_token = $1 and deleted_at is null`, [token]);
  if (!calendar) return null;
  enterAgency(calendar.agency_id);
  const [agency] = await query<AgencyRow>(`select * from agency where id = $1`, [calendar.agency_id]);
  if (!agency || agency.status === 'suspended' || !outsideRules(agency).ics.on) return null;
  const from = new Date(now().getTime() - 90 * 86_400_000);
  const rows = await openTags('calendar', () => query<EventRow>(
    `select t.* from ${TABLE} t where t.agency_id = $1 and t.calendar_id = $2 and t.deleted_at is null and t.status not in ('cancelled_by_member', 'cancelled_by_agency', 'rescheduled')
       and (t.end_at > $3 or (t.rrule is not null and (t.series_until is null or t.series_until > $3))) order by t.start_at limit 5000`, [agency.id, calendar.id, from]));
  // Names and details go into a published link only when the calendar's owner asked for them and the agency allows it.
  const details = calendar.feed_include_details === true && outsideDetailAllowed(agency);
  if (ip) await audit({ agencyId: agency.id, action: 'calendar.feed_read', object: 'calendar', recordId: calendar.id, recordLabel: calendar.name, summary: 'A published calendar link was read', ip });
  const byId = new Map(rows.map((r) => [r.id, r]));
  const events: IcsEvent[] = [];
  for (const row of rows) {
    const isPrivate = row.visibility === 'private';
    // A published link needs no sign-in, so a member's appointment is only ever "Appointment" in it, whatever is switched on.
    const withMember = Boolean(row.member_id) || (row.member_ids ?? []).length > 0 || (row.roster ?? []).length > 0 || isDvService(row.group_service) || Boolean((row.sensitive_tags as string[] | null)?.length);
    const open = details && !isPrivate && !withMember;
    const title = open ? row.title : neutralTitle(row);
    const master = row.series_id ? byId.get(row.series_id) : undefined;
    if (row.series_id && row.original_start && !master) continue;
    events.push({ ...toIcsEvent(row, agency.timezone, { minimal: !open, title, recurrenceId: master ? row.original_start : null }), ...(master ? { uid: master.ics_uid ?? `${master.id}@supportsync` } : {}) });
  }
  return buildIcs(events, { name: calendar.name, timeZone: calendar.time_zone ?? agency.timezone, now: now() });
}

export interface ImportResult { created: number; updated: number; skipped: number; removed: number; problems: string[] }

/** Adds the events of an .ics file to a calendar. An event that was imported before (same file ID) is updated instead of doubled. */
export async function importIcs(ctx: Ctx, calendar: CalendarRow, text: string, options: ImportOptions = {}): Promise<ImportResult> {
  let parsed;
  try { parsed = parseIcs(text, calendar.time_zone ?? ctx.agency.timezone); } catch (error) { throw badRequest((error as Error).message); }
  return importParsed(ctx, calendar, parsed, options);
}
interface ImportOptions { source?: string; removeMissing?: boolean; kind?: string }

export async function importParsed(ctx: Ctx, calendar: CalendarRow, parsed: ParsedIcsEvent[], options: ImportOptions = {}): Promise<ImportResult> {
  if (parsed.length > 5000) throw badRequest('This file has more than 5,000 events. Split it into smaller files.');
  const result: ImportResult = { created: 0, updated: 0, skipped: 0, removed: 0, problems: [] };
  const existing = await openTags('calendar', () => query<EventRow>(`select * from ${TABLE} where agency_id = $1 and calendar_id = $2 and deleted_at is null and ics_uid is not null`, [ctx.agency.id, calendar.id]));
  const masters = new Map(existing.filter((e) => !e.original_start).map((e) => [e.ics_uid!, e]));
  const seen = new Set<string>();
  // Whole events first, then the changed occurrences that point at them.
  for (const item of [...parsed].sort((a, b) => Number(Boolean(a.recurrenceId)) - Number(Boolean(b.recurrenceId)))) {
    try {
      const uid = item.uid ?? `${randomBytes(12).toString('hex')}@import`;
      const fields: Record<string, unknown> = {
        title: item.title.slice(0, 300), description: item.description, address: item.location?.slice(0, 500) ?? null, show_as: item.transparent ? 'free' : 'busy',
        visibility: options.source === 'ical' ? 'default' : item.private ? 'private' : 'default', time_zone: item.timeZone ?? calendar.time_zone ?? ctx.agency.timezone,
      };
      if (item.allDay) Object.assign(fields, { all_day: true, start_date: item.startDate, end_date: item.endDate });
      else Object.assign(fields, { all_day: false, start_at: item.start!.toISOString(), end_at: (item.end && item.end > item.start! ? item.end : new Date(item.start!.getTime() + 3_600_000)).toISOString() });
      if (item.url && /^https?:\/\//i.test(item.url)) fields.telehealth_url = item.url;
      if (item.status === 'CANCELLED') { result.skipped++; continue; }
      if (item.recurrenceId) {
        const master = masters.get(uid);
        if (!master?.rrule) { result.skipped++; continue; }
        const tz = master.time_zone ?? ctx.agency.timezone;
        const original = fromLocal(parseLocalKey(item.recurrenceId), tz);
        const before = existing.find((e) => e.series_id === master.id && e.original_start?.getTime() === original.getTime());
        seen.add(`${uid}|${item.recurrenceId}`);
        if (before && !rowOpened(before)) result.skipped++;
        else if (before) { await updateRecord(ctx, 'calendar_event', before.id, fields, { system: true }); result.updated++; }
        else { await createRecord(ctx, 'calendar_event', { ...fields, kind: master.kind, calendar_id: calendar.id, series_id: master.id, original_start: original.toISOString(), ics_uid: uid, staff_id: master.staff_id, external_source: options.source ?? null }, { system: true }); result.created++; }
        continue;
      }
      Object.assign(fields, { rrule: item.rrule, exdates: item.rrule ? item.exdates : [] });
      seen.add(uid);
      const before = masters.get(uid);
      // An entry of a restricted case is neither changed nor doubled by a file.
      if (before && !rowOpened(before)) result.skipped++;
      else if (before) { await updateRecord(ctx, 'calendar_event', before.id, fields, { system: true }); result.updated++; }
      else {
        const created = await createRecord(ctx, 'calendar_event', {
          ...fields, kind: options.kind ?? 'event', calendar_id: calendar.id, ics_uid: uid, status: 'scheduled', staff_id: calendar.type === 'personal' ? calendar.staff_id : null,
          organizer_id: calendar.staff_id ?? (ctx.user.id === 'system' ? null : ctx.user.id), owner_id: calendar.staff_id ?? calendar.owner_id ?? null, use_default_reminders: options.source !== 'ical', external_source: options.source ?? null,
          attendees: options.source === 'ical' ? [] : item.attendees.slice(0, 100).map((a) => ({ type: 'guest', email: a.email, name: a.name ?? undefined, optional: a.optional, rsvp: a.rsvp })),
        }, { system: true });
        masters.set(uid, (await loadEventRow(ctx.agency.id, created.id))!);
        result.created++;
      }
    } catch (error) {
      result.skipped++;
      if (result.problems.length < 20) result.problems.push(`"${item.title.slice(0, 60)}": ${(error as Error).message}`);
    }
  }
  if (options.removeMissing) {
    for (const e of existing) {
      if (e.external_source !== options.source) continue;
      const master = e.series_id ? existing.find((m) => m.id === e.series_id) : null;
      const key = e.original_start && master ? `${e.ics_uid}|${overrideKey(e, master.time_zone ?? ctx.agency.timezone)}` : e.ics_uid!;
      if (!seen.has(key)) { await deleteRecord(ctx, 'calendar_event', e.id, { system: true }); result.removed++; }
    }
  }
  return result;
}

const PRIVATE_V4 = [/^10\./, /^127\./, /^169\.254\./, /^172\.(1[6-9]|2\d|3[01])\./, /^192\.168\./, /^0\./, /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./, /^22[4-9]\./, /^2[3-5]\d\./];
const isPrivateAddress = (address: string) => (isIP(address) === 4 ? PRIVATE_V4.some((p) => p.test(address)) : /^(::1|::|fc|fd|fe80|::ffff:)/i.test(address));

/** Refuses anything but a public https address, so an address typed by a person never reaches our own network. */
export async function assertPublicAddress(url: string): Promise<void> {
  let parsed: URL;
  try { parsed = new URL(url); } catch { throw badRequest('Enter an address that starts with https://'); }
  if (parsed.protocol !== 'https:') throw badRequest('The outside calendar address must start with https://');
  const addresses = isIP(parsed.hostname) ? [{ address: parsed.hostname }] : await lookup(parsed.hostname, { all: true }).catch(() => []);
  if (!addresses.length || addresses.some((a) => isPrivateAddress(a.address))) throw badRequest('That calendar address cannot be reached.');
}

/** Fetches an outside calendar file. Only public https addresses; never an address inside our own network. */
export async function fetchIcs(url: string, fetchImpl: typeof fetch = fetch): Promise<string> {
  let current = url.replace(/^webcal:/i, 'https:');
  for (let hop = 0; hop < 4; hop++) {
    await assertPublicAddress(current);
    const res = await fetchImpl(current, { redirect: 'manual', signal: AbortSignal.timeout(15000), headers: { Accept: 'text/calendar, text/plain;q=0.8', 'User-Agent': 'SupportSync-Calendar/1.0' } });
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) { current = new URL(res.headers.get('location')!, current).toString(); continue; }
    if (!res.ok) throw badRequest(`The outside calendar answered with an error (${res.status}).`);
    const text = await res.text();
    if (text.length > 8 * 1024 * 1024) throw badRequest('The outside calendar is too large to subscribe to.');
    return text;
  }
  throw badRequest('That calendar address redirects too many times.');
}

/** Re-reads one subscribed outside calendar and mirrors it: new events appear, removed ones go. */
export async function refreshSubscription(ctx: Ctx, calendar: CalendarRow): Promise<ImportResult> {
  if (calendar.type !== 'external' || !calendar.external_url) throw badRequest('This calendar is not subscribed to an outside calendar.');
  try {
    const text = await fetchIcs(calendar.external_url);
    const result = await importIcs(ctx, calendar, text, { source: 'ical', removeMissing: true });
    await query(`update o_calendar set external_synced_at = $2, external_error = null where id = $1`, [calendar.id, now()]);
    return result;
  } catch (error) {
    await query(`update o_calendar set external_error = $2 where id = $1`, [calendar.id, (error as Error).message.slice(0, 500)]);
    throw error;
  }
}

export async function assertCanImport(ctx: Ctx, calendarId: string): Promise<CalendarRow> {
  if (!ctx.can('calendar_event.create')) throw forbidden('Your role does not allow you to add calendar entries.');
  const calendar = await requireCalendar(ctx, calendarId, 'edit');
  if (calendar.type === 'external') throw badRequest('A subscribed calendar is filled from its outside address. Import into another calendar.');
  return calendar;
}
