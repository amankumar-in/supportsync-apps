// The notes of a group session. The session itself is on the calendar: who was enrolled, who came and how the agency knows it are its roster and nowhere
// else (scheduling/group-roll.ts). This record holds only what is written about it: the part about the group, once, and each person's own part. Notes
// are made from the two, one for each person who came, through the same door as the note of any other visit. Nothing about another person ever goes into
// a member's note. Precedents: group notes in the leading behavioral health records (attendance first, then one shared and one personal part).
import { holdersOf } from '../../platform/by-role.js';
import { isEcmSql } from '../casework/program-rules.js';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { agencyToday } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, forbidden, HttpError, ifMissing, logFailure, notFound } from '../../lib/errors.js';
import { count } from '../../lib/words.js';
import { registerDdl } from '../../platform/ddl.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { createRecord, getRecord } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { changeStatus, createEvent, groupSession, NOTE_CONTACT, readRow, startNote } from '../scheduling/actions.js';
import { ensurePersonalCalendar } from '../scheduling/access.js';
import { asInstance, expandRows, loadRows, parseInstanceId, presentAll, TABLE, type EventRow } from '../scheduling/events.js';
import type { RosterEntry } from '../scheduling/event-rules.js';
import { fromLocal, localDate, parseDate, parseTime } from '../scheduling/tz.js';
import { cameToSession } from '../scheduling/visit-rules.js';
import { settingsOf, sysUpdate } from './common.js';
import { publishedForm } from './forms.js';
import { sessionStarted } from '../scheduling/group-roll.js';
import { visitFacts } from '../visits/care.js';
import { groupWithoutConsent } from '../visits/group.js';
import type { VisitRow } from '../visits/service.js';
import type { Answers } from './forms-eval.js';
import { saveDraft, signNote } from './notes.js';

type Row = Record<string, unknown>;
/** What is written about one person. Who they are and whether they came is on the roster. */
export interface OwnPart { member_id: string; individual_narrative?: string | null; individual_content?: Answers | null; minutes?: number | null }
registerDdl(`create unique index if not exists o_group_session_event on o_group_session (agency_id, event_id) where event_id is not null and deleted_at is null`);

const CLOSED = ['cancelled_by_member', 'cancelled_by_agency', 'rescheduled'];
const session = z.string({ error: 'Session is required.' }).min(36).max(60).describe('The group session on the calendar: its instance_id from search_calendar.');
const record = z.uuid().describe('The group notes, from open_group_notes.');
const enrolled = (row: EventRow): RosterEntry[] => (row.roster ?? []).filter((e) => e.status === 'enrolled');

async function load(ctx: Ctx, id: string): Promise<{ doc: RecordRow; row: EventRow }> {
  const doc = await getRecord(ctx, 'group_session', id); if (!doc.event_id) throw notFound('Group session');
  const { row } = await readRow(ctx, String(doc.event_id)); return { doc, row };
}
const mayWrite = (ctx: Ctx, row: EventRow, doc: RecordRow): boolean => ctx.can('note.create') && ctx.can('group_session.edit') && (row.staff_id === ctx.user.id || doc.created_by === ctx.user.id || (row.attendees ?? []).some((a) => a.user_id === ctx.user.id) || ctx.can('notes.cosign'));

