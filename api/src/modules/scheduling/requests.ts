// The appointment requests queue: times asked for on a booking page (held on the calendar as "requested") and appointments
// asked for in the member app. Staff accept, propose another time or decline. The requester is told in neutral words: the
// outcome, the time and how to reach the agency. The reason for a decline stays with staff.
import { assertMaySend } from '../workforce/trainee-grants.js';
import { timeOf } from '../../lib/agency-date.js';
import { holdersOf } from '../../platform/by-role.js';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { AgencyRow, Ctx } from '../../lib/context.js';
import { conflict, forbidden, notFound } from '../../lib/errors.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { createRecord, objectFor, picklistOptions, updateRecord, visibleIds } from '../../platform/engine.js';
import { memberReach } from '../members/contact-use.js';
import { bookingLanguage } from '../../lib/booking-language.js';
import { cancelEvent, changeStatus, createEvent, updateEvent } from './actions.js';
import { asInstance, loadEventRow, loadRows, presentAll, type EventRow, freshRow } from './events.js';
import { appointmentLink, bookerMail } from './appointment-mail.js';
import { buildIcs } from './ics.js';
import { formatWhen, messageMember, notifyUsers, toIcsEvent, eventLink, type MemberMessageResult } from './notify.js';
import { requestWords, type RequestOutcome } from './message-language.js';
import { queueOutbox } from './tables.js';
import { calledNameSql } from '../../platform/member-name.js';

interface Contact { first_name?: string; last_name?: string; email?: string; phone?: string }
interface RequestRow { id: string; member_id: string; reason: string | null; preferred: string | null; status: string; event_id: string | null; created_at: Date; asked_by: string | null; answer_note: string | null }

const contactOf = (row: EventRow): Contact | null => ((row.booking_answers as { contact?: Contact } | null)?.contact ?? null);
type Told = MemberMessageResult;

/** Tells the requester the outcome: a member by their own contact choices, anyone else by what they typed on the booking page. */
async function tell(agency: AgencyRow, row: EventRow, outcome: RequestOutcome): Promise<Told> {
  if (row.member_id) return messageMember(agency, row, row.member_id, outcome, outcome === 'request_declined' ? {} : { notAfter: row.start_at });
  const contact = contactOf(row);
  const answers = (row.booking_answers ?? {}) as { ok_text?: boolean; language?: string };
  const language = bookingLanguage(answers.language) ?? 'en';
  const channel = contact?.email ? 'email' as const : contact?.phone && answers.ok_text ? 'sms' as const : null;
  if (!channel) return { queued: false, reason: contact?.phone ? 'no_permission' : 'no_contact_details' };
  const words = requestWords(outcome, language, agency.name, formatWhen(row.start_at, row.time_zone || agency.timezone, false, language), appointmentLink(row));
  const made = channel === 'email' ? await bookerMail(agency, row, outcome === 'request_accepted' ? 'accepted' : outcome === 'request_proposed' ? 'proposed' : 'declined', { name: contact!.first_name, lang: language === 'es' ? 'es' : 'en', zone: (row.booking_answers as { time_zone?: string | null } | null)?.time_zone || row.time_zone || agency.timezone }) : null;
  const ics = outcome === 'request_accepted' && channel === 'email' ? buildIcs([toIcsEvent(row, agency.timezone, { title: language === 'es' ? `Cita con ${agency.name}` : `Appointment with ${agency.name}`, minimal: true })], { method: 'PUBLISH', now: now() }) : null;
  await queueOutbox({
    agencyId: agency.id, channel, to: channel === 'email' ? contact!.email! : contact!.phone!, eventId: row.id, kind: outcome, at: now(), language, subject: made ? made.subject : null,
    body: made ? made.mail : `${agency.name}: ${words.line}`,
    attachments: ics ? [{ filename: 'appointment.ics', content_type: 'text/calendar', content: ics }] : [],
  });
  return { queued: true, channel, send_after: null };
}

const assertStaff = (ctx: Ctx) => { if (!ctx.can('calendar_event.edit')) throw forbidden('Your role does not allow you to answer appointment requests.'); };

