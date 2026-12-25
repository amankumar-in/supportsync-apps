// Joining a video visit by phone: the agency's number and a PIN of the visit (TELE-012, 032), and agreement to recording by keypad (TELE-078).
// Precedents: dial-in audio in Zoom for Healthcare and Doxy.me.
//
// Bringing a caller's voice into the visit is the work of the media service (MediaProvider.phoneBridge). Without one that can, no number or PIN is
// shown to anybody and a caller is told that phone audio is not connected. The direct connection between devices cannot do it.
import { randomInt } from 'node:crypto';
import { query, queryAs } from '../../db/client.js';
import { across, enterAgency } from '../../db/scope.js';
import type { AgencyRow, Ctx } from '../../lib/context.js';
import { now } from '../../lib/clock.js';
import { badRequest, conflict, fits } from '../../lib/errors.js';
import { fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { registerDdl } from '../../platform/ddl.js';
import { publicApiUrl } from '../messaging/service.js';
import { processorProblem, taggedProblem } from '../platform-console/processors.js';
import { unsafeAddress } from '../programs/safe-contact.js';
import { loadEventRow } from '../scheduling/events.js';
import { mediaProvider } from './media.js';
import { dialable, lineMode, placeTwilioCall } from './phone-line.js';
import { agencyOf, hostVisit, PHONE_DEVICE, phoneSeat, slotFor, tagsOfEvent, windowOf, writeLog, type SeatRow, type VisitRow } from './service.js';
import { visitSettings, type VisitSettings } from './settings.js';

registerDdl(`alter table video_visit add column if not exists dial_pin text`);

/** A telephone call goes through the phone service, so a visit about a sensitive service takes none unless that service keeps its data in California. */
const phoneBarred = async (agency: AgencyRow, visit: Pick<VisitRow, 'event_id'>) => Boolean(await taggedProblem(agency, 'texting', 'twilio', await tagsOfEvent(agency.id, visit.event_id)));

/** The number and PIN to show for a visit, or null when a phone cannot be brought into it. */
export async function dialInFor(agency: AgencyRow, visit: Pick<VisitRow, 'id' | 'event_id'> & { place?: string }): Promise<{ number: string; pin: string } | null> {
  const number = visitSettings(agency).phoneLine;
  if (!number || !mediaProvider().phoneBridge || visit.place === 'phone' || await phoneBarred(agency, visit)) return null;
  await query(`update video_visit set dial_pin = $3 where id = $1 and agency_id = $2 and dial_pin is null`, [visit.id, agency.id, String(randomInt(100_000, 1_000_000))]);
  const [row] = await query<{ dial_pin: string }>(`select dial_pin from video_visit where id = $1 and agency_id = $2`, [visit.id, agency.id]);
  return row ? { number, pin: row.dial_pin } : null;
}

const xml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const twiml = (body: string) => `<?xml version="1.0" encoding="UTF-8"?><Response>${body}</Response>`;
const say = (text: string, lang = 'en') => `<Say language="${lang === 'es' ? 'es-US' : 'en-US'}">${xml(text)}</Say>`;
const at = (step: string) => xml(`${publicApiUrl()}/api/public/visit-dial/${step}`);
const bye = (text: string) => twiml(`${say(text)}<Hangup/>`);

/** A caller reached the agency's number: ask for the PIN of the visit. */
export const answerCall = (): string => twiml(`<Gather numDigits="6" timeout="15" action="${at('pin')}" method="POST">${say('Enter the six digit number of your visit.')}</Gather>${say('No number was entered. Goodbye.')}`);

/** The visit of this PIN at the agency that owns the dialed number. Only while the link of the visit works too. */
async function visitFor(dialed: string, pin: string): Promise<{ agency: AgencyRow; visit: VisitRow } | null> {
  if (!/^\d{6}$/.test(pin)) return null;
  const digits = (v: string) => v.replace(/\D/g, '').slice(-10);
  const rows = await queryAs<{ id: string; agency_id: string }>('public', `select id, agency_id from video_visit where dial_pin = $1 and status <> 'ended'`, [pin]);
  for (const row of rows) {
    // Two agencies can have the same PIN on one day: the dialed number says whose it is, and only then the work goes on inside that agency.
    const agency = await across('public', () => agencyOf(row.agency_id)); if (!agency || digits(visitSettings(agency).phoneLine ?? '') !== digits(dialed)) continue;
    enterAgency(agency.id);
    // The same hours as for the link of the visit.
    const [visit] = await query<VisitRow>(`select * from video_visit where id = $1 and agency_id = $2`, [row.id, agency.id]); const event = visit && await loadEventRow(agency.id, visit.event_id); if (!event || event.deleted_at) continue;
    const settings = visitSettings(agency); const slot = await slotFor(agency, event, visit.occurrence || null, now(), settings); if (slot && windowOf(slot.start, slot.end, settings, now()).state === 'open' && !(await phoneBarred(agency, visit))) return { agency, visit };
  }
  return null;
}

/** Where the agency records, the approved notice is spoken and the caller answers by keypad. Then, or without recording, the call goes to the visit. */
function noticeOrVisit(settings: VisitSettings, visit: Pick<VisitRow, 'id'>, seatId: string): string {
  if (!settings.features.recording || !settings.consentApprovedBy || !settings.consentText.en.trim()) return toVisit(visit, seatId);
  return twiml(`<Gather numDigits="1" timeout="20" action="${at(`agree/${seatId}`)}" method="POST">${say(settings.consentText.en)}${say('Press 1 to agree to recording. Press 2 if you do not agree.')}</Gather><Redirect method="POST">${at(`agree/${seatId}`)}</Redirect>`);
}
const toVisit = (visit: Pick<VisitRow, 'id'>, seatId: string) => twiml(`${say('You are joining the visit. Please wait to be let in.')}${mediaProvider().phoneBridge!(visit, seatId, `${publicApiUrl()}/api/public/visit-dial/line/${seatId}`)}`);

/** The PIN was entered: the caller gets a place in the visit, shown as “Phone”, and waits like everybody else until the host lets them in. */
export async function pinEntered(dialed: string, pin: string): Promise<string> {
  if (!mediaProvider().phoneBridge) return bye('Phone audio is not connected for video visits. Use the link you were sent, or call your care team.');
  const found = await visitFor(dialed, pin);
  if (!found) return twiml(`<Gather numDigits="6" timeout="15" action="${at('pin')}" method="POST">${say('That number was not found. Enter it again.')}</Gather><Hangup/>`);
  if (found.visit.locked) return bye('This visit is locked. Call your care team.');
  const seat = await phoneSeat(found.visit, { name: 'Phone', guestRole: 'Audio only', state: 'waiting' });
  return noticeOrVisit(visitSettings(found.agency), found.visit, seat.id);
}

/** The seat of a caller, with its running visit. */
async function callerOf(seatId: string): Promise<{ agency: AgencyRow; visit: VisitRow; seat: SeatRow } | null> {
  if (!/^[0-9a-f-]{36}$/i.test(seatId)) return null;
  const [row] = await queryAs<{ agency_id: string }>('public', `select agency_id from visit_seat where id = $1 and device = $2`, [seatId, PHONE_DEVICE]); if (!row) return null;
  enterAgency(row.agency_id);
  const [seat] = await query<SeatRow>(`select * from visit_seat where id = $1 and agency_id = $2`, [seatId, row.agency_id]);
  const [visit] = await query<VisitRow>(`select * from video_visit where id = $1 and agency_id = $2 and status <> 'ended'`, [seat!.visit_id, row.agency_id]); const agency = await agencyOf(row.agency_id);
  return visit && agency && seat!.state !== 'removed' ? { agency, visit, seat: seat! } : null;
}

/** The keypad answer about recording. Anything but 1 is no, and it is written down either way. */
export async function phoneAgreed(seatId: string, digits: string): Promise<string> {
  const found = await callerOf(seatId); if (!found || !mediaProvider().phoneBridge) return bye('This visit has ended.');
  const agreed = digits === '1';
  await query(`update visit_seat set consent = $2 where id = $1`, [seatId, JSON.stringify({ recording: { agreed, at: now().toISOString(), how: 'keypad' } })]);
  await writeLog(found.visit, { kind: 'phone_consent', seat: found.seat, detail: { agreed, how: 'keypad' } });
  return toVisit(found.visit, seatId);
}

/** What the phone service says about the line into the visit: open, so the caller is there, or closed. */
export async function lineChanged(seatId: string, status: string): Promise<void> {
  const { phoneCame, phoneWent } = await import('./hub.js');
  if (status === 'in-progress' || status === 'answered') { const found = await callerOf(seatId); if (found) await phoneCame(found.agency, found.visit, found.seat); }
  else if (['completed', 'failed', 'busy', 'no-answer', 'canceled'].includes(status)) phoneWent(seatId);
}

// ---------- Calling somebody into the visit (TELE-032) ----------

/** The host calls an interpreter or a relative into a running visit. Whoever answers hears no name and joins only by pressing 1, so a voicemail never does. */
export async function callGuest(ctx: Ctx, id: string, input: { phone: string; role: string }): Promise<{ called: boolean; simulated: boolean }> {
  const { visit } = await hostVisit(ctx, id); const settings = visitSettings(ctx.agency);
  if (!settings.features.guests) throw conflict('Guest invitations are turned off for this agency.');
  if (visit.place !== 'video' || visit.status !== 'open') throw conflict('Join the visit first, then call the guest.');
  if (!mediaProvider().phoneBridge) throw badRequest('Phone audio is not connected for video visits.');
  if (await phoneBarred(ctx.agency, visit)) throw conflict('Phone calls are not available for this visit.');
  const mode = lineMode(settings.phoneLine); if (mode === 'off') throw badRequest('The agency phone line is not connected.');
  const from = dialable(settings.phoneLine!); if (!from) throw badRequest('The agency phone line number is not a complete US number.');
  const to = dialable(input.phone); if (!to) throw fieldError('phone', 'Enter a US phone number with its area code.');
  const unsafe = await unsafeAddress(ctx.agency.id, visit.member_id, to); if (unsafe) throw fieldError('phone', unsafe.problem);
  if (mode === 'live') { const problem = await processorProblem(ctx.agency, 'texting', 'twilio'); if (problem) throw badRequest(problem); }
  const role = fits(input.role.trim(), 60, 'role'); if (!role) throw fieldError('role', 'Role is required.');
  // The host asked for this person, so they do not wait in the waiting room.
  const seat = await phoneSeat(visit, { name: role, guestRole: 'Audio only', state: 'admitted' });
  if (mode === 'live') await placeTwilioCall(ctx.agency.id, { To: to, From: from, Timeout: '30', Twiml: twiml(`<Gather numDigits="1" timeout="15" action="${at(`guest/${seat.id}`)}" method="POST">${say('You are invited to join a visit by phone. Press 1 to join.')}</Gather>${say('Goodbye.')}`) });
  await writeLog(visit, { kind: 'guest_invited', label: ctx.user.name, userId: ctx.user.id, detail: { guest: role, by: 'phone', ...(mode === 'live' ? {} : { simulated: true }) } });
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'visit.guest_call', object: 'calendar_event', recordId: visit.event_id, recordLabel: 'Video visit', summary: mode === 'live' ? `Called a guest into the visit: ${role}` : `Simulated call to a guest: ${role}`, ip: ctx.ip, userAgent: ctx.userAgent });
  return { called: mode === 'live', simulated: mode !== 'live' };
}
/** The guest answered and pressed a key. */
export async function guestAnswered(seatId: string, digits: string): Promise<string> {
  const found = await callerOf(seatId); if (!found || digits !== '1' || !mediaProvider().phoneBridge) return bye('Goodbye.');
  return noticeOrVisit(visitSettings(found.agency), found.visit, seatId);
}
