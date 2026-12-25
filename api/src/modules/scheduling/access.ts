// Who can see and change what on a calendar. A person always sees their own calendar. Everyone
// else goes through the calendar's sharing, and private events show only as "Busy" unless the
// viewer is part of the event or may make changes on that calendar.
import { env } from '../../env.js';
import { reachOf } from '../../platform/staff-roles.js';
import { rowOpened } from '../../platform/sensitive.js';
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { DV, isDvService } from '../programs/services-list.js';
import { forbidden, notFound } from '../../lib/errors.js';
import { createRecord } from '../../platform/engine.js';
import { specialPermissions } from '../../platform/permissions.js';
import type { Reminder } from './event-rules.js';
import { workforceSettings } from '../workforce/settings.js';
import type { AgencyRow } from '../../lib/context.js';

export type Level = 'none' | 'free_busy' | 'details' | 'edit' | 'manage';
const RANK: Record<Level, number> = { none: 0, free_busy: 1, details: 2, edit: 3, manage: 4 };
export const atLeast = (level: Level, wanted: Level) => RANK[level] >= RANK[wanted];
const higher = (a: Level, b: Level): Level => (RANK[a] >= RANK[b] ? a : b);
const asLevel = (value: unknown): Level => (typeof value === 'string' && value in RANK ? (value as Level) : 'none');

export interface CalendarRow {
  id: string; agency_id: string; name: string; type: string; color: string | null; description: string | null; time_zone: string | null;
  staff_id: string | null; resource_id: string | null; program_id: string | null; site_id: string | null; team_id: string | null;
  agency_access: string | null; shares: Array<{ user_id?: string; team_id?: string; level: string }> | null;
  default_reminders: Reminder[] | null; default_all_day_reminders: Reminder[] | null;
  feed_token: string | null; feed_include_details: boolean | null; external_url: string | null; external_synced_at: Date | null; external_error: string | null;
  is_primary: boolean | null; status: string | null; position: number | null; owner_id: string | null; created_by: string | null; updated_at: Date;
}

export async function loadCalendars(agencyId: string, ids?: string[]): Promise<CalendarRow[]> {
  return query<CalendarRow>(
    `select * from o_calendar where agency_id = $1 and deleted_at is null ${ids ? 'and id = any($2::uuid[])' : ''} order by position nulls last, name`,
    ids ? [agencyId, ids] : [agencyId],
  );
}

/** What the signed-in person may do on a calendar. */
export function calendarLevel(ctx: Ctx, calendar: CalendarRow): Level {
  if (calendar.type === 'personal') { if (calendar.staff_id === ctx.user.id) return 'manage'; }
  else if (calendar.owner_id === ctx.user.id || (wide(ctx) && ctx.can('calendar.delete'))) return 'manage';
  let level: Level = 'none';
  for (const share of calendar.shares ?? []) {
    if (share.user_id === ctx.user.id || (share.team_id && share.team_id === ctx.membership.team_id)) level = higher(level, asLevel(share.level));
  }
  // The agency-wide setting applies to people whose role includes the calendar at all.
  if (ctx.can('calendar_event.view')) {
    const shared = asLevel(calendar.agency_access ?? 'details');
    // Without the right to see others' details, what the agency shares by default is only that the time is taken (SCHD-248).
    level = higher(level, calendar.type === 'holiday' ? 'details' : shared === 'details' && !ctx.can('scheduling.view_others') ? 'free_busy' : shared);
  }
  if (calendar.type === 'team' && calendar.team_id && calendar.team_id === ctx.membership.team_id) level = higher(level, 'edit');
  if (isScheduler(ctx) && calendar.type !== 'external') level = higher(level, 'details');
  return level;
}

/** Everybody's calendar, also for somebody held to some programs and sites: a colleague's time is no member's record, and a member outside is left out of an entry (`hiddenMembersFor`). */
const wide = (ctx: Ctx) => ['all', 'within'].includes(reachOf(ctx, 'calendar_event'));

/**
 * People who schedule for others (front desk, supervisors): their role reaches all records and may
 * change calendar entries. They can book and change appointments, time off and blocked time on
 * anyone's calendar. A colleague's private meetings and focus time still show to them only as "Busy".
 */