/** How the group met: what staff wrote with the notes, else where the calendar entry says it took place. Every note about the session starts with it. */
const METHODS = ['in_person', 'video', 'phone'] as const;
const methodOf = (doc: RecordRow, row: EventRow): string | null => (doc.contact_method as string | null) ?? NOTE_CONTACT[row.location_type ?? ''] ?? null;
export async function groupNotesView(ctx: Ctx, id: string) {
  const { doc, row } = await load(ctx, id); const [event] = await presentAll(ctx, [asInstance(row)]); if (!event) throw notFound('Group session'); const held = await groupWithoutConsent(ctx.agency, row.id); const [visit] = await query<VisitRow>(`select * from video_visit where agency_id = $1 and event_id = $2 and occurrence = '' and started_at is not null and ended_at is not null`, [ctx.agency.id, row.id]); const met = visit ? await visitFacts(ctx, visit) : null;
  const roster = enrolled(row); const ids = roster.map((e) => e.member_id); const names = ((event._labels as Row | undefined)?.members ?? {}) as Record<string, string>;
  const notes = ids.length && ctx.can('note.view') ? await query<{ id: string; number: string; status: string; member_id: string; author_id: string; sensitive: boolean | null }>(`select id::text, number, status, member_id::text, author_id, sensitive from o_note where agency_id = $1 and group_session_id = $2 and deleted_at is null and status not in ('superseded', 'entered_in_error')`, [ctx.agency.id, id]) : [];
  const own = (doc.attendees ?? []) as OwnPart[]; const template = doc.template_form_id ? await publishedForm(ctx, String(doc.template_form_id)).catch(ifMissing(null)) : null;
  const people = roster.map((e) => {
    const note = notes.find((n) => n.member_id === e.member_id) ?? null; const part = own.find((o) => o.member_id === e.member_id);
    return { member_id: e.member_id, name: names[e.member_id] ?? 'Member', attendance: e.attendance, came: cameToSession(e), /** Took part without having agreed to telehealth: no note before the consent is on file. */ held: cameToSession(e) && held.has(e.member_id), evidence: e.evidence ?? null, narrative: part?.individual_narrative ?? null, content: part?.individual_content ?? {}, minutes: part?.minutes ?? null, note: note && (note.sensitive !== true || ctx.can('phi.sensitive') || note.author_id === ctx.user.id) ? { id: note.id, number: note.number, status: note.status, mine: note.author_id === ctx.user.id } : null };
  });
  const started = await sessionStarted(ctx.agency.id, row); const marked = roster.length > 0 && roster.every((e) => e.attendance);
  return {
    id, version: doc.updated_at, number: doc.number, event, shared: { narrative: (doc.shared_narrative as string | null) ?? null, content: (doc.shared_content ?? {}) as Answers }, template_form_id: doc.template_form_id ?? null, template: template ? { definition: template.definition, version: template.version } : null,
    core_services: (doc.core_services ?? []) as string[], /** Someone on the roster has an open ECM case, whose notes need a core service. */ ecm: await inEcm(ctx, ids),
    time: { start: doc.start_time ? String(doc.start_time).slice(0, 5) : null, end: doc.end_time ? String(doc.end_time).slice(0, 5) : null }, contact_method: methodOf(doc, row), facilitator_id: (doc.facilitator_id as string | null) ?? null, /** What the visit measured. Staff take it over or write their own. */ measured: met?.start_time && met.end_time && met.start_time < met.end_time ? { start: met.start_time, end: met.end_time } : null, visit_id: visit?.id ?? null,
    people, /** Written about someone who is not on the roster any more: kept, and said. */ off_roster: own.filter((o) => (o.individual_narrative || Object.keys(o.individual_content ?? {}).length) && !ids.includes(o.member_id)).length,
    over: row.end_at <= now() || row.status === 'completed', roll_call: { open: started && !CLOSED.includes(row.status), done: marked, at: (row as unknown as Row).roll_call_at ?? null }, canceled: CLOSED.includes(row.status), can: { write: mayWrite(ctx, row, doc), roll: ctx.can('calendar_event.edit') && event.can_edit === true },
  };
}

