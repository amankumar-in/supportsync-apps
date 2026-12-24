// Joining a video visit by phone: the agency's number and a PIN of the visit (TELE-012, 032), and agreement to recording by keypad (TELE-078).
// Precedents: dial-in audio in Zoom for Healthcare and Doxy.me.
//
// Bringing a caller's voice into the visit is the work of the media service (MediaProvider.phoneBridge). Without one that can, no number or PIN is
// shown to anybody and a caller is told that phone audio is not connected. The direct connection between devices cannot do it.
import { randomInt } from 'node:crypto';
import { query, queryAs } from '../../db/client.js';
import { across, enterAgency } from '../../db/scope.js';
import { dayIn } from '../../lib/agency-date.js';
import type { AgencyRow } from '../../lib/context.js';
import { now } from '../../lib/clock.js';
import { registerDdl } from '../../platform/ddl.js';
import { publicApiUrl } from '../messaging/service.js';
import { mediaProvider } from './media.js';
import { agencyOf, writeLog, type VisitRow } from './service.js';
import { visitSettings } from './settings.js';

registerDdl(`alter table video_visit add column if not exists dial_pin text`);

/** The number and PIN to show for a visit, or null when a phone cannot be brought into it. */
export async function dialInFor(agency: AgencyRow, visit: Pick<VisitRow, 'id'> & { place?: string }): Promise<{ number: string; pin: string } | null> {
  const number = visitSettings(agency).phoneLine;
  if (!number || !mediaProvider().phoneBridge || visit.place === 'phone') return null;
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

/** The visit of this PIN at the agency that owns the dialed number. Only today's visits that have not ended. */
async function visitFor(dialed: string, pin: string): Promise<{ agency: AgencyRow; visit: VisitRow } | null> {
  if (!/^\d{6}$/.test(pin)) return null;
  const digits = (v: string) => v.replace(/\D/g, '').slice(-10);
  const rows = await queryAs<{ id: string; agency_id: string }>('public', `select id, agency_id from video_visit where dial_pin = $1 and status <> 'ended'`, [pin]);
  for (const row of rows) {
    // Two agencies can have the same PIN on one day: the dialed number says whose it is, and only then the work goes on inside that agency.
    const agency = await across('public', () => agencyOf(row.agency_id)); if (!agency || digits(visitSettings(agency).phoneLine ?? '') !== digits(dialed)) continue;
    enterAgency(agency.id);
    const [visit] = await query<VisitRow & { day: string | null }>(`select v.*, agency_day(e.start_at, $3) as day from video_visit v join calendar_event e on e.id = v.event_id where v.id = $1 and v.agency_id = $2`, [row.id, agency.id, agency.timezone]);
    if (visit && (visit.status !== 'not_started' || String(visit.day).slice(0, 10) === dayIn(agency.timezone, now()))) return { agency, visit };
  }
  return null;
}

/** The PIN was entered. Where the agency records or drafts, the approved notice is spoken and the caller answers by keypad. */
export async function pinEntered(dialed: string, pin: string): Promise<string> {
  if (!mediaProvider().phoneBridge) return bye('Phone audio is not connected for video visits. Use the link you were sent, or call your care team.');
  const found = await visitFor(dialed, pin);
  if (!found) return twiml(`<Gather numDigits="6" timeout="15" action="${at('pin')}" method="POST">${say('That number was not found. Enter it again.')}</Gather><Hangup/>`);
  const settings = visitSettings(found.agency);
  await writeLog(found.visit, { kind: 'phone_joined', label: 'Phone', detail: { audioOnly: true } });
  if (!settings.features.recording || !settings.consentApprovedBy || !settings.consentText.en.trim()) return twiml(mediaProvider().phoneBridge!(found.visit));
  return twiml(`<Gather numDigits="1" timeout="20" action="${at(`agree/${found.visit.id}`)}" method="POST">${say(settings.consentText.en)}${say('Press 1 to agree to recording. Press 2 if you do not agree.')}</Gather><Redirect method="POST">${at(`agree/${found.visit.id}`)}</Redirect>`);
}

/** The keypad answer about recording. Anything but 1 is no, and it is written down either way. */
export async function phoneAgreed(visitId: string, digits: string): Promise<string> {
  if (!/^[0-9a-f-]{36}$/i.test(visitId) || !mediaProvider().phoneBridge) return bye('This call cannot be connected.');
  const [row] = await queryAs<{ agency_id: string }>('public', `select agency_id from video_visit where id = $1`, [visitId]); if (!row) return bye('This call cannot be connected.');
  enterAgency(row.agency_id);
  const [visit] = await query<VisitRow>(`select * from video_visit where id = $1 and agency_id = $2 and status <> 'ended'`, [visitId, row.agency_id]); if (!visit) return bye('This visit has ended.');
  await writeLog(visit, { kind: 'phone_consent', label: 'Phone', detail: { agreed: digits === '1', how: 'keypad' } });
  return twiml(mediaProvider().phoneBridge!(visit));
}
