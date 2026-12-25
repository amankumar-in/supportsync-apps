// Everything that changes the calendar: create, move, edit one / following / all of a repeating
// entry, duplicate, cancel, reschedule, check-in to completion, notes, RSVP, bulk reassignment, undo.
// Saves go through the record engine so validation, the audit trail and record events all apply.
import { noteTypeFor } from './note-type.js';
import { rowOpened } from '../../platform/sensitive.js';
import { openTags } from '../../db/scope.js';
import { agencyToday, dayIn } from '../../lib/agency-date.js';
import { count } from '../../lib/words.js';
import { randomBytes } from 'node:crypto';
import { atOnce, query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { isUuid, type Ctx } from '../../lib/context.js';
import { badRequest, conflict, forbidden, notFound, fits } from '../../lib/errors.js';
import { fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { createRecord, deleteRecord, getRecord, mayPutMembers, updateRecord, visibleIds } from '../../platform/engine.js';
import { logChosen } from '../../platform/lookup-purposes.js';
import { getObject } from '../../platform/registry.js';
import { calendarLevel, canManageOthers, canOverrideConflicts, canWriteOn, ensurePersonalCalendar, eventAccess, isScheduler, loadCalendars, schedulingSettings, type CalendarRow, type Level } from './access.js';
import { matchWaitlist, type ConflictWarning, type WaitlistMatch } from './availability.js';
import { normalizeAttendees, normalizeEvent, occurrenceKeyPattern, type Attendee, type RosterEntry } from './event-rules.js';
import { ANSWERED, INACTIVE_STATUSES, ONE_DATE, asInstance, dayOfSeries, firstKey, conflictsFor, expandRows, findOccurrence, freshRow, loadEventRow, loadRows, oneBookingAtATime, overrideKey, parseInstanceId, partiesOf, presentAll, TABLE, tzOf, type Candidate, type EventRow, type Instance } from './events.js';
import { emailBooker, emailGuests, eventLink, formatWhen, messageMember, notifyUsers } from './notify.js';
import { titleOutside } from './access.js';
import { assertGroupService, groupLimit } from '../programs/groups.js';
import { capRule, expand, RecurrenceError, splitRule } from './rrule.js';
import { closeRecallsFor, reopenRecallsFor } from './front-desk.js';
import { releaseMakeups } from './group-roll.js';
import { afterMissedVisit, assertVisitBilling, payersOn } from './visit-rules.js';
import { addDays, daysBetween, fromLocal, localDate, localKey, parseDate, parseLocalKey, timeOf, toLocal } from './tz.js';
import { approvalFor, assertFreeDays, followCalendar } from '../workforce/time-off.js';
import { calledNameSql } from '../../platform/member-name.js';
import { registerDoor } from '../../platform/front-doors.js';

export class ScheduleConflict extends Error {
  constructor(public warnings: ConflictWarning[]) { super('This time has scheduling warnings.'); }
}

/** What a screen or the AI gets back when a time has warnings: the list, and that a reason lets it through. */
export const scheduleConflictBody = (error: ScheduleConflict) => ({ code: 'schedule_conflict', message: error.warnings.length === 1 ? error.warnings[0]!.message : `There are ${error.warnings.length} scheduling warnings for this time.`, warnings: error.warnings, can_override: true });

export interface WriteOptions {
  /** For a repeating entry: change only this occurrence, this and the following ones, or all of them. */
  scope?: 'this' | 'following' | 'all';
  /** Which occurrence the request is about ("YYYYMMDDTHHMMSS", from the event's `occurrence`). */
  occurrence?: string | null;
  /** The event's `version` when it was loaded; a mismatch means someone else changed it meanwhile. */
  version?: string | null;
  /** Reason for saving despite warnings. Without it, warnings stop the save. */
  override_reason?: string | null;
  /** For a new repeating entry: occurrences to leave out instead of overriding their warnings. */
  skip_occurrences?: string[];
  /** Tell guests (email with calendar file) and, when the agency has switched it on, the member. */
  notify?: boolean;
  notify_note?: string | null;
  check_conflicts?: boolean;
  /** Only the server sets it: the contact takes place now, so a warning about its time is recorded with the reason and needs no right to override. Credentials, authorizations and the agency's rules still do. */
  under_way?: boolean;
  /** Links only the server sets: the request a booking answers, the session a make-up replaces. */
  /** The recall this visit answers; without it, an open recall of the same type closes. */
  recall_id?: string | null;
  links?: { request_id?: string; makeup_for_id?: string };
}

// Fields only the server sets. Anything a client sends for them is ignored.
const SERVER_FIELDS = ['location_start', 'location_end', 'contact_confirmed_at', 'contact_confirmed_by', 'cancelled_by_party', 'agency_status', 'request_id', 'proposed_at', 'proposed_by', 'decline_reason', 'makeup_for_id', 'roll_call_at', 'roll_call_by', 'series_until', 'split_from_id', 'confirm_token', 'ics_uid', 'sequence', 'external_source', 'external_id', 'external_etag', 'telehealth_room', 'checked_in_at', 'checked_in_by', 'started_at', 'completed_at',
  'note_id', 'cancelled_by', 'cancelled_at', 'late_cancel', 'rescheduled_from_id', 'rescheduled_to_id', 'approved_by', 'booking_page_id', 'booked_online', 'conflict_override_by', 'conflict_override_reason',
  'confirmation_requested_at', 'confirmed_at', 'confirmed_via', 'series_id', 'original_start', 'exdates', 'id', 'agency_id', 'created_at', 'created_by', 'updated_at', 'updated_by', 'deleted_at'];
// Not carried over when an entry is copied (duplicate, reschedule, one changed occurrence, split series).
const COPY_EXCLUDE = new Set(['location_start', 'location_end', 'safety_user_id', 'safety_started_at', 'safety_expected_end', 'safety_ended_at', 'safety_contact_id', 'safety_alerted_at', 'contact_confirmed_at', 'contact_confirmed_by', 'cancelled_by_party', 'agency_status', 'request_id', 'proposed_at', 'proposed_by', 'decline_reason', 'makeup_for_id', 'roll_call_at', 'roll_call_by', 'rrule', 'exdates', 'series_id', 'original_start', 'series_until', 'split_from_id', 'ics_uid', 'confirm_token', 'sequence', 'external_source', 'external_id', 'external_etag',
  'note_id', 'checked_in_at', 'checked_in_by', 'started_at', 'completed_at', 'cancel_reason', 'cancel_note', 'cancelled_by', 'cancelled_at', 'late_cancel', 'no_show_reason', 'rescheduled_from_id', 'rescheduled_to_id',
  'reschedule_reason', 'rescheduled_by', 'confirmation_status', 'confirmation_requested_at', 'confirmed_at', 'confirmed_via', 'conflict_override_reason', 'conflict_override_by', 'number', 'booking_answers']);
const TIME_OFF_ONCE = 'Time off can’t repeat. For weekly hours off, change working hours or add blocked time.';
const same = (a: unknown, b: unknown) => { const v = (x: unknown) => (x instanceof Date ? x.toISOString() : x === undefined || x === '' ? null : x); const [p, q] = [v(a), v(b)]; return p === q || (typeof p === 'string' && typeof q === 'string' && !Number.isNaN(Date.parse(p)) && Date.parse(p) === Date.parse(q)); };
const TIME_FIELDS = ['start_at', 'end_at', 'all_day', 'start_date', 'end_date', 'time_zone', 'end_time_zone', 'rrule'];
const CONFLICT_FIELDS = [...TIME_FIELDS, 'staff_id', 'room_id', 'resource_ids', 'member_id', 'member_ids', 'attendees', 'appointment_type_id', 'show_as', 'authorization_id', 'kind', 'roster'];

const fieldDefs = () => getObject('calendar_event')!.fields;
const plain = (value: unknown) => (value instanceof Date ? value.toISOString() : value);

function copyFields(row: EventRow, extraExclude: string[] = []): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const field of fieldDefs()) {
    if (COPY_EXCLUDE.has(field.key) || extraExclude.includes(field.key) || field.type === 'autonumber') continue;
    const value = row[field.key];
    if (value !== null && value !== undefined) out[field.key] = plain(value);
  }
  // A copy taken from a series is another date: nobody answered it and nobody has come to it.
  if (row.rrule && ANSWERED.includes(String(out.status ?? ''))) out.status = 'scheduled';
  return out;
}

function clean(input: Record<string, unknown>): Record<string, unknown> {
  const out = { ...input };
  for (const key of SERVER_FIELDS) delete out[key];
  return out;
}

const save = (ctx: Ctx, id: string, patch: Record<string, unknown>, reason?: string, version?: string | null) =>
  updateRecord(ctx, 'calendar_event', id, patch, { system: true, reason, ...(version ? { version } : {}) });

// ---------- Undo ----------

/** Collects what an action is about to change so that it can be put back. */
export class UndoLog {
  private before = new Map<string, Record<string, unknown> | null>();
  constructor(private ctx: Ctx) {}
  /** Call before changing a stored entry. */
  async touch(id: string): Promise<void> {
    if (this.before.has(id)) return;
    const [row] = await openTags('calendar', () => query(`select * from ${TABLE} where agency_id = $1 and id = $2`, [this.ctx.agency.id, id]));
    if (row) this.before.set(id, row);
  }
  /** Every entry this action made or changed. */
  ids(): string[] { return [...this.before.keys()]; }
  /** Call after creating an entry (undo removes it). */
  created(id: string): void { if (!this.before.has(id)) this.before.set(id, null); }
  async save(summary: string, now_: EventRow[] = []): Promise<string | null> {
    if (!this.before.size) return null;
    // What an entry of a restricted case was called stands neither in the list of steps nor in the audit trail, and its former words are kept encrypted like the entry.
    const closed = [...this.before.values(), ...now_].filter((r): r is EventRow => Boolean((r?.sensitive_tags as string[] | null)?.length)); for (const r of closed) summary = summary.replaceAll(r.title, titleOutside(r));
    const ops = [...this.before.entries()].map(([id, before]) => ({ id, before }));
    const [row] = await openTags('calendar', () => query<{ id: string }>(`insert into calendar_undo (agency_id, user_id, summary, ops, created_at) values ($1,$2,$3,${closed.length ? 'ss_seal_json($4::jsonb, $1::uuid)' : '$4'},$5) returning id`, [this.ctx.agency.id, this.ctx.user.id, summary, JSON.stringify(ops), now()]));
    return row!.id;
  }
}

/** Puts back what one action changed. Only the person who did it can undo it, once, within a day. */
export async function undoAction(ctx: Ctx, undoId: string): Promise<{ summary: string; event_ids: string[] }> {
  const [entry] = await openTags('calendar', () => query<{ id: string; summary: string; ops: Array<{ id: string; before: Record<string, unknown> | null }>; created_at: Date; used_at: Date | null }>(
    `select * from calendar_undo where id = $1 and agency_id = $2 and user_id = $3`, [undoId, ctx.agency.id, ctx.user.id]));
  if (!entry) throw notFound('Undo step');
  if (entry.used_at) throw conflict('This change was already undone.');
  if (now().getTime() - entry.created_at.getTime() > 86_400_000) throw badRequest('This change is too old to undo. Edit the entry instead.');
  const at = now();
  const fields = fieldDefs().filter((f) => f.type !== 'autonumber');
  // These are the entries that this person changed a moment ago; somebody who booked for a restricted program takes it back without opening anything.
  await openTags('calendar', async () => { for (const op of [...entry.ops].reverse()) {
    if (op.before === null) {
      // The action created this row; undoing it removes it. It is marked so it does not show up in the trash as if someone had deleted it.
      await query(`update ${TABLE} set deleted_at = $3, updated_at = $3, updated_by = $4, custom = coalesce(custom, '{}'::jsonb) || '{"_undone": true}'::jsonb where id = $1 and agency_id = $2`, [op.id, ctx.agency.id, at, ctx.user.id]);
      continue;
    }
    const params: unknown[] = [op.id, ctx.agency.id, at, ctx.user.id, op.before.deleted_at ?? null, op.before.owner_id ?? null];
    const sets = fields.filter((f) => !f.custom).map((f) => {
      const value = op.before![f.key] ?? null;
      params.push(f.type === 'json' && value !== null ? JSON.stringify(value) : value);
      return `"${f.key}" = $${params.length}`;
    });
    params.push(JSON.stringify(op.before.custom ?? {}));
    await query(`update ${TABLE} set updated_at = $3, updated_by = $4, deleted_at = $5, owner_id = $6, custom = $${params.length}, ${sets.join(', ')} where id = $1 and agency_id = $2`, params);
  } });
  await query(`update calendar_undo set used_at = $2 where id = $1`, [entry.id, at]);
  for (const op of entry.ops) if (op.before === null) await reopenRecallsFor(ctx, op.id);
  await followCalendar(ctx, entry.ops.map((o) => o.id));
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'calendar_event', recordId: entry.ops[0]?.id ?? null, summary: `Undid: ${entry.summary}`, ip: ctx.ip, userAgent: ctx.userAgent });
  return { summary: entry.summary, event_ids: entry.ops.map((o) => o.id) };
}

// ---------- Shared pieces ----------

async function calendarOf(ctx: Ctx, calendarId: string): Promise<{ calendar: CalendarRow; level: Level }> {
  const [calendar] = await loadCalendars(ctx.agency.id, [calendarId]);
  if (!calendar) throw notFound('Calendar');
  return { calendar, level: calendarLevel(ctx, calendar) };
}

async function assertCanEdit(ctx: Ctx, row: EventRow): Promise<void> {
  const { level } = await calendarOf(ctx, row.calendar_id);
  const access = eventAccess(ctx, level, row);
  if (access.see !== 'details') throw notFound('Calendar entry');
  if (!access.edit) throw forbidden('You can see this entry but not change it.');
  if (row.external_source === 'ical') throw badRequest('This entry comes from a subscribed outside calendar and can only be changed there.');
}

/** For reading: an entry this person would only see as "Busy" stays closed, whichever page asks. */
export async function assertCanSee(ctx: Ctx, row: EventRow): Promise<void> {
  const { level } = await calendarOf(ctx, row.calendar_id);
  if (eventAccess(ctx, level, row).see !== 'details') throw notFound('Calendar entry');
}

async function requireRow(ctx: Ctx, id: string): Promise<EventRow> {
  const row = await loadEventRow(ctx.agency.id, id);
  if (!row) throw notFound('Calendar entry');
  return row;
}

