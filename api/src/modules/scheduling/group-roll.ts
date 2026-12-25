// Roll call for a group session: the facilitator confirms the topic and the real start, marks each person, and notes how the
// agency knows they took part. A make-up session is linked to the missed one, which keeps its own outcome, so a person
// never counts twice.
import { timeOf } from '../../lib/agency-date.js';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { conflict } from '../../lib/errors.js';
import { count } from '../../lib/words.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { picklistOptions } from '../../platform/engine.js';
import { ABSENT, cameToSession } from './visit-rules.js';
import { schedulingSettings } from './access.js';
import { assertCanSee, groupSession, saveGroupSession } from './actions.js';
import { expandRows, loadEventRow, loadRows, parseInstanceId, presentAll, TABLE } from './events.js';
import type { RosterEntry } from './event-rules.js';
import { localDate } from './tz.js';

const EVIDENCE = ['signature', 'remote_identity', 'staff_verified'] as const;
const session = z.string({ error: 'Session is required.' }).min(36).max(60).describe('The group session: its instance_id from search_calendar. One date of a series carries its date.');
const taskKey = (eventId: string, memberId: string) => `group_evidence:${eventId}:${memberId}`;

interface Mark { member_id: string; attendance: string; evidence?: (typeof EVIDENCE)[number] | null; note?: string }

/** A session has begun at its time, or earlier when it really started earlier: a visit may open some minutes before. */
export async function sessionStarted(agencyId: string, row: { id: string; start_at: Date; status: string }): Promise<boolean> {
  if (row.start_at <= now() || ['in_session', 'completed'].includes(row.status)) return true;
  return (await query(`select 1 from video_visit where agency_id = $1 and event_id = $2 and occurrence = '' and started_at is not null`, [agencyId, row.id])).length > 0;
}

async function confirmRollCall(ctx: Ctx, i: { event_id: string; topic?: string; started_at?: string; marks: Mark[]; version?: string }) {
  const { row, undo } = await groupSession(ctx, i.event_id);
  if (!(await sessionStarted(ctx.agency.id, row))) throw conflict('Roll call opens when the session starts.');
  if (['cancelled_by_member', 'cancelled_by_agency', 'rescheduled'].includes(row.status)) throw conflict('This session was canceled.');
  const allowed = (await picklistOptions(ctx.agency.id, 'group_attendance')).filter((o) => o.active !== false).map((o) => o.value);
  const roster: RosterEntry[] = (row.roster ?? []).map((e) => ({ ...e }));
  for (const [n, mark] of i.marks.entries()) {
    const entry = roster.find((e) => e.member_id === mark.member_id && e.status === 'enrolled');
    if (!entry) throw fieldError(`marks.${n}.member_id`, 'Attendance can only be marked for members on the roster.');
    if (!allowed.includes(mark.attendance)) throw fieldError(`marks.${n}.attendance`, 'Choose an attendance from the list.');
    // A signed note stands on this attendance; it is corrected through the note.
    if (entry.note_id && ABSENT.includes(mark.attendance) && !ABSENT.includes(String(entry.attendance))) throw fieldError(`marks.${n}.attendance`, 'This member has a note for the session. Void the note before marking them absent.');
    entry.attendance = mark.attendance;
    if (mark.note !== undefined) entry.attendance_note = mark.note || undefined;
    if (ABSENT.includes(mark.attendance) || mark.evidence === null) { delete entry.evidence; delete entry.evidence_at; delete entry.evidence_by; }
    else if (mark.evidence && mark.evidence !== entry.evidence) Object.assign(entry, { evidence: mark.evidence, evidence_at: now().toISOString(), evidence_by: ctx.user.id });
  }
  const unmarked = roster.filter((e) => e.status === 'enrolled' && !e.attendance);
  if (unmarked.length) throw fieldError('marks', `Mark attendance for ${count(unmarked.length, 'more member')}.`);
  const started = i.started_at ? new Date(i.started_at) : row.started_at instanceof Date ? row.started_at : row.start_at;
  if (started > now()) throw fieldError('started_at', 'The start time cannot be in the future.');
  if (Math.abs(started.getTime() - row.start_at.getTime()) > 12 * 3_600_000) throw fieldError('started_at', 'The start time must be on the day of the session.');
  const topic = (i.topic ?? String(row.class_topic ?? '')).trim();
  if (!topic) throw fieldError('topic', 'Session topic is required.');
  const result = await saveGroupSession(ctx, undo, row, { roster, class_topic: topic, started_at: started.toISOString(), roll_call_at: now().toISOString(), roll_call_by: ctx.user.id }, `Roll call for "${row.title}"`, i.version);

  // Only the people it is about: one task each, closed when the signature or check is recorded, and their charge is looked at again.
  const missing = roster.filter((e) => cameToSession(e) && !e.evidence).map((e) => e.member_id);
  if (schedulingSettings(ctx.agency).participation_evidence_required) {
    const { closeTask, createTask } = await import('../clinical/common.js');
    for (const e of roster.filter((x) => x.status === 'enrolled')) {
      if (missing.includes(e.member_id)) await createTask(ctx, { subject: 'Get the missing signature or identity check for a group session', description: `${row.title}, ${localDate(row.start_at, ctx.agency.timezone)}.`, assignee_id: row.staff_id ?? ctx.user.id,
        due_date: localDate(now(), ctx.agency.timezone), member_id: e.member_id, source: 'Calendar', source_key: taskKey(row.id, e.member_id) });
      else await closeTask(ctx, taskKey(row.id, e.member_id));
    }
  }
  const { recheckNotes } = await import('../billing/visit-link.js');
  await recheckNotes(ctx.agency, roster.map((e) => e.note_id).filter((x): x is string => Boolean(x)));
  return { ...result, missing_evidence: missing, required: schedulingSettings(ctx.agency).participation_evidence_required };
}

