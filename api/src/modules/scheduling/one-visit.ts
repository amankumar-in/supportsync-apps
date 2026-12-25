// A visit is one thread: the appointment, its session, its note and its charge show one status and one time. Precedent: athenaOne's encounter, which opens when the
// visit starts, is written while it goes on, and closes with the signature.
//   Starting the visit opens its note. The start and the end of the visit are the note's times; a time that a person typed stays as typed.
//   Signing waits until the visit has taken place. The signed note then has the last word: the appointment takes its times from it.
// How long a visit was booked for is never its length: without a start and an end, the times stay empty and staff enter them (CLIN-020).
import { z } from 'zod';
import { query } from '../../db/client.js';
import { openTags } from '../../db/scope.js';
import { dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { conflict, HttpError, ifRefused, notFound } from '../../lib/errors.js';
import { defineAction } from '../../platform/actions.js';
import { deleteRecord, updateRecord } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { freshRow, loadEventRow, parseInstanceId, TABLE, type EventRow } from './events.js';
import { formatWhen } from './notify.js';
import { fromLocal, parseLocalKey, timeOf, toLocal } from './tz.js';

const STARTED = ['in_session', 'completed'];
const OFF: Record<string, string> = { no_show: 'no_show', cancelled_by_member: 'cancelled', cancelled_by_agency: 'cancelled', rescheduled: 'cancelled' };
const OFF_WORDS: Record<string, string> = { no_show: 'a no-show', cancelled_by_member: 'canceled', cancelled_by_agency: 'canceled', rescheduled: 'rescheduled' };

export interface VisitTimes { date: string | null; start: string | null; end: string | null; minutes: number | null }
type Timed = Pick<EventRow, 'start_at' | 'end_at' | 'is_group' | 'status'> & { started_at?: unknown; completed_at?: unknown };
const at = (v: unknown): Date | null => (v ? new Date(v as string | Date) : null);
const clock = (d: Date, zone: string): string => timeOf(toLocal(d, zone));

/** When the visit really started and ended, as far as somebody recorded it while it took place. A visit closed long after it was over (the next day, or far past the booked time) has no end: nobody measured it. */
export function measured(row: Timed, zone: string): VisitTimes {
  const none = { date: null, start: null, end: null, minutes: null };
  const start = at(row.started_at); if (!start || !STARTED.includes(row.status)) return none;
  // An appointment that was completed without being started used to carry its booked start here.
  if (!row.is_group && start.getTime() === new Date(row.start_at).getTime()) return none;
  const date = dayIn(zone, start); const from = clock(start, zone); const end = row.status === 'completed' ? at(row.completed_at) : null;
  const booked = Math.max(0, new Date(row.end_at).getTime() - new Date(row.start_at).getTime()); const took = end ? end.getTime() - start.getTime() : 0;
  const believable = end !== null && took >= 60_000 && dayIn(zone, end) === date && took <= Math.max(booked * 2, booked + 45 * 60_000);
  if (!believable) return { date, start: from, end: null, minutes: null };
  const until = clock(end, zone); const minutes = minutesOf(until) - minutesOf(from);
  return minutes > 0 ? { date, start: from, end: until, minutes } : { date, start: from, end: null, minutes: null };
}
const minutesOf = (t: string): number => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const hm = (v: unknown): string | null => (v ? String(v).slice(0, 5) : null);
const day = (v: unknown): string | null => (v instanceof Date ? v.toISOString().slice(0, 10) : v ? String(v).slice(0, 10) : null);

interface NoteRow { id: string; number: string; status: string; author_id: string | null; member_id: string | null; service_date: unknown; start_time: string | null; end_time: string | null; duration_minutes: number | null; encounter_status: string | null; untouched: boolean }
/** The notes that belong to one appointment, the newest standing ones only. */
const notesOf = (agencyId: string, row: Pick<EventRow, 'id' | 'note_id'>): Promise<NoteRow[]> => openTags('calendar', () => query<NoteRow>(
  `select id::text, number, status, author_id, member_id::text, service_date::text as service_date, start_time::text as start_time, end_time::text as end_time, duration_minutes::int as duration_minutes, encounter_status,
          (status = 'draft' and autosaved_at is null and visit_id is null and narrative is null and member_response is null and plan is null and coalesce(content::text, '{}') in ('{}', 'null') and coalesce(next_steps::text, '[]') in ('[]', 'null') and coalesce(goal_links::text, '[]') in ('[]', 'null') and corrects_id is null) as untouched
     from o_note where agency_id = $1 and deleted_at is null and group_session_id is null and status not in ('superseded', 'entered_in_error', 'closed_unsigned') and (appointment_id = $2 or id = $3::uuid) order by created_at`, [agencyId, row.id, row.note_id]));

const system = { system: true, reason: 'Follows the visit' } as const;

/** The draft note follows its visit after every step. `before` is the appointment as it stood: a time that came from it is replaced, a time somebody typed stays. */
export async function followVisit(ctx: Ctx, eventId: string, before?: EventRow | null): Promise<void> {
  const row = await openTags('calendar', () => loadEventRow(ctx.agency.id, eventId)); if (!row || row.kind !== 'appointment' || row.is_group) return;
  const zone = ctx.agency.timezone; const is = measured(row, zone); const was = before ? measured(before, zone) : null;
  for (const n of await notesOf(ctx.agency.id, row)) {
    if (n.status !== 'draft') continue;
    if (!STARTED.includes(row.status) && n.untouched) {
      // The visit did not start after all, and nobody wrote anything: an empty draft would ask for a signature of something that never was.
      // A record under a legal hold stays, also an empty one.
      const gone = await openTags('calendar', () => deleteRecord(ctx, 'note', n.id, { system: true, skipHooks: true, reason: 'The visit has not started, and the note was empty' })).then(() => true, ifRefused(false));
      if (gone && row.note_id === n.id) await openTags('calendar', () => updateRecord(ctx, 'calendar_event', row.id, { note_id: null }, system));
      continue;
    }
    const patch: Record<string, unknown> = {}; const start = hm(n.start_time); const end = hm(n.end_time);
    const ownStart = start === null || (was?.start !== null && start === was?.start); const ownEnd = (end === null && n.duration_minutes === null) || (was?.end !== null && end === was?.end);
    if (ownStart && start !== is.start) patch.start_time = is.start;
    if (ownStart && is.date && day(n.service_date) !== is.date) patch.service_date = is.date;
    const from = ownStart ? is.start : start;
    if (ownEnd && end !== is.end && (is.end === null || (from !== null && minutesOf(is.end) > minutesOf(from)))) Object.assign(patch, { end_time: is.end, duration_minutes: is.end && from ? minutesOf(is.end) - minutesOf(from) : null });
    const off = OFF[row.status] ?? null; const outcome = n.encounter_status ?? 'completed';
    if (off && outcome === 'completed') patch.encounter_status = off;
    if (STARTED.includes(row.status) && before && OFF[before.status] === outcome) patch.encounter_status = 'completed';
    if (Object.keys(patch).length) await openTags('calendar', () => updateRecord(ctx, 'note', n.id, patch, system));
  }
}

/** The appointment a note is about, in a group its session. */
const visitOf = async (ctx: Ctx, note: Record<string, unknown>): Promise<EventRow | null> => {
  const [row] = await openTags('calendar', () => query<EventRow>(`select * from ${TABLE} where agency_id = $1 and deleted_at is null and kind = 'appointment' and (id::text = $2 or note_id = $3::uuid) order by (id::text = $2) desc limit 1`, [ctx.agency.id, note.appointment_id ?? null, note.id]));
  return row ?? null;
};

/** Why a note cannot be signed yet: what it is about has not taken place, is still going on, or did not take place. */
export async function visitProblems(ctx: Ctx, note: Record<string, unknown>): Promise<Array<{ path: string; message: string }>> {
  const zone = ctx.agency.timezone; const today = dayIn(zone, now()); const on = day(note.service_date); const start = hm(note.start_time); const end = hm(note.end_time); const problems: Array<{ path: string; message: string }> = [];
  if (on && on > today) return [{ path: 'service_date', message: `The date of service is ${formatDay(on)}, which is still ahead. A note is signed after the contact has taken place.` }];
  // Minutes of a clock that runs a little differently do not count as the future.
  if (on === today && (start ?? end) && minutesOf((end ?? start)!) > minutesOf(clock(now(), zone)) + 5) problems.push({ path: end ? 'end_time' : 'start_time', message: 'The time of the contact is still ahead. Enter when it took place.' });
  if (String(note.encounter_status ?? 'completed') !== 'completed' || note.group_session_id) return problems;
  const row = await visitOf(ctx, note); if (!row || row.is_group || row.status === 'completed') return problems;
  if (OFF[row.status]) problems.push({ path: 'encounter_status', message: `The appointment is marked as ${OFF_WORDS[row.status]}. Reopen it, or change the outcome of this note.` });
  else if (!end || !start) problems.push({ path: 'end_time', message: row.status === 'in_session' ? 'The visit is still going on. End it, or enter when it ended.' : `The visit booked for ${formatWhen(row.start_at, zone).text} is not completed yet. Start and end it, or enter when it took place.` });
  return problems;
}
const formatDay = (d: string): string => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(`${d}T00:00:00Z`));

