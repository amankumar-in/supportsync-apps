// What the member app shows from other modules: appointments (scheduling), signature requests and documents
// (documents), forms and the care plan (clinical). Each part is shown only when the agency has that module, and
// every read and action passes the member app's own visibility check first. If a module's tables are not there,
// the part is reported as not available and the app hides it.
import { tr, type LText } from '../clinical/forms-eval.js';
import type { Ctx } from '../../lib/context.js';
import { dayIn } from '../../lib/agency-date.js';
import { isDvService } from '../programs/services-list.js';
import { query } from '../../db/client.js';
import { openTags } from '../../db/scope.js';
import { tagsSql } from '../../platform/sensitive.js';
import { now } from '../../lib/clock.js';
import { isUuid } from '../../lib/context.js';
import { badRequest, conflict, HttpError, fits } from '../../lib/errors.js';
import { updateRecord } from '../../platform/engine.js';
import { createDocument } from '../documents/files.js';
import { held, record } from '../documents/esign.js';
import { activeSigners, newToken, type SignerStatus } from '../documents/signing.js';
import { acceptedType, cleanName, keepBlob, readBlob, type Received } from '../documents/storage.js';
import { agencyHas } from '../platform-console/entitlements.js';
import { givenAloneSql } from '../documents/minor-rules.js';
import { startVisitConsent, visitConsentForm, type VisitConsent } from '../consents/portal.js';
import { publicAppointmentAction } from '../scheduling/booking.js';
import { expandRows, instanceId, loadEventRow, loadRows, parseInstanceId, type EventRow } from '../scheduling/events.js';
import { sensitiveEpisodes } from '../members/episode-privacy.js';
import { systemCtxFor } from '../workflow/store.js';
import { teamRole } from './team.js';
import { allowed, assertAllowed, episodeItem, episodeRules, displayName, followUp, logEvent, NEUTRAL, portalCtx, type View } from './service.js';

const neutral = () => new HttpError(403, 'nothing_to_show', NEUTRAL);
const has = (view: View, module: string) => agencyHas(view.agency, module);
const actor = (view: View) => (view.self ? 'member' as const : 'helper' as const);
const noPreview = (view: View) => { if (view.preview) throw badRequest('The preview is read-only.'); };
/** A module whose tables are missing or changed must never break the member's home screen. */
async function safely<T>(part: string, fallback: T, work: () => Promise<T>): Promise<T> {
  try { return await work(); }
  catch (error) { if (error instanceof HttpError) throw error; console.error(`Member website: ${part} is not available`, error); return fallback; }
}

async function staffNames(agencyId: string, ids: Array<string | null | undefined>): Promise<Map<string, { first: string; name: string; title: string | null }>> {
  const wanted = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  if (!wanted.length) return new Map();
  const rows = await query<{ id: string; name: string; title: string | null }>(`select u.id, u.name, m.title from "user" u left join staff_account m on m.user_id = u.id and m.agency_id = $1 where u.id = any($2::text[])`, [agencyId, wanted]);
  return new Map(rows.map((r) => [r.id, { first: r.name.split(' ')[0] ?? r.name, name: r.name, title: r.title }]));
}

// ---------- Appointments (scheduling module) ----------

export interface PortalAppointment {
  /** The address or video link is held back until the person shows again that it is them. */
  place_locked?: boolean;
  id: string; start: string; end: string; time_zone: string; with_name: string | null; with_role: string | null; kind_name: string | null;
  how: string | null; where: string | null; /** The agency’s preparation notes. */ prep?: string | null; /** A time staff proposed for the member's request, waiting for their answer. */ offered: boolean; /** The same visit can be booked again from here. */ again: boolean; /** An earlier time: not asked for, asked for, or not possible for this one. */ earlier: 'can' | 'waiting' | null; /** A video visit opens ten minutes before its start. */ join_soon: boolean; video_link: string | null; /** True when the visit runs in this product and can be joined from here. */ video_here: boolean; response: 'confirmed' | 'declined' | 'no_reply'; waiting_for_approval: boolean; past: boolean;
  can_confirm: boolean; can_ask: boolean; /** "I'm here": an in-person visit today, from an hour before it starts until it ends. */ can_check_in: boolean; arrived: boolean; /** The agency asks the member to get ready for this visit. */ prepare: boolean;
  /** A video or phone visit whose consent the member can sign now. */ sign_first: VisitConsent | null;
}

/** The member's own appointments, a group of a restricted program too: the entry itself names no member, so it is not opened with the member's records. Never for a helper. */
const own = <T>(view: View, run: () => Promise<T>): Promise<T> => (view.self ? openTags('own records', run) : run());
const consentFor = (how: unknown): VisitConsent | null => (how === 'video' || how === 'telehealth' ? 'telehealth_video' : how === 'phone' ? 'telehealth_audio' : null);

/** The address and the video link are shown only after the person showed recently that it is them (SCHD-225); signing in counts. */
export const withoutPlaces = (list: PortalAppointment[]): PortalAppointment[] => list.map((a) => (a.where || a.video_link || a.prep ? { ...a, where: null, video_link: null, prep: null, place_locked: true } : a));

