// What the calendar screens ask for: a range of events for many calendars at once, the day agenda,
// search, a member's appointments, free/busy, find-a-time, next available, trash and work lists.
import { addressLines, memberReach } from '../members/contact-use.js';
import { HEALTH_TYPES } from '../workforce/objects-people.js';
import { taskSeenSql } from '../tasks/sensitive.js';
import { missedFee, missedVisits, visitNeeds } from './visit-rules.js';
import { getRecord, resolveObject } from '../../platform/engine.js';
import { count } from '../../lib/words.js';
import { query } from '../../db/client.js';
import { addDays } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { isDvService } from '../programs/services-list.js';
import { badRequest, notFound, ifMissing } from '../../lib/errors.js';
import { addressLine } from './day-route.js';
import { rowOpened } from '../../platform/sensitive.js';
import { reminderStates } from './reminder-run.js';
import { calendarLevel, calendarsWithLevels, canManageOthers, isScheduler, eventAccess, loadCalendars, schedulingSettings } from './access.js';
import { answersForSql, mainPayerSql, finishedSql, currentSql } from '../eligibility/latest.js';
import { blockAllows, findTimes, merge, type Interval, type Party, type SuggestedTime } from './availability.js';
import { busyByParty, busyFor, dayOfSeries, expandRows, findOccurrence, freshRow, holidaysBetween, loadEventRow, loadRows, presentAll, TABLE, workingFor, type EventRow, type Instance } from './events.js';
import { describeRRule } from './rrule.js';
import { fromLocal, localDate, localKey, parseDate, parseTime, startOfDay, toLocal, WEEKDAYS, weekdayOf } from './tz.js';

const MAX_RANGE_DAYS = 400;

/** A day without a time is the agency's own day, from its first moment to its last: read as a time it would be midnight in Greenwich, and the last day would be missing. */
const edge = (value: unknown, zone: string | undefined, end: boolean): Date => { const s = String(value); return zone && /^\d{4}-\d{2}-\d{2}$/.test(s) ? startOfDay(end ? addDays(s, 1) : s, zone) : new Date(s); };
export function parseRange(from: unknown, to: unknown, maxDays = MAX_RANGE_DAYS, zone?: string): { from: Date; to: Date } {
  const a = edge(from, zone, false); const b = edge(to, zone, true);
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime()) || b <= a) throw badRequest('Choose a start and an end for the date range.');
  if (b.getTime() - a.getTime() > maxDays * 86_400_000) throw badRequest(`Choose a range of ${count(maxDays, 'day')} or less.`);
  return { from: a, to: b };
}

export const csvList = (value: unknown): string[] | undefined => {
  if (Array.isArray(value)) return value.map(String).filter(Boolean);
  if (typeof value === 'string' && value.trim()) return value.split(',').map((s) => s.trim()).filter(Boolean);
  return undefined;
};

export interface EventQuery {
  from: Date; to: Date;
  calendarIds?: string[]; staffIds?: string[]; resourceIds?: string[]; memberIds?: string[]; siteIds?: string[]; statuses?: string[]; kinds?: string[]; typeIds?: string[];
  include?: string[];
  /** Leave out events the viewer declined (their "show declined events" setting). */
  hideDeclined?: boolean;
}

/** Tasks with a due date in the range, for the people shown (or the viewer). Read from the task record type. */
async function tasksInRange(ctx: Ctx, fromDate: string, toDate: string, staffIds?: string[]): Promise<Array<Record<string, unknown>>> {
  const assignees = ctx.can('task.view') ? (staffIds?.length ? staffIds : [ctx.user.id]) : [ctx.user.id];
  const args: unknown[] = [ctx.agency.id, fromDate, toDate, assignees];
  const rows = await query<{ id: string; subject: string; status: string; priority: string | null; due_date: string; due_time: string | null; assignee_id: string | null; member_id: string | null; type: string | null; source: string | null }>(
    `select id, subject, status, priority, due_date, due_time, assignee_id, member_id, type, source from o_task t where agency_id = $1 and deleted_at is null and due_date >= $2::date and due_date <= $3::date and assignee_id = any($4::text[]) and ${taskSeenSql(ctx, 't', (v) => `$${args.push(v)}`)} order by due_date, due_time nulls first limit 2000`,
    args);
  const tz = ctx.agency.timezone;
  return rows.map((t) => {
    const time = t.due_time ? parseTime(t.due_time) : null;
    const start = time ? fromLocal({ ...parseDate(t.due_date), h: time.h, mi: time.mi, s: 0 }, tz) : null;
    return { id: `task_${t.id}`, task_id: t.id, kind: 'task', title: t.subject, status: t.status, priority: t.priority, all_day: !time, start_date: t.due_date, end_date: t.due_date,
      start_at: (start ?? startOfDay(t.due_date, tz)).toISOString(), end_at: (start ? new Date(start.getTime() + 30 * 60000) : new Date(startOfDay(t.due_date, tz).getTime() + 86_400_000)).toISOString(), staff_id: t.assignee_id, member_id: ctx.can('member.view') ? t.member_id : null, done: ['done', 'cancelled'].includes(t.status), workflow_step: t.source === 'workflow' };
  });
}