/** After the signature: what the note says took place, took place. The appointment is completed with the note's times, so that the calendar, the chart, the hours by activity and the charge say the same. */
export async function visitSigned(ctx: Ctx, note: Record<string, unknown>): Promise<void> {
  if (note.group_session_id) return; const row = await visitOf(ctx, note); if (!row || row.is_group || (note.member_id && row.member_id && note.member_id !== row.member_id)) return;
  // A corrected note takes the place of the one it corrects.
  if (note.corrects_id && row.note_id === note.corrects_id) await openTags('calendar', () => updateRecord(ctx, 'calendar_event', row.id, { note_id: note.id }, { system: true, reason: `Corrected by note ${String(note.number)}` }));
  const as = { ...ctx, can: () => true } as Ctx; const outcome = String(note.encounter_status ?? 'completed'); const { changeStatus } = await import('./actions.js');
  if (outcome === 'completed') {
    if (OFF[row.status]) return;
    const zone = ctx.agency.timezone; const on = day(note.service_date); const start = hm(note.start_time); const end = hm(note.end_time);
    const moment = (t: string | null): string | null => (on && t ? fromLocal(parseLocalKey(`${on.replaceAll('-', '')}T${t.replace(':', '')}00`)!, zone).toISOString() : null); const times = { started_at: moment(start), completed_at: moment(end) };
    if (row.status !== 'completed') { await openTags('calendar', () => changeStatus(as, row.id, 'complete', { times, from_note: true })); return; }
    const patch = Object.fromEntries(Object.entries(times).filter(([k, v]) => v && at(row[k])?.toISOString().slice(0, 16) !== v.slice(0, 16)));
    if (Object.keys(patch).length) await openTags('calendar', () => updateRecord(ctx, 'calendar_event', row.id, patch, { system: true, reason: `Times of note ${String(note.number)}` }));
  } else if (['no_show', 'attempted'].includes(outcome) && ['scheduled', 'confirmed', 'checked_in', 'in_session'].includes(row.status)) {
    if (!['scheduled', 'confirmed'].includes(row.status)) await openTags('calendar', () => changeStatus(as, row.id, 'reopen', { from_note: true }));
    await openTags('calendar', () => changeStatus(as, row.id, 'no_show', { from_note: true }));
  }
}

