// The care side of a video visit: what staff type during the call, the visit note prefilled from the visit and linked
// both ways, the visit in the member's history, a follow-up task when the visit did not happen, and the list of all
// sessions. Follows Epic's telehealth visit (documentation beside the video) and Doxy.me's visit history.
import { noteTypeFacts, noteTypeFor } from '../scheduling/note-type.js';
import { addDays, agencyToday, dayIn } from '../../lib/agency-date.js';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, forbidden, ifMissing } from '../../lib/errors.js';
import { getRecord, listRecords, updateRecord, visibleIds } from '../../platform/engine.js';
import { createNote } from '../clinical/notes.js';
import { OUTCOMES, hostVisit, seatsOf, staffVisit, writeLog, type Outcome, type SeatRow, type VisitRow } from './service.js';

type CareVisit = VisitRow & { note_id: string | null; staff_notes: string | null; staff_notes_at: Date | null; staff_notes_by: string | null };

/** The note linked to a visit, if there is one the person may see. */
export async function noteOf(ctx: Ctx, visit: VisitRow): Promise<{ id: string; number: string; status: string; signedAt: string | null; author: string | null } | null> {
  const id = (visit as CareVisit).note_id;
  if (!id) return null;
  const [n] = await query<{ id: string; number: string; status: string; signed_at: Date | null; author: string | null }>(`select n.id, n.number, n.status, n.signed_at, u.name as author from o_note n left join "user" u on u.id = n.author_id where n.id = $1 and n.agency_id = $2 and n.deleted_at is null`, [id, ctx.agency.id]);
  return n ? { id: n.id, number: n.number, status: n.status, signedAt: n.signed_at ? new Date(n.signed_at).toISOString() : null, author: n.author } : null;
}

/** Saves what staff typed in the notes panel during the call. It becomes the note's narrative when the note is started. */
export async function saveStaffNotes(ctx: Ctx, id: string, text: string): Promise<{ at: string }> {
  const { visit } = await staffVisit(ctx, id);
  if (!ctx.can('note.create')) throw forbidden('Your role does not allow you to write notes.');
  if ((visit as CareVisit).note_id) throw badRequest('This visit already has a note. Continue in the note.');
  const at = now();
  await query(`update video_visit set staff_notes = $2, staff_notes_at = $3, staff_notes_by = $4 where id = $1`, [visit.id, text.slice(0, 20000), at, ctx.user.id]);
  return { at: at.toISOString() };
}

const clock = (d: Date, tz: string) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d);
const day = (d: Date, tz: string) => dayIn(tz, d);

/** When the member and a staff member were in the visit together, from the seats. */
export function timeTogether(seats: SeatRow[], endedAt: Date | null, at: Date): { start: Date | null; end: Date | null; minutes: number } {
  const span = (s: SeatRow) => (s.admitted_at ? { from: new Date(s.admitted_at), to: new Date(s.left_at ?? s.removed_at ?? endedAt ?? at) } : null);
  const members = seats.filter((s) => s.role === 'member').map(span).filter((x): x is { from: Date; to: Date } => Boolean(x));
  const staff = seats.filter((s) => s.role === 'host' || s.role === 'staff').map(span).filter((x): x is { from: Date; to: Date } => Boolean(x));
  let start: Date | null = null; let end: Date | null = null; let ms = 0;
  for (const m of members) for (const s of staff) {
    const from = new Date(Math.max(m.from.getTime(), s.from.getTime())); const to = new Date(Math.min(m.to.getTime(), s.to.getTime()));
    if (to <= from) continue;
    if (!start || from < start) start = from;
    if (!end || to > end) end = to;
  }
  // Minutes are counted once across overlapping spans: from the first moment together to the last.
  if (start && end) ms = end.getTime() - start.getTime();
  return { start, end, minutes: Math.round(ms / 60_000) };
}

const ENCOUNTER: Record<Outcome, string> = { completed: 'completed', interrupted: 'completed', cancelled: 'cancelled', abandoned: 'attempted', no_show: 'no_show', technical_failure: 'failed' };

