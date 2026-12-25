import { formatPhone } from '../../../lib/format';
// How an entry looks on the calendar: its color, the state classes and the words a screen reader hears.
import { htmlToText } from '../../../lib/richtext';
import { cv, cx } from '../dyncss';
import { timeOf, timeRange, whenText, type TimeFormat } from '../time';
import type { AppointmentType, CalEvent, CalendarInfo } from '../types';

export interface LookContext {
  meId: string;
  tz: string;
  format: TimeFormat;
  typeById: Map<string, AppointmentType>;
  calendarById: Map<string, CalendarInfo>;
  /** The person's own color choices for calendars (saved filters). */
  calendarColors: Record<string, string>;
  statusLabel: (event: CalEvent) => string;
}

export const CANCELLED = ['cancelled_by_member', 'cancelled_by_agency', 'cancelled', 'rescheduled'];
export const DONE = ['completed'];

export function calendarColor(calendarId: string, ctx: Pick<LookContext, 'calendarById' | 'calendarColors'>, fallback?: string | null): string | null {
  return ctx.calendarColors[calendarId] ?? ctx.calendarById.get(calendarId)?.color ?? fallback ?? null;
}

/** The entry's own color, else its appointment type's, else its calendar's. */
export function eventColor(event: CalEvent, ctx: Pick<LookContext, 'typeById' | 'calendarById' | 'calendarColors'>): string | null {
  if (event.kind === 'holiday' || event.kind === 'task' || event.kind === 'out_of_office') return event.color ?? null;
  return event.color ?? (event.appointment_type_id ? ctx.typeById.get(event.appointment_type_id)?.color : null) ?? calendarColor(event.calendar_id, ctx, event.calendar_color);
}

export function myResponse(event: CalEvent, meId: string): 'yes' | 'no' | 'maybe' | null | undefined {
  if (event.organizer_id === meId || event.staff_id === meId) return undefined;
  return event.attendees?.find((a) => a.type === 'staff' && a.user_id === meId)?.rsvp;
}

/** State classes: cancelled, done, needs a reply, declined, maybe, waiting for approval, busy-only, being saved. */
export function eventClasses(event: CalEvent, ctx: LookContext): string {
  const response = myResponse(event, ctx.meId);
  const own = eventColor(event, ctx);
  const themed = !own && (event.kind === 'holiday' ? cv.token('success') : event.kind === 'task' ? cv.token('info') : event.kind === 'out_of_office' ? cv.token('neutral') : null);
  return cx(
    themed || cv.color(own),
    `cal-k-${event.kind}`,
    event.access === 'busy' && 'is-busy',
    CANCELLED.includes(event.status) && 'is-cancelled',
    event.status === 'no_show' && 'is-noshow',
    DONE.includes(event.status) && 'is-done',
    (event.status === 'requested' || event.approval_status === 'pending') && 'is-pending',
    response === null && 'is-unanswered',
    response === 'no' && 'is-declined',
    response === 'maybe' && 'is-maybe',
    event.show_as === 'free' && 'is-free',
    event.kind === 'task' && event.done && 'is-done',
    event._pending && 'is-saving',
  );
}

export function memberName(event: CalEvent): string | null {
  if (!event.member_id) return null;
  const name = event._labels?.member_id ?? event._labels?.members?.[event.member_id];
  return name ?? null;
}

/** “Walter G.”: the member as written on an entry, where there is room for little. */
export const shortName = (name: string): string => { const words = name.trim().split(/\s+/); return words.length > 1 ? `${words.slice(0, -1).join(' ')} ${words.at(-1)![0]}.` : name; };

/** What an entry says on the calendar: the member first, for those who may open them, then what kind of visit it is. */
export function eventTitle(event: CalEvent): string {
  if (event.access !== 'details') return event.title || 'Busy';
  const title = event.title || '(No title)';
  const name = memberName(event);
  return name && !title.includes(name.split(' ')[0]!) ? `${shortName(name)} · ${title}` : title;
}

/** What is said and shown when someone points at or focuses an entry. */
export function eventLabel(event: CalEvent, ctx: LookContext): string {
  const parts: string[] = [];
  parts.push(event.access === 'details' ? event.title || '(No title)' : event.title || 'Busy');
  if (event.kind === 'task') parts.push(event.done ? 'Task, done' : 'Task');
  parts.push(whenText(event, ctx.tz, ctx.format));
  if (event.access === 'details') {
    const member = memberName(event);
    if (member) parts.push(`Member: ${member}`);
    const staff = event._labels?.staff_id;
    if (staff) parts.push(`Staff: ${staff}`);
    if (event.kind === 'appointment' && event.status) parts.push(`Status: ${ctx.statusLabel(event)}`);
    const where = event._labels?.room_id ?? event.address ?? (event.location_type === 'telehealth' ? 'Video visit' : event.location_type === 'phone' ? 'Phone call' : null);
    if (where) parts.push(`Where: ${where}`);
    if (event.is_recurring || event.occurrence) parts.push('Repeats');
    if (event.visibility === 'private') parts.push('Private');
    const response = myResponse(event, ctx.meId);
    if (response === null) parts.push('Not answered');
    if (response === 'no') parts.push('Declined');
    if (response === 'maybe') parts.push('Maybe');
    if (event.status === 'requested') parts.push('Pending approval');
    if (event.approval_status === 'pending') parts.push('Time off pending approval');
  }
  return parts.join('. ');
}

/** The short line under the title on a chip: the place. The member is in the title. */
export function chipDetail(event: CalEvent): string | null {
  if (event.access !== 'details') return null;
  const bits = [event._labels?.room_id ?? (event.location_type === 'telehealth' ? 'Video' : event.location_type === 'phone' ? 'Phone' : event.location_type === 'member_home' ? 'Home visit' : event.address ?? null)].filter(Boolean);
  return bits.length ? bits.join(' · ') : null;
}

export const chipTime = (event: CalEvent, tz: string, format: TimeFormat) => timeRange(event.start_at, event.end_at, tz, format);
/** "12:00 to 12:45 PM". */
export function visitTime(event: CalEvent, tz: string, format: TimeFormat): string {
  const from = timeOf(event.start_at, tz, format); const to = timeOf(event.end_at, tz, format);
  return `${from.slice(-2) === to.slice(-2) && format !== '24h' ? from.slice(0, -3) : from} to ${to}`;
}
/** What a visit whose time is over still waits for. A visit that is done, or did not take place, waits for nothing. */
export function visitOpen(event: CalEvent, now: number): 'Not closed' | 'Note missing' | null {
  if (event.kind !== 'appointment' || event.access !== 'details' || !event.member_id || new Date(event.end_at).getTime() >= now) return null;
  if (event.status === 'completed') return event.note_id ? null : 'Note missing';
  return ['scheduled', 'confirmed', 'checked_in', 'in_session'].includes(event.status) ? 'Not closed' : null;
}
export const descriptionText = (event: CalEvent) => htmlToText(event.description ?? '');

/** What every drawn entry carries: its id (for the right-click menu) and the text shown on hover, which includes the
 *  member's phone numbers for people allowed to see them. */
export function entryProps(event: CalEvent, ctx: LookContext): { 'data-entry': string; title: string } {
  const phones = event.access === 'details' ? event._labels?.member_phones ?? [] : [];
  return { 'data-entry': event.instance_id, title: [eventLabel(event, ctx), ...(phones.length ? [`Phone: ${phones.map((p) => formatPhone(p)).join(', ')}`] : [])].join('\n') };
}