defineAction({
  name: 'confirm_group_roll_call', title: 'Confirm roll call', effect: 'change', permission: ['calendar_event.edit'],
  description: 'Records a group session’s topic, real start time and each member’s attendance. Every enrolled member needs a mark. Present members without a signature or identity check are returned in missing_evidence.',
  input: z.object({
    event_id: session, topic: z.string().trim().max(200).optional().describe('The topic that was covered. Left out: the planned topic.'),
    started_at: z.iso.datetime({ offset: true }).optional().describe('When the session really started. Left out: the time already recorded, or the planned start.'),
    marks: z.array(z.object({
      member_id: z.uuid().describe('A member on the roster.'), attendance: z.string({ error: 'Attendance is required.' }).max(80).describe('A value from the attendance list, for example attended, late, left_early, absent or excused.'),
      evidence: z.enum(EVIDENCE).nullable().optional().describe('signature: signed in; remote_identity: identity checked by video or phone; staff_verified: identity checked in person. Record only what happened. Null removes it.'),
      note: z.string().trim().max(500).optional().describe('A note about this member’s attendance.'),
    })).max(300).describe('One line per member.'),
    version: z.string().max(60).optional().describe('The version of the session when it was opened.'),
  }), run: confirmRollCall,
});

async function makeupSessions(ctx: Ctx, i: { event_id: string; member_id: string }) {
  // Reading makes nothing: a date of a series that has attendance already has its own row.
  const row = await loadEventRow(ctx.agency.id, parseInstanceId(i.event_id).id);
  if (!row || !row.is_group || row.rrule) throw fieldError('event_id', 'Choose a group session with attendance.');
  await assertCanSee(ctx, row);
  const entry = (row.roster ?? []).find((e) => e.member_id === i.member_id && e.status === 'enrolled');
  if (!entry) throw fieldError('member_id', 'Choose a member on the roster.');
  const at = now(); const to = new Date(at.getTime() + 90 * 86_400_000);
  const rows = await loadRows(ctx.agency.id, at, to, { where: `t.kind = 'appointment' and t.is_group is true and t.status in ('scheduled', 'confirmed') and ($1::uuid is null or t.appointment_type_id = $1)`, params: [row.appointment_type_id] });
  const { instances } = await expandRows(ctx.agency.id, rows, at, to, ctx.agency.timezone, { perSeriesLimit: 12 });
  const shown = await presentAll(ctx, instances.filter((x) => x.start > at));
  return { sessions: shown.filter((e) => e.access === 'details' && e.can_edit).sort((a, b) => timeOf(a.start_at) - timeOf(b.start_at)).slice(0, 40).map((e) => {
    const roster = (e.roster ?? []) as RosterEntry[]; const enrolled = roster.filter((r) => r.status === 'enrolled').length;
    return { instance_id: e.instance_id, title: e.title, topic: e.class_topic ?? null, start_at: e.start_at, end_at: e.end_at, staff_id: e.staff_id, enrolled, capacity: e.capacity ?? null, full: Boolean(e.capacity) && enrolled >= Number(e.capacity), on_roster: roster.some((r) => r.member_id === i.member_id && r.status !== 'removed') };
  }) };
}