/** A request made in the member app. It waits in the queue; nothing is put on the calendar. */
export async function openRequest(ctx: Ctx, input: { member_id: string; reason: string | null; preferred: string | null; asked_by: string; tell: string | null }): Promise<string> {
  const saved = await createRecord(ctx, 'appointment_request', { member_id: input.member_id, reason: input.reason, preferred: input.preferred, asked_by: input.asked_by, status: 'open' }, { system: true });
  // With no care manager yet, the people who take in new members hear about it.
  const tellIds = input.tell ? [input.tell] : (await holdersOf(ctx.agency.id, 'intake_coordinator')).map((m) => m.user_id);
  if (tellIds.length) await notifyUsers(ctx.agency.id, tellIds, { kind: 'booking', title: 'Appointment request from the member website', body: input.preferred ? `Good days or times: ${input.preferred}`.slice(0, 200) : null, link: '/tasks?view=scheduling&list=booking' });
  return saved.id;
}

export async function listRequests(ctx: Ctx) {
  const at = now();
  const rows = await loadRows(ctx.agency.id, at, new Date(at.getTime() + 365 * 86_400_000), { where: `t.status = 'requested'` });
  const shown = (await presentAll(ctx, rows.map((row) => asInstance(row)))).filter((e) => e.can_edit && e.access === 'details');
  const asked = ctx.can('appointment_request.view') ? await query<RequestRow & { member_name: string; phone: string | null; safe_phone: string | null; phone_no_calls: boolean | null; confidential_phone: boolean | null; safety_hold: boolean | null }>(
    `select r.id, r.member_id, r.reason, r.preferred, r.status, r.event_id, r.created_at, r.asked_by, r.answer_note, ${calledNameSql('m')} as member_name, m.phone, m.safe_phone, m.phone_no_calls, m.confidential_phone, m.safety_hold
       from o_appointment_request r join o_member m on m.id = r.member_id and m.deleted_at is null where r.agency_id = $1 and r.deleted_at is null and r.status in ('open', 'proposed') order by r.created_at`, [ctx.agency.id]) : [];
  const seen = await visibleMembers(ctx, asked.map((a) => a.member_id));
  // How to reach the person before deciding. A lead's number only for who may see leads; the engine decides which of them.
  // A number that the role may not see, or that nobody may call or put on paper, is said in words, never shown.
  const closed = async (object: string) => { const f = (await objectFor(ctx, object)).fieldMap.get('phone'); return !f || f.display === 'masked'; };
  const [memberClosed, leadClosed] = [asked.length ? await closed('member') : true, ctx.can('lead.view') ? await closed('lead') : true];
  const memberPhone = (m: (typeof asked)[number]) => (memberClosed ? (m.phone || m.safe_phone ? 'Restricted' : null) : m.safe_phone && m.safety_hold !== true ? m.safe_phone : m.phone_no_calls ? 'Do not call' : memberReach(m as unknown as Record<string, unknown>, 'print').phone ?? (m.phone ? 'Confidential number' : null));
  const booked = shown.filter((e) => !e.request_id);
  const leadIds = ctx.can('lead.view') ? [...await visibleIds(ctx, 'lead', booked.flatMap((e) => (e.lead_id ? [String(e.lead_id)] : [])))] : [];
  const phones = new Map((leadIds.length ? await query<{ id: string; phone: string | null }>(`select id, phone from o_lead where agency_id = $1 and id = any($2::uuid[])`, [ctx.agency.id, leadIds]) : []).map((l) => [l.id, leadClosed && l.phone ? 'Restricted' : l.phone]));
  const reach = (e: Record<string, unknown>) => [phones.get(String(e.lead_id)), ...((e.attendees as Array<{ type: string; email?: string }> | undefined) ?? []).filter((a) => a.type === 'guest').map((a) => a.email)].filter(Boolean).join(' · ') || null;
  const out = booked.map((e) => ({
    id: String(e.id), source: 'booking_page' as const, event: e, member_id: (e.member_id as string | null) ?? null, name: null as string | null, reason: null as string | null, preferred: null as string | null, answer_note: null as string | null,
    requested_at: e.created_at, proposed: Boolean(e.proposed_at), contact: reach(e),
  }));
  for (const a of asked.filter((x) => seen.has(x.member_id))) {
    const event = shown.find((e) => e.id === a.event_id) ?? null;
    out.push({ id: a.id, source: 'member_app' as never, event: event as never, member_id: a.member_id, name: a.member_name, reason: a.reason, preferred: a.preferred, answer_note: a.answer_note, requested_at: a.created_at.toISOString(), proposed: a.status === 'proposed', contact: memberPhone(a) });
  }
  return { requests: out.sort((a, b) => Number(a.proposed) - Number(b.proposed) || timeOf(a.requested_at) - timeOf(b.requested_at)) };
}
async function visibleMembers(ctx: Ctx, ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set();
  return visibleIds(ctx, 'member', [...new Set(ids)]);
}