/** Warnings that are only about when something is booked. */
const ABOUT_TIME = new Set(['staff_double_booked', 'member_double_booked', 'buffer', 'time_off', 'holiday', 'outside_working_hours', 'notice', 'daily_limit', 'weekly_limit', 'block_limit']);

function enforceWarnings(ctx: Ctx, warnings: ConflictWarning[], options: WriteOptions): void {
  if (!warnings.length) return;
  // What the agency's rules refuse cannot be overridden with a reason.
  if (warnings.some((w) => w.blocking)) throw new ScheduleConflict(warnings);
  const reason = options.override_reason?.trim();
  if (!reason) throw new ScheduleConflict(warnings);
  // A question (an unusually long visit) is answered by saying yes. It needs no right to override.
  if (warnings.every((w) => w.ask)) return;
  if (warnings.some((w) => w.code === 'authorization') && !ctx.can('scheduling.override_authorization')) throw forbidden('Your role does not allow you to book past an authorization. Ask a supervisor.');
  if (options.under_way && warnings.every((w) => ABOUT_TIME.has(w.code))) return;
  if (!canOverrideConflicts(ctx)) throw forbidden('Your role does not allow scheduling over these warnings. Pick another time or ask a supervisor.');
}

/** Everybody and every room this entry takes time of. */
const takenBy = (row: EventRow): string[] => { const p = partiesOf(row); return [...p.staff_ids, ...p.resource_ids, ...p.member_ids]; };

/** A visit that keeps the length it had was asked about when it got it, so it is not asked again. */
function keptLength(warnings: ConflictWarning[], after: EventRow, before: EventRow): ConflictWarning[] {
  const length = (e: EventRow) => e.end_at.getTime() - e.start_at.getTime();
  return length(after) === length(before) ? warnings.filter((w) => !w.ask) : warnings;
}

/** True when a change would move an entry in time or give it to another person, room or member. */
function movesIt(row: EventRow, patch: Record<string, unknown>): boolean {
  const same = (a: unknown, b: unknown) => (a instanceof Date || b instanceof Date || /^\d{4}-\d{2}-\d{2}T/.test(String(a ?? ''))
    ? (a ? new Date(a as string | Date).getTime() : null) === (b ? new Date(b as string | Date).getTime() : null)
    : String(a ?? '') === String(b ?? ''));
  return ['start_at', 'end_at', 'staff_id', 'room_id', 'member_id', 'rrule'].some((k) => k in patch && !same(patch[k], (row as unknown as Record<string, unknown>)[k]));
}

/** The times a stored or proposed entry would take up, for the conflict check (a repeating entry gives its next occurrences). */
function candidatesOf(ctx: Ctx, row: EventRow, options: { excludeId?: string | null; seriesId?: string | null; skip?: string[]; /** The series whose visits from this moment on these dates stand in place of. */ replaces?: { id: string; from: Date } } = {}): Candidate[] {
  const base = { ...partiesOf(row), kind: row.kind, show_as: row.show_as, location_type: row.location_type, all_day: row.all_day === true, appointment_type_id: row.appointment_type_id, authorization_id: row.authorization_id, program_id: (row as { program_id?: string | null }).program_id ?? null, site_id: (row as { site_id?: string | null }).site_id ?? null, room_id: row.room_id ?? null, service_code: (row as { service_code?: string | null }).service_code ?? null, travel_minutes_before: Number(row.travel_minutes_before ?? 0), travel_minutes_after: Number(row.travel_minutes_after ?? 0), id: options.excludeId ?? null, seriesId: options.seriesId ?? null };
  if (!row.rrule) return [{ ...base, start: row.start_at, end: row.end_at }];
  const tz = tzOf(row, ctx.agency.timezone);
  const duration = row.end_at.getTime() - row.start_at.getTime();
  const from = new Date(Math.max(row.start_at.getTime(), now().getTime() - 86_400_000));
  const occurrences = expand({ rrule: row.rrule, dtstart: toLocal(row.start_at, tz), tz, from, to: new Date(from.getTime() + 370 * 86_400_000), exdates: [...(row.exdates ?? []), ...(options.skip ?? [])], limit: 60 });
  // What the series already holds from there on is not counted a second time against an authorization.
  const replaces = options.replaces && { id: options.replaces.id, from: new Date(Math.max(options.replaces.from.getTime(), now().getTime() - 86_400_000)), to: occurrences.length >= 60 ? occurrences[occurrences.length - 1]!.start : null };
  return occurrences.map((o) => ({ ...base, start: o.start, end: new Date(o.start.getTime() + duration), occurrence: o.key, ...(replaces ? { replaces } : {}) }));
}

/** A row as it would be after a change, with times normalised the same way the save will do it. */
function merged(ctx: Ctx, row: EventRow | null, patch: Record<string, unknown>): { next: Record<string, unknown>; row: EventRow } {
  const next = { ...patch };
  normalizeEvent(next, row, ctx.agency.timezone);
  const out = { ...(row ?? {}), ...next } as EventRow;
  for (const key of ['start_at', 'end_at', 'original_start', 'series_until'] as const) if (typeof out[key] === 'string') (out as Record<string, unknown>)[key] = new Date(out[key] as unknown as string);
  return { next, row: out };
}

export interface ActionResult {
  event: Record<string, unknown> | null;
  /** Other entries the action created or changed (for example the new half of a split series). */
  related: Array<Record<string, unknown>>;
  /** Warnings that were overridden with a reason. */
  warnings: ConflictWarning[];
  /** Pass to POST /api/calendar/undo to put everything back. */
  undo_id: string | null;
  [extra: string]: unknown;
}

async function finish(ctx: Ctx, undo: UndoLog, summary: string, ids: string[], extra: Record<string, unknown> = {}): Promise<ActionResult> {
  await followCalendar(ctx, undo.ids());
  const rows = (await Promise.all([...new Set(ids)].map((id) => freshRow(ctx.agency.id, id)))).filter((r): r is EventRow => Boolean(r));
  const presented = await presentAll(ctx, rows.map(asInstance));
  return { event: presented.find((e) => e.id === ids[0]) ?? null, related: presented.filter((e) => e.id !== ids[0]), warnings: [], undo_id: await undo.save(summary, rows), ...extra };
}

/** Someone who booked online, and is no member, hears of a new time or a cancellation of a time still ahead, unless staff say not to. */
async function tellBooker(ctx: Ctx, row: EventRow, what: 'updated' | 'cancelled', notify?: boolean): Promise<void> {
  if (notify !== false && row.booked_online && !row.member_id && row.start_at > now()) await emailBooker(ctx.agency, row, what);
}

async function tellOthers(ctx: Ctx, row: EventRow, what: 'invited' | 'updated' | 'cancelled', options: WriteOptions, summary: string): Promise<void> {
  const tz = ctx.agency.timezone;
  const others = [row.staff_id, ...(row.attendees ?? []).map((a) => a.user_id)].filter((id) => id && id !== ctx.user.id);
  await notifyUsers(ctx.agency.id, others, { title: summary.replaceAll(row.title, titleOutside(row)), body: `${titleOutside(row)} · ${formatWhen(row.start_at, tz, row.all_day === true).text}`, link: eventLink(row, tz) });
  if (!options.notify) return;
  await emailGuests(ctx.agency, ctx.user, row, what, options.notify_note);
  const settings = schedulingSettings(ctx.agency).notify_member;
  const purpose = what === 'invited' ? 'created' : what === 'updated' ? 'changed' : 'cancelled';
  const [type] = row.appointment_type_id ? await query<{ member_messages: string | null }>(`select member_messages from o_appointment_type where agency_id = $1 and id = $2`, [ctx.agency.id, row.appointment_type_id]) : [];
  const wanted = type?.member_messages === 'on' || (type?.member_messages !== 'off' && settings[purpose]);
  if (row.kind === 'appointment' && row.member_id && wanted) await messageMember(ctx.agency, row, row.member_id, purpose);
}

/** People who are out of the office (with "decline automatically" on) are marked as declined when invited. */
async function applyAutoDecline(ctx: Ctx, attendees: Attendee[], start: Date, end: Date): Promise<Attendee[]> {
  const pending = attendees.filter((a) => a.user_id && a.rsvp === null).map((a) => a.user_id!);
  if (!pending.length) return attendees;
  const away = (await loadRows(ctx.agency.id, start, end, { staffIds: pending, where: `t.kind = 'out_of_office' and t.auto_decline is true and (coalesce(t.approval_status, 'not_needed') in ('not_needed', 'approved') or (t.approval_status = 'pending' and t.time_off_type = 'sick'))` }));
  if (!away.length) return attendees;
  const { instances } = await expandRows(ctx.agency.id, away, start, end, ctx.agency.timezone);
  const messages = new Map<string, string>();
  for (const i of instances) if (i.row.staff_id) messages.set(i.row.staff_id, String(i.row.out_of_office_message ?? 'Out of the office.'));
  return attendees.map((a) => (a.user_id && a.rsvp === null && messages.has(a.user_id) ? { ...a, rsvp: 'no' as const, rsvp_note: messages.get(a.user_id), responded_at: now().toISOString() } : a));
}

/** The members an entry names: the one it is for, others who come along, and those on the roster. */
const membersOn = (e: { member_id?: unknown; member_ids?: unknown; roster?: unknown }): string[] => [e.member_id, ...(Array.isArray(e.member_ids) ? e.member_ids : []), ...(Array.isArray(e.roster) ? (e.roster as Array<{ member_id?: unknown }>).map((r) => r?.member_id) : [])]
  .filter((id): id is string => typeof id === 'string' && isUuid(id));
const logAll = async (ctx: Ctx, members: string[], eventId: string) => { for (const id of members) await logChosen(ctx, id, 'calendar_event', eventId); };

// ---------- Create ----------