defineAction({
  name: 'open_group_notes', title: 'Open the notes of a group session', effect: 'draft', permission: ['note.create', 'group_session.create'], description: 'Opens the notes of a group session on the calendar and starts them when there are none. Attendance comes from the session’s roll call.', input: z.object({ event_id: session }),
  run: (ctx, i) => openNotes(ctx, i.event_id),
});
async function openNotes(ctx: Ctx, instance: string): Promise<{ id: string; started: boolean }> {
    const { row } = await groupSession(ctx, instance); if (CLOSED.includes(row.status)) throw conflict('This session was canceled.');
    const find = () => query<{ id: string }>(`select id::text from o_group_session where agency_id = $1 and event_id = $2 and deleted_at is null`, [ctx.agency.id, row.id]); const [open] = await find(); if (open) return { id: open.id, started: false };
    // The appointment type's template opens with the notes, else the agency's group template.
    const [form] = await query<{ id: string }>(`select f.id::text from o_form_definition f where f.agency_id = $1 and f.deleted_at is null and f.category = 'note_template' and f.status = 'published' and (f.id = (select t.note_template_id from o_appointment_type t where t.agency_id = $1 and t.id = $2) or 'group_session' = any(f.note_types)) order by (f.id = (select t.note_template_id from o_appointment_type t where t.agency_id = $1 and t.id = $2)) desc nulls last, f.created_at limit 1`, [ctx.agency.id, row.appointment_type_id]);
    const asksTopic = form && String(row.class_topic ?? '').trim() ? JSON.stringify((await getRecord(ctx, 'form_definition', form.id, { system: true }).catch(logFailure('Group notes: the template of the topic'))) ?? null).includes('"group_topic"') : false;
    try {
      const made = await createRecord(ctx, 'group_session', { title: row.title, event_id: row.id, session_date: localDate(row.start_at, ctx.agency.timezone), facilitator_id: row.staff_id ?? null, program_id: row.program_id, template_form_id: form?.id ?? null, shared_narrative: null, attendees: [],
        // The topic of the roll call, when it was taken first, is the topic of the notes: asked once.
        ...(asksTopic ? { shared_content: { group_topic: String(row.class_topic).trim() } } : {}) }, { system: true }); return { id: made.id, started: true };
    } catch (e) { const [other] = await find(); if (other) return { id: other.id, started: false }; throw e; }
}
defineAction({ name: 'get_group_notes', title: 'Get the notes of a group session', effect: 'read', permission: ['group_session.view'], description: 'The shared part and each person’s own part of a group session’s notes, with attendance from the calendar and the notes made from them.', input: z.object({ id: record }), run: (ctx, i) => groupNotesView(ctx, i.id) });
const CLOCK = z.string().regex(/^\d{2}:\d{2}$/, 'Write the time as HH:MM.');
const minutesOf = (a: unknown, b: unknown): number | null => { const m = (t: unknown) => { const x = parseTime(String(t).slice(0, 5)); return x.h * 60 + x.mi; }; return a && b ? m(b) - m(a) : null; };
const answers = z.record(z.string().max(120), z.unknown());
defineAction({
  name: 'save_group_notes', title: 'Save group notes', effect: 'change', permission: ['group_session.edit', 'note.create'], description: 'Saves the shared part and people’s own parts of a group session before the notes are made. The shared part names no member.',
  input: z.object({
    id: record, version: z.string().max(60).optional().describe('The version of the notes when they were opened.'), narrative: z.string().max(20_000).nullish().describe('What the group did. Goes to every person’s note, so it names nobody.'), content: answers.optional().describe('Answers to the shared section of the template.'),
    start: CLOCK.nullish().describe('When the group started, as HH:MM. Written by staff.'), end: CLOCK.nullish().describe('When the group ended, as HH:MM. Written by staff.'), contact_method: z.enum(METHODS).nullish().describe('How the group met.'), facilitator_id: z.string().max(64).nullish().describe('The staff member who led the session.'),
    template_form_id: z.uuid().nullish().describe('The note template.'), core_services: z.array(z.string().max(80)).max(20).optional().describe('ECM core services the session was, from the picklist. They go to the notes of people in an ECM case.'), people: z.array(z.object({ member_id: z.uuid().describe('A member on the roster.'), narrative: z.string().max(20_000).nullish().describe('How this person took part.'), content: answers.optional().describe('Answers to this person’s part of the template.'), minutes: z.number().int().min(0).max(1440).nullish().describe('Minutes, when they differ from the session.') })).max(300).optional().describe('The people whose part changed.'),
  }),
  run: async (ctx, i) => {
    const { doc, row } = await load(ctx, i.id); if (!mayWrite(ctx, row, doc)) throw forbidden('Only the people who led the session, or a supervisor, write its notes.');
    if (i.version && new Date(i.version).getTime() !== new Date(doc.updated_at as string).getTime()) throw conflict('Someone else changed these notes. Open them again.');
    const patch: Row = {}; const parts = [...((doc.attendees ?? []) as OwnPart[])]; const ids = enrolled(row).map((e) => e.member_id); const [made] = await query(`select 1 from o_note where agency_id = $1 and group_session_id = $2 and deleted_at is null limit 1`, [ctx.agency.id, i.id]);
    if (made && (i.narrative !== undefined || i.content !== undefined || i.template_form_id !== undefined || i.start !== undefined || i.end !== undefined || i.contact_method !== undefined || i.facilitator_id !== undefined)) throw conflict('The shared part has already been added to the notes. Edit each person’s note instead.');
    if (i.narrative !== undefined) patch.shared_narrative = i.narrative?.trim() ? i.narrative : null; if (i.content !== undefined) patch.shared_content = i.content; if (i.template_form_id !== undefined) patch.template_form_id = i.template_form_id ?? null;
    if (i.start !== undefined) patch.start_time = i.start; if (i.end !== undefined) patch.end_time = i.end; const long = minutesOf(patch.start_time ?? doc.start_time, patch.end_time ?? doc.end_time); if (long !== null && long <= 0) throw fieldError('end', 'The end time is before the start time.');
    if (i.contact_method !== undefined) patch.contact_method = i.contact_method ?? null;
    if (i.facilitator_id !== undefined) { if (i.facilitator_id && !(await query(`select 1 from membership where agency_id = $1 and user_id = $2 and status = 'active'`, [ctx.agency.id, i.facilitator_id])).length) throw fieldError('facilitator_id', 'Choose a staff member of this agency.'); patch.facilitator_id = i.facilitator_id ?? null; }
    if (i.core_services !== undefined) { patch.core_services = i.core_services; if (made) await passOnServices(ctx, i.id, (doc.core_services ?? []) as string[], i.core_services); }
    for (const [n, p] of (i.people ?? []).entries()) {
      if (!ids.includes(p.member_id)) throw fieldError(`people.${n}.member_id`, 'This person is not on the roster of the session.'); const at = parts.findIndex((x) => x.member_id === p.member_id); const was = at < 0 ? { member_id: p.member_id } : parts[at]!;
      const next: OwnPart = { ...was, ...(p.narrative !== undefined ? { individual_narrative: p.narrative } : {}), ...(p.content !== undefined ? { individual_content: p.content as Answers } : {}), ...(p.minutes !== undefined ? { minutes: p.minutes } : {}) }; if (at < 0) parts.push(next); else parts[at] = next;
    }
    if (i.people) patch.attendees = parts; const saved = await sysUpdate(ctx, 'group_session', i.id, patch); return { version: saved.updated_at };
  },
});

