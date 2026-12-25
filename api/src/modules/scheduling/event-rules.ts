// Rules applied to every calendar event before it is saved, whichever door it came in through
// (the calendar screens, the generic record API, an import or a sync). Keeps times, time zones,
// repeat rules, guests and reminders in one consistent shape.
import { registerPresenter } from '../../platform/engine.js';
import { randomBytes, randomUUID } from 'node:crypto';
import { badRequest } from '../../lib/errors.js';
import { formatRRule, lastStart, parseRRule, RecurrenceError } from './rrule.js';
import { addDays, dateOf, fromLocal, isValidTimeZone, localDate, parseDate, toLocal } from './tz.js';

export type RsvpAnswer = 'yes' | 'no' | 'maybe';
export interface Attendee {
  type: 'staff' | 'member' | 'guest';
  user_id?: string; member_id?: string; email?: string; name?: string;
  optional: boolean;
  /** What the person does in the session, for example co-facilitator, interpreter, supervisor. */
  role?: string;
  rsvp: RsvpAnswer | null;
  rsvp_note?: string;
  proposed_start?: string; proposed_end?: string;
  responded_at?: string;
}
export interface Reminder { minutes: number; /** "call": a voice call to the member, offered once the phone service is connected (voice.ts). */ channel: 'in_app' | 'email' | 'sms' | 'call'; audience?: 'staff' | 'member' }
export type InviteStatus = 'invited' | 'delivered' | 'accepted' | 'declined' | 'undeliverable' | 'no_reply';
export interface RosterEntry { member_id: string; status: 'enrolled' | 'waitlisted' | 'removed'; attendance: string | null; attendance_note?: string; note_id?: string; added_at: string;
  /** How the agency knows this person took part, when it asks for that. */
  evidence?: 'signature' | 'remote_identity' | 'staff_verified'; evidence_at?: string; evidence_by?: string;
  /** A make-up: this line's missed session, or the session that makes this one up. The missed line keeps its own attendance. */
  makeup_for?: { event_id: string; date: string }; makeup_event_id?: string;
  /** Class sessions: the invitation sent to this person and what came of it. */
  invite?: InviteStatus; invited_at?: string; invite_token?: string; invite_message_id?: string; answered_at?: string; answered_how?: 'link' | 'staff' }

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const occurrenceKeyPattern = /^\d{8}T\d{6}$/;
const asDate = (value: unknown): Date | null => {
  if (value === null || value === undefined || value === '') return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date;
};