/** `known`: members that an earlier step already decided on, such as those of the entry being copied. */
export async function createEvent(ctx: Ctx, input: Record<string, unknown>, options: WriteOptions = {}, known: string[] = []): Promise<ActionResult> {
  if (!ctx.can('calendar_event.create')) throw forbidden('Your role does not allow you to add calendar entries.');
  const data: Record<string, unknown> = { ...clean(input), ...options.links };
  const kind = String(data.kind ?? 'appointment');
  data.kind = kind;
  assertGroupService(ctx, data.group_service);
  const chosen = options.links ? [] : await mayPutMembers(ctx, 'calendar_event', membersOn(data).filter((id) => !known.includes(id)));
  // A visit booked on a case belongs to the case's program, so nobody picks it again.
  if (typeof data.episode_id === 'string' && !data.program_id) {
    const [episode] = await query<{ program_id: string | null }>(`select program_id from o_episode where id = $1 and agency_id = $2 and deleted_at is null`, [data.episode_id, ctx.agency.id]);
    if (episode?.program_id) data.program_id = episode.program_id;
  }
  // The visit is tied to the member's health plan on that day (their active coverage, by rank), for billing and for hours kept for a plan.
  if (kind === 'appointment' && typeof data.member_id === 'string' && !data.payer_id && data.start_at) {
    const payers = await payersOn(ctx, data.member_id, dayIn(ctx.agency.timezone, new Date(String(data.start_at))));
    if (data.self_pay !== true) for (const [i, key] of ['payer_id', 'payer_2_id', 'payer_3_id'].entries()) if (data[key] === undefined && payers[i]) data[key] = payers[i];
  }
  // An appointment is a visit with a member: it leads to a note and a claim. Group sessions list their
  // members on the roster; online bookings start from a lead until the person becomes a member.
  if (kind === 'appointment' && !data.member_id && !data.is_group && !data.lead_id) {
    throw badRequest('Choose the member this appointment is for. For a meeting without a member, choose "Event" instead.');
  }

  let calendar: CalendarRow;
  if (data.calendar_id) calendar = (await calendarOf(ctx, String(data.calendar_id))).calendar;
  else calendar = await ensurePersonalCalendar(ctx, typeof data.staff_id === 'string' && data.staff_id ? data.staff_id : ctx.user.id);
  calendar = (await staffCalendar(ctx, kind, data.staff_id, calendar)) ?? calendar;
  const level = calendarLevel(ctx, calendar);
  if (level === 'none') throw notFound('Calendar');
  if (!canWriteOn(ctx, calendar, level, kind)) throw forbidden(calendar.type === 'external' ? 'Entries cannot be added to a subscribed outside calendar.' : 'This calendar is shared with you as view only.');
  data.calendar_id = calendar.id;

  const [type] = data.appointment_type_id ? await query<Record<string, unknown>>(`select * from o_appointment_type where agency_id = $1 and id = $2 and deleted_at is null`, [ctx.agency.id, data.appointment_type_id]) : [];
  if (data.appointment_type_id && !type) throw badRequest('Choose an appointment type from the list.');
  if (type) {
    if (!data.end_at && data.start_at && data.all_day !== true) data.end_at = new Date(new Date(String(data.start_at)).getTime() + Number(type.default_duration ?? 60) * 60000).toISOString();
    for (const [from, to] of [['service_code', 'service_code'], ['place_of_service', 'place_of_service'], ['default_location_type', 'location_type']] as const) if (data[to] === undefined && type[from]) data[to] = type[from];
    if (data.is_group === true) { if (!type.group_allowed) throw badRequest(`"${String(type.name)}" is not set up for group sessions.`); if (data.capacity === undefined && type.capacity) data.capacity = type.capacity; }
    if (data.location_type === 'telehealth' && type.telehealth_allowed === false) throw badRequest(`"${String(type.name)}" is not set up for video visits.`);
  }
  if (!data.title) data.title = type?.name ?? { appointment: 'Appointment', event: '(No title)', out_of_office: 'Out of office', focus_time: 'Focus time', blocked: 'Blocked' }[kind] ?? 'Entry';
  if (data.staff_id === undefined) data.staff_id = calendar.type === 'personal' ? calendar.staff_id : kind === 'appointment' ? ctx.user.id : null;
  if (calendar.resource_id && !data.room_id) data.room_id = calendar.resource_id;
  if (calendar.program_id && data.program_id === undefined) data.program_id = calendar.program_id;
  // A visit with a member carries the member's open episode, its program and its current approved authorization.
  if (kind === 'appointment' && typeof data.member_id === 'string') {
    // The member's interpreter need and language come from the chart unless the person booking says otherwise.
    if (data.interpreter_needed === undefined || data.language === undefined || data.transportation_needed === undefined) {
      const [m] = await query<{ interpreter_needed: boolean | null; spoken_language: string | null; transportation_needed: boolean | null }>(`select interpreter_needed, spoken_language, transportation_needed from o_member where agency_id = $1 and id = $2 and deleted_at is null`, [ctx.agency.id, data.member_id]);
      if (m && data.interpreter_needed === undefined && m.interpreter_needed === true) data.interpreter_needed = true;
      if (m && data.transportation_needed === undefined && m.transportation_needed === true) data.transportation_needed = true;
      if (m && data.language === undefined && m.spoken_language && (m.interpreter_needed === true || data.interpreter_needed === true)) data.language = m.spoken_language;
    }
    if (!data.episode_id) {
      const open = await query<{ id: string; program_id: string | null }>(`select id, program_id from o_episode where agency_id = $1 and member_id = $2 and deleted_at is null and coalesce(stage, 'referral') in ('referral','outreach','enrolled','closing') limit 2`, [ctx.agency.id, data.member_id]);
      if (open.length === 1) { data.episode_id = open[0]!.id; if (!data.program_id && open[0]!.program_id) data.program_id = open[0]!.program_id; }
    }
    if (!data.authorization_id && typeof data.episode_id === 'string' && typeof data.start_at === 'string') {
      const [auth] = await query<{ id: string }>(`select id from o_authorization where agency_id = $1 and episode_id = $2 and deleted_at is null and status in ('approved','partial') and coalesce(type, 'initial') <> 'outreach' and (start_date is null or start_date <= $3::date) and (end_date is null or end_date >= $3::date) order by start_date desc nulls last limit 1`,
        [ctx.agency.id, data.episode_id, localDate(new Date(data.start_at), ctx.agency.timezone)]);
      if (auth) data.authorization_id = auth.id;
    }
  }
  if (calendar.site_id && data.site_id === undefined) data.site_id = calendar.site_id;
  if (!data.time_zone) data.time_zone = calendar.time_zone || (ctx.membership.preferences.calendar as { time_zone?: string } | undefined)?.time_zone || ctx.agency.timezone;
  if (kind === 'out_of_office') {
    if (data.rrule) throw badRequest(TIME_OFF_ONCE);
    data.approval_status = approvalFor(ctx, data.staff_id); if (data.approval_status === 'approved') data.approved_by = ctx.user.id;
    if (data.approval_status === 'pending' && !data.time_off_type) throw fieldError('time_off_type', 'Time off type is required.');
    if (data.auto_decline === undefined) data.auto_decline = true;
    if (data.staff_id) { const probe = merged(ctx, null, data).row; await assertFreeDays(ctx, String(data.staff_id), localDate(probe.start_at, ctx.agency.timezone), localDate(probe.end_at.getTime() - 1, ctx.agency.timezone), probe.all_day !== true); }
  }
  if (kind !== 'appointment' && kind !== 'event' && data.show_as === undefined) data.show_as = 'busy';
  if (data.location_type === 'telehealth' && !data.telehealth_url) data.telehealth_room = randomBytes(12).toString('base64url');
  if (data.roster !== undefined) data.roster = normalizeRoster(data.roster, [], Number(data.capacity ?? 0) || null);
  if (options.skip_occurrences?.length) {
    if (options.skip_occurrences.some((k) => !occurrenceKeyPattern.test(k))) throw badRequest('The dates to skip could not be read.');
    data.exdates = options.skip_occurrences;
  }
  delete data.cap_to_authorization;
  const draft = data.rrule && data.authorization_id ? merged(ctx, null, data).row : null;
  const stops = draft ? await endAtAuthorization(ctx, draft) : null;
  if (stops) data.rrule = stops.rrule;

  const probe = merged(ctx, null, data).row;
  await assertVisitBilling(ctx, probe);
  if (data.attendees !== undefined) data.attendees = await applyAutoDecline(ctx, normalizeAttendees(data.attendees), probe.start_at, probe.end_at);
  const { saved, warnings } = await atOnce(async () => {
    // Two people who save at the same moment: the second one waits here, and then sees the first visit.
    await oneBookingAtATime(ctx.agency.id, takenBy(probe));
    const warnings = options.check_conflicts === false ? [] : await conflictsFor(ctx, candidatesOf(ctx, probe));
    enforceWarnings(ctx, warnings, options);
    const over = warnings.filter((w) => !w.ask);
    if (over.length) Object.assign(data, { conflict_override_reason: options.override_reason!.trim().slice(0, 500), conflict_override_by: ctx.user.id });
    const saved = await createRecord(ctx, 'calendar_event', data, { system: true, reason: over.length ? `Scheduled over ${over.length === 1 ? 'a warning' : `${count(over.length, 'warning')}`}: ${options.override_reason!.trim()}` : undefined });
    return { saved, warnings };
  });
  const undo = new UndoLog(ctx);
  undo.created(saved.id); await logAll(ctx, chosen, saved.id);
  const row = (await freshRow(ctx.agency.id, saved.id))!;
  await tellOthers(ctx, row, 'invited', options, `${ctx.user.name} added "${row.title}" to your calendar`);
  const extra: Record<string, unknown> = { warnings, ...(stops ? { ends_with_authorization: stops.ends } : {}) };
  if (row.kind === 'appointment' && row.status !== 'requested') await closeRecallsFor(ctx, row, options.recall_id);
  const made = await bookingTasks(ctx, row, type);
  if (made.length) extra.tasks = made;
  if (row.kind === 'out_of_office') {
    const affected = extra.affected = await affectedAppointments(ctx, row);
    if (row.approval_status !== 'pending') await askToRebook(ctx, row, affected as Array<Record<string, unknown>>);
  }
  if (row.rrule && row.skip_holidays) extra.skipped_holidays = (await expandRows(ctx.agency.id, [row], row.start_at, new Date(row.start_at.getTime() + 370 * 86_400_000), ctx.agency.timezone)).skippedHolidays;
  return finish(ctx, undo, `Added "${row.title}"`, [saved.id], extra);
}

/** Tasks the appointment type asks for at booking: arrange an interpreter, request a ride. One of each per appointment. */
async function bookingTasks(ctx: Ctx, row: EventRow, type: Record<string, unknown> | null | undefined): Promise<string[]> {
  if (row.kind !== 'appointment' || !row.member_id || !type) return [];
  const { createTask } = await import('../clinical/common.js');
  const tz = row.time_zone || ctx.agency.timezone;
  const when = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(row.start_at);
  const due = localDate(new Date(Math.max(now().getTime(), row.start_at.getTime() - 2 * 86_400_000)), tz);
  const out: string[] = [];
  if (type.interpreter_task === true && row.interpreter_needed === true) {
    const language = row.language ? String(row.language).replace(/_/g, ' ') : null;
    await createTask(ctx, { subject: `Arrange an interpreter${language ? ` (${language})` : ''} for the appointment on ${when}`, assignee_id: ctx.user.id, member_id: row.member_id, episode_id: row.episode_id, due_date: due, type: 'follow_up', source: 'Calendar', source_key: `interpreter:${row.id}` });
    out.push('Arrange an interpreter');
  }
  if (type.ride_task === true && row.transportation_needed === true) {
    await createTask(ctx, { subject: `Request a ride for the appointment on ${when}`, assignee_id: ctx.user.id, member_id: row.member_id, episode_id: row.episode_id, due_date: due, type: 'follow_up', source: 'Calendar', source_key: `ride:${row.id}` });
    out.push('Request a ride');
  }
  return out;
}

/** Appointments a person already has during their time off, so they can be moved. */
export async function affectedAppointments(ctx: Ctx, timeOff: EventRow): Promise<Array<Record<string, unknown>>> {
  if (!timeOff.staff_id) return [];
  const to = timeOff.rrule ? new Date(timeOff.start_at.getTime() + 180 * 86_400_000) : timeOff.end_at;
  const blocks = (await expandRows(ctx.agency.id, [timeOff], timeOff.start_at, to, ctx.agency.timezone)).instances;
  const rows = await loadRows(ctx.agency.id, timeOff.start_at, to, { staffIds: [timeOff.staff_id], tagged: true, where: `t.kind = 'appointment' and t.status in ('requested', 'scheduled', 'confirmed')` });
  const { instances } = await expandRows(ctx.agency.id, rows, timeOff.start_at, to, ctx.agency.timezone);
  return presentAll(ctx, instances.filter((i) => blocks.some((b) => i.start < b.end && b.start < i.end)));
}

/** One task for the visits that still stand on approved time off, so none is forgotten. It names no member: each link opens the visit. */
async function askToRebook(ctx: Ctx, timeOff: EventRow, visits: Array<Record<string, unknown>>): Promise<void> {
  if (!visits.length || !timeOff.staff_id) return;
  const { createTask } = await import('../clinical/common.js');
  const [person] = await query<{ name: string }>(`select name from "user" where id = $1`, [timeOff.staff_id]);
  await createTask(ctx, {
    subject: `Rebook or hand over ${count(visits.length, 'visit')} during ${person?.name ?? 'a colleague'}’s time off`, assignee_id: ctx.user.id, due_date: agencyToday(ctx), type: 'follow_up', source: 'Calendar', source_key: `timeoff:${timeOff.id}:rebook`,
    lines: visits.slice(0, 40).map((v) => ({ open: `Visit on ${formatWhen(new Date(String(v.start_at)), ctx.agency.timezone, false).text}`, to: eventLink({ id: String(v.instance_id ?? v.id), start_at: new Date(String(v.start_at)) }, ctx.agency.timezone) })),
  });
}

// ---------- Update, move, resize ----------

/** An appointment is on the calendar of the person who gives it. Another person's own calendar is never right for it; a shared or room calendar is left alone. */
async function staffCalendar(ctx: Ctx, kind: string, staffId: unknown, on: CalendarRow | undefined): Promise<CalendarRow | null> {
  if (kind !== 'appointment' || typeof staffId !== 'string' || !staffId || on?.type !== 'personal' || on.staff_id === staffId) return null;
  return ensurePersonalCalendar(ctx, staffId);
}

async function plainUpdate(ctx: Ctx, row: EventRow, patch: Record<string, unknown>, options: WriteOptions, undo: UndoLog, conflictOptions: { seriesId?: string | null } = {}): Promise<{ row: EventRow; warnings: ConflictWarning[] }> {
  const data = { ...patch };
  assertGroupService(ctx, data.group_service, row.group_service);
  if (data.staff_id !== undefined || data.calendar_id !== undefined) {
    const [on] = await loadCalendars(ctx.agency.id, [String(data.calendar_id ?? row.calendar_id)]);
    const own = await staffCalendar(ctx, String(data.kind ?? row.kind), data.staff_id === undefined ? row.staff_id : data.staff_id, on);
    if (own) data.calendar_id = own.id;
  }
  if (data.calendar_id !== undefined && data.calendar_id !== row.calendar_id) {
    const { calendar, level } = await calendarOf(ctx, String(data.calendar_id));
    if (!canWriteOn(ctx, calendar, level, String(data.kind ?? row.kind))) throw forbidden('You cannot move entries to that calendar.');
  }
  if (data.roster !== undefined) data.roster = normalizeRoster(data.roster, row.roster ?? [], Number(data.capacity ?? row.capacity ?? 0) || null);
  if (data.location_type === 'telehealth' && !row.telehealth_room && !(data.telehealth_url ?? row.telehealth_url)) data.telehealth_room = randomBytes(12).toString('base64url');
  let after = merged(ctx, row, data).row;
  if (after.rrule && after.authorization_id && ['rrule', 'authorization_id', 'start_at'].some((k) => k in data)) {
    const stops = await endAtAuthorization(ctx, after);
    if (stops) { data.rrule = stops.rrule; after = merged(ctx, row, data).row; }
  }
  if (data.attendees !== undefined) data.attendees = await applyAutoDecline(ctx, normalizeAttendees(data.attendees), after.start_at, after.end_at);
  const checked = options.check_conflicts !== false && CONFLICT_FIELDS.some((k) => k in data);
  const write = async (): Promise<ConflictWarning[]> => {
    let warnings: ConflictWarning[] = [];
    if (checked) {
      await oneBookingAtATime(ctx.agency.id, takenBy(after));
      const series = row.rrule ? { replaces: { id: row.id, from: after.start_at < row.start_at ? after.start_at : row.start_at }, skip: [...await keptDays(ctx, row.id, row, after), ...(options.skip_occurrences ?? [])] } : {};
      warnings = await conflictsFor(ctx, candidatesOf(ctx, row.rrule ? { ...after, exdates: [] } : after, { excludeId: row.id, seriesId: conflictOptions.seriesId ?? (row.rrule ? row.id : null), ...series }));
      warnings = keptLength(warnings, after, row);
      enforceWarnings(ctx, warnings, options);
      // The note on the entry describes the current time and people: an earlier override no longer applies once nothing conflicts.
      if (warnings.some((w) => !w.ask)) Object.assign(data, { conflict_override_reason: options.override_reason!.trim().slice(0, 500), conflict_override_by: ctx.user.id });
      else if (row.conflict_override_reason) Object.assign(data, { conflict_override_reason: null, conflict_override_by: null });
    }
    await undo.touch(row.id);
    await save(ctx, row.id, data, warnings.length ? `Scheduled over ${warnings.length === 1 ? 'a warning' : `${count(warnings.length, 'warning')}`}: ${options.override_reason!.trim()}` : undefined, options.version);
    return warnings;
  };
  const warnings = checked ? await atOnce(write) : await write();
  return { row: (await freshRow(ctx.agency.id, row.id))!, warnings };
}

const toLocalKey = (ctx: Ctx, row: EventRow, at: Date) => localKey(toLocal(at, tzOf(row, ctx.agency.timezone)));

/** Where a date of a series stands after the series as a whole has moved. */
function keyShift(ctx: Ctx, before: EventRow, after: EventRow): (key: string) => string {
  const b = toLocal(before.start_at, tzOf(before, ctx.agency.timezone));
  const a = toLocal(after.start_at, tzOf(after, ctx.agency.timezone));
  const days = daysBetween(b, a);
  return (key) => localKey({ ...addDays(parseLocalKey(key), days), h: a.h, mi: a.mi, s: a.s });
}