export async function listAppointments(view: View): Promise<{ available: boolean; upcoming: PortalAppointment[]; past: PortalAppointment[] }> {
  if (!has(view, 'scheduling')) return { available: false, upcoming: [], past: [] };
  await assertAllowed(view, { scope: 'appointments' }, 'appointments');
  return safely<{ available: boolean; upcoming: PortalAppointment[]; past: PortalAppointment[] }>('appointments', { available: false, upcoming: [], past: [] }, async () => {
    const at = now();
    const from = new Date(at.getTime() - 60 * 86_400_000);
    const to = new Date(at.getTime() + 180 * 86_400_000);
    const rows = (await own(view, () => loadRows(view.agency.id, from, to, { memberIds: [view.member.id] }))).filter((r) => r.kind === 'appointment'
      // A domestic violence group is never shown to a helper, and the member sees only its time.
      && (view.self || !isDvService(r.group_service)));
    const { instances } = await expandRows(view.agency.id, rows, from, to, view.agency.timezone, { perSeriesLimit: 60 });
    const staff = await staffNames(view.agency.id, instances.map((i) => i.row.staff_id));
    const { officeAddress } = await import('../scheduling/appointment-mail.js');
    const offices = new Map<string, string | null>();
    for (const i of instances) if (i.row.location_type === 'site' && i.row.site_id && !offices.has(i.row.site_id)) offices.set(i.row.site_id, await officeAddress(view.agency.id, i.row));
    const roleOf = await teamRole(view);
    const typeIds = [...new Set(instances.map((i) => i.row.appointment_type_id).filter((id): id is string => Boolean(id)))];
    const types = typeIds.length ? await query<{ id: string; name: string; name_es: string | null; member_prep: string | null; member_prep_es: string | null }>(`select id, name, name_es, member_prep, member_prep_es from o_appointment_type where agency_id = $1 and id = any($2::uuid[])`, [view.agency.id, typeIds]) : [];
    const again = await (await import('./self-booking.js')).againFor(view);
    const prepareFrom = view.settings.prepare_days ?? 0;
    const typeName = new Map(types.map((t) => [t.id, (view.lang === 'es' && t.name_es?.trim()) || t.name]));
    const waiting = await (await import('./waitlist.js')).waitingTypes(view);
    const joinMinutes = (await import('../visits/settings.js')).visitSettings(view.agency).joinButtonMinutes;
    const rules = await episodeRules(view);
    const all = instances
      .filter((i) => !['cancelled_by_member', 'cancelled_by_agency', 'rescheduled'].includes(i.row.status) && rules.see('appointments', i.row.episode_id))
      .map((i): PortalAppointment => {
        const row = i.row;
        const person = row.staff_id ? staff.get(row.staff_id) : undefined;
        const past = i.end.getTime() < at.getTime();
        const oneOff = !row.rrule;
        const video = row.location_type === 'video' || row.location_type === 'telehealth';
        const group = inGroup(row, view.member.id);
        return {
          id: instanceId(i), start: i.start.toISOString(), end: i.end.toISOString(), time_zone: row.time_zone || view.agency.timezone,
          with_name: person?.first ?? null, with_role: roleOf(row.staff_id),
          // The kind of visit is shown to the member only. A helper sees "Appointment".
          kind_name: view.self && row.appointment_type_id && !isDvService(row.group_service) ? typeName.get(row.appointment_type_id) ?? null : null,
          ...prepFor(view, types.find((t) => t.id === row.appointment_type_id && !isDvService(row.group_service)) ?? null),
          how: row.location_type, where: isDvService(row.group_service) ? null : (row.address as string | null) || (row.location_type === 'site' ? offices.get(row.site_id!) ?? null : null), video_link: video && !past ? (row.telehealth_url as string | null) || null : null, video_here: video && !past && !row.telehealth_url && Boolean(row.telehealth_room),
          response: group ? 'no_reply' : row.confirmation_status === 'confirmed' || row.status === 'confirmed' ? 'confirmed' : row.confirmation_status === 'declined' ? 'declined' : 'no_reply',
          waiting_for_approval: !group && row.status === 'requested' && !row.proposed_at, past,
          offered: !past && !group && row.status === 'requested' && Boolean(row.proposed_at),
          can_confirm: !past && !group && oneOff && (row.status === 'scheduled' || (row.status === 'requested' && Boolean(row.proposed_at))), can_ask: !past,
          earlier: !past && !group && oneOff && row.appointment_type_id ? (waiting.has(row.appointment_type_id) ? 'waiting' : 'can') : null,
          again: past && !group && Boolean(row.appointment_type_id) && again.has(row.appointment_type_id!), join_soon: video && !past && at.getTime() < i.start.getTime() - joinMinutes * 60_000,
          prepare: !past && prepareFrom > 0 && i.start.getTime() - at.getTime() <= prepareFrom * 86_400_000, can_check_in: !group && arrivalOpen(row, i.start, i.end, at), arrived: !group && ['checked_in', 'in_session'].includes(row.status), sign_first: null,
        };
      });
    // Soonest first; past visits are read newest first below.
    all.sort((a, b) => a.start.localeCompare(b.start));
    const needed = new Map<VisitConsent, boolean>();
    for (const a of all) {
      const type = a.past ? null : consentFor(a.how);
      if (!type || !has(view, 'documents')) continue;
      if (!needed.has(type)) needed.set(type, Boolean(await visitConsentForm(view, type, view.lang === 'es' ? 'spanish' : 'english')));
      if (needed.get(type)) a.sign_first = type;
    }
    return { available: true, join_minutes: joinMinutes, upcoming: all.filter((a) => !a.past), past: all.filter((a) => a.past).reverse().slice(0, 20) };
  });
}

/** A seat on a group's list. Confirming, arriving and cancelling change the visit for everybody in it, so a person in a group asks instead. */
const onRoster = (row: EventRow, memberId: string) => Array.isArray(row.roster) && row.roster.some((e) => e.member_id === memberId && e.status === 'enrolled');
const inGroup = (row: EventRow, memberId: string) => Boolean(row.is_group) || onRoster(row, memberId);

export async function appointmentFor(view: View, id: string): Promise<{ row: EventRow; occurrence: string | null }> {
  if (!has(view, 'scheduling')) throw neutral();
  await assertAllowed(view, { scope: 'appointments' }, 'appointment');
  const { id: rowId, occurrence } = parseInstanceId(id);
  const row = isUuid(rowId) ? await own(view, () => loadEventRow(view.agency.id, rowId)) : null;
  const memberIds = Array.isArray(row?.member_ids) ? (row!.member_ids as string[]) : [];
  if (!row || row.kind !== 'appointment' || (row.member_id !== view.member.id && !memberIds.includes(view.member.id) && !onRoster(row, view.member.id))) throw neutral();
  if (!view.self && isDvService(row.group_service)) throw neutral();
  await assertAllowed(view, { scope: 'appointments', ...(await episodeItem(view, row.episode_id)) }, 'appointment');
  return { row, occurrence };
}
/** Joins the video visit for the member's own appointment, from the member app, with no second sign-in. A helper joins under their own name, shown as a helper. */
export async function joinVisit(view: View, id: string, userAgent?: string | null, askStaff = false) {
  noPreview(view);
  const { row } = await appointmentFor(view, id);
  const { portalJoin } = await import('../visits/service.js');
  const name = view.self ? `${String(view.member.preferred_name || view.member.first_name)} ${String(view.member.last_name)}` : view.actorName;
  const unsigned = await visitConsentForm(view, 'telehealth_video', view.lang === 'es' ? 'spanish' : 'english');
  if (unsigned && !askStaff) throw conflict('Read and sign the consent before you join, or choose to talk to staff first.');
  const seat = await own(view, () => portalJoin(view.agency, { eventRef: id, memberId: view.member.id, accountId: view.account!.id, name, guestRole: view.self ? null : 'Helper', language: view.lang, askedForStaff: Boolean(unsigned) }, userAgent));
  return { ...seat, room: row.telehealth_room as string };
}
const whenText = (view: View, at: Date) => new Intl.DateTimeFormat('en-US', { timeZone: view.agency.timezone, dateStyle: 'full', timeStyle: 'short' }).format(at);

