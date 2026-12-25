// Reading the calendar: events in a range with repeating entries expanded on the server,
// what each viewer may see of them, who is busy when, working hours, and conflict checks.
import { usesUnitsSql } from '../billing/authorization-units.js';
import { reachOf } from '../../platform/staff-roles.js';
import { mayNameProgram, programWordSql, RESTRICTED } from '../../platform/program-name.js';
import { ifMissing } from '../../lib/errors.js';
import { now } from '../../lib/clock.js';
import { count, shortName } from '../../lib/words.js';
import { computeUnits, isUnitRule, type UnitRule } from '../billing/units.js';
import { query } from '../../db/client.js';
import { openTags } from '../../db/scope.js';
import type { Ctx } from '../../lib/context.js';
import { visibleNames } from '../../platform/engine.js';
import { approvedTags, rowOpened } from '../../platform/sensitive.js';
import { calendarLevel, eventAccess, fromVisitor, loadCalendars, personalCalendarIds, schedulingSettings, type CalendarRow, type Level } from './access.js';
import { detectConflicts, merge, workingBlocks, type BusyEvent, type ConflictWarning, type DayOverrides, type HoursBlock, type Interval, type Schedule, type WorkingBlock, LONG_VISIT_HOURS } from './availability.js';
import type { Attendee, Reminder, RosterEntry } from './event-rules.js';
import { readableDay } from '../workforce/logic.js';
import { bookingWarnings } from '../billing/charge-rules.js';
import { isDvService } from '../programs/services-list.js';
import { expand } from './rrule.js';
import { addDays, daysBetween, fromLocal, localDate, localKey, parseDate, parseLocalKey, toLocal, weekdayOf } from './tz.js';
import { readsStaffPrivate } from '../../platform/engine.js';
import { calledNameSql } from '../../platform/member-name.js';

export interface EventRow {
  id: string; agency_id: string; owner_id: string | null; created_by: string | null; created_at: Date; updated_at: Date; deleted_at: Date | null; custom: Record<string, unknown>;
  title: string; kind: string; calendar_id: string; appointment_type_id: string | null; status: string;
  start_at: Date; end_at: Date; time_zone: string | null; all_day: boolean | null; start_date: string | null; end_date: string | null;
  location_type: string | null; site_id: string | null; room_id: string | null; resource_ids: string[] | null; member_id: string | null; member_ids: string[] | null;
  staff_id: string | null; organizer_id: string | null; attendees: Attendee[] | null; guest_permissions: { modify?: boolean; invite?: boolean; see_guests?: boolean } | null;
  visibility: string | null; show_as: string | null; color: string | null; reminders: Reminder[] | null; use_default_reminders: boolean | null;
  rrule: string | null; exdates: string[] | null; series_id: string | null; original_start: Date | null; series_until: Date | null; skip_holidays: boolean | null;
  is_group: boolean | null; capacity: number | null; roster: RosterEntry[] | null; approval_status: string | null; auto_decline: boolean | null;
  authorization_id: string | null; program_id: string | null; episode_id: string | null; note_id: string | null; confirm_token: string | null; ics_uid: string | null;
  lead_id: string | null;
  [field: string]: unknown;
}

export const INACTIVE_STATUSES = ['cancelled_by_member', 'cancelled_by_agency', 'rescheduled'];
export const TABLE = 'o_calendar_event';
export const tzOf = (row: Pick<EventRow, 'time_zone'>, fallback: string) => row.time_zone || fallback;

export interface Instance {
  row: EventRow;
  start: Date; end: Date;
  /** Occurrence key within its series ("YYYYMMDDTHHMMSS", original local start), or null for a one-off. */
  key: string | null;
  /** Id of the series this belongs to (the repeating entry), or null. */
  seriesId: string | null;
  /** True when this occurrence has its own stored row (it was changed on its own). */
  exception: boolean;
}

export const instanceId = (i: Instance) => (i.key && !i.exception ? `${i.row.id}_${i.key}` : i.row.id);

/** Splits "eventId_20270308T090000" into the stored id and the occurrence key. */
export function parseInstanceId(value: string): { id: string; occurrence: string | null } {
  const m = /^([0-9a-f-]{36})_(\d{8}T\d{6})$/i.exec(value);
  return m ? { id: m[1]!, occurrence: m[2]! } : { id: value, occurrence: null };
}

export interface RowFilter {
  calendarIds?: string[];
  /** Rows that involve any of these people, rooms/resources or members. */
  staffIds?: string[]; resourceIds?: string[]; memberIds?: string[];
  ids?: string[];
  where?: string; params?: unknown[];
  includeDeleted?: boolean;
  /** Also the entries of restricted cases. Only for what counts taken time, or shows them through `presentAll`, which says no more than time, staff and room. */
  tagged?: boolean;
}

/** Stored rows that could show up between two instants: one-off entries that overlap, and every series that has started and not ended. */
export async function loadRows(agencyId: string, from: Date, to: Date, filter: RowFilter = {}): Promise<EventRow[]> {
  if (filter.tagged) return openTags('calendar', () => loadRows(agencyId, from, to, { ...filter, tagged: false }));
  const params: unknown[] = [agencyId, from, to];
  const p = (value: unknown) => { params.push(value); return `$${params.length}`; };
  const where = ['t.agency_id = $1', `t.start_at < $3`, `((t.rrule is null and t.end_at > $2) or (t.rrule is not null and (t.series_until is null or t.series_until > $2)))`];
  if (!filter.includeDeleted) where.push('t.deleted_at is null');
  if (filter.calendarIds) where.push(`t.calendar_id = any(${p(filter.calendarIds)}::uuid[])`);
  if (filter.ids) where.push(`t.id = any(${p(filter.ids)}::uuid[])`);
  const parties: string[] = [];
  if (filter.staffIds?.length) {
    const staff = p(filter.staffIds);
    const personal = [...(await personalCalendarIds(agencyId, filter.staffIds)).keys()];
    parties.push(`t.staff_id = any(${staff}::text[])`, `exists (select 1 from jsonb_array_elements(case when jsonb_typeof(t.attendees) = 'array' then t.attendees else '[]'::jsonb end) a where a->>'user_id' = any(${staff}::text[]))`);
    if (personal.length) parties.push(`(t.staff_id is null and t.calendar_id = any(${p(personal)}::uuid[]))`);
  }
  if (filter.resourceIds?.length) {
    const r = p(filter.resourceIds);
    parties.push(`t.room_id = any(${r}::uuid[])`, `(jsonb_typeof(t.resource_ids) = 'array' and t.resource_ids ?| ${r}::text[])`);
  }
  if (filter.memberIds?.length) {
    const m = p(filter.memberIds);
    parties.push(`t.member_id = any(${m}::uuid[])`, `(jsonb_typeof(t.member_ids) = 'array' and t.member_ids ?| ${m}::text[])`,
      `exists (select 1 from jsonb_array_elements(case when jsonb_typeof(t.roster) = 'array' then t.roster else '[]'::jsonb end) r where r->>'member_id' = any(${m}::text[]) and r->>'status' = 'enrolled')`);
  }
  if (parties.length) where.push(`(${parties.join(' or ')})`);
  if (filter.where) {
    const offset = params.length;
    where.push(`(${filter.where.replace(/\$(\d+)/g, (_m, n: string) => `$${Number(n) + offset}`)})`);
    params.push(...(filter.params ?? []));
  }
  return query<EventRow>(`select t.* from ${TABLE} t where ${where.join(' and ')} order by t.start_at`, params);
}

export async function loadEventRow(agencyId: string, id: string, includeDeleted = false): Promise<EventRow | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const rows = await query<EventRow>(`select * from ${TABLE} where agency_id = $1 and id = $2 ${includeDeleted ? '' : 'and deleted_at is null'}`, [agencyId, id]);
  return rows[0] ?? null;
}
/** The same, also when it belongs to a restricted case that this person did not open: after a step they were allowed to take, or to show it through `presentAll`. Never to decide what they may do. */
export const freshRow = (agencyId: string, id: string, includeDeleted = false): Promise<EventRow | null> => openTags('calendar', () => loadEventRow(agencyId, id, includeDeleted));

export interface Holiday { id: string; name: string; date: string; closed: boolean; site_id: string | null }