export const isScheduler = (ctx: Ctx) => wide(ctx) && ctx.can('calendar_event.edit');
const SCHEDULER_KINDS = ['appointment', 'out_of_office', 'blocked'];
const permissionRegistered = (key: string) => (specialPermissions as ReadonlyArray<{ key: string }>).some((p) => p.key === key);
/** May manage other people's calendars, working hours and time off ("scheduling.manage_others"). */
export const canManageOthers = (ctx: Ctx) => (permissionRegistered('scheduling.manage_others') ? ctx.can('scheduling.manage_others') : isScheduler(ctx));
/**
 * What a scheduler may put on a colleague's calendar: appointments always; time off and blocked
 * time only with the permission to manage other people's calendars.
 */
const schedulerMay = (ctx: Ctx, kind: string) => isScheduler(ctx) && (kind === 'appointment' || (SCHEDULER_KINDS.includes(kind) && canManageOthers(ctx)));

/** Whether the person may add or change an entry of this kind on a calendar. */
export function canWriteOn(ctx: Ctx, calendar: CalendarRow, level: Level, kind: string): boolean {
  if (calendar.type === 'external') return false;
  return atLeast(level, 'edit') || schedulerMay(ctx, kind);
}

export interface EventLike {
  calendar_id: string; kind?: string | null; organizer_id?: string | null; staff_id?: string | null; created_by?: string | null; visibility?: string | null;
  booked_online?: boolean | null; member_id?: string | null; group_service?: unknown; attendees?: Array<{ user_id?: string; rsvp?: string | null }> | null; guest_permissions?: { modify?: boolean; invite?: boolean; see_guests?: boolean } | null;
}

export interface EventAccess { see: 'details' | 'busy' | 'none'; edit: boolean; involved: boolean }

/** Somebody who booked online and is not yet a member asked for help, and is kept like a member from that moment. */
export const fromVisitor = (event: Pick<EventLike, 'booked_online' | 'member_id'>) => event.booked_online === true && !event.member_id;
/** Besides the people on the booking, who it is is read by whoever takes in new people or hands their requests to others. */
export const mayKnowVisitors = (ctx: Ctx) => ctx.can('intake.mailbox') || ctx.can('scheduling.manage_others');

export function eventAccess(ctx: Ctx, level: Level, event: EventLike): EventAccess {
  const access = accessOf(ctx, level, event);
  if (access.see === 'details' && !access.involved && fromVisitor(event) && !mayKnowVisitors(ctx)) return { see: 'busy', edit: false, involved: false };
  // A domestic violence group has a roster of its own: without that permission even its own staff see only that the time is taken.
  return isDvService(event.group_service) && !ctx.can('dv.roster') && access.see === 'details' ? { see: 'busy', edit: false, involved: false } : access;
}

function accessOf(ctx: Ctx, level: Level, event: EventLike): EventAccess {
  const me = ctx.user.id;
  const isGuest = (event.attendees ?? []).some((a) => a.user_id === me);
  const runs = event.organizer_id === me || event.staff_id === me || event.created_by === me;
  const involved = runs || isGuest;
  const mayEditRole = ctx.can('calendar_event.edit');
  if (involved) return { see: 'details', edit: mayEditRole && (runs || atLeast(level, 'edit') || event.guest_permissions?.modify === true), involved };
  if (atLeast(level, 'edit')) return { see: 'details', edit: mayEditRole, involved };
  if (level !== 'none' && isScheduler(ctx) && SCHEDULER_KINDS.includes(event.kind ?? 'appointment') && event.visibility !== 'private') return { see: 'details', edit: schedulerMay(ctx, event.kind ?? 'appointment'), involved };
  if (level === 'details') return { see: event.visibility === 'private' ? 'busy' : 'details', edit: false, involved };
  if (level === 'free_busy') return { see: event.visibility === 'public' ? 'details' : 'busy', edit: false, involved };
  return { see: 'none', edit: false, involved };
}

export async function calendarsWithLevels(ctx: Ctx): Promise<Array<CalendarRow & { level: Level }>> {
  const all = await loadCalendars(ctx.agency.id);
  return all.map((c) => ({ ...c, level: calendarLevel(ctx, c) })).filter((c) => c.level !== 'none');
}