/** The dates of a series that the pattern does not fill, as they stand after a change: taken out, or with a row of their own. */
export async function keptDays(ctx: Ctx, seriesId: string, before: EventRow, after: EventRow, from?: Date): Promise<string[]> {
  const rows = await query<EventRow>(`select * from ${TABLE} where agency_id = $1 and deleted_at is null and series_id = $2 and original_start is not null ${from ? 'and original_start >= $3' : ''}`, from ? [ctx.agency.id, seriesId, from] : [ctx.agency.id, seriesId]);
  const tz = tzOf(before, ctx.agency.timezone);
  return [...(before.exdates ?? []).filter((k) => !from || k >= toLocalKey(ctx, before, from)), ...rows.map((o) => overrideKey(o, tz)!)].map(keyShift(ctx, before, after));
}

/** Gives one occurrence of a series its own stored row, so it can differ from the rest. */
export async function materialize(ctx: Ctx, master: EventRow, key: string, undo: UndoLog): Promise<EventRow> {
  if (!occurrenceKeyPattern.test(key)) throw badRequest('That occurrence wasn’t found.');
  const occurrence = findOccurrence(master, key, ctx.agency.timezone);
  if (!occurrence || (master.exdates ?? []).includes(key)) throw notFound('That occurrence of the repeating entry');
  const [existing] = await openTags('calendar', () => query<EventRow>(`select * from ${TABLE} where agency_id = $1 and deleted_at is null and series_id = $2 and original_start = $3`, [ctx.agency.id, master.id, occurrence.start]));
  // Nobody makes a second entry for a date whose own entry belongs to a restricted case.
  if (existing && !rowOpened(existing)) throw notFound('That occurrence of the repeating entry');
  if (existing) return existing;
  const tz = tzOf(master, ctx.agency.timezone);
  const data = { ...copyFields(master), series_id: master.id, original_start: occurrence.start.toISOString(), start_at: occurrence.start.toISOString(), end_at: occurrence.end.toISOString(), ics_uid: master.ics_uid, confirmation_status: 'not_requested' } as Record<string, unknown>;
  if (master.all_day) Object.assign(data, { start_date: localDate(occurrence.start, tz), end_date: localDate(occurrence.end.getTime() - 1, tz) });
  // The first date is the one that was answered or attended, so its own entry takes that along.
  if (key === firstKey(master, ctx.agency.timezone)) Object.assign(data, { status: master.status }, Object.fromEntries(ONE_DATE.flatMap((k) => (master[k as keyof EventRow] == null ? [] : [[k, plain(master[k as keyof EventRow])]]))));
  const saved = await createRecord(ctx, 'calendar_event', data, { system: true });
  undo.created(saved.id);
  return (await freshRow(ctx.agency.id, saved.id))!;
}

interface Target { row: EventRow; master: EventRow | null; key: string | null }

/** Works out which stored row a request is about: a one-off, a series (with the occurrence named), or a changed occurrence. */
async function target(ctx: Ctx, id: string, occurrence?: string | null): Promise<Target> {
  const row = await requireRow(ctx, id);
  if (row.rrule) return { row, master: row, key: occurrence ?? null };
  if (row.series_id && row.original_start) {
    const master = await loadEventRow(ctx.agency.id, row.series_id);
    return { row, master, key: master ? overrideKey(row, tzOf(master, ctx.agency.timezone)) : null };
  }
  return { row, master: null, key: null };
}

/** One concrete session for other parts of scheduling (classes): a repeating entry's occurrence gets its own row. */
export async function sessionRow(ctx: Ctx, id: string, occurrence?: string | null): Promise<EventRow> {
  const row = await single(ctx, id, occurrence, new UndoLog(ctx));
  await assertCanEdit(ctx, row);
  return row;
}
/** The entry for reading: the occurrence's own row when it has one, otherwise the series with that occurrence's times (nothing is created). */
export async function readRow(ctx: Ctx, id: string, occurrence?: string | null): Promise<{ row: EventRow; master: EventRow | null; start: Date; end: Date; own: boolean }> {
  const t = await target(ctx, id, occurrence);
  await assertCanSee(ctx, t.row);
  if (t.row.rrule && t.key) {
    const found = findOccurrence(t.row, t.key, ctx.agency.timezone);
    if (!found) throw notFound('That occurrence of the repeating entry');
    const [own] = await query<EventRow>(`select * from ${TABLE} where agency_id = $1 and deleted_at is null and series_id = $2 and original_start = $3`, [ctx.agency.id, t.row.id, found.start]);
    return own ? { row: own, master: t.row, start: own.start_at, end: own.end_at, own: true } : { row: dayOfSeries(t.row, t.key, ctx.agency.timezone), master: t.row, start: found.start, end: found.end, own: false };
  }
  return { row: t.row, master: t.master, start: t.row.start_at, end: t.row.end_at, own: true };
}

/** The stored row of one day, for what is written about that day only (a safety check-in, a payment, a charge). A date of a
 *  series that has no row of its own gets one, so that nothing about one day lands on the whole series. */
export async function dayRowId(ctx: Ctx, instance: string): Promise<string> {
  const { id, occurrence } = parseInstanceId(instance);
  const t = await target(ctx, id, occurrence);
  await assertCanSee(ctx, t.row);
  return (await single(ctx, id, occurrence, new UndoLog(ctx))).id;
}

/** A single concrete entry to act on: the row itself, or one occurrence of a series given its own row. */
async function single(ctx: Ctx, id: string, occurrence: string | null | undefined, undo: UndoLog): Promise<EventRow> {
  const t = await target(ctx, id, occurrence);
  if (!t.row.rrule) return t.row;
  if (!t.key) throw badRequest('Select an occurrence of the repeating entry.');
  return materialize(ctx, t.row, t.key, undo);
}

/** A fact about one visit that has its own rules, such as where it began: the visit gets its own row when it is one of a series, and only somebody who may change the entry gets this far. */
export async function markVisit(ctx: Ctx, id: string, occurrence: string | null | undefined, summary: string, change: (row: EventRow) => Promise<Record<string, unknown>>): Promise<EventRow> {
  const undo = new UndoLog(ctx); const t = await target(ctx, id, occurrence); await assertCanEdit(ctx, t.row); const patch = await change(t.row); const row = await single(ctx, id, occurrence, undo);
  await save(ctx, row.id, patch, summary); return (await freshRow(ctx.agency.id, row.id))!;
}

/** Moves the start of a whole series by the same amount one of its occurrences was moved. */
function shiftSeriesPatch(ctx: Ctx, master: EventRow, key: string | null, patch: Record<string, unknown>): Record<string, unknown> {
  if (!key) return patch;
  const tz = tzOf(master, ctx.agency.timezone);
  const p = { ...patch };
  const occurrence = findOccurrence(master, key, ctx.agency.timezone);
  if (!occurrence) throw notFound('That occurrence of the repeating entry');
  const allDay = p.all_day !== undefined ? p.all_day === true : master.all_day === true;
  if (allDay && (p.start_date || p.end_date)) {
    const occDate = localDate(occurrence.start, tz);
    const newStart = String(p.start_date ?? occDate).slice(0, 10);
    const days = daysBetween(parseDate(occDate), parseDate(newStart));
    const length = p.end_date ? daysBetween(parseDate(newStart), parseDate(String(p.end_date).slice(0, 10))) : daysBetween(parseDate(master.start_date ?? occDate), parseDate(master.end_date ?? occDate));
    const first = addDays(parseDate(master.start_date ?? localDate(master.start_at, tz)), days);
    const pad = (n: number) => String(n).padStart(2, '0');
    const iso = (d: { y: number; m: number; d: number }) => `${d.y}-${pad(d.m)}-${pad(d.d)}`;
    p.start_date = iso(first); p.end_date = iso(addDays(first, Math.max(0, length)));
    delete p.start_at; delete p.end_at;
  } else if (!allDay && (p.start_at || p.end_at)) {
    const newStart = p.start_at ? new Date(String(p.start_at)) : occurrence.start;
    const newEnd = p.end_at ? new Date(String(p.end_at)) : new Date(newStart.getTime() + (occurrence.end.getTime() - occurrence.start.getTime()));
    const zone = typeof p.time_zone === 'string' && p.time_zone ? p.time_zone : tz;
    const occLocal = toLocal(occurrence.start, tz);
    const newLocal = toLocal(newStart, zone);
    const first = { ...addDays(toLocal(master.start_at, tz), daysBetween(occLocal, newLocal)), h: newLocal.h, mi: newLocal.mi, s: newLocal.s };
    const start = fromLocal(first, zone);
    p.start_at = start.toISOString();
    p.end_at = new Date(start.getTime() + (newEnd.getTime() - newStart.getTime())).toISOString();
  }
  return p;
}

/** After a series changed its start or rule: keeps removed dates and changed occurrences that still line up, drops the rest. */
async function reconcileExceptions(ctx: Ctx, before: EventRow, after: EventRow, undo: UndoLog, propagate: Record<string, unknown>): Promise<void> {
  const overrides = await query<EventRow>(`select * from ${TABLE} where agency_id = $1 and deleted_at is null and series_id = $2 and original_start is not null`, [ctx.agency.id, after.id]);
  const tzBefore = tzOf(before, ctx.agency.timezone);
  const tzAfter = tzOf(after, ctx.agency.timezone);
  const unchanged = before.rrule === after.rrule && before.start_at.getTime() === after.start_at.getTime() && tzBefore === tzAfter;
  if (unchanged) {
    if (Object.keys(propagate).length) for (const o of overrides) { await undo.touch(o.id); await save(ctx, o.id, propagate); }
    return;
  }
  const a = toLocal(after.start_at, tzAfter);
  const shift = keyShift(ctx, before, after);
  const oldKeys = [...(before.exdates ?? []), ...overrides.map((o) => overrideKey(o, tzBefore)!)];
  let valid = new Set<string>();
  if (after.rrule && oldKeys.length) {
    const shifted = oldKeys.map(shift).sort();
    const from = fromLocal(parseLocalKey(shifted[0]!), tzAfter);
    const to = new Date(fromLocal(parseLocalKey(shifted[shifted.length - 1]!), tzAfter).getTime() + 1000);
    valid = new Set(expand({ rrule: after.rrule, dtstart: a, tz: tzAfter, from, to, limit: 20000 }).map((o) => o.key));
  }
  const exdates = (before.exdates ?? []).map(shift).filter((k) => valid.has(k));
  if (JSON.stringify(exdates) !== JSON.stringify(after.exdates ?? [])) await save(ctx, after.id, { exdates });
  for (const o of overrides) {
    await undo.touch(o.id);
    const key = shift(overrideKey(o, tzBefore)!);
    if (valid.has(key)) await save(ctx, o.id, { ...propagate, original_start: fromLocal(parseLocalKey(key), tzAfter).toISOString() });
    else await deleteRecord(ctx, 'calendar_event', o.id, { system: true, reason: 'The repeating series changed, so this edited occurrence no longer matches it.' });
  }
}

async function updateSeries(ctx: Ctx, master: EventRow, key: string | null, patch: Record<string, unknown>, options: WriteOptions, undo: UndoLog, conflictSeriesId?: string): Promise<{ row: EventRow; warnings: ConflictWarning[] }> {
  const shifted = shiftSeriesPatch(ctx, master, key, patch);
  const result = await plainUpdate(ctx, master, shifted, options, undo, { seriesId: conflictSeriesId ?? master.id });
  const propagate = Object.fromEntries(Object.entries(patch).filter(([k]) => !TIME_FIELDS.includes(k) && !['calendar_id', 'status', 'roster', 'attendees'].includes(k)));
  if ('calendar_id' in patch) propagate.calendar_id = patch.calendar_id;
  await reconcileExceptions(ctx, master, result.row, undo, propagate);
  // Dates the person chose to leave out because they cannot be booked.
  if (options.skip_occurrences?.length) {
    const stored = (await freshRow(ctx.agency.id, result.row.id))!;
    await save(ctx, stored.id, { exdates: [...new Set([...(stored.exdates ?? []), ...options.skip_occurrences])] });
    return { ...result, row: (await freshRow(ctx.agency.id, stored.id))! };
  }
  return result;
}