/** Days on which something runs out: a person's own credentials, and with the permission to keep them those of all staff, and the agency's contracts. Health items are for HR and the person. */
async function expirationsInRange(ctx: Ctx, from: string, to: string): Promise<Array<Record<string, unknown>>> {
  const all = ['credentialing.manage', 'credentialing.read', 'workforce.manage'].some((p) => ctx.can(p)); const contracts = ctx.can('workforce.manage') || ctx.can('compliance.manage');
  const rows = await query<{ id: string; title: string; day: string; link: string; staff_id: string | null }>(`select c.id::text as id, concat_ws(': ', c.name || ' expires', u.name) as title, c.expiry_date::text as day, '/o/staff_credential/' || c.id as link, c.user_id as staff_id from o_staff_credential c left join "user" u on u.id = c.user_id
       where c.agency_id = $1 and c.deleted_at is null and c.expiry_date between $2::date and $3::date and (c.user_id = $4 or $6 or ($5 and coalesce(c.type, '') <> all($8::text[]))) and (c.user_id is null or exists (select 1 from membership m where m.agency_id = c.agency_id and m.user_id = c.user_id and m.status <> 'deactivated'))
     union all select k.id::text, k.name || ' ends', k.end_date::text, '/o/agency_contract/' || k.id, k.owner_id from o_agency_contract k where $7 and k.agency_id = $1 and k.deleted_at is null and k.end_date between $2::date and $3::date
     union all select k.id::text || ':notice', 'Last day to give notice: ' || k.name, (k.end_date - k.notice_days::int)::text, '/o/agency_contract/' || k.id, k.owner_id from o_agency_contract k where $7 and k.agency_id = $1 and k.deleted_at is null and k.notice_days > 0 and k.end_date - k.notice_days::int between $2::date and $3::date
     order by day limit 2000`, [ctx.agency.id, from, to, ctx.user.id, all, ctx.can('workforce.hr'), contracts, HEALTH_TYPES]);
  const tz = ctx.agency.timezone;
  return rows.map((r) => ({ id: `expiry_${r.id}`, kind: 'task', link: r.link, title: r.title, status: 'open', all_day: true, start_date: r.day, end_date: r.day, start_at: startOfDay(r.day, tz).toISOString(), end_at: new Date(startOfDay(r.day, tz).getTime() + 86_400_000).toISOString(), staff_id: r.staff_id, member_id: null, done: false }));
}

export async function listEvents(ctx: Ctx, q: EventQuery) {
  const calendars = await calendarsWithLevels(ctx);
  const visible = new Map(calendars.map((c) => [c.id, c]));
  const wanted = q.calendarIds ? q.calendarIds.filter((id) => visible.has(id)) : [...visible.keys()];
  const filters: string[] = []; const params: unknown[] = [];
  const p = (v: unknown) => { params.push(v); return `$${params.length}`; };
  if (q.siteIds?.length) filters.push(`t.site_id = any(${p(q.siteIds)}::uuid[])`);
  if (q.statuses?.length) filters.push(`t.status = any(${p(q.statuses)}::text[])`);
  if (q.kinds?.length) filters.push(`t.kind = any(${p(q.kinds)}::text[])`);
  if (q.typeIds?.length) filters.push(`t.appointment_type_id = any(${p(q.typeIds)}::uuid[])`);
  const rows = wanted.length ? await loadRows(ctx.agency.id, q.from, q.to, { calendarIds: wanted, staffIds: q.staffIds, resourceIds: q.resourceIds, memberIds: q.memberIds, where: filters.length ? filters.join(' and ') : undefined, params,
    // Asked for one member or one type, a neutral entry would tell whose or what it is.
    tagged: !q.memberIds?.length && !q.typeIds?.length }) : [];
  const expanded = await expandRows(ctx.agency.id, rows, q.from, q.to, ctx.agency.timezone);
  let instances = expanded.instances;
  if (q.hideDeclined) instances = instances.filter((i) => !(i.row.attendees ?? []).some((a) => a.user_id === ctx.user.id && a.rsvp === 'no'));
  const events = await presentAll(ctx, instances);
  const tz = ctx.agency.timezone;
  const out: Record<string, unknown> = { events, skipped_holidays: expanded.skippedHolidays, range: { from: q.from.toISOString(), to: q.to.toISOString() } };
  const include = new Set(q.include ?? ['holidays']);
  const fromDate = localDate(q.from, tz); const toDate = localDate(q.to.getTime() - 1, tz);
  if (include.has('holidays')) out.holidays = (await holidaysBetween(ctx.agency.id, fromDate, toDate)).map((h) => ({ id: `holiday_${h.id}_${h.date}`, holiday_id: h.id, kind: 'holiday', title: h.name, all_day: true, start_date: h.date, end_date: h.date, closed: h.closed, site_id: h.site_id }));
  if (include.has('reminders')) { const states = await reminderStates(ctx, instances.filter((i) => rowOpened(i.row))); out.events = events.map((e) => ({ ...e, ...(states.has(String(e.instance_id)) ? { reminder_state: states.get(String(e.instance_id)) } : {}) })); }
  if (include.has('tasks') || include.has('expirations')) out.tasks = [...(include.has('tasks') ? await tasksInRange(ctx, fromDate, toDate, q.staffIds) : []), ...(include.has('expirations') ? await expirationsInRange(ctx, fromDate, toDate) : [])];
  if (include.has('working_hours') && q.staffIds?.length) {
    const working = await workingFor(ctx.agency.id, q.staffIds, q.from, q.to, tz);
    out.working_hours = Object.fromEntries(Object.entries(working).map(([id, blocks]) => [id, blocks ? blocks.map((b) => ({ start: new Date(b.start).toISOString(), end: new Date(b.end).toISOString(), location: b.block.location ?? null, site_id: b.block.site_id ?? null })) : null]));
  }
  return out;
}

