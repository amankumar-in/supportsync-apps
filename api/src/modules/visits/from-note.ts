// "Record session" on a note (TELE-106): opens the session of the contact the note is about, where one control records it once everybody has agreed. What the AI drafts from it goes
// into this same note. Precedents: Abridge and Freed, where listening starts from the note. The rules of recording are not decided here: the session asks them (visits/capture.ts).
import { z } from 'zod';
import { query } from '../../db/client.js';
import { agencyToday, dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, forbidden } from '../../lib/errors.js';
import { defineAction } from '../../platform/actions.js';
import { getRecord, updateRecord } from '../../platform/engine.js';
import { toDay } from '../clinical/rules.js';
import { createEvent } from '../scheduling/actions.js';
import { openForEvent } from './service.js';

const PLACE: Record<string, string> = { video: 'telehealth', phone: 'phone' };
/** Where a contact in person takes place: the note's place of service says it, else its site, else the community. */
const inPerson = (note: Record<string, unknown>): string => (note.place_of_service === '12' ? 'member_home' : note.site_id ? 'site' : 'community');

export async function sessionFromNote(ctx: Ctx, noteId: string): Promise<{ visit_id: string }> {
  const note = await getRecord(ctx, 'note', noteId);
  if (note.status !== 'draft') throw conflict('This note is signed. A session is recorded before the note is signed.');
  if (note.author_id !== ctx.user.id) throw forbidden('Only the note’s author can record a session for it.');
  if (note.group_session_id) throw badRequest('This note belongs to a group session. Record it from the group visit.');
  if (!note.member_id) throw badRequest('Choose the member first.');
  if (note.visit_id) return { visit_id: String(note.visit_id) };
  const mine = `e.agency_id = $1 and e.deleted_at is null and e.kind = 'appointment' and coalesce(e.status, 'scheduled') not in ('cancelled_by_member', 'cancelled_by_agency', 'rescheduled', 'no_show')`;
  const [linked] = await query<{ id: string }>(`select e.id::text from o_calendar_event e where ${mine} and (e.note_id = $2 or e.id::text = $3) order by e.start_at desc limit 1`, [ctx.agency.id, noteId, note.appointment_id ?? null]);
  const open = async (event: string) => { const { id } = await openForEvent(ctx, event); await query(`update video_visit set note_id = $2 where id = $1 and agency_id = $3 and note_id is null`, [id, noteId, ctx.agency.id]); return { visit_id: id }; };
  if (linked) return open(linked.id);
  if (toDay(note.service_date) !== agencyToday(ctx)) throw badRequest('The date of service is not today. A session is recorded while it takes place.');
  // An appointment with this member that is due about now is the one the note is about, unless another note was started from it.
  const [due] = await query<{ id: string }>(
    `select e.id::text from o_calendar_event e where ${mine} and e.member_id = $2 and e.staff_id = $3 and e.note_id is null and e.rrule is null and coalesce(e.is_group, false) = false and coalesce(e.status, 'scheduled') <> 'completed' and e.start_at between $4::timestamptz - interval '2 hours' and $4::timestamptz + interval '1 hour' order by abs(extract(epoch from e.start_at - $4::timestamptz)) limit 1`, [ctx.agency.id, note.member_id, ctx.user.id, now()]);
  let event = due?.id;
  if (!event) {
    const start = new Date(Math.floor(now().getTime() / 60_000) * 60_000); const place = PLACE[String(note.contact_method ?? '')] ?? inPerson(note);
    if (dayIn(ctx.agency.timezone, start) !== agencyToday(ctx)) throw badRequest('Try again in a minute.');
    const made = await createEvent(ctx, { kind: 'appointment', member_id: note.member_id, staff_id: ctx.user.id, start_at: start.toISOString(), end_at: new Date(start.getTime() + 30 * 60_000).toISOString(), location_type: place, ...(place === 'site' ? { site_id: note.site_id } : {}), ...(note.episode_id ? { episode_id: note.episode_id } : {}), ...(note.program_id ? { program_id: note.program_id } : {}) },
      { override_reason: 'The contact takes place now. Started from its note.', under_way: true, notify: false });
    event = String(made.event?.id ?? ''); if (!event) throw conflict('The session could not be opened. Start it from the calendar.');
  }
  // The note's own link comes first: what is drafted from the session finds its way into this note by it.
  await updateRecord(ctx, 'calendar_event', event, { note_id: noteId }, { system: true, reason: 'Started from the note' });
  await updateRecord(ctx, 'note', noteId, { appointment_id: event }, { system: true, reason: 'Session started from the note' });
  return open(event);
}

defineAction({
  name: 'open_note_session', title: 'Open the session of a note', effect: 'change', permission: ['note.create', 'calendar_event.view'],
  description: 'Opens the session of the contact a draft note is about, so that it can be recorded with consent and a draft written into this note. Without an appointment, one is added to the calendar for now.',
  input: z.object({ note_id: z.uuid().describe('The draft note.') }), run: (ctx, i) => sessionFromNote(ctx, i.note_id),
});
