// One adapter for every electronic exchange with a payer (docs/research/edi-direct-connections.md). The route for each
// payer and transaction is setup on its trading partner connection, so adding a plan is configuration, not code:
//   - sftp      Direct secure file transfer with the payer (the main route; CenCal offers SFTP and HTTPS).
//   - ftps      Encrypted FTP, for a payer that offers it in place of SFTP. Same folders, same steps.
//   - https     The file uploaded to the payer's web address. Its answers come back through the payer's portal.
//   - core      Direct real-time HTTPS in the CAQH CORE envelope (CenCal's 270/271 and 276/277).
//   - stedi     Stedi clearinghouse, optional.
//   - availity  Availity clearinghouse, optional (its EDI mailbox is secure file transfer with Availity's folders).
//   - manual    A person uploads the file on the payer's portal and records it.
// Envelope IDs (ISA06/ISA08/GS02/GS03, qualifiers, ISA15) come from the connection. Nothing leaves without a person
// asking for it, and every file is kept with its SHA-256 so the same file is never sent twice.
import { beforeLeaving } from '../platform-console/outside.js';
import { sendGate } from '../platform-console/send-gate.js';
import { encryptForPlan, openFromPlan } from '../exchange/connections.js';
import { createHash } from 'node:crypto';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, ifMissing } from '../../lib/errors.js';
import { getRecord } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { FOLDER_ROUTES, secretOf } from '../exchange/connections.js';
import { connectionFor, pullFiles, pushFile } from '../exchange/sftp.js';
import './tables.js';

export type EdiTransaction = '270' | '276' | '278' | '837p' | '837i' | 'ack' | '835' | '834' | 'mif' | 'rtf';
export type EdiRoute = 'sftp' | 'ftps' | 'https' | 'core' | 'stedi' | 'availity' | 'manual';

export interface Envelope { senderId: string; senderQualifier: string; receiverId: string; receiverQualifier: string; applicationReceiver: string; usage: 'T' | 'P' }
export interface Partner { connection: RecordRow; route: EdiRoute; envelope: Envelope; profile: ReturnType<typeof profileOf>; certified: boolean }
export interface SendResult { ok: boolean; route: EdiRoute; reference: string | null; message: string; remotePath?: string | null; response?: unknown }