/** What the visit knows, for the note: times, who took part and how, and the telehealth checks. */
export async function visitFacts(ctx: Ctx, visit: VisitRow) {
  // While the visit runs it has no end and no length yet: the moment at which somebody opens its note is neither.
  const over = Boolean(visit.ended_at);
  const seats = (await seatsOf(visit.id)).filter((s) => s.admitted_at);
  const tz = ctx.agency.timezone || 'America/Los_Angeles';
  const outside = visit.place !== 'video'; const until = visit.ended_at ? new Date(visit.ended_at) : now();
  // Outside the video room the session itself is the time together: staff start and end it, or enter it afterwards.
  const together = outside ? { start: visit.started_at ? new Date(visit.started_at) : null, end: visit.started_at ? until : null, minutes: visit.started_at ? Math.round((until.getTime() - new Date(visit.started_at).getTime()) / 60_000) : 0 } : timeTogether(seats, visit.ended_at ? new Date(visit.ended_at) : null, now());
  const attendees = outside ? [{ name: ctx.user.name, role: 'Staff', how: visit.place === 'phone' ? 'Phone' : 'In person' }, ...(visit.people ?? []).filter((p) => p.name !== ctx.user.name).map((p) => ({ name: p.name, role: p.role, how: visit.place === 'phone' ? 'Phone' : 'In person' }))] : seats.map((s) => ({ name: s.name, role: s.role === 'guest' ? (s.guest_role || 'Guest') : s.role === 'member' ? 'Member' : 'Staff', how: s.how === 'audio_only' ? 'Audio only' : 'Video' }));
  const location = visit.location_check as { description?: string; state?: string; atHome?: boolean } | null;
  return {
    visit_id: visit.id, place: visit.place, entered_by_hand: visit.by_hand ? { phone: visit.by_hand.phone, by: visit.by_hand.byName, at: visit.by_hand.at } : null, modality: visit.modality, outcome: visit.outcome, started_at: visit.started_at, ended_at: visit.ended_at,
    service_date: day(together.start ?? (visit.started_at ? new Date(visit.started_at) : now()), tz), start_time: together.start ? clock(together.start, tz) : null, end_time: over && together.end ? clock(together.end, tz) : null, minutes: over ? together.minutes : null,
    attendees, checks: {
      consent: visit.consent_check ? (visit.consent_check as { note?: string }).note ?? null : null,
      identity: visit.identity_check ? ((visit.identity_check as { identifiers?: string[] }).identifiers ?? []) : null,
      location: location ? { description: location.description ?? null, state: location.state ?? null, at_home: location.atHome === true } : null,
      callback: visit.callback_check ? (visit.callback_check as { phone?: string }).phone ?? null : null,
    },
  };
}

/** A draft that was begun while its visit was still running learns the end once the visit is over. */
export async function withVisitEnd<T extends { id: unknown; author_id?: unknown; status?: unknown; visit_id?: unknown; visit_facts?: unknown }>(ctx: Ctx, note: T): Promise<T> {
  const known = note.visit_facts as { ended_at?: string | null } | null | undefined; if (note.status !== 'draft' || note.author_id !== ctx.user.id || !note.visit_id || !known || known.ended_at) return note;
  const [visit] = await query<VisitRow>(`select * from video_visit where id::text = $1 and agency_id = $2 and ended_at is not null`, [String(note.visit_id), ctx.agency.id]); if (!visit) return note;
  const facts = await visitFacts(ctx, visit); await updateRecord(ctx, 'note', String(note.id), { visit_facts: facts }, { system: true, reason: 'The visit ended' });
  return { ...note, visit_facts: facts };
}