/** One event with everything the editor needs: the series it belongs to and a plain description of how it repeats. */
export async function getEvent(ctx: Ctx, id: string, occurrence?: string | null, also: { overlaps?: boolean } = {}) {
  const row = await freshRow(ctx.agency.id, id);
  if (!row) throw notFound('Calendar entry');
  let instance: Instance = { row, start: row.start_at, end: row.end_at, key: null, seriesId: row.rrule ? row.id : row.series_id && row.original_start ? row.series_id : null, exception: Boolean(row.series_id && row.original_start) };
  if (row.rrule && occurrence) {
    const one = findOccurrence(row, occurrence, ctx.agency.timezone);
    if (!one || (row.exdates ?? []).includes(occurrence)) throw notFound('That occurrence of the repeating entry');
    instance = { row: dayOfSeries(row, occurrence, ctx.agency.timezone), start: one.start, end: one.end, key: occurrence, seriesId: row.id, exception: false };
  }
  const [event] = await presentAll(ctx, [instance]);
  if (!event) throw notFound('Calendar entry');
  if (event.restricted) return { event, series: null, care: null };
  const master = row.rrule ? row : row.series_id ? await loadEventRow(ctx.agency.id, row.series_id) : null;
  const series = master?.rrule ? { id: master.id, rrule: master.rrule, description: describeRRule(master.rrule, toLocal(master.start_at, master.time_zone || ctx.agency.timezone)), start_at: master.start_at.toISOString(), end_at: master.end_at.toISOString(), exdates: master.exdates ?? [], version: master.updated_at.toISOString(), exceptions: await seriesExceptions(ctx, master) } : null;
  if (event.access === 'details') Object.assign(event._labels as object, await moreLabels(ctx, row));
  // Two visits at one time are told when booking; whoever opens the visit later reads it too (the day sheet marks the same rows).
  const off = ['cancelled_by_member', 'cancelled_by_agency', 'rescheduled', 'no_show'].includes(String(row.status ?? '')); const { conflictsFor, partiesOf } = await import('./events.js');
  const overlaps = also.overlaps && event.access === 'details' && row.kind === 'appointment' && !off ? (await conflictsFor(ctx, [{ ...partiesOf(row), id: row.id, seriesId: instance.seriesId, occurrence: instance.key, start: instance.start, end: instance.end, kind: 'appointment', show_as: row.show_as }]).catch((e: unknown) => { console.error('Reading the overlaps of a visit failed', e); return [] as Awaited<ReturnType<typeof conflictsFor>>; })).filter((w) => w.code === 'staff_double_booked' || w.code === 'member_double_booked').map((w) => w.message) : [];
  return { event, series, care: event.access === 'details' ? await careFacts(ctx, row) : null, overlaps };
}

/** Names the lists leave out: payers, the referring provider and the agency's own linked records. */
async function moreLabels(ctx: Ctx, row: EventRow): Promise<Record<string, string | null>> {
  const custom = (await resolveObject(ctx.agency.id, 'calendar_event')).fields.filter((f) => f.custom && f.type === 'lookup' && f.ref);
  const wanted = [...[['payer_id', 'payer'], ['payer_2_id', 'payer'], ['payer_3_id', 'payer'], ['referring_provider_id', 'contact']].map(([key, ref]) => ({ key: key!, ref: ref!, id: row[key!] })), ...custom.map((f) => ({ key: f.key, ref: f.ref!, id: row.custom?.[f.key] }))];
  const out: Record<string, string | null> = {};
  // Whom a partner meeting is about is named only to people who may open that record.
  for (const ref of ['lead', 'opportunity', 'contact', 'organization']) { const id = row[`${ref}_id`]; if (typeof id === 'string') { const found = await getRecord(ctx, ref, id, { audit: false }).catch(ifMissing(null)); out[`${ref}_id`] = found ? String(found._name ?? '') || null : null; } }
  for (const w of wanted) if (typeof w.id === 'string') { const found = await getRecord(ctx, w.ref, w.id, { system: true, audit: false }).catch(ifMissing(null)); out[w.key] = found ? String(found._name ?? found.name ?? '') || null : null; }
  return out;
}

/** The dates of a repeating entry that differ from the pattern: moved or edited on their own, cancelled, or removed. */
async function seriesExceptions(ctx: Ctx, master: EventRow): Promise<Array<{ occurrence: string; original_start: string | null; kind: 'removed' | 'cancelled' | 'moved' | 'changed'; id: string | null; start_at: string | null }>> {
  const tz = master.time_zone || ctx.agency.timezone;
  const changed = await query<EventRow>(`select * from ${TABLE} where agency_id = $1 and series_id = $2 and original_start is not null and deleted_at is null order by original_start`, [ctx.agency.id, master.id]);
  type Exception = { occurrence: string; original_start: string | null; kind: 'removed' | 'cancelled' | 'moved' | 'changed'; id: string | null; start_at: string | null };
  const out: Exception[] = changed.map((r) => ({
    occurrence: localKey(toLocal(r.original_start!, tz)), original_start: r.original_start!.toISOString(), id: r.id, start_at: r.start_at.toISOString(),
    kind: (['cancelled_by_member', 'cancelled_by_agency', 'rescheduled'].includes(r.status) ? 'cancelled' : r.start_at.getTime() !== r.original_start!.getTime() ? 'moved' : 'changed') as 'cancelled' | 'moved' | 'changed',
  }));
  const have = new Set(out.map((o) => o.occurrence));
  for (const key of master.exdates ?? []) if (!have.has(key)) { const at = findOccurrence({ ...master, exdates: [] }, key, ctx.agency.timezone); out.push({ occurrence: key, original_start: at ? at.start.toISOString() : null, id: null, start_at: null, kind: 'removed' }); }
  return out.sort((a, b) => a.occurrence.localeCompare(b.occurrence)).slice(0, 200);
}

/** What the member's chart says that matters for this appointment: coverage as last checked, and whether the telehealth
 *  consent for this kind of visit is on file. Only for a person who may see the member. */
/** The charge this visit led to, for people who see charges. */
async function chargeOf(ctx: Ctx, row: EventRow) {
  // A series itself is charged for no day: each day's charge is on that day's own row.
  if (!ctx.can('service_line.view') || row.rrule) return null;
  const [line] = await query<{ id: string; number: string; status: string }>(`select id, number, status from o_service_line where agency_id = $1 and deleted_at is null and voided_at is null and (calendar_event_id = $2 or note_id = $3) order by created_at limit 1`, [ctx.agency.id, row.id, row.note_id]);
  return line ?? null;
}

/** Where a home visit goes when nobody typed an address on it: the member's own, unless it is confidential. */
async function homeOf(ctx: Ctx, row: EventRow) {
  if (row.location_type !== 'member_home' || (row as { address?: string | null }).address?.trim()) return null;
  const [m] = await query<Record<string, unknown>>(`select street, unit, city, state, zip, confidential_address from o_member where agency_id = $1 and id = $2`, [ctx.agency.id, row.member_id]);
  if (!m) return null;
  return m.confidential_address === true ? { address: null, confidential: true } : { address: addressLine(m), confidential: false };
}