export async function updateEvent(ctx: Ctx, id: string, input: Record<string, unknown>, options: WriteOptions = {}): Promise<ActionResult> {
  if (!ctx.can('calendar_event.edit')) throw forbidden('Your role does not allow you to change calendar entries.');
  const patch = clean(input);
  delete patch.cap_to_authorization;
  const t = await target(ctx, id, options.occurrence);
  await assertCanEdit(ctx, t.row);
  if (['self_pay', 'copay', 'payer_id', 'payer_2_id', 'payer_3_id', 'member_id', 'start_at', 'program_id'].some((k) => k in patch)) await assertVisitBilling(ctx, merged(ctx, t.row, patch).row);
  // Once an appointment has reached a locked status it is not moved or given to someone else; its status is changed first.
  if (t.row.kind === 'appointment' && schedulingSettings(ctx.agency).locked_statuses.includes(String(t.row.status)) && movesIt(t.row, patch)) throw badRequest(`This appointment is ${String(t.row.status).replace(/_/g, ' ')}. Change its status before moving or reassigning it.`);
  if (t.row.kind === 'out_of_office' || patch.kind === 'out_of_office') {
    if (patch.rrule) throw badRequest(TIME_OFF_ONCE);
    // Other days or another type is another request: the person's own waits for a decision again.
    if (['kind', 'time_off_type', 'staff_id', ...TIME_FIELDS].some((k) => k in patch && !same(patch[k], t.row[k])) && !(t.row.approval_status === 'pending' && t.row.kind === 'out_of_office')) { patch.approval_status = approvalFor(ctx, patch.staff_id ?? t.row.staff_id); patch.approved_by = patch.approval_status === 'approved' ? ctx.user.id : null; }
  }
  if (t.row.kind === 'appointment' && movesIt(t.row, patch) && !ctx.can('scheduling.reschedule')) throw forbidden('Your role does not allow you to move appointments.');
  const undo = new UndoLog(ctx);
  const scope = options.scope ?? (t.row.rrule ? (t.key ? 'this' : 'all') : 'this');
  const chosen = await mayPutMembers(ctx, 'calendar_event', membersOn(patch).filter((m) => !membersOn(t.row).includes(m)));
  let result: { row: EventRow; warnings: ConflictWarning[] };
  const related: string[] = [];

  if (t.master && scope !== 'this' && t.row.id !== t.master.id) await assertCanEdit(ctx, t.master);
  if (!t.master || (scope === 'this' && !t.row.rrule)) {
    // A one-off entry, or one occurrence that already has its own row.
    if ('rrule' in patch && patch.rrule && t.master) throw badRequest('To change how this repeats, choose "All events" or "This and following events".');
    result = await plainUpdate(ctx, t.row, patch, options, undo, { seriesId: t.master?.id ?? null });
  } else if (scope === 'this') {
    if (!t.key) throw badRequest('Select the occurrence to change.');
    if ('rrule' in patch) throw badRequest('To change how this repeats, choose "All events" or "This and following events".');
    if (options.version && new Date(options.version).getTime() !== t.master.updated_at.getTime()) throw conflict('Someone else changed this entry while you were editing. Refresh, then make your changes again.');
    const occurrence = await materialize(ctx, t.master, t.key, undo);
    result = await plainUpdate(ctx, occurrence, patch, { ...options, version: null }, undo, { seriesId: t.master.id });
    related.push(t.master.id);
  } else if (scope === 'all') {
    result = await updateSeries(ctx, t.master, t.key, patch, t.row.id === t.master.id ? options : { ...options, version: null }, undo);
  } else {
    if (!t.key) throw badRequest('Select the first occurrence the change applies to.');
    let split;
    try { split = splitRule(t.master.rrule!, toLocal(t.master.start_at, tzOf(t.master, ctx.agency.timezone)), tzOf(t.master, ctx.agency.timezone), t.key); }
    catch (error) { if (error instanceof RecurrenceError) throw badRequest(error.message); throw error; }
    if (split.headCount === 0) result = await updateSeries(ctx, t.master, t.key, patch, t.row.id === t.master.id ? options : { ...options, version: null }, undo);
    else {
      const occurrence = findOccurrence(t.master, t.key, ctx.agency.timezone);
      if (!occurrence) throw notFound('That occurrence of the repeating entry');
      if (options.version && t.row.id === t.master.id && new Date(options.version).getTime() !== t.master.updated_at.getTime()) throw conflict('Someone else changed this entry while you were editing. Refresh, then make your changes again.');
      // Check the new half for warnings before anything is changed.
      const tz = tzOf(t.master, ctx.agency.timezone);
      const laterExdates = (t.master.exdates ?? []).filter((k) => k >= t.key!);
      const tailData: Record<string, unknown> = { ...copyFields(t.master), rrule: split.tail, start_at: occurrence.start.toISOString(), end_at: occurrence.end.toISOString(), exdates: laterExdates, split_from_id: t.master.id };
      if (t.master.all_day) Object.assign(tailData, { start_date: localDate(occurrence.start, tz), end_date: localDate(occurrence.end.getTime() - 1, tz) });
      const virtualTail = merged(ctx, null, tailData).row;
      virtualTail.id = t.master.id;
      const preview = merged(ctx, virtualTail, shiftSeriesPatch(ctx, virtualTail, t.key, patch)).row;
      if (options.check_conflicts !== false && CONFLICT_FIELDS.some((k) => k in patch)) enforceWarnings(ctx, keptLength(await conflictsFor(ctx, candidatesOf(ctx, { ...preview, exdates: [] }, { seriesId: t.master.id, replaces: { id: t.master.id, from: occurrence.start }, skip: [...await keptDays(ctx, t.master.id, virtualTail, preview, occurrence.start), ...(options.skip_occurrences ?? [])] })), preview, t.master), options);

      await undo.touch(t.master.id);
      await save(ctx, t.master.id, { rrule: split.head, exdates: (t.master.exdates ?? []).filter((k) => k < t.key!) });
      const tail = await createRecord(ctx, 'calendar_event', tailData, { system: true });
      undo.created(tail.id);
      const later = await query<{ id: string }>(`select id from ${TABLE} where agency_id = $1 and deleted_at is null and series_id = $2 and original_start >= $3`, [ctx.agency.id, t.master.id, occurrence.start]);
      for (const o of later) { await undo.touch(o.id); await save(ctx, o.id, { series_id: tail.id }); }
      const tailRow = (await freshRow(ctx.agency.id, tail.id))!;
      result = Object.keys(patch).length ? await updateSeries(ctx, tailRow, t.key, patch, { ...options, version: null }, undo, t.master.id) : { row: tailRow, warnings: [] };
      related.push(t.master.id);
    }
  }
  await logAll(ctx, chosen, result.row.id);
  const timeChanged = TIME_FIELDS.some((k) => k in patch);
  await tellOthers(ctx, result.row, 'updated', options, timeChanged ? `${ctx.user.name} moved "${result.row.title}"` : `${ctx.user.name} changed "${result.row.title}"`);
  if (['start_at', 'end_at'].some((k) => k in patch && !same(patch[k], t.row[k]))) await tellBooker(ctx, result.row, 'updated', options.notify);
  return finish(ctx, undo, timeChanged ? `Moved "${result.row.title}"` : `Changed "${result.row.title}"`, [result.row.id, ...related], { warnings: result.warnings });
}

// ---------- Delete ----------

export async function deleteEvent(ctx: Ctx, id: string, options: WriteOptions = {}): Promise<ActionResult> {
  if (!ctx.can('calendar_event.delete')) throw forbidden('Your role does not allow you to delete calendar entries.');
  const t = await target(ctx, id, options.occurrence);
  await assertCanEdit(ctx, t.row);
  if (t.row.kind === 'appointment' && schedulingSettings(ctx.agency).locked_statuses.includes(String(t.row.status))) throw badRequest(`This appointment is ${String(t.row.status).replace(/_/g, ' ')}. Change its status before deleting it.`);
  const undo = new UndoLog(ctx);
  const scope = options.scope ?? (t.row.rrule ? (t.key ? 'this' : 'all') : 'this');
  const remove = async (rowId: string) => { await undo.touch(rowId); await deleteRecord(ctx, 'calendar_event', rowId, { system: true }); };
  const overridesOf = (seriesId: string, from?: Date) => query<{ id: string }>(`select id from ${TABLE} where agency_id = $1 and deleted_at is null and series_id = $2 and original_start is not null ${from ? 'and original_start >= $3' : ''}`, from ? [ctx.agency.id, seriesId, from] : [ctx.agency.id, seriesId]);

  if (!t.master) await remove(t.row.id);
  else if (scope === 'this') {
    if (!t.key) throw badRequest('Select the occurrence to delete.');
    await undo.touch(t.master.id);
    await save(ctx, t.master.id, { exdates: [...new Set([...(t.master.exdates ?? []), t.key])] });
    if (!t.row.rrule) await remove(t.row.id);
  } else {
    await assertCanEdit(ctx, t.master);
    const tz = tzOf(t.master, ctx.agency.timezone);
    const split = scope === 'following' && t.key ? splitRule(t.master.rrule!, toLocal(t.master.start_at, tz), tz, t.key) : null;
    if (split && split.headCount > 0) {
      const from = fromLocal(parseLocalKey(t.key!), tz);
      await undo.touch(t.master.id);
      await save(ctx, t.master.id, { rrule: split.head, exdates: (t.master.exdates ?? []).filter((k) => k < t.key!) });
      for (const o of await overridesOf(t.master.id, from)) await remove(o.id);
    } else {
      for (const o of await overridesOf(t.master.id)) await remove(o.id);
      await remove(t.master.id);
    }
  }
  if (options.notify) await tellOthers(ctx, t.row, 'cancelled', options, `${ctx.user.name} deleted "${t.row.title}"`);
  await tellBooker(ctx, t.row, 'cancelled', options.notify);
  const result = await finish(ctx, undo, `Deleted "${t.row.title}"`, t.master && scope !== 'all' ? [t.master.id] : []);
  return { ...result, deleted: true };
}

// ---------- Duplicate ----------

export async function duplicateEvent(ctx: Ctx, id: string, input: { start_at?: string; end_at?: string; calendar_id?: string; occurrence?: string | null; keep_series?: boolean }, options: WriteOptions = {}): Promise<ActionResult> {
  const t = await target(ctx, id, input.occurrence);
  const { level } = await calendarOf(ctx, t.row.calendar_id);
  if (eventAccess(ctx, level, t.row).see !== 'details') throw notFound('Calendar entry');
  const occurrence = t.row.rrule && t.key ? findOccurrence(t.row, t.key, ctx.agency.timezone) : null;
  const sourceStart = occurrence?.start ?? t.row.start_at;
  const sourceEnd = occurrence?.end ?? t.row.end_at;
  const data = copyFields(t.row, ['status', 'roster', 'lead_id', 'booking_page_id', 'booked_online', 'approval_status', 'approved_by', 'telehealth_room', 'organizer_id', 'start_date', 'end_date']);
  const start = input.start_at ? new Date(input.start_at) : sourceStart;
  data.start_at = start.toISOString();
  data.end_at = (input.end_at ? new Date(input.end_at) : new Date(start.getTime() + (sourceEnd.getTime() - sourceStart.getTime()))).toISOString();
  if (input.calendar_id) data.calendar_id = input.calendar_id;
  if (input.keep_series && t.row.rrule && !occurrence) data.rrule = t.row.rrule;
  data.attendees = (t.row.attendees ?? []).map((a) => ({ ...a, rsvp: null, rsvp_note: undefined, proposed_start: undefined, proposed_end: undefined, responded_at: undefined }));
  if (t.row.roster?.length) data.roster = t.row.roster.filter((e) => e.status !== 'removed').map((e) => ({ member_id: e.member_id, status: e.status }));
  return createEvent(ctx, data, options, membersOn(t.row));
}

// ---------- Status: confirm, check in, start, complete, no-show, reopen ----------

const FLOW: Record<string, { from: string[]; to: string; label: string }> = {
  approve: { from: ['requested'], to: 'scheduled', label: 'Approved' },
  confirm: { from: ['requested', 'scheduled'], to: 'confirmed', label: 'Confirmed' },
  check_in: { from: ['scheduled', 'confirmed'], to: 'checked_in', label: 'Checked in' },
  start: { from: ['scheduled', 'confirmed', 'checked_in'], to: 'in_session', label: 'Started' },
  complete: { from: ['scheduled', 'confirmed', 'checked_in', 'in_session'], to: 'completed', label: 'Completed' },
  no_show: { from: ['scheduled', 'confirmed'], to: 'no_show', label: 'Marked as no-show' },
  reopen: { from: ['confirmed', 'checked_in', 'in_session', 'completed', 'no_show', 'cancelled_by_member', 'cancelled_by_agency'], to: 'scheduled', label: 'Reopened' },
};
/** The statuses a step may start from: the product's, or fewer when the agency says so. */
export function stepsFrom(ctx: Ctx, action: string): string[] {
  const own = schedulingSettings(ctx.agency).status_rules[action];
  const all = FLOW[action]?.from ?? [];
  return Array.isArray(own) ? all.filter((s) => own.includes(s)) : all;
}
/** The step that leads to a status, for an agency status standing on it. */
export const stepTo = (status: string) => Object.keys(FLOW).find((k) => FLOW[k]!.to === status && k !== 'approve') ?? null;
export const STATUS_FLOW = Object.fromEntries(Object.entries(FLOW).map(([k, v]) => [k, v.from]));
export type StatusAction = keyof typeof FLOW;
export const STATUS_ACTIONS = Object.keys(FLOW);

/** Who did it, for a staff field. Nobody when the member did it themselves or the software did. */
const personOf = (ctx: Ctx) => (ctx.user.id.startsWith('system') ? null : ctx.user.id);

async function followUpTask(ctx: Ctx, row: EventRow, subject: string): Promise<string | null> {
  try {
    const task = await createRecord(ctx, 'task', { subject, type: 'follow_up', priority: 'normal', assignee_id: row.staff_id ?? ctx.user.id, member_id: row.member_id, episode_id: row.episode_id,
      due_date: localDate(now().getTime() + 86_400_000, ctx.agency.timezone), description: `${titleOutside(row)} on ${formatWhen(row.start_at, ctx.agency.timezone, row.all_day === true).text}.`, source: 'Calendar', source_key: `calendar_event:${row.id}` }, { system: true });
    return task.id;
  } catch (error) { console.error('Could not create the follow-up task', error); return null; }
}