/** "I'm here" is offered for an in-person visit that is still open, from an hour before its start until its end. The member app
 *  never asks for the device's location, so there is no arrival prompt by place. */
function arrivalOpen(row: EventRow, start: Date, end: Date, at: Date): boolean {
  return ['scheduled', 'confirmed'].includes(row.status) && !['telehealth', 'video', 'phone'].includes(String(row.location_type ?? '')) && at.getTime() >= start.getTime() - 60 * 60_000 && at.getTime() <= end.getTime();
}

/** The member says they have arrived. The visit is marked checked in with the time, and its staff are told at once. */
export async function arriveAtAppointment(view: View, id: string) {
  noPreview(view);
  const found = await appointmentFor(view, id); let { row } = found;
  if (inGroup(row, view.member.id)) throw conflict('Tell the group leader that you’re here.');
  const { dayRowId, readRow } = await import('../scheduling/actions.js');
  // A date of a repeating visit is that day alone: its times are read first, and it gets its own entry only when it can be checked in.
  const sys = systemCtxFor(view.agency);
  const day = row.rrule && found.occurrence ? await own(view, () => readRow(sys, row.id, found.occurrence)) : null;
  if (day?.own) row = day.row;
  if (['checked_in', 'in_session'].includes(row.status)) return { ok: true, message: 'We know you are here.' };
  if (!arrivalOpen(row, day?.start ?? row.start_at, day?.end ?? row.end_at, now())) throw conflict('You can tell us you are here from one hour before an in-person visit. Please tell the front desk.');
  if (row.rrule) { const rowId = await own(view, () => dayRowId(sys, `${row.id}_${found.occurrence}`)); row = (await own(view, () => loadEventRow(view.agency.id, rowId)))!; }
  // The same step the front desk and the check-in tablet take, so there is one state and staff are told the same way.
  const { changeStatus } = await import('../scheduling/actions.js');
  await changeStatus({ ...systemCtxFor(view.agency), ip: view.ip } as Ctx, row.id, 'check_in', { note: view.self ? 'The member said “I’m here” in the member website' : 'A helper marked the member as arrived on the member website' });
  await logEvent({ agencyId: view.agency.id, memberId: view.member.id, accountId: view.account?.id, actorKind: actor(view), actorName: view.actorName, action: 'appointment_arrived', detail: { event: row.id } });
  return { ok: true, message: 'Thank you. We know you are here.' };
}

/** With self-scheduling off, a member asks for an appointment and staff set the time: the request waits in the appointment requests queue, nothing is put on the calendar. */
export async function requestAppointment(view: View, input: { reason: string | null; when: string | null }) {
  noPreview(view);
  if (!has(view, 'scheduling')) throw neutral();
  await assertAllowed(view, { scope: 'appointments' }, 'appointment');
  const { openRequest: ask } = await import('../scheduling/requests.js');
  await ask(portalCtx(view.agency, view.self ? 'Member (member website)' : `${view.actorName} (entered by proxy, member website)`, view.ip, view.member.care_manager_id), {
    member_id: view.member.id, reason: fits(input.reason?.trim() ?? '', 500, 'reason') || null, preferred: fits(input.when?.trim() ?? '', 300, 'when') || null, asked_by: view.self ? 'The member' : `${view.actorName} (helper)`,
    tell: view.member.care_manager_id ?? view.member.backup_care_manager_id ?? null });
  await logEvent({ agencyId: view.agency.id, memberId: view.member.id, accountId: view.account?.id, actorKind: actor(view), actorName: view.actorName, action: 'appointment_requested', detail: {} });
  return { ok: true, message: 'Your care team will contact you to set a time.' };
}

/** Confirm writes "confirmed". Silence writes nothing, ever: "no reply" is never turned into an absence. */
export async function confirmAppointment(view: View, id: string) {
  noPreview(view);
  const { row } = await appointmentFor(view, id);
  if (inGroup(row, view.member.id)) throw conflict('You have a place in this group. If you cannot come, please call us.');
  if (row.rrule) throw conflict('This appointment repeats. Please call us to confirm it.');
  if (row.status === 'requested' && row.proposed_at) {
    const { answerProposal } = await import('../scheduling/requests.js');
    await answerProposal(portalCtx(view.agency, view.self ? 'Member (member website)' : `${view.actorName} (entered by proxy, member website)`, view.ip, row.staff_id ?? row.organizer_id ?? row.created_by), row, true, view.self ? 'member website' : 'member website (helper)');
    await logEvent({ agencyId: view.agency.id, memberId: view.member.id, accountId: view.account?.id, actorKind: actor(view), actorName: view.actorName, action: 'appointment_confirmed', detail: { event: row.id } });
    return { ok: true };
  }
  if (row.status === 'confirmed' || row.confirmation_status === 'confirmed') return { ok: true };
  if (row.status !== 'scheduled' || row.end_at.getTime() < now().getTime()) throw conflict('This appointment can no longer be confirmed here. Please call us.');
  const ctx = portalCtx(view.agency, view.self ? 'Member (member website)' : `${view.actorName} (entered by proxy, member website)`, view.ip, row.staff_id ?? row.organizer_id ?? row.created_by);
  // The calendar's own step, so that one place decides what confirming writes.
  const { changeStatus } = await import('../scheduling/actions.js');
  await changeStatus({ ...ctx, can: (p) => p === 'calendar_event.edit' }, row.id, 'confirm', { confirmed_via: view.self ? 'member website' : 'member website (helper)' });
  await logEvent({ agencyId: view.agency.id, memberId: view.member.id, accountId: view.account?.id, actorKind: actor(view), actorName: view.actorName, action: 'appointment_confirmed', detail: { event: row.id } });
  return { ok: true };
}