export function normalizeAttendees(raw: unknown): Attendee[] {
  if (raw === null || raw === undefined) return [];
  if (!Array.isArray(raw)) throw badRequest('Guests must be a list.');
  const out: Attendee[] = [];
  const seen = new Set<string>();
  for (const item of raw as Array<Record<string, unknown>>) {
    if (!item || typeof item !== 'object') throw badRequest('Each guest needs a person or an email address.');
    const type = item.type === 'member' ? 'member' : item.type === 'guest' || (!item.user_id && !item.member_id) ? 'guest' : item.member_id && !item.user_id ? 'member' : 'staff';
    const entry: Attendee = { type, optional: item.optional === true, rsvp: item.rsvp === 'yes' || item.rsvp === 'no' || item.rsvp === 'maybe' ? item.rsvp : null };
    if (type === 'staff') { if (typeof item.user_id !== 'string' || !item.user_id) throw badRequest('Choose a staff member for each staff guest.'); entry.user_id = item.user_id; }
    if (type === 'member') { if (typeof item.member_id !== 'string' || !uuid.test(item.member_id)) throw badRequest('Choose a member for each member guest.'); entry.member_id = item.member_id; }
    if (type === 'guest') {
      const email = String(item.email ?? '').trim().toLowerCase();
      if (!emailPattern.test(email)) throw badRequest('Enter a valid email address for each outside guest.');
      entry.email = email;
    }
    const key = `${type}:${entry.user_id ?? entry.member_id ?? entry.email}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (typeof item.name === 'string' && item.name.trim()) entry.name = item.name.trim().slice(0, 120);
    if (typeof item.role === 'string' && item.role.trim()) entry.role = item.role.trim().slice(0, 60);
    if (typeof item.rsvp_note === 'string' && item.rsvp_note.trim()) entry.rsvp_note = item.rsvp_note.trim().slice(0, 500);
    for (const key2 of ['proposed_start', 'proposed_end', 'responded_at'] as const) { const d = asDate(item[key2]); if (d) entry[key2] = d.toISOString(); }
    out.push(entry);
  }
  if (out.length > 300) throw badRequest('An event can have up to 300 guests.');
  return out;
}

export function normalizeReminders(raw: unknown): Reminder[] {
  if (raw === null || raw === undefined) return [];
  if (!Array.isArray(raw)) throw badRequest('Reminders must be a list.');
  const out: Reminder[] = [];
  for (const item of raw as Array<Record<string, unknown>>) {
    const minutes = Number(item?.minutes);
    const channel = item?.channel;
    if (!Number.isFinite(minutes) || minutes < 0 || minutes > 40320) throw badRequest('A reminder can be set from 0 minutes to 4 weeks before the event.');
    if (channel !== 'in_app' && channel !== 'email' && channel !== 'sms' && channel !== 'call') throw badRequest('Choose how each reminder is sent: in the app, by email, by text message or by voice call.');
    const audience = item.audience === 'member' || item.audience === 'staff' ? item.audience : undefined;
    if (!out.some((r) => r.minutes === minutes && r.channel === channel && r.audience === audience)) out.push({ minutes: Math.round(minutes), channel, ...(audience ? { audience } : {}) });
  }
  if (out.length > 10) throw badRequest('An event can have up to 10 reminders.');
  return out;
}

const idList = (raw: unknown, what: string, requireUuid = true): string[] => {
  if (raw === null || raw === undefined) return [];
  if (!Array.isArray(raw) || raw.some((v) => typeof v !== 'string' || (requireUuid && !uuid.test(v)))) throw badRequest(`${what} must be a list of records.`);
  return [...new Set(raw as string[])];
};

/** Fills and checks an event about to be saved. `next` is the change; `existing` is the stored row (null on create). */
export function normalizeEvent(next: Record<string, unknown>, existing: Record<string, unknown> | null, agencyTz: string): void {
  const has = (key: string) => next[key] !== undefined;
  const value = (key: string) => (has(key) ? next[key] : existing?.[key]);

  const tz = (value('time_zone') as string | null) || agencyTz;
  if (!isValidTimeZone(tz)) throw badRequest('Choose a valid time zone.');
  if (!existing || has('time_zone')) next.time_zone = tz;
  if (has('end_time_zone') && next.end_time_zone && !isValidTimeZone(next.end_time_zone)) throw badRequest('Choose a valid time zone for the end time.');

  const allDay = value('all_day') === true || value('all_day') === 'true';
  let start = asDate(value('start_at'));
  let end = asDate(value('end_at'));
  if (allDay) {
    const startDate = has('start_date') && next.start_date ? String(next.start_date).slice(0, 10) : has('start_at') && start ? localDate(start, tz) : existing?.start_date ? String(existing.start_date).slice(0, 10) : start ? localDate(start, tz) : null;
    let endDate = has('end_date') && next.end_date ? String(next.end_date).slice(0, 10) : has('end_at') && end ? localDate(end.getTime() - 1, tz) : existing?.end_date ? String(existing.end_date).slice(0, 10) : end ? localDate(end.getTime() - 1, tz) : startDate;
    if (!startDate || !/^\d{4}-\d{2}-\d{2}$/.test(startDate)) throw badRequest('Choose the day of the event.');
    if (!endDate || endDate < startDate) endDate = has('end_date') && next.end_date ? endDate : startDate;
    if (!endDate || endDate < startDate) throw badRequest('The last day cannot be before the first day.');
    start = fromLocal(parseDate(startDate), tz);
    end = fromLocal(addDays(parseDate(endDate), 1), tz);
    Object.assign(next, { all_day: true, start_date: startDate, end_date: endDate, start_at: start.toISOString(), end_at: end.toISOString() });
  } else {
    if (!start) throw badRequest('Choose when the event starts.');
    if (!end) throw badRequest('Choose when the event ends.');
    if (end.getTime() <= start.getTime()) throw badRequest('The event must end after it starts.');
    if (end.getTime() - start.getTime() > 62 * 86_400_000) throw badRequest('An event can last up to two months. Use a repeating event for longer schedules.');
    if (has('all_day') || !existing) Object.assign(next, { all_day: false, start_date: null, end_date: null });
  }

  // Repeat rule.
  const isOverride = Boolean(value('series_id')) && Boolean(value('original_start'));
  if (has('rrule')) {
    if (next.rrule === null || next.rrule === '') next.rrule = null;
    else {
      if (isOverride) throw badRequest('One occurrence of a repeating event cannot repeat on its own.');
      try { next.rrule = formatRRule(parseRRule(String(next.rrule))); } catch (error) { if (error instanceof RecurrenceError) throw badRequest(error.message); throw error; }
    }
  }
  const rrule = value('rrule') as string | null;
  if (rrule) {
    if (!existing || has('rrule') || has('start_at') || has('end_at') || has('time_zone') || has('all_day') || has('start_date')) {
      const last = lastStart(rrule, toLocal(start!, tz), tz);
      next.series_until = last ? new Date(last.getTime() + (end!.getTime() - start!.getTime())).toISOString() : null;
    }
  } else if (has('rrule') || !existing) next.series_until = null;
  if (has('exdates')) {
    const list = next.exdates === null ? [] : next.exdates;
    if (!Array.isArray(list) || list.some((k) => typeof k !== 'string' || !occurrenceKeyPattern.test(k))) throw badRequest('The list of removed dates could not be read.');
    next.exdates = [...new Set(list as string[])].sort();
  }

  if (has('attendees')) next.attendees = normalizeAttendees(next.attendees);
  if (has('reminders')) next.reminders = normalizeReminders(next.reminders);
  if (has('resource_ids')) next.resource_ids = idList(next.resource_ids, 'Rooms and resources');
  if (has('member_ids')) next.member_ids = idList(next.member_ids, 'Members');
  if (has('guest_permissions')) {
    const g = (next.guest_permissions ?? {}) as Record<string, unknown>;
    next.guest_permissions = { modify: g.modify === true, invite: g.invite !== false, see_guests: g.see_guests !== false };
  }
  if (has('color') && next.color && !/^(#[0-9a-fA-F]{6}|[a-z]{3,12})$/.test(String(next.color))) throw badRequest('Choose a color from the list.');
  if (has('capacity') && next.capacity !== null && Number(next.capacity) < 1) throw badRequest('Capacity must be 1 or more.');

  if (!existing) {
    if (!next.ics_uid) next.ics_uid = `${randomUUID()}@supportsync`;
    if (!next.confirm_token) next.confirm_token = randomBytes(24).toString('base64url');
    if (next.sequence === undefined) next.sequence = 0;
  } else if (has('start_at') || has('end_at') || has('rrule')) {
    const moved = asDate(existing.start_at)?.getTime() !== start!.getTime() || asDate(existing.end_at)?.getTime() !== end!.getTime() || (has('rrule') && next.rrule !== existing.rrule);
    if (moved && next.sequence === undefined) next.sequence = Number(existing.sequence ?? 0) + 1;
  }
}

/** The local calendar date an instant falls on, as "YYYY-MM-DD" (re-exported for callers that only need this). */
export const eventLocalDate = (instant: Date | string, tz: string) => dateOf(toLocal(instant instanceof Date ? instant : new Date(instant), tz));

/** The private link of a visit, the key of its video room and the address of a calendar feed let their holder in. No list, record or file carries them; the calendar hands them to whoever may use them. */
const keepBack = (keys: string[]) => async (_ctx: unknown, records: Array<Record<string, unknown>>) => { for (const r of records) for (const k of keys) if (r[k] !== undefined) Object.defineProperty(r, k, { value: r[k], enumerable: false, configurable: true, writable: true }); };
registerPresenter('calendar_event', keepBack(['confirm_token', 'telehealth_room']));
registerPresenter('calendar', keepBack(['feed_token']));
