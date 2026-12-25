// The way out of a plan file: one line per file and destination, checks before every send, tries again without ever making a second delivery,
// and the proof. Precedent: the outbound message log of a managed file transfer (Rhapsody) and the submission history of a clearinghouse:
// every try is on record, a doubtful one waits for a person, and what staff send by hand stands beside it with its receipt.
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { inAgency } from '../../db/scope.js';
import { dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import { assertCan, type Ctx } from '../../lib/context.js';
import { badRequest, conflict, HttpError } from '../../lib/errors.js';
import { usDay } from '../../lib/words.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { createRecord, getRecord, updateRecord } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { closeTask, createTask, notify, sysUpdate, todayOf } from '../clinical/common.js';
import { sendGate } from '../platform-console/send-gate.js';
import { isFictionalOnly, platformInfo } from '../platform-console/tenant-info.js';
import { encryptForPlan, sendingGaps, withSecret } from './connections.js';
import { reportEntries, SENT } from './outbound.js';
import { packagingOf } from './packaging.js';
import { NOT_CONFIRMED_WARNING, requireProfile, toProfile } from './profiles.js';
import { FILE_KINDS, FILE_NAMES, type FileKind } from './schema.js';
import { logEvent } from './settings.js';
import { connectionFor, placeFile, TransferError } from './sftp.js';
import { keepFile, readKept } from './store.js';

export type SendRoute = 'sftp' | 'portal' | 'secure_email';
const ROUTES = ['sftp', 'portal', 'secure_email'] as const;
export const ROUTE_WORDS: Record<string, string> = { sftp: 'secure file transfer', portal: 'upload on the plan’s portal', secure_email: 'secure email' };
export type SendState = 'sending' | 'waiting' | 'unsure' | 'failed' | 'sent' | 'simulated' | 'lost' | 'cancelled';
export interface SendRow {
  id: string; agency_id: string; file_id: string; payer_id: string | null; connection_id: string | null; route: SendRoute; destination: string; send_key: string; by_hand: boolean; state: SendState; tries: number; next_try_at: Date | null;
  sent_at: Date | null; recorded_at: Date; user_id: string | null; user_name: string | null; owner_id: string | null; reference: string | null; sent_name: string | null; sent_sha256: string | null; sent_size: string | null; encrypted: boolean; problem: string | null;
}
/** Minutes until the next try; after the last one a person takes over. */
const WAITS = [5, 15, 60];
const sendTask = (fileId: string) => `exchange_file:${fileId}:send`;
const hash = (text: string) => createHash('sha256').update(text).digest('hex');
const localDay = (ctx: Ctx, at: unknown) => usDay(dayIn(ctx.agency.timezone, new Date(String(at))));

/** Files with real members move only after SupportSync's go-ahead for the agency is on record (which needs the signed agreements). Fictional agencies are free to practice. */
export async function assertPlanFilesOpen(ctx: Ctx): Promise<void> {
  const [agency] = await query<{ settings: Record<string, unknown> }>(`select settings from agency where id = $1`, [ctx.agency.id]);
  if (!agency || (!isFictionalOnly(agency) && !platformInfo(agency).goAhead)) throw new HttpError(409, 'no_go_ahead', 'Real plan files start with your agency’s go-live. SupportSync’s written go-ahead is not on record yet.');
}

const destinationOf = (route: SendRoute, payerId: unknown, c: RecordRow | null) => (route === 'sftp' && c ? `${c.route === 'ftps' ? 'ftps' : 'sftp'}://${String(c.host).toLowerCase()}:${Number(c.port ?? (c.route === 'ftps' ? 21 : 22))}/${String(c.outbound_folder ?? '').replace(/^\/+|\/+$/g, '')}` : `${route}:${String(payerId)}`);
const outboundFile = async (ctx: Ctx, id: string) => { const file = await getRecord(ctx, 'exchange_file', id, { system: true }); if (file.direction !== 'outbound') throw badRequest('This is not a file prepared for a plan.'); return file; };
const sendsOf = (ctx: Ctx, fileId: string) => query<SendRow>(`select * from exchange_send where agency_id = $1 and file_id = $2 order by recorded_at`, [ctx.agency.id, fileId]);
async function usualRoute(ctx: Ctx, file: RecordRow): Promise<string> { return packagingOf(toProfile(await requireProfile(ctx, String(file.payer_id), String(file.profile_id))), file.kind as FileKind).route ?? 'not_set'; }

/** When something was sent outside the product: not later than now, not before the file existed. */
function momentOf(at: string | null | undefined, notBefore?: unknown): Date {
  const when = at ? new Date(at) : now(); if (Number.isNaN(when.getTime())) throw fieldError('at', 'Date and time are required.');
  if (when.getTime() > now().getTime() + 60_000) throw fieldError('at', 'Date and time can’t be in the future.');
  if (notBefore && when.getTime() < new Date(String(notBefore)).getTime() - 60_000) throw fieldError('at', 'This is before the file was made.'); return when;
}
const WHAT = ['receipt', 'screenshot', 'completed_template', 'plan_answer', 'received_file'] as const;
export interface Proof { document_id: string; what: (typeof WHAT)[number]; on: string; by: string }
async function withProof(ctx: Ctx, file: RecordRow | null, given: Array<{ document_id: string; what: Proof['what'] }>): Promise<Proof[]> {
  const had = (file?.proof as Proof[] | null) ?? []; const out = [...had];
  for (const g of given) { await getRecord(ctx, 'document', g.document_id); if (!out.some((p) => p.document_id === g.document_id)) out.push({ ...g, on: todayOf(ctx), by: ctx.user.name }); } return out;
}

/** The file is with the plan: its status, the corrected one behind it, the referral statuses it told, the history and the audit trail. */
async function settled(ctx: Ctx, send: SendRow, at: Date, reference: string | null, extra: Record<string, unknown> = {}): Promise<RecordRow> {
  await query(`update exchange_send set state = 'sent', sent_at = $2, reference = $3, next_try_at = null, problem = null where id = $1`, [send.id, at, reference]);
  // What still waited to go another way would now be a second copy.
  await query(`update exchange_send set state = 'cancelled', next_try_at = null where agency_id = $1 and file_id = $2 and id <> $3 and state in ('waiting', 'failed', 'lost')`, [ctx.agency.id, send.file_id, send.id]);
  let file = await outboundFile(ctx, send.file_id); const how = ROUTE_WORDS[send.route]!; const first = !SENT.includes(String(file.status));
  if (first) {
    file = await updateRecord(ctx, 'exchange_file', file.id, { status: 'sent', delivered_by: send.user_id ?? ctx.user.id, delivered_at: at.toISOString(), delivery_route: send.route, delivery_reference: reference, ...extra }, { system: true });
    if (file.previous_file_id) await updateRecord(ctx, 'exchange_file', String(file.previous_file_id), { status: 'replaced' }, { system: true });
    await reportEntries(ctx, file.id);
  } else if (extra.proof) file = await updateRecord(ctx, 'exchange_file', file.id, { proof: extra.proof }, { system: true });
  await closeTask(ctx, sendTask(file.id));
  await logEvent(ctx, file.id, 'sent', `${first ? 'Sent' : 'Also sent'} ${String(send.sent_name ?? file.file_name)} by ${how}${reference ? ` (${reference})` : ''}.`, { route: send.route, reference, sha256: file.sha256, sendKey: send.send_key });
  await audit({ agencyId: ctx.agency.id, userId: send.user_id ?? ctx.user.id, userName: send.user_name ?? ctx.user.name, action: 'export', rows: Number(file.row_count ?? 0), object: 'exchange_file', recordId: file.id, recordLabel: String(file.number), summary: `Sent plan file ${String(file.number)} by ${how}`, ip: ctx.ip, userAgent: ctx.userAgent });
  return file;
}
async function refuse(ctx: Ctx, fileId: string, message: string, code = 'conflict'): Promise<never> { await logEvent(ctx, fileId, 'send_refused', message, { code }); throw new HttpError(409, code, message); }

/** The last step: the file goes to the plan once per destination. By hand it is recorded with its time and proof; through a connection it is checked, placed and looked for. */
export async function deliverOutbound(ctx: Ctx, fileId: string, input: { route: SendRoute; reference?: string | null; at?: string | null; document_ids?: string[] | null }): Promise<RecordRow> {
  assertCan(ctx, 'plan_files.send'); const file = await outboundFile(ctx, fileId); const status = String(file.status); const wasSent = SENT.includes(status);
  if (['replaced', 'cancelled', 'simulated'].includes(status)) throw conflict(status === 'simulated' ? 'This file was already simulated. Start a corrected version to practice again.' : status === 'replaced' ? 'A corrected version took the place of this file. Send that one.' : 'This file was canceled.');
  if (file.practice === true && !wasSent) throw badRequest(`${NOT_CONFIRMED_WARNING} This is a practice file: download it to compare with the plan’s template. Record the plan’s confirmation on its file setup, then make the file again to send it.`);
  if (!wasSent && status !== 'generated') throw conflict('Make the file before sending it.');
  const connection = input.route === 'sftp' ? await connectionFor(ctx, String(file.payer_id), 'rtf') : null;
  if (input.route === 'sftp' && !connection) throw badRequest('No file connection (SFTP) is set up for this plan. Download the file and upload it on the plan’s portal, then record that here.');
  // The same file never goes to the same place twice, whoever asks and however often.
  const sends = await sendsOf(ctx, fileId); const destination = destinationOf(input.route, file.payer_id, connection); const key = hash(`${String(file.sha256)}|${destination}`); const before = sends.find((s) => s.send_key === key);
  if (before?.state === 'sent' || (wasSent && (file.entered_by_hand === true || (!sends.length && file.delivery_route === input.route)))) throw conflict(`This file was already sent${before?.sent_at ?? file.delivered_at ? ` on ${localDay(ctx, before?.sent_at ?? file.delivered_at)}` : ''}. The same file is never sent twice to the same place. To send a change, start a corrected version.`);
  const underWay = sends.find((s) => !s.by_hand && (['sending', 'unsure'].includes(s.state) || (s === before && s.state === 'waiting')));
  if (underWay) throw conflict(underWay.state === 'unsure' ? 'The plan’s server took this file, and its arrival is not confirmed yet. Settle that first.' : 'This file is already on its way.');
  await assertPlanFilesOpen(ctx);
  const usual = await usualRoute(ctx, file); const [approval] = await query(`select 1 from exchange_send_approval where agency_id = $1 and file_id = $2 and route = $3`, [ctx.agency.id, fileId, input.route]);
  if (!approval) {
    if (wasSent) await refuse(ctx, fileId, `This file went out by ${ROUTE_WORDS[String(file.delivery_route)] ?? 'another way'}${file.delivered_at ? ` on ${localDay(ctx, file.delivered_at)}` : ''}. Sending it to a second destination needs an approval with a reason.`, 'needs_approval');
    if (usual !== input.route) await refuse(ctx, fileId, usual === 'not_set' ? 'The plan’s setup does not say how it takes this file. Record it there, or have this way approved with a reason.' : `The plan takes this file by ${ROUTE_WORDS[usual]}. Another way needs an approval with a reason.`, 'needs_approval');
  }
  await readKept(ctx.agency.id, String(file.sha256)).catch(() => refuse(ctx, fileId, 'The stored file no longer matches its fingerprint. Nothing was sent. Start a corrected version.', 'fingerprint'));
  const reference = input.reference?.trim() || null; const at = input.route === 'sftp' ? now() : momentOf(input.at, file.generated_at);
  const claimed = async (state: SendState, byHand: boolean): Promise<SendRow> => {
    const [row] = await query<SendRow>(`insert into exchange_send (agency_id, file_id, payer_id, connection_id, file_version, route, destination, send_key, by_hand, state, next_try_at, recorded_at, user_id, user_name, owner_id, sent_name)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$13,$15) on conflict (agency_id, send_key) do update set state = excluded.state, tries = 0, next_try_at = excluded.next_try_at, recorded_at = excluded.recorded_at, user_id = excluded.user_id, user_name = excluded.user_name, owner_id = excluded.owner_id, by_hand = excluded.by_hand, problem = null
      where exchange_send.state in ('failed', 'lost', 'simulated', 'cancelled') or (exchange_send.by_hand and exchange_send.state = 'sending') returning *`,
      [ctx.agency.id, fileId, file.payer_id, connection?.id ?? null, Number(file.version ?? 1), input.route, destination, key, byHand, state, state === 'sending' && !byHand ? new Date(now().getTime() + 30 * 60_000) : null, now(), ctx.user.id, ctx.user.name, file.file_name]);
    if (!row) throw conflict('This file is already on its way.'); return row;
  };
  if (!connection) { const proof = await withProof(ctx, file, (input.document_ids ?? []).map((document_id) => ({ document_id, what: 'receipt' as const }))); return settled(ctx, await claimed('sending', true), at, reference, { proof }); }

  // The file stays "made, not sent", its history says why, and the period stays due.
  const gate = await sendGate(ctx.agency, { what: 'plan_files', payerId: String(file.payer_id) });
  if (gate.go === 'simulate') {
    await claimed('simulated', false); await logEvent(ctx, fileId, 'simulated', gate.message ?? 'Simulated.', { code: gate.code });
    return wasSent ? file : updateRecord(ctx, 'exchange_file', fileId, { status: 'simulated' }, { system: true });
  }
  if (gate.go !== 'real') return refuse(ctx, fileId, gate.message ?? 'Nothing was sent.', 'not_sent');
  const wrong = await connectionProblem(ctx, connection); if (wrong) return refuse(ctx, fileId, wrong, 'route');
  await attempt(ctx, await claimed('sending', false), connection); return outboundFile(ctx, fileId);
}

/** Whether the connection may carry real files now, asked before every try. */
async function connectionProblem(ctx: Ctx, c: RecordRow): Promise<string | null> {
  if (/\.(example|invalid|test|localhost)$/i.test(String(c.host)) && process.env.NODE_ENV !== 'test') return 'This connection has a made-up server address. It is for practice only.';
  const gaps = sendingGaps(c, (await withSecret(ctx.agency.id, [{ id: c.id, secret_name: c.secret_name }])).has(c.id)); if (gaps.length) return `The connection to the plan is not ready. Missing: ${gaps.join('; ')}. Nothing was sent.`;
  if (!['ask', 'made'].includes(String(c.send_plan_files))) return 'Sending from SupportSync is not switched on for this connection. Nothing was sent. Upload the file on the plan’s portal, or switch it on with the plan’s written approval.';
  if (c.file_encryption === 'pgp' && c.pgp_expires_on && String(c.pgp_expires_on).slice(0, 10) < todayOf(ctx)) return `The plan’s public key expired on ${usDay(String(c.pgp_expires_on).slice(0, 10))}. Ask the plan for its new key. Nothing was sent.`;
  return null;
}

/** One try. The bytes are made once and used again, so a try that did arrive is recognized and never doubled. */
async function attempt(ctx: Ctx, send: SendRow, connection: RecordRow): Promise<SendState> {
  const again = send.tries > 0; const tries = send.tries + 1;
  await query(`update exchange_send set state = 'sending', tries = $2, next_try_at = $3 where id = $1`, [send.id, tries, new Date(now().getTime() + 30 * 60_000)]);
  const file = await outboundFile(ctx, send.file_id);
  const stop = async (state: SendState, problem: string, next: Date | null = null) => {
    await query(`update exchange_send set state = $2, problem = $3, next_try_at = $4 where id = $1`, [send.id, state, problem.slice(0, 500), next]);
    await logEvent(ctx, file.id, state === 'waiting' ? 'send_waiting' : state === 'unsure' ? 'send_unsure' : 'send_failed', `${problem}${next ? ' It is tried again by itself.' : ''}`, { tries, sendKey: send.send_key });
    if (state !== 'waiting') {
      await createTask(ctx, { subject: state === 'unsure' ? 'Ask the plan whether the file arrived' : 'Send the file again: the transfer failed', short: state === 'unsure' ? 'Ask if the file arrived' : 'Send the file again', lines: [['File', String(file.number)], problem], type: 'follow_up', priority: 'high', due_date: todayOf(ctx), assignee_id: send.owner_id, source: 'Plan data files', source_key: sendTask(file.id) });
      await notify(ctx, send.owner_id, 'A plan file was not delivered', `${String(file.number)}: ${problem}`, `/exchange/files/${file.id}`);
    }
    return state;
  };
  try {
    let name = String(file.file_name); let data: Buffer;
    if (send.sent_sha256) { data = await readKept(ctx.agency.id, send.sent_sha256); name = String(send.sent_name); } else {
      data = await readKept(ctx.agency.id, String(file.sha256)); const pgp = connection.file_encryption === 'pgp'; if (pgp) { data = await encryptForPlan(String(connection.pgp_key), data); name = `${name}.pgp`; }
      const kept = pgp ? await keepFile(ctx.agency.id, data) : { sha256: String(file.sha256), size: data.length }; await query(`update exchange_send set sent_name = $2, sent_sha256 = $3, sent_size = $4, encrypted = $5 where id = $1`, [send.id, name, kept.sha256, kept.size, pgp]);
    }
    const placed = await placeFile(connection, name, data, { ctx, again });
    if (!placed.seen) return await stop('unsure', `The plan’s server took ${name}, but the file is not in the folder any more, so its arrival could not be checked.`);
    await settled(ctx, { ...send, sent_name: name }, now(), placed.path); return 'sent';
  } catch (error) {
    if (!(error instanceof HttpError)) { await stop('failed', 'The file could not be prepared for sending.'); throw error; }
    const wait = error instanceof TransferError && error.again ? WAITS[tries - 1] : undefined;
    return stop(wait ? 'waiting' : 'failed', error.message, wait ? new Date(now().getTime() + wait * 60_000) : null);
  }
}

/** Tries due again, over all agencies. Everything is asked again first: the gate, the connection and the file itself. */
export async function retryDueSends(): Promise<number> {
  let done = 0; const { systemCtx } = await import('../workflow/store.js');
  for (const s of await query<SendRow>(`select * from exchange_send where state in ('waiting', 'sending') and next_try_at <= $1 order by next_try_at limit 50`, [now()])) await inAgency(s.agency_id, async () => { if (await tryAgain(await systemCtx(s.agency_id), s) === 'sent') done += 1; });
  return done;
}
async function tryAgain(ctx: Ctx, s: SendRow): Promise<SendState> {
  const file = await outboundFile(ctx, s.file_id); const gate = await sendGate(ctx.agency, { what: 'plan_files', payerId: s.payer_id }); const connection = s.connection_id ? await getRecord(ctx, 'exchange_connection', s.connection_id, { system: true }).catch((e: unknown) => { if (e instanceof HttpError) return null; throw e; }) : null;
  const problem = !['generated', ...SENT].includes(String(file.status)) ? 'The file is no longer ready to send.' : gate.go !== 'real' ? gate.message ?? 'Nothing was sent.' : !connection ? 'The connection to the plan was removed.' : destinationOf('sftp', s.payer_id, connection) !== s.destination ? 'The connection now goes to another place. Send the file again from its page.' : await connectionProblem(ctx, connection);
  if (!problem) return attempt(ctx, s, connection!);
  await query(`update exchange_send set state = 'failed', problem = $2, next_try_at = null where id = $1`, [s.id, problem.slice(0, 500)]); await logEvent(ctx, s.file_id, 'send_failed', problem, { sendKey: s.send_key });
  await createTask(ctx, { subject: 'Send the file again: the transfer failed', short: 'Send the file again', lines: [['File', String(file.number)], problem], type: 'follow_up', priority: 'high', due_date: todayOf(ctx), assignee_id: s.owner_id, source: 'Plan data files', source_key: sendTask(file.id) }); return 'failed';
}
/** Nothing that was called off leaves later by itself. */
export async function dropSends(ctx: Ctx, fileId: string): Promise<void> {
  if ((await query(`select 1 from exchange_send where agency_id = $1 and file_id = $2 and state in ('sending', 'unsure')`, [ctx.agency.id, fileId])).length) throw conflict('This file may already be with the plan. Settle its transfer first.');
  await query(`update exchange_send set state = 'cancelled', next_try_at = null where agency_id = $1 and file_id = $2 and state in ('waiting', 'failed', 'lost')`, [ctx.agency.id, fileId]); await closeTask(ctx, sendTask(fileId));
}

/** As soon as a file is made, when the connection says so. What stands in the way is on the file's history, and the file waits for a person. */
export async function sendWhenMade(ctx: Ctx, file: RecordRow): Promise<void> {
  if (file.practice === true || !ctx.can('plan_files.send') || (await usualRoute(ctx, file)) !== 'sftp') return; const c = await connectionFor(ctx, String(file.payer_id), 'rtf'); if (c?.send_plan_files !== 'made') return;
  await deliverOutbound(ctx, file.id, { route: 'sftp' }).catch(async (error: unknown) => { if (!(error instanceof HttpError)) throw error; });
}

/**
 * While a plan has not confirmed its layout, the file made here is a practice file and is never sent. The agency still
 * owes the plan its data: a person copies the checked values into the template the plan gave them, sends that, and
 * records it here. The record says plainly that the plan received a hand-filled template, not this file.
 */
export async function recordEnteredByHand(ctx: Ctx, fileId: string, input: { route: 'portal' | 'secure_email'; reference?: string | null; note: string; at?: string | null; document_ids?: string[] | null }): Promise<RecordRow> {
  assertCan(ctx, 'plan_files.send'); const file = await outboundFile(ctx, fileId);
  if ([...SENT, 'replaced'].includes(String(file.status))) throw conflict('This period was already recorded as sent. To send a change, start a corrected version.');
  if (file.status !== 'generated') throw conflict('Make the practice file first, so the values you copy are the checked ones.');
  if (file.practice !== true) throw badRequest('The plan’s layout is confirmed, so send the file itself. Entering by hand is only for a plan whose layout is not confirmed yet.');
  if (input.note.trim().length < 10) throw badRequest('Say which template you filled in and who it went to.');
  const at = momentOf(input.at, file.generated_at); const proof = await withProof(ctx, file, (input.document_ids ?? []).map((document_id) => ({ document_id, what: 'completed_template' as const }))); const reference = input.reference?.trim() || null;
  const send = await handLine(ctx, file, input.route); await logEvent(ctx, fileId, 'entered_by_hand', `The checked values were entered by hand into the plan’s own template and sent by ${ROUTE_WORDS[input.route]}. ${input.note.trim()}`, { route: input.route, reference });
  return settled(ctx, send, at, reference, { entered_by_hand: true, proof });
}
const handLine = async (ctx: Ctx, file: RecordRow, route: SendRoute): Promise<SendRow> => (await query<SendRow>(`insert into exchange_send (agency_id, file_id, payer_id, file_version, route, destination, send_key, by_hand, state, recorded_at, user_id, user_name, owner_id) values ($1,$2,$3,$4,$5,$6,$7,true,'sending',$8,$9,$10,$9)
  on conflict (agency_id, send_key) do update set state = 'sending', recorded_at = excluded.recorded_at returning *`, [ctx.agency.id, file.id, file.payer_id, Number(file.version ?? 1), route, destinationOf(route, file.payer_id, null), hash(`by hand|${file.id}|${route}`), now(), ctx.user.id, ctx.user.name]))[0]!;

const documents = z.array(z.uuid()).max(10).nullish();
defineAction({
  name: 'record_plan_file_by_hand', title: 'Record a plan file sent or received manually', effect: 'final', permission: ['plan_files.send'], description: 'Records that a person sent a file to a health plan, or received one, outside the product: who, when, how, and the receipt. No file is made and no member record changes.',
  input: z.object({
    direction: z.enum(['outbound', 'inbound']).describe('outbound: sent to the plan. inbound: received from it.'), kind: z.enum(FILE_KINDS).describe('Which file.'), payer_id: z.uuid('Plan is required.').describe('The health plan.'),
    period_start: z.iso.date('Start of the period is required.').describe('First day of the period.'), period_end: z.iso.date('End of the period is required.').describe('Last day of the period.'), route: z.enum(['portal', 'secure_email', 'sftp'], { error: 'Choose how it went.' }).describe('How it went.'),
    at: z.string().min(1, 'Date and time are required.').describe('When, as an ISO moment.'), note: z.string().trim().min(10, 'Say what was sent and who it went to.').max(1000).describe('What it was and who it went to or came from.'), reference: z.string().trim().max(250).nullish().describe('Confirmation number.'), rows: z.number().int().min(0).max(1_000_000).nullish().describe('Number of rows, when known.'), document_ids: documents.describe('Receipt, screenshot or the file, uploaded as documents.'),
  }),
  run: async (ctx, i) => {
    const out = i.direction === 'outbound'; await getRecord(ctx, 'payer', i.payer_id); if (i.period_end < i.period_start) throw fieldError('period_end', 'The period ends before it starts.'); const at = momentOf(i.at); if (dayIn(ctx.agency.timezone, at) < i.period_start) throw fieldError('at', 'This is before the period starts.');
    if ((['MIF', 'CS_AUTH'] as string[]).includes(i.kind) === out) throw fieldError('kind', out ? 'The plan sends this file to you.' : 'You send this file to the plan.');
    const [there] = out ? await query<{ number: string; status: string }>(`select number, status from o_exchange_file where agency_id = $1 and kind = $2 and payer_id = $3 and direction = 'outbound' and period_start = $4::date and period_end = $5::date and deleted_at is null and status not in ('cancelled', 'replaced', 'simulated') limit 1`, [ctx.agency.id, i.kind, i.payer_id, i.period_start, i.period_end]) : [];
    if (there) throw conflict(SENT.includes(there.status) ? `${FILE_NAMES[i.kind].name} for this period is already recorded as sent (${there.number}).` : `${FILE_NAMES[i.kind].name} for this period is being prepared (${there.number}). Open it to finish or cancel it.`);
    const proof = await withProof(ctx, null, (i.document_ids ?? []).map((document_id) => ({ document_id, what: out ? 'receipt' as const : 'received_file' as const })));
    const file = await createRecord(ctx, 'exchange_file', { kind: i.kind, direction: i.direction, status: out ? 'generated' : 'recorded', payer_id: i.payer_id, period_start: i.period_start, period_end: i.period_end, version: 1, entered_by_hand: true, row_count: i.rows ?? null, notes: i.note, proof, ...(out ? { prepared_by: ctx.user.id } : { received_by: ctx.user.id, source: i.route }) }, { system: true });
    await logEvent(ctx, file.id, out ? 'entered_by_hand' : 'received_by_hand', `${out ? 'Sent' : 'Received'} manually on ${localDay(ctx, at)} by ${ROUTE_WORDS[i.route]}. ${i.note}`, { route: i.route, reference: i.reference ?? null });
    if (out) await settled(ctx, await handLine(ctx, file, i.route), at, i.reference || null); return { file_id: file.id, number: file.number };
  },
});
defineAction({
  name: 'add_plan_file_proof', title: 'Add proof to a plan file', effect: 'change', permission: ['exchange_file.edit'], description: 'Attaches a receipt, screenshot, completed plan template or answer of the plan to a sent or received file.',
  input: z.object({ file_id: z.uuid().describe('The file.'), document_id: z.uuid('File is required.').describe('The uploaded document.'), what: z.enum(WHAT).describe('What it shows.') }),
  run: async (ctx, i) => { const file = await getRecord(ctx, 'exchange_file', i.file_id); const proof = await withProof(ctx, file, [{ document_id: i.document_id, what: i.what }]); await sysUpdate(ctx, 'exchange_file', file.id, { proof }); await logEvent(ctx, file.id, 'proof_added', `Added proof: ${i.what.replaceAll('_', ' ')}.`, { documentId: i.document_id }); return { proof }; },
});
defineAction({
  name: 'approve_plan_file_destination', title: 'Approve another way for a plan file', effect: 'final', permission: ['plan_files.manage'], description: 'Allows one plan file to go another way than the plan’s setup says, or to a second destination after it was sent. The name and the reason stay with the file.',
  input: z.object({ file_id: z.uuid().describe('The file.'), route: z.enum(ROUTES, { error: 'Choose the way.' }).describe('The way that is allowed.'), reason: z.string().trim().min(5, 'Reason is required.').max(500).describe('Why this way is needed.') }),
  run: async (ctx, i) => {
    const file = await outboundFile(ctx, i.file_id); if (!['generated', ...SENT].includes(String(file.status)) || file.entered_by_hand === true) throw conflict('Only a file that is made can get another way.');
    await query(`insert into exchange_send_approval (agency_id, file_id, route, reason, by_id, by_name, at) values ($1,$2,$3,$4,$5,$6,$7)`, [ctx.agency.id, file.id, i.route, i.reason, ctx.user.id, ctx.user.name, now()]);
    await logEvent(ctx, file.id, 'destination_approved', `${SENT.includes(String(file.status)) ? 'A second destination was approved' : 'Another way was approved'}: ${ROUTE_WORDS[i.route]}. Reason: ${i.reason}`, { route: i.route }); return { route: i.route };
  },
});

const STATES: Record<string, string> = { sending: 'Sending', waiting: 'Tried again soon', unsure: 'Arrival not confirmed', failed: 'Failed', sent: 'Sent', simulated: 'Simulated', lost: 'Did not arrive', cancelled: 'Canceled' };
defineAction({
  name: 'list_plan_file_sends', title: 'List plan file deliveries', effect: 'read', permission: ['exchange_file.view'], description: 'Lists deliveries of plan files with their destination, key, tries and result. Open ones are waiting, failed or not confirmed.',
  input: z.object({ file_id: z.uuid().nullish().describe('Only this file.'), open: z.boolean().nullish().describe('Only those that need work.') }),
  run: async (ctx, i) => {
    const rows = await query<SendRow & { number: string; kind: FileKind; payer: string | null; owner: string | null }>(`select s.*, f.number, f.kind, coalesce(p.short_name, p.name) as payer, o.name as owner from exchange_send s join o_exchange_file f on f.id = s.file_id left join o_payer p on p.id = s.payer_id left join "user" o on o.id = s.owner_id
      where s.agency_id = $1 and ($2::uuid is null or s.file_id = $2) and (not $3 or s.state in ('waiting', 'sending', 'unsure', 'failed', 'lost')) order by s.recorded_at desc limit 200`, [ctx.agency.id, i.file_id ?? null, i.open === true]);
    const approvals = i.file_id ? await query(`select route, reason, by_name, at from exchange_send_approval where agency_id = $1 and file_id = $2 order by at`, [ctx.agency.id, i.file_id]) : [];
    return { sends: rows.map((s) => ({ id: s.id, file_id: s.file_id, number: s.number, kind: FILE_NAMES[s.kind]?.name ?? 'Other file', payer: s.payer, route: s.route, destination: s.route === 'sftp' ? s.destination.replace(/^s?ftps?:\/\//, '') : null, key: s.send_key, by_hand: s.by_hand, state: s.state, state_label: STATES[s.state], tries: s.tries, next_try_at: s.next_try_at, sent_at: s.sent_at, by: s.user_name, owner_id: s.owner_id, owner: s.owner, reference: s.reference, name: s.sent_name, encrypted: s.encrypted, fingerprint: s.sent_sha256, problem: s.problem })), approvals };
  },
});
const openSend = async (ctx: Ctx, id: string, states: SendState[]) => { const [s] = await query<SendRow>(`select * from exchange_send where agency_id = $1 and id = $2`, [ctx.agency.id, id]); if (!s || !states.includes(s.state)) throw conflict('This delivery changed meanwhile. Reload the page.'); return s; };
defineAction({
  name: 'assign_plan_file_send', title: 'Assign a failed delivery', effect: 'change', permission: ['plan_files.send'], description: 'Gives a plan file delivery that failed or is not confirmed to a person, who gets the task.',
  input: z.object({ send_id: z.uuid().describe('The delivery.'), user_id: z.string().min(1, 'Owner is required.').describe('The person who takes it.') }),
  run: async (ctx, i) => {
    const s = await openSend(ctx, i.send_id, ['waiting', 'unsure', 'failed', 'lost']); const [who] = await query<{ name: string }>(`select u.name from membership m join role r on r.id = m.role_id join "user" u on u.id = m.user_id where m.agency_id = $1 and m.user_id = $2 and m.status = 'active' and 'plan_files.send' = any(held_permissions(m.agency_id, m.user_id))`, [ctx.agency.id, i.user_id]); if (!who) throw fieldError('user_id', 'Choose somebody who may send plan files.');
    await query(`update exchange_send set owner_id = $2 where id = $1`, [s.id, i.user_id]); for (const t of await query<{ id: string }>(`select id from o_task where agency_id = $1 and source_key = $2 and deleted_at is null and status not in ('done', 'cancelled')`, [ctx.agency.id, sendTask(s.file_id)])) await sysUpdate(ctx, 'task', t.id, { assignee_id: i.user_id });
    await logEvent(ctx, s.file_id, 'send_assigned', `The delivery was given to ${who.name}.`); return { owner: who.name };
  },
});
defineAction({
  name: 'retry_plan_file_send', title: 'Try a delivery again', effect: 'final', permission: ['plan_files.send'], description: 'Tries a failed transfer of a plan file again with the same key, so that it can never arrive twice.',
  input: z.object({ send_id: z.uuid().describe('The delivery.') }),
  run: async (ctx, i) => { const s = await openSend(ctx, i.send_id, ['waiting', 'failed', 'lost']); if (s.route !== 'sftp') throw conflict('This delivery was made by hand. Record it again on the file.'); const state = await tryAgain(ctx, s); const [after] = await query<{ problem: string | null }>(`select problem from exchange_send where id = $1`, [s.id]); return { state, problem: after?.problem ?? null }; },
});
defineAction({
  name: 'settle_plan_file_send', title: 'Say whether a file arrived', effect: 'final', permission: ['plan_files.send'], description: 'Records what the health plan said about a delivery: the file arrived, or it did not and may be sent again.',
  input: z.object({ send_id: z.uuid().describe('The delivery.'), arrived: z.boolean({ error: 'Choose whether it arrived.' }).describe('Whether the plan has the file.'), note: z.string().trim().min(5, 'Say who at the plan confirmed it.').max(500).describe('Who at the plan said so, how and when.') }),
  run: async (ctx, i) => {
    const s = await openSend(ctx, i.send_id, i.arrived ? ['unsure'] : ['unsure', 'sent']); if (i.arrived) { await settled(ctx, s, now(), `Confirmed: ${i.note}`.slice(0, 250)); return { state: 'sent' }; }
    // The plan says that it never had it, so the next try is not a second delivery.
    if (s.state === 'sent') assertCan(ctx, 'plan_files.manage'); const file = await outboundFile(ctx, s.file_id); if (s.state === 'sent' && (file.status !== 'sent' || file.entered_by_hand === true)) throw conflict('The plan already answered this file, so it did arrive.');
    await query(`update exchange_send set state = 'lost', problem = $2, next_try_at = null where id = $1`, [s.id, i.note]); const [other] = await query(`select 1 from exchange_send where file_id = $1 and state = 'sent'`, [s.file_id]);
    if (s.state === 'sent' && !other) await sysUpdate(ctx, 'exchange_file', file.id, { status: 'generated', delivered_at: null, delivered_by: null, delivery_route: null, delivery_reference: null });
    await logEvent(ctx, s.file_id, 'send_lost', `The plan did not get the file. ${i.note}`, { sendKey: s.send_key }); await closeTask(ctx, sendTask(s.file_id)); return { state: 'lost' };
  },
});
