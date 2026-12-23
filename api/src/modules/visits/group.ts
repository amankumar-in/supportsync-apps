// The members of a group visit. Each one is confirmed for themselves: which person in the room they are, how staff know, where they are and whether they consented. The roster and the
// attendance stay on the appointment (roll call), the notes in the group session; this file only connects them to the visit.
// Precedents: group telehealth in SimplePractice (each client on the list, with their own status), group notes in the leading behavioral health records. Requirements: TELE-036, 052, 055, 056, 131.
import { query } from '../../db/client.js';
import { agencyToday } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict } from '../../lib/errors.js';
import { fieldError } from '../../platform/actions.js';
import { createRecord, visibleIds } from '../../platform/engine.js';
import type { RosterEntry } from '../scheduling/event-rules.js';
import { ABSENT } from '../scheduling/visit-rules.js';
import { CALL_FIELDS, numberToCall } from './call.js';
import { visitSettings } from './settings.js';
import { hostVisit, identifiersOn, needsIdentifiers, staffVisit, timesOf, visitView, writeLog, type SeatRow, type Slot, type VisitRow } from './service.js';
import { membersOn } from './who.js';

interface Stamp { by: string; byName: string; at: string }
interface CheckRow { member_id: string; seat_name: string | null; identity: (Stamp & { identifiers: string[] }) | null; location: (Stamp & { description: string; state: string; atHome: boolean }) | null }
const checksOf = (visitId: string) => query<CheckRow>(`select member_id::text, seat_name, identity, location from visit_member_check where visit_id = $1`, [visitId]);

/** Members of a group who took part: confirmed by staff, or signed in to the member app. */
export async function groupPresent(visit: VisitRow): Promise<Set<string>> {
  const signedIn = await query<{ member_id: string }>(`select member_id::text from visit_seat where visit_id = $1 and member_id is not null and admitted_at is not null`, [visit.id]);
  return new Set([...(await checksOf(visit.id)).map((c) => c.member_id), ...signedIn.map((s) => s.member_id)]);
}

export async function groupView(ctx: Ctx, visit: VisitRow, slot: Slot, seats: SeatRow[], log: Array<Record<string, unknown>>, missing: Array<{ id: string; waiting: boolean }>) {
  if (!slot.row.is_group) return null;
  const ids = membersOn(slot.row as never); const roster = (slot.row.roster ?? []) as RosterEntry[]; const checks = new Map((await checksOf(visit.id)).map((c) => [c.member_id, c]));
  const allowed = await visibleIds(ctx, 'member', ids); const times = timesOf(log, visit.ended_at); const extra = visit as VisitRow & { group_session_id?: string | null };
  const rows = ids.length ? await query<Record<string, unknown>>(`select id, coalesce(preferred_name, first_name) || ' ' || last_name as name, ${CALL_FIELDS}, confidential_address, city, state from o_member where agency_id = $1 and id = any($2::uuid[]) and deleted_at is null order by last_name, first_name`, [ctx.agency.id, ids]) : [];
  const members = [];
  for (const m of rows) {
    // A member this person may not open is counted, never named.
    const id = String(m.id); if (!allowed.has(id)) continue; const c = checks.get(id); const mine = seats.filter((s) => s.role === 'member' && (s.member_id === id || (c?.seat_name && s.name === c.seat_name)));
    const consent = missing.find((x) => x.id === id); const time = times.find((t) => t.role === 'member' && mine.some((s) => s.name === t.name));
    members.push({
      id, name: String(m.name), as: mine[0]?.name ?? c?.seat_name ?? null, inside: visit.status !== 'ended' && mine.some((s) => s.state === 'admitted'), came: Boolean(c) || mine.some((s) => s.admitted_at), minutes: time ? Math.round(time.seconds / 60) : 0,
      consent: !consent ? 'on_file' as const : consent.waiting ? 'waiting' as const : 'missing' as const, identity: c?.identity ?? null, location: c?.location ?? null, safetyHold: m.safety_hold === true, call: await numberToCall(ctx, m),
      lastKnownPlace: m.confidential_address === true ? null : [m.city, m.state].filter(Boolean).join(', ') || null, attendance: roster.find((r) => r.member_id === id)?.attendance ?? null,
    });
  }
  // People in the visit whom nobody has matched with a member yet.
  const known = new Set(members.map((m) => m.as)); const unknown = seats.filter((s) => s.role === 'member' && s.admitted_at && !known.has(s.name));
  const [session] = extra.group_session_id ? await query<{ id: string; number: string; status: string }>(`select id, number, status from o_group_session where id = $1 and agency_id = $2 and deleted_at is null`, [extra.group_session_id, ctx.agency.id]) : [];
  return {
    members, hidden: rows.length - members.length, unknown: [...new Map(unknown.map((s) => [s.name, { id: s.id, name: s.name, inside: s.state === 'admitted' }])).values()],
    eventRef: visit.occurrence ? `${visit.event_id}_${visit.occurrence}` : visit.event_id, topic: String(slot.row.class_topic ?? ''), rollCallAt: (slot.row as unknown as { roll_call_at?: string | null }).roll_call_at ?? null, session: session ?? null,
  };
}