/** Cancel and "ask to change" never move anything by themselves, except a cancellation the booking page's own rules allow. */
export async function askAboutAppointment(view: View, id: string, ask: 'cancel' | 'change' | 'call' | 'ride' | 'interpreter', note: string | null) {
  noPreview(view);
  const { row, occurrence } = await appointmentFor(view, id);
  const start = occurrence ? null : row.start_at;
  // Nothing a person in a group asks changes the visit: staff take them off its list.
  const group = inGroup(row, view.member.id);
  if (!group && ask === 'cancel' && row.status === 'requested' && row.proposed_at) {
    const { answerProposal } = await import('../scheduling/requests.js');
    await answerProposal(portalCtx(view.agency, view.self ? 'Member (member website)' : `${view.actorName} (entered by proxy, member website)`, view.ip, row.staff_id ?? row.organizer_id ?? row.created_by), row, false, 'member website');
    return { ok: true, done: true, message: 'We will look for another time.' };
  }
  const when = start ? whenText(view, start) : `one visit in a repeating series (${occurrence})`;
  if (!group && ask === 'cancel' && !row.rrule && row.confirm_token && view.self) {
    try {
      await publicAppointmentAction(row.confirm_token, 'cancel', { reason: note ?? undefined }, view.ip);
      await logEvent({ agencyId: view.agency.id, memberId: view.member.id, accountId: view.account?.id, actorKind: 'member', actorName: view.actorName, action: 'appointment_cancelled', detail: { event: row.id } });
      return { ok: true, done: true, message: 'Your appointment is canceled.' };
    } catch (error) { if (!(error instanceof HttpError)) throw error; }
  }
  // A ride or an interpreter for this visit (PORT-219): one task per visit and need, which opens the appointment.
  if (ask === 'ride' || ask === 'interpreter') {
    await followUp(view, ask === 'ride' ? 'Arrange transportation for an appointment' : 'Arrange an interpreter for an appointment', `Appointment: ${when}.${note?.trim() ? `\nThey wrote: ${note.trim().slice(0, 1000)}` : ''}`, 'follow_up', `visit_help:${row.id}:${ask}${occurrence ? `:${occurrence}` : ''}`, null, null, note);
    await logEvent({ agencyId: view.agency.id, memberId: view.member.id, accountId: view.account?.id, actorKind: actor(view), actorName: view.actorName, action: `appointment_${ask}_requested`, detail: { event: row.id, occurrence } });
    return { ok: true, done: false, message: 'Your care team will contact you about it.' };
  }
  const subject = ask === 'cancel' ? 'Member website: asked to cancel an appointment' : ask === 'change' ? 'Member website: asked to change an appointment' : 'Member website: asked for a call about an appointment';
  await followUp(view, subject, `Appointment: ${when}${note?.trim() ? `\nTheir note: ${note.trim().slice(0, 1000)}` : ''}\nThe calendar wasn’t changed.`, ask === 'call' ? 'call' : 'follow_up', `visit_ask:${row.id}:${ask}${occurrence ? `:${occurrence}` : ''}`, null, null, note);
  await logEvent({ agencyId: view.agency.id, memberId: view.member.id, accountId: view.account?.id, actorKind: actor(view), actorName: view.actorName, action: `appointment_${ask}_requested`, detail: { event: row.id, occurrence } });
  return { ok: true, done: false, message: ask === 'call' ? 'We will call you.' : ask === 'change' ? 'Your care team will contact you to change it.' : 'Your care team will contact you about it.' };
}

// ---------- Documents to sign (documents module) ----------

interface SignerLine { wants_paper_at: Date | null; wait_days: number | null; not_before: Date | null; id: string; request_id: string; kind: string; member_id: string | null; contact_id: string | null; episode_id: string | null; position: number; status: SignerStatus; title: string; order_mode: 'sequential' | 'parallel'; expires_at: Date | null; staff_explain_needed: boolean }

async function signerLines(view: View): Promise<SignerLine[]> {
  const rows = await query<SignerLine>(
    `select s.id, s.request_id, s.kind, s.member_id, s.contact_id, s.position, s.status, s.staff_explain_needed, s.wants_paper_at, s.wait_days, s.not_before, r.episode_id, r.title, r.order_mode, r.expires_at
       from sig_signer s join o_signature_request r on r.id = s.request_id
      where s.agency_id = $1 and r.agency_id = $1 and r.deleted_at is null and r.status in ('sent','viewed','partly_signed') and r.member_id = $2 order by r.sent_at desc nulls last, s.position`, [view.agency.id, view.member.id]);
  const rules = await episodeRules(view);
  const byRequest = new Map<string, SignerLine[]>();
  for (const row of rows.filter((r) => rules.see('todos', r.episode_id))) byRequest.set(row.request_id, [...(byRequest.get(row.request_id) ?? []), row]);
  const mine: SignerLine[] = [];
  for (const lines of byRequest.values()) {
    const active = new Set(activeSigners(lines.map((l) => ({ id: l.id, position: l.position, status: l.status, held: held(l) })), lines[0]!.order_mode));
    for (const line of lines) {
      if (!active.has(line.id) || line.status === 'signed' || line.status === 'declined') continue;
      // Nobody signs in another person's place: a member sees their own line, a helper only the line that names them.
      if (view.viewer.kind === 'member' ? line.kind === 'member' && line.member_id === view.member.id : line.kind === 'helper' && line.contact_id === view.viewer.grant?.contact_id && view.viewer.contact?.may_sign === true) mine.push(line);
    }
  }
  return mine;
}

export async function listToSign(view: View) {
  if (!has(view, 'documents') || !allowed(view, { scope: 'todos' }).allow) return [];
  return safely('signing', [], async () => (await signerLines(view)).map((l) => ({ id: l.id, source: 'sign' as const, title: l.title, due_on: l.expires_at ? dayIn(view.agency.timezone, l.expires_at) : null, needs_staff: false, paper: Boolean(l.wants_paper_at) })));
}