/** Agency holidays as dated entries between two dates (inclusive). Yearly ones repeat on the same month and day. */
export async function holidaysBetween(agencyId: string, fromDate: string, toDate: string): Promise<Holiday[]> {
  const rows = await query<{ id: string; name: string; date: string; repeats_yearly: boolean | null; closed: boolean | null; site_id: string | null }>(
    `select id, name, date, repeats_yearly, closed, site_id from o_agency_holiday where agency_id = $1 and deleted_at is null and (repeats_yearly is true or (date >= $2::date and date <= $3::date))`, [agencyId, fromDate, toDate]);
  const out: Holiday[] = [];
  for (const row of rows) {
    const base = { id: row.id, name: row.name, closed: row.closed !== false, site_id: row.site_id };
    if (!row.repeats_yearly) { out.push({ ...base, date: row.date }); continue; }
    for (let year = Number(fromDate.slice(0, 4)); year <= Number(toDate.slice(0, 4)); year++) {
      const date = `${year}${row.date.slice(4)}`;
      if (date >= row.date && date >= fromDate && date <= toDate && !Number.isNaN(Date.parse(`${date}T00:00:00Z`)) && new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) === date) out.push({ ...base, date });
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

/** The key of the occurrence a stored exception replaces. */
export const overrideKey = (row: Pick<EventRow, 'original_start'>, seriesTz: string) => (row.original_start ? localKey(toLocal(row.original_start, seriesTz)) : null);

function occurrenceEnd(master: EventRow, start: Date, tz: string): Date {
  if (master.all_day && master.start_date && master.end_date) {
    const days = daysBetween(parseDate(master.start_date), parseDate(master.end_date)) + 1;
    return fromLocal({ ...addDays(toLocal(start, tz), days), h: 0, mi: 0, s: 0 }, tz);
  }
  return new Date(start.getTime() + (master.end_at.getTime() - master.start_at.getTime()));
}

export interface ExpandResult { instances: Instance[]; skippedHolidays: Array<{ series_id: string; date: string; holiday: string }> }

/**
 * Turns stored rows into what actually happens between two instants. Each repeating entry is
 * expanded in its own time zone; removed dates and occurrences that were changed on their own
 * (stored as separate rows that point back to the series) replace the generated ones.
 */
/** What a person answered or did on one date. A series keeps it on its first date, the date it happened to; every other date waits for its own. */
export const ONE_DATE = ['confirmation_status', 'confirmation_requested_at', 'confirmed_at', 'confirmed_via', 'contact_confirmed_at', 'contact_confirmed_by', 'checked_in_at', 'checked_in_by', 'started_at', 'completed_at', 'note_id', 'no_show_reason', 'location_start', 'location_end'] as const;
export const ANSWERED = ['confirmed', 'checked_in', 'in_session', 'completed', 'no_show'];
export const firstKey = (series: EventRow, agencyTz: string) => localKey(toLocal(series.start_at, tzOf(series, agencyTz)));
export function dayOfSeries(series: EventRow, key: string, agencyTz: string): EventRow {
  if (!series.rrule || key === firstKey(series, agencyTz)) return series;
  return { ...series, ...Object.fromEntries(ONE_DATE.map((k) => [k, null])), status: ANSWERED.includes(series.status) ? 'scheduled' : series.status };
}

export async function expandRows(agencyId: string, rows: EventRow[], from: Date, to: Date, agencyTz: string, options: { perSeriesLimit?: number } = {}): Promise<ExpandResult> {
  const masters = rows.filter((r) => r.rrule);
  const replaced = new Map<string, Set<string>>();
  if (masters.length) {
    const masterTz = new Map(masters.map((m) => [m.id, tzOf(m, agencyTz)]));
    // A date that was changed on its own never stands twice, whoever asks.
    const overrides = await openTags('calendar', () => query<{ series_id: string; original_start: Date }>(
      `select series_id, original_start from ${TABLE} where agency_id = $1 and deleted_at is null and series_id = any($2::uuid[]) and original_start is not null`, [agencyId, masters.map((m) => m.id)]));
    for (const o of overrides) {
      const key = localKey(toLocal(o.original_start, masterTz.get(o.series_id)!));
      if (!replaced.has(o.series_id)) replaced.set(o.series_id, new Set());
      replaced.get(o.series_id)!.add(key);
    }
  }
  const needHolidays = masters.some((m) => m.skip_holidays);
  const closed = new Map<string, string>();
  if (needHolidays) {
    for (const h of await holidaysBetween(agencyId, localDate(from.getTime() - 86_400_000, agencyTz), localDate(to.getTime() + 86_400_000, agencyTz))) if (h.closed && !h.site_id) closed.set(h.date, h.name);
  }
  const instances: Instance[] = [];
  const skippedHolidays: ExpandResult['skippedHolidays'] = [];
  for (const row of rows) {
    if (!row.rrule) {
      if (row.end_at > from && row.start_at < to) instances.push(asInstance(row));
      continue;
    }
    const tz = tzOf(row, agencyTz);
    const duration = row.end_at.getTime() - row.start_at.getTime();
    const excluded = new Set([...(row.exdates ?? []), ...(replaced.get(row.id) ?? [])]);
    let occurrences;
    try { occurrences = expand({ rrule: row.rrule, dtstart: toLocal(row.start_at, tz), tz, from: new Date(from.getTime() - duration - 86_400_000), to, exdates: excluded, limit: options.perSeriesLimit ?? 1500 }); } catch { continue; }
    for (const occ of occurrences) {
      const end = occurrenceEnd(row, occ.start, tz);
      if (end <= from || occ.start >= to) continue;
      if (row.skip_holidays) {
        const date = localKey(occ.local).slice(0, 8).replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3');
        if (closed.has(date)) { skippedHolidays.push({ series_id: row.id, date, holiday: closed.get(date)! }); continue; }
      }
      instances.push({ row: dayOfSeries(row, occ.key, agencyTz), start: occ.start, end, key: occ.key, seriesId: row.id, exception: false });
    }
  }
  instances.sort((a, b) => a.start.getTime() - b.start.getTime() || a.end.getTime() - b.end.getTime());
  return { instances, skippedHolidays };
}

/** One occurrence of a series by its key, or null when the series has no occurrence there. */
export function findOccurrence(master: EventRow, key: string, agencyTz: string): { start: Date; end: Date } | null {
  if (!master.rrule) return null;
  const tz = tzOf(master, agencyTz);
  const start = fromLocal(parseLocalKey(key), tz);
  const hit = expand({ rrule: master.rrule, dtstart: toLocal(master.start_at, tz), tz, from: start, to: new Date(start.getTime() + 1000), limit: 1 })[0];
  return hit && hit.key === key ? { start: hit.start, end: occurrenceEnd(master, hit.start, tz) } : null;
}

// ---------- What a viewer gets ----------

export interface Labels { users: Map<string, string>; members: Map<string, string>; phones: Map<string, string[]>; types: Map<string, { name: string; color: string | null }>; sites: Map<string, string>; resources: Map<string, string>; programs: Map<string, { name: string; tag: string | null }>; /** Leads that are organizations' inquiries. */ partnerLeads: Set<string> }

export async function loadLabels(agencyId: string, rows: EventRow[], extraUsers: string[] = []): Promise<Labels> {
  const users = new Set<string>(extraUsers); const members = new Set<string>(); const types = new Set<string>(); const sites = new Set<string>(); const resources = new Set<string>(); const programs = new Set<string>(); const leads = new Set<string>();
  for (const r of rows) {
    for (const u of [r.staff_id, r.organizer_id, r.created_by]) if (u) users.add(u);
    for (const a of r.attendees ?? []) { if (a.user_id) users.add(a.user_id); if (a.member_id) members.add(a.member_id); }
    if (r.member_id) members.add(r.member_id);
    for (const m of r.member_ids ?? []) members.add(m);
    for (const e of r.roster ?? []) members.add(e.member_id);
    if (r.appointment_type_id) types.add(r.appointment_type_id);
    if (r.site_id) sites.add(r.site_id);
    if (r.room_id) resources.add(r.room_id);
    for (const x of r.resource_ids ?? []) resources.add(x);
    if (r.program_id) programs.add(r.program_id);
    if (r.lead_id) leads.add(r.lead_id);
  }
  const uuids = (set: Set<string>) => [...set].filter((v) => /^[0-9a-f-]{36}$/i.test(v));
  const [u, m, t, s, r, p, l] = await Promise.all([
    users.size ? query<{ id: string; name: string }>(`select id, name from "user" where id = any($1::text[])`, [[...users]]) : [],
    members.size ? query<{ id: string; name: string; phone: string | null; phone_alt: string | null }>(`select id, ${calledNameSql('o_member')} as name, phone, phone_alt from o_member where agency_id = $1 and id = any($2::uuid[])`, [agencyId, uuids(members)]) : [],
    types.size ? query<{ id: string; name: string; color: string | null }>(`select id, name, color from o_appointment_type where agency_id = $1 and id = any($2::uuid[])`, [agencyId, uuids(types)]) : [],
    sites.size ? query<{ id: string; name: string }>(`select id, name from o_site where agency_id = $1 and id = any($2::uuid[])`, [agencyId, uuids(sites)]) : [],
    resources.size ? query<{ id: string; name: string }>(`select id, name from o_schedule_resource where agency_id = $1 and id = any($2::uuid[])`, [agencyId, uuids(resources)]) : [],
    programs.size ? query<{ id: string; name: string; tag: string | null }>(`select id, name, record_tag as tag from o_program where agency_id = $1 and id = any($2::uuid[])`, [agencyId, uuids(programs)]) : [],
    leads.size ? query<{ id: string }>(`select id from o_lead where agency_id = $1 and id = any($2::uuid[]) and type = 'partner'`, [agencyId, uuids(leads)]) : [],
  ]);
  return {
    users: new Map(u.map((x) => [x.id, x.name])), members: new Map(m.map((x) => [x.id, x.name])), phones: new Map(m.map((x) => [x.id, [x.phone, x.phone_alt].filter((v): v is string => Boolean(v))])), types: new Map(t.map((x) => [x.id, { name: x.name, color: x.color }])),
    sites: new Map(s.map((x) => [x.id, x.name])), resources: new Map(r.map((x) => [x.id, x.name])), programs: new Map(p.map((x) => [x.id, { name: x.name, tag: x.tag }])), partnerLeads: new Set(l.map((x) => x.id)),
  };
}

const HIDDEN_FIELDS = ['location_start', 'location_end', 'agency_id', 'custom', 'deleted_at', 'external_etag', 'series_until'];

/** The JSON for one event as one viewer may see it. Returns null when they may not see it at all. */
export function presentInstance(ctx: Ctx, instance: Instance, level: Level, labels: Labels, calendar?: CalendarRow, hiddenMembers?: Set<string>, supervised?: Set<string>, approved: readonly string[] = []): Record<string, unknown> | null {
  const { row } = instance;
  let access = eventAccess(ctx, level, row);
  if (access.see === 'none') return null;
  // Sharing a calendar never shows a member's appointment to someone whose role and caseload would not let them see that
  // member: to them the time is simply taken.
  const memberIds = [...new Set([...(row.member_id ? [row.member_id] : []), ...(row.member_ids ?? []), ...(row.roster ?? []).map((e) => e.member_id)])];
  if (access.see === 'details' && !access.involved && memberIds.length && (!ctx.can('member.view') || memberIds.some((id) => hiddenMembers?.has(id)))) access = { ...access, see: 'busy', edit: false };
  // Somebody who asked for help is closed the same way before they are a member.
  if (access.see === 'details' && !access.involved && row.lead_id && !ctx.can('member.view') && !labels.partnerLeads.has(row.lead_id)) access = { ...access, see: 'busy', edit: false };
  const base = {
    id: row.id, instance_id: instanceId(instance), series_id: instance.seriesId, occurrence: instance.exception ? null : instance.key,
    is_recurring: Boolean(instance.seriesId), is_exception: instance.exception,
    calendar_id: row.calendar_id, start_at: instance.start.toISOString(), end_at: instance.end.toISOString(), all_day: row.all_day === true,
    start_date: row.all_day ? localDate(instance.start, row.time_zone ?? ctx.agency.timezone) : null,
    end_date: row.all_day ? localDate(instance.end.getTime() - 1, row.time_zone ?? ctx.agency.timezone) : null,
    time_zone: row.time_zone, show_as: row.show_as ?? 'busy', staff_id: row.staff_id,
  };
  // An entry of a restricted case or program: its time, staff and room, so that the day is right and nothing is booked twice. Who it is with and what for stays closed until it is
  // opened with a reason. Somebody approved who is on it learns which record to open.
  if (!rowOpened(row)) {
    const mine = access.involved && ((row.sensitive_tags as string[] | null) ?? []).every((t) => approved.includes(t)); const visit = row.kind === 'appointment';
    return { ...base, kind: 'busy', title: access.see === 'busy' ? 'Busy' : visit ? 'Restricted appointment' : 'Restricted entry', status: INACTIVE_STATUSES.includes(row.status) ? 'cancelled' : 'scheduled', access: 'busy', can_edit: false, restricted: true,
      ...(access.see === 'details' ? { room_id: row.room_id, resource_ids: row.resource_ids ?? [] } : {}), ...(mine ? { open_with: row.member_id ? { member_id: row.member_id } : { object: 'calendar_event', record_id: row.id } } : {}),
      _labels: { staff_id: row.staff_id ? labels.users.get(row.staff_id) ?? null : null, ...(access.see === 'details' ? { room_id: row.room_id ? labels.resources.get(row.room_id) ?? null : null } : {}), ...(mine && row.member_id ? { member_id: labels.members.get(row.member_id) ?? null } : {}) } };
  }
  if (access.see === 'busy') {
    return { ...base, kind: row.kind === 'out_of_office' ? 'out_of_office' : 'busy', title: row.kind === 'out_of_office' ? 'Out of office' : row.external_source ? 'Busy (outside calendar)' : 'Busy', status: INACTIVE_STATUSES.includes(row.status) ? 'cancelled' : 'scheduled', access: 'busy', can_edit: false,
      _labels: { staff_id: row.staff_id ? labels.users.get(row.staff_id) ?? null : null } };
  }
  const out: Record<string, unknown> = { ...row, ...(row.custom ?? {}), ...base }; const programOf = row.program_id ? labels.programs.get(row.program_id) : undefined;
  for (const key of HIDDEN_FIELDS) delete out[key];
  // Why somebody is off is for them, their supervisor and who manages staff or pay. Everyone else reads that they are off.
  if (row.time_off_type && row.staff_id !== ctx.user.id && !readsStaffPrivate(ctx) && !supervised?.has(String(row.staff_id))) out.time_off_type = null;
  if (!access.edit) delete out.confirm_token;
  const seeMembers = ctx.can('member.view') || access.involved;
  const seeGuests = access.edit || access.involved || row.guest_permissions?.see_guests !== false;
  if (!seeGuests) out.attendees = (row.attendees ?? []).filter((a) => a.user_id === ctx.user.id);
  const type = row.appointment_type_id ? labels.types.get(row.appointment_type_id) : undefined;
  out.color = row.color ?? type?.color ?? null;
  out.version = row.updated_at.toISOString();
  out.access = 'details';
  out.can_edit = access.edit;
  // Whether the agency's rule holds this appointment where it is until its status changes.
  out.locked = row.kind === 'appointment' && schedulingSettings(ctx.agency).locked_statuses.includes(String(row.status));
  out.calendar_color = calendar?.color ?? null;
  const memberName = (id: string) => (seeMembers ? labels.members.get(id) ?? null : null);
  out._labels = {
    staff_id: row.staff_id ? labels.users.get(row.staff_id) ?? null : null, organizer_id: row.organizer_id ? labels.users.get(row.organizer_id) ?? null : null,
    member_id: row.member_id ? memberName(row.member_id) : null, member_phones: row.member_id && seeMembers && ctx.can('member.view') ? labels.phones.get(row.member_id) ?? [] : [], appointment_type_id: type?.name ?? null, site_id: row.site_id ? labels.sites.get(row.site_id) ?? null : null,
    room_id: row.room_id ? labels.resources.get(row.room_id) ?? null : null, program_id: programOf ? mayNameProgram(programOf.tag, memberIds) ? programOf.name : RESTRICTED : null, calendar_id: calendar?.name ?? null,
    resources: Object.fromEntries((row.resource_ids ?? []).map((id) => [id, labels.resources.get(id) ?? null])),
    members: Object.fromEntries([...(row.member_ids ?? []), ...(row.roster ?? []).map((e) => e.member_id)].map((id) => [id, memberName(id)])),
    users: Object.fromEntries((row.attendees ?? []).filter((a) => a.user_id).map((a) => [a.user_id!, labels.users.get(a.user_id!) ?? null])),
  };
  return out;
}

/** The members on these entries that this person's role and caseload do not let them see. */
export async function hiddenMembersFor(ctx: Ctx, rows: EventRow[]): Promise<Set<string>> {
  const ids = [...new Set(rows.flatMap((r) => [...(r.member_id ? [r.member_id] : []), ...(r.member_ids ?? []), ...(r.roster ?? []).map((e) => e.member_id)]))];
  if (!ids.length || reachOf(ctx, 'member') === 'all') return new Set();
  const { visibleIds } = await import('../../platform/engine.js');
  const seen = await visibleIds(ctx, 'member', ids);
  return new Set(ids.filter((id) => !seen.has(id)));
}

/** Presents instances for a viewer, working out each calendar's sharing level once. */
export async function presentAll(ctx: Ctx, instances: Instance[]): Promise<Array<Record<string, unknown>>> {
  if (!instances.length) return [];
  const rows = [...new Set(instances.map((i) => i.row))];
  const calendars = new Map((await loadCalendars(ctx.agency.id, [...new Set(rows.map((r) => r.calendar_id))])).map((c) => [c.id, c]));
  const labels = await loadLabels(ctx.agency.id, rows);
  const hidden = await hiddenMembersFor(ctx, rows); const off = rows.filter((r) => r.time_off_type).map((r) => r.staff_id);
  const supervised = new Set(off.length ? (await query<{ user_id: string }>(`select user_id from staff_account where agency_id = $1 and supervisor_user_id = $2 and user_id = any($3::text[])`, [ctx.agency.id, ctx.user.id, off])).map((r) => r.user_id) : []);
  const approved = rows.some((r) => !rowOpened(r)) ? await approvedTags(ctx) : [];
  const out: Array<Record<string, unknown>> = [];
  for (const instance of instances) {
    const calendar = calendars.get(instance.row.calendar_id);
    const presented = presentInstance(ctx, instance, calendar ? calendarLevel(ctx, calendar) : 'none', labels, calendar, hidden, supervised, approved);
    if (presented) out.push(presented);
  }
  return out;
}

/** A stored row as it stands (a one-off, a changed occurrence, or a series shown at its first date). */
export function asInstance(row: EventRow): Instance {
  const exception = Boolean(row.series_id && row.original_start);
  return { row, start: row.start_at, end: row.end_at, key: null, seriesId: exception ? row.series_id : row.rrule ? row.id : null, exception };
}

// ---------- Busy time ----------

/** Time off blocks bookings once it is approved. A sick day blocks at once: nobody is in, whatever the decision. */
const waits = (row: EventRow) => row.kind === 'out_of_office' && (row.approval_status === 'declined' || (row.approval_status === 'pending' && row.time_off_type !== 'sick'));
const takesTime = (row: EventRow) =>
  (row.show_as ?? 'busy') !== 'free' && !INACTIVE_STATUSES.includes(row.status) && !waits(row);

export interface Parties { staffIds?: string[]; resourceIds?: string[]; memberIds?: string[] }

/** Everything that takes up the time of the given people, rooms or members between two instants. */
export async function busyFor(agencyId: string, agencyTz: string, parties: Parties, from: Date, to: Date, options: { excludeIds?: string[]; excludeSeriesId?: string | null } = {}): Promise<BusyEvent[]> {
  if (!parties.staffIds?.length && !parties.resourceIds?.length && !parties.memberIds?.length) return [];
  const rows = (await loadRows(agencyId, from, to, { ...parties, tagged: true })).filter((r) => takesTime(r) && !options.excludeIds?.includes(r.id) && !(options.excludeSeriesId && (r.id === options.excludeSeriesId || r.series_id === options.excludeSeriesId)));
  const personal = await personalCalendarIds(agencyId, parties.staffIds ?? []);
  const typeIds = [...new Set(rows.map((r) => r.appointment_type_id).filter((x): x is string => Boolean(x)))];
  const buffers = new Map((typeIds.length ? await query<{ id: string; buffer_before: number | null; buffer_after: number | null }>(`select id, buffer_before, buffer_after from o_appointment_type where agency_id = $1 and id = any($2::uuid[])`, [agencyId, typeIds]) : []).map((t) => [t.id, t]));
  const { instances } = await expandRows(agencyId, rows, from, to, agencyTz);
  return instances.map((i) => {
    const r = i.row;
    const staff = new Set<string>();
    if (r.staff_id) staff.add(r.staff_id); else if (personal.has(r.calendar_id)) staff.add(personal.get(r.calendar_id)!);
    for (const a of r.attendees ?? []) if (a.user_id && a.rsvp !== 'no') staff.add(a.user_id);
    const buffer = r.appointment_type_id ? buffers.get(r.appointment_type_id) : undefined;
    return {
      id: i.exception || !i.key ? r.id : `${r.id}_${i.key}`, title: rowOpened(r) ? r.title : r.kind === 'appointment' ? 'Appointment' : 'Busy', start: i.start.getTime() - Number(r.travel_minutes_before ?? 0) * 60000, end: i.end.getTime() + Number(r.travel_minutes_after ?? 0) * 60000,
      staff_ids: [...staff], resource_ids: [...new Set([...(r.room_id ? [r.room_id] : []), ...(r.resource_ids ?? [])])],
      member_ids: [...new Set([...(r.member_id ? [r.member_id] : []), ...(r.member_ids ?? []), ...(r.roster ?? []).filter((e) => e.status === 'enrolled').map((e) => e.member_id)])],
      kind: r.kind, buffer_before_min: Number(buffer?.buffer_before ?? 0), buffer_after_min: Number(buffer?.buffer_after ?? 0),
      guard: { restricted: !rowOpened(r), private: r.visibility === 'private' || isDvService(r.group_service), outside: Boolean(r.external_source), hasMember: Boolean(r.member_id) || (r.member_ids ?? []).length > 0 || fromVisitor(r), lead: r.lead_id ?? null,
        owners: [...new Set([r.organizer_id, r.staff_id, r.created_by, personal.get(r.calendar_id), ...(r.attendees ?? []).map((a) => a.user_id)].filter((x): x is string => Boolean(x)))] },
    };
  });
}

const fits = (n: number) => (n ? `${n === 1 ? '1 visit' : `${n} visits`} of this length still ${n === 1 ? 'fits' : 'fit'}.` : 'No visit of this length fits.');
const noticeText = (minutes: number) => (minutes % 1440 === 0 ? `${minutes / 1440} ${minutes === 1440 ? 'day’s' : 'days’'}` : minutes % 60 === 0 ? `${minutes / 60} ${minutes === 60 ? 'hour’s' : 'hours’'}` : `${minutes} minutes’`);

// ---------- Working hours ----------

export interface StaffSchedule { schedules: Array<Schedule & { max_per_day: number | null; max_per_week: number | null }>; overrides: DayOverrides }

export async function loadSchedules(agencyId: string, staffIds: string[], agencyTz: string, fromDate?: string, toDate?: string): Promise<Map<string, StaffSchedule>> {
  const out = new Map<string, StaffSchedule>(staffIds.map((id) => [id, { schedules: [], overrides: {} }]));
  if (!staffIds.length) return out;
  const rows = await query<{ staff_id: string; hours: Record<string, HoursBlock[]> | null; time_zone: string | null; effective_from: string | null; effective_to: string | null; max_per_day: number | null; max_per_week: number | null }>(
    `select staff_id, hours, time_zone, effective_from, effective_to, max_per_day, max_per_week from o_staff_availability
      where agency_id = $1 and deleted_at is null and coalesce(is_template, false) = false and coalesce(status, 'active') = 'active' and staff_id = any($2::text[]) order by created_at`, [agencyId, staffIds]);
  for (const r of rows) out.get(r.staff_id)?.schedules.push({ hours: r.hours ?? {}, time_zone: r.time_zone || agencyTz, effective_from: r.effective_from, effective_to: r.effective_to, max_per_day: r.max_per_day, max_per_week: r.max_per_week });
  const overrides = await query<{ staff_id: string; date: string; blocks: HoursBlock[] | null }>(
    `select staff_id, date, blocks from o_availability_override where agency_id = $1 and deleted_at is null and staff_id = any($2::text[]) ${fromDate ? 'and date >= $3::date and date <= $4::date' : ''}`,
    fromDate ? [agencyId, staffIds, fromDate, toDate] : [agencyId, staffIds]);
  for (const o of overrides) { const s = out.get(o.staff_id); if (s) s.overrides[o.date] = o.blocks ?? []; }
  return out;
}

/** Working time per person between two instants. Null means the person has no working hours set (treated as always available). */
export async function workingFor(agencyId: string, staffIds: string[], from: Date, to: Date, agencyTz: string): Promise<Record<string, WorkingBlock[] | null>> {
  const schedules = await loadSchedules(agencyId, staffIds, agencyTz, localDate(from.getTime() - 2 * 86_400_000, agencyTz), localDate(to.getTime() + 2 * 86_400_000, agencyTz));
  const out: Record<string, WorkingBlock[] | null> = {};
  for (const id of staffIds) {
    const s = schedules.get(id)!;
    out[id] = s.schedules.length || Object.keys(s.overrides).length ? workingBlocks(s.schedules, s.overrides, from.getTime(), to.getTime(), agencyTz) : null;
  }
  return out;
}

// ---------- Conflicts ----------

export interface Candidate {
  id?: string | null; seriesId?: string | null; /** The series whose visits in these days give way to the dates asked about. */ replaces?: { id: string; from: Date; to: Date | null };
  start: Date; end: Date; all_day?: boolean; kind: string; show_as?: string | null;
  staff_ids: string[]; resource_ids: string[]; member_ids: string[];
  appointment_type_id?: string | null; authorization_id?: string | null; occurrence?: string | null;
  program_id?: string | null; site_id?: string | null; room_id?: string | null; service_code?: string | null; travel_minutes_before?: number; travel_minutes_after?: number; location_type?: string | null;
}

export function partiesOf(row: Pick<EventRow, 'staff_id' | 'attendees' | 'room_id' | 'resource_ids' | 'member_id' | 'member_ids' | 'roster'>): { staff_ids: string[]; resource_ids: string[]; member_ids: string[] } {
  return {
    staff_ids: [...new Set([...(row.staff_id ? [row.staff_id] : []), ...(row.attendees ?? []).filter((a) => a.user_id && !a.optional && a.rsvp !== 'no').map((a) => a.user_id!)])],
    resource_ids: [...new Set([...(row.room_id ? [row.room_id] : []), ...(row.resource_ids ?? [])])],
    member_ids: [...new Set([...(row.member_id ? [row.member_id] : []), ...(row.member_ids ?? []), ...(row.roster ?? []).filter((e) => e.status === 'enrolled').map((e) => e.member_id)])],
  };
}

/** Whoever books for the same person, room or member waits here for the one before, whichever page, link or offer it comes from, so that the second one sees the first. It holds until the changes around it are kept. */
export async function oneBookingAtATime(agencyId: string, ids: string[]): Promise<void> { for (const id of [...new Set(ids)].sort()) await query(`select pg_advisory_xact_lock(hashtext($1))`, [`staff:${agencyId}:${id}`]); }

/** What the record of a member says about this day: a slip in the date or the member is noticed before somebody drives there. Only for whoever may open the member. */
async function memberOnDay(agencyId: string, memberId: string, name: string, day: string, today: string, /** What this booking has: an authorization of its own, and the consent a visit by phone or video needs. */ booking: { authorized: boolean; remote: 'telehealth_video' | 'telehealth_audio' | null }): Promise<string[]> {
  const [m] = await query<{ status: string | null; died: string | null }>(`select status, date_of_death::text as died from o_member where agency_id = $1 and id = $2`, [agencyId, memberId]);
  if (m?.status === 'deceased' || (m?.died && m.died < day)) return [`${name} died${m.died ? ` on ${readableDay(m.died)}` : ''}.`];
  const out: string[] = []; const covers = await query<{ from: string | null; to: string | null }>(`select effective_date::text as from, end_date::text as to from o_coverage where agency_id = $1 and member_id = $2 and deleted_at is null and (coalesce(status, 'active') = 'active' or end_date is not null)`, [agencyId, memberId]);
  const last = covers.map((c) => c.to ?? '9999').sort().at(-1); if (last && last < day) out.push(`The coverage of ${name} ${last < today ? 'ended' : 'ends'} on ${readableDay(last)}.`);
  // The same for what was approved (R-2967): with no authorization linked, the last one has run out before this day and nothing later is on file.
  if (!booking.authorized) {
    const [auth] = await query<{ last: string | null }>(`select case when bool_or(end_date is null) then null else max(end_date)::text end as last from o_authorization where agency_id = $1 and member_id = $2 and deleted_at is null and status in ('approved', 'partial') and coalesce(type, 'initial') <> 'outreach'`, [agencyId, memberId]);
    if (auth?.last && auth.last < day) out.push(`The authorization of ${name} ${auth.last < today ? 'ended' : 'ends'} on ${readableDay(auth.last)}, and no renewal is on file.`);
  }
  // And for the consent to visits by video or phone (R-2961): in force today, over by the day of the visit.
  if (booking.remote && day > today) {
    const { consentInForce } = await import('../clinical/consents.js');
    if ((await consentInForce(agencyId, memberId, booking.remote, today)) && !(await consentInForce(agencyId, memberId, booking.remote, day))) out.push(`The consent of ${name} to visits by ${booking.remote === 'telehealth_video' ? 'video' : 'phone'} ends before this day.`);
  }
  // A stay with a tag stays hidden here; the others say no place, because the visit may be meant for it.
  const [stay] = await query<{ since: string }>(`select admit_date::text as since from o_transition_event where agency_id = $1 and member_id = $2 and deleted_at is null and admit_date <= $3::date and closed_on is null and (discharge_date is null or discharge_date > $3::date)
    union all select booked_on::text from o_custody_stay where agency_id = $1 and member_id = $2 and deleted_at is null and booked_on <= $3::date and (released_on is null or released_on > $3::date) limit 1`, [agencyId, memberId, day]);
  if (stay) out.push(`${name} has a stay on file since ${readableDay(stay.since)} without a release or discharge before this day. Check the place of the visit.`);
  return out;
}

/** Warnings for putting something at a time: double bookings, outside working hours, time off, holidays, limits and authorization problems. */
export async function conflictsFor(ctx: Ctx, candidates: Candidate[]): Promise<ConflictWarning[]> {
  const list = candidates.filter((c) => (c.kind === 'appointment' || c.kind === 'event') && (c.show_as ?? 'busy') !== 'free');
  if (!list.length) return [];
  const agencyId = ctx.agency.id;
  const tz = ctx.agency.timezone;
  const rules = schedulingSettings(ctx.agency);
  const from = new Date(Math.min(...list.map((c) => c.start.getTime())) - 4 * 3_600_000);
  const to = new Date(Math.max(...list.map((c) => c.end.getTime())) + 4 * 3_600_000);
  const staffIds = [...new Set(list.flatMap((c) => c.staff_ids))];
  const allResources = [...new Set(list.flatMap((c) => c.resource_ids))];
  const memberIds = [...new Set(list.flatMap((c) => c.member_ids))];
  const shareable = new Set((allResources.length ? await query<{ id: string }>(`select id from o_schedule_resource where agency_id = $1 and id = any($2::uuid[]) and allow_double_booking is true`, [agencyId, allResources]) : []).map((r) => r.id));
  const resourceIds = allResources.filter((id) => !shareable.has(id));
  const first = list[0]!;
  const others = await busyFor(agencyId, tz, { staffIds, resourceIds, memberIds }, from, to, { excludeIds: first.id ? [first.id] : [], excludeSeriesId: first.seriesId ?? null });
  // A conflict message names the other entry only to the people on it. Anyone else learns that the time is taken, not what by:
  // an entry read in from an outside calendar is "Busy (outside calendar)", a private one "Busy", a member's appointment "Appointment".
  // Only somebody who may open the member learns whose appointment it is.
  const open = await visibleNames(ctx, 'member', [...new Set([...memberIds, ...others.flatMap((o) => o.member_ids)])]);
  const leads = ctx.can('member.view') ? [] : others.flatMap((o) => (o.guard?.lead ? [o.guard.lead] : []));
  const partners = new Set((leads.length ? await query<{ id: string }>(`select id from o_lead where agency_id = $1 and id = any($2::uuid[]) and type = 'partner'`, [agencyId, leads]) : []).map((r) => r.id));
  for (const other of others) {
    const g = other.guard;
    if (!g || g.owners.includes(ctx.user.id)) continue;
    if (g.outside) other.title = 'Busy (outside calendar)';
    else if (g.private) other.title = 'Busy';
    else if (g.lead && !ctx.can('member.view') && !partners.has(g.lead)) other.title = 'Appointment';
    else if ((g.hasMember || other.member_ids.length) && !(other.member_ids.length && other.member_ids.every((id) => open.has(id)))) other.title = 'Appointment';
  }
  // Whoever may open the member reads whose visit is in the way: "Walter G. · Phone check-in".
  for (const other of others) {
    const g = other.guard; const member = other.member_ids.length === 1 ? open.get(other.member_ids[0]!) : undefined;
    if (member && !g?.restricted && !(g?.private && !g.owners.includes(ctx.user.id)) && !other.title.includes(shortName(member).split(' ')[0]!)) other.title = `${shortName(member)} · ${other.title}`;
  }
  const working = await workingFor(agencyId, staffIds, from, to, tz);
  const schedules = await loadSchedules(agencyId, staffIds, tz);
  // A limit per day or week counts the whole day and the whole week (Sunday to Saturday), not only what is near this time.
  const counted = staffIds.filter((id) => schedules.get(id)?.schedules.some((s) => s.max_per_day || s.max_per_week)); const weekOf = (at: Date) => { const d = parseDate(localDate(at, tz)); return fromLocal(addDays(d, -weekdayOf(d.y, d.m, d.d)), tz).getTime(); };
  const weekly = counted.length && list.some((c) => c.kind === 'appointment')
    ? (await busyFor(agencyId, tz, { staffIds: counted }, new Date(Math.min(...list.map((c) => weekOf(c.start)))), new Date(Math.max(...list.map((c) => weekOf(c.start))) + 7 * 86_400_000), { excludeIds: first.id ? [first.id] : [], excludeSeriesId: first.seriesId ?? null })).filter((o) => o.kind === 'appointment') : [];
  const holidays = (await holidaysBetween(agencyId, localDate(from, tz), localDate(to, tz))).filter((h) => h.closed);
  const names: Record<string, string> = {};
  for (const [id, name] of (await loadLabels(agencyId, [], staffIds)).users) names[id] = name;
  if (resourceIds.length) for (const r of await query<{ id: string; name: string }>(`select id, name from o_schedule_resource where agency_id = $1 and id = any($2::uuid[])`, [agencyId, resourceIds])) names[r.id] = r.name;
  // "Marcus Bell" in a sentence, not "Bell, Marcus".
  for (const id of memberIds) if (open.has(id)) names[id] = open.get(id)!.split(', ').reverse().join(' ');

  const typeId = first.appointment_type_id ?? null;
  const [type] = typeId ? await query<{ name: string; buffer_before: number | null; buffer_after: number | null; min_notice_minutes: number | null; requires_authorization: boolean | null; allowed_staff: string[] | null; allowed_programs: string[] | null; allowed_sites: string[] | null; allowed_rooms: string[] | null; required_credentials: string[] | null; service_code: string | null; max_advance_days: number | null }>(
    `select name, buffer_before, buffer_after, min_notice_minutes, max_advance_days, requires_authorization, allowed_staff, allowed_programs, allowed_sites, allowed_rooms, required_credentials, service_code from o_appointment_type where agency_id = $1 and id = $2`, [agencyId, typeId]) : [];
  const [auth] = first.authorization_id ? await query<{ status: string | null; start_date: string | null; end_date: string | null; units_authorized: number | null; units_used: number | null; service_code: string | null; max_per_day: number | null; max_per_week: number | null; max_per_month: number | null }>(
    `select status, start_date, end_date, units_authorized, units_used, service_code, max_per_day::float as max_per_day, max_per_week::float as max_per_week, max_per_month::float as max_per_month from o_authorization where agency_id = $1 and id = $2 and deleted_at is null`, [agencyId, first.authorization_id]) : [];
  // Units count what is already used and what is already booked against the authorization, so it
  // cannot be overbooked. A visit's units follow the service code's unit rule (one per visit when none is set).
  let unitBudget: { rule: UnitRule; committed: number; booked: number; byDay: Map<string, number> } | null = null;
  const capped = Boolean(auth && [auth.max_per_day, auth.max_per_week, auth.max_per_month].some((x) => x !== null));
  if (auth && (auth.units_authorized !== null || capped)) unitBudget = await unitsBooked(agencyId, first.authorization_id!, auth, first.service_code ?? null, list.map((c) => c.id).filter((id) => Boolean(id) && id !== first.replaces?.id) as string[], tz, first.replaces);

  const out: ConflictWarning[] = [];
  // A colleague who can't open the member would find no address, phone or coverage on the day. It is asked about, never refused: the booking may be what comes first.
  const { opensRecord } = await import('../../platform/opens.js'); const asked = new Set<string>();
  for (const c of list.filter((x) => x.kind === 'appointment')) for (const staff of c.staff_ids) for (const member of c.member_ids) {
    if (staff === ctx.user.id || asked.has(`${staff}:${member}`)) continue; asked.add(`${staff}:${member}`);
    if (!(await opensRecord(agencyId, staff, 'member', member))) out.push({ code: 'cannot_open', ask: true, subject_id: staff, subject_name: names[staff], message: `${names[staff] ?? 'This person'} can’t open this member. Add them to the care team on the member’s page, or choose somebody else.` });
  }
  const said = new Set<string>();
  for (const c of list.filter((x) => x.kind === 'appointment' && !x.id)) for (const member of c.member_ids.length <= 3 ? c.member_ids : []) if (open.has(member)) for (const message of await memberOnDay(agencyId, member, names[member] ?? 'The member', localDate(c.start, tz), localDate(now(), tz), { authorized: Boolean(c.authorization_id), remote: c.location_type === 'telehealth' ? 'telehealth_video' : c.location_type === 'phone' ? 'telehealth_audio' : null })) {
    if (said.has(message)) continue; said.add(message); out.push({ code: 'member_record', ask: true, subject_id: member, subject_name: names[member], message, ...(c.occurrence ? { occurrence: c.occurrence } : {}) });
  }
  // Working-hours blocks kept for certain appointment types, programs or health plans: names for the messages, and the
  // member's own plan (their active primary coverage on the day).
  const limited = Object.values(working).flatMap((blocks) => blocks ?? []).filter((b) => b.block.appointment_type_ids?.length || b.block.program_ids?.length || b.block.payer_ids?.length);
  const labelOf = new Map<string, string>();
  let memberPayer: { id: string; name: string } | null = null;
  if (limited.length) {
    const typeIds = [...new Set(limited.flatMap((b) => b.block.appointment_type_ids ?? []))]; const programIds = [...new Set(limited.flatMap((b) => b.block.program_ids ?? []))]; const payerIds = [...new Set(limited.flatMap((b) => b.block.payer_ids ?? []))];
    const uuids = (ids: string[]) => ids.filter((id) => /^[0-9a-f-]{36}$/i.test(id));
    if (uuids(typeIds).length) for (const r of await query<{ id: string; name: string }>(`select id, name from o_appointment_type where agency_id = $1 and id = any($2::uuid[])`, [agencyId, uuids(typeIds)])) labelOf.set(r.id, r.name);
    if (uuids(programIds).length) for (const r of await query<{ id: string; name: string }>(`select p.id, ${programWordSql('p', 'another kind')} as name from o_program p where p.agency_id = $1 and p.id = any($2::uuid[])`, [agencyId, uuids(programIds)])) labelOf.set(r.id, r.name);
    if (uuids(payerIds).length) for (const r of await query<{ id: string; name: string }>(`select id, coalesce(short_name, name) as name from o_payer where agency_id = $1 and id = any($2::uuid[])`, [agencyId, uuids(payerIds)])) labelOf.set(r.id, r.name);
    if (payerIds.length && first.member_ids[0]) {
      const day = localDate(first.start, tz);
      [memberPayer = null] = await query<{ id: string; name: string }>(
        `select p.id, coalesce(p.short_name, p.name) as name from o_coverage c join o_payer p on p.id = c.payer_id where c.agency_id = $1 and c.member_id = $2 and c.deleted_at is null and coalesce(c.status, 'active') = 'active'
            and (c.effective_date is null or c.effective_date <= $3::date) and (c.end_date is null or c.end_date >= $3::date) order by c.rank nulls last, c.created_at limit 1`, [agencyId, first.member_ids[0], day]);
    }
  }
  const namesOf = (ids: string[] | undefined) => (ids ?? []).map((id) => labelOf.get(id) ?? 'another kind').join(', ');
  for (const c of list) {
    const limits: Record<string, { perDay?: number | null; perWeek?: number | null; dayCount: number; weekCount: number }> = {};
    if (c.kind === 'appointment') {
      const day = localDate(c.start, tz);
      const d = parseDate(day);
      const weekStart = fromLocal(addDays(d, -weekdayOf(d.y, d.m, d.d)), tz).getTime();
      for (const staff of c.staff_ids) {
        const s = schedules.get(staff)?.schedules.filter((x) => (!x.effective_from || x.effective_from <= day) && (!x.effective_to || x.effective_to >= day)).sort((a, b) => (b.effective_from ?? '').localeCompare(a.effective_from ?? ''))[0];
        if (!s?.max_per_day && !s?.max_per_week) continue;
        // The dates of this same series before it count as well.
        const mine = [...weekly.filter((o) => o.staff_ids.includes(staff)), ...list.slice(0, list.indexOf(c)).filter((o) => o.staff_ids.includes(staff)).map((o) => ({ start: o.start.getTime() }))];
        limits[staff] = { perDay: s.max_per_day, perWeek: s.max_per_week, dayCount: mine.filter((o) => localDate(o.start, tz) === day).length, weekCount: mine.filter((o) => o.start >= weekStart && o.start < weekStart + 7 * 86_400_000).length };
      }
    }
    const found = detectConflicts({
      candidate: { id: c.id ?? null, start: c.start.getTime(), end: c.end.getTime(), staff_ids: c.staff_ids, resource_ids: c.resource_ids.filter((id) => !shareable.has(id)), member_ids: c.member_ids, all_day: c.all_day, buffer_before_min: Number(type?.buffer_before ?? 0), buffer_after_min: Number(type?.buffer_after ?? 0), travel_before_min: Number(c.travel_minutes_before ?? 0), travel_after_min: Number(c.travel_minutes_after ?? 0) },
      others, working: Object.fromEntries(Object.entries(working).map(([id, blocks]) => [id, blocks as Interval[] | null])), holidays, tz, names, limits,
    });
    if (auth && c.kind === 'appointment') {
      const day = localDate(c.start, tz);
      if (!['approved', 'partial'].includes(auth.status ?? '')) found.push({ code: 'authorization', message: 'The authorization linked to this appointment is not approved.' });
      else if ((auth.start_date && day < auth.start_date) || (auth.end_date && day > auth.end_date)) found.push({ code: 'authorization', message: `This date is outside the authorization (${auth.start_date ? readableDay(auth.start_date) : 'no start'} to ${auth.end_date ? readableDay(auth.end_date) : 'no end'}).` });
      else if (unitBudget) {
        const these = computeUnits(unitBudget.rule, Math.round((c.end.getTime() - c.start.getTime()) / 60000)).units;
        // The plan's own limits per day, week (Sunday to Saturday) and month, with what is billed and booked in each.
        const sum = (keep: (d: string) => boolean) => [...unitBudget!.byDay].filter(([d]) => keep(d)).reduce((n, [, u]) => n + u, 0); const sunday = new Date(Date.parse(`${day}T00:00:00Z`) - new Date(`${day}T00:00:00Z`).getUTCDay() * 86_400_000).toISOString().slice(0, 10); const saturday = new Date(Date.parse(`${sunday}T00:00:00Z`) + 6 * 86_400_000).toISOString().slice(0, 10);
        for (const [per, max, used] of [['day', auth.max_per_day, sum((d) => d === day)], ['week', auth.max_per_week, sum((d) => d >= sunday && d <= saturday)], ['month', auth.max_per_month, sum((d) => d.slice(0, 7) === day.slice(0, 7))]] as Array<[string, number | null, number]>) if (max !== null && used + these > max) found.push({ code: 'authorization', message: `The authorization allows ${max} ${max === 1 ? 'unit' : 'units'} per ${per}. ${used} ${used === 1 ? 'is' : 'are'} used or booked in that ${per}, and this visit needs ${these}.` });
        unitBudget.byDay.set(day, (unitBudget.byDay.get(day) ?? 0) + these);
        if (auth.units_authorized !== null && unitBudget.committed + these > Number(auth.units_authorized)) {
          found.push({ code: 'authorization', message: `Not enough units left on the authorization: ${auth.units_used ?? 0} used and ${unitBudget.booked} already booked of ${auth.units_authorized} approved; this visit needs ${these}.${these > 0 ? ` ${fits(Math.max(0, Math.floor((Number(auth.units_authorized) - unitBudget.committed) / these)))}` : ''}` });
        }
        // Each occurrence of a series uses up units for the ones after it.
        unitBudget.committed += these;
      }
    }
    if (c.kind === 'appointment' && limited.length) {
      for (const staff of c.staff_ids) {
        for (const b of (working[staff] ?? []).filter((x) => x.start < c.end.getTime() && x.end > c.start.getTime())) {
          const who = names[staff] ?? 'This person';
          if (b.block.appointment_type_ids?.length && c.appointment_type_id && !b.block.appointment_type_ids.includes(c.appointment_type_id)) found.push({ code: 'block_limit', message: `${who} keeps this time for ${namesOf(b.block.appointment_type_ids)}.`, subject_id: staff, subject_name: who });
          if (b.block.program_ids?.length && c.program_id && !b.block.program_ids.includes(c.program_id)) found.push({ code: 'block_limit', message: `${who} keeps this time for ${namesOf(b.block.program_ids)}.`, subject_id: staff, subject_name: who });
          if (b.block.payer_ids?.length && memberPayer && !b.block.payer_ids.includes(memberPayer.id)) found.push({ code: 'block_limit', message: `${who} keeps this time for members of ${namesOf(b.block.payer_ids)}. This member’s plan is ${memberPayer.name}.`, subject_id: staff, subject_name: who });
        }
      }
    }
    // Meetings and other internal events only warn about double bookings. Working hours, holidays,
    // time off, buffers, limits and authorizations are about visits with members.
    const relevant = c.kind === 'appointment' ? found : found.filter((w) => ['staff_double_booked', 'room_double_booked', 'member_double_booked', 'room_over_capacity'].includes(w.code));
    // A room booked twice is refused where the agency says so (a room marked shareable was never checked).
    for (const w of relevant) out.push({ ...w, ...(c.occurrence ? { occurrence: c.occurrence } : {}), ...(w.code === 'room_double_booked' && rules.room_double_booking === 'block' ? { blocking: true } : {}) });
  }
  const minutes = Math.round((first.end.getTime() - first.start.getTime()) / 60000);
  if (first.kind === 'appointment' && !first.all_day && minutes > LONG_VISIT_HOURS * 60)
    out.push({ code: 'long_visit', ask: true, message: `This visit lasts ${count(Math.floor(minutes / 60), 'hour')}${minutes % 60 ? ` ${count(minutes % 60, 'minute')}` : ''}. Check the start and the end.` });
  // A new visit with less notice than its type asks for. Recording one that has already begun is not late booking.
  // A new visit booked further ahead than its type takes bookings for.
  if (first.kind === 'appointment' && !first.id && Number(type?.max_advance_days) > 0 && daysBetween(parseDate(localDate(now(), tz)), parseDate(localDate(first.start, tz))) > Number(type!.max_advance_days))
    out.push({ code: 'notice', message: `“${type!.name}” is booked no more than ${count(Number(type!.max_advance_days), 'day')} ahead.` });
  if (first.kind === 'appointment' && !first.id && Number(type?.min_notice_minutes) > 0) {
    const ahead = (first.start.getTime() - now().getTime()) / 60000;
    if (ahead > 0 && ahead < Number(type!.min_notice_minutes)) out.push({ code: 'notice', message: `“${type!.name}” needs ${noticeText(Number(type!.min_notice_minutes))} notice.` });
  }
  if (type && first.kind === 'appointment') {
    if (type.requires_authorization && !first.authorization_id) out.push({ code: 'authorization', message: `"${type.name}" needs a service authorization, and none is linked.` });
    if (Array.isArray(type.allowed_staff) && type.allowed_staff.length) {
      for (const staff of first.staff_ids) if (!type.allowed_staff.includes(staff)) out.push({ code: 'type_not_allowed', message: `${names[staff] ?? 'This person'} is not set up to provide "${type.name}".`, subject_id: staff, subject_name: names[staff] });
    }
    // The type's own limits on program, site and room.
    const outside = (allowed: string[] | null, value: string | null | undefined) => Array.isArray(allowed) && allowed.length > 0 && Boolean(value) && !allowed.includes(String(value));
    if (outside(type.allowed_programs, first.program_id)) out.push({ code: 'type_not_allowed', message: `"${type.name}" is not set up for this program.` });
    if (outside(type.allowed_sites, first.site_id)) out.push({ code: 'type_not_allowed', message: `"${type.name}" is not set up for this site.` });
    if (outside(type.allowed_rooms, first.room_id)) out.push({ code: 'type_not_allowed', message: `"${type.name}" is not set up for this room.` });
  }
  // The agency's own published rules for bookings (billing/charge-rules.ts): a stop is not overridden, a warning is.
  if (first.kind === 'appointment' && first.member_ids.length) for (const c of list) {
    const day = localDate(c.start, tz); const payer = memberPayer?.id ?? (await query<{ id: string }>(`select payer_id as id from o_coverage where agency_id = $1 and member_id = $2 and deleted_at is null and coalesce(status, 'active') = 'active' and (effective_date is null or effective_date <= $3::date) and (end_date is null or end_date >= $3::date) order by rank nulls last, created_at limit 1`, [agencyId, first.member_ids[0], day]))[0]?.id ?? null;
    for (const w of await bookingWarnings(ctx, { date: day, payer, program: c.program_id ?? null, staff: c.staff_ids, code: c.service_code ?? type?.service_code ?? null, member: first.member_ids[0]!, minutes: Math.round((c.end.getTime() - c.start.getTime()) / 60000) })) out.push({ code: 'agency_rule', message: w.message, ...(w.blocking ? { blocking: true } : {}), ...(c.occurrence ? { occurrence: c.occurrence } : {}) });
  }
  // Licenses and certifications: staff seeing a member need a current, verified one on the date; a type can name which kinds count.
  if (first.kind === 'appointment' && first.member_ids.length && rules.credential_rule !== 'off' && staffIds.length) {
    const day = localDate(first.start, tz);
    // Only staff whose licenses and certifications are kept here are judged, unless the type names what it needs:
    // an agency that has not entered anyone's credentials yet is not warned on every booking.
    const all = await query<{ user_id: string; type: string | null; name: string | null; ok: boolean }>(
      `select user_id, type, name, (verification_status = 'verified' and (issue_date is null or issue_date <= $3::date) and (expiry_date is null or expiry_date >= $3::date)) as ok
         from o_staff_credential where agency_id = $1 and deleted_at is null and user_id = any($2::text[])`, [agencyId, first.staff_ids, day]).catch(ifMissing(null));
    if (all) {
      const wanted = (type?.required_credentials ?? []).map((w) => w.toLowerCase());
      for (const staff of first.staff_ids) {
        const mine = all.filter((h) => h.user_id === staff);
        if (!mine.length && !wanted.length) continue;
        const current = mine.filter((h) => h.ok);
        const ok = wanted.length ? current.some((h) => wanted.some((w) => String(h.type ?? '').toLowerCase() === w || String(h.name ?? '').toLowerCase().includes(w))) : current.length > 0;
        if (!ok) out.push({ code: 'credential', message: wanted.length ? `${names[staff] ?? 'This person'} has no current, verified ${type!.required_credentials!.join(' or ')} on ${readableDay(day)}, which "${type!.name}" needs.` : `${names[staff] ?? 'This person'} has no current, verified license or certification on ${readableDay(day)}.`, subject_id: staff, subject_name: names[staff], ...(rules.credential_rule === 'block' ? { blocking: true } : {}) });
      }
    }
  }
  // Workforce: an expired essential credential. The agency's rule for that credential type decides whether it
  // stops the booking or only warns.
  if (first.kind === 'appointment' && first.member_ids.length && staffIds.length) {
    const { credentialGate } = await import('../workforce/checks.js'); const { scopeWarning } = await import('../workforce/license.js');
    const day = localDate(first.start, tz);
    for (const staff of first.staff_ids) {
      const scope = await scopeWarning({ agency: { id: agencyId } as never }, staff, first.service_code ?? type?.service_code, day).catch(ifMissing(null)); if (scope) out.push({ code: 'credential', message: scope, subject_id: staff, subject_name: names[staff] });
      const gate = await credentialGate(agencyId, staff, 'schedule', day).catch(ifMissing(null));
      if (!gate) continue;
      for (const issue of gate.blocks) out.push({ code: 'credential', message: `${names[staff] ?? 'This person'} cannot be scheduled on ${readableDay(day)}: ${issue.name} expired on ${readableDay(issue.expiredOn)}.`, subject_id: staff, subject_name: names[staff], blocking: true });
      for (const issue of gate.warnings) out.push({ code: 'credential', message: `${names[staff] ?? 'This person'}: ${issue.name} expired on ${readableDay(issue.expiredOn)}.`, subject_id: staff, subject_name: names[staff] });
    }
  }
  return out;
}

/** Merged busy intervals per person or resource, for the free/busy view. */
export function busyByParty(events: BusyEvent[], ids: string[], pick: (e: BusyEvent) => string[]): Record<string, Interval[]> {
  return Object.fromEntries(ids.map((id) => [id, merge(events.filter((e) => pick(e).includes(id)).map((e) => ({ start: e.start, end: e.end })))]));
}

type AuthRow = { status: string | null; start_date: string | null; end_date: string | null; units_authorized: number | null; units_used: number | null; service_code: string | null };
/** The unit rule of an authorization's code, and the units used and already booked against it, repeating visits expanded. */
async function unitsBooked(agencyId: string, authorizationId: string, auth: AuthRow, serviceCode: string | null, excludeIds: string[], tz: string, replaces?: Candidate['replaces']): Promise<{ rule: UnitRule; committed: number; booked: number; /** Units billed or booked on each day. */ byDay: Map<string, number> }> {
  const code = serviceCode ?? auth.service_code;
  const [codeRow] = code ? await query<{ unit_rule: string | null }>(`select unit_rule from o_service_code where agency_id = $1 and code = $2 and deleted_at is null order by status = 'active' desc limit 1`, [agencyId, code]) : [];
  const rule: UnitRule = isUnitRule(codeRow?.unit_rule) ? codeRow!.unit_rule as UnitRule : 'encounter';
  const from = auth.start_date ? new Date(`${auth.start_date}T00:00:00Z`) : new Date(now().getTime() - 400 * 86_400_000);
  const to = auth.end_date ? new Date(new Date(`${auth.end_date}T00:00:00Z`).getTime() + 2 * 86_400_000) : new Date(now().getTime() + 400 * 86_400_000);
  const rows = await openTags('billing', () => query<EventRow>(`select * from ${TABLE} where agency_id = $1 and deleted_at is null and kind = 'appointment' and authorization_id = $2 and not (id = any($3::uuid[]))`, [agencyId, authorizationId, excludeIds]));
  const { instances } = await expandRows(agencyId, rows, from, to, tz, { perSeriesLimit: 500 });
  const given = (i: (typeof instances)[number]) => Boolean(replaces && !i.exception && i.row.id === replaces.id && i.start >= replaces.from && (!replaces.to || i.start <= replaces.to));
  const open = instances.filter((i) => ['requested', 'scheduled', 'confirmed', 'checked_in', 'in_session'].includes(String(i.row.status)) && !given(i)); const byDay = new Map<string, number>(); let booked = 0;
  // A visit that took place stays held until its note is signed or its charge is made: from then on the charge counts it. Never free in between.
  const done = instances.filter((i) => i.row.status === 'completed' && i.row.billable !== false && !given(i));
  if (done.length) {
    const waiting = new Set((await openTags('billing', () => query<{ id: string }>(`select e.id from ${TABLE} e where e.agency_id = $1 and e.id = any($2::uuid[]) and not coalesce(e.self_pay, false)
       and not exists (select 1 from o_service_line l where l.agency_id = e.agency_id and l.deleted_at is null and (l.calendar_event_id = e.id or (l.calendar_event_id is null and l.authorization_id = e.authorization_id and l.member_id = e.member_id and l.service_date = (e.start_at at time zone $3)::date)))
       and not exists (select 1 from o_note n where n.agency_id = e.agency_id and n.deleted_at is null and n.signed_at is not null and coalesce(n.status, '') not in ('entered_in_error', 'superseded') and (n.appointment_id = e.id::text or (n.appointment_id is null and n.member_id = e.member_id and n.service_date = (e.start_at at time zone $3)::date)))`, [agencyId, done.map((i) => i.row.id), tz]))).map((r) => r.id));
    open.push(...done.filter((i) => waiting.has(i.row.id)));
  }
  for (const i of open) { const units = computeUnits(rule, Math.round((new Date(i.end).getTime() - new Date(i.start).getTime()) / 60000)).units; booked += units; const d = localDate(new Date(i.start), tz); byDay.set(d, (byDay.get(d) ?? 0) + units); }
  for (const l of await query<{ on: string; units: number }>(`select service_date::text as "on", sum(units)::float as units from o_service_line l where agency_id = $1 and authorization_id = $2 and ${usesUnitsSql('l')} group by 1`, [agencyId, authorizationId])) byDay.set(l.on, (byDay.get(l.on) ?? 0) + l.units);
  return { rule, committed: Number(auth.units_used ?? 0) + booked, booked, byDay };
}

/** The units that visits on the calendar hold on an authorization and no charge counts yet. */
export async function bookedUnits(ctx: Ctx, authorizationId: string): Promise<number> {
  const [auth] = await query<AuthRow>(`select status, start_date::text, end_date::text, units_authorized, units_used, service_code from o_authorization where agency_id = $1 and id = $2`, [ctx.agency.id, authorizationId]);
  return auth ? (await unitsBooked(ctx.agency.id, authorizationId, auth, null, [], ctx.agency.timezone)).booked : 0;
}

/** What is left on an authorization for visits of this length. */
export async function authorizationRoom(ctx: Ctx, authorizationId: string, input: { serviceCode: string | null; minutes: number; excludeIds: string[] }): Promise<{ end_date: string | null; units_left: number | null; units_per_visit: number } | null> {
  const [auth] = await query<AuthRow>(`select status, start_date::text, end_date::text, units_authorized, units_used, service_code from o_authorization where agency_id = $1 and id = $2 and deleted_at is null`, [ctx.agency.id, authorizationId]);
  if (!auth) return null;
  const budget = await unitsBooked(ctx.agency.id, authorizationId, auth, input.serviceCode, input.excludeIds, ctx.agency.timezone);
  return { end_date: auth.end_date, units_left: auth.units_authorized === null ? null : Math.max(0, Number(auth.units_authorized) - budget.committed), units_per_visit: computeUnits(budget.rule, input.minutes).units };
}