export async function changeStatus(ctx: Ctx, id: string, action: string, input: { occurrence?: string | null; reason?: string | null; note?: string | null; version?: string | null; location_id?: string | null; agency_status?: string | null; contact_confirmed?: boolean; override_reason?: string | null; /** Who confirmed, when it was not staff. */ confirmed_via?: string } = {}): Promise<ActionResult> {
  if (!ctx.can('calendar_event.edit')) throw forbidden('Your role does not allow you to change calendar entries.');
  // The agency's own status on the same fixed one: only the label moves.
  const step = action === 'agency_status' ? null : FLOW[action];
  if (!step && action !== 'agency_status') throw badRequest('Unknown status change.');
  const undo = new UndoLog(ctx);
  const row = await single(ctx, id, input.occurrence, undo);
  await assertCanEdit(ctx, row);
  if (row.kind !== 'appointment') throw badRequest('Only appointments have a status.');
  if (!step) {
    await undo.touch(row.id);
    await save(ctx, row.id, { agency_status: input.agency_status ?? null }, undefined, input.version && row.id === id ? input.version : null);
    return finish(ctx, undo, `Changed the status of "${row.title}"`, [row.id]);
  }
  if (!stepsFrom(ctx, action).includes(row.status)) throw conflict(row.status === step.to ? 'This appointment already has that status.' : `An appointment that is "${row.status.replace(/_/g, ' ')}" cannot be ${step.label.toLowerCase()}.`);
  const at = now().toISOString();
  const patch: Record<string, unknown> = { status: step.to, agency_status: input.agency_status ?? null };
  if (action === 'approve') patch.show_as = 'busy';
  if (action === 'confirm') Object.assign(patch, { confirmation_status: 'confirmed', confirmed_at: at, confirmed_via: input.confirmed_via ?? 'staff' });
  if (action === 'check_in') Object.assign(patch, { checked_in_at: at, checked_in_by: personOf(ctx), board_cleared_at: null, ...(input.contact_confirmed ? { contact_confirmed_at: at, contact_confirmed_by: ctx.user.id } : {}), ...(input.location_id ? { placed_location_id: input.location_id, placed_at: at, placed_by: ctx.user.id } : {}) });
  if (action === 'start') Object.assign(patch, { started_at: at, ...(row.checked_in_at ? {} : { checked_in_at: at, checked_in_by: personOf(ctx) }) });
  if (action === 'complete') Object.assign(patch, { completed_at: at, ...(row.started_at ? {} : { started_at: row.start_at.toISOString() }) });
  if (action === 'no_show') patch.no_show_reason = input.reason ?? null;
  if (action === 'reopen') Object.assign(patch, { placed_location_id: null, placed_at: null, placed_by: null, board_cleared_at: null, checked_in_at: null, checked_in_by: null, started_at: null, completed_at: null, cancel_reason: null, cancel_note: null, cancelled_at: null, cancelled_by: null, cancelled_by_party: null, late_cancel: false, no_show_reason: null });
  const write = async () => {
    // A visit brought back takes its time again: somebody or something may have taken it in between.
    if (action === 'reopen' && INACTIVE_STATUSES.includes(row.status)) {
      await oneBookingAtATime(ctx.agency.id, takenBy(row));
      const taken = (await conflictsFor(ctx, candidatesOf(ctx, { ...row, status: 'scheduled' }, { excludeId: row.id }))).filter((w) => TAKEN.has(w.code));
      enforceWarnings(ctx, taken, { override_reason: input.override_reason });
      if (taken.length) Object.assign(patch, { conflict_override_reason: input.override_reason!.trim().slice(0, 500), conflict_override_by: ctx.user.id });
    }
    await undo.touch(row.id);
    await save(ctx, row.id, patch, input.note ?? undefined, input.version && row.id === id ? input.version : null);
  };
  // Bringing a visit back books its time again, so it waits in the same line as a booking.
  if (action === 'reopen') await atOnce(write); else await write();
  // The front desk confirmed the details for the member: the same two steps of their check-in, marked as done by staff (PORT-243).
  if (action === 'check_in' && input.contact_confirmed && row.member_id) for (const part of ['details', 'coverage']) {
    await (await import('../portal/service.js')).logEvent({ agencyId: ctx.agency.id, memberId: row.member_id, actorKind: 'staff', actorName: ctx.user.name, action: 'visit_checkin', detail: { visit: id, step: part, ok: true } });
  }
  const extra: Record<string, unknown> = {};
  if (action === 'check_in' && row.staff_id && row.staff_id !== ctx.user.id) {
    await notifyUsers(ctx.agency.id, [row.staff_id], { kind: 'arrival', title: 'Member arrived', body: `${titleOutside(row)} · checked in at ${formatWhen(now(), ctx.agency.timezone).time}`, link: eventLink(row, ctx.agency.timezone) });
  }
  if (action === 'approve') await closeRecallsFor(ctx, row);
  if (action === 'no_show') {
    await reopenRecallsFor(ctx, row.id);
    const [type] = row.appointment_type_id ? await query<{ follow_up_on_no_show: boolean | null }>(`select follow_up_on_no_show from o_appointment_type where agency_id = $1 and id = $2`, [ctx.agency.id, row.appointment_type_id]) : [];
    if (schedulingSettings(ctx.agency).follow_up_task_on_no_show && type?.follow_up_on_no_show !== false) extra.follow_up_task_id = await followUpTask(ctx, row, 'Follow up on a missed appointment');
    Object.assign(extra, await afterMissedVisit(ctx, (await freshRow(ctx.agency.id, row.id))!, 'no_show'));
  }
  return finish(ctx, undo, `${step.label} "${row.title}"`, [row.id], extra);
}

/** What says that a person or a room is already somewhere else at that time. */
const TAKEN = new Set(['staff_double_booked', 'room_double_booked', 'member_double_booked', 'room_over_capacity']);

/** Members put into a session who already have something else then. They are added, and whoever added them is told. */
export async function membersTaken(ctx: Ctx, session: EventRow, memberIds: string[]): Promise<ConflictWarning[]> {
  if (!memberIds.length) return [];
  const found = await conflictsFor(ctx, [{ staff_ids: [], resource_ids: [], member_ids: memberIds, start: session.start_at, end: session.end_at, kind: 'appointment', show_as: session.show_as, id: session.id, seriesId: session.series_id ?? (session.rrule ? session.id : null) }]);
  return found.filter((w) => w.code === 'member_double_booked');
}

// ---------- Cancel ----------

export async function cancelEvent(ctx: Ctx, id: string, input: { reason?: string | null; note?: string | null; cancelled_by?: 'member' | 'staff' | 'agency'; occurrence?: string | null; scope?: 'this' | 'following' | 'all'; notify?: boolean; version?: string | null }): Promise<ActionResult> {
  if (!ctx.can('calendar_event.edit')) throw forbidden('Your role does not allow you to change calendar entries.');
  if (!input.reason) throw badRequest('Choose a reason for the cancellation.');
  const undo = new UndoLog(ctx);
  const t = await target(ctx, id, input.occurrence);
  await assertCanEdit(ctx, t.row);
  if (t.row.kind === 'appointment' && !ctx.can('scheduling.cancel')) throw forbidden('Your role does not allow you to cancel appointments.');
  const scope = input.scope ?? 'this';
  const at = now();
  const patch = (row: EventRow, start: Date) => ({
    status: input.cancelled_by === 'member' ? 'cancelled_by_member' : 'cancelled_by_agency', cancel_reason: input.reason, cancel_note: input.note ?? null, cancelled_by_party: input.cancelled_by ?? 'agency', agency_status: null, cancelled_by: ctx.user.id, cancelled_at: at.toISOString(),
    late_cancel: row.kind === 'appointment' && input.cancelled_by === 'member' && start.getTime() - at.getTime() < schedulingSettings(ctx.agency).late_cancel_hours * 3_600_000 && start.getTime() > at.getTime() - 86_400_000,
  });
  let row: EventRow;
  const related: string[] = [];
  if (t.row.rrule && scope !== 'this') {
    await assertCanEdit(ctx, t.row);
    const tz = tzOf(t.row, ctx.agency.timezone);
    const split = scope === 'following' && t.key ? splitRule(t.row.rrule, toLocal(t.row.start_at, tz), tz, t.key) : null;
    if (split && split.headCount > 0) {
      // The earlier part of the series stays as it was; the rest becomes its own cancelled series so the record of it is kept.
      const occurrence = findOccurrence(t.row, t.key!, ctx.agency.timezone)!;
      await undo.touch(t.row.id);
      await save(ctx, t.row.id, { rrule: split.head, exdates: (t.row.exdates ?? []).filter((k) => k < t.key!) });
      const tail = await createRecord(ctx, 'calendar_event', { ...copyFields(t.row), rrule: split.tail, start_at: occurrence.start.toISOString(), end_at: occurrence.end.toISOString(), exdates: (t.row.exdates ?? []).filter((k) => k >= t.key!), split_from_id: t.row.id, ...patch(t.row, occurrence.start) }, { system: true, reason: input.note ?? undefined });
      undo.created(tail.id);
      for (const o of await query<{ id: string }>(`select id from ${TABLE} where agency_id = $1 and deleted_at is null and series_id = $2 and original_start >= $3`, [ctx.agency.id, t.row.id, occurrence.start])) { await undo.touch(o.id); await save(ctx, o.id, { series_id: tail.id, ...patch(t.row, occurrence.start) }); }
      row = (await freshRow(ctx.agency.id, tail.id))!;
      related.push(t.row.id);
    } else {
      await undo.touch(t.row.id);
      await save(ctx, t.row.id, patch(t.row, t.row.start_at), input.note ?? undefined, input.version);
      for (const o of await query<{ id: string; status: string }>(`select id, status from ${TABLE} where agency_id = $1 and deleted_at is null and series_id = $2 and original_start >= $3 and status in ('requested', 'scheduled', 'confirmed')`, [ctx.agency.id, t.row.id, at])) { await undo.touch(o.id); await save(ctx, o.id, patch(t.row, t.row.start_at)); }
      row = (await freshRow(ctx.agency.id, t.row.id))!;
    }
  } else {
    const one = t.row.rrule ? await materialize(ctx, t.row, t.key ?? (() => { throw badRequest('Select the occurrence to cancel.'); })(), undo) : t.row;
    if (['completed', 'cancelled_by_member', 'cancelled_by_agency', 'rescheduled'].includes(one.status)) throw conflict('This appointment is already closed.');
    await undo.touch(one.id);
    await save(ctx, one.id, patch(one, one.start_at), input.note ?? undefined, input.version && one.id === id ? input.version : null);
    row = (await freshRow(ctx.agency.id, one.id))!;
  }
  await reopenRecallsFor(ctx, row.id);
  if (row.is_group) await releaseMakeups(ctx.agency.id, row.id, (row.roster ?? []).filter((e) => e.makeup_for && !e.attendance).map((e) => e.member_id));
  await tellOthers(ctx, row, 'cancelled', { notify: input.notify }, `${ctx.user.name} canceled "${row.title}"`);
  await tellBooker(ctx, row, 'cancelled', input.notify);
  const extra: Record<string, unknown> = {};
  if (row.late_cancel && schedulingSettings(ctx.agency).follow_up_task_on_late_cancel) extra.follow_up_task_id = await followUpTask(ctx, row, 'Follow up on a late cancellation');
  if (row.late_cancel) Object.assign(extra, await afterMissedVisit(ctx, row, 'late_cancel'));
  if (row.kind === 'appointment' && !row.rrule && row.start_at > at) extra.waitlist_suggestions = await waitlistMatches(ctx, { start: row.start_at, end: row.end_at, staff_id: row.staff_id, appointment_type_id: row.appointment_type_id, site_id: row.site_id });
  return finish(ctx, undo, `Canceled "${row.title}"`, [row.id, ...related], extra);
}

// ---------- Reschedule (keeps the old appointment as history) ----------

export async function rescheduleEvent(ctx: Ctx, id: string, input: { start_at: string; end_at?: string; staff_id?: string; room_id?: string | null; calendar_id?: string; reason?: string | null; rescheduled_by?: string | null; occurrence?: string | null; notify?: boolean; override_reason?: string | null; version?: string | null }): Promise<ActionResult> {
  if (!ctx.can('calendar_event.edit')) throw forbidden('Your role does not allow you to change calendar entries.');
  const undo = new UndoLog(ctx);
  const old = await single(ctx, id, input.occurrence, undo);
  await assertCanEdit(ctx, old);
  if (!ctx.can('scheduling.reschedule')) throw forbidden('Your role does not allow you to move appointments.');
  if (['checked_in', 'in_session', 'completed'].includes(old.status)) throw conflict('An appointment that has been checked in cannot be rescheduled. Book a new one instead.');
  if (['cancelled_by_member', 'cancelled_by_agency', 'rescheduled'].includes(old.status)) throw conflict('This appointment is already closed.');
  const start = new Date(input.start_at);
  if (Number.isNaN(start.getTime())) throw badRequest('Choose the new time.');
  const end = input.end_at ? new Date(input.end_at) : new Date(start.getTime() + (old.end_at.getTime() - old.start_at.getTime()));
  const data: Record<string, unknown> = { ...copyFields(old, ['status', 'approval_status', 'approved_by', 'start_date', 'end_date', 'all_day']), start_at: start.toISOString(), end_at: end.toISOString(), status: 'scheduled', rescheduled_from_id: old.id, ics_uid: old.ics_uid, sequence: Number(old.sequence ?? 0) + 1 };
  if (old.series_id) { data.series_id = null; data.original_start = null; }
  if (input.staff_id) {
    data.staff_id = input.staff_id;
    const [oldCalendar] = await loadCalendars(ctx.agency.id, [old.calendar_id]);
    if (oldCalendar?.type === 'personal' && oldCalendar.staff_id !== input.staff_id && !input.calendar_id) data.calendar_id = (await ensurePersonalCalendar(ctx, input.staff_id)).id;
  }
  if (input.room_id !== undefined) data.room_id = input.room_id;
  if (input.calendar_id) data.calendar_id = input.calendar_id;
  // A booking made online keeps what the visitor gave and their own link: it opens the new time, and reminders go on.
  if (old.booked_online) Object.assign(data, { booking_answers: old.booking_answers ?? null, confirm_token: old.confirm_token ?? null });
  const probe = merged(ctx, null, data).row;
  const { created, warnings } = await atOnce(async () => {
    await oneBookingAtATime(ctx.agency.id, takenBy(probe));
    const warnings = keptLength(await conflictsFor(ctx, candidatesOf(ctx, probe, { excludeId: old.id })), probe, old);
    enforceWarnings(ctx, warnings, { override_reason: input.override_reason });
    if (warnings.some((w) => !w.ask)) Object.assign(data, { conflict_override_reason: fits(input.override_reason!.trim(), 500, 'override_reason'), conflict_override_by: ctx.user.id });
    const created = await createRecord(ctx, 'calendar_event', data, { system: true, reason: input.reason ? `Rescheduled: ${input.reason}` : 'Rescheduled' });
    return { created, warnings };
  });
  undo.created(created.id);
  await undo.touch(old.id);
  await save(ctx, old.id, { status: 'rescheduled', rescheduled_to_id: created.id, reschedule_reason: input.reason ?? null, rescheduled_by: input.rescheduled_by ?? null, ...(old.booked_online ? { confirm_token: null } : {}) }, undefined, input.version && old.id === id ? input.version : null);
  const row = (await freshRow(ctx.agency.id, created.id))!;
  await tellOthers(ctx, row, 'updated', { notify: input.notify }, `${ctx.user.name} rescheduled "${row.title}"`);
  await tellBooker(ctx, row, 'updated', input.notify);
  return finish(ctx, undo, `Rescheduled "${row.title}"`, [created.id, old.id], { warnings, waitlist_suggestions: old.start_at > now() ? await waitlistMatches(ctx, { start: old.start_at, end: old.end_at, staff_id: old.staff_id, appointment_type_id: old.appointment_type_id, site_id: old.site_id }) : [] });
}

// ---------- Completed appointment to draft note ----------

export const NOTE_CONTACT: Record<string, string> = { telehealth: 'video', phone: 'phone', site: 'in_person', member_home: 'in_person', community: 'in_person', address: 'in_person' };