const inEcm = async (ctx: Ctx, members: string[]): Promise<boolean> => members.length > 0 && (await query(`select 1 from o_episode e join o_program p on p.id = e.program_id where e.agency_id = $1 and e.member_id = any($2::uuid[]) and e.deleted_at is null and e.closed_on is null and ${isEcmSql('p')} limit 1`, [ctx.agency.id, members])).length > 0;
/** The core services can still be chosen while the notes are drafts: the person's own drafts of ECM cases that have none, or still have the earlier choice, get them. */
async function passOnServices(ctx: Ctx, id: string, was: string[], next: string[]): Promise<void> {
  const same = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));
  const drafts = await query<{ id: string; core_services: string[] | null }>(`select n.id::text, n.core_services from o_note n join o_episode x on x.id = n.episode_id join o_program p on p.id = x.program_id where n.agency_id = $1 and n.group_session_id = $2 and n.deleted_at is null and n.status = 'draft' and n.author_id = $3 and ${isEcmSql('p')}`, [ctx.agency.id, id, ctx.user.id]);
  for (const n of drafts) if (!n.core_services?.length || same(n.core_services, was)) await saveDraft(ctx, n.id, { core_services: next }, { keepVersion: true });
}
/** One note for each person who came and has none yet. The facts of the visit come from the calendar entry, as for any other visit. */
export async function createGroupNotes(ctx: Ctx, id: string) {
  const { doc, row } = await load(ctx, id); if (!mayWrite(ctx, row, doc)) throw forbidden('Only the people who led the session, or a supervisor, write its notes.');
  // Nobody is made the facilitator by opening the notes: a session whose class named no staff says who led it before its notes are made, and so before one is signed or charged.
  if (!doc.facilitator_id) throw fieldError('facilitator_id', 'Choose who led the session first.');
  const roster = enrolled(row); if (!roster.length) throw badRequest('No one is on the roster of this session.'); const unmarked = roster.filter((e) => !e.attendance); if (unmarked.length) throw badRequest(`Take attendance first: ${count(unmarked.length, 'person', 'people')} ${unmarked.length === 1 ? 'has' : 'have'} no attendance.`);
  const present = roster.filter(cameToSession); if (!present.length) throw badRequest('No one came to this session, so there are no notes to make.');
  const held = await groupWithoutConsent(ctx.agency, row.id); const came = present.filter((e) => !held.has(e.member_id)); if (!came.length) throw badRequest('No one who came has agreed to telehealth visits yet. Record their consent on the visit first.');
  // An ECM note is not signed without its core service, so it is asked for now and not after each note was read.
  if (!(doc.core_services as string[] | null)?.length && (await inEcm(ctx, came.map((e) => e.member_id)))) throw badRequest('Select the ECM core services first. The notes of members in an ECM case can’t be signed without one.');
  const length = minutesOf(doc.start_time, doc.end_time); if (settingsOf(ctx).logNoteTimes && !length) throw badRequest('Add when the session started and ended first.');
  const method = methodOf(doc, row); if (!method) throw badRequest('Choose the contact method first.');
  if (row.status !== 'completed') { if (row.end_at > now()) throw badRequest('Notes are made after the session has ended.'); await changeStatus(ctx, row.id, 'complete'); }
  const own = (doc.attendees ?? []) as OwnPart[]; const template = (doc.template_form_id as string | null) ?? null; const shared = (doc.shared_content ?? {}) as Answers; const made: Array<{ id: string; member_id: string }> = [];
  for (const e of came) {
    const part = own.find((o) => o.member_id === e.member_id); const { note, created } = await startNote(ctx, row.id, { member_id: e.member_id }); if (note.status !== 'draft') continue; const [linked] = await query(`select 1 from o_note where id = $1 and group_session_id = $2`, [note.id, id]); if (!created && linked) continue;
    await sysUpdate(ctx, 'note', String(note.id), { group_session_id: id }); const [ecm] = await query(`select 1 from o_note n join o_episode x on x.id = n.episode_id join o_program p on p.id = x.program_id where n.id = $1 and ${isEcmSql('p')}`, [note.id]);
    await saveDraft(ctx, String(note.id), { type: 'group_session', contact_method: method, participants: null, ...(ecm && (doc.core_services as string[] | null)?.length ? { core_services: doc.core_services } : {}), shared_section: doc.shared_narrative ?? null, ...(part?.individual_narrative ? { narrative: part.individual_narrative } : {}), ...(length ? (part?.minutes && part.minutes !== length ? { start_time: String(doc.start_time).slice(0, 5), end_time: null, duration_minutes: part.minutes } : { start_time: String(doc.start_time).slice(0, 5), end_time: String(doc.end_time).slice(0, 5), duration_minutes: length }) : part?.minutes ? { duration_minutes: part.minutes } : {}), ...(template ? { template_form_id: template, content: { ...shared, ...(part?.individual_content ?? {}) } } : {}) }, { keepVersion: true });
    made.push({ id: String(note.id), member_id: e.member_id });
  }
  await sysUpdate(ctx, 'group_session', id, { status: 'notes_created', ...(doc.notes_created_at ? {} : { notes_created_at: now().toISOString() }) }); return { created: made.length, notes: made };
}
defineAction({ name: 'create_group_notes', title: 'Create the notes of a group session', effect: 'draft', permission: ['note.create', 'group_session.edit'], description: 'Makes one draft note for each person who came, with the shared part and their own part. Needs the roll call. Someone who did not come gets no note: their attendance on the calendar says so.', input: z.object({ id: record }), run: (ctx, i) => createGroupNotes(ctx, i.id) });