export async function requireCalendar(ctx: Ctx, id: string, wanted: Level): Promise<CalendarRow & { level: Level }> {
  const [calendar] = await loadCalendars(ctx.agency.id, [id]);
  if (!calendar) throw notFound('Calendar');
  const level = calendarLevel(ctx, calendar);
  if (level === 'none') throw notFound('Calendar');
  if (!atLeast(level, wanted)) {
    throw forbidden(wanted === 'manage' ? 'Only people who manage this calendar can change its settings or sharing.' : wanted === 'edit' ? 'This calendar is shared with you as view only.' : 'This calendar is not shared with you.');
  }
  return { ...calendar, level };
}

// The app theme's muted hues (web/src/theme.ts), so calendars read as one calm palette, not library defaults.
const COLORS = ['#2b5c9a', '#2a8383', '#3c7d52', '#c47426', '#9a4a78', '#6a5a96', '#3e5294', '#76903a', '#c4553b', '#b8861f'];

/** Everyone has one personal calendar; it is made the first time it is needed. */
export async function ensurePersonalCalendar(ctx: Ctx, userId: string = ctx.user.id, zone: string = ctx.agency.timezone): Promise<CalendarRow> {
  const find = () => query<CalendarRow>(`select * from o_calendar where agency_id = $1 and deleted_at is null and type = 'personal' and staff_id = $2 order by created_at limit 1`, [ctx.agency.id, userId]);
  const [existing] = await find();
  if (existing) return existing;
  const [person] = await query<{ name: string }>(`select u.name from membership m join "user" u on u.id = m.user_id where m.agency_id = $1 and m.user_id = $2`, [ctx.agency.id, userId]);
  if (!person) throw notFound('Person');
  const [{ count } = { count: 0 }] = await query<{ count: number }>(`select count(*)::int as count from o_calendar where agency_id = $1 and type = 'personal'`, [ctx.agency.id]);
  await createRecord(ctx, 'calendar', { name: person.name, type: 'personal', staff_id: userId, owner_id: userId, color: COLORS[count % COLORS.length], agency_access: 'details', is_primary: true, time_zone: zone, default_reminders: [{ minutes: 10, channel: 'in_app' }] }, { system: true });
  return (await find())[0]!;
}

/** Personal calendar ids of several people (only those that exist). */
export async function personalCalendarIds(agencyId: string, userIds: string[]): Promise<Map<string, string>> {
  if (!userIds.length) return new Map();
  const rows = await query<{ id: string; staff_id: string }>(`select id, staff_id from o_calendar where agency_id = $1 and deleted_at is null and type = 'personal' and staff_id = any($2::text[])`, [agencyId, userIds]);
  return new Map(rows.map((r) => [r.id, r.staff_id]));
}

/**
 * Scheduling over a warning is open to anyone who may edit the calendar until the platform's
 * permission list includes "scheduling.override_conflicts"; from then on that permission decides.
 */
export function canOverrideConflicts(ctx: Ctx): boolean {
  return permissionRegistered('scheduling.override_conflicts') ? ctx.can('scheduling.override_conflicts') : true;
}

/**
 * The same visibility rules as SQL, for the generic record routes (/api/o/calendar_event, lists,
 * search, totals, exports, direct links): a row is listed only when this person may see its
 * details. Entries they would see as "Busy" are left out there; the calendar screens show those.
 */
