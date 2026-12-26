// Phone visits placed through the agency's own phone number (TELE-047). The service rings the staff member first; only when
// they press 1 does it ring the member, so a voicemail greeting on the staff side can never reach a member. The member sees
// the agency's number and never the staff member's own. Precedents: click-to-call in Spruce Health and Doximity Dialer.
//
// The call is carried by Twilio Voice. Without its keys and a line number nothing is placed and the screens say "Not connected".
// Outside production the call is only simulated, whatever keys are there.
import { randomUUID } from 'node:crypto';
import { query, queryAs } from '../../db/client.js';
import { enterAgency } from '../../db/scope.js';
import { env } from '../../env.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { agencyToday } from '../../lib/agency-date.js';
import { badRequest, conflict } from '../../lib/errors.js';
import { fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { registerDdl } from '../../platform/ddl.js';
import { publicApiUrl } from '../messaging/service.js';
import { safeContactProblem } from '../programs/safe-contact.js';
import { beforeLeaving } from '../platform-console/outside.js';
import { processorProblem, taggedProblem } from '../platform-console/processors.js';
import { CALL_FIELDS, numberToCall } from './call.js';
import { agencyOf, hostVisit, refreshVisit, startSession, visitView, writeLog, type VisitRow } from './service.js';
import { visitSettings } from './settings.js';

registerDdl(`create table if not exists visit_call (
  id uuid primary key, agency_id uuid not null references agency(id) on delete cascade, visit_id uuid not null references video_visit(id) on delete cascade,
  user_id text not null, user_name text not null, staff_phone text not null, member_phone text not null, provider_id text,
  status text not null default 'ringing', created_at timestamptz not null, answered_at timestamptz, ended_at timestamptz, seconds int)`);

const keys = () => ({ sid: process.env.TWILIO_ACCOUNT_SID?.trim() || null, token: process.env.TWILIO_AUTH_TOKEN?.trim() || null });
export const lineMode = (number: string | null): 'live' | 'simulated' | 'off' => (!number ? 'off' : env.NODE_ENV !== 'production' ? 'simulated' : keys().sid && keys().token ? 'live' : 'off');

/** "(805) 555-0100" and "805.555.0100" become +18055550100. Null when it is no complete US number. */
export const dialable = (value: string): string | null => { const d = value.replace(/\D/g, ''); const ten = d.length === 11 && d.startsWith('1') ? d.slice(1) : d; return ten.length === 10 && /^[2-9]/.test(ten) ? `+1${ten}` : null; };

export interface CallLine { status: string; at: string; by: string; seconds: number | null }
export async function lineView(ctx: Ctx, visit: VisitRow) {
  const number = visitSettings(ctx.agency).phoneLine;
  const calls = await query<{ status: string; created_at: Date; user_name: string; seconds: number | null }>(`select status, created_at, user_name, seconds from visit_call where visit_id = $1 and agency_id = $2 order by created_at`, [visit.id, ctx.agency.id]);
  const [mine] = await query<{ staff_phone: string }>(`select staff_phone from visit_call where agency_id = $1 and user_id = $2 order by created_at desc limit 1`, [ctx.agency.id, ctx.user.id]);
  return { mode: lineMode(number), number, myPhone: mine?.staff_phone ?? '', calls: calls.map((c): CallLine => ({ status: c.status, at: c.created_at.toISOString(), by: c.user_name, seconds: c.seconds })) };
}

const xml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const twiml = (body: string) => `<?xml version="1.0" encoding="UTF-8"?><Response>${body}</Response>`;
const base = (id: string) => `${publicApiUrl()}/api/public/visit-call/${id}`;

/** Asks the phone service for one call. Answers with the service's own number for it. */
export async function placeTwilioCall(agencyId: string, call: Record<string, string>): Promise<string> {
  await beforeLeaving(agencyId, 'call', { service: 'texting', provider: 'twilio' });
  const { sid, token } = keys(); let response: Response;
  try { response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid!)}/Calls.json`, { method: 'POST', headers: { authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString('base64')}`, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(call).toString(), signal: AbortSignal.timeout(20_000) }); }
  catch { throw conflict('The phone service could not be reached. No call was placed.'); }
  const data = (await response.json().catch(() => ({}))) as { sid?: string; message?: string };
  if (!response.ok) throw conflict(`The phone service did not place the call. ${data.message ?? ''}`.trim());
  return data.sid ?? '';
}
/** What is said to the staff member names no member and no agency. */
const ring = (agencyId: string, callId: string, from: string, staff: string): Promise<string> => placeTwilioCall(agencyId, { To: staff, From: from,
  Twiml: twiml(`<Gather numDigits="1" timeout="15" action="${xml(base(callId))}/connect" method="POST"><Say>This is your visit call. Press 1 to place it.</Say></Gather><Say>The call was not placed.</Say>`), StatusCallback: `${base(callId)}/status`, StatusCallbackEvent: 'completed' });