/** Starts the visit note, filled in from the visit, or returns the one already started. One note per visit. */
export async function startVisitNote(ctx: Ctx, id: string) {
  const { visit } = await staffVisit(ctx, id);
  const existing = await noteOf(ctx, visit);
  if (existing) {
    // The session was opened from this note (from-note.ts): what the visit knows is added to it now, and nothing the author wrote is changed.
    const [n] = await query<{ narrative: string | null; participants: string | null; contact_method: string | null }>(`select narrative, participants, contact_method from o_note where id = $1 and agency_id = $2 and status = 'draft' and visit_id is null`, [existing.id, ctx.agency.id]);
    if (n) {
      const facts = await visitFacts(ctx, visit); const typed = (visit as CareVisit).staff_notes?.trim(); const who = facts.attendees.map((a) => `${a.name} (${a.role}${a.how === 'Audio only' ? ', audio only' : ''})`).join('; ').slice(0, 250);
      await updateRecord(ctx, 'note', existing.id, { visit_id: visit.id, visit_facts: facts, ...(typed && !n.narrative?.includes(typed) ? { narrative: [n.narrative?.trim(), typed].filter(Boolean).join('\n\n') } : {}), ...(!n.participants && who ? { participants: who } : {}), ...(!n.contact_method ? { contact_method: visit.place === 'in_person' ? 'in_person' : visit.modality === 'audio_only' ? 'phone' : 'video' } : {}) }, { system: true, reason: 'Session of this note' });
    }
    return existing;
  }
  if (!visit.member_id) throw badRequest('This visit has no member, so it has no note.');
  const facts = await visitFacts(ctx, visit);
  const [episode] = visit.episode_id ? await query<{ program_id: string | null }>(`select program_id from o_episode where id = $1 and agency_id = $2`, [visit.episode_id, ctx.agency.id]) : [];
  const audio = visit.modality === 'audio_only'; const here = visit.place === 'in_person';
  const booked = await noteTypeFacts(ctx.agency.id, visit.event_id);
  const settings = (ctx.agency.settings?.billing ?? {}) as { posByContactMethod?: Record<string, string> };
  // Place of service: 10 when the member is at home, otherwise the agency's code for the contact method (02 by default). Without a confirmed location it stays empty for the author to fill in.
  const pos = here ? (booked.location_type === 'member_home' ? '12' : null) : !facts.checks.location ? null : facts.checks.location.at_home ? '10' : settings.posByContactMethod?.[audio ? 'phone' : 'video'] ?? '02';
  const { note } = await createNote(ctx, {
    member_id: visit.member_id, episode_id: visit.episode_id ?? null, program_id: episode?.program_id ?? null, type: noteTypeFor({ ...booked, ...(audio ? { location_type: 'phone' } : {}) }),
    // The connection times stay in the visit details; start, end and duration are typed by staff (CLIN-020). For a phone visit entered by hand they already were.
    service_date: facts.service_date, ...(visit.by_hand ? { start_time: facts.start_time, end_time: facts.end_time, duration_minutes: facts.minutes || null } : {}), contact_method: here ? 'in_person' : audio ? 'phone' : 'video', place_of_service: pos,
    member_present: facts.attendees.some((a) => a.role === 'Member'), participants: facts.attendees.map((a) => `${a.name} (${a.role}${a.how === 'Audio only' ? ', audio only' : ''})`).join('; ').slice(0, 250) || null,
    narrative: (visit as CareVisit).staff_notes ?? null, encounter_status: visit.outcome ? ENCOUNTER[visit.outcome] : 'completed',
  });
  await updateRecord(ctx, 'note', note.id, { visit_id: visit.id, visit_facts: facts }, { system: true, reason: 'Started from the session' });
  await query(`update video_visit set note_id = $2 where id = $1`, [visit.id, note.id]);
  await writeLog(visit, { kind: 'note_started', label: ctx.user.name, userId: ctx.user.id, detail: { note: note.number } });
  return (await noteOf(ctx, { ...visit, note_id: note.id } as VisitRow))!;
}

/** After an outcome that means the visit did not happen: one follow-up task for the host to reschedule. */
export async function followUpAfterOutcome(ctx: Ctx, visit: VisitRow, outcome: Outcome): Promise<void> {
  if (!['no_show', 'technical_failure', 'interrupted', 'abandoned'].includes(outcome) || !visit.member_id) return;
  const key = `visit:${visit.id}:follow_up`;
  const [have] = await query(`select 1 from o_task where agency_id = $1 and deleted_at is null and source_key = $2 limit 1`, [ctx.agency.id, key]);
  if (have) return;
  const { createRecord } = await import('../../platform/engine.js');
  const due = addDays(agencyToday(ctx), 2);
  await createRecord(ctx, 'task', { subject: `Reschedule video visit: ${OUTCOMES[outcome].toLowerCase()}`, member_id: visit.member_id, episode_id: visit.episode_id ?? null, assignee_id: visit.host_id ?? ctx.user.id, due_date: due, priority: 'normal', status: 'open', source_key: key, description: `Video visit outcome: ${OUTCOMES[outcome]}. Contact the member and book a new time.` }, { system: true });
}

export interface HistoryFilter { memberId?: string | null; staffId?: string | null; from?: string | null; to?: string | null; outcome?: string | null; q?: string | null; noteStatus?: 'none' | 'draft' | 'signed' | null; /** Only the person's own ended sessions that still need an outcome or a signed note. */ toFinish?: boolean; /** Video and phone sessions only. */ away?: boolean }