/** Signs the drafts the person has opened and read. A note with something missing stays a draft and says why. */
export async function signGroupNotes(ctx: Ctx, id: string, read: string[]) {
  await load(ctx, id); const rows = await query<{ id: string; number: string }>(`select id::text, number from o_note where agency_id = $1 and group_session_id = $2 and deleted_at is null and status = 'draft' and author_id = $3 and id = any($4::uuid[]) order by number`, [ctx.agency.id, id, ctx.user.id, read]);
  const signed: string[] = []; const problems: Array<{ id: string; number: string; message: string }> = [];
  for (const r of rows) { try { await signNote(ctx, r.id); signed.push(r.id); } catch (error) { if (error instanceof HttpError) problems.push({ id: r.id, number: r.number, message: error.message }); else throw error; } }
  return { signed: signed.length, problems };
}

defineAction({
  name: 'list_group_sessions', title: 'List group sessions', effect: 'read', permission: ['calendar_event.view'], description: 'Group sessions of the last weeks and the next days from the calendar, with how many came and where their notes stand.', input: z.object({ days: z.number().int().min(1).max(180).default(30).describe('How many days back.') }),
  run: async (ctx, i) => {
    const from = new Date(now().getTime() - i.days * 86_400_000); const to = new Date(now().getTime() + 7 * 86_400_000); const rows = await loadRows(ctx.agency.id, from, to, { where: `t.kind = 'appointment' and t.is_group is true and t.status <> all($1::text[])`, params: [CLOSED] }); const { instances } = await expandRows(ctx.agency.id, rows, from, to, ctx.agency.timezone, { perSeriesLimit: 60 });
    const shown = (await presentAll(ctx, instances)).filter((e) => e.access === 'details'); const docs = await query<{ id: string; event_id: string; status: string; notes: number; open: number }>(`select g.id::text, g.event_id::text, g.status, count(n.id)::int as notes, count(n.id) filter (where n.status = 'draft')::int as open from o_group_session g left join o_note n on n.group_session_id = g.id and n.deleted_at is null and n.status not in ('superseded', 'entered_in_error') where g.agency_id = $1 and g.deleted_at is null and g.event_id = any($2::uuid[]) group by g.id`, [ctx.agency.id, shown.map((e) => parseInstanceId(String(e.instance_id)).id)]);
    return { sessions: shown.map((e) => { const roster = ((e.roster ?? []) as RosterEntry[]).filter((r) => r.status === 'enrolled'); const doc = parseInstanceId(String(e.instance_id)).occurrence ? undefined : docs.find((d) => d.event_id === parseInstanceId(String(e.instance_id)).id); return { instance_id: e.instance_id, title: e.title, topic: e.class_topic ?? null, start_at: e.start_at, end_at: e.end_at, staff_id: e.staff_id, enrolled: roster.length, came: roster.filter(cameToSession).length, marked: roster.length > 0 && roster.every((r) => r.attendance), over: new Date(String(e.end_at)) <= now(), notes_id: doc?.id ?? null, notes: doc?.notes ?? 0, unsigned: doc?.open ?? 0 }; }).sort((a, b) => String(b.start_at).localeCompare(String(a.start_at))) };
  },
});
defineAction({
  name: 'record_past_group_session', title: 'Record a group session that was not on the calendar', effect: 'change', permission: ['calendar_event.create'], description: 'Puts a group session that already took place on the calendar with its members, so that the roll call and the notes can follow.',
  input: z.object({ title: z.string().trim().min(1, 'Group name is required.').max(200).describe('Name of the group.'), date: z.iso.date('Date is required.').describe('The day it took place.'), start: z.string().regex(/^\d{2}:\d{2}$/, 'Start time is required.').describe('Start, as HH:MM.'), end: z.string().regex(/^\d{2}:\d{2}$/, 'End time is required.').describe('End, as HH:MM.'), contact_method: z.enum(METHODS, 'Contact method is required.').describe('How the group met.'), program_id: z.uuid().nullish().describe('Program.'), staff_id: z.string().max(80).nullish().describe('Who led it. Left out: the person who records it.'), member_ids: z.array(z.uuid()).min(1, 'Members is required.').max(200).describe('Who was expected.') }),
  run: async (ctx, i) => {
    if (i.date > agencyToday(ctx)) throw fieldError('date', 'Schedule an upcoming session on the calendar instead.'); const at = (t: string) => fromLocal({ ...parseDate(i.date), ...parseTime(t) }, ctx.agency.timezone); const [start, end] = [at(i.start), at(i.end)]; if (end <= start) throw fieldError('end', 'The end time is before the start time.'); if (start > now()) throw fieldError('start', 'This session has not started yet. Put it on the calendar instead.');
    const r = await createEvent(ctx, { kind: 'appointment', is_group: true, title: i.title, start_at: start.toISOString(), end_at: end.toISOString(), program_id: i.program_id ?? null, staff_id: i.staff_id ?? ctx.user.id, roster: i.member_ids.map((member_id) => ({ member_id })) }, { notify: false, override_reason: 'Recorded after it took place' }); const instance = String(r.event?.instance_id ?? r.event?.id);
    // Staff wrote these times, so the notes start with them.
    const { id } = await openNotes(ctx, instance); await sysUpdate(ctx, 'group_session', id, { start_time: i.start, end_time: i.end, contact_method: i.contact_method }); return { instance_id: instance, id };
  },
});