/** One visit as a row of its own, also when it is a day of a repeating appointment. The caller has checked that the person may open it. */
export const visitRow = (ctx: Ctx, id: string, occurrence?: string | null): Promise<EventRow> => single(ctx, id, occurrence, new UndoLog(ctx));
/** What a note about an appointment starts with: what the appointment itself says, and the note template of its type. */
export async function noteFacts(ctx: Ctx, row: EventRow, memberId: string): Promise<{ written: Record<string, unknown>; template: string | null }> {
  const tz = tzOf(row, ctx.agency.timezone);
  // The day of the visit is known; how long it took is what staff write. A calendar entry, or the moment someone pressed a button, is never a duration (CLIN-020, 036).
  const [type] = row.appointment_type_id ? await query<{ note_type: string | null; service_code: string | null; place_of_service: string | null; template: string | null }>(`select t.note_type, t.service_code, t.place_of_service, f.id as template from o_appointment_type t left join o_form_definition f on f.id = t.note_template_id and f.deleted_at is null and f.category = 'note_template' and f.published_version is not null where t.agency_id = $1 and t.id = $2`, [ctx.agency.id, row.appointment_type_id]) : [];
  // CMS place-of-service codes for where the visit happened, when the visit or its type does not say.
  const POS_BY_LOCATION: Record<string, string> = { site: '11', member_home: '12', telehealth: '10', phone: '10', community: '99', address: '99' };
  const placeOfService = row.place_of_service ?? type?.place_of_service ?? POS_BY_LOCATION[row.location_type ?? ''] ?? null;
  // "Who else took part": other staff on the visit, not the person writing the note.
  const staffNames = (await query<{ name: string }>(`select name from "user" where id = any($1::text[])`, [(row.attendees ?? []).filter((a) => a.user_id && a.rsvp !== 'no' && a.user_id !== row.staff_id && a.user_id !== ctx.user.id).map((a) => a.user_id)])).map((u) => u.name);
  // Created as the signed-in person, so their own permission to write notes applies.
  const written = {
    member_id: memberId, episode_id: row.episode_id, program_id: row.program_id, type: noteTypeFor({ note_type: type?.note_type, is_group: row.is_group, location_type: row.location_type }),
    service_date: localDate(row.start_at, tz),
    contact_method: NOTE_CONTACT[row.location_type ?? ''] ?? null, place_of_service: placeOfService, site_id: row.site_id, service_code: row.service_code ?? type?.service_code ?? null,
    authorization_id: row.authorization_id, ...(row.billable === false ? { billable: false } : {}), participants: staffNames.join(', ') || null,
  };
  return { written, template: type?.template ?? null };
}

export async function startNote(ctx: Ctx, id: string, input: { occurrence?: string | null; member_id?: string | null } = {}): Promise<{ note: Record<string, unknown>; created: boolean; event: Record<string, unknown> | null }> {
  const undo = new UndoLog(ctx);
  const row = await single(ctx, id, input.occurrence, undo);
  const { level } = await calendarOf(ctx, row.calendar_id);
  const access = eventAccess(ctx, level, row);
  if (access.see !== 'details') throw notFound('Calendar entry');
  if (row.kind !== 'appointment') throw badRequest('A note can be started only from an appointment.');
  if (row.status !== 'completed' && row.status !== 'in_session') throw badRequest('Start the session or complete the appointment first, then write the note.');
  const roster = row.roster ?? [];
  const memberId = input.member_id ?? row.member_id;
  if (!memberId) throw badRequest(row.is_group ? 'Choose which group member the note is for.' : 'This appointment has no member, so no note can be written.');
  const entry = roster.find((e) => e.member_id === memberId);
  if (input.member_id && input.member_id !== row.member_id && !entry && !(row.member_ids ?? []).includes(input.member_id)) throw badRequest('That member is not part of this appointment.');
  // Each member of a shared appointment has one note: the one on their roster line, the appointment's own for its first member, or the one started from it
  // or from its video visit for anybody else.
  const [theirs] = await query<{ id: string }>(`select id from o_note where agency_id = $1 and member_id = $3 and deleted_at is null and coalesce(status, '') not in ('entered_in_error', 'superseded') and (appointment_id = $2 or visit_id in (select id::text from video_visit where event_id::text = $2)) order by created_at limit 1`, [ctx.agency.id, row.id, memberId]);
  const existingId = entry?.note_id ?? (memberId === row.member_id ? row.note_id : null) ?? theirs?.id ?? null;
  if (existingId) {
    const [note] = await query(`select id, number, status, type, service_date from o_note where agency_id = $1 and id = $2 and deleted_at is null`, [ctx.agency.id, existingId]);
    if (note) return { note, created: false, event: (await presentAll(ctx, [asInstance(row)]))[0] ?? null };
  }
  // A group is completed for everybody else when one person has not agreed to telehealth; that person's note waits for the consent.
  if (row.is_group) { const { groupWithoutConsent } = await import('../visits/group.js'); if ((await groupWithoutConsent(ctx.agency, row.id)).has(memberId)) throw conflict('This member has not agreed to telehealth visits. Record the consent on the visit first, then write the note.'); }
  const { written, template } = await noteFacts(ctx, row, memberId);
  // The type's note template, when it has a published one, opens with the note.
  const note = template ? await (await import('../clinical/notes.js')).createNote(ctx, { ...written, template_form_id: template }).then((r) => r.note) : await createRecord(ctx, 'note', written);
  await updateRecord(ctx, 'note', String(note.id), { appointment_id: row.id }, { system: true, reason: 'Started from the appointment' });
  await undo.touch(row.id);
  if (entry) await save(ctx, row.id, { roster: roster.map((e) => (e.member_id === memberId ? { ...e, note_id: note.id } : e)), ...(memberId === row.member_id ? { note_id: note.id } : {}) });
  else if (memberId === row.member_id) await save(ctx, row.id, { note_id: note.id });
  const fresh = (await freshRow(ctx.agency.id, row.id))!;
  return { note, created: true, event: (await presentAll(ctx, [asInstance(fresh)]))[0] ?? null };
}

// ---------- RSVP ----------

/** A guest brings colleagues in, when the organizer left that open. People who can change the entry always can. */
export async function inviteGuests(ctx: Ctx, instance: string, input: { user_ids: string[]; emails: string[] }): Promise<ActionResult> {
  const { id, occurrence } = parseInstanceId(instance);
  const undo = new UndoLog(ctx);
  const t = await target(ctx, id, occurrence);
  const row = t.row.rrule && t.key ? await materialize(ctx, t.row, t.key, undo) : t.row;
  await assertCanSee(ctx, row);
  const isGuest = (row.attendees ?? []).some((a) => a.user_id === ctx.user.id);
  if (!isGuest || row.guest_permissions?.invite === false) await assertCanEdit(ctx, row);
  const had = row.attendees ?? [];
  const more = [...input.user_ids.filter((u) => !had.some((a) => a.user_id === u)).map((u) => ({ type: 'staff', user_id: u })), ...input.emails.map((e) => e.toLowerCase()).filter((e) => !had.some((a) => a.email?.toLowerCase() === e)).map((e) => ({ type: 'guest', email: e }))];
  if (!more.length) throw badRequest('Everyone you chose is already invited.');
  await undo.touch(row.id);
  await save(ctx, row.id, { attendees: await applyAutoDecline(ctx, normalizeAttendees([...had, ...more]), row.start_at, row.end_at) }, `Invited by ${ctx.user.name}`);
  const fresh = (await freshRow(ctx.agency.id, row.id))!;
  await notifyUsers(ctx.agency.id, input.user_ids.filter((u) => u !== ctx.user.id), { title: `${ctx.user.name} invited you to "${titleOutside(row)}"`, body: formatWhen(row.start_at, ctx.agency.timezone, row.all_day === true).text, link: eventLink(row, ctx.agency.timezone) });
  if (input.emails.length) await emailGuests(ctx.agency, ctx.user, { ...fresh, attendees: (fresh.attendees ?? []).filter((a) => a.email && input.emails.some((e) => e.toLowerCase() === a.email!.toLowerCase())) }, 'invited');
  return finish(ctx, undo, `Invited guests to "${row.title}"`, [row.id]);
}

export async function rsvp(ctx: Ctx, id: string, input: { response: 'yes' | 'no' | 'maybe'; note?: string | null; proposed_start?: string | null; proposed_end?: string | null; occurrence?: string | null; scope?: 'this' | 'all' }): Promise<ActionResult> {
  const undo = new UndoLog(ctx);
  const t = await target(ctx, id, input.occurrence);
  const row = t.row.rrule && input.scope !== 'all' && t.key ? await materialize(ctx, t.row, t.key, undo) : t.row;
  const attendees = row.attendees ?? [];
  if (!attendees.some((a) => a.user_id === ctx.user.id)) throw forbidden('You are not a guest of this event.');
  if (input.proposed_start && Number.isNaN(new Date(input.proposed_start).getTime())) throw badRequest('The proposed time could not be read.');
  const next = attendees.map((a) => a.user_id !== ctx.user.id ? a : {
    ...a, rsvp: input.response, rsvp_note: input.note?.trim() || undefined, responded_at: now().toISOString(),
    proposed_start: input.proposed_start ? new Date(input.proposed_start).toISOString() : undefined,
    proposed_end: input.proposed_start ? new Date(input.proposed_end ?? new Date(input.proposed_start).getTime() + (row.end_at.getTime() - row.start_at.getTime())).toISOString() : undefined,
  });
  await undo.touch(row.id);
  await save(ctx, row.id, { attendees: next });
  const answer = { yes: 'accepted', no: 'declined', maybe: 'might come to' }[input.response];
  await notifyUsers(ctx.agency.id, [row.organizer_id !== ctx.user.id ? row.organizer_id : null], { title: `${ctx.user.name} ${answer} "${titleOutside(row)}"${input.proposed_start ? ' and proposed a new time' : ''}`, body: input.note ?? null, link: eventLink(row, ctx.agency.timezone) });
  return finish(ctx, undo, `Answered the invitation to "${row.title}"`, [row.id]);
}

/** The organizer accepts the time a guest proposed: the event moves there. */
export async function acceptProposal(ctx: Ctx, id: string, input: { user_id: string; override_reason?: string | null; notify?: boolean }): Promise<ActionResult> {
  const row = await requireRow(ctx, id);
  const guest = (row.attendees ?? []).find((a) => a.user_id === input.user_id);
  if (!guest?.proposed_start) throw badRequest('That guest has not proposed a new time.');
  const attendees = (row.attendees ?? []).map((a) => ({ ...a, proposed_start: undefined, proposed_end: undefined, ...(a.user_id === input.user_id ? { rsvp: 'yes' as const } : {}) }));
  return updateEvent(ctx, id, { start_at: guest.proposed_start, end_at: guest.proposed_end ?? new Date(new Date(guest.proposed_start).getTime() + (row.end_at.getTime() - row.start_at.getTime())).toISOString(), attendees }, { override_reason: input.override_reason, notify: input.notify });
}

/**
 * A repeating visit on an authorization never runs past its end, in any year. The new rule and the last day, or nothing when the
 * series already stops by then (or starts after it, which the warning about the authorization says).
 */
async function endAtAuthorization(ctx: Ctx, series: EventRow): Promise<{ rrule: string; ends: string } | null> {
  const [auth] = await query<{ end_date: string | null }>(`select end_date from o_authorization where agency_id = $1 and id = $2 and deleted_at is null`, [ctx.agency.id, series.authorization_id]);
  const tz = tzOf(series, ctx.agency.timezone);
  if (!auth?.end_date || !series.rrule || localDate(series.start_at, tz) > auth.end_date) return null;
  try {
    const all = expand({ rrule: series.rrule, dtstart: toLocal(series.start_at, tz), tz, from: series.start_at, to: new Date(series.start_at.getTime() + 6 * 366 * 86_400_000), limit: 1500 });
    const last = all.at(-1);
    return last && localDate(last.start, tz) > auth.end_date ? { rrule: capRule(series.rrule, auth.end_date), ends: auth.end_date } : null;
  } catch (error) { if (error instanceof RecurrenceError) throw badRequest(error.message); throw error; }
}

// ---------- Time off approval ----------

export async function decideTimeOff(ctx: Ctx, id: string, input: { approve: boolean; note?: string | null }): Promise<ActionResult> {
  const row = await requireRow(ctx, id);
  if (row.kind !== 'out_of_office') throw badRequest('This entry is not time off.');
  if (row.approval_status !== 'pending') throw conflict('This time off is not waiting for a decision.');
  const [supervised] = await query(`select 1 from staff_account where agency_id = $1 and user_id = $2 and supervisor_user_id = $3`, [ctx.agency.id, row.staff_id, ctx.user.id]);
  if (row.staff_id === ctx.user.id || !(supervised || canManageOthers(ctx) || ctx.can('workforce.manage'))) throw forbidden('Only the person’s supervisor or a calendar manager can approve time off.');
  if (!input.approve && !input.note?.trim()) throw badRequest('Comments are required.');
  const undo = new UndoLog(ctx);
  await undo.touch(row.id);
  await save(ctx, row.id, { approval_status: input.approve ? 'approved' : 'declined', approved_by: ctx.user.id }, input.note ?? undefined);
  await notifyUsers(ctx.agency.id, [row.staff_id], { title: input.approve ? 'Your time off was approved' : 'Your time off was not approved', body: [formatWhen(row.start_at, ctx.agency.timezone, row.all_day === true).text, input.note].filter(Boolean).join(' · '), link: eventLink(row, ctx.agency.timezone) });
  const fresh = (await freshRow(ctx.agency.id, row.id))!;
  const affected = input.approve ? await affectedAppointments(ctx, fresh) : [];
  await askToRebook(ctx, fresh, affected);
  const result = await finish(ctx, undo, input.approve ? 'Approved time off' : 'Declined time off', [row.id], { affected });
  if (input.note?.trim()) await query(`update o_time_off_request set decision_note = $3 where agency_id = $1 and calendar_event_id = $2 and deleted_at is null`, [ctx.agency.id, row.id, input.note.trim()]);
  return result;
}

// ---------- Group sessions ----------