export function eventRowFilter(ctx: Ctx, param: (value: unknown) => string): string {
  const me = param(ctx.user.id);
  const team = ctx.membership.team_id ? param(ctx.membership.team_id) : null;
  const shareIs = (levels: string[] | null) => `exists (select 1 from jsonb_array_elements(case when jsonb_typeof(c.shares) = 'array' then c.shares else '[]'::jsonb end) s where (s->>'user_id' = ${me}${team ? ` or s->>'team_id' = ${team}` : ''})${levels ? ` and s->>'level' in (${levels.map((l) => `'${l}'`).join(', ')})` : ''})`;
  const view = ctx.can('calendar_event.view');
  const admin = wide(ctx) && ctx.can('calendar.delete');
  const scheduler = isScheduler(ctx);
  const edit = [
    `(c.type = 'personal' and c.staff_id = ${me})`,
    `(c.type <> 'personal' and (c.owner_id = ${me}${admin ? ' or true' : ''}))`,
    shareIs(['edit', 'manage']),
    ...(view ? [`(c.type <> 'holiday' and coalesce(c.agency_access, 'details') = 'edit')`] : []),
    ...(team ? [`(c.type = 'team' and c.team_id = ${team})`] : []),
  ].join(' or ');
  const details = [shareIs(['details']), ...(view ? [ctx.can('scheduling.view_others') ? `(c.type = 'holiday' or coalesce(c.agency_access, 'details') = 'details')` : `c.type = 'holiday'`] : []), ...(scheduler ? [`c.type <> 'external'`] : [])].join(' or ');
  const any = [shareIs(null), ...(view ? [`coalesce(c.agency_access, 'details') <> 'none'`] : [])].join(' or ');
  const involved = `t.organizer_id = ${me} or t.staff_id = ${me} or t.created_by = ${me} or (jsonb_typeof(t.attendees) = 'array' and t.attendees @> jsonb_build_array(jsonb_build_object('user_id', ${me}::text)))`;
  const open = ctx.can('dv.roster') ? 'true' : `coalesce(t.group_service, '') not in (${DV.map((s) => `'${s}'`).join(', ')})`;
  const known = mayKnowVisitors(ctx) ? 'true' : `not (t.booked_online is true and t.member_id is null)`;
  return `${open} and (${involved} or ${known} and exists (select 1 from o_calendar c where c.id = t.calendar_id and c.deleted_at is null and ((${edit}) or ((${details}) and coalesce(t.visibility, 'default') <> 'private') or ((${any}) and t.visibility = 'public'))))`;
}

/** Calendars this person can see at all, as SQL, for the generic record routes. */
export function calendarRowFilter(ctx: Ctx, param: (value: unknown) => string): string | null {
  if (wide(ctx) && (ctx.can('calendar.delete') || ctx.can('calendar_event.edit'))) return null;
  const me = param(ctx.user.id);
  const team = ctx.membership.team_id ? param(ctx.membership.team_id) : null;
  const parts = [`(t.type = 'personal' and t.staff_id = ${me})`, `t.owner_id = ${me}`,
    `exists (select 1 from jsonb_array_elements(case when jsonb_typeof(t.shares) = 'array' then t.shares else '[]'::jsonb end) s where s->>'user_id' = ${me}${team ? ` or s->>'team_id' = ${team}` : ''})`];
  if (ctx.can('calendar_event.view')) parts.push(`(t.type = 'holiday' or coalesce(t.agency_access, 'details') <> 'none')`);
  if (team) parts.push(`(t.type = 'team' and t.team_id = ${team})`);
  return parts.join(' or ');
}

// ----- Agency-wide scheduling settings (stored in agency.settings.scheduling) -----