async function find(ctx: Ctx, id: string): Promise<{ event: EventRow | null; request: RequestRow | null }> {
  const [request] = await query<RequestRow>(`select * from o_appointment_request where agency_id = $1 and id = $2 and deleted_at is null`, [ctx.agency.id, id]);
  if (request) {
    if (!(await visibleMembers(ctx, [request.member_id])).size) throw notFound('Appointment request');
    if (!['open', 'proposed'].includes(request.status)) throw conflict('This request was already answered.');
    const event = request.event_id ? await loadEventRow(ctx.agency.id, request.event_id) : null;
    return { event: event?.status === 'requested' ? event : null, request };
  }
  const event = await loadEventRow(ctx.agency.id, id);
  if (!event) throw notFound('Appointment request');
  if (event.status !== 'requested') throw conflict('This request was already answered.');
  const [linked] = event.request_id ? await query<RequestRow>(`select * from o_appointment_request where agency_id = $1 and id = $2 and deleted_at is null`, [ctx.agency.id, event.request_id]) : [];
  return { event, request: linked ?? null };
}
const close = (ctx: Ctx, request: RequestRow | null, patch: Record<string, unknown>) =>
  request ? updateRecord(ctx, 'appointment_request', request.id, { answered_by: ctx.user.id, answered_at: now().toISOString(), ...patch }, { system: true }) : Promise.resolve(null);

export interface TimeInput { start_at?: string; end_at?: string; staff_id?: string; appointment_type_id?: string; location_type?: string; site_id?: string; override_reason?: string }
const eventOf = async (ctx: Ctx, id: string) => (await presentAll(ctx, [asInstance((await freshRow(ctx.agency.id, id))!)]))[0] ?? null;

/** Puts a time on the calendar for the request: moves the held one, or books a new one for a member-app request. */
async function hold(ctx: Ctx, found: Awaited<ReturnType<typeof find>>, i: TimeInput, status: 'requested' | 'scheduled'): Promise<string> {
  const { override_reason, ...time } = i;
  const options = { override_reason: override_reason ?? null, notify: false };
  if (found.event) {
    const length = found.event.end_at.getTime() - found.event.start_at.getTime();
    if (time.start_at) {
      const patch = { ...time, end_at: time.end_at ?? new Date(new Date(time.start_at).getTime() + length).toISOString() };
      await updateEvent(ctx, found.event.id, patch, options);
    }
    if (status === 'scheduled') await changeStatus(ctx, found.event.id, 'approve');
    return found.event.id;
  }
  if (!time.start_at) throw fieldError('start_at', 'Start time is required.');
  const made = await createEvent(ctx, { kind: 'appointment', member_id: found.request!.member_id, ...time, status }, { ...options, links: { request_id: found.request!.id } });
  return String(made.event!.id);
}

/** The answer goes to the person who asked, so a trainee's goes through their supervisor. */
async function answeredBySupervisor(ctx: Ctx, found: Awaited<ReturnType<typeof find>>): Promise<void> {
  if (found.request) await assertMaySend(ctx, 'appointment_request', found.request.id); else if (found.event) await assertMaySend(ctx, 'calendar_event', found.event.id);
}