/** Where each home visit of a day's list goes, and the number to call there. The list is also printed, so it takes only what may stand on paper. */
async function addHomes(ctx: Ctx, events: Array<Record<string, unknown>>) {
  const visits = events.filter((e) => e.access === 'details' && e.location_type === 'member_home' && e.member_id && !String(e.address ?? '').trim());
  if (!visits.length) return;
  const { visibleIds } = await import('../../platform/engine.js');
  const ids = [...await visibleIds(ctx, 'member', [...new Set(visits.map((e) => String(e.member_id)))])];
  const members = new Map((await query<Record<string, unknown> & { id: string }>(`select id, street, unit, city, state, zip, phone, phone_no_calls, confidential_address, confidential_phone, safety_hold, no_fixed_address from o_member where agency_id = $1 and id = any($2::uuid[])`, [ctx.agency.id, ids])).map((m) => [m.id, m]));
  for (const e of visits) {
    const m = members.get(String(e.member_id)); if (!m) continue;
    const reach = memberReach(m, 'print');
    e.home_address = reach.address?.from === 'home' ? addressLines(reach.address).join(', ') : null;
    e.home_phone = m.phone_no_calls === true ? null : reach.phone;
  }
}

/** The authorization this visit is booked against: its number, dates and what is left. */
async function authorizationOf(ctx: Ctx, row: EventRow) {
  if (!row.authorization_id || !ctx.can('authorization.view')) return null;
  const { authUse } = await import('../casework/auth-use.js');
  const read = await Promise.all([getRecord(ctx, 'authorization', row.authorization_id), authUse(ctx, row.authorization_id)]).catch(ifMissing(null));
  if (!read) return null;
  const [a, use] = read;
  const day = (v: unknown) => (v ? new Date(v as string).toISOString().slice(0, 10) : null);
  return { id: row.authorization_id, number: String(a.number ?? ''), status: String(a.status ?? ''), start: day(a.start_date), end: day(a.end_date), approved: use.units.approved, left: use.units.left };
}

async function careFacts(ctx: Ctx, row: EventRow) {
  if (row.kind !== 'appointment' || !row.member_id) return null;
  const { visibleIds } = await import('../../platform/engine.js');
  if (!(await visibleIds(ctx, 'member', [row.member_id])).has(row.member_id)) return null;
  const [check] = ctx.can('eligibility_check.view') ? await query<{ id: string; status: string | null; active: boolean | null; headline: string | null; run_at: Date | null; created_at: Date; payer: string | null }>(
    `select c.id, c.status, c.active, c.headline, c.run_at, c.created_at, p.name as payer from o_eligibility_check c left join o_payer p on p.id = c.payer_id where c.agency_id = $1 and c.member_id = $2 and ${finishedSql('c')} order by ${answersForSql('c', `coalesce((select e.payer_id from o_episode e where e.id = $3::uuid), ${mainPayerSql('$1', '$2::uuid')})`)} desc, ${currentSql('c')} limit 1`, [ctx.agency.id, row.member_id, row.episode_id ?? null]) : [];
  const kind = row.location_type === 'telehealth' ? 'telehealth_video' : row.location_type === 'phone' ? 'telehealth_audio' : null;
  const today = now().toLocaleDateString('en-CA', { timeZone: ctx.agency.timezone });
  const { consentInForce } = await import('../clinical/consents.js');
  const consent = kind && ctx.can('consent.view') ? { type: kind, on_file: Boolean(await consentInForce(ctx.agency.id, row.member_id, kind, today)) } : null;
  return {
    coverage: ctx.can('eligibility_check.view') ? (check ? { check_id: check.id, status: check.status, active: check.active, headline: check.headline, payer: check.payer, checked_at: (check.run_at ?? check.created_at).toISOString() } : { check_id: null, status: null, active: null, headline: null, payer: null, checked_at: null }) : null,
    can_check: ctx.can('eligibility.run'), consent, needs: await visitNeeds(ctx, row, row.member_id), missed: await missedVisits(ctx.agency, row.member_id), missed_fee: await missedFee(ctx, row), charge: await chargeOf(ctx, row),
    home: await homeOf(ctx, row), authorization: await authorizationOf(ctx, row),
    // A note begun from the visit's own page stands on the visit, not on the appointment: the step then says Open note, as it will do.
    note_begun: ctx.can('note.view') && !row.note_id ? (await query<{ n: number }>(`select count(*)::int as n from o_note where agency_id = $1 and member_id = $3 and deleted_at is null and coalesce(status, '') not in ('entered_in_error', 'superseded') and (appointment_id = $2 or visit_id in (select id::text from video_visit where agency_id = $1 and event_id::text = $2))`, [ctx.agency.id, row.id, row.member_id]))[0]!.n > 0 : false,
  };
}

