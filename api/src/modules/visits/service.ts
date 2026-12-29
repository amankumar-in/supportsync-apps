// Video visits: the visit for an appointment, who may enter, the start-of-visit checks, the outcome a person chooses
// and the visit log. Sound and picture are handled by the media service (see media.ts); this module never sees them.
//
// Rules kept here, from the telehealth requirements (docs/requirements/16):
//  - one visit per appointment occurrence, however it is started; never a duplicate room
//  - a join link works only in a window around the appointment, and carries no name or health detail
//  - people waiting are let in by staff, one at a time or all together; they never see each other
//  - every visit ends with an outcome chosen by a person; no outcome creates a charge
//  - time on the call is a fact in the log, never a service: the signed note is what records a service
import { visitKind } from '../scheduling/visit-rules.js';
import { homeOnFile } from './on-file.js';
import { assertNotOff } from '../platform-console/switches.js';
import { button, mailIn } from '../messaging/mail.js';
import { helperMay, WHY } from '../portal/visibility.js';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { query } from '../../db/client.js';
import { enterAgency, enterTagsBy, inAgency, openTags } from '../../db/scope.js';
import { dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { AgencyRow, Ctx } from '../../lib/context.js';
import { badRequest, conflict, forbidden, HttpError, notFound, fits } from '../../lib/errors.js';
import { fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { getRecord, visibleIds } from '../../platform/engine.js';
import { consentInForce } from '../clinical/consents.js';
import { processorProblem, taggedProblem } from '../platform-console/processors.js';
import { logFailure } from '../../lib/errors.js';
import { sendToPerson } from '../messaging/send.js';
import { calendarLevel, canManageOthers, eventAccess, loadCalendars, publicBaseUrl, ownStatus } from '../scheduling/access.js';
import { expandRows, loadEventRow, overrideKey, parseInstanceId, tzOf, type EventRow } from '../scheduling/events.js';
import { CALL_FIELDS, numberToCall } from './call.js';
import { mediaProvider } from './media.js';
import { backgroundsOf, visitSettings, type VisitSettings, identifiersFor, waitingFor } from './settings.js';
import './tables.js';
import { membersOn } from './who.js';
import { inBackground } from '../../lib/jobs.js';

/** The ways of confirming who somebody is that this kind of visit allows: nothing is shown on a camera in a phone call, and in person a card is simply shown. */
export const identifiersOn = (settings: VisitSettings, visit: { place: string; modality: string }): string[] => {
  if (visit.place === 'phone' || visit.modality === 'audio_only') return settings.identifiers.filter((x) => !/camera|on video|on screen/i.test(x));
  return visit.place === 'in_person' ? settings.identifiers.map((x) => x.replace(/ shown on camera$/i, '')) : settings.identifiers;
};

export type Role = 'host' | 'staff' | 'member' | 'guest';
export type Place = 'video' | 'phone' | 'in_person';
export type SeatState = 'waiting' | 'admitted' | 'removed' | 'left';
export const OUTCOMES = {
  completed: 'Completed', interrupted: 'Interrupted', cancelled: 'Canceled', abandoned: 'Abandoned', no_show: 'No-show', technical_failure: 'Technical failure',
} as const;
export type Outcome = keyof typeof OUTCOMES;

export interface VisitRow {
  id: string; agency_id: string; event_id: string; occurrence: string; room: string; member_id: string | null; episode_id: string | null; host_id: string | null;
  status: 'not_started' | 'open' | 'ended'; modality: 'video' | 'audio_only'; locked: boolean; passcode_hash: string | null; started_at: Date | null; ended_at: Date | null; ended_by: string | null;
  outcome: Outcome | null; outcome_by: string | null; outcome_at: Date | null; outcome_note: string | null;
  identity_check: Record<string, unknown> | null; location_check: Record<string, unknown> | null; callback_check: Record<string, unknown> | null; consent_check: Record<string, unknown> | null;
  late_prompt_at: Date | null; created_at: Date; place: Place; note_id: string | null; capture_declined: { name: string; at: string } | null;
  /** Who is there, for a session outside the video room, and a call that was entered afterwards. */
  people: Array<{ name: string; role: string }> | null; by_hand: ByHand | null; consent_ask_at: Date | null; /** Encrypted from device to device for two people: nothing is recorded, captioned or written down. */ private: boolean;
}
export interface ByHand { start: string; minutes: number; phone: string; people: Array<{ name: string; role: string }>; by: string; byName: string; at: string }
export interface SeatRow {
  id: string; visit_id: string; agency_id: string; ticket: string; role: Role; user_id: string | null; portal_account_id: string | null; name: string; guest_role: string | null; language: string | null;
  state: SeatState; how: 'video' | 'audio_only'; device: string | null; consent: Record<string, unknown> | null; joined_at: Date; admitted_at: Date | null; left_at: Date | null; last_seen_at: Date | null; removed_at: Date | null; /** The member this person is, once staff confirmed it or they signed in to the member app. */ member_id: string | null;
}

const token = (bytes = 24) => randomBytes(bytes).toString('base64url');
const hashPass = (visitId: string, code: string) => createHash('sha256').update(`${visitId}:${code.trim()}`).digest('hex');
const sameHash = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const neutral = () => new HttpError(404, 'not_found', 'This link is not valid. Contact your care team.');
/** A short, plain description of the device, from what the browser says about itself. No fingerprinting. */
export const deviceOf = (userAgent: string | undefined | null): string => {
  const ua = userAgent ?? '';
  const kind = /iPad|Tablet/i.test(ua) ? 'Tablet' : /Mobi|iPhone|Android/i.test(ua) ? 'Phone' : 'Computer';
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  return `${kind}, ${browser}`;
};

// ----- the log: added to, never changed -----
export interface LogInput { kind: string; seat?: Pick<SeatRow, 'id' | 'name' | 'role' | 'user_id' | 'how' | 'device' | 'guest_role'> | null; label?: string | null; userId?: string | null; detail?: Record<string, unknown> | null; correctionOf?: number | null }
export async function writeLog(visit: Pick<VisitRow, 'id' | 'agency_id'>, entry: LogInput): Promise<void> {
  await query(
    `insert into visit_log (visit_id, agency_id, at, kind, seat_id, label, role, user_id, how, device, detail, correction_of) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
    [visit.id, visit.agency_id, now(), entry.kind, entry.seat?.id ?? null, entry.label ?? entry.seat?.name ?? null, entry.seat ? (entry.seat.guest_role ? `guest: ${entry.seat.guest_role}` : entry.seat.role) : null,
      entry.userId ?? entry.seat?.user_id ?? null, entry.seat?.how ?? null, entry.seat?.device ?? null, entry.detail ? JSON.stringify(entry.detail) : null, entry.correctionOf ?? null]);
}
/** Host actions also go to the agency's audit trail, with who and when. */
async function auditAction(ctx: Pick<Ctx, 'agency' | 'user' | 'ip' | 'userAgent'>, visit: VisitRow, action: string, summary: string): Promise<void> {
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: `visit.${action}`, object: 'calendar_event', recordId: visit.event_id, recordLabel: 'Video visit', summary, ip: ctx.ip, userAgent: ctx.userAgent });
}

// ----- finding the appointment and its visit -----
const loadVisit = async (agencyId: string, id: string): Promise<VisitRow> => {
  const [row] = await query<VisitRow>(`select * from video_visit where id = $1 and agency_id = $2`, [id, agencyId]);
  if (!row) throw notFound('Video visit');
  return row;
};
const isVideo = (row: Pick<EventRow, 'location_type'>) => row.location_type === 'telehealth' || row.location_type === 'video';
const placeOf = (row: Pick<EventRow, 'location_type'>): Place => (isVideo(row) ? 'video' : row.location_type === 'phone' ? 'phone' : 'in_person');

export interface Slot { row: EventRow; occurrence: string; start: Date; end: Date }
/** The appointment occurrence a visit belongs to: a one-off, or one date of a repeating appointment. */
const CALLED_OFF: string[] = ['cancelled_by_member', 'cancelled_by_agency', 'rescheduled'];
/** One date of a repeating appointment that got a row of its own (moved, started, roll call taken): that row holds its staff, time, status and roster from then on. */
async function ownRows(agency: AgencyRow, series: EventRow): Promise<Map<string, EventRow>> {
  const rows = await query<{ id: string; original_start: Date }>(`select id::text, original_start from o_calendar_event where agency_id = $1 and series_id = $2 and original_start is not null and deleted_at is null`, [agency.id, series.id]);
  return new Map(rows.map((x) => [overrideKey(x, tzOf(series, agency.timezone))!, x as unknown as EventRow]));
}
export async function slotFor(agency: AgencyRow, row: EventRow, occurrence: string | null, at: Date, settings: VisitSettings): Promise<Slot | null> {
  if (!row.rrule) return { row, occurrence: '', start: new Date(row.start_at), end: new Date(row.end_at) };
  const own = await ownRows(agency, row); const ownSlot = async (key: string): Promise<Slot | null> => { const r = await loadEventRow(agency.id, own.get(key)!.id); return r ? { row: r, occurrence: '', start: new Date(r.start_at), end: new Date(r.end_at) } : null; };
  if (occurrence && own.has(occurrence)) return ownSlot(occurrence);
  const from = new Date(at.getTime() - (settings.closesHoursAfter + 24) * 3600_000); const to = new Date(at.getTime() + 36 * 3600_000);
  const { instances } = await expandRows(agency.id, [row], occurrence ? new Date(at.getTime() - 400 * 86400_000) : from, occurrence ? new Date(at.getTime() + 400 * 86400_000) : to, agency.timezone);
  const mine: Slot[] = instances.filter((i) => i.row.id === row.id && i.key && !own.has(i.key)).map((i) => ({ row, occurrence: i.key!, start: i.start, end: i.end }));
  if (occurrence) return mine.find((i) => i.occurrence === occurrence) ?? null;
  // From a link: the date whose window is open now, else the next one. The link stays the same for all dates.
  for (const key of own.keys()) { const x = await ownSlot(key); if (x && x.end > from && x.start < to && !CALLED_OFF.includes(x.row.status)) mine.push(x); }
  mine.sort((a, b) => a.start.getTime() - b.start.getTime());
  return mine.find((i) => windowOf(i.start, i.end, settings, at).state === 'open') ?? mine.find((i) => i.end.getTime() > at.getTime()) ?? mine[mine.length - 1] ?? null;
}
/** The visit moves with its date: when the date gets a row of its own, the visit belongs to that row, so that nobody opens a second one. Safe to run twice. */
export async function followDate(agency: Pick<AgencyRow, 'id' | 'timezone'>, row: Pick<EventRow, 'id'> & { series_id?: string | null; original_start?: Date | string | null }): Promise<void> {
  if (!row.series_id || !row.original_start) return; const series = await loadEventRow(agency.id, row.series_id, true); if (!series) return;
  await query(`update video_visit v set event_id = $3, occurrence = '' where v.agency_id = $1 and v.event_id = $2 and v.occurrence = $4 and not exists (select 1 from video_visit o where o.agency_id = $1 and o.event_id = $3)`, [agency.id, series.id, row.id, overrideKey({ original_start: new Date(row.original_start) } as never, tzOf(series, agency.timezone))]);
}
export function windowOf(start: Date, end: Date, settings: VisitSettings, at: Date): { state: 'early' | 'open' | 'expired'; opensAt: Date; closesAt: Date } {
  const opensAt = new Date(start.getTime() - settings.opensMinutesBefore * 60_000); const closesAt = new Date(end.getTime() + settings.closesHoursAfter * 3600_000);
  return { state: at < opensAt ? 'early' : at > closesAt ? 'expired' : 'open', opensAt, closesAt };
}

async function ensureVisit(agency: AgencyRow, slot: Slot): Promise<VisitRow> {
  await followDate(agency, slot.row as never);
  let room = (slot.row.telehealth_room as string | null) ?? null; const place = placeOf(slot.row);
  if (!room) {
    room = token(12);
    await query(`update o_calendar_event set telehealth_room = $1 where id = $2 and agency_id = $3 and telehealth_room is null`, [room, slot.row.id, agency.id]);
    room = ((await loadEventRow(agency.id, slot.row.id))?.telehealth_room as string | null) ?? room;
  }
  await query(
    `insert into video_visit (agency_id, event_id, occurrence, room, member_id, episode_id, host_id, place, modality) values ($1,$2,$3,$4,$5,$6,$7,$8,$9) on conflict (agency_id, event_id, occurrence) do update set place = excluded.place, modality = excluded.modality
       where video_visit.status = 'not_started' and video_visit.place <> excluded.place`,
    [agency.id, slot.row.id, slot.occurrence, room, slot.row.member_id, slot.row.episode_id, slot.row.staff_id ?? slot.row.organizer_id ?? null, place, place === 'phone' ? 'audio_only' : 'video']);
  const [visit] = await query<VisitRow>(`select * from video_visit where agency_id = $1 and event_id = $2 and occurrence = $3`, [agency.id, slot.row.id, slot.occurrence]);
  return visit!;
}

/** The link a member or guest opens. It holds a random value only: no name, program or health detail. */
export const joinUrl = (room: string, guest?: string) => `${publicBaseUrl()}/visit/${room}${guest ? `?g=${guest}` : ''}`;

/** Opens (or finds) the visit for an appointment. Started from the appointment, the chart or the waiting list, it is always the same visit. */
export async function openForEvent(ctx: Ctx, eventRef: string): Promise<{ id: string }> {
  const { id, occurrence } = parseInstanceId(eventRef);
  const row = await loadEventRow(ctx.agency.id, id);
  if (!row || row.kind !== 'appointment' || !(await mayOpen(ctx, row))) throw notFound('Appointment');
  if (CALLED_OFF.includes(row.status)) throw conflict('This appointment was canceled or moved, so its session cannot be opened.');
  const settings = visitSettings(ctx.agency);
  const slot = await slotFor(ctx.agency, row, occurrence, now(), settings);
  if (!slot || (slot.row.id !== row.id && !(await mayOpen(ctx, slot.row)))) throw notFound('Appointment');
  if (CALLED_OFF.includes(slot.row.status)) throw conflict('This appointment was canceled or moved, so its session cannot be opened.');
  return { id: (await ensureVisit(ctx.agency, slot)).id };
}

async function slotOfVisit(agency: AgencyRow, visit: VisitRow): Promise<Slot> {
  const row = await loadEventRow(agency.id, visit.event_id, true);
  if (!row) throw notFound('Appointment');
  const slot = await slotFor(agency, row, visit.occurrence || null, now(), visitSettings(agency));
  if (slot && slot.row.id !== visit.event_id) { await followDate(agency, slot.row as never); visit.event_id = slot.row.id; visit.occurrence = ''; }
  return slot ?? { row, occurrence: visit.occurrence, start: new Date(row.start_at), end: new Date(row.end_at) };
}

/** The calendar's own rule for who may open an appointment's details: the people on it, people who share its calendar, and schedulers. */
async function mayOpen(ctx: Ctx, row: EventRow): Promise<boolean> {
  const [calendar] = await loadCalendars(ctx.agency.id, [row.calendar_id]);
  return Boolean(calendar) && eventAccess(ctx, calendarLevel(ctx, calendar!), row).see === 'details';
}
const involved = (row: EventRow, userId: string) => row.staff_id === userId || row.organizer_id === userId || (row.attendees ?? []).some((a) => (a as { user_id?: string }).user_id === userId);

export async function staffVisit(ctx: Ctx, id: string): Promise<{ visit: VisitRow; slot: Slot }> {
  const visit = await loadVisit(ctx.agency.id, id);
  const slot = await slotOfVisit(ctx.agency, visit);
  // Staff who can see the appointment, or a provider a host invited to this visit.
  if (!(await mayOpen(ctx, slot.row))) {
    const [invited] = await query(`select 1 from visit_staff_invite where visit_id = $1 and user_id = $2`, [visit.id, ctx.user.id]);
    if (!invited) throw notFound('Video visit');
  }
  return { visit, slot };
}

export const seatsOf = (visitId: string) => query<SeatRow>(`select * from visit_seat where visit_id = $1 order by joined_at`, [visitId]);
const publicSeat = (s: SeatRow) => ({ id: s.id, name: s.name, role: s.role, guestRole: s.guest_role, state: s.state, how: s.how, device: s.device, joinedAt: s.joined_at, admittedAt: s.admitted_at, leftAt: s.left_at, signedIn: Boolean(s.user_id || s.portal_account_id) });

/** How long each person was in the visit, added up over every time they came in, from the log. */
export function timesOf(log: Array<Record<string, unknown>>, endedAt: Date | string | null = null): Array<{ seat: string; name: string; role: string | null; how: string | null; device: string | null; seconds: number; inside: boolean }> {
  const all = new Map<string, { seat: string; name: string; role: string | null; how: string | null; device: string | null; seconds: number; inside: boolean; since: number | null }>();
  for (const e of log) {
    const id = e.seat_id ? String(e.seat_id) : null; if (!id) continue;
    const at = new Date(e.at as string).getTime(); const was = all.get(id);
    if (e.kind === 'joined' || e.kind === 'rejoined') { const p = was ?? { seat: id, name: '', role: null, how: null, device: null, seconds: 0, inside: false, since: null }; all.set(id, { ...p, name: String(e.label ?? p.name), role: (e.role as string | null) ?? p.role, how: (e.how as string | null) ?? p.how, device: (e.device as string | null) ?? p.device, inside: true, since: p.since ?? at }); }
    else if (was?.since && ['left', 'disconnected', 'removed'].includes(String(e.kind))) { was.seconds += Math.round((at - was.since) / 1000); was.since = null; was.inside = false; }
    else if (was && e.kind === 'renamed') was.name = String(e.label ?? was.name);
  }
  // Whoever was still inside when the visit ended was there until its end.
  if (endedAt) for (const p of all.values()) if (p.since) { p.seconds += Math.max(0, Math.round((new Date(endedAt).getTime() - p.since) / 1000)); p.since = null; p.inside = false; }
  // Somebody who came back with a new seat is still one person, with all their time.
  const people = new Map<string, { seat: string; name: string; role: string | null; how: string | null; device: string | null; seconds: number; inside: boolean }>();
  for (const { since: _s, ...p } of all.values()) { const key = `${p.role ?? ''}|${p.name}`; const was = people.get(key); people.set(key, was ? { ...p, seat: was.seat, seconds: was.seconds + p.seconds, inside: was.inside || p.inside } : p); }
  return [...people.values()];
}

/** Everything the staff visit screen shows. */
export async function visitView(ctx: Ctx, id: string) {
  const { visit, slot } = await staffVisit(ctx, id);
  const settings = visitSettings(ctx.agency);
  const at = now(); const today = at.toLocaleDateString('en-CA', { timeZone: ctx.agency.timezone });
  const [member] = visit.member_id ? await query<Record<string, unknown>>(`select id, number, first_name, last_name, preferred_name, ${CALL_FIELDS}, safe_phone, confidential_address, spoken_language, interpreter_needed, city, state from o_member where id = $1 and agency_id = $2 and deleted_at is null`, [visit.member_id, ctx.agency.id]) : [];
  // The member's own record is opened through the engine, so a person who may not see this member gets nothing of theirs.
  const chart = member ? await getRecord(ctx, 'member', String(member.id)).catch(() => null) : null; const mayMember = Boolean(chart);
  const contacts = member && mayMember ? await query<Record<string, unknown>>(`select first_name, last_name, relationship, phone from o_member_contact where agency_id = $1 and member_id = $2 and deleted_at is null and is_emergency = true order by created_at limit 3`, [ctx.agency.id, member.id]) : [];
  const consentType = consentTypeOf(visit);
  const consent = member && consentType ? await consentInForce(ctx.agency.id, String(member.id), consentType, today) : null;
  const names = new Map((await query<{ id: string; name: string }>(`select id, name from "user" where id = any($1::text[])`, [[visit.host_id, visit.outcome_by, visit.ended_by, slot.row.staff_id].filter(Boolean)])).map((u) => [u.id, u.name]));
  const missing = await consentMissing(ctx.agency, visit); const isGroup = slot.row.is_group === true;
  const seats = await seatsOf(visit.id);
  const log = await query<Record<string, unknown>>(`select id, seat_id, at, kind, label, role, user_id, how, device, detail, correction_of from visit_log where visit_id = $1 order by at, id`, [visit.id]);
  const window = windowOf(slot.start, slot.end, settings, at);
  const provider = mediaProvider();
  return {
    id: visit.id, place: visit.place, people: visit.people ?? [], byHand: visit.by_hand, status: visit.status, modality: visit.modality, locked: visit.locked, hasPasscode: Boolean(visit.passcode_hash), startedAt: visit.started_at, endedAt: visit.ended_at, here: visit.place === 'video' ? null : await (await import('./here.js')).hereState(visit.id), line: visit.place === 'phone' ? await (await import('./phone-line.js')).lineView(ctx, visit) : null,
    appointment: { id: visit.event_id, occurrence: visit.occurrence || null, title: slot.row.title, start: slot.start, end: slot.end, timeZone: slot.row.time_zone || ctx.agency.timezone, status: slot.row.status, staffId: slot.row.staff_id, staffName: names.get(String(slot.row.staff_id)) ?? null, noteId: slot.row.note_id ?? null,
      // What the title calls the visit, and for a visit in person where it takes place as the appointment says.
      kind: visitKind(slot.row.location_type), where: visit.place === 'in_person' ? { address: (slot.row.address as string | null) || null, notes: (slot.row.location_notes as string | null) || null } : null },
    member: member && mayMember ? {
      id: member.id, number: member.number, name: `${String(member.preferred_name || member.first_name)} ${String(member.last_name)}`, language: member.spoken_language ?? null, interpreterNeeded: member.interpreter_needed === true, safetyHold: member.safety_hold === true,
      call: await numberToCall(ctx, member, { byStaff: true }),
      // A confidential address stays hidden here exactly as on the chart. Without a street on file the city and state are the starting point.
      lastKnownPlace: member.confidential_address === true ? null : [member.city, member.state].filter(Boolean).join(', ') || null, homeOnFile: homeOnFile(chart),
      emergencyContacts: contacts.map((c) => ({ name: `${String(c.first_name ?? '')} ${String(c.last_name ?? '')}`.trim(), relationship: c.relationship ?? null, phone: c.phone ?? null })),
    } : null,
    join: { url: joinUrl(visit.room), window, joinFrom: new Date(slot.start.getTime() - settings.joinButtonMinutes * 60_000) },
    checks: {
      consent: { type: consentType, onFile: consent, noted: visit.consent_check, missing, asking: Boolean(visit.consent_ask_at) },
      identity: { required: needsIdentifiers(settings, slot), options: identifiersOn(settings, visit), done: visit.identity_check },
      location: visit.location_check, callback: visit.callback_check,
    },
    outcome: visit.outcome ? { value: visit.outcome, label: OUTCOMES[visit.outcome], by: names.get(String(visit.outcome_by)) ?? null, at: visit.outcome_at, note: visit.outcome_note } : null,
    group: isGroup ? await (await import('./group.js')).groupView(ctx, visit, slot, seats, log, missing) : null,
    // In a group nobody is "the member": who is missing shows on each one's line.
    late: !isGroup && !visit.outcome && visit.status !== 'ended' && at.getTime() > slot.start.getTime() + settings.lateAfterMinutes * 60_000 && !seats.some((s) => s.role === 'member'),
    seats: seats.map(publicSeat), log,
    note: await (await import('./care.js')).noteOf(ctx, visit), staffNotes: { text: (visit as VisitRow & { staff_notes?: string | null }).staff_notes ?? '', at: (visit as VisitRow & { staff_notes_at?: Date | null }).staff_notes_at ?? null },
    media: { provider: provider.key, label: provider.label, topology: provider.topology, maxParticipants: provider.maxParticipants, relay: provider.clientConfig('x', at.getTime()).relayConfigured, callGuests: Boolean(provider.phoneBridge) && (await import('./phone-line.js')).lineMode(settings.phoneLine) !== 'off', checkServers: provider.clientConfig('check', at.getTime()).iceServers.filter((s) => !s.credential) },
    settings: { quickReplies: settings.quickReplies, features: settings.features, endWarningMinutes: settings.endWarningMinutes, lateAfterMinutes: settings.lateAfterMinutes, identifiersRequired: identifiersFor(settings, slot.row.program_id), saveChat: settings.saveChat, interpreter: settings.interpreter, backgrounds: backgroundsOf(settings) },
    observers: (await query<{ user_id: string; name: string; purpose: string; agreed: unknown }>(`select i.user_id, u.name, i.purpose, i.agreed from visit_staff_invite i join "user" u on u.id = i.user_id where i.visit_id = $1 and i.purpose = 'observe'`, [visit.id])), private: visit.private, times: timesOf(log, visit.ended_at),
    can: { host: involved(slot.row, ctx.user.id) || canManageOthers(ctx), cosign: ctx.can('notes.cosign') },
  };
}

/** The sensitive tags of a visit's appointment. Used to decide which company may carry it, never shown. */
export const tagsOfEvent = async (agencyId: string, eventId: string): Promise<string[]> => (await openTags('ai check', () => query<{ tags: string[] | null }>(`select sensitive_tags as tags from o_calendar_event where id = $1 and agency_id = $2`, [eventId, agencyId])))[0]?.tags ?? [];
// ----- taking a seat -----
/** Before a real member's visit, every service that carries the sound and picture must have a signed agreement on record. */
async function mediaAllowed(agency: AgencyRow, visit: { sensitive_tags?: unknown }): Promise<void> {
  await assertNotOff('video', agency.id); const provider = mediaProvider();
  if (!provider.carriesMedia) return;
  const problem = await processorProblem(agency, 'media', provider.key);
  if (problem) throw conflict(`Video visits with real members are on hold. ${problem} Use a phone visit, or contact your administrator.`);
  // The words are the same for everybody and name no reason: a guest reads them too.
  if (await taggedProblem(agency, 'media', provider.key, (visit.sensitive_tags as string[] | null) ?? [])) throw conflict('Video is not available for this visit. Use a phone visit.');
}

// ----- consent to telehealth -----
export const consentTypeOf = (visit: Pick<VisitRow, 'place' | 'modality'>) => (visit.place === 'in_person' ? null : visit.place === 'phone' || visit.modality === 'audio_only' ? 'telehealth_audio' : 'telehealth_video');
/** Members of this visit who have not agreed to this kind of telehealth: not on their chart, and not on the join page of this visit. */
export async function consentMissing(agency: AgencyRow, visit: VisitRow): Promise<Array<{ id: string; name: string; waiting: boolean }>> {
  const type = consentTypeOf(visit); if (!type) return [];
  const [e] = await query<{ member_ids: unknown; roster: unknown }>(`select member_ids, roster from o_calendar_event where id = $1 and agency_id = $2`, [visit.event_id, agency.id]);
  const ids = membersOn({ ...e, member_id: visit.member_id });
  if (!ids.length) return [];
  const online = (await seatsOf(visit.id)).filter((s) => s.role === 'member' && s.consent?.accepted === true && s.consent?.type === type);
  if (ids.length === 1 && online.length) return [];
  const today = dayIn(agency.timezone, now()); const out: Array<{ id: string; name: string; waiting: boolean }> = [];
  for (const id of ids) {
    if (online.some((s) => s.member_id === id) || await consentInForce(agency.id, id, type, today)) continue;
    const [m] = await query<{ name: string }>(`select coalesce(preferred_name, first_name) || ' ' || last_name as name from o_member where id = $1 and agency_id = $2`, [id, agency.id]);
    out.push({ id, name: m?.name ?? '', waiting: (await waitingConsent(agency.id, id)).length > 0 });
  }
  return out;
}
/** Telehealth consent forms already with the member for their signature. */
const waitingConsent = async (agencyId: string, memberId: string) => {
  const { allForms } = await import('../consents/forms.js'); const keys = (await allForms(agencyId)).filter((f) => ['telehealth_video', 'telehealth_audio'].includes(f.consent_type) || f.questions.some((q) => String(q.consent_type ?? '').startsWith('telehealth_'))).map((f) => f.key);
  return query<{ id: string }>(`select id from o_signature_request where agency_id = $1 and member_id = $2 and deleted_at is null and keys->>'form_key' = any($3::text[]) and status in ('sent', 'viewed', 'partly_signed')`, [agencyId, memberId, keys]);
};
const isGroupVisit = async (visit: VisitRow) => (await query<{ is_group: boolean | null }>(`select is_group from o_calendar_event where id = $1 and agency_id = $2`, [visit.event_id, visit.agency_id]))[0]?.is_group === true;
/** How many identifiers this appointment's program asks for. */
export const needsIdentifiers = (settings: VisitSettings, slot: Slot) => identifiersFor(settings, slot.row.program_id);
/** Nothing starts before the member agreed to this kind of visit, unless staff ask for the spoken consent as the first thing in it. */
async function consentBlock(ctx: Ctx, visit: VisitRow, askNow: boolean): Promise<void> {
  if (visit.consent_ask_at) return;
  // One member's open consent does not keep a group waiting: it stands on that member's line, and the group cannot be completed while somebody who came has none.
  if (await isGroupVisit(visit)) return;
  const missing = await consentMissing(ctx.agency, visit); if (!missing.length) return;
  const kind = consentTypeOf(visit) === 'telehealth_audio' ? 'phone' : 'video';
  if (!askNow) throw new HttpError(409, 'telehealth_consent', `${missing.map((m) => m.name).join(', ')} ${missing.length === 1 ? 'has' : 'have'} not agreed to ${kind} visits. Send the consent to sign, or ask for spoken consent at the start.`);
  await query(`update video_visit set consent_ask_at = $2 where id = $1`, [visit.id, now()]);
  await writeLog(visit, { kind: 'consent_to_ask', label: ctx.user.name, userId: ctx.user.id });
}

async function newSeat(visit: VisitRow, input: { role: Role; userId?: string | null; portalAccountId?: string | null; /** Known only for a person signed in to the member app. */ memberId?: string | null; name: string; guestRole?: string | null; language?: string | null; device: string; state: SeatState; consent?: Record<string, unknown> | null }): Promise<SeatRow> {
  const [seat] = await query<SeatRow>(
    `insert into visit_seat (visit_id, agency_id, ticket, role, user_id, portal_account_id, name, guest_role, language, state, device, consent, admitted_at, last_seen_at, member_id)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) returning *`,
    [visit.id, visit.agency_id, token(32), input.role, input.userId ?? null, input.portalAccountId ?? null, input.name.trim().slice(0, 80), input.guestRole ?? null, input.language ?? null, input.state, input.device,
      input.consent ? JSON.stringify(input.consent) : null, input.state === 'admitted' ? now() : null, now(), input.memberId ?? null]);
  return seat!;
}
/** How the seat of a caller is marked. A caller has no pass of their own: the line says when they come and go. */
export const PHONE_DEVICE = 'Phone';
export async function phoneSeat(visit: VisitRow, input: { name: string; guestRole: string; state: SeatState }): Promise<SeatRow> {
  const seat = await newSeat(visit, { role: 'guest', ...input, device: PHONE_DEVICE }); return touchSeat(seat.id, { how: 'audio_only' });
}
const ticketOut = (visit: VisitRow, seat: SeatRow) => ({ ticket: seat.ticket, seatId: seat.id, visitId: visit.id, role: seat.role, name: seat.name, ...mediaProvider().clientConfig(seat.id, now().getTime()) });

/** How a supervisor who only watches is shown to everyone in the visit. */
export const OBSERVER = 'Observing for supervision';
/** A staff member's seat. The appointment's own staff are hosts; any other staff member waits to be let in and is always shown by name. */
export async function staffSeat(ctx: Ctx, id: string, userAgent?: string | null, askConsent = false) {
  const { visit, slot } = await staffVisit(ctx, id);
  if (visit.place !== 'video') throw badRequest('This session has no video room.');
  if (visit.status === 'ended') throw conflict('This visit has ended.');
  await mediaAllowed(ctx.agency, slot.row as { sensitive_tags?: unknown });
  const host = involved(slot.row, ctx.user.id);
  if (host && visit.status === 'not_started') await consentBlock(ctx, visit, askConsent);
  const [mine] = await query<SeatRow>(`select * from visit_seat where visit_id = $1 and user_id = $2 and state in ('waiting','admitted') order by joined_at desc limit 1`, [visit.id, ctx.user.id]);
  if (mine) return ticketOut(visit, mine);
  // Staff who are not part of this appointment's care come to observe, unless a host asked them in for the care itself. The member decides about an observer.
  const [asked] = host ? [] : await query<{ purpose: string }>(`select purpose from visit_staff_invite where visit_id = $1 and user_id = $2`, [visit.id, ctx.user.id]);
  const seat = await newSeat(visit, { role: host ? 'host' : 'staff', guestRole: host || asked?.purpose === 'care' ? null : OBSERVER, userId: ctx.user.id, name: ctx.user.name, device: deviceOf(userAgent), state: host ? 'admitted' : 'waiting' });
  if (host && visit.status === 'not_started') {
    await query(`update video_visit set status = 'open', started_at = $2, host_id = coalesce(host_id, $3) where id = $1 and status = 'not_started'`, [visit.id, now(), ctx.user.id]);
    await writeLog(visit, { kind: 'visit_opened', seat });
    await moveAppointment(ctx, visit, 'in_session'); await markSession((await refreshVisit(visit.id))!, 'open');
  }
  return ticketOut(visit, seat);
}

/** What the join page may show before anyone is identified: nothing about the member or the kind of care. */
export async function publicInfo(room: string, guest?: string | null, /** The pass of a seat taken before on this device. */ resume?: string | null) {
  const found = await byRoom(room);
  if (!found) {
    const own = guest ? null : await personalRoom(room); if (!own) throw neutral();
    return { state: 'personal' as const, agency: own.agency.name, phone: own.agency.phone, logoUrl: own.agency.branding?.logoUrl ?? null, logoNamed: own.agency.branding?.logoNamed === true, withName: own.staff, timeZone: own.agency.timezone, open: own.open };
  }
  const { agency, slot, settings } = found;
  const at = now();
  const window = windowOf(slot.start, slot.end, settings, at);
  const [visit] = await query<VisitRow>(`select * from video_visit where agency_id = $1 and event_id = $2 and occurrence = $3`, [agency.id, slot.row.id, slot.occurrence]);
  const [staff] = slot.row.staff_id ? await query<{ name: string }>(`select name from "user" where id = $1`, [slot.row.staff_id]) : [];
  let guestRole: string | null = null;
  if (guest) {
    // The guest who used the link comes back with the same seat, for example after a reload.
    const [link] = await query<{ role_label: string; used_at: Date | null; expires_at: Date; back: boolean }>(`select l.role_label, l.used_at, l.expires_at, coalesce(s.ticket = $3 and s.state <> 'removed', false) as back from visit_guest_link l left join visit_seat s on s.id = l.seat_id where l.token = $1 and l.agency_id = $2`, [guest, agency.id, resume ?? '']);
    if (!link || (!link.back && (link.used_at || link.expires_at < at))) return { state: 'used' as const, agency: agency.name, phone: agency.phone };
    guestRole = link.role_label;
  }
  const waiting = waitingFor(settings, slot.row.program_id, slot.row.staff_id); const [media] = waiting.mediaId ? await query<{ id: string; mime: string }>(`select id, mime from visit_media where id = $1 and agency_id = $2`, [waiting.mediaId, agency.id]) : [];
  const consentReady = Boolean(settings.consentText.en.trim() && settings.consentApprovedBy && settings.consentApprovedOn);
  const memberId = slot.row.member_id; const today = at.toLocaleDateString('en-CA', { timeZone: agency.timezone });
  const consent = !guest && memberId ? await consentInForce(agency.id, memberId, visit?.modality === 'audio_only' ? 'telehealth_audio' : 'telehealth_video', today) : null;
  return {
    state: slot.row.deleted_at || CALLED_OFF.includes(slot.row.status) ? 'expired' as const : visit?.status === 'ended' ? 'ended' as const : window.state,
    agency: agency.name, phone: agency.phone, logoUrl: agency.branding?.logoUrl ?? null, logoNamed: agency.branding?.logoNamed === true, withName: staff?.name ?? null, opensAt: window.opensAt, start: slot.start, timeZone: slot.row.time_zone || agency.timezone,
    needsPasscode: Boolean(visit?.passcode_hash), locked: visit?.locked === true, guestRole,
    dialIn: visit ? await (await import('./dial-in.js')).dialInFor(agency, visit) : null,
    // The member is asked to accept consent here only when the agency's lawyer-approved wording is on record and no consent is on file.
    consent: !guest && !consent && consentReady ? { text: settings.consentText, kind: visit?.modality === 'audio_only' ? 'audio' : 'video' } : null,
    ...((w) => ({ waitingMessage: w.message, waitingMedia: media ? { url: `/api/visits/media/${media.id}`, kind: media.mime.startsWith('video/') ? 'video' as const : 'image' as const, alt: w.alt } : null }))(waiting), closingMessage: settings.closingMessage, visitName: settings.visitName, saveChat: settings.saveChat, features: settings.features, backgrounds: backgroundsOf(settings),
    // For the connection check before joining. A relay's sign-in is given only with a seat.
    iceServers: mediaProvider().clientConfig('check', at.getTime()).iceServers.filter((s) => !s.credential),
  };
}

/** A staff member's personal link leads to their video appointment that is open now. With several, the visitor picks their time: no name is shown. */
async function personalRoom(room: string): Promise<{ agency: AgencyRow; staff: string; open: Array<{ room: string; start: Date }> } | null> {
  const [mine] = /^[A-Za-z0-9_-]{8,64}$/.test(room) ? await query<{ agency_id: string; user_id: string; name: string }>(`select p.agency_id, p.user_id, u.name from visit_personal_room p join "user" u on u.id = p.user_id join membership m on m.user_id = p.user_id and m.agency_id = p.agency_id and m.status = 'active' where p.token = $1`, [room]) : [];
  const agency = mine ? await agencyOf(mine.agency_id) : null; if (!mine || !agency || agency.status === 'suspended') return null;
  const settings = visitSettings(agency); if (!settings.personalRooms) return null;
  const at = now(); const from = new Date(at.getTime() - 3 * 3600_000); const to = new Date(at.getTime() + settings.opensMinutesBefore * 60_000 + 60_000);
  const { loadRows } = await import('../scheduling/events.js');
  const rows = (await loadRows(agency.id, from, to, { staffIds: [mine.user_id], tagged: true })).filter((r) => r.kind === 'appointment' && r.staff_id === mine.user_id && isVideo(r) && r.telehealth_room && !['cancelled_by_member', 'cancelled_by_agency', 'rescheduled', 'completed', 'no_show'].includes(r.status));
  // Open here means now or about to begin: until an hour after its end, not for the whole day the appointment's own link stays good.
  const { instances } = await expandRows(agency.id, rows, from, to, agency.timezone);
  const open = instances.filter((i) => at.getTime() >= i.start.getTime() - settings.opensMinutesBefore * 60_000 && at.getTime() <= i.end.getTime() + 3600_000).sort((a, b) => a.start.getTime() - b.start.getTime());
  return { agency, staff: mine.name, open: open.map((i) => ({ room: String(i.row.telehealth_room), start: i.start })) };
}
/** The person's own link. It is made the first time it is asked for; a new one makes the old one stop working. */
export async function myRoom(ctx: Ctx, fresh = false) {
  if (!visitSettings(ctx.agency).personalRooms) return { on: false as const, url: null };
  if (fresh) await query(`delete from visit_personal_room where agency_id = $1 and user_id = $2`, [ctx.agency.id, ctx.user.id]);
  await query(`insert into visit_personal_room (agency_id, user_id, token, made_at) values ($1, $2, $3, $4) on conflict (agency_id, user_id) do nothing`, [ctx.agency.id, ctx.user.id, token(12), now()]);
  const [row] = await query<{ token: string }>(`select token from visit_personal_room where agency_id = $1 and user_id = $2`, [ctx.agency.id, ctx.user.id]);
  return { on: true as const, url: joinUrl(row!.token) };
}

async function byRoom(room: string): Promise<{ agency: AgencyRow; slot: Slot; settings: VisitSettings } | null> {
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(room)) return null;
  enterTagsBy('own link');
  const [hit] = await query<{ id: string; agency_id: string }>(`select id, agency_id from o_calendar_event where telehealth_room = $1 and deleted_at is null order by (rrule is null), start_at desc limit 1`, [room]);
  if (!hit) return null;
  enterAgency(hit.agency_id);
  const [agency] = await query<AgencyRow>(`select * from agency where id = $1`, [hit.agency_id]);
  const row = await loadEventRow(hit.agency_id, hit.id);
  if (!agency || !row || !isVideo(row) || agency.status === 'suspended') return null;
  const settings = visitSettings(agency);
  const slot = await slotFor(agency, row, null, now(), settings);
  return slot ? { agency, slot, settings } : null;
}

export interface JoinInput { name: string; passcode?: string | null; consentAccepted?: boolean; askStaff?: boolean; language?: string | null; guest?: string | null; resume?: string | null }
/** A member or guest takes a seat from the link. They wait until staff let them in. */
export async function publicJoin(room: string, input: JoinInput, userAgent?: string | null) {
  const found = await byRoom(room);
  if (!found) throw neutral();
  const { agency, slot, settings } = found;
  const at = now();
  const window = windowOf(slot.start, slot.end, settings, at);
  if (window.state === 'early') throw conflict('This visit is not open yet.');
  if (window.state === 'expired' || CALLED_OFF.includes(slot.row.status)) throw new HttpError(410, 'expired', 'This link has expired. Contact your care team.');
  await mediaAllowed(agency, slot.row as { sensitive_tags?: unknown });
  const visit = await ensureVisit(agency, slot);
  if (visit.status === 'ended') throw new HttpError(410, 'ended', 'This visit has ended.');
  // Coming back after a dropped connection: the same seat, without the waiting room, for a set time.
  if (input.resume) {
    const [seat] = await query<SeatRow>(`select * from visit_seat where ticket = $1 and visit_id = $2`, [input.resume, visit.id]);
    if (seat && seat.state !== 'removed' && (seat.state !== 'left' || (seat.last_seen_at && at.getTime() - seat.last_seen_at.getTime() < settings.rejoinMinutes * 60_000))) return { ...ticketOut(visit, seat), resumed: true };
  }
  if (visit.locked) throw conflict('This visit is locked. Contact your care team.');
  if (visit.passcode_hash && !sameHash(visit.passcode_hash, hashPass(visit.id, input.passcode ?? ''))) throw forbidden('Incorrect passcode.');
  const name = input.name.trim();
  if (!name) throw badRequest('Enter your display name.');
  let guestRole: string | null = null;
  if (input.guest) {
    const [link] = await query<{ token: string; role_label: string }>(`update visit_guest_link set used_at = $3 where token = $1 and visit_id = $2 and used_at is null and expires_at > $3 returning token, role_label`, [input.guest, visit.id, at]);
    if (!link) throw new HttpError(410, 'used', 'This invitation was already used or has expired. Ask for a new one.');
    guestRole = link.role_label;
  }
  const consentReady = Boolean(settings.consentText.en.trim() && settings.consentApprovedBy && settings.consentApprovedOn);
  const today = at.toLocaleDateString('en-CA', { timeZone: agency.timezone });
  const consentType = visit.modality === 'audio_only' ? 'telehealth_audio' : 'telehealth_video';
  const onFile = !guestRole && slot.row.member_id ? await consentInForce(agency.id, slot.row.member_id, consentType, today) : null;
  let consent: Record<string, unknown> | null = null;
  if (!guestRole && !onFile && consentReady) {
    if (!input.consentAccepted && !input.askStaff) throw badRequest('Please read the consent and accept it, or choose to speak to staff first.');
    // What the member chose on the join page. It is shown to staff, who record the consent itself on the member's chart.
    consent = { type: consentType, accepted: input.consentAccepted === true, askedForStaff: input.askStaff === true, at: at.toISOString(), language: input.language ?? 'en', textSha256: createHash('sha256').update(settings.consentText[input.language === 'es' ? 'es' : 'en']).digest('hex') };
  }
  const seat = await newSeat(visit, { role: guestRole ? 'guest' : 'member', name, guestRole, language: input.language ?? null, device: deviceOf(userAgent), state: 'waiting', consent });
  if (input.guest) await query(`update visit_guest_link set seat_id = $2 where token = $1`, [input.guest, seat.id]);
  return { ...ticketOut(visit, seat), resumed: false };
}

/** A member signed in to the member app joins their own appointment without a second sign-in. */
export async function portalJoin(agency: AgencyRow, input: { eventRef: string; memberId: string; accountId: string; name: string; guestRole?: string | null; language?: string | null; /** The member chose to talk to staff before signing the consent. */ askedForStaff?: boolean }, userAgent?: string | null) {
  const { id, occurrence } = parseInstanceId(input.eventRef);
  const row = await loadEventRow(agency.id, id);
  if (!row || row.kind !== 'appointment' || !isVideo(row) || !membersOn(row as never).includes(input.memberId)) throw neutral();
  const settings = visitSettings(agency); const at = now();
  const slot = await slotFor(agency, row, occurrence, at, settings);
  if (!slot) throw neutral();
  const window = windowOf(slot.start, slot.end, settings, at);
  if (window.state === 'early') throw conflict('This visit is not open yet.');
  if (window.state === 'expired') throw new HttpError(410, 'expired', 'This visit can no longer be joined. Contact your care team.');
  await mediaAllowed(agency, slot.row as { sensitive_tags?: unknown });
  const visit = await ensureVisit(agency, slot);
  if (visit.status === 'ended') throw new HttpError(410, 'ended', 'This visit has ended.');
  const [mine] = await query<SeatRow>(`select * from visit_seat where visit_id = $1 and portal_account_id = $2 and state in ('waiting','admitted') order by joined_at desc limit 1`, [visit.id, input.accountId]);
  if (mine) return ticketOut(visit, mine);
  if (visit.locked) throw conflict('This visit is locked. Contact your care team.');
  return ticketOut(visit, await newSeat(visit, { role: input.guestRole ? 'guest' : 'member', memberId: input.guestRole ? null : input.memberId, guestRole: input.guestRole ?? null, portalAccountId: input.accountId, name: input.name, language: input.language ?? null, device: deviceOf(userAgent), state: 'waiting',
    consent: input.askedForStaff ? { type: visit.modality === 'audio_only' ? 'telehealth_audio' : 'telehealth_video', accepted: false, askedForStaff: true, at: at.toISOString(), language: input.language ?? 'en' } : null }));
}

// ----- sessions without the video room: by phone or in person -----
type Person = { name: string; role: string };
const cleanPeople = (list: Person[]): Person[] => list.map((p) => ({ name: p.name.trim().slice(0, 80), role: p.role.trim().slice(0, 60) })).filter((p) => p.name).slice(0, 12);
/** Starts a phone or in-person session. The same checks, outcome, note and recording rules apply as in a video visit. */
export async function startSession(ctx: Ctx, id: string, input: { people?: Person[]; ask_consent?: boolean }) {
  const { visit } = await hostVisit(ctx, id);
  if (visit.place === 'video') throw badRequest('Join the video visit to start it.');
  if (visit.status !== 'not_started') throw conflict(visit.status === 'ended' ? 'This session has ended.' : 'This session has already started.');
  await consentBlock(ctx, visit, input.ask_consent === true);
  await query(`update video_visit set status = 'open', started_at = $2, host_id = coalesce(host_id, $3), people = $4 where id = $1 and status = 'not_started'`, [visit.id, now(), ctx.user.id, JSON.stringify(cleanPeople(input.people ?? []))]);
  await writeLog(visit, { kind: 'session_started', label: ctx.user.name, userId: ctx.user.id, detail: { place: visit.place } });
  await moveAppointment(ctx, visit, 'in_session');
  return visitView(ctx, id);
}
export async function setPeople(ctx: Ctx, id: string, people: Person[]) {
  const { visit } = await hostVisit(ctx, id); if (visit.place === 'video') throw badRequest('Participants in a video visit are added when they join.');
  const next = cleanPeople(people); await query(`update video_visit set people = $2 where id = $1`, [visit.id, JSON.stringify(next)]);
  await writeLog(visit, { kind: 'people_changed', label: ctx.user.name, userId: ctx.user.id, detail: { people: next.map((p) => `${p.name} (${p.role})`) } });
  const added = next.filter((p) => !(visit.people ?? []).some((q) => q.name === p.name)); const { newcomersHere } = await import('./here.js'); await newcomersHere(ctx, visit, added);
  return visitView(ctx, id);
}
export async function endSession(ctx: Ctx, id: string) {
  const { visit } = await hostVisit(ctx, id);
  if (visit.place === 'video') throw badRequest('End a video visit from inside the visit.');
  if (visit.status !== 'open') throw conflict('This session is not running.');
  const { stopHere } = await import('./here.js'); await stopHere(ctx, visit, 'the session ended');
  await query(`update video_visit set status = 'ended', ended_at = $2, ended_by = $3 where id = $1 and status = 'open'`, [visit.id, now(), ctx.user.id]);
  await writeLog(visit, { kind: 'session_ended', label: ctx.user.name, userId: ctx.user.id });
  await markSession(visit, 'ended'); draftLater(visit.id);
  return visitView(ctx, id);
}
/** A call that was made on another phone. It is kept and shown as entered by hand. */
export async function enterCall(ctx: Ctx, id: string, input: { started_at: string; minutes: number; phone: string; people: Person[]; ask_consent?: boolean }) {
  const { visit } = await hostVisit(ctx, id); const start = new Date(input.started_at); const at = now();
  if (visit.place !== 'phone') throw badRequest('Only phone visits can be entered manually.');
  if (visit.outcome) throw conflict('This visit already has an outcome.');
  if (Number.isNaN(start.getTime()) || start > at) throw fieldError('started_at', 'Start time cannot be in the future.');
  const end = new Date(start.getTime() + input.minutes * 60_000); if (end > at) throw fieldError('minutes', 'End time can’t be in the future.');
  if (input.phone.replace(/\D/g, '').length < 10) throw fieldError('phone', 'Phone number is required.');
  const people = cleanPeople(input.people); if (!people.length) throw fieldError('people', 'Enter who took part.');
  await consentBlock(ctx, visit, input.ask_consent === true);
  const row: ByHand = { start: start.toISOString(), minutes: input.minutes, phone: input.phone.trim(), people, by: ctx.user.id, byName: ctx.user.name, at: at.toISOString() };
  await query(`update video_visit set status = 'ended', started_at = $2, ended_at = $3, ended_by = $4, host_id = coalesce(host_id, $4), people = $5, by_hand = $6 where id = $1`, [visit.id, start, end, ctx.user.id, JSON.stringify(people), JSON.stringify(row)]);
  await writeLog(visit, { kind: 'entered_by_hand', label: ctx.user.name, userId: ctx.user.id, detail: { start: row.start, minutes: row.minutes, phone: row.phone, people: people.map((p) => `${p.name} (${p.role})`) } });
  await auditAction(ctx, visit, 'entered_by_hand', `Phone visit entered manually: ${input.minutes} min`);
  return visitView(ctx, id);
}

// ----- host actions that are not live in the room -----
export async function setLock(ctx: Ctx, id: string, locked: boolean) {
  const { visit } = await hostVisit(ctx, id);
  await query(`update video_visit set locked = $2 where id = $1`, [visit.id, locked]);
  await writeLog(visit, { kind: locked ? 'locked' : 'unlocked', label: ctx.user.name, userId: ctx.user.id });
  await auditAction(ctx, visit, locked ? 'lock' : 'unlock', locked ? 'Visit locked: no one else can enter' : 'Visit unlocked');
  return { locked };
}
export async function setPasscode(ctx: Ctx, id: string, code: string | null) {
  const { visit } = await hostVisit(ctx, id);
  const clean = (code ?? '').trim();
  if (clean && !/^[A-Za-z0-9]{4,12}$/.test(clean)) throw badRequest('Use 4 to 12 letters or numbers for the passcode.');
  await query(`update video_visit set passcode_hash = $2 where id = $1`, [visit.id, clean ? hashPass(visit.id, clean) : null]);
  await writeLog(visit, { kind: clean ? 'passcode_set' : 'passcode_removed', label: ctx.user.name, userId: ctx.user.id });
  await auditAction(ctx, visit, 'passcode', clean ? 'Passcode set' : 'Passcode removed');
  return { hasPasscode: Boolean(clean) };
}
export async function hostVisit(ctx: Ctx, id: string) {
  const found = await staffVisit(ctx, id);
  if (!involved(found.slot.row, ctx.user.id) && !canManageOthers(ctx)) throw forbidden('Only the staff on this appointment can do this.');
  return found;
}

/** A single-use link for an interpreter, family member or supervisor. It shows no health information, and the invitation is logged. */
export async function guestLink(ctx: Ctx, id: string, roleLabel: string, contactId?: string | null) {
  const { visit } = await hostVisit(ctx, id);
  if (!visitSettings(ctx.agency).features.guests) throw conflict('Guest invitations are turned off for this agency.');
  if (visit.status === 'ended') throw conflict('This visit has ended.');
  const label = roleLabel.trim().slice(0, 60);
  if (!label) throw badRequest('Enter the guest’s role, for example “Interpreter”.');
  // A helper on file is asked for by name, so that the one visibility check decides (PORT-057).
  if (contactId) {
    const seen = await helperMay(ctx.agency.id, contactId, { scope: 'appointments' }, 'guest_link'); if (!seen || seen.memberId !== visit.member_id) throw notFound('Helper');
    await seen.keep(); if (!seen.decision.allow) throw badRequest(`${seen.name} cannot be invited. ${WHY[seen.decision.reason]}.`);
  }
  const value = token(18);
  await query(`insert into visit_guest_link (token, visit_id, agency_id, role_label, created_by, expires_at) values ($1,$2,$3,$4,$5,$6)`, [value, visit.id, visit.agency_id, label, ctx.user.id, new Date(now().getTime() + 24 * 3600_000)]);
  await writeLog(visit, { kind: 'guest_invited', label: ctx.user.name, userId: ctx.user.id, detail: { guest: label } });
  await auditAction(ctx, visit, 'guest_invite', `Guest link made for: ${label}`);
  return { url: joinUrl(visit.room, value), role: label };
}

/** Sends or resends the link by text or email. The agency's contact rules decide: the member's permission for the
 *  channel, safe-contact hours, opt-outs and a safety hold. If they forbid it, nothing is sent and the reason is given.
 *  The message has neutral wording and the random link only. */
export async function sendInvite(ctx: Ctx, id: string, channel: 'sms' | 'email') {
  const { visit } = await hostVisit(ctx, id);
  if (visit.status === 'ended') throw conflict('This visit has ended.');
  if (await isGroupVisit(visit)) return inviteGroup(ctx, visit, channel);
  if (!visit.member_id) throw badRequest('This appointment has no member to send the link to. Use a guest link instead.');
  await getRecord(ctx, 'member', visit.member_id);
  const url = joinUrl(visit.room);
  const answer = await sendToPerson({ agencyId: ctx.agency.id, userId: ctx.user.id, to: { memberId: visit.member_id }, channel, use: 'visit_invite', words: { en: `Your video visit link: ${url}`, es: `Su enlace para la visita por video: ${url}` }, subject: { en: 'Your video visit link', es: 'Su enlace para la visita por video' }, mail: inviteMail(ctx, url), about: { object: 'calendar_event', id: visit.event_id }, episodeId: visit.episode_id });
  if (!answer.sent) {
    await writeLog(visit, { kind: 'invite_refused', label: ctx.user.name, userId: ctx.user.id, detail: { channel, reasons: answer.reasons } });
    throw conflict(`The link was not sent by ${channel === 'sms' ? 'text' : 'email'}. ${answer.reasons[0] ?? ''}`);
  }
  await writeLog(visit, { kind: 'invite_sent', label: ctx.user.name, userId: ctx.user.id, detail: { channel, heldUntil: answer.at ? answer.at.toISOString() : null } });
  return { sent: true, heldUntil: answer.at, reasons: answer.waits ? [answer.waits] : [] };
}

const inviteMail = (ctx: Ctx, url: string) => ({
  en: mailIn('en', 'Your video visit', `Here is the link to your video visit with ${ctx.agency.name}. You don’t need to install anything.`, button('Join video visit', url, true), 'Please open it a few minutes before your visit, somewhere quiet and private.'),
  es: mailIn('es', 'Su visita por video', `Este es el enlace para su visita por video con ${ctx.agency.name}. No tiene que instalar nada.`, button('Entrar a la visita', url, true), 'Ábralo unos minutos antes de su visita, en un lugar tranquilo y privado.'),
});

/** The link to everybody on the roster, each by their own contact rules. Whoever it does not reach is named to staff with the reason, never to the group. */
async function inviteGroup(ctx: Ctx, visit: VisitRow, channel: 'sms' | 'email') {
  const [event] = await query<{ member_ids: unknown; roster: unknown }>(`select member_ids, roster from o_calendar_event where id = $1 and agency_id = $2`, [visit.event_id, ctx.agency.id]); const ids = membersOn({ ...event, member_id: visit.member_id });
  const people = await query<{ id: string; name: string }>(`select id, coalesce(preferred_name, first_name) || ' ' || last_name as name from o_member where agency_id = $1 and id = any($2::uuid[]) and deleted_at is null order by last_name`, [ctx.agency.id, ids]); if (!people.length) throw badRequest('No one is enrolled in this group.');
  const allowed = await visibleIds(ctx, 'member', ids); const url = joinUrl(visit.room); const missed: Array<{ name: string; reasons: string[] }> = []; let reached = 0; let heldUntil: Date | null = null;
  for (const m of people) {
    if (!allowed.has(m.id)) { missed.push({ name: 'A member your role can’t open', reasons: [] }); continue; }
    const answer = await sendToPerson({ agencyId: ctx.agency.id, userId: ctx.user.id, to: { memberId: m.id }, channel, use: 'visit_invite', words: { en: `Your video visit link: ${url}`, es: `Su enlace para la visita por video: ${url}` }, subject: { en: 'Your video visit link', es: 'Su enlace para la visita por video' }, mail: inviteMail(ctx, url), about: { object: 'calendar_event', id: visit.event_id } });
    if (answer.sent) { reached += 1; heldUntil = answer.at ?? heldUntil; } else missed.push({ name: m.name, reasons: answer.reasons });
  }
  await writeLog(visit, { kind: reached ? 'invite_sent' : 'invite_refused', label: ctx.user.name, userId: ctx.user.id, detail: { channel, reached, of: people.length } });
  return { sent: reached > 0, heldUntil, reached, of: people.length, missed, reasons: missed.map((m) => `${m.name}: ${m.reasons[0] ?? ''}`) };
}

export interface ChecksInput {
  identity?: { identifiers: string[] } | null;
  location?: { description: string; state: string; atHome?: boolean } | null;
  callback?: { phone: string; confirmed: boolean } | null;
  consent?: { note: string } | null;
}
/** The start-of-visit confirmations. Each is stored with who confirmed it and when, and written to the log. */
export async function saveChecks(ctx: Ctx, id: string, input: ChecksInput) {
  const { visit, slot } = await hostVisit(ctx, id);
  const settings = visitSettings(ctx.agency); const needed = identifiersFor(settings, slot.row.program_id);
  const stamp = { by: ctx.user.id, byName: ctx.user.name, at: now().toISOString() };
  if (input.identity) {
    const ticked = input.identity.identifiers.filter((x) => identifiersOn(settings, visit).includes(x));
    if (needed && ticked.length < needed) throw badRequest(`This ${slot.row.program_id && settings.identifiersByProgram[slot.row.program_id] !== undefined ? 'program' : 'agency'} requires ${needed} forms of identity verification. ${ticked.length} ${ticked.length === 1 ? 'is' : 'are'} checked.`);
    if (!ticked.length) throw badRequest('Select the checks you completed.');
    await query(`update video_visit set identity_check = $2 where id = $1`, [visit.id, JSON.stringify({ identifiers: ticked, ...stamp })]);
    await writeLog(visit, { kind: 'identity_confirmed', label: ctx.user.name, userId: ctx.user.id, detail: { identifiers: ticked } });
  }
  if (input.location) {
    // “At home” without an address means the one on file, as this person may read it.
    const home = input.location.atHome && !input.location.description.trim() && visit.member_id ? homeOnFile(await getRecord(ctx, 'member', visit.member_id).catch(() => null)) : null;
    const description = fits((home?.place ?? input.location.description).trim(), 300, 'description'); const state = (home?.state ?? input.location.state).trim().toUpperCase().slice(0, 2);
    if (!description || !/^[A-Z]{2}$/.test(state)) throw badRequest('Enter where the member is right now, and the state.');
    await query(`update video_visit set location_check = $2 where id = $1`, [visit.id, JSON.stringify({ description, state, atHome: input.location.atHome === true, ...stamp })]);
    await writeLog(visit, { kind: 'location_confirmed', label: ctx.user.name, userId: ctx.user.id, detail: { state, outsideCalifornia: state !== 'CA' } });
  }
  if (input.callback) {
    const phone = fits(input.callback.phone.trim(), 40, 'phone');
    if (!phone) throw badRequest('Enter the number to call if the visit drops.');
    await query(`update video_visit set callback_check = $2 where id = $1`, [visit.id, JSON.stringify({ phone, ...stamp })]);
    await writeLog(visit, { kind: 'callback_confirmed', label: ctx.user.name, userId: ctx.user.id });
  }
  if (input.consent) {
    const note = fits(input.consent.note.trim(), 500, 'note');
    if (!note) throw badRequest('Enter how consent was handled.');
    await query(`update video_visit set consent_check = $2 where id = $1`, [visit.id, JSON.stringify({ note, ...stamp })]);
    await writeLog(visit, { kind: 'consent_noted', label: ctx.user.name, userId: ctx.user.id, detail: { note } });
  }
  return visitView(ctx, id);
}

/** Video to phone or back. The consent for the new kind of visit is checked again by the screen, and the change is logged with the time. */
export async function setModality(ctx: Ctx, id: string, modality: 'video' | 'audio_only') {
  const { visit } = await hostVisit(ctx, id);
  if (visit.status === 'ended') throw conflict('This visit has ended.');
  if (visit.place !== 'video') throw badRequest('Only video visits can switch between video and phone.');
  if (visit.modality === modality) return visitView(ctx, id);
  await query(`update video_visit set modality = $2, consent_check = null, consent_ask_at = null where id = $1`, [visit.id, modality]);
  await writeLog(visit, { kind: 'modality_changed', label: ctx.user.name, userId: ctx.user.id, detail: { from: visit.modality, to: modality } });
  return visitView(ctx, id);
}

/** The fallback when a visit drops and does not come back: staff call the confirmed number, and that is logged. */
export async function logFallback(ctx: Ctx, id: string, input: { what: 'called_callback_number' | 'resent_link' | 'other'; note?: string | null }) {
  const { visit } = await hostVisit(ctx, id);
  await writeLog(visit, { kind: 'fallback', label: ctx.user.name, userId: ctx.user.id, detail: { what: input.what, note: fits((input.note ?? '').trim(), 500, 'note') || null } });
  return visitView(ctx, id);
}

/** The note draft starts by itself after a session, without holding anybody up. */
const draftLater = (visitId: string): void => inBackground(import('./scribe.js').then((m) => m.afterSession(visitId)).catch((e) => console.error('Note draft after a session:', e)));
/** The session's state on its appointment, so that the agency's own automations can react to it (member arrived, session open, ended, draft ready). A date of a series that is not yet an entry of its own is left alone. */
export async function markSession(visit: Pick<VisitRow, 'id' | 'agency_id' | 'event_id' | 'occurrence'>, state: 'member_arrived' | 'open' | 'ended' | 'draft_ready'): Promise<void> {
  if (visit.occurrence) return;
  const agency = await agencyOf(visit.agency_id); if (!agency) return;
  const { updateRecord } = await import('../../platform/engine.js'); const { systemCtxFor } = await import('../workflow/store.js');
  await updateRecord(systemCtxFor(agency), 'calendar_event', visit.event_id, { session_state: state }, { system: true }).catch((e) => logFailure('The session status wasn’t saved to the appointment')(e));
}

/** The appointment on the calendar follows the visit, so the day sheet, the calendar and the member's chart agree. */
async function moveAppointment(ctx: Ctx, visit: VisitRow, to: 'in_session' | 'completed' | 'no_show' | 'cancelled', why?: string): Promise<{ followUpTask: boolean }> {
  try {
    const { cancelEvent, changeStatus } = await import('../scheduling/actions.js');
    // The person holds this visit, which is the right that counts here; the calendar's own edit rules are for changing times and people.
    const as = { ...ctx, can: () => true } as Ctx;
    const row = await loadEventRow(ctx.agency.id, visit.event_id, true);
    if (!row || (to !== 'cancelled' ? row.status === to : row.status.startsWith('cancelled'))) return { followUpTask: false };
    const from = { in_session: ['scheduled', 'confirmed', 'checked_in'], completed: ['scheduled', 'confirmed', 'checked_in', 'in_session'], no_show: ['scheduled', 'confirmed'], cancelled: ['scheduled', 'confirmed', 'checked_in', 'in_session'] }[to];
    if (to === 'in_session' && !from.includes(row.status)) return { followUpTask: false };
    let id = visit.event_id; let occurrence: string | null = visit.occurrence || null;
    // One date of a repeating appointment becomes its own entry when its status changes; the visit goes with it.
    const settle = async (result: { event: Record<string, unknown> | null }) => {
      const made = result.event?.id ? String(result.event.id) : id;
      if (made !== id) { await query(`update video_visit set event_id = $2, occurrence = '' where id = $1`, [visit.id, made]); id = made; occurrence = null; }
      return result as Record<string, unknown>;
    };
    if (!from.includes(row.status)) await settle(await changeStatus(as, id, 'reopen', { occurrence }));
    if (to === 'cancelled') { await settle(await cancelEvent(as, id, { reason: 'other', note: why ?? null, cancelled_by: 'agency', occurrence, scope: 'this', notify: false })); return { followUpTask: false }; }
    const done = await settle(await changeStatus(as, id, { in_session: 'start', completed: 'complete', no_show: 'no_show' }[to], { occurrence }));
    return { followUpTask: Boolean(done.follow_up_task_id) };
  } catch (error) { console.error('Video visit: the appointment could not be updated', visit.id, error); return { followUpTask: false }; }
}

/**
 * Closes visits left open after their time: everyone has gone and the scheduled end is a quarter of an hour past.
 * It only closes the room. What happened is still the staff member's to record, and they are asked to.
 */
export async function closeFinishedVisits(at: Date = now(), occupied: (visitId: string) => boolean = () => false): Promise<number> {
  const open = await query<VisitRow>(`select * from video_visit where status = 'open'`);
  let closed = 0;
  for (const visit of open) await inAgency(visit.agency_id, async () => {
    try {
      if (occupied(visit.id)) return;
      const agency = await agencyOf(visit.agency_id);
      if (!agency) return;
      const slot = await slotOfVisit(agency, visit);
      if (at.getTime() < slot.end.getTime() + 15 * 60_000) return;
      const [last] = await query<{ at: Date | null }>(`select max(coalesce(left_at, last_seen_at)) as at from visit_seat where visit_id = $1`, [visit.id]);
      if (last?.at && at.getTime() - new Date(last.at).getTime() < 15 * 60_000) return;
      const ended = await query(`update video_visit set status = 'ended', ended_at = $2 where id = $1 and status = 'open' returning id`, [visit.id, last?.at ?? slot.end]);
      if (!ended.length) return;
      await query(`update visit_seat set state = 'left', left_at = coalesce(left_at, last_seen_at, $2) where visit_id = $1 and state in ('waiting', 'admitted')`, [visit.id, last?.at ?? slot.end]);
      await writeLog(visit, { kind: 'closed_automatically', label: 'System' }); await (await import('./share.js')).fileVisit(visit.id); await markSession(visit, 'ended'); draftLater(visit.id);
      closed += 1;
      if (visit.host_id && !visit.outcome) {
        const { notifyUsers } = await import('../scheduling/notify.js');
        await notifyUsers(visit.agency_id, [visit.host_id], { kind: 'visit', title: 'Video visit ended: set the outcome', body: slot.row.title, link: `/visits/${visit.id}` });
      }
    } catch (error) { console.error('Video visit could not be closed', visit.id, error); }
  });
  return closed;
}

/** One outcome, chosen by a person. It never creates a charge; a no-show or a failed visit can never be billed from here. */
export async function setOutcome(ctx: Ctx, id: string, input: { outcome: Outcome; note?: string | null }) {
  const { visit } = await hostVisit(ctx, id);
  if (!(input.outcome in OUTCOMES)) throw badRequest('Choose an outcome.');
  if (visit.outcome === input.outcome && (visit.outcome_note ?? '') === (input.note ?? '').trim()) return visitView(ctx, id);
  const note = fits((input.note ?? '').trim(), 1000, 'note') || null;
  if (visit.outcome && !note) throw badRequest('This visit already has an outcome. Enter why you’re changing it.');
  let without: Array<{ id: string }> = [];
  if (['completed', 'interrupted'].includes(input.outcome)) {
    const came = (await isGroupVisit(visit)) ? await (await import('./group.js')).groupPresent(visit) : null;
    const missing = (await consentMissing(ctx.agency, visit)).filter((m) => !m.waiting && (!came || came.has(m.id)));
    // A group is completed for whoever agreed. The others stay open on their own line, and have no note until their consent is on file (group.ts groupWithoutConsent).
    if (missing.length && came && missing.length < came.size) without = missing;
    else if (missing.length) throw new HttpError(409, 'telehealth_consent', `${missing.map((m) => m.name).join(', ')} ${missing.length === 1 ? 'has' : 'have'} not agreed to ${consentTypeOf(visit) === 'telehealth_audio' ? 'phone' : 'video'} visits. Record the spoken consent or send the form before you complete the visit.`);
  }
  await query(`update video_visit set outcome = $2, outcome_by = $3, outcome_at = $4, outcome_note = $5, status = 'ended', ended_at = coalesce(ended_at, $4), ended_by = coalesce(ended_by, $3) where id = $1`, [visit.id, input.outcome, ctx.user.id, now(), note]);
  await writeLog(visit, { kind: visit.outcome ? 'outcome_changed' : 'outcome_set', label: ctx.user.name, userId: ctx.user.id, detail: { outcome: input.outcome, ...(visit.outcome ? { was: visit.outcome } : {}), ...(without.length ? { withoutConsent: without.length } : {}), note } });
  await auditAction(ctx, visit, 'outcome', `Outcome: ${OUTCOMES[input.outcome]}`);
  const appointment = await moveAppointment(ctx, visit, { completed: 'completed', interrupted: 'completed', no_show: 'no_show', cancelled: 'cancelled', technical_failure: 'cancelled', abandoned: 'cancelled' }[input.outcome] as 'completed' | 'no_show' | 'cancelled', `Video visit: ${OUTCOMES[input.outcome].toLowerCase()}`);
  // A missed appointment already makes the calendar's own follow-up task; one task is enough.
  if (!appointment.followUpTask) await (await import('./care.js')).followUpAfterOutcome(ctx, visit, input.outcome);
  return visitView(ctx, id);
}

/** A correction is a new entry with a reason. Nothing already in the log changes. */
export async function correctLog(ctx: Ctx, id: string, input: { entryId: number; reason: string; correction: string }) {
  const { visit } = await hostVisit(ctx, id);
  const [entry] = await query<{ id: number }>(`select id from visit_log where id = $1 and visit_id = $2`, [input.entryId, visit.id]);
  if (!entry) throw notFound('Log entry');
  if (!input.reason.trim() || !input.correction.trim()) throw badRequest('Enter what’s wrong and why you’re correcting it.');
  await writeLog(visit, { kind: 'correction', label: ctx.user.name, userId: ctx.user.id, correctionOf: entry.id, detail: { correction: fits(input.correction.trim(), 1000, 'correction'), reason: fits(input.reason.trim(), 500, 'reason') } });
  return visitView(ctx, id);
}

/** Today's video visits this person may see, with who is waiting. The list a staff member watches between visits. */
export async function queue(ctx: Ctx) {
  const at = now(); const settings = visitSettings(ctx.agency);
  const from = new Date(at.getTime() - 12 * 3600_000); const to = new Date(at.getTime() + 18 * 3600_000);
  const { loadRows } = await import('../scheduling/events.js');
  const rows = (await loadRows(ctx.agency.id, from, to, {})).filter((r) => r.kind === 'appointment' && placeOf(r) !== 'in_person' && !CALLED_OFF.includes(r.status));
  const { instances } = await expandRows(ctx.agency.id, rows, from, to, ctx.agency.timezone);
  const out: Array<Record<string, unknown>> = []; const today = dayIn(ctx.agency.timezone, at);
  const names = new Map((await query<{ id: string; name: string }>(`select id, name from "user" where id = any($1::text[])`, [[...new Set(instances.map((i) => i.row.staff_id).filter(Boolean))]])).map((u) => [u.id, u.name]));
  for (const i of instances) {
    // Only appointments this person is on, or may open under the calendar's rules, are listed.
    if (!(await mayOpen(ctx, i.row))) continue;
    const occurrence = i.key && !i.exception ? i.key : '';
    const [visit] = await query<VisitRow>(`select * from video_visit where agency_id = $1 and event_id = $2 and occurrence = $3`, [ctx.agency.id, i.row.id, occurrence]);
    // Today's, and one from last night that is still going on.
    if (dayIn(ctx.agency.timezone, i.start) !== today && visit?.status !== 'open') continue;
    const seats = visit ? await seatsOf(visit.id) : [];
    const [member] = i.row.member_id && (await getRecord(ctx, 'member', i.row.member_id).then(() => true, () => false)) ? await query<{ first_name: string; last_name: string; preferred_name: string | null }>(`select first_name, last_name, preferred_name from o_member where id = $1 and agency_id = $2`, [i.row.member_id, ctx.agency.id]) : [];
    out.push({
      eventRef: occurrence ? `${i.row.id}_${occurrence}` : i.row.id, visitId: visit?.id ?? null, place: placeOf(i.row), title: i.row.title, start: i.start, end: i.end, mine: involved(i.row, ctx.user.id), staffName: names.get(String(i.row.staff_id)) ?? null,
      memberName: member ? `${member.preferred_name || member.first_name} ${member.last_name}` : null, status: visit?.status ?? 'not_started', /** The status of the appointment, as the calendar and the day sheet show it. */ appointment: { status: i.row.status, agency_status: i.row.agency_status ?? null, own: ownStatus(ctx.agency, i.row.agency_status) }, outcome: visit?.outcome ? OUTCOMES[visit.outcome] : null,
      waiting: seats.filter((s) => s.state === 'waiting').map((s) => ({ id: s.id, name: s.name, role: s.guest_role ?? s.role, since: s.joined_at })),
      inVisit: seats.filter((s) => s.state === 'admitted' && !s.left_at).length,
      window: windowOf(i.start, i.end, settings, at).state, joinFrom: new Date(i.start.getTime() - settings.joinButtonMinutes * 60_000),
    });
  }
  return { now: at, visits: out.sort((a, b) => (a.start as Date).getTime() - (b.start as Date).getTime()) };
}

// ----- used by the live room (hub.ts) -----
export const seatByTicket = async (ticket: string): Promise<{ seat: SeatRow; visit: VisitRow } | null> => {
  const [seat] = await query<SeatRow>(`select * from visit_seat where ticket = $1`, [ticket]);
  if (!seat) return null;
  const [visit] = await query<VisitRow>(`select * from video_visit where id = $1`, [seat.visit_id]);
  return visit ? { seat, visit } : null;
};
export const touchSeat = (id: string, patch: Partial<Pick<SeatRow, 'state' | 'how' | 'name' | 'role'>> & { admitted?: boolean; left?: boolean; removed?: boolean; back?: boolean }) =>
  query<SeatRow>(
    `update visit_seat set state = coalesce($2, state), how = coalesce($3, how), name = coalesce($4, name), role = coalesce($5, role), last_seen_at = $6,
       admitted_at = case when $7 then coalesce(admitted_at, $6) else admitted_at end, left_at = case when $8 then $6 when $10 then null else left_at end, removed_at = case when $9 then $6 else removed_at end
     where id = $1 returning *`,
    [id, patch.state ?? null, patch.how ?? null, patch.name ?? null, patch.role ?? null, now(), patch.admitted === true, patch.left === true, patch.removed === true, patch.back === true]).then((r) => r[0]!);
export const endVisit = async (visit: VisitRow, by: Pick<SeatRow, 'id' | 'name' | 'role' | 'user_id' | 'how' | 'device' | 'guest_role'>) => {
  await query(`update video_visit set status = 'ended', ended_at = $2, ended_by = $3 where id = $1 and status <> 'ended'`, [visit.id, now(), by.user_id]);
  await writeLog(visit, { kind: 'ended_for_everyone', seat: by });
  await (await import('./share.js')).fileVisit(visit.id); await markSession(visit, 'ended'); draftLater(visit.id);
};
export const refreshVisit = (id: string) => query<VisitRow>(`select * from video_visit where id = $1`, [id]).then((r) => r[0] ?? null);
export const agencyOf = (id: string) => query<AgencyRow>(`select * from agency where id = $1`, [id]).then((r) => r[0] ?? null);