export async function acceptRequest(ctx: Ctx, id: string, i: TimeInput) {
  assertStaff(ctx);
  const found = await find(ctx, id); await answeredBySupervisor(ctx, found);
  if (found.event && found.event.start_at <= now() && !i.start_at) throw fieldError('start_at', 'The requested time has passed. Choose another time.');
  const eventId = await hold(ctx, found, i, 'scheduled');
  await updateRecord(ctx, 'calendar_event', eventId, { proposed_at: null, proposed_by: null }, { system: true });
  await close(ctx, found.request, { status: 'booked', event_id: eventId });
  const told = await tell(ctx.agency, (await freshRow(ctx.agency.id, eventId))!, 'request_accepted');
  return { event: await eventOf(ctx, eventId), told };
}

export async function proposeTime(ctx: Ctx, id: string, i: TimeInput & { start_at: string }) {
  assertStaff(ctx);
  if (new Date(i.start_at) <= now()) throw fieldError('start_at', 'Choose a time in the future.');
  const found = await find(ctx, id); await answeredBySupervisor(ctx, found);
  const eventId = await hold(ctx, found, i, 'requested');
  await updateRecord(ctx, 'calendar_event', eventId, { proposed_at: now().toISOString(), proposed_by: ctx.user.id }, { system: true, reason: 'Proposed another time to the requester' });
  await close(ctx, found.request, { status: 'proposed', event_id: eventId, answer_note: null });
  const told = await tell(ctx.agency, (await freshRow(ctx.agency.id, eventId))!, 'request_proposed');
  return { event: await eventOf(ctx, eventId), told };
}

export async function declineRequest(ctx: Ctx, id: string, i: { reason: string; note?: string }) {
  assertStaff(ctx);
  const found = await find(ctx, id); await answeredBySupervisor(ctx, found);
  let told: Told;
  if (found.event) {
    await cancelEvent(ctx, found.event.id, { reason: 'booking_request_declined', note: i.note ?? null, cancelled_by: 'agency', notify: false });
    await updateRecord(ctx, 'calendar_event', found.event.id, { decline_reason: i.reason, proposed_at: null, proposed_by: null }, { system: true });
    told = await tell(ctx.agency, (await freshRow(ctx.agency.id, found.event.id))!, 'request_declined');
  } else {
    // Nothing is on the calendar for this request, so the message carries no time.
    const blank = { id: null, member_id: found.request!.member_id, start_at: now(), end_at: now(), all_day: false, confirm_token: null, location_type: null, address: null } as unknown as EventRow;
    told = await tell(ctx.agency, blank, 'request_declined');
  }
  await close(ctx, found.request, { status: 'declined', decline_reason: i.reason, answer_note: i.note ?? null });
  return { declined: true, told };
}

/** The requester answers a proposed time, from their link or the member app. A refused time goes back to the queue. */
export async function answerProposal(ctx: Ctx, row: EventRow, accept: boolean, via: string): Promise<void> {
  if (row.status !== 'requested' || !row.proposed_at) throw conflict('This time can no longer be answered here. Please call us.');
  if (row.start_at <= now()) throw conflict('This time has passed. Please call us.');
  const at = now().toISOString();
  const [request] = row.request_id ? await query<RequestRow>(`select * from o_appointment_request where agency_id = $1 and id = $2`, [row.agency_id, row.request_id]) : [];
  if (accept) {
    await updateRecord(ctx, 'calendar_event', row.id, { status: 'confirmed', show_as: 'busy', confirmation_status: 'confirmed', confirmed_at: at, confirmed_via: via, proposed_at: null, proposed_by: null }, { system: true, reason: 'The requester accepted the proposed time' });
    if (request) await updateRecord(ctx, 'appointment_request', request.id, { status: 'booked' }, { system: true });
  } else {
    await updateRecord(ctx, 'calendar_event', row.id, { status: 'cancelled_by_member', cancel_reason: 'member_request', cancelled_by_party: 'member', cancelled_at: at, late_cancel: false, proposed_at: null, proposed_by: null }, { system: true, reason: 'The requester declined the proposed time' });
    if (request) await updateRecord(ctx, 'appointment_request', request.id, { status: 'open', event_id: null, answer_note: `Declined ${formatWhen(row.start_at, ctx.agency.timezone).text}` }, { system: true });
  }
  await notifyUsers(row.agency_id, [row.proposed_by as string | null, row.staff_id], { kind: 'booking', title: accept ? 'Proposed time accepted' : 'Proposed time declined', body: `${row.title} · ${formatWhen(row.start_at, ctx.agency.timezone).text}`, link: accept || !request ? eventLink(row, ctx.agency.timezone) : '/tasks?view=scheduling&list=booking' });
}