/** Every video session the person may see, newest first, with its outcome, length and note. */
export async function sessionHistory(ctx: Ctx, filter: HistoryFilter = {}) {
  if (!ctx.can('calendar_event.view')) throw forbidden('Your role does not include appointments.');
  // A session that nobody opened yet is an appointment: it stands in the calendar and in today's visits.
  const where = ['v.agency_id = $1', `(v.started_at is not null or v.outcome is not null or v.status <> 'not_started')`]; const params: unknown[] = [ctx.agency.id];
  const add = (sql: string, value: unknown) => { params.push(value); where.push(sql.replace(/\?/g, `$${params.length}`)); };
  if (filter.memberId) add('v.member_id = ?', filter.memberId);
  if (filter.away) where.push(`coalesce(v.place, 'video') <> 'in_person'`);
  if (filter.staffId) add('(v.host_id = ? or e.staff_id = ?)', filter.staffId);
  if (filter.from) { params.push(ctx.agency.timezone, filter.from); where.push(`(coalesce(v.started_at, e.start_at) at time zone $${params.length - 1})::date >= $${params.length}::date`); };
  if (filter.to) { params.push(ctx.agency.timezone, filter.to); where.push(`(coalesce(v.started_at, e.start_at) at time zone $${params.length - 1})::date <= $${params.length}::date`); }
  if (filter.toFinish) { add(`v.host_id = ?`, ctx.user.id); where.push(`v.status = 'ended' and (v.outcome is null or (v.outcome in ('completed', 'interrupted') and (v.note_id is null or n.status = 'draft')))`); }
  if (filter.outcome === 'none') where.push('v.outcome is null'); else if (filter.outcome) add('v.outcome = ?', filter.outcome);
  if (filter.noteStatus === 'none') where.push('v.note_id is null'); else if (filter.noteStatus === 'signed') where.push(`n.status in ('signed', 'amended')`); else if (filter.noteStatus === 'draft') where.push(`n.status in ('draft', 'pending_cosign')`);
  if (filter.q?.trim()) add(`((m.first_name || ' ' || m.last_name) ilike ? or m.number ilike ? or e.title ilike ?)`, `%${filter.q.trim()}%`);
  const rows = await query<Record<string, unknown>>(
    `select v.id, v.member_id, v.status, v.place, v.modality, v.outcome, v.started_at, v.ended_at, v.host_id, v.note_id, e.title, e.start_at, e.staff_id, m.first_name, m.last_name, m.number as member_number,
            n.number as note_number, n.status as note_status, hu.name as host_name, su.name as staff_name,
            (select count(*)::int from visit_seat s where s.visit_id = v.id and s.admitted_at is not null) as attendees
       from video_visit v join o_calendar_event e on e.id = v.event_id left join o_member m on m.id = v.member_id left join o_note n on n.id = v.note_id and n.deleted_at is null
       left join "user" hu on hu.id = v.host_id left join "user" su on su.id = e.staff_id
      where ${where.join(' and ')} order by coalesce(v.started_at, e.start_at) desc limit 300`, params);
  // Only members this person may open are listed; the engine applies the same access rules as the chart.
  const ids = [...new Set(rows.map((r) => r.member_id).filter(Boolean))] as string[];
  const allowed = ids.length ? await visibleIds(ctx, 'member', ids) : new Set<string>();
  const seats = rows.length ? await query<SeatRow>(`select * from visit_seat where visit_id = any($1::uuid[])`, [rows.map((r) => r.id)]) : [];
  const at = now();
  return {
    outcomes: Object.entries(OUTCOMES).map(([value, label]) => ({ value, label })),
    sessions: rows.filter((r) => !r.member_id || allowed.has(String(r.member_id))).map((r) => {
      const mine = seats.filter((s) => s.visit_id === r.id);
      return {
        id: r.id, title: r.title, scheduled: r.start_at, started_at: r.started_at, ended_at: r.ended_at, status: r.status, place: r.place ?? 'video', modality: r.modality, outcome: r.outcome, outcome_label: r.outcome ? OUTCOMES[r.outcome as Outcome] : null,
        member: r.member_id ? { id: r.member_id, name: `${String(r.first_name ?? '')} ${String(r.last_name ?? '')}`.trim(), number: r.member_number } : null,
        staff: (r.host_name as string) ?? (r.staff_name as string) ?? null, attendees: r.attendees, minutes: r.place && r.place !== 'video' ? (r.started_at && r.ended_at ? Math.round((new Date(String(r.ended_at)).getTime() - new Date(String(r.started_at)).getTime()) / 60_000) : 0) : timeTogether(mine, r.ended_at ? new Date(String(r.ended_at)) : null, r.ended_at ? new Date(String(r.ended_at)) : at).minutes,
        note: r.note_id && r.note_number ? { id: r.note_id, number: r.note_number, status: r.note_status } : null,
      };
    }),
  };
}