/** Opens one request the member just started, such as taking a consent back. */
export async function openRequest(view: View, requestId: string) {
  const line = (await signerLines(view)).find((l) => l.request_id === requestId);
  if (!line) throw neutral();
  return openToSign(view, line.id);
}
/** "Read and sign" on a video or phone visit. */
export async function signVisitConsent(view: View, id: string) {
  noPreview(view);
  const { row } = await appointmentFor(view, id); const type = consentFor(row.location_type);
  if (!type) throw neutral();
  return openRequest(view, await startVisitConsent(view, type, view.lang === 'es' ? 'spanish' : 'english'));
}

/** Whether to offer the texting agreement to a member who has a phone, has not refused texts and has signed none yet (COMM-160). An offer only: care never waits on it. */
export async function offerTextAgreement(view: View): Promise<boolean> {
  const m = view.member;
  if (!view.self || view.preview || !m.phone || m.ok_text === false || m.unsafe_to_text === true) return false;
  const { agreementFacts } = await import('../messaging/agreements.js');
  if ((await agreementFacts(view.agency.id, { object: 'member', id: m.id, memberId: m.id }, 'sms', m.phone)).basis === 'written') return false;
  return Boolean(await (await import('../consents/portal.js')).visitConsentForm(view, 'text_messaging', view.lang === 'es' ? 'spanish' : 'english'));
}

/** "Choose what we may text you about": the agency's own texting agreement, signed on the member website. */
export async function signTextAgreement(view: View) {
  noPreview(view); if (!view.self) throw neutral();
  return openRequest(view, await startVisitConsent(view, 'text_messaging', view.lang === 'es' ? 'spanish' : 'english'));
}

/** Opens the signing screen for the signed-in signer. The signing module still runs every one of its own checks. */
export async function openToSign(view: View, signerId: string) {
  noPreview(view);
  if (!has(view, 'documents')) throw neutral();
  await assertAllowed(view, { scope: 'todos' }, 'sign');
  const line = isUuid(signerId) ? (await signerLines(view)).find((l) => l.id === signerId) : undefined;
  if (!line) throw neutral();
  // A consent or release signed here needs the member's password again for this document (FORM-202).
  if (view.viewer.kind === 'member' && view.account) await query(`update sig_signer s set identity_check = 'password', stepup_user = $3, identity_verified_at = null from o_signature_request r where s.id = $1 and s.agency_id = $2 and r.id = s.request_id and r.category in ('consent', 'release', 'to_sign') and s.identity_check not in ('access_code', 'phone_code', 'sso', 'id_check')`, [line.id, view.agency.id, view.account.user_id]);
  const { token, hash } = newToken();
  await query(`update sig_signer set token_hash = $2, token_expires_at = $3, in_person_host = null, visit_id = null, identity_attempts = 0, status = case when status = 'waiting' then 'sent' else status end where id = $1 and agency_id = $4`, [line.id, hash, new Date(now().getTime() + 30 * 60_000), view.agency.id]);
  // The certificate says how the person got to the document.
  await record(view.agency.id, line.request_id, line.id, 'portal_opened', { by_name: view.actorName, ip: view.ip });
  await logEvent({ agencyId: view.agency.id, memberId: view.member.id, accountId: view.account?.id, actorKind: actor(view), actorName: view.actorName, action: 'sign_opened', detail: { request: line.request_id, signer: line.id } });
  return { path: `/my/sign/${token}` };
}

/** The signer had asked for paper and now wants to sign on the screen after all. The paper task is closed with the choice. */
export async function signOnlineAgain(view: View, id: string) {
  noPreview(view);
  await assertAllowed(view, { scope: 'todos' }, 'sign');
  const line = (await signerLines(view)).find((l) => l.id === id);
  if (!line) throw neutral();
  await query(`update sig_signer set wants_paper_at = null where id = $1 and agency_id = $2`, [line.id, view.agency.id]);
  const { closeTask } = await import('../clinical/common.js');
  await closeTask(portalCtx(view.agency, view.self ? 'Member (member website)' : `${view.actorName} (entered by proxy, member website)`, view.ip), `sign_paper:${line.request_id}`);
  await logEvent({ agencyId: view.agency.id, memberId: view.member.id, accountId: view.account?.id, actorKind: actor(view), actorName: view.actorName, action: 'sign_online_again', detail: { request: line.request_id, signer: line.id } });
  return { ok: true };
}

// ---------- Forms to fill (clinical module) ----------

export async function listForms(view: View) {
  if (!has(view, 'clinical') || !allowed(view, { scope: 'todos' }).allow) return [];
  return safely('forms', [], async () => {
    const rules = await episodeRules(view);
    const rows = await query<{ id: string; episode_id: string | null; form_name: string; due_date: string | null; sensitive: boolean; titles: LText | null }>(
      `select id, episode_id, form_name, due_date::text as due_date, coalesce(sensitive, false) as sensitive,
        (select v.definition -> 'title' from o_form_version v where v.id = o_form_response.form_version_id and v.agency_id = o_form_response.agency_id) as titles
        from o_form_response where agency_id = $1 and member_id = $2 and deleted_at is null and status = 'draft' and fill_source = 'member' and coalesce(practice_mode, false) = false order by due_date nulls last, created_at`, [view.agency.id, view.member.id]);
    // A form marked restricted is the member's own: its title alone can say as much as the answers.
    return rows.filter((r) => (view.self || !r.sensitive) && rules.see('todos', r.episode_id)).map((r) => ({ id: r.id, source: 'form' as const, title: (view.lang === 'es' && tr(r.titles, 'es')) || r.form_name, due_on: r.due_date, can_open: true }));
  });
}

/** Opens one of the member's own waiting forms: a link for this sitting, to the same page a form link leads to. */
export async function openForm(view: View, id: string) {
  noPreview(view);
  const form = (await listForms(view)).find((f) => f.id === id);
  if (!form) throw neutral();
  const { token, hash } = newToken();
  await query(`update o_form_response set link_token_hash = $3, link_expires_at = $4, link_used_at = null where agency_id = $1 and id = $2 and status = 'draft'`, [view.agency.id, id, hash, new Date(now().getTime() + 2 * 3600_000)]);
  await logEvent({ agencyId: view.agency.id, memberId: view.member.id, accountId: view.account?.id, actorKind: actor(view), actorName: view.actorName, action: 'form_opened', detail: { form: id } });
  return { path: `/form/${token}` };
}