export const STATUS_BASES = ['scheduled', 'confirmed', 'checked_in', 'in_session', 'completed', 'no_show'] as const;
export interface AgencyStatus { key: string; label: string; color: string | null; base: (typeof STATUS_BASES)[number]; active: boolean }
export interface SchedulingSettings {
  /** A cancellation this close to the start counts as late. Proposed default, not confirmed by the agency. */
  late_cancel_hours: number;
  time_off_needs_approval: boolean;
  follow_up_task_on_no_show: boolean;
  follow_up_task_on_late_cancel: boolean;
  /** Completed appointments without a signed note after this many days are listed as missing documentation. */
  missing_note_days: number;
  notify_member: { created: boolean; changed: boolean; cancelled: boolean };
  /** Reminders every member appointment gets unless the appointment says otherwise. */
  member_reminders: Reminder[];
  /** Wording by language code; "en" is the fallback. Merge fields: {first_name} {date} {time} {staff} {location} {agency} {link}. */
  /** Whether titles and details may leave the product (invitations to outside guests, published links, outside calendars).
   *  Off until an administrator records the agreement with the outside calendar provider that covers it. */
  outside_detail: { allowed: boolean; agreement: string | null; by: string | null; at: string | null };
  /** Statuses after which an appointment cannot be moved or deleted until its status is changed back. */
  locked_statuses: string[];
  /** Two bookings of one room at the same time: refused, or allowed with a reason. A room marked as shareable is never checked. */
  room_double_booking: 'block' | 'warn';
  /** Booking a member with staff who hold no current, verified license or certification on that date: say so, refuse, or do not check. */
  credential_rule: 'off' | 'warn' | 'block';
  /** Whether a note can be started with no appointment behind it. */
  note_without_appointment: boolean;
  /** The most people a class holds when the class itself sets no limit. 15 comes from a public procurement document and is not confirmed for this agency. */
  class_capacity: number;
  /** Hours after an invitation with no answer before it reads "No reply". */
  class_no_reply_hours: number;
  /** Offer "Directions" on the day route: opens the visit's address, without a name, in the phone's own map app. */
  map_links: boolean;
  /** Group sessions: a participant's charge waits until they signed in or their identity was checked. */
  participation_evidence_required: boolean;
  /** One review task when a member reaches this many missed or late-cancelled visits within the days. Empty: no task. */
  missed_alert_count: number | null; missed_alert_days: number | null;
  /** Fees staff may charge a member who can be billed. Never a Medi-Cal member. Empty: no fee. */
  no_show_fee: number | null; late_cancel_fee: number | null;
  /** The agency's own statuses. Each one stands on a fixed status, which decides the steps, the reports and the billing. */
  agency_statuses: AgencyStatus[];
  /** From which statuses a step may be taken, when the agency allows fewer than the product does. */
  status_rules: Record<string, string[]>;
  /** The first day of the week for people who have not chosen one. */
  week_start: 0 | 1 | 6;
  /** An appointment type's color as the entry's background, or as its text and border. */
  type_color_style: 'fill' | 'outline';
  /** Hours a waitlist offer stays open. Empty: until the time starts. */
  offer_expires_hours: number | null;
  /** Minutes between two readings of a subscribed calendar. Proposed default. */
  feed_refresh_minutes: number;
  /** How often changes are exchanged with a connected outside calendar. */
  sync_minutes: number;
  /** Ask members once, after a completed visit, how it went. */
  feedback_after_visit: boolean;
  /** Read contact details and coverage back to the member when the front desk checks them in. */
  check_in_details: boolean;
  /** What people without a scheduling role find when they search appointments: their own, their team's, or every calendar shared with them. */
  search_scope: 'own' | 'team' | 'agency';
  /** The hours members may be messaged in, unless a member set quiet hours of their own. Proposed default. */
  contact_from: string; contact_to: string;
  /** Settings still on SupportSync's proposed default (shown as "not confirmed" in Setup). */
  not_confirmed: string[];
}

/** Statuses an agency may choose to lock an appointment at. */
export const LOCKABLE = ['confirmed', 'checked_in', 'in_session', 'completed', 'no_show'];

const positive = (v: unknown): number | null => (typeof v === 'number' && v > 0 ? v : null);

