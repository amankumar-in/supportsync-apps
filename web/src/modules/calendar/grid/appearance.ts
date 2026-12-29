import { formatPhone } from '../../../lib/format';
// How an entry looks on the calendar: its color, the state classes and the words a screen reader hears.
import { htmlToText } from '../../../lib/richtext';
import { cv, cx } from '../dyncss';
import { timeRange, whenText, type TimeFormat } from '../time';
import type { AppointmentType, CalEvent, CalendarInfo } from '../types';

export interface LookContext {
  meId: string;
  tz: string;
  format: TimeFormat;
  typeById: Map<string, AppointmentType>;
  calendarById: Map<string, CalendarInfo>;
  /** The person's own color choices for calendars (saved filters). */
  calendarColors: Record<string, string>;
  statusLabel: (status: string) => string;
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

/** The first line of an entry: the member, for those who may open them, else its own words. */
export function eventWho(event: CalEvent): string {
  if (event.access !== 'details') return event.title || 'Busy';
  return memberName(event) ?? (event.title || '(No title)');
}
/** What kind of visit it is, under the member's name. */
export function eventKind(event: CalEvent): string | null {
  const name = event.access === 'details' ? memberName(event) : null;
  return name && event.title && !event.title.includes(name.split(' ')[0]!) ? event.title : null;
}

/** What an entry says on one line: the member first, then what kind of visit it is. */
export function eventTitle(event: CalEvent): string {
  const kind = eventKind(event);
  return kind ? `${eventWho(event)} · ${kind}` : event.access === 'details' ? event.title || '(No title)' : event.title || 'Busy';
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
    if (event.kind === 'appointment' && event.status) parts.push(`Status: ${ctx.statusLabel(event.status)}`);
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
  const bits = [event._labels?.room_id ?? (event.location_type === 'telehealth' ? 'Video' : event.location_type === 'phone' ? 'Phone' : event.location_type === 'member_home' ? 'Home visit' : event.address ?? null)].filter((bit) => bit && !event.title?.includes(bit));
  return bits.length ? bits.join(' · ') : null;
}

export const chipTime = (event: CalEvent, tz: string, format: TimeFormat) => timeRange(event.start_at, event.end_at, tz, format);
export const descriptionText = (event: CalEvent) => htmlToText(event.description ?? '');

/** What every drawn entry carries: its id (for the right-click menu) and the text shown on hover, which includes the
 *  member's phone numbers for people allowed to see them. */
export function entryProps(event: CalEvent, ctx: LookContext): { 'data-entry': string; title: string } {
  const phones = event.access === 'details' ? event._labels?.member_phones ?? [] : [];
  return { 'data-entry': event.instance_id, title: [eventLabel(event, ctx), ...(phones.length ? [`Phone: ${phones.map((p) => formatPhone(p)).join(', ')}`] : [])].join('\n') };
}