export async function callMeAboutForm(view: View, id: string) {
  noPreview(view);
  // Staff read the task, so it names the form as they know it.
  const form = (await listForms({ ...view, lang: 'en' })).find((f) => f.id === id);
  if (!form) throw neutral();
  await followUp(view, `Call the member about the form “${form.title}”`, 'The member asked for help with this form.', 'call', `form_help:${form.id}`);
  return { ok: true };
}

/** "Call me instead" on something to sign (PORT-082). The request stays open; a person calls. */
export async function callMeAboutSign(view: View, id: string) {
  noPreview(view);
  const item = (await listToSign(view)).find((s) => s.id === id);
  if (!item) throw neutral();
  await followUp(view, `Call the member about signing “${item.title}”`, 'The member asked for a call instead of signing on the website.', 'call', `portal_sign:${item.id}:call`);
  return { ok: true };
}

// ---------- My documents (documents module) ----------

interface DocRow { episodes: string[]; id: string; name: string; kind: string; mime: string; size: number; sha256: string; sensitive: boolean | null; /** Papers of a request that somebody else made, or a permission the member gave alone while under 18. */ others: boolean; document_date: string | null; created_at: Date; shared_at: Date | null; viewed_at: Date | null }

async function documentRows(view: View): Promise<DocRow[]> {
  // A consent the member gave alone keeps its paper from a helper, also when the consent itself is closed to them. The documents themselves stay as closed as before.
  const open = tagsSql('d'); const rows = await openTags('case privacy', () => query<DocRow>(
    `select d.id, d.name, d.kind, d.mime, d.size::int as size, d.sha256, d.sensitive, d.document_date::text as document_date, d.created_at, s.shared_at, s.viewed_at,
            (exists (select 1 from doc_link l join o_records_request q on q.agency_id = l.agency_id and q.id = l.record_id where l.agency_id = d.agency_id and l.document_id = d.id and l.object = 'records_request' and (q.requester <> 'representative' or q.contact_id is distinct from $3::uuid))
              or exists (select 1 from o_consent c where c.agency_id = d.agency_id and c.deleted_at is null and (c.document_id = d.id or c.signature_request_id in (select r.id from o_signature_request r where r.agency_id = d.agency_id and r.signed_document_id = d.id)) and ${givenAloneSql('c')})) as others,
            coalesce((select array_agg(l.record_id::text) from doc_link l where l.agency_id = d.agency_id and l.document_id = d.id and l.object = 'episode'), '{}') as episodes
       from o_document d left join portal_share s on s.agency_id = d.agency_id and s.kind = 'document' and s.ref_id = d.id and s.member_id = $2
      where d.agency_id = $1 and d.member_id = $2 and d.deleted_at is null and ${open} and (d.kind = 'signed' or s.id is not null) order by coalesce(s.shared_at, d.created_at) desc limit 200`, [view.agency.id, view.member.id, view.viewer.kind === 'helper' ? view.viewer.contact?.id ?? null : null]));
  const rules = await episodeRules(view);
  return rows.filter((d) => allowed(view, { scope: 'documents', sensitive: d.sensitive === true || d.others }).allow && rules.see('documents', ...d.episodes));
}

export async function listDocuments(view: View) {
  if (!has(view, 'documents')) return { available: false, documents: [] };
  await assertAllowed(view, { scope: 'documents' }, 'documents');
  return safely('documents', { available: false, documents: [] as Array<Record<string, unknown>> }, async () => ({
    available: true,
    // Newest first, by the day the document carries: the list had no order, and an old paper stood above this week's.
    documents: (await documentRows(view)).map((d) => ({ id: d.id, name: d.name, signed: d.kind === 'signed', date: String(d.document_date ?? dayIn(view.agency.timezone, d.created_at)).slice(0, 10), size: d.size, is_new: Boolean(d.shared_at) && !d.viewed_at, only_you: d.sensitive === true })).sort((a, b) => b.date.localeCompare(a.date)),
  }));
}

/** The agency's own preparation notes. A Spanish reader without a Spanish version gets the English one, marked. A helper gets none. */
const prepFor = (view: View, type: { member_prep: string | null; member_prep_es: string | null } | null) => {
  const es = view.lang === 'es' ? type?.member_prep_es?.trim() : null; const text = view.self ? es || type?.member_prep?.trim() || null : null;
  return { prep: text, prep_in_english: view.lang === 'es' && Boolean(text) && !es };
};

/** Only the member themself, and only the paper of a consent that their Consents page lists. */
async function ownConsentPaper(view: View, id: string): Promise<{ id: string; name: string; mime: string; sha256: string } | undefined> {
  if (!view.self) return undefined;
  const { myConsents } = await import('../consents/portal.js');
  if (!(await myConsents(view, view.lang === 'es' ? 'spanish' : 'english')).consents.some((c) => c.copy_id === id)) return undefined;
  const [doc] = await openTags('case privacy', () => query<{ id: string; name: string; mime: string; sha256: string }>(`select id, name, mime, sha256 from o_document where agency_id = $1 and id = $2 and deleted_at is null and sha256 is not null`, [view.agency.id, id]));
  return doc;
}

export async function downloadDocument(view: View, id: string): Promise<{ name: string; mime: string; data: Buffer }> {
  if (!has(view, 'documents') || !isUuid(id)) throw neutral();
  await assertAllowed(view, { scope: 'documents' }, 'document');
  // The paper of a consent the member signed is theirs, also when staff filed it and never shared it.
  const doc = (await documentRows(view)).find((d) => d.id === id) ?? await ownConsentPaper(view, id);
  if (!doc) {
    await logEvent({ agencyId: view.agency.id, memberId: view.member.id, accountId: view.account?.id, actorKind: actor(view), actorName: view.actorName, action: 'refused', detail: { what: 'document', id } });
    throw neutral();
  }
  const data = await readBlob(view.agency.id, doc.sha256);
  if (!view.preview) {
    await query(`update portal_share set viewed_at = coalesce(viewed_at, $4) where agency_id = $1 and member_id = $2 and kind = 'document' and ref_id = $3`, [view.agency.id, view.member.id, doc.id, now()]);
    await logEvent({ agencyId: view.agency.id, memberId: view.member.id, accountId: view.account?.id, actorKind: actor(view), actorName: view.actorName, action: 'document_downloaded', detail: { document: doc.id } });
  }
  return { name: doc.name, mime: doc.mime, data };
}