/** The agency's own name for the status of an appointment, when it has one; it stands in place of the fixed one everywhere. */
export const ownStatus = (agency: Pick<AgencyRow, 'settings'>, key: unknown): string | null => (key ? schedulingSettings(agency).agency_statuses.find((s) => s.key === key)?.label ?? null : null);
export function schedulingSettings(agency: { settings: Record<string, unknown> }): SchedulingSettings {
  const saved = ((agency.settings ?? {}).scheduling ?? {}) as Partial<SchedulingSettings>;
  const defaults = { late_cancel_hours: 24, follow_up_task_on_no_show: true, follow_up_task_on_late_cancel: false, missing_note_days: 3, room_double_booking: 'block' as const, credential_rule: 'warn' as const, note_without_appointment: true, class_capacity: 15, class_no_reply_hours: 48, map_links: false };
  const notify = (saved.notify_member ?? {}) as Partial<SchedulingSettings['notify_member']>;
  return {
    // One setting for calendar and Staff: Staff settings, "Time off needs approval".
    time_off_needs_approval: workforceSettings(agency as Pick<AgencyRow, 'settings'>).timeOffNeedsApproval, ...defaults,
    ...Object.fromEntries(Object.entries(saved).filter(([k, v]) => k in defaults && v !== null && v !== undefined)),
    locked_statuses: Array.isArray(saved.locked_statuses) ? saved.locked_statuses.filter((s) => LOCKABLE.includes(s)) : ['checked_in', 'in_session', 'completed', 'no_show'],
    missed_alert_count: positive(saved.missed_alert_count), missed_alert_days: positive(saved.missed_alert_days), no_show_fee: positive(saved.no_show_fee), late_cancel_fee: positive(saved.late_cancel_fee),
    feedback_after_visit: saved.feedback_after_visit === true, check_in_details: saved.check_in_details !== false,
    week_start: saved.week_start === 1 || saved.week_start === 6 ? saved.week_start : 0, type_color_style: saved.type_color_style === 'outline' ? 'outline' : 'fill', offer_expires_hours: positive(saved.offer_expires_hours), feed_refresh_minutes: positive(saved.feed_refresh_minutes) ?? 30,
    search_scope: saved.search_scope === 'team' || saved.search_scope === 'agency' ? saved.search_scope : 'own', contact_from: saved.contact_from ?? '09:00', contact_to: saved.contact_to ?? '19:00',
    participation_evidence_required: saved.participation_evidence_required === true,
    agency_statuses: Array.isArray(saved.agency_statuses) ? saved.agency_statuses : [], status_rules: saved.status_rules && typeof saved.status_rules === 'object' ? saved.status_rules : {},
    notify_member: { created: notify.created === true, changed: notify.changed === true, cancelled: notify.cancelled === true },
    member_reminders: Array.isArray(saved.member_reminders) ? saved.member_reminders : [{ minutes: 1440, channel: 'sms', audience: 'member' }],
    sync_minutes: positive(saved.sync_minutes) ?? 2,
    outside_detail: (() => { const o = (saved.outside_detail ?? {}) as Partial<SchedulingSettings['outside_detail']>; const agreement = typeof o.agreement === 'string' && o.agreement.trim() ? o.agreement.trim() : null; return { allowed: o.allowed === true && Boolean(agreement), agreement, by: o.by ?? null, at: o.at ?? null }; })(),
    not_confirmed: ['late_cancel_hours', 'missing_note_days', 'contact_from', 'feed_refresh_minutes'].filter((k) => (saved as Record<string, unknown>)[k] === undefined || (saved as Record<string, unknown>)[k] === null),
  };
}

/** True only when the agency has recorded an agreement that lets titles and details leave the product. */
export const outsideDetailAllowed = (agency: { settings: Record<string, unknown> }) => schedulingSettings(agency).outside_detail.allowed;
/** What an entry is called wherever it leaves the product without that agreement: never a member, program or service name. */
export const neutralTitle = (row: { kind?: string | null }) => (row.kind === 'appointment' ? 'Appointment' : row.kind === 'out_of_office' ? 'Out of office' : 'Busy');

/** The title for anything that leaves the calendar: notifications, emails, outside calendars. A domestic violence group is never named there. */
export const titleOutside = (row: { kind?: string | null; title?: unknown; group_service?: unknown; sensitive_tags?: unknown }): string => (isDvService(row.group_service) || (row.sensitive_tags as string[] | null)?.length ? neutralTitle(row) : String(row.title ?? ''));

/** The title of an entry in a list that counts restricted ones too (time taken, services without a charge). */
export const titleFor = (row: Parameters<typeof titleOutside>[0] & { id?: unknown; member_id?: unknown }): string => (rowOpened(row) ? String(row.title ?? '') : neutralTitle(row));

/** The title in an email to staff. An entry about a person says only what kind it is: its title may hold a name, and a mailbox is outside the product. The link opens the rest. */
export const titleInEmail = (row: { kind?: string | null; title?: unknown; group_service?: unknown; member_id?: unknown; member_ids?: unknown[] | null; roster?: unknown[] | null; lead_id?: unknown }): string => (aboutPerson(row) ? (row.kind === 'appointment' ? 'Appointment' : 'Calendar entry') : titleOutside(row));
export const aboutPerson = (row: { kind?: string | null; member_id?: unknown; member_ids?: unknown[] | null; roster?: unknown[] | null; lead_id?: unknown }): boolean => row.kind === 'appointment' || Boolean(row.member_id) || Boolean(row.lead_id) || (row.member_ids ?? []).length > 0 || (row.roster ?? []).length > 0;

/** The address of the server itself, for a file or picture in an email. */
export const apiBaseUrl = () => env.BETTER_AUTH_URL.replace(/\/+$/, '').replace(/\/api\/auth$/, '');
export const publicBaseUrl = () => (process.env.PUBLIC_WEB_URL || process.env.WEB_ORIGINS?.split(',')[0]?.trim() || 'http://localhost:5183').replace(/\/$/, '');