function normalizeRoster(raw: unknown, existing: RosterEntry[], capacity: number | null): RosterEntry[] {
  if (raw === null) return [];
  if (!Array.isArray(raw)) throw badRequest('The roster must be a list of members.');
  const out: RosterEntry[] = [];
  for (const item of raw as Array<Record<string, unknown>>) {
    const memberId = String(item?.member_id ?? '');
    if (!/^[0-9a-f-]{36}$/i.test(memberId)) throw badRequest('Choose a member for each roster line.');
    if (out.some((e) => e.member_id === memberId)) continue;
    const before = existing.find((e) => e.member_id === memberId);
    const status = item.status === 'waitlisted' || item.status === 'removed' ? item.status : 'enrolled';
    out.push({ member_id: memberId, status, attendance: typeof item.attendance === 'string' ? item.attendance : before?.attendance ?? null, attendance_note: typeof item.attendance_note === 'string' ? item.attendance_note.slice(0, 500) : before?.attendance_note,
      ...(before?.evidence ? { evidence: before.evidence, evidence_at: before.evidence_at, evidence_by: before.evidence_by } : {}), ...(before?.makeup_for ? { makeup_for: before.makeup_for } : {}), ...(before?.makeup_event_id ? { makeup_event_id: before.makeup_event_id } : {}),
      note_id: before?.note_id, added_at: before?.added_at ?? now().toISOString(),
      ...(before?.invite ? { invite: before.invite, invited_at: before.invited_at, invite_token: before.invite_token, invite_message_id: before.invite_message_id, answered_at: before.answered_at, answered_how: before.answered_how } : {}) });
  }
  if (capacity && out.filter((e) => e.status === 'enrolled').length > capacity) throw badRequest(`This group is limited to ${capacity}. Add the others to the waitlist.`);
  return out;
}

export async function changeRoster(ctx: Ctx, id: string, input: { occurrence?: string | null; add?: string[]; remove?: string[]; attendance?: Array<{ member_id: string; attendance: string | null; note?: string | null }>; scope?: 'this' | 'all' }): Promise<ActionResult> {
  if (!ctx.can('calendar_event.edit')) throw forbidden('Your role does not allow you to change calendar entries.');
  const undo = new UndoLog(ctx);
  const t = await target(ctx, id, input.occurrence);
  // Attendance belongs to one session; adding or removing people can apply to the whole series.
  const row = t.row.rrule && (input.scope !== 'all' || input.attendance?.length) ? await single(ctx, id, input.occurrence, undo) : t.row;
  await assertCanEdit(ctx, row);
  if (!row.is_group) throw badRequest('This is not a group session.');
  let roster: RosterEntry[] = (row.roster ?? []).map((e) => ({ ...e }));
  const holds = await groupLimit(ctx, row, null);
  const capacity = holds?.limit ?? null;
  const enrolled = () => roster.filter((e) => e.status === 'enrolled').length;
  const waitlisted: string[] = [];
  const promoted: string[] = [];
  const chosen = await mayPutMembers(ctx, 'calendar_event', (input.add ?? []).filter((m) => !roster.some((e) => e.member_id === m)), 'add');
  for (const memberId of input.add ?? []) {
    const [member] = await query(`select 1 from o_member where agency_id = $1 and id = $2 and deleted_at is null`, [ctx.agency.id, memberId]);
    if (!member) throw badRequest('Choose a member from the list.');
    const existing = roster.find((e) => e.member_id === memberId);
    const status = capacity && enrolled() >= capacity ? 'waitlisted' as const : 'enrolled' as const;
    if (existing && existing.status !== 'removed') continue;
    if (status === 'waitlisted') waitlisted.push(memberId);
    if (existing) existing.status = status; else roster.push({ member_id: memberId, status, attendance: null, added_at: now().toISOString() });
  }
  for (const memberId of input.remove ?? []) {
    const existing = roster.find((e) => e.member_id === memberId);
    if (!existing) continue;
    if (existing.note_id || existing.attendance) existing.status = 'removed'; else roster = roster.filter((e) => e !== existing);
  }
  // A freed place goes to whoever has waited longest.
  for (const e of roster.filter((x) => x.status === 'waitlisted').sort((a, b) => a.added_at.localeCompare(b.added_at))) {
    if (capacity && enrolled() >= capacity) break;
    e.status = 'enrolled'; promoted.push(e.member_id);
  }
  for (const mark of input.attendance ?? []) {
    const entry = roster.find((e) => e.member_id === mark.member_id && e.status === 'enrolled');
    if (!entry) throw badRequest('Attendance can only be marked for members on the roster.');
    entry.attendance = mark.attendance;
    if (mark.note !== undefined) entry.attendance_note = mark.note?.slice(0, 500) || undefined;
  }
  await undo.touch(row.id);
  await save(ctx, row.id, { roster }); await logAll(ctx, chosen, row.id);
  // Past the size of a counseling group somebody decides; the person waits meanwhile.
  const left = waitlisted.filter((m) => roster.find((e) => e.member_id === m)?.status === 'waitlisted');
  if (holds?.from === 'rule' && left.length) await (await import('./classes.js')).reviewFullGroup(ctx, row, left.length, holds.limit);
  if (input.remove?.length) await releaseMakeups(ctx.agency.id, row.id, input.remove);
  const warnings = await membersTaken(ctx, row, (input.add ?? []).filter((m) => roster.find((e) => e.member_id === m)?.status === 'enrolled'));
  return finish(ctx, undo, `Changed the roster of "${row.title}"`, [row.id], { warnings, waitlisted: waitlisted.filter((m) => roster.find((e) => e.member_id === m)?.status === 'waitlisted'), promoted: promoted.filter((m) => !(input.add ?? []).includes(m)) });
}

/** One group session (a date of a series becomes its own row), for roll call and make-ups. */
export async function groupSession(ctx: Ctx, instance: string): Promise<{ row: EventRow; undo: UndoLog }> {
  if (!ctx.can('calendar_event.edit')) throw forbidden('Your role does not allow you to change calendar entries.');
  const { id, occurrence } = parseInstanceId(instance);
  const undo = new UndoLog(ctx);
  const [found] = await query<EventRow>(`select id, is_group from ${TABLE} where agency_id = $1 and id = $2 and deleted_at is null`, [ctx.agency.id, id]);
  if (!found) throw notFound('Group session');
  if (!found.is_group) throw badRequest('This is not a group session.');
  const row = await single(ctx, id, occurrence, undo);
  await assertCanEdit(ctx, row);
  return { row, undo };
}
export async function saveGroupSession(ctx: Ctx, undo: UndoLog, row: EventRow, patch: Record<string, unknown>, summary: string, version?: string | null): Promise<ActionResult> {
  await undo.touch(row.id);
  await save(ctx, row.id, patch, undefined, version);
  return finish(ctx, undo, summary, [row.id]);
}

// ---------- Bulk reassignment when someone is out ----------

export async function bulkReassign(ctx: Ctx, input: { from_staff_id: string; from: string; to: string; to_staff_id?: string | null; action: 'preview' | 'reassign' | 'cancel'; instance_ids?: string[]; reason?: string | null; override_reason?: string | null; notify?: boolean }): Promise<Record<string, unknown>> {
  if (!ctx.can('calendar_event.edit')) throw forbidden('Your role does not allow you to change calendar entries.');
  const from = new Date(input.from); const to = new Date(input.to);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || to <= from) throw badRequest('Choose the dates the person is out.');
  if (to.getTime() - from.getTime() > 92 * 86_400_000) throw badRequest('Reassign up to three months at a time.');
  const rows = await loadRows(ctx.agency.id, from, to, { tagged: true, where: `t.kind = 'appointment' and t.staff_id = $1 and t.status in ('requested', 'scheduled', 'confirmed')`, params: [input.from_staff_id] });
  let { instances } = await expandRows(ctx.agency.id, rows, from, to, ctx.agency.timezone);
  const idOf = (i: Instance) => (i.key && !i.exception ? `${i.row.id}_${i.key}` : i.row.id);
  if (input.instance_ids) instances = instances.filter((i) => input.instance_ids!.includes(idOf(i)));
  const presented = await presentAll(ctx, instances);
  const editable = new Set(presented.filter((e) => e.can_edit).map((e) => String(e.instance_id)));
  const targetCalendar = input.to_staff_id ? await ensurePersonalCalendar(ctx, input.to_staff_id) : null;
  const results: Array<Record<string, unknown>> = [];
  const undo = new UndoLog(ctx);
  for (const instance of instances) {
    const key = idOf(instance);
    const shown = presented.find((e) => e.instance_id === key) ?? null;
    if (!editable.has(key)) { results.push({ instance_id: key, event: shown, outcome: 'not_allowed', warnings: [] }); continue; }
    const asked = async () => (input.to_staff_id && input.action !== 'cancel'
      ? await conflictsFor(ctx, [{ ...partiesOf({ ...instance.row, staff_id: input.to_staff_id }), id: instance.row.id, seriesId: instance.seriesId, start: instance.start, end: instance.end, kind: 'appointment', travel_minutes_before: Number(instance.row.travel_minutes_before ?? 0), travel_minutes_after: Number(instance.row.travel_minutes_after ?? 0), appointment_type_id: instance.row.appointment_type_id, authorization_id: instance.row.authorization_id }]).then((list) => list.filter((w) => !w.ask))
      : []);
    let warnings = await asked();
    if (input.action === 'preview') { results.push({ instance_id: key, event: shown, outcome: warnings.length ? 'has_warnings' : 'ready', warnings }); continue; }
    try {
      if (input.action === 'cancel') {
        const done = await cancelEvent(ctx, instance.row.id, { reason: input.reason ?? 'staff_is_out', cancelled_by: 'agency', occurrence: instance.exception ? null : instance.key, scope: 'this', notify: input.notify });
        results.push({ instance_id: key, event: done.event, outcome: 'cancelled', warnings: [] });
      } else {
        if (!input.to_staff_id) throw badRequest('Choose who takes over the appointments.');
        // Checked again under the lock of a booking, so that nobody takes the time between the question and the move.
        const one = await atOnce(async () => {
          await oneBookingAtATime(ctx.agency.id, [input.to_staff_id!]);
          warnings = await asked();
          if (warnings.length && !input.override_reason?.trim()) return null;
          const one = instance.row.rrule ? await materialize(ctx, instance.row, instance.key!, undo) : instance.row;
          const [calendar] = await loadCalendars(ctx.agency.id, [one.calendar_id]);
          await undo.touch(one.id);
          await save(ctx, one.id, { staff_id: input.to_staff_id, ...(calendar?.type === 'personal' ? { calendar_id: targetCalendar!.id } : {}), ...(warnings.length ? { conflict_override_reason: fits(input.override_reason!.trim(), 500, 'override_reason'), conflict_override_by: ctx.user.id } : {}) }, input.reason ? `Reassigned: ${input.reason}` : 'Reassigned while staff is out');
          return one;
        });
        if (!one) { results.push({ instance_id: key, event: shown, outcome: 'skipped_warnings', warnings }); continue; }
        const fresh = (await freshRow(ctx.agency.id, one.id))!;
        await tellOthers(ctx, fresh, 'updated', { notify: input.notify }, `${ctx.user.name} moved "${fresh.title}" to your calendar`);
        results.push({ instance_id: key, event: (await presentAll(ctx, [asInstance(fresh)]))[0] ?? null, outcome: 'reassigned', warnings });
      }
    } catch (error) {
      results.push({ instance_id: key, event: shown, outcome: 'failed', message: (error as Error).message, warnings });
    }
  }
  const count = (outcome: string) => results.filter((r) => r.outcome === outcome).length;
  return { results, summary: { total: results.length, ready: count('ready'), has_warnings: count('has_warnings'), reassigned: count('reassigned'), cancelled: count('cancelled'), skipped: count('skipped_warnings') + count('not_allowed'), failed: count('failed') }, undo_id: input.action === 'reassign' ? await undo.save('Reassigned appointments') : null };
}

// ---------- Waitlist suggestions ----------

export async function waitlistMatches(ctx: Ctx, slot: { start: Date; end: Date; staff_id?: string | null; appointment_type_id?: string | null; site_id?: string | null; modality?: string | null }, limit = 10): Promise<Array<WaitlistMatch & { entry: Record<string, unknown> }>> {
  if (!ctx.can('waitlist_entry.view')) return [];
  const entries = await query<Record<string, unknown> & { id: string; created_at: Date }>(
    `select w.*, ${calledNameSql('m')} as member_name from o_waitlist_entry w join o_member m on m.id = w.member_id and m.deleted_at is null where w.agency_id = $1 and w.deleted_at is null and w.status in ('waiting', 'offered')`, [ctx.agency.id]);
  const matches = matchWaitlist(entries.map((e) => ({
    id: e.id, appointment_type_id: e.appointment_type_id as string | null, preferred_staff: e.preferred_staff as string[] | null, preferred_days: e.preferred_days as string[] | null,
    time_from: e.time_from as string | null, time_to: e.time_to as string | null, earliest_date: e.earliest_date as string | null, latest_date: e.latest_date as string | null,
    site_id: e.site_id as string | null, modality: e.modality as string | null, urgency: e.urgency as string | null, added_at: e.created_at.getTime(),
  })), { start: slot.start.getTime(), end: slot.end.getTime(), staff_id: slot.staff_id, appointment_type_id: slot.appointment_type_id, site_id: slot.site_id, modality: slot.modality, tz: ctx.agency.timezone }).slice(0, limit);
  const known = canManageOthers(ctx) || isScheduler(ctx) ? null : await visibleIds(ctx, 'member', entries.map((e) => String(e.member_id)));
  return matches.map((m) => {
    const e = entries.find((x) => x.id === m.id)!;
    return { ...m, entry: { id: e.id, member_id: e.member_id, member_name: ctx.can('member.view') && (!known || known.has(String(e.member_id))) ? e.member_name : null, appointment_type_id: e.appointment_type_id, urgency: e.urgency, status: e.status, preferred_days: e.preferred_days, time_from: e.time_from, time_to: e.time_to, created_at: e.created_at, last_contact_at: e.last_contact_at, days_waiting: Math.max(0, Math.floor((now().getTime() - e.created_at.getTime()) / 86_400_000)) } };
  });
}

// An entry saved from a general screen, by the assistant or through the API is booked like one made in the calendar: the same
// checks for conflicts and rights, the same invitations, recalls and follow-up tasks.
registerDoor('calendar_event', {
  create: async (ctx, values) => {
    const { _reason, ...input } = values;
    const made = await createEvent(ctx, input, { override_reason: typeof _reason === 'string' ? _reason : null });
    return getRecord(ctx, 'calendar_event', parseInstanceId(String(made.event!.id)).id);
  },
  update: async (ctx, id, patch, options) => {
    // A status has steps of its own, with what follows each: it is changed on the appointment.
    if ('status' in patch && patch.status !== (await getRecord(ctx, 'calendar_event', id)).status) throw fieldError('status', 'Change the status on the appointment in the calendar.');
    const { status: _same, ...rest } = patch;
    await updateEvent(ctx, id, rest, { version: options.version ?? null, override_reason: options.reason ?? null });
    return getRecord(ctx, 'calendar_event', id);
  },
});