export async function agenda(ctx: Ctx, date: string, days: number, staffIds: string[] | undefined, calendarIds?: string[]) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw badRequest('Choose a date.');
  const tz = (ctx.membership.preferences.calendar as { time_zone?: string } | undefined)?.time_zone || ctx.agency.timezone;
  const from = startOfDay(date, tz);
  const span = Math.min(Math.max(1, days), 62);
  const lastDay = new Date(Date.parse(`${date}T00:00:00Z`) + span * 86_400_000).toISOString().slice(0, 10);
  const to = startOfDay(lastDay, tz);
  const data = await listEvents(ctx, { from, to, staffIds: staffIds ?? (calendarIds ? undefined : [ctx.user.id]), calendarIds, include: ['holidays', 'tasks'] });
  const byDay = new Map<string, { date: string; events: unknown[]; tasks: unknown[]; holidays: unknown[] }>();
  for (let i = 0; i < span; i++) { const d = new Date(Date.parse(`${date}T00:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10); byDay.set(d, { date: d, events: [], tasks: [], holidays: [] }); }
  await addHomes(ctx, data.events as Array<Record<string, unknown>>);
  for (const e of data.events as Array<Record<string, unknown>>) {
    const first = localDate(new Date(Math.max(new Date(String(e.start_at)).getTime(), from.getTime())), tz);
    const last = localDate(new Date(String(e.end_at)).getTime() - 1, tz);
    for (const [d, bucket] of byDay) if (d >= first && d <= last) bucket.events.push(e);
  }
  for (const t of (data.tasks ?? []) as Array<Record<string, unknown>>) byDay.get(String(t.start_date))?.tasks.push(t);
  for (const h of (data.holidays ?? []) as Array<Record<string, unknown>>) byDay.get(String(h.start_date))?.holidays.push(h);
  return { time_zone: tz, days: [...byDay.values()] };
}

/** A printable list for one day: CSV text with one row per entry. */
export function daySheetCsv(days: Array<{ date: string; events: unknown[] }>, tz: string, h24 = false): string {
  const cell = (v: unknown) => { const s = v === null || v === undefined ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const time = (iso: unknown) => new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: h24 ? '2-digit' : 'numeric', minute: '2-digit', ...(h24 ? { hourCycle: 'h23' as const } : {}) }).format(new Date(String(iso)));
  const lines = [['Date', 'Start', 'End', 'Title', 'Member', 'Staff', 'Type', 'Status', 'Where', 'Room'].join(',')];
  for (const day of days) {
    for (const e of day.events as Array<Record<string, unknown>>) {
      const labels = (e._labels ?? {}) as Record<string, unknown>;
      lines.push([day.date, e.all_day ? 'All day' : time(e.start_at), e.all_day ? '' : time(e.end_at), e.title, labels.member_id, labels.staff_id, labels.appointment_type_id, String(e.status ?? '').replace(/_/g, ' '), labels.site_id ?? String(e.location_type ?? '').replace(/_/g, ' '), labels.room_id].map(cell).join(','));
    }
  }
  return lines.join('\r\n') + '\r\n';
}

export interface SearchInput { q?: string; member_id?: string; staff_id?: string; appointment_type_id?: string; status?: string[]; kind?: string[]; site_id?: string; program_id?: string; calendar_ids?: string[]; from?: string; to?: string; limit?: number }

export async function searchEvents(ctx: Ctx, input: SearchInput) {
  const at = now();
  const from = input.from ? edge(input.from, ctx.agency.timezone, false) : new Date(at.getTime() - 365 * 86_400_000);
  const to = input.to ? edge(input.to, ctx.agency.timezone, true) : new Date(at.getTime() + 365 * 86_400_000);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || to <= from) throw badRequest('Choose a valid date range.');
  if (to.getTime() - from.getTime() > 3 * 366 * 86_400_000) throw badRequest('Search three years or less at a time.');
  const calendars = (await calendarsWithLevels(ctx)).filter((c) => !input.calendar_ids?.length || input.calendar_ids.includes(c.id));
  const filters: string[] = []; const params: unknown[] = [];
  const p = (v: unknown) => { params.push(v); return `$${params.length}`; };
  const text = input.q?.trim();
  if (text) {
    const like = p(`%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
    const parts = [`t.title ilike ${like}`, `t.description ilike ${like}`, `t.address ilike ${like}`, `t.location_notes ilike ${like}`,
      `exists (select 1 from "user" u where u.id = t.staff_id and u.name ilike ${like})`, `exists (select 1 from o_site s where s.id = t.site_id and s.name ilike ${like})`,
      `exists (select 1 from o_appointment_type y where y.id = t.appointment_type_id and y.name ilike ${like})`];
    if (ctx.can('member.view')) parts.push(`exists (select 1 from o_member m where m.id = t.member_id and (m.first_name || ' ' || m.last_name ilike ${like} or m.last_name || ', ' || m.first_name ilike ${like} or m.preferred_name ilike ${like} or m.number ilike ${like}))`);
    filters.push(`(${parts.join(' or ')})`);
  }
  // Without a scheduling role a search finds the person's own appointments, or their team's, as the agency set it.
  const scope = isScheduler(ctx) || canManageOthers(ctx) ? 'agency' : schedulingSettings(ctx.agency).search_scope;
  if (scope !== 'agency') {
    const people = scope === 'team' && ctx.membership.team_id ? (await query<{ user_id: string }>(`select user_id from membership where agency_id = $1 and team_id = $2 and status = 'active'`, [ctx.agency.id, ctx.membership.team_id])).map((m) => m.user_id) : [];
    const who = p([...new Set([ctx.user.id, ...people])]);
    filters.push(`(t.kind <> 'appointment' or t.staff_id = any(${who}::text[]) or t.organizer_id = any(${who}::text[]) or t.created_by = any(${who}::text[]) or exists (select 1 from jsonb_array_elements(case when jsonb_typeof(t.attendees) = 'array' then t.attendees else '[]'::jsonb end) a where a->>'user_id' = any(${who}::text[])))`);
  }
  if (input.appointment_type_id) filters.push(`t.appointment_type_id = ${p(input.appointment_type_id)}::uuid`);
  if (input.site_id) filters.push(`t.site_id = ${p(input.site_id)}::uuid`);
  if (input.program_id) filters.push(`t.program_id = ${p(input.program_id)}::uuid`);
  if (input.status?.length) filters.push(`t.status = any(${p(input.status)}::text[])`);
  if (input.kind?.length) filters.push(`t.kind = any(${p(input.kind)}::text[])`);
  const rows = await loadRows(ctx.agency.id, from, to, { calendarIds: calendars.map((c) => c.id), staffIds: input.staff_id ? [input.staff_id] : undefined, memberIds: input.member_id ? [input.member_id] : undefined, where: filters.length ? filters.join(' and ') : undefined, params });
  const limit = Math.min(Math.max(1, input.limit ?? 100), 500);
  const { instances } = await expandRows(ctx.agency.id, rows, from, to, ctx.agency.timezone, { perSeriesLimit: 200 });
  // Events the viewer only sees as "Busy" never match a search: a match would tell what they are.
  const narrowed = Boolean(text || input.member_id || input.appointment_type_id || input.site_id || input.program_id || input.status?.length || input.kind?.length);
  const presented = (await presentAll(ctx, instances)).filter((e) => !narrowed || e.access === 'details');
  // Closest to today first: upcoming in order, then the past going backwards.
  const upcoming = presented.filter((e) => new Date(String(e.end_at)) >= at);
  const past = presented.filter((e) => new Date(String(e.end_at)) < at).reverse();
  return { total: presented.length, events: [...upcoming, ...past].slice(0, limit) };
}

export async function memberAppointments(ctx: Ctx, memberId: string, limit = 25) {
  const at = now();
  const from = new Date(at.getTime() - 2 * 365 * 86_400_000); const to = new Date(at.getTime() + 365 * 86_400_000);
  const rows = await loadRows(ctx.agency.id, from, to, { memberIds: [memberId], where: `t.kind = 'appointment'` });
  const { instances } = await expandRows(ctx.agency.id, rows, from, to, ctx.agency.timezone, { perSeriesLimit: 200 });
  // A session this person may not see is left out here: "Busy" on a member's own list would say that something is hidden.
  const shown = await presentAll(ctx, ctx.can('dv.roster') ? instances : instances.filter((i) => !isDvService(i.row.group_service)));
  const live = (e: Record<string, unknown>) => !['cancelled_by_member', 'cancelled_by_agency', 'rescheduled', 'cancelled'].includes(String(e.status));
  // Upcoming holds only what will still take place: a canceled or moved visit stands with the past ones, whatever its day.
  const upcoming = shown.filter((e) => new Date(String(e.start_at)) >= at && live(e));
  const past = shown.filter((e) => new Date(String(e.start_at)) < at || !live(e)).reverse();
  const count = (status: string) => shown.filter((e) => e.status === status).length;
  return { next: upcoming.find(live) ?? null, previous: past.find((e) => live(e) && e.status !== 'no_show') ?? null, upcoming: upcoming.slice(0, limit), past: past.slice(0, limit),
    counts: { completed: count('completed'), no_show: count('no_show'), cancelled: count('cancelled_by_member') + count('cancelled_by_agency'), late_cancel: shown.filter((e) => e.late_cancel === true).length } };
}

const isoIntervals = (list: Interval[]) => list.map((i) => ({ start: new Date(i.start).toISOString(), end: new Date(i.end).toISOString() }));

/** When each person and room is busy. Only times are returned, never what the events are. */
export async function freeBusy(ctx: Ctx, input: { from: Date; to: Date; staffIds: string[]; resourceIds: string[] }) {
  const busy = await busyFor(ctx.agency.id, ctx.agency.timezone, { staffIds: input.staffIds, resourceIds: input.resourceIds }, input.from, input.to);
  const clip = (list: Interval[]) => merge(list.map((i) => ({ start: Math.max(i.start, input.from.getTime()), end: Math.min(i.end, input.to.getTime()) })));
  const staff = busyByParty(busy.filter((b) => b.kind !== 'out_of_office'), input.staffIds, (e) => e.staff_ids);
  const away = busyByParty(busy.filter((b) => b.kind === 'out_of_office'), input.staffIds, (e) => e.staff_ids);
  const rooms = busyByParty(busy, input.resourceIds, (e) => e.resource_ids);
  const working = await workingFor(ctx.agency.id, input.staffIds, input.from, input.to, ctx.agency.timezone);
  return {
    staff: Object.fromEntries(input.staffIds.map((id) => [id, { busy: isoIntervals(clip(staff[id] ?? [])), out_of_office: isoIntervals(clip(away[id] ?? [])), working_hours: working[id] ? isoIntervals(merge(working[id]!)) : null }])),
    resources: Object.fromEntries(input.resourceIds.map((id) => [id, { busy: isoIntervals(clip(rooms[id] ?? [])) }])),
  };
}

export interface FindTimeInput {
  from: Date; to: Date; duration_minutes: number; required_staff_ids: string[]; optional_staff_ids?: string[];
  /** Any one of these rooms must be free… */
  resource_ids?: string[];
  /** …or: any active room matching this description. */
  room?: { site_id?: string | null; min_capacity?: number | null; features?: string[] } | null;
  appointment_type_id?: string | null; program_id?: string | null; site_id?: string | null; modality?: string | null;
  step_minutes?: number; limit?: number; weekdays?: string[]; time_from?: string | null; time_to?: string | null; ignore_event_id?: string | null; ignore_working_hours?: boolean; spread?: boolean;
}

export async function findTime(ctx: Ctx, input: FindTimeInput): Promise<{ suggestions: Array<SuggestedTime & { start_at: string; end_at: string }>; rooms: Record<string, string> }> {
  if (!input.required_staff_ids.length && !input.resource_ids?.length) throw badRequest('Choose at least one person or room.');
  if (!(input.duration_minutes >= 5 && input.duration_minutes <= 1440)) throw badRequest('The length must be between 5 minutes and 24 hours.');
  const tz = ctx.agency.timezone;
  let roomIds = input.resource_ids ?? [];
  const roomNames: Record<string, string> = {};
  if (input.room) {
    const rooms = await query<{ id: string; name: string }>(
      `select id, name from o_schedule_resource where agency_id = $1 and deleted_at is null and coalesce(status, 'active') = 'active' and type = 'room' and ($2::uuid is null or site_id = $2::uuid) and ($3::numeric is null or capacity >= $3::numeric) and ($4::text[] is null or features @> $4::text[]) order by capacity nulls last, name`,
      [ctx.agency.id, input.room.site_id ?? null, input.room.min_capacity ?? null, input.room.features?.length ? input.room.features : null]);
    roomIds = rooms.map((r) => r.id);
    if (!roomIds.length) return { suggestions: [], rooms: {} };
  }
  if (roomIds.length) for (const r of await query<{ id: string; name: string }>(`select id, name from o_schedule_resource where agency_id = $1 and id = any($2::uuid[])`, [ctx.agency.id, roomIds])) roomNames[r.id] = r.name;
  const everyone = [...new Set([...input.required_staff_ids, ...(input.optional_staff_ids ?? [])])];
  const busy = await busyFor(ctx.agency.id, tz, { staffIds: everyone, resourceIds: roomIds }, new Date(input.from.getTime() - 6 * 3_600_000), new Date(input.to.getTime() + 6 * 3_600_000), { excludeIds: input.ignore_event_id ? [input.ignore_event_id] : [] });
  const working = input.ignore_working_hours ? {} : await workingFor(ctx.agency.id, everyone, input.from, input.to, tz);
  const [type] = input.appointment_type_id ? await query<{ buffer_before: number | null; buffer_after: number | null }>(`select buffer_before, buffer_after from o_appointment_type where agency_id = $1 and id = $2`, [ctx.agency.id, input.appointment_type_id]) : [];
  const want = { appointment_type_id: input.appointment_type_id, program_id: input.program_id, site_id: input.site_id, modality: input.modality };
  // Closed holidays, and any day-of-week / time-of-day limits, are taken out for everyone.
  const blocked: Interval[] = [];
  for (const h of await holidaysBetween(ctx.agency.id, localDate(input.from, tz), localDate(input.to, tz))) if (h.closed) blocked.push({ start: startOfDay(h.date, tz).getTime(), end: startOfDay(h.date, tz).getTime() + 25 * 3_600_000 });
  let allowed: Interval[] | null = null;
  if (input.weekdays?.length || input.time_from || input.time_to) {
    allowed = [];
    const s = parseTime(input.time_from ?? '00:00'); const e = input.time_to ? parseTime(input.time_to) : { h: 24, mi: 0 };
    for (let day = startOfDay(localDate(input.from, tz), tz).getTime(); day < input.to.getTime(); ) {
      const date = localDate(day + 12 * 3_600_000, tz); const d = parseDate(date);
      if (!input.weekdays?.length || input.weekdays.includes(WEEKDAYS[weekdayOf(d.y, d.m, d.d)]!)) {
        allowed.push({ start: fromLocal({ ...d, h: s.h, mi: s.mi, s: 0 }, tz).getTime(), end: e.h === 24 ? startOfDay(date, tz).getTime() + 86_400_000 : fromLocal({ ...d, h: e.h, mi: e.mi, s: 0 }, tz).getTime() });
      }
      day = startOfDay(new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10), tz).getTime();
    }
  }
  const party = (id: string): Party => {
    const blocks = working[id];
    let hours: Interval[] | null = blocks ? blocks.filter((b) => blockAllows(b.block, want)).map((b) => ({ start: b.start, end: b.end })) : null;
    if (allowed) hours = hours ? hours.flatMap((h) => allowed!.map((a) => ({ start: Math.max(h.start, a.start), end: Math.min(h.end, a.end) })).filter((x) => x.end > x.start)) : allowed;
    return { id, working: hours, busy: [...busy.filter((b) => b.staff_ids.includes(id)).map((b) => ({ start: b.start, end: b.end })), ...blocked] };
  };
  const required = input.required_staff_ids.length ? input.required_staff_ids.map(party) : [{ id: 'anyone', busy: blocked, working: allowed }];
  const suggestions = findTimes({
    from: input.from.getTime(), to: input.to.getTime(), durationMin: input.duration_minutes, stepMin: input.step_minutes ?? 15, required, optional: (input.optional_staff_ids ?? []).map(party),
    rooms: roomIds.length ? roomIds.map((id) => ({ id, busy: busy.filter((b) => b.resource_ids.includes(id)).map((b) => ({ start: b.start, end: b.end })) })) : undefined,
    limit: Math.min(input.limit ?? 10, 1500), notBefore: now().getTime(), bufferBeforeMin: Number(type?.buffer_before ?? 0), bufferAfterMin: Number(type?.buffer_after ?? 0), spreadTz: input.spread === false ? undefined : tz,
  });
  return { suggestions: suggestions.map((s) => ({ ...s, start_at: new Date(s.start).toISOString(), end_at: new Date(s.end).toISOString() })), rooms: roomNames };
}