async function addMakeup(ctx: Ctx, i: { event_id: string; member_id: string; session_id: string }) {
  const missed = await groupSession(ctx, i.event_id);
  const entry = (missed.row.roster ?? []).find((e) => e.member_id === i.member_id && e.status === 'enrolled');
  if (!entry) throw fieldError('member_id', 'Choose a member on the roster.');
  if (!ABSENT.includes(String(entry.attendance))) throw fieldError('member_id', 'A make-up is for a member marked absent or excused.');
  if (entry.makeup_event_id) throw conflict('This member already has a make-up for this session.');
  if (parseInstanceId(i.session_id).id === missed.row.id) throw fieldError('session_id', 'Choose a different session.');
  const to = await groupSession(ctx, i.session_id);
  if (to.row.start_at <= now()) throw fieldError('session_id', 'Choose a session that has not started.');
  const roster = (to.row.roster ?? []).map((e) => ({ ...e }));
  const there = roster.find((e) => e.member_id === i.member_id);
  if (there && there.status !== 'removed') throw fieldError('session_id', 'The member is already on that session’s roster, so it cannot count as a make-up.');
  if (to.row.capacity && roster.filter((e) => e.status === 'enrolled').length >= Number(to.row.capacity)) throw fieldError('session_id', 'That session is full.');
  const line: RosterEntry = { member_id: i.member_id, status: 'enrolled', attendance: null, added_at: now().toISOString(), makeup_for: { event_id: missed.row.id, date: missed.row.start_at.toISOString() } };
  if (there) roster[roster.indexOf(there)] = line; else roster.push(line);
  // One undo puts both sessions back.
  await missed.undo.touch(to.row.id);
  await saveGroupSession(ctx, to.undo, to.row, { roster }, `Added a make-up to "${to.row.title}"`);
  return saveGroupSession(ctx, missed.undo, missed.row, { roster: (missed.row.roster ?? []).map((e) => (e.member_id === i.member_id ? { ...e, makeup_event_id: to.row.id } : e)) }, `Booked a make-up for "${missed.row.title}"`);
}

const absentMember = z.uuid('Member is required.').describe('The member who missed the session.');
defineAction({
  name: 'list_makeup_sessions', title: 'List make-up sessions', effect: 'read', permission: ['calendar_event.view'],
  description: 'Lists coming group sessions of the same appointment type that a member could attend to make up a missed one.', input: z.object({ event_id: session, member_id: absentMember }), run: makeupSessions,
});
defineAction({
  name: 'book_makeup_session', title: 'Book make-up session', effect: 'change', permission: ['calendar_event.edit'],
  description: 'Adds a member who missed a group session to a later one as a make-up. The missed session keeps its attendance.',
  input: z.object({ event_id: session, member_id: absentMember, session_id: z.string({ error: 'Session is required.' }).min(36).max(60).describe('The later session, from list_makeup_sessions.') }), run: addMakeup,
});

/** A member taken off a make-up session, or a cancelled one, frees the missed session for another make-up. */
export async function releaseMakeups(agencyId: string, eventId: string, memberIds: string[]): Promise<void> {
  for (const memberId of memberIds) {
    await query(`update ${TABLE} set roster = (select jsonb_agg(case when e->>'member_id' = $2 then e - 'makeup_event_id' else e end) from jsonb_array_elements(roster) e), updated_at = $4
       where agency_id = $1 and roster @> $3::jsonb`, [agencyId, memberId, JSON.stringify([{ member_id: memberId, makeup_event_id: eventId }]), now()]);
  }
}