/** A visit whose note is signed is not reopened: its time and its charge stand on that signature. */
export async function refuseSigned(ctx: Ctx, row: Pick<EventRow, 'id' | 'note_id' | 'is_group'>): Promise<void> {
  if (row.is_group) return; const signed = (await notesOf(ctx.agency.id, row)).find((n) => n.status !== 'draft');
  if (signed) throw conflict(`Note ${signed.number} of this visit is signed. Correct the note instead of reopening the visit.`);
}

export type Stage = 'ahead' | 'arrived' | 'under_way' | 'to_write' | 'to_sign' | 'to_cosign' | 'signed' | 'off';
/** Where a visit stands and when it took place, for every page that shows it. The note's times come first, then the visit's own; the booked time only says when it was planned. */
export async function visitThread(ctx: Ctx, row: EventRow): Promise<{ stage: Stage; status: string; date: string; start: string | null; end: string | null; minutes: number | null; times_from: 'note' | 'visit' | null; note: { id: string; number: string; status: string; mine: boolean } | null }> {
  const zone = ctx.agency.timezone; const notes = row.is_group || !ctx.can('note.view') ? [] : await notesOf(ctx.agency.id, row); const note = notes.find((n) => n.id === row.note_id) ?? notes.at(-1) ?? null; const is = measured(row, zone);
  const byNote = note && (note.start_time || note.duration_minutes); const start = byNote ? hm(note.start_time) : is.start; const end = byNote ? hm(note.end_time) : is.end;
  const stage: Stage = OFF[row.status] ? 'off' : row.status === 'in_session' ? 'under_way' : row.status === 'checked_in' ? 'arrived' : row.status !== 'completed' ? 'ahead' : !note ? 'to_write' : note.status === 'draft' ? 'to_sign' : note.status === 'pending_cosign' ? 'to_cosign' : 'signed';
  return { stage, status: row.status, date: (note && day(note.service_date)) ?? is.date ?? dayIn(zone, row.start_at), start, end, minutes: byNote ? note.duration_minutes ?? (start && end ? minutesOf(end) - minutesOf(start) : null) : is.minutes, times_from: byNote ? 'note' : is.start ? 'visit' : null,
    note: note ? { id: note.id, number: note.number, status: note.status, mine: note.author_id === ctx.user.id } : null };
}
/** The same for an open note: the visit it is about, with what can be done next. */
export async function visitOfOpenNote(ctx: Ctx, note: RecordRow) {
  const row = await visitOf(ctx, note); if (!row || row.is_group || !ctx.can('calendar_event.view')) return null;
  return { event_id: row.id, booked: { start_at: new Date(row.start_at).toISOString(), end_at: new Date(row.end_at).toISOString() }, can_end: note.status === 'draft' && row.status === 'in_session' && ctx.can('calendar_event.edit'), ...(await visitThread(ctx, row)) };
}