/** Rings one person and says a few words. Whoever calls this has decided that the number may be called; the words name nobody. */
export async function sayByPhone(agencyId: string, from: string, to: string, words: string, voice: 'en-US' | 'es-MX'): Promise<void> {
  await beforeLeaving(agencyId, 'call', { service: 'texting', provider: 'twilio' });
  const { sid, token } = keys();
  const form = new URLSearchParams({ To: to, From: from, Twiml: twiml(`<Pause length="1"/><Say language="${voice}">${xml(words)}</Say>`) });
  const response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid!)}/Calls.json`, { method: 'POST', headers: { authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString('base64')}`, 'content-type': 'application/x-www-form-urlencoded' }, body: form.toString(), signal: AbortSignal.timeout(20_000) }).catch(() => null);
  if (!response?.ok) throw conflict('The phone service did not place the call. Try again.');
}

export async function placeCall(ctx: Ctx, id: string, input: { my_phone: string; ask_consent?: boolean }) {
  const { visit, slot } = await hostVisit(ctx, id);
  if (visit.place !== 'phone') throw badRequest('Calls through the agency line are for phone visits.');
  if (visit.status === 'ended') throw conflict('This session has ended.');
  if (!visit.member_id) throw badRequest('A group session cannot be called from here.');
  const number = visitSettings(ctx.agency).phoneLine; const mode = lineMode(number);
  if (mode === 'off') throw badRequest('The agency phone line is not connected.');
  const from = dialable(number!); if (!from) throw badRequest('The agency phone line number is not a complete US number.');
  const staff = dialable(input.my_phone); if (!staff) throw fieldError('my_phone', 'Enter a US phone number with its area code.');
  const [member] = await query<Record<string, unknown>>(`select id, ${CALL_FIELDS}, safe_phone, confidential_address from o_member where id = $1 and agency_id = $2 and deleted_at is null`, [visit.member_id, ctx.agency.id]);
  if (!member) throw badRequest('The member’s record cannot be opened.');
  const call = await numberToCall(ctx, member, { byStaff: true }); if (!call.phone) throw badRequest(call.why ?? 'No phone number is on file.');
  const unsafe = await safeContactProblem(ctx.agency.id, String(member.id), agencyToday(ctx), call.phone); if (unsafe) throw badRequest(unsafe);
  const to = dialable(call.phone); if (!to) throw badRequest('The member’s number is not a complete US number.');
  if (to === staff) throw fieldError('my_phone', 'This is the member’s number. Enter the phone you will answer.');
  if (mode === 'live') { const problem = await processorProblem(ctx.agency, 'texting', 'twilio'); if (problem) throw badRequest(problem); }
  if (await taggedProblem(ctx.agency, 'texting', 'twilio', (slot.row as { sensitive_tags?: string[] | null }).sensitive_tags ?? [])) throw conflict('The agency phone line cannot be used for this visit.');
  const [busy] = await query(`select 1 from visit_call where visit_id = $1 and status in ('ringing', 'connecting') and created_at > $2`, [visit.id, new Date(now().getTime() - 2 * 60_000)]);
  if (busy) throw conflict('A call for this visit is already ringing.');
  // The same checks as any phone visit: consent for audio visits is asked for before the first ring.
  if (visit.status === 'not_started') await startSession(ctx, id, { ask_consent: input.ask_consent });
  const callId = randomUUID();
  await query(`insert into visit_call (id, agency_id, visit_id, user_id, user_name, staff_phone, member_phone, status, created_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [callId, ctx.agency.id, visit.id, ctx.user.id, ctx.user.name, staff, to, mode === 'live' ? 'ringing' : 'simulated', now()]);
  if (mode === 'live') {
    try { const providerId = await ring(ctx.agency.id, callId, from, staff); await query(`update visit_call set provider_id = $2 where id = $1`, [callId, providerId]); }
    catch (e) { await query(`update visit_call set status = 'failed', ended_at = $2 where id = $1`, [callId, now()]); throw e; }
  }
  await writeLog(visit, { kind: 'call_placed', label: ctx.user.name, userId: ctx.user.id, detail: mode === 'live' ? null : { simulated: true } });
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'visit.call', object: 'member', recordId: visit.member_id, recordLabel: 'Phone visit', summary: mode === 'live' ? 'Called the member through the agency line' : 'Simulated call: nobody was called', ip: ctx.ip, userAgent: ctx.userAgent });
  return { ...(await visitView(ctx, id)), simulated: mode === 'simulated', appointment: slot.row.id };
}

// ---------- What the phone service tells us ----------

interface CallRow { id: string; agency_id: string; visit_id: string; member_phone: string; status: string; user_name: string; user_id: string }
async function callOf(id: string): Promise<{ call: CallRow; visit: VisitRow; from: string } | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const [call] = await queryAs<CallRow>('public', `select id, agency_id, visit_id, member_phone, status, user_name, user_id from visit_call where id = $1`, [id]); if (!call) return null;
  enterAgency(call.agency_id);
  const visit = await refreshVisit(call.visit_id); const agency = await agencyOf(call.agency_id); const from = agency && dialable(visitSettings(agency).phoneLine ?? '');
  return visit && from ? { call, visit, from } : null;
}
const HANG_UP = twiml('<Hangup/>');
/** The staff member answered and pressed a key: only 1 rings the member, and only once. */
export async function connectCall(id: string, digits: string): Promise<string> {
  const found = await callOf(id); if (!found || digits !== '1') return HANG_UP;
  const took = await query(`update visit_call set status = 'connecting' where id = $1 and status = 'ringing' returning id`, [id]); if (!took.length) return HANG_UP;
  return twiml(`<Dial callerId="${xml(found.from)}" timeout="30" timeLimit="14400" action="${xml(base(id))}/done" method="POST"><Number>${xml(found.call.member_phone)}</Number></Dial>`);
}
const ENDED: Record<string, string> = { completed: 'completed', answered: 'completed', busy: 'busy', 'no-answer': 'no_answer', failed: 'failed', canceled: 'no_answer' };
/** The member's side ended: whether they answered, and for how long. */
export async function callDone(id: string, outcome: string, seconds: number): Promise<string> {
  const found = await callOf(id); if (!found) return HANG_UP;
  const status = ENDED[outcome] ?? 'failed'; const talked = status === 'completed' && Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds) : 0; const at = now();
  const took = await query(`update visit_call set status = $2, ended_at = $3, seconds = $4, answered_at = $5 where id = $1 and status = 'connecting' returning id`, [id, status, at, talked, talked ? new Date(at.getTime() - talked * 1000) : null]);
  if (took.length) await writeLog(found.visit, { kind: 'call_ended', label: found.call.user_name, userId: found.call.user_id, detail: { result: status, seconds: talked, ...(talked ? { started: new Date(at.getTime() - talked * 1000).toISOString() } : {}), ended: at.toISOString() } });
  return HANG_UP;
}
/** The staff leg ended without the member ever being rung. */
export async function callClosed(id: string): Promise<void> {
  const found = await callOf(id); if (!found) return;
  const took = await query(`update visit_call set status = 'not_placed', ended_at = $2 where id = $1 and status = 'ringing' returning id`, [id, now()]);
  if (took.length) await writeLog(found.visit, { kind: 'call_ended', label: found.call.user_name, userId: found.call.user_id, detail: { result: 'not_placed', seconds: 0 } });
}