/** The next open times for an appointment type, staff member by staff member. */
/** Open times that do not overlap each other, for drawing them as slots. */
function oneAfterAnother<T extends { start_at: string; end_at: string }>(slots: T[]): T[] {
  const out: T[] = [];
  for (const s of [...slots].sort((a, b) => a.start_at.localeCompare(b.start_at))) if (!out.length || s.start_at >= out[out.length - 1]!.end_at) out.push(s);
  return out;
}

export async function nextAvailable(ctx: Ctx, input: { appointment_type_id?: string | null; staff_ids?: string[]; site_id?: string | null; modality?: string | null; language?: string | null; /** The staff member lists every one of these on their profile. */ specialties?: string[]; populations?: string[]; weekdays?: string[]; time_from?: string | null; time_to?: string | null; from?: string; days?: number; duration_minutes?: number; per_staff?: number; /** Every open time, for a picker, instead of a few spread over the days. */ every?: boolean; /** With every: no two times overlap. */ back_to_back?: boolean }) {
  const [type] = input.appointment_type_id ? await query<{ default_duration: number; allowed_staff: string[] | null }>(`select default_duration, allowed_staff from o_appointment_type where agency_id = $1 and id = $2 and deleted_at is null`, [ctx.agency.id, input.appointment_type_id]) : [];
  let staffIds = input.staff_ids?.length ? input.staff_ids : type?.allowed_staff?.length ? type.allowed_staff : [];
  const asked = [input.specialties ?? [], input.populations ?? []]; const at = staffIds.length ? 3 : 2;
  const people = await query<{ user_id: string; name: string; languages: string[] }>(
    `select m.user_id, u.name, m.languages from staff_account m join "user" u on u.id = m.user_id left join o_staff_profile p on p.agency_id = m.agency_id and p.user_id = m.user_id and p.deleted_at is null where (cardinality($${at}::text[]) = 0 or p.specialties @> $${at}::text[]) and (cardinality($${at + 1}::text[]) = 0 or p.populations @> $${at + 1}::text[]) and m.agency_id = $1 and m.status = 'active' ${staffIds.length ? 'and m.user_id = any($2::text[])' : `and exists (select 1 from o_staff_availability a where a.agency_id = m.agency_id and a.staff_id = m.user_id and a.deleted_at is null)`} order by u.name`,
    staffIds.length ? [ctx.agency.id, staffIds, ...asked] : [ctx.agency.id, ...asked]);
  const language = input.language?.toLowerCase();
  // Staff who speak the member's language come first; when nobody lists it, everyone is offered and the answer says so.
  const speakers = language ? people.filter((p) => (p.languages ?? []).some((l) => l.toLowerCase() === language)) : people;
  const languageMatched = !language || speakers.length > 0;
  const matching = languageMatched ? speakers : people;
  staffIds = matching.map((p) => p.user_id).slice(0, 40);
  const from = input.from ? new Date(Math.max(edge(input.from, ctx.agency.timezone, false).getTime(), now().getTime())) : now();
  const to = new Date(from.getTime() + Math.min(Math.max(1, input.days ?? 30), 120) * 86_400_000);
  const duration = input.duration_minutes ?? Number(type?.default_duration ?? 60);
  const results = [];
  for (const staff of staffIds) {
    const found = await findTime(ctx, { from, to, duration_minutes: duration, required_staff_ids: [staff], appointment_type_id: input.appointment_type_id, site_id: input.site_id, modality: input.modality, weekdays: input.weekdays, time_from: input.time_from, time_to: input.time_to, limit: input.every ? 1500 : input.per_staff ?? 5, step_minutes: input.every ? 30 : 15, spread: input.every ? false : undefined });
    results.push({ staff_id: staff, staff_name: matching.find((p) => p.user_id === staff)?.name ?? null, slots: (input.back_to_back ? oneAfterAnother(found.suggestions) : found.suggestions).map((s) => ({ start_at: s.start_at, end_at: s.end_at })) });
  }
  results.sort((a, b) => (a.slots[0]?.start_at ?? '9').localeCompare(b.slots[0]?.start_at ?? '9'));
  // Nobody asked for by name and nobody with working hours: the screen says so, instead of "no open times".
  return { duration_minutes: duration, staff: results, language: language ?? null, language_matched: languageMatched, no_hours: !people.length && !input.staff_ids?.length && !type?.allowed_staff?.length && !asked.some((a) => a.length) };
}

