// The members of a group visit. Each one is confirmed for themselves: which person in the room they are, how staff know, where they are and whether they consented. The roster and the
// attendance stay on the appointment (scheduling/group-roll.ts), what is written stays in the group notes (clinical/group-notes.ts); this file keeps neither.
// Precedents: group telehealth in SimplePractice (each client on the list, with their own status), group notes in the leading behavioral health records. Requirements: TELE-036, 052, 055, 056, 131.
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest } from '../../lib/errors.js';
import { fieldError, runAction } from '../../platform/actions.js';
import { getRecord, visibleIds } from '../../platform/engine.js';
import type { RosterEntry } from '../scheduling/event-rules.js';
import { CALL_FIELDS, numberToCall } from './call.js';
import { visitSettings } from './settings.js';
import { homeOnFile } from './on-file.js';
import { consentMissing, hostVisit, identifiersOn, needsIdentifiers, staffVisit, timesOf, visitView, writeLog, type SeatRow, type Slot, type VisitRow } from './service.js';
import { membersOn } from './who.js';

interface Stamp { by: string; byName: string; at: string }
interface CheckRow { member_id: string; seat_name: string | null; identity: (Stamp & { identifiers: string[] }) | null; location: (Stamp & { description: string; state: string; atHome: boolean }) | null }
const checksOf = (visitId: string) => query<CheckRow>(`select member_id::text, seat_name, identity, location from visit_member_check where visit_id = $1`, [visitId]);

/** Members of a group who took part: confirmed by staff, or signed in to the member app. */
export async function groupPresent(visit: VisitRow): Promise<Set<string>> {
  const signedIn = await query<{ member_id: string }>(`select member_id::text from visit_seat where visit_id = $1 and member_id is not null and admitted_at is not null`, [visit.id]);
  return new Set([...(await checksOf(visit.id)).map((c) => c.member_id), ...signedIn.map((s) => s.member_id)]);
}

/** Members who took part by video or phone without having agreed to it. Their note waits until the consent is on file. */
export async function groupWithoutConsent(agency: Ctx['agency'], eventId: string): Promise<Set<string>> {
  const visits = await query<VisitRow>(`select * from video_visit where agency_id = $1 and event_id = $2 and occurrence = '' and started_at is not null`, [agency.id, eventId]); const out = new Set<string>();
  for (const visit of visits) { const came = await groupPresent(visit); for (const m of await consentMissing(agency, visit)) if (!m.waiting && came.has(m.id)) out.add(m.id); }
  return out;
}

/** How the calendar names this session: one date of a series carries its date. */
export const eventRef = (visit: Pick<VisitRow, 'event_id' | 'occurrence'>): string => (visit.occurrence ? `${visit.event_id}_${visit.occurrence}` : visit.event_id);

