// The member's side of the waitlist (PORT-141). A member asks to hear about an earlier time, and takes one that opens in one tap,
// signed in. Staff see the same entry on the Waitlist page and offer the time from there; scheduling books it (booking.ts).
// Precedent: MyChart "Fast Pass".
import { query } from '../../db/client.js';
import * as engine from '../../platform/engine.js';
import { now } from '../../lib/clock.js';
import { dayIn } from '../../lib/agency-date.js';
import { conflict, notFound } from '../../lib/errors.js';
import { ensureSchedulingTables } from '../scheduling/tables.js';
import { publicAcceptOffer, publicOffer } from '../scheduling/booking.js';
import { assertAllowed, logEvent, noPreview, portalCtx, type View } from './service.js';
import { appointmentFor } from './wired.js';

const who = (view: View) => portalCtx(view.agency, view.self ? 'Member (member website)' : `${view.actorName} (entered by proxy, member website)`, view.ip, view.member.id);
const note = (view: View, action: string, detail: Record<string, unknown>) => logEvent({ agencyId: view.agency.id, memberId: view.member.id, accountId: view.account?.id, actorKind: view.self ? 'member' : 'helper', actorName: view.actorName, action, detail });

/** Appointment types this member is waiting for an earlier time of. */
export async function waitingTypes(view: View): Promise<Set<string>> {
  const rows = await query<{ appointment_type_id: string }>(`select appointment_type_id from o_waitlist_entry where agency_id = $1 and member_id = $2 and deleted_at is null and status in ('waiting', 'offered') and appointment_type_id is not null`, [view.agency.id, view.member.id]);
  return new Set(rows.map((r) => r.appointment_type_id));
}

/** Times offered to the member that are still open. Offered to the member only: a slot says nothing about its Episode, so a helper is not shown one. */
export async function openOffers(view: View): Promise<Array<{ id: string; start: string; end: string; time_zone: string }>> {
  if (!view.self) return [];
  await ensureSchedulingTables();
  const rows = await query<{ id: string; token: string }>(`select id, token from calendar_slot_offer where agency_id = $1 and member_id = $2 and status = 'offered' and start_at > $3 order by start_at limit 5`, [view.agency.id, view.member.id, now()]);
  const out: Array<{ id: string; start: string; end: string; time_zone: string }> = [];
  for (const row of rows) {
    const offer = await publicOffer(row.token);
    if (offer.status === 'offered') out.push({ id: row.id, start: offer.start, end: offer.end, time_zone: offer.time_zone });
  }
  return out;
}

export async function takeOffer(view: View, id: string): Promise<{ taken: boolean }> {
  noPreview(view);
  await assertAllowed(view, { scope: 'appointments' }, 'appointments');
  if (!view.self) throw notFound('That time');
  const [row] = await query<{ token: string }>(`select token from calendar_slot_offer where agency_id = $1 and member_id = $2 and id = $3`, [view.agency.id, view.member.id, id]);
  if (!row) throw notFound('That time');
  const result = await publicAcceptOffer(row.token, view.ip);
  await note(view, 'waitlist_offer_answered', { offer: id, status: result.status });
  return { taken: result.status === 'accepted' };
}

/** Puts the member on the waitlist for a time before the appointment they have, or takes them off. */
export async function earlierTime(view: View, appointmentId: string, on: boolean): Promise<{ ok: true }> {
  noPreview(view);
  const { row } = await appointmentFor(view, appointmentId);
  if (!row.appointment_type_id || row.start_at <= now()) throw conflict('Call us to ask for an earlier time.');
  const open = await query<{ id: string }>(`select id from o_waitlist_entry where agency_id = $1 and member_id = $2 and appointment_type_id = $3 and deleted_at is null and status in ('waiting', 'offered')`, [view.agency.id, view.member.id, row.appointment_type_id]);
  if (on && !open.length) {
    await engine.createRecord(who(view), 'waitlist_entry', {
      member_id: view.member.id, appointment_type_id: row.appointment_type_id, preferred_staff: row.staff_id ? [row.staff_id] : [], latest_date: dayIn(view.agency.timezone, row.start_at), status: 'waiting',
      notes: 'Requested on the member website: an earlier time than the current appointment',
    }, { system: true });
  }
  if (!on) for (const entry of open) await engine.updateRecord(who(view), 'waitlist_entry', entry.id, { status: 'removed', removed_reason: 'The member left the waitlist on the member website.' }, { system: true });
  await note(view, on ? 'waitlist_joined' : 'waitlist_left', { event: row.id });
  return { ok: true };
}