/** Deleted entries from the last 30 days that the viewer could change. */
export async function trash(ctx: Ctx): Promise<Array<Record<string, unknown>>> {
  const rows = await query<EventRow>(`select * from ${TABLE} where agency_id = $1 and deleted_at is not null and deleted_at > $2 and coalesce((custom->>'_undone')::boolean, false) = false order by deleted_at desc limit 500`, [ctx.agency.id, new Date(now().getTime() - 30 * 86_400_000)]);
  const calendars = new Map((await loadCalendars(ctx.agency.id)).map((c) => [c.id, c]));
  const mine = rows.filter((r) => { const c = calendars.get(r.calendar_id); return c && eventAccess(ctx, calendarLevel(ctx, c), r).edit; });
  const shown = await presentAll(ctx, mine.map((row) => ({ row, start: row.start_at, end: row.end_at, key: null, seriesId: row.series_id, exception: Boolean(row.original_start) })));
  return shown.map((e): Record<string, unknown> => ({ ...e, deleted_at: mine.find((r) => r.id === e.id)?.deleted_at ?? null }));
}

/** Completed appointments with a member that still have no signed note after the agency's number of days. */
export async function missingNotes(ctx: Ctx, staffId?: string | null, only: { program_id?: string | null; site_id?: string | null } = {}) {
  const settings = schedulingSettings(ctx.agency);
  const cutoff = new Date(now().getTime() - settings.missing_note_days * 86_400_000);
  const rows = await query<EventRow>(
    `select t.* from ${TABLE} t left join o_note n on n.id = t.note_id and n.deleted_at is null
      where t.agency_id = $1 and t.deleted_at is null and t.kind = 'appointment' and t.status = 'completed' and t.member_id is not null and t.rrule is null and t.end_at < $2 and t.end_at > $3
        and (n.id is null or n.status not in ('signed', 'amended')) and ($4::text is null or t.staff_id = $4) and ($5::uuid is null or t.program_id = $5) and ($6::uuid is null or t.site_id = $6) order by t.end_at limit 500`,
    [ctx.agency.id, cutoff, new Date(now().getTime() - 365 * 86_400_000), staffId ?? null, only.program_id ?? null, only.site_id ?? null]);
  const events = (await presentAll(ctx, rows.map((row) => ({ row, start: row.start_at, end: row.end_at, key: null, seriesId: row.series_id, exception: Boolean(row.original_start) })))).filter((e) => e.access === 'details');
  return { after_days: settings.missing_note_days, not_confirmed: settings.not_confirmed.includes('missing_note_days'), events: events.map((e) => ({ ...e, days_since: Math.floor((now().getTime() - new Date(String(e.end_at)).getTime()) / 86_400_000) })) };
}

/** Things waiting for a decision: online booking requests, and time off to approve. */
export async function pendingRequests(ctx: Ctx) {
  const at = now();
  const rows = await loadRows(ctx.agency.id, at, new Date(at.getTime() + 365 * 86_400_000), { where: `t.kind = 'out_of_office' and t.approval_status = 'pending'` });
  const shown = await presentAll(ctx, rows.map((row) => ({ row, start: row.start_at, end: row.end_at, key: null, seriesId: row.rrule ? row.id : null, exception: false })));
  // What the time off would touch is shown before anyone approves it.
  const { affectedAppointments } = await import('./actions.js');
  const off = shown.filter((e) => e.kind === 'out_of_office' && e.approval_status === 'pending');
  return { time_off: await Promise.all(off.map(async (e) => ({ ...e, affected: await affectedAppointments(ctx, rows.find((r) => r.id === e.id)!) }))) };
}