export async function groupView(ctx: Ctx, visit: VisitRow, slot: Slot, seats: SeatRow[], log: Array<Record<string, unknown>>, missing: Array<{ id: string; waiting: boolean }>) {
  if (!slot.row.is_group) return null;
  const ids = membersOn(slot.row as never); const roster = (slot.row.roster ?? []) as RosterEntry[]; const checks = new Map((await checksOf(visit.id)).map((c) => [c.member_id, c]));
  const allowed = await visibleIds(ctx, 'member', ids); const times = timesOf(log, visit.ended_at);
  const rows = ids.length ? await query<Record<string, unknown>>(`select id, coalesce(preferred_name, first_name) || ' ' || last_name as name, ${CALL_FIELDS}, safe_phone, confidential_address, city, state from o_member where agency_id = $1 and id = any($2::uuid[]) and deleted_at is null order by last_name, first_name`, [ctx.agency.id, ids]) : [];
  const members = [];
  for (const m of rows) {
    // A member this person may not open is counted, never named.
    const id = String(m.id); if (!allowed.has(id)) continue; const c = checks.get(id); const mine = seats.filter((s) => s.role === 'member' && (s.member_id === id || (c?.seat_name && s.name === c.seat_name)));
    const consent = missing.find((x) => x.id === id); const time = times.find((t) => t.role === 'member' && mine.some((s) => s.name === t.name));
    members.push({
      id, name: String(m.name), as: mine[0]?.name ?? c?.seat_name ?? null, inside: visit.status !== 'ended' && mine.some((s) => s.state === 'admitted'), came: Boolean(c) || mine.some((s) => s.admitted_at), minutes: time ? Math.round(time.seconds / 60) : 0,
      consent: !consent ? 'on_file' as const : consent.waiting ? 'waiting' as const : 'missing' as const, identity: c?.identity ?? null, location: c?.location ?? null, safetyHold: m.safety_hold === true, call: await numberToCall(ctx, m, { byStaff: true }),
      lastKnownPlace: m.confidential_address === true ? null : [m.city, m.state].filter(Boolean).join(', ') || null, homeOnFile: homeOnFile(await getRecord(ctx, 'member', id).catch(() => null)), attendance: roster.find((r) => r.member_id === id)?.attendance ?? null,
    });
  }
  // People in the visit whom nobody has matched with a member yet.
  const known = new Set(members.map((m) => m.as)); const unknown = seats.filter((s) => s.role === 'member' && s.admitted_at && !known.has(s.name));
  const [session] = await query<{ id: string; number: string; status: string }>(`select id::text, number, status from o_group_session where agency_id = $1 and event_id = $2 and deleted_at is null`, [ctx.agency.id, slot.row.id]);
  return {
    members, hidden: rows.length - members.length, unknown: [...new Map(unknown.map((s) => [s.name, { id: s.id, name: s.name, inside: s.state === 'admitted' }])).values()],
    eventRef: eventRef(visit), topic: String(slot.row.class_topic ?? ''), rollCallAt: (slot.row as unknown as { roll_call_at?: string | null }).roll_call_at ?? null, session: session ?? null,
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
  // “At home” without an address means the one on file, as this person may read it. It is never dropped without a word.
  const home = i.at_home && !i.place?.trim() ? homeOnFile(await getRecord(ctx, 'member', i.member_id).catch(() => null)) : null; if (i.at_home && !i.place?.trim() && !home) throw fieldError('place', 'Address is required: there is none on file to use.');
  const place = (home?.place ?? i.place)?.trim().slice(0, 300) || null; const state = (home?.state ?? i.state)?.trim().toUpperCase().slice(0, 2) || null; if (place && !/^[A-Z]{2}$/.test(state ?? '')) throw fieldError('state', 'State is required.');
  const stamp: Stamp = { by: ctx.user.id, byName: ctx.user.name, at: now().toISOString() };
  await query(`insert into visit_member_check (visit_id, agency_id, member_id, seat_name, identity, location) values ($1,$2,$3,$4,$5,$6) on conflict (visit_id, member_id) do update set seat_name = coalesce(excluded.seat_name, visit_member_check.seat_name), identity = excluded.identity, location = coalesce(excluded.location, visit_member_check.location)`,
    [visit.id, ctx.agency.id, i.member_id, seat?.name ?? null, JSON.stringify({ identifiers: ticked, ...stamp }), place ? JSON.stringify({ description: place, state, atHome: i.at_home === true, ...stamp }) : null]);
  if (seat) await query(`update visit_seat set member_id = $2 where visit_id = $1 and role = 'member' and name = $3`, [visit.id, i.member_id, seat.name]);
  await writeLog(visit, { kind: 'group_member_confirmed', label: ctx.user.name, userId: ctx.user.id, detail: { person: seat?.name ?? null, identifiers: ticked, location: Boolean(place), ...(state && state !== 'CA' ? { outsideCalifornia: true } : {}) } });
  return visitView(ctx, id);
}

/** Opens the group session's notes (clinical/group-notes.ts) and hands them what staff wrote during the visit. How long it took is written by staff there (CLIN-020), unless they already did for a phone visit entered by hand. */
export async function startGroupNote(ctx: Ctx, id: string): Promise<{ id: string }> {
  const { visit, slot } = await staffVisit(ctx, id); if (!slot.row.is_group) throw badRequest('This is not a group session.');
  const open = (await runAction(ctx, 'open_group_notes', { event_id: eventRef(visit) })) as { id: string; started: boolean }; if (!open.started) return { id: open.id };
  const { visitFacts } = await import('./care.js'); const f = await visitFacts(ctx, visit); const notes = (visit as VisitRow & { staff_notes?: string | null }).staff_notes?.trim();
  const timed = visit.by_hand && f.start_time && f.end_time && f.start_time < f.end_time;
  if (notes || timed) await runAction(ctx, 'save_group_notes', { id: open.id, ...(notes ? { narrative: notes } : {}), ...(timed ? { start: f.start_time!.slice(0, 5), end: f.end_time!.slice(0, 5) } : {}) });
  await writeLog(visit, { kind: 'note_started', label: ctx.user.name, userId: ctx.user.id });
  return { id: open.id };
}