const list = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : typeof v === 'string' && v ? v.replace(/[{}"]/g, '').split(',').filter(Boolean) : []);

/** The connection a payer uses for a transaction: one that lists it, else the payer's only connection. */
const SEPARATORS = { star: '*', pipe: '|', colon: ':', greater: '>', tilde: '~', exclamation: '!' } as Record<string, string>;
/** What the payer's companion guide asks for in the file itself: its separators and which providers carry a taxonomy code. */
export function profileOf(c: Record<string, unknown>): { delimiters?: { element: string; component: string; segment: string; repetition: string }; taxonomy?: 'both' | 'billing' | 'rendering' | 'none' } {
  const at = (key: string, standard: string) => SEPARATORS[String(c[key] ?? '')] ?? standard; const d = { element: at('element_separator', '*'), component: at('component_separator', ':'), segment: at('segment_terminator', '~'), repetition: '^' };
  const own = d.element !== '*' || d.component !== ':' || d.segment !== '~'; return { ...(own ? { delimiters: d } : {}), ...(c.taxonomy_on ? { taxonomy: String(c.taxonomy_on) as 'both' } : {}) };
}

export async function partnerFor(ctx: Ctx, payerId: string, transaction: EdiTransaction): Promise<Partner | null> {
  const connection = await connectionFor(ctx, payerId, transaction);
  return connection ? partnerOf(ctx, connection, transaction) : null;
}
/** One connection as a partner. Without a transaction it answers for the connection as a whole. */
export async function partnerOf(ctx: Ctx, connection: RecordRow, transaction: EdiTransaction | '' = ''): Promise<Partner> {
  const payer = connection.payer_id ? await getRecord(ctx, 'payer', String(connection.payer_id), { system: true }).catch(ifMissing(null)) : null;
  const settings = (ctx.agency.settings as { billing?: { edi?: { senderId?: string } } } | null)?.billing?.edi ?? {};
  const usage = connection.usage === 'P' && list(connection.certified).includes(transaction) ? 'P' : 'T';
  return {
    connection, route: (String(connection.route ?? 'sftp') as EdiRoute), certified: list(connection.certified).includes(transaction),
    envelope: {
      senderId: String(connection.submitter_id ?? settings.senderId ?? ''), senderQualifier: String(connection.submitter_qualifier ?? 'ZZ'),
      receiverId: String(connection.receiver_id ?? payer?.edi_receiver_id ?? payer?.payer_id ?? ''), receiverQualifier: String(connection.receiver_qualifier ?? 'ZZ'),
      applicationReceiver: String(connection.application_receiver ?? connection.receiver_id ?? payer?.edi_receiver_id ?? payer?.payer_id ?? ''), usage,
    },
    profile: profileOf(connection),
  };
}

/** What is still missing before a transaction can go to this payer, in plain words. Empty when it can. */
export function readiness(partner: Partner | null, transaction: EdiTransaction): string[] {
  if (!partner) return ['No trading partner connection is set up for this payer and transaction. Add it under Health plan files, File setup.'];
  const c = partner.connection;
  const gaps: string[] = [];
  if (!['manual', 'stedi'].includes(partner.route) && !partner.envelope.senderId) gaps.push('our ID with this payer (ISA06)');
  if (!['manual', 'stedi'].includes(partner.route) && !partner.envelope.receiverId) gaps.push('the payer’s ID (ISA08)');
  if (FOLDER_ROUTES.includes(partner.route)) {
    if (!c.host || !c.username || !(c.secret_set_at || c.secret_name)) gaps.push('the server address, user name and password or key');
    if (['837p', '837i', '276', '278', '270', 'rtf'].includes(transaction) && !c.outbound_folder) gaps.push('the folder for files we send');
  }
  if (partner.route === 'https' && !c.endpoint_url) gaps.push('the web address for uploads');
  if (partner.route === 'https' && !(c.secret_set_at || c.secret_name)) gaps.push('the password or token');
  if (partner.route === 'core' && !c.endpoint_url) gaps.push('the real-time web address');
  if (partner.route === 'stedi' && !process.env.STEDI_API_KEY) gaps.push('the Stedi key on the server');
  return gaps;
}

/** Envelope-level checks against the connection before a file leaves: the IDs and usage indicator must match setup. */
export function checkEnvelope(x12: string, partner: Partner, /** A Medicare contractor's own ID, on a file that goes to it directly. */ receiverId: string | null = null): string[] {
  const isa = x12.slice(0, 106);
  const element = isa.charAt(3);
  const parts = isa.split(element);
  const problems: string[] = [];
  if (parts[0] !== 'ISA' || parts.length < 16) return ['The file does not start with a valid ISA segment.'];
  if (parts[6]!.trim() !== partner.envelope.senderId) problems.push(`ISA06 is ${parts[6]!.trim()}, but our ID with this payer is ${partner.envelope.senderId}.`);
  const receiver = receiverId && !['availity', 'stedi'].includes(partner.route) ? receiverId : partner.envelope.receiverId;
  if (parts[8]!.trim() !== receiver) problems.push(`ISA08 is ${parts[8]!.trim()}, but the payer’s ID is ${receiver}.`);
  if (parts[15]!.trim() !== partner.envelope.usage) problems.push(`ISA15 is ${parts[15]!.trim()}, but this connection sends ${partner.envelope.usage === 'P' ? 'production' : 'test'} files for this transaction.`);
  return problems;
}

/** Sends one X12 or plan file by the payer's route. */
export async function sendFile(ctx: Ctx, payerId: string, transaction: EdiTransaction, file: { name: string; text: string; receiverId?: string | null }): Promise<SendResult> {
  const partner = await partnerFor(ctx, payerId, transaction);
  const gaps = readiness(partner, transaction);
  if (gaps.length) return { ok: false, route: partner?.route ?? 'manual', reference: null, message: `Not sent. Missing: ${gaps.join('; ')}.` };
  const p = partner!;
  if (file.text.startsWith('ISA')) {
    const problems = checkEnvelope(file.text, p, file.receiverId ?? null);
    if (problems.length) return { ok: false, route: p.route, reference: null, message: `Not sent: ${problems.join(' ')}` };
  }
  const sha256 = createHash('sha256').update(file.text, 'utf8').digest('hex');
  const seen = await query<{ id: string }>(`select id from edi_transfer where agency_id = $1 and sha256 = $2 and direction = 'out' and ok`, [ctx.agency.id, sha256]);
  if (seen.length) return { ok: false, route: p.route, reference: null, message: 'This exact file was already sent. It was not sent again.' };
  let result: SendResult;
  // A route a person carries by hand is not a sending of ours.
  if (p.route !== 'manual') { const gate = await sendGate(ctx.agency, { what: ['837p', '837i', '276'].includes(transaction) ? 'claims' : transaction === '270' ? 'eligibility' : transaction === '278' ? 'authorizations' : 'plan_files', payerId }); if (gate.go !== 'real') return { ok: false, route: p.route, reference: null, message: gate.message ?? 'Nothing was sent.' }; }
  // A plan that asks for encrypted files gets every file of this connection encrypted with its public key, under the name with .pgp.
  let outName = file.name; let data: Buffer = Buffer.from(file.text, 'utf8');
  if (p.connection.file_encryption === 'pgp' && (p.route === 'https' || FOLDER_ROUTES.includes(p.route))) {
    try { data = await encryptForPlan(String(p.connection.pgp_key ?? ''), data); outName = `${file.name}.pgp`; }
    catch (error) { return { ok: false, route: p.route, reference: null, message: `Not sent: the file could not be encrypted. ${(error as Error).message}` }; }
  }
  switch (p.route) {
    case 'https': { const { uploadFile } = await import('./https-upload.js'); const r = await uploadFile(p.connection, { name: outName, data }, ['837p', '837i', '276'].includes(transaction) ? 'claims' : transaction === '270' ? 'eligibility' : 'plan_files'); result = { ok: r.ok, route: 'https', reference: r.reference, message: r.message, response: r.response }; break; }
    case 'sftp': case 'ftps': case 'availity': {
      try {
        const remotePath = await pushFile(p.connection, outName, data, ctx);
        result = { ok: true, route: p.route, reference: remotePath, remotePath, message: `Uploaded to ${p.route === 'availity' ? 'Availity mailbox' : 'payer’s folder'} as ${outName}. Awaiting the payer’s 999 acknowledgment.` };
      } catch (error) { result = { ok: false, route: p.route, reference: null, message: (error as Error).message }; }
      break;
    }
    case 'core': result = await sendCore(p, file.text, transaction); break;
    case 'stedi': result = { ok: false, route: 'stedi', reference: null, message: 'Select Stedi as the connection type for this transaction.' }; break;
    default: result = { ok: true, route: 'manual', reference: null, message: 'Download the file and upload it on the payer’s portal, then record the confirmation.' };
  }
  await query(`insert into edi_transfer (agency_id, payer_id, connection_id, transaction, direction, route, file_name, sha256, ok, message, reference, at) values ($1,$2,$3,$4,'out',$5,$6,$7,$8,$9,$10,$11)`,
    [ctx.agency.id, payerId, p.connection.id, transaction, p.route, file.name, sha256, result.ok, result.message.slice(0, 1000), result.reference, now()]);
  return result;
}

/** Real-time X12 in a CAQH CORE SOAP envelope (Rule 2.2.0), the payer's credentials read from the named server setting. */
async function sendCore(p: Partner, x12: string, transaction: EdiTransaction): Promise<SendResult> {
  const { buildCoreEnvelope, readCoreEnvelope, caqhCredentials } = await import('../eligibility/transports.js');
  // What was typed on the connection comes first; the server setting is the older way.
  const typed = p.connection.secret_set_at && p.connection.username ? await secretOf(p.connection) : null;
  const creds = typed ? { username: String(p.connection.username), password: typed } : caqhCredentials(process.env as Record<string, string | undefined>, String(p.connection.secret_name ?? '').replace(/^EXCHANGE_SFTP_/, '') || null);
  if (!creds) return { ok: false, route: 'core', reference: null, message: 'No user name and password are saved for this connection.' };
  const payloadType = transaction === '270' ? 'X12_270_Request_005010X279A1' : transaction === '276' ? 'X12_276_Request_005010X212' : transaction === '278' ? 'X12_278_Request_005010X217E1_2' : 'X12_005010_Request_Batch_Submission';
  const payloadId = createHash('sha256').update(x12).digest('hex').slice(0, 32);
  const envelope = buildCoreEnvelope({ x12, payloadId, at: now(), senderId: p.envelope.senderId, receiverId: p.envelope.receiverId, username: creds.username, password: creds.password, payloadType });
  await beforeLeaving(String(p.connection.agency_id), transaction === '270' ? 'eligibility' : 'claims');
  try {
    const response = await fetch(String(p.connection.endpoint_url), { method: 'POST', headers: { 'Content-Type': 'application/soap+xml; charset=utf-8' }, body: envelope, signal: AbortSignal.timeout(60_000) });
    const reply = readCoreEnvelope(await response.text());
    if (!response.ok || reply.fault || (reply.errorCode && reply.errorCode !== 'Success')) return { ok: false, route: 'core', reference: payloadId, message: `The payer answered with an error: ${reply.fault || reply.errorMessage || response.status}.`, response: reply };
    return { ok: true, route: 'core', reference: payloadId, message: 'The payer answered.', response: reply };
  } catch (error) { return { ok: false, route: 'core', reference: null, message: `The payer could not be reached (${(error as Error).message}). Nothing was sent; try again.` }; }
}

/** The transaction an inbound X12 file carries, from its first ST segment. */
export function inboundKind(text: string): string | null {
  const element = text.startsWith('ISA') ? text.charAt(3) : '*';
  const match = new RegExp(`(?:^|[~\\n])\\s*ST\\${element}(\\d{3})`).exec(text);
  return match ? match[1]! : null;
}

/** Collects new files from a payer's folder and hands each to the part of the product that reads it. */
export async function collect(ctx: Ctx, connectionId: string): Promise<Array<{ name: string; kind: string | null; result: string }>> {
  const connection = await getRecord(ctx, 'exchange_connection', connectionId, { system: true });
  if (!FOLDER_ROUTES.includes(String(connection.route ?? 'sftp'))) throw badRequest('Only secure file transfer connections have a folder to collect from.');
  // A plan's own file (members, authorizations) stays in the folder for Health plan files, which asks what kind it is and checks each row.
  const files = await pullFiles(ctx, connection, { open: (data) => openFromPlan(connection, data), only: (data) => /^\s*ISA/.test(data.subarray(0, 40).toString('latin1')) });
  const out: Array<{ name: string; kind: string | null; result: string }> = [];
  for (const f of files) {
    const text = f.data.toString('utf8');
    const kind = text.startsWith('ISA') ? inboundKind(text) : null;
    let result = 'Held for review';
    try {
      // A file cut off on the way is refused as a whole, and billing is told.
      const { x12Incomplete } = await import('../billing/x12.js'); const cut = text.startsWith('ISA') ? x12Incomplete(text) : null;
      if (cut) {
        const { billingOwner } = await import('../billing/visit-link.js'); const { createTask } = await import('../clinical/common.js'); const { dayIn } = await import('../../lib/agency-date.js'); const owner = await billingOwner(ctx);
        if (owner) await createTask(ctx, { subject: `Ask the payer to send ${f.name} again`.slice(0, 240), description: cut, assignee_id: owner, due_date: dayIn(ctx.agency.timezone, now()), priority: 'high', source: 'Billing', source_key: `edi_cut:${createHash('sha256').update(f.data).digest('hex')}:ask` });
        throw new Error(cut);
      }
      // Eligibility answers and their acknowledgments belong to the eligibility batch they answer.
      const { takeEligibilityFile } = await import('../eligibility/batch-files.js');
      const eligibility = text.startsWith('ISA') && connection.payer_id ? await takeEligibilityFile(ctx, text, { fileName: f.name, payerId: String(connection.payer_id), route: String(connection.route ?? 'sftp') }) : null;
      if (eligibility) {
        result = eligibility.message;
      } else if (kind && ['999', '277', '835'].includes(kind)) {
        const { importEdi } = await import('../billing/inbound.js');
        const imported = await importEdi(ctx, text, { fileName: f.name, payerId: String(connection.payer_id) });
        result = `Read as ${imported.kind}.`;
      } else if (kind === '834') {
        const { import834 } = await import('./enrollment834.js');
        const r = await import834(ctx, String(connection.payer_id), text, f.name);
        result = `Enrollment: ${r.summary}`;
      } else if (kind === '278') {
        const { applyAnswer278 } = await import('../billing/auth-request.js');
        const r = await applyAnswer278(ctx, text);
        result = `Authorization answer: ${r.summary}`;
      }
    } catch (error) { result = `Could not be read: ${(error as Error).message}`; }
    // A file that could not be read is tried again at the next collection, and has one line in the log.
    await query(`delete from edi_transfer where agency_id = $1 and connection_id = $2 and direction = 'in' and reference = $3 and not ok`, [ctx.agency.id, connectionId, f.remotePath]);
    await query(`insert into edi_transfer (agency_id, payer_id, connection_id, transaction, direction, route, file_name, sha256, ok, message, reference, at) values ($1,$2,$3,$4,'in',$5,$6,$7,$8,$9,$10,$11)`,
      [ctx.agency.id, connection.payer_id, connectionId, kind ?? 'file', connection.route ?? 'sftp', f.name, createHash('sha256').update(f.data).digest('hex'), !result.startsWith('Could not'), result.slice(0, 1000), f.remotePath, now()]);
    out.push({ name: f.name, kind, result });
  }
  return out;
}
