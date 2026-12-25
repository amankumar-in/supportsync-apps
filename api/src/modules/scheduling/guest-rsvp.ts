// An outside guest answers an invitation from the link in its email: Yes, No or Maybe, a note, and another time to propose,
// as in Google Calendar. No sign-in: the link carries a signature of this entry and this address, so it answers for that guest only.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { wroteHere } from '../crisis/door.js';
import { query } from '../../db/client.js';
import { enterAgency, enterTagsBy } from '../../db/scope.js';
import { env } from '../../env.js';
import { now } from '../../lib/clock.js';
import type { AgencyRow } from '../../lib/context.js';
import { badRequest, notFound, fits } from '../../lib/errors.js';
import { publicBaseUrl, titleOutside } from './access.js';
import { freshRow, TABLE, type EventRow } from './events.js';
import { eventLink, guestTitle, notifyUsers } from './notify.js';
import type { Attendee } from './event-rules.js';

const sign = (eventId: string, email: string) => createHmac('sha256', env.BETTER_AUTH_SECRET).update(`rsvp:${eventId}:${email.toLowerCase()}`).digest('base64url').slice(0, 32);
export const rsvpLink = (eventId: string, email: string) => `${publicBaseUrl()}/rsvp/${eventId}/${sign(eventId, email)}`;

const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

async function open(eventId: string, key: string): Promise<{ agency: AgencyRow; row: EventRow; guest: Attendee }> {
  if (!/^[0-9a-f-]{36}$/i.test(eventId) || !/^[A-Za-z0-9_-]{32}$/.test(key)) throw notFound('Invitation');
  enterTagsBy('own link');
  const [row] = await query<EventRow>(`select * from ${TABLE} where id = $1 and deleted_at is null`, [eventId]);
  const guest = row?.attendees?.find((a) => a.type === 'guest' && a.email && same(key, sign(row.id, a.email)));
  if (!row || !guest) throw notFound('Invitation');
  enterAgency(row.agency_id);
  const [agency] = await query<AgencyRow>(`select * from agency where id = $1`, [row.agency_id]);
  return { agency: agency!, row, guest };
}

function view(agency: AgencyRow, row: EventRow, guest: Attendee) {
  const cancelled = ['cancelled_by_member', 'cancelled_by_agency', 'rescheduled'].includes(row.status);
  return {
    agency: { name: agency.name, phone: agency.phone, branding: agency.branding ?? {} },
    // The same words as the invitation: an entry about a member never says who or why.
    title: guestTitle(agency, row), start: row.start_at.toISOString(), end: row.end_at.toISOString(), all_day: row.all_day === true, time_zone: row.time_zone || agency.timezone,
    repeats: Boolean(row.rrule), cancelled, over: !row.rrule && row.end_at.getTime() < now().getTime(),
    response: guest.rsvp ?? null, note: guest.rsvp_note ?? null, proposed_start: guest.proposed_start ?? null,
  };
}

export async function guestInvitation(eventId: string, key: string) {
  const { agency, row, guest } = await open(eventId, key);
  return view(agency, row, guest);
}

export async function answerInvitation(eventId: string, key: string, input: { response: 'yes' | 'no' | 'maybe'; note?: string | null; proposed_start?: string | null }) {
  const { agency, row, guest } = await open(eventId, key);
  wroteHere({ name: guest.name, email: guest.email, where: 'Answer to an invitation', link: { open: 'Open appointment', to: eventLink(row, agency.timezone) }, staffId: row.organizer_id ?? row.staff_id });
  const current = view(agency, row, guest);
  if (current.cancelled || current.over) throw badRequest('This invitation can no longer be answered.');
  const proposed = input.proposed_start ? new Date(input.proposed_start) : null;
  if (proposed && (Number.isNaN(proposed.getTime()) || proposed.getTime() < now().getTime())) throw badRequest('Choose a time that is still ahead.');
  const attendees = (row.attendees ?? []).map((a) => (a.email?.toLowerCase() !== guest.email!.toLowerCase() || a.type !== 'guest' ? a : {
    ...a, rsvp: input.response, rsvp_note: fits(input.note?.trim() ?? '', 500, 'note') || undefined, responded_at: now().toISOString(),
    proposed_start: proposed?.toISOString(), proposed_end: proposed ? new Date(proposed.getTime() + (row.end_at.getTime() - row.start_at.getTime())).toISOString() : undefined,
  }));
  await query(`update ${TABLE} set attendees = $3, updated_at = $4 where agency_id = $1 and id = $2`, [agency.id, row.id, JSON.stringify(attendees), now()]);
  const answer = proposed ? 'proposed another time for' : { yes: 'accepted', no: 'declined', maybe: 'might come to' }[input.response];
  await notifyUsers(agency.id, [row.organizer_id ?? row.staff_id ?? row.created_by], { title: `A guest ${answer} "${titleOutside(row)}"`, body: '', link: eventLink(row, agency.timezone) });
  const fresh = (await freshRow(agency.id, row.id))!;
  return view(agency, fresh, fresh.attendees!.find((a) => a.type === 'guest' && a.email?.toLowerCase() === guest.email!.toLowerCase())!);
}