/** A file sent for an upload to-do. Checked like every other upload, fingerprinted, and filed as member reported. */
export async function storeUpload(view: View, fileName: string, received: Received, about: { /** The request it answers, in its own words. */ asked?: string | null; episodeId?: string | null } = {}): Promise<{ name: string; mime: string; size: number; sha256: string; document_id: string | null }> {
  const name = cleanName(fileName);
  const { mime } = await acceptedType(view.agency.id, name, received.head);
  const kept = await keepBlob(view.agency.id, received, mime, name);
  if (!kept.scan.clean) throw badRequest('This file did not pass the safety check, so it was not saved.');
  let documentId: string | null = null;
  const episodeId = about.episodeId ?? null;
  // A paper about a sensitive Episode is as private as the Episode.
  const sensitive = view.member.is_minor_consent || Boolean(episodeId && (await sensitiveEpisodes(view.agency.id, view.member.id)).has(episodeId));
  if (has(view, 'documents')) {
    try {
      // The document service answers with the new record, so this write may read back what it filed (and only that: nothing here is shown to the member).
      const doc = await createDocument(portalCtx(view.agency, view.self ? 'Member (member website)' : `${view.actorName} (entered by proxy, member website)`, view.ip, view.member.care_manager_id, ['document.view', 'member.view', 'phi.sensitive']), {
        name, sha256: kept.sha256, size: kept.size, mime, memberId: view.member.id, source: 'member_app', description: `Member reported - not verified. Sent in the member website by ${view.self ? 'the member' : `${view.actorName} (helper)`}.${about.asked ? ` Request: ${about.asked}` : ''}`,
        tags: ['member reported'], links: [{ object: 'member', recordId: view.member.id }, ...(about.episodeId ? [{ object: 'episode', recordId: about.episodeId }] : [])], sensitive,
      });
      documentId = doc.id;
    } catch (error) { console.error('Member website: the upload was kept but could not be filed as a document', error); }
  }
  return { name, mime, size: kept.size, sha256: kept.sha256, document_id: documentId };
}
export const readUpload = (agencyId: string, sha256: string) => readBlob(agencyId, sha256);

// ---------- Care plan and care team (clinical module) ----------

/** A stored value in the reader's words. A code never reaches a member's screen, and Spanish gets Spanish. */
const WORDS: Record<string, [string, string]> = {
  staff: ['Your care team', 'Su equipo de atención'], family: ['Family or helper', 'Familia o ayudante'], outside_provider: ['Outside provider', 'Profesional de otra oficina'],
  not_started: ['Not started', 'Sin empezar'], in_progress: ['In progress', 'En curso'], on_hold: ['On hold', 'En pausa'], met: ['Met', 'Logrado'], partly_met: ['Partly met', 'Logrado en parte'], not_met: ['Not met', 'No logrado'], discontinued: ['Stopped', 'Terminado'],
  planned: ['Planned', 'Planeado'], done: ['Done', 'Hecho'], cancelled: ['Canceled', 'Cancelado'],
  'Lead care manager': ['Lead care manager', 'Coordinación de atención, principal'], 'Care manager': ['Care manager', 'Coordinación de atención'], Supervisor: ['Supervisor', 'Supervisor'], Clinician: ['Clinician', 'Profesional clínico'], 'Primary care provider': ['Primary care provider', 'Atención primaria'],
  'Behavioral health provider': ['Behavioral health provider', 'Profesional de salud mental'], Psychiatrist: ['Psychiatrist', 'Psiquiatra'], Specialist: ['Specialist', 'Especialista'], 'Housing provider': ['Housing provider', 'Ayuda con vivienda'], 'Probation or parole contact': ['Probation or parole contact', 'Contacto de libertad condicional'],
  'Social worker': ['Social worker', 'Trabajo social'], 'Family supporter': ['Family supporter', 'Apoyo familiar'], Caregiver: ['Caregiver', 'Persona que le cuida'], Pharmacy: ['Pharmacy', 'Farmacia'], 'Health plan contact': ['Health plan contact', 'Contacto del plan de salud'], 'School contact': ['School contact', 'Contacto de la escuela'], Other: ['Other', 'Otro'],
};
const words = (value: string | null | undefined, lang: string) => (value ? WORDS[value]?.[lang === 'es' ? 1 : 0] ?? value.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()) : null);

/** Services whose very name says something a helper was not given. */
const PRIVATE_SERVICES = new Set(['substance_use_treatment', 'mental_health_services', 'domestic_violence_services', 'sobering_center']);

/** The referrals made for the member and where each one stands, in the four words a person needs (PORT-218). Only what was sent. */
async function referralsFor(view: View) {
  const rows = await query<{ id: string; episode_id: string | null; service: string; organization_name: string | null; sent_on: string; loop_status: string | null; closed_on: string | null; outcome: string | null }>(
    `select id, episode_id, service, organization_name, sent_on::text as sent_on, coalesce(loop_status, status) as loop_status, closed_on::text as closed_on, outcome from o_referral_out
      where agency_id = $1 and member_id = $2 and deleted_at is null and sent_on is not null order by sent_on desc, id limit 20`, [view.agency.id, view.member.id]);
  const rules = await episodeRules(view);
  return rows.filter((r) => rules.see('care_plan', r.episode_id) && (view.self || !PRIVATE_SERVICES.has(r.service))).map((r) => ({
    id: r.id, service: r.service, organization: r.organization_name, sent_on: r.sent_on,
    status: r.closed_on ? (r.outcome === 'connected' ? 'completed' : 'closed') : r.loop_status === 'accepted' || r.loop_status === 'declined' ? r.loop_status : 'sent',
  }));
}

/** The plan appears only after staff record that they shared its summary with the member. Referrals show whether or not it was. */
export async function carePlan(view: View) {
  if (!has(view, 'clinical')) return { available: false, shared: false };
  await assertAllowed(view, { scope: 'care_plan' }, 'care_plan');
  const referrals = await safely('referrals', [] as Awaited<ReturnType<typeof referralsFor>>, () => referralsFor(view));
  return { referrals, ...(await sharedPlan(view)) };
}