/** A host asks another staff member (a provider, a supervisor) to join this visit. They are told, and wait to be let in like anyone else. */
export async function inviteStaff(ctx: Ctx, id: string, userId: string, purpose: 'care' | 'observe' = 'care'): Promise<{ invited: string }> {
  const { visit } = await hostVisit(ctx, id);
  if (visit.status === 'ended') throw badRequest('This visit has ended.');
  const [person] = await query<{ name: string }>(`select u.name from membership m join "user" u on u.id = m.user_id where m.agency_id = $1 and m.user_id = $2 and m.status = 'active'`, [ctx.agency.id, userId]);
  if (!person) throw badRequest('Select a user in this agency.');
  if (userId === ctx.user.id) throw badRequest('You are already in this visit.');
  await query(`insert into visit_staff_invite (visit_id, agency_id, user_id, invited_by, invited_at, purpose) values ($1,$2,$3,$4,$5,$6) on conflict (visit_id, user_id) do update set invited_by = excluded.invited_by, invited_at = excluded.invited_at, purpose = excluded.purpose`, [visit.id, ctx.agency.id, userId, ctx.user.id, now(), purpose]);
  const { notify } = await import('../messaging/notify.js');
  // The notice names no member: it says who asked and opens the visit.
  await notify(ctx.agency.id, userId, { title: `${ctx.user.name} asked you to ${purpose === 'observe' ? 'observe' : 'join'} a video visit`, body: 'Open the visit to join the waiting room.', link: `/visits/${visit.id}` });
  await writeLog(visit, { kind: 'staff_invited', label: ctx.user.name, userId: ctx.user.id, detail: { invited: person.name, purpose } });
  return { invited: person.name };
}

/**
 * What a visit is for, read from the chart with this person's own access and without AI: what the last signed note left to do,
 * the open goals of the care plan, and the open tasks about the member. A part the person may not see is left out as a whole.
 */
/** Where a task comes from when it is the office's work on money or an authorization. */
const OFFICE = ['Billing', 'Authorization'];
export async function visitToday(ctx: Ctx, id: string) {
  const { visit } = await staffVisit(ctx, id); const memberId = visit.member_id;
  if (!memberId || !(await getRecord(ctx, 'member', memberId).catch(ifMissing(null)))) return { last: null, goals: null, tasks: null };
  const of = { field: 'member_id', op: 'eq' as const, value: memberId };
  const last = !ctx.can('note.view') ? null : (await listRecords(ctx, 'note', { filters: [of, { field: 'status', op: 'in', value: ['signed', 'amended', 'pending_cosign'] }], sort: [{ field: 'service_date', dir: 'desc' }, { field: 'created_at', dir: 'desc' }], pageSize: 1 })).records[0] ?? null;
  const plans = !ctx.can('care_plan.view') ? null : (await listRecords(ctx, 'care_plan', { filters: [of, { field: 'status', op: 'eq', value: 'active' }], pageSize: 5 })).records;
  const goals = !plans ? null : !plans.length ? [] : (await listRecords(ctx, 'care_plan_goal', { filters: [{ field: 'care_plan_id', op: 'in', value: plans.map((p) => String(p.id)) }], sort: [{ field: 'position', dir: 'asc' }], pageSize: 40 })).records.filter((g) => !['met', 'not_met', 'discontinued'].includes(String(g.status ?? '')));
  const tasks = !ctx.can('task.view') ? null : (await listRecords(ctx, 'task', { filters: [of, { field: 'status', op: 'in', value: ['open', 'in_progress', 'waiting'] }], sort: [{ field: 'due_date', dir: 'asc' }], pageSize: 60 })).records;
  return {
    last: last ? { id: String(last.id), date: (last.service_date as string | null) ?? null, steps: ((last.next_steps ?? []) as Array<{ text?: string }>).map((x) => String(x.text ?? '').trim()).filter(Boolean) } : null,
    goals: goals ? { plan: plans![0] ? String(plans![0].id) : null, list: goals.map((g) => ({ id: String(g.id), goal: String(g.goal ?? '') })).filter((g) => g.goal) } : null,
    // Work of the office about this member (a charge on hold, an authorization to send) is counted and not listed: at the door it would stand in front of what concerns the member.
    tasks: tasks ? { list: tasks.filter((t) => !OFFICE.includes(String(t.source ?? ''))).slice(0, 8).map((t) => ({ id: String(t.id), subject: String(t.subject ?? ''), due: (t.due_date as string | null) ?? null })), more: Math.max(0, tasks.filter((t) => !OFFICE.includes(String(t.source ?? ''))).length - 8), office: tasks.filter((t) => OFFICE.includes(String(t.source ?? ''))).length } : null,
  };
}