/** The session of a visit (room, phone or in person), when one was opened for it. */
const sessionOf = async (ctx: Ctx, id: string, occurrence: string | null) => (await query<{ id: string; place: string; status: string }>(`select id::text, place, status from video_visit where agency_id = $1 and event_id = $2 and occurrence = $3`, [ctx.agency.id, id, occurrence ?? '']))[0] ?? null;
const visitInput = { event_id: z.string().min(36).max(60).describe('The appointment, or one date of a repeating one (instance_id of the calendar).'), version: z.string().nullish().describe('The version of the entry that was read.') };
interface Step { event_id: string; note_id: string | null; /** Where the visit goes on, when it is not this page: the room of a video visit. */ open: string | null; visit: Awaited<ReturnType<typeof visitThread>> }
const answer = async (ctx: Ctx, id: string, open: string | null = null): Promise<Step> => { const row = await freshRow(ctx.agency.id, id); if (!row) throw notFound('Appointment'); const visit = await visitThread(ctx, row); return { event_id: row.id, note_id: visit.note?.id ?? null, open, visit }; };

/** The note of a visit that starts, for the person who holds it. A person who may not write one here (a trainee without a supervisor, a member closed to them) starts the visit all the same, and is told why when they open the note. */
export async function noteAtStart(ctx: Ctx, row: EventRow): Promise<string | null> {
  if (!row.member_id || row.is_group || row.staff_id !== ctx.user.id || !ctx.can('note.create')) return null;
  const { startNote } = await import('./actions.js');
  try { return String((await startNote(ctx, row.id)).note.id); } catch (error) { if (error instanceof HttpError) return null; throw error; }
}

defineAction({
  name: 'start_visit', title: 'Start visit', effect: 'change', permission: ['calendar_event.edit'],
  description: 'Starts an appointment that takes place now. For the staff member who holds it, the draft note opens with the member, the date and the start time. A video visit starts in its room: the answer then says where to go.',
  input: z.object(visitInput),
  run: async (ctx, i): Promise<Step> => {
    const { id, occurrence } = parseInstanceId(i.event_id); const row = await freshRow(ctx.agency.id, id); if (!row || row.kind !== 'appointment') throw notFound('Appointment');
    if (row.location_type === 'telehealth') { const { openForEvent } = await import('../visits/service.js'); const session = await openForEvent(ctx, i.event_id); return answer(ctx, id, `/visits/${session.id}`); }
    const { changeStatus } = await import('./actions.js'); const done = await changeStatus(ctx, id, 'start', { occurrence, version: i.version });
    return answer(ctx, String(done.event?.id ?? id));
  },
});
defineAction({
  name: 'end_visit', title: 'End visit', effect: 'change', permission: ['calendar_event.edit'],
  description: 'Ends a visit that took place. Its note takes the start, the end and the minutes and is ready to be finished and signed. Nothing is signed by this.',
  input: z.object(visitInput),
  run: async (ctx, i): Promise<Step> => {
    const { id, occurrence } = parseInstanceId(i.event_id); const session = await sessionOf(ctx, id, occurrence);
    if (session && session.status === 'open' && session.place === 'video') throw conflict('End a video visit in its room. Its outcome is asked for there.');
    let event = id; const { changeStatus } = await import('./actions.js');
    if (session && session.status !== 'not_started') { const visits = await import('../visits/service.js'); await visits.setOutcome(ctx, session.id, { outcome: 'completed' }); const [moved] = await query<{ event_id: string }>(`select event_id::text from video_visit where id = $1`, [session.id]); event = moved?.event_id ?? id; }
    else { const done = await changeStatus(ctx, id, 'complete', { occurrence, version: i.version }); event = String(done.event?.id ?? id); }
    const row = await freshRow(ctx.agency.id, event); if (!row) throw notFound('Appointment');
    // Whoever holds the visit has the note at hand, also when somebody else started it.
    await noteAtStart(ctx, row);
    return answer(ctx, event);
  },
});