async function sharedPlan(view: View) {
  return safely('care plan', { available: false, shared: false } as Record<string, unknown>, async () => {
    const [plan] = await query<{ id: string; episode_id: string | null; summary: string | null; member_words: string | null; strengths: string | null; start_date: string | null; review_due: string | null; summary_shared_at: Date }>(
      `select id, episode_id, summary, member_words, strengths, start_date::text as start_date, review_due::text as review_due, summary_shared_at from o_care_plan
        where agency_id = $1 and member_id = $2 and deleted_at is null and status = 'active' and summary_shared_at is not null order by version desc nulls last, created_at desc limit 1`, [view.agency.id, view.member.id]);
    if (!plan || !(await episodeRules(view)).see('care_plan', plan.episode_id)) return { available: true, shared: false };
    const goals = await query<{ id: string; goal: string; member_words: string | null; status: string | null; target_date: string | null; progress_pct: number | null }>(
      `select id, goal, member_words, status, target_date::text as target_date, progress_pct::int as progress_pct from o_care_plan_goal where agency_id = $1 and care_plan_id = $2 and deleted_at is null and coalesce(withheld, false) = false order by position nulls last, created_at`, [view.agency.id, plan.id]);
    const actions = await query<{ id: string; goal_id: string; description: string; responsible_type: string | null; responsible_name: string | null; responsible_user_id: string | null; frequency: string | null; due_date: string | null; status: string | null }>(
      `select id, goal_id, description, responsible_type, responsible_name, responsible_user_id, frequency, due_date::text as due_date, status from o_care_plan_intervention where agency_id = $1 and care_plan_id = $2 and deleted_at is null order by position nulls last, created_at`, [view.agency.id, plan.id]);
    const staff = await staffNames(view.agency.id, actions.map((a) => a.responsible_user_id));
    const told = new Set((await query<{ source_key: string }>(`select source_key from o_task where agency_id = $1 and member_id = $2 and source_key like 'plan_step:%' and deleted_at is null and status not in ('done','cancelled')`, [view.agency.id, view.member.id])).map((r) => r.source_key));
    return {
      available: true, shared: true, shared_on: plan.summary_shared_at, summary: plan.summary, in_your_words: plan.member_words, strengths: plan.strengths, started_on: plan.start_date, review_due: plan.review_due,
      goals: goals.map((g) => ({
        id: g.id, goal: g.goal, in_your_words: g.member_words, status: words(g.status, view.lang), target_date: g.target_date, progress: g.progress_pct,
        actions: actions.filter((a) => a.goal_id === g.id).map((a) => ({ id: a.id, told: told.has(stepKey(a.id)), what: a.description, who: a.responsible_type === 'member' ? 'you' : (a.responsible_user_id ? staff.get(a.responsible_user_id)?.first : null) ?? a.responsible_name ?? words(a.responsible_type, view.lang), how_often: a.frequency, due: a.due_date, status: words(a.status, view.lang) })),
      })),
    };
  });
}

const stepKey = (id: string) => `plan_step:${id}:done`;

/** The member says a step of theirs is done. The care plan is not changed: staff confirm it first (PORT-169). */
export async function reportStepDone(view: View, id: string) {
  noPreview(view);
  const plan = await carePlan(view) as { goals?: Array<{ actions: Array<{ id: string; who: string | null; what: string; told: boolean }> }> };
  const step = plan.goals?.flatMap((g) => g.actions).find((a) => a.id === id && a.who === 'you');
  if (!step) throw neutral();
  if (step.told) return { ok: true };
  const task = await followUp(view, 'Confirm a care plan step the member reports as done', `Step: ${step.what}`, 'follow_up', stepKey(id));
  if (!task) throw conflict(view.lang === 'es' ? 'No pudimos enviarlo. Llame a su equipo de atención.' : 'We could not send this. Please call your care team.');
  await logEvent({ agencyId: view.agency.id, memberId: view.member.id, accountId: view.account?.id, actorKind: actor(view), actorName: view.actorName, action: 'plan_step_reported', detail: { step: id } });
  return { ok: true };
}

export async function careTeam(view: View) {
  // The main office number is always there for the member; a helper needs the care plan scope to see the team.
  const office = { name: view.agency.name, phone: view.agency.phone };
  if (!allowed(view, { scope: 'care_plan' }).allow) return { office: view.self ? office : null, people: [] };
  const people: Array<{ name: string; role: string | null; phone: string | null; lead: boolean }> = [];
  const staff = await staffNames(view.agency.id, [view.member.care_manager_id, view.member.backup_care_manager_id]);
  const lead = view.member.care_manager_id ? staff.get(view.member.care_manager_id) : undefined;
  if (lead) people.push({ name: lead.name, role: view.lang === 'es' ? 'Coordinación de atención' : 'Care manager', phone: view.agency.phone, lead: true });
  const backup = view.member.backup_care_manager_id ? staff.get(view.member.backup_care_manager_id) : undefined;
  if (backup && backup.name !== lead?.name) people.push({ name: backup.name, role: view.lang === 'es' ? 'Coordinación de atención, suplente' : 'Backup care manager', phone: view.agency.phone, lead: false });
  if (has(view, 'clinical')) {
    const extra = await safely('care team', [], () => query<{ name: string; role: string | null; phone: string | null; user_id: string | null; episode_id: string | null }>(
      `select name, role, phone, user_id, episode_id from o_care_team_member where agency_id = $1 and member_id = $2 and deleted_at is null and coalesce(active, true) and (end_date is null or end_date >= $3::date) order by is_primary desc nulls last, name limit 30`, [view.agency.id, view.member.id, view.today]));
    const rules = await episodeRules(view);
    for (const person of extra.filter((x) => rules.see('care_plan', x.episode_id))) {
      if (person.user_id && (person.user_id === view.member.care_manager_id || person.user_id === view.member.backup_care_manager_id)) continue;
      people.push({ name: person.name, role: words(person.role, view.lang), phone: person.phone ?? null, lead: false });
    }
  }
  return { office, people };
}

/** The name shown at the top of the home screen. */
export const homeHeader = (view: View) => ({ name: view.self ? displayName(view.member).split(' ')[0] : view.actorName.split(' ')[0], helping: view.self ? null : displayName(view.member) });
