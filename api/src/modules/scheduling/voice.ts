// Appointment reminders by voice call (SCHD-190, 203). Precedent: the automated reminder calls of Phreesia and athenaCommunicator: the call
// says nothing until a person presses 1, so an answering machine never hears whose it is or why.
//
// The call is carried by Twilio Voice, the same service as phone visits. Without its keys and a number the channel is hidden.
// Outside production a call is only simulated, unless a local stand-in of the service is named (TWILIO_VOICE_URL, used by tests).
import { randomUUID } from 'node:crypto';
import { query, queryAs } from '../../db/client.js';
import { enterAgency } from '../../db/scope.js';
import { env } from '../../env.js';
import { dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { AgencyRow } from '../../lib/context.js';
import { registerDdl } from '../../platform/ddl.js';
import { publicApiUrl } from '../messaging/service.js';
import { isOff } from '../messaging/notices.js';
import { beforeLeaving } from '../platform-console/outside.js';
import { dialable } from '../visits/phone-line.js';
import { CALL_FIELDS, numberToCall } from '../visits/call.js';
import { visitSettings } from '../visits/settings.js';
import { systemCtxFor } from '../workflow/store.js';
import { messagingSettings } from '../messaging/settings.js';
import type { EventRow } from './events.js';
import { formatWhen, loadMemberContact, messageLanguage, mostSensitive, quietUntil, type MemberContact } from './notify.js';

registerDdl(`create table if not exists voice_reminder (
  id uuid primary key, agency_id uuid not null references agency(id) on delete cascade, event_id uuid not null, member_id uuid not null,
  phone text not null, lang text not null, said text not null, status text not null, provider_id text, created_at timestamptz not null, heard_at timestamptz)`);

const keys = () => ({ sid: process.env.TWILIO_ACCOUNT_SID?.trim() || null, token: process.env.TWILIO_AUTH_TOKEN?.trim() || null });
const fromNumber = (agency: AgencyRow) => dialable(visitSettings(agency).phoneLine ?? '') ?? dialable(process.env.TWILIO_FROM ?? '');
const standIn = () => process.env.TWILIO_VOICE_URL?.trim() || null;
export const voiceMode = (agency: AgencyRow): 'live' | 'simulated' | 'off' => (!keys().sid || !keys().token || !fromNumber(agency) ? 'off' : env.NODE_ENV === 'production' || standIn() ? 'live' : 'simulated');

const xml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const twiml = (body: string) => `<?xml version="1.0" encoding="UTF-8"?><Response>${body}</Response>`;
const SAY = (lang: string, text: string) => `<Say language="${lang === 'es' ? 'es-US' : 'en-US'}">${xml(text)}</Say>`;

export type VoiceResult = { placed: true } | { placed: false; reason: 'not_connected' | 'quiet_hours' | 'no_permission' | 'call_only' | 'no_contact_details' | 'safe_contact' | 'failed' };

/** Rings the member about one appointment, where their choices and the agency's hours allow a call now. */
export async function callReminder(agency: AgencyRow, row: EventRow, memberId: string, start: Date): Promise<VoiceResult> {
  if (voiceMode(agency) === 'off') return { placed: false, reason: 'not_connected' };
  const contact = await loadMemberContact(agency.id, memberId);
  const [own] = await query<Record<string, unknown>>(`select id, ${CALL_FIELDS}, confidential_address, status, spoken_language, reminders_exempt, notices_off from o_member where agency_id = $1 and id = $2 and deleted_at is null`, [agency.id, memberId]);
  const member = contact && own ? { ...contact, ...own } as MemberContact & Record<string, unknown> : null;
  if (!member || member.reminders_exempt === true || member.status === 'deceased' || isOff(member.notices_off, 'appointment', 'sms')) return { placed: false, reason: 'no_permission' };
  // The most sensitive members and restricted cases are told by a person, who knows what may be said.
  if (mostSensitive(member) || (row.sensitive_tags as string[] | null | undefined)?.length) return { placed: false, reason: 'call_only' };
  const hours = messagingSettings(agency);
  const wait = quietUntil(member.quiet_start && member.quiet_end ? member : { quiet_start: hours.quietStart, quiet_end: hours.quietEnd }, now(), agency.timezone);
  if (wait) return { placed: false, reason: 'quiet_hours' };
  const call = await numberToCall(systemCtxFor(agency), member);
  if (!call.phone) return { placed: false, reason: call.why?.includes('No phone') ? 'no_contact_details' : 'safe_contact' };
  const to = dialable(call.phone); if (!to) return { placed: false, reason: 'no_contact_details' };
  const lang = messageLanguage((member.written_language ?? member.spoken_language) as string | null);
  const when = formatWhen(start, (row.time_zone as string | null) || agency.timezone, row.all_day === true, lang, false);
  const phone = agency.phone ? (lang === 'es' ? ` Para cambiarla, llámenos al ${agency.phone}.` : ` To change it, call us at ${agency.phone}.`) : '';
  const said = lang === 'es' ? `Le llama ${agency.name}. Tiene una cita el ${when.text}.${phone}` : `This is ${agency.name}. You have an appointment on ${when.text}.${phone}`;
  const id = randomUUID(); const mode = voiceMode(agency);
  await query(`insert into voice_reminder (id, agency_id, event_id, member_id, phone, lang, said, status, created_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [id, agency.id, row.id, memberId, to, lang, said, mode === 'live' ? 'placing' : 'simulated', now()]);
  if (mode === 'simulated') return { placed: true };
  try {
    await beforeLeaving(agency.id, 'call', { service: 'texting', provider: 'twilio' });
    const prompt = lang === 'es' ? 'Hola. Esta es una llamada de recordatorio. Oprima 1 para escucharla.' : 'Hello. This is a reminder call. Press 1 to hear it.';
    const form = new URLSearchParams({ To: to, From: fromNumber(agency)!, Twiml: twiml(`<Gather numDigits="1" timeout="10" action="${xml(`${publicApiUrl()}/api/public/voice-reminder/${id}/hear`)}" method="POST">${SAY(lang, prompt)}</Gather>`) });
    const { sid, token } = keys();
    const response = await fetch(`${standIn() ?? 'https://api.twilio.com'}/2010-04-01/Accounts/${encodeURIComponent(sid!)}/Calls.json`, { method: 'POST', headers: { authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString('base64')}`, 'content-type': 'application/x-www-form-urlencoded' }, body: form, signal: AbortSignal.timeout(15_000) });
    if (!response.ok) throw new Error(`The phone service answered ${response.status}.`);
    const data = (await response.json().catch(() => ({}))) as { sid?: string };
    await query(`update voice_reminder set status = 'rang', provider_id = $2 where id = $1`, [id, data.sid ?? null]);
    return { placed: true };
  } catch (e) {
    console.error('[voice] a reminder call was not placed', (e as Error).message);
    await query(`update voice_reminder set status = 'failed' where id = $1`, [id]);
    return { placed: false, reason: 'failed' };
  }
}

/** The person pressed a key: only 1 reads the reminder, and only within the hour of the call. */
export async function hearReminder(id: string, digits: string): Promise<string> {
  const hangUp = twiml('<Hangup/>');
  if (!/^[0-9a-f-]{36}$/i.test(id) || digits !== '1') return hangUp;
  const [found] = await queryAs<{ agency_id: string }>('public', `select agency_id from voice_reminder where id = $1`, [id]); if (!found) return hangUp;
  enterAgency(found.agency_id);
  const [row] = await query<{ lang: string; said: string }>(`update voice_reminder set status = 'heard', heard_at = $2 where id = $1 and status in ('rang', 'placing', 'heard') and created_at > $3 returning lang, said`, [id, now(), new Date(now().getTime() - 3_600_000)]);
  return row ? twiml(SAY(row.lang, row.said)) : hangUp;
}