/** A time booked or taken off the calendar by any other route keeps its request in step. */
export async function requestFollowsEvent(ctx: Ctx, event: { id: string; request_id?: unknown; status?: unknown; deleted_at?: unknown }): Promise<void> {
  if (!event.request_id) return;
  const status = ['scheduled', 'confirmed', 'checked_in', 'in_session', 'completed'].includes(String(event.status)) ? 'booked' : null;
  if (status) await query(`update o_appointment_request set status = 'booked', event_id = $3, updated_at = $4 where agency_id = $1 and id = $2 and status in ('open', 'proposed')`, [ctx.agency.id, event.request_id, event.id, now()]);
}

// ---------- Named actions ----------

const id = z.uuid('Request is required.').describe('The request, from list_appointment_requests.');
const when = z.iso.datetime({ offset: true, error: 'Start time is required.' });
const time = {
  end_at: z.iso.datetime({ offset: true }).optional().describe('End. Left out: the length of the appointment type, or of the time asked for.'),
  staff_id: z.string().max(80).optional().describe('Who sees the person. Left out: the staff member on the request, or the person answering.'),
  appointment_type_id: z.uuid().optional().describe('The appointment type.'),
  location_type: z.enum(['site', 'telehealth', 'phone', 'member_home', 'community', 'address']).optional().describe('Where it happens.'), site_id: z.uuid().optional().describe('The site.'),
  override_reason: z.string().trim().max(500).optional().describe('Why the time is used in spite of a scheduling warning. Asked for only when there is one.'),
};
defineAction({
  name: 'list_appointment_requests', title: 'List appointment requests', effect: 'read', permission: ['calendar_event.view'],
  description: 'Lists appointment requests from booking pages and the member website that still need an answer, and proposed times the requester has not answered yet.',
  input: z.object({}), run: (ctx) => listRequests(ctx),
});
defineAction({
  name: 'accept_appointment_request', title: 'Accept appointment request', effect: 'final', permission: ['calendar_event.edit'],
  description: 'Books the requested appointment and tells the requester. A booking page request already holds a time; a member website request needs start_at.',
  input: z.object({ id, start_at: when.optional().describe('Start. Required for a member website request.'), ...time }), run: (ctx, { id: requestId, ...i }) => acceptRequest(ctx, requestId, i),
});
defineAction({
  name: 'propose_appointment_time', title: 'Propose another time', effect: 'final', permission: ['calendar_event.edit'],
  description: 'Holds another time for a request and sends the requester a link to accept or decline it.',
  input: z.object({ id, start_at: when.describe('The start of the proposed time.'), ...time }), run: (ctx, { id: requestId, ...i }) => proposeTime(ctx, requestId, i),
});
defineAction({
  name: 'decline_appointment_request', title: 'Decline appointment request', effect: 'final', permission: ['calendar_event.edit'],
  description: 'Declines a request and tells the requester to call for another time. The reason is kept for staff and is never sent.',
  input: z.object({ id, reason: z.string({ error: 'Reason is required.' }).min(1, 'Reason is required.').max(80).describe('A value from the request decline reason list.'), note: z.string().trim().max(1000).optional().describe('A note for staff.') }),
  run: async (ctx, { id: requestId, ...i }) => {
    if (!(await picklistOptions(ctx.agency.id, 'appointment_request_decline')).some((o) => o.value === i.reason)) throw fieldError('reason', 'Choose a reason from the list.');
    return declineRequest(ctx, requestId, i);
  },
});