/** Who somebody in a group visit is, how staff know, and where the member is right now. */
export async function confirmGroupMember(ctx: Ctx, id: string, i: { member_id: string; seat_id?: string | null; identifiers: string[]; place?: string | null; state?: string | null; at_home?: boolean }) {
  const { visit, slot } = await hostVisit(ctx, id);
  if (!slot.row.is_group) throw badRequest('This is not a group session.');
  if (!membersOn(slot.row as never).includes(i.member_id)) throw fieldError('member_id', 'Select a member on the roster.');
  const settings = visitSettings(ctx.agency); const needed = Math.max(1, needsIdentifiers(settings, slot)); const ticked = i.identifiers.filter((x) => identifiersOn(settings, visit).includes(x));
  if (ticked.length < needed) throw fieldError('identifiers', needed === 1 ? 'Select how identity was confirmed.' : `${needed} identifiers are required.`);
  const [seat] = i.seat_id ? await query<SeatRow>(`select * from visit_seat where id = $1 and visit_id = $2 and role = 'member'`, [i.seat_id, visit.id]) : []; if (i.seat_id && !seat) throw fieldError('seat_id', 'Select a person in the visit.');
  if (seat) { const [taken] = await query(`select 1 from visit_member_check where visit_id = $1 and seat_name = $2 and member_id <> $3`, [visit.id, seat.name, i.member_id]); if (taken) throw fieldError('seat_id', `${seat.name} is already confirmed as another member.`); }
  const place = i.place?.trim().slice(0, 300) || null; const state = i.state?.trim().toUpperCase().slice(0, 2) || null; if (place && !/^[A-Z]{2}$/.test(state ?? '')) throw fieldError('state', 'State is required.');
  const stamp: Stamp = { by: ctx.user.id, byName: ctx.user.name, at: now().toISOString() };
  await query(`insert into visit_member_check (visit_id, agency_id, member_id, seat_name, identity, location) values ($1,$2,$3,$4,$5,$6) on conflict (visit_id, member_id) do update set seat_name = coalesce(excluded.seat_name, visit_member_check.seat_name), identity = excluded.identity, location = coalesce(excluded.location, visit_member_check.location)`,
    [visit.id, ctx.agency.id, i.member_id, seat?.name ?? null, JSON.stringify({ identifiers: ticked, ...stamp }), place ? JSON.stringify({ description: place, state, atHome: i.at_home === true, ...stamp }) : null]);
  if (seat) await query(`update visit_seat set member_id = $2 where visit_id = $1 and role = 'member' and name = $3`, [visit.id, i.member_id, seat.name]);
  await writeLog(visit, { kind: 'group_member_confirmed', label: ctx.user.name, userId: ctx.user.id, detail: { person: seat?.name ?? null, identifiers: ticked, location: Boolean(place), ...(state && state !== 'CA' ? { outsideCalifornia: true } : {}) } });
  return visitView(ctx, id);
}

/** The group session for the notes, filled in from the visit: everybody on the roster with their attendance and minutes. One per visit. */
export async function startGroupNote(ctx: Ctx, id: string): Promise<{ id: string }> {
  const { visit, slot } = await staffVisit(ctx, id); if (!slot.row.is_group) throw badRequest('This is not a group session.');
  const seats = await query<SeatRow>(`select * from visit_seat where visit_id = $1 order by joined_at`, [visit.id]); const log = await query<Record<string, unknown>>(`select id, seat_id, at, kind, label, role, how, device from visit_log where visit_id = $1 order by at, id`, [visit.id]); const group = (await groupView(ctx, visit, slot, seats, log, []))!;
  if (group.session) return { id: group.session.id };
  if (!(slot.row as unknown as { roll_call_at?: unknown }).roll_call_at) throw conflict('Take attendance first.');
  const { visitFacts } = await import('./care.js'); const f = await visitFacts(ctx, visit);
  const row = await createRecord(ctx, 'group_session', {
    title: slot.row.title || 'Group session', program_id: slot.row.program_id ?? null, session_date: f.service_date ?? agencyToday(ctx), start_time: f.start_time, end_time: f.end_time, duration_minutes: f.minutes || null, contact_method: visit.place === 'video' ? 'video' : visit.place === 'phone' ? 'phone' : 'in_person',
    shared_narrative: (visit as VisitRow & { staff_notes?: string | null }).staff_notes || null, attendees: group.members.map((m) => ({ member_id: m.id, attendance: m.attendance, minutes: ABSENT.includes(String(m.attendance)) ? null : m.minutes || f.minutes || null, individual_narrative: null, individual_content: null })),
  });
  await linkGroupSession(visit, String(row.id)); await writeLog(visit, { kind: 'note_started', label: ctx.user.name, userId: ctx.user.id, detail: { note: String((row as { number?: string }).number ?? '') } });
  return { id: String(row.id) };
}
export const linkGroupSession = (visit: Pick<VisitRow, 'id' | 'agency_id'>, sessionId: string) => query(`update video_visit set group_session_id = $3 where id = $1 and agency_id = $2`, [visit.id, visit.agency_id, sessionId]);