/** Group sessions written before attendance had one home get their calendar entry, with everyone who was on their list. Runs at start and finds nothing afterwards. */
export async function moveGroupsToCalendar(): Promise<number> {
  const rows = await query<{ id: string; agency_id: string; facilitator_id: string | null; created_by: string | null }>(`select id::text, agency_id::text, facilitator_id, created_by from o_group_session where event_id is null and deleted_at is null order by created_at`); let moved = 0; if (!rows.length) return 0; const { ctxForUser } = await import('../reports/store.js');
  for (const g of rows) {
    const admin = (await holdersOf(g.agency_id, 'agency_admin'))[0] ?? (await query<{ user_id: string }>(`select user_id from membership where agency_id = $1 and status = 'active' order by created_at limit 1`, [g.agency_id]))[0]; const [lead] = await query<{ user_id: string }>(`select user_id from membership where agency_id = $1 and user_id = $2 and status = 'active'`, [g.agency_id, g.facilitator_id ?? g.created_by]);
    const ctx = admin && (await ctxForUser(g.agency_id, admin.user_id)); if (!ctx) { console.error(`Group session ${g.id}: no one is active in its agency, so it was not moved`); continue; }
    try {
      const doc = await getRecord(ctx, 'group_session', g.id, { system: true }); const tz = ctx.agency.timezone; const day = parseDate(String(doc.session_date instanceof Date ? doc.session_date.toISOString() : doc.session_date).slice(0, 10)); const clock = (t: unknown) => fromLocal({ ...day, ...parseTime(String(t).slice(0, 5)) }, tz);
      const start = doc.start_time ? clock(doc.start_time) : fromLocal(day, tz); const timed = Boolean(doc.start_time); const end = doc.end_time && clock(doc.end_time) > start ? clock(doc.end_time) : new Date(start.getTime() + (timed ? Number(doc.duration_minutes ?? 0) || 60 : 1440) * 60_000);
      const list = (doc.attendees ?? []) as Array<OwnPart & { attendance?: string | null; note_id?: string | null }>; const done = doc.status === 'notes_created'; const person = lead?.user_id ?? admin!.user_id;
      const roster: RosterEntry[] = list.map((a) => ({ member_id: a.member_id, status: 'enrolled', attendance: a.attendance === 'no_show' ? 'absent' : a.attendance ?? null, ...(a.attendance === 'no_show' ? { attendance_note: 'No-show' } : {}), ...(a.note_id ? { note_id: a.note_id } : {}), added_at: new Date(String(doc.created_at)).toISOString() }));
      const calendar = await ensurePersonalCalendar(ctx, person); const event = await createRecord({ ...ctx, from: 'SupportSync automation' }, 'calendar_event', { calendar_id: calendar.id, kind: 'appointment', is_group: true, title: doc.title, staff_id: person, organizer_id: person, program_id: doc.program_id ?? null, site_id: doc.site_id ?? null, start_at: start.toISOString(), end_at: end.toISOString(), ...(timed ? {} : { all_day: true }), status: done ? 'completed' : 'scheduled', roster, place_of_service: doc.place_of_service ?? null, service_code: doc.service_code ?? null, billable: doc.billable !== false, description: doc.co_facilitators ? `Co-facilitators: ${String(doc.co_facilitators)}` : null }, { system: true, skipHooks: true, reason: 'Moved from the group notes' });
      await sysUpdate(ctx, 'group_session', g.id, { event_id: event.id }); const [kept] = await query<{ n: number }>(`select jsonb_array_length(coalesce(roster, '[]'::jsonb)) as n from ${TABLE} where id = $1`, [event.id]); if (Number(kept?.n) !== list.length) throw new Error('The roster doesn’t include everyone'); moved += 1;
    } catch (e) { console.error(`Group session ${g.id} could not be moved to the calendar`, e); }
  }
  return moved;
}
