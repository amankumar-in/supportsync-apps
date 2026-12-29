// Eligibility by file: one batch 270 holds many members' questions, goes to the payer over its secure file transfer or web upload, and the TA1, 999 and 271 that come
// back are matched to each question by control and trace numbers. Precedent: the batch eligibility of a clearinghouse (Waystar, Availity): every file shows where it
// stands, what is rejected says why, and an answer that matches no question waits for a person.
import { textFile } from '../../db/files.js';
import { createHash, randomUUID } from 'node:crypto';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, HttpError, ifMissing, notFound } from '../../lib/errors.js';
import { count } from '../../lib/words.js';
import { registerDdl } from '../../platform/ddl.js';
import { createRecord, getRecord, updateRecord } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { createTask } from '../clinical/common.js';
import { connectionFor } from '../exchange/sftp.js';
import { partnerOf, readiness, sendFile } from '../edi/adapter.js';
import { sendGate } from '../platform-console/send-gate.js';
import { build270 } from './build270.js';
import { parse271, parse999, parseTA1 } from './parse271.js';
import { nextControlNumber, prepare, served, settle, todayIn, eligibilitySettings, type BatchItem, type ServiceDeps } from './service.js';
import { simulate271 } from './simulator.js';
import { parseX12, el, type Segment } from './x12.js';
import { x12Incomplete } from '../billing/x12.js';
import { planLimit, planLimitWords } from '../compliance/limits.js';

type Row = Record<string, unknown>;
const str = (v: unknown) => (v === null || v === undefined ? '' : String(v));
const list = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : typeof v === 'string' && v ? v.replace(/[{}"]/g, '').split(',').filter(Boolean) : []);
const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');
/** A file is tried again this many times when the payer's server does not take it. */
const ATTEMPTS = 5;
/** How many questions one file holds when the payer names no limit of its own. */
export const DEFAULT_FILE_LIMIT = 500;

registerDdl(`create table if not exists eligibility_file (
  id uuid primary key,
  agency_id uuid not null references agency(id) on delete cascade,
  batch_id uuid not null,
  payer_id uuid not null,
  connection_id uuid not null,
  route text not null,
  number int not null,
  file_name text not null,
  interchange_control text not null,
  group_control text not null,
  inquiries int not null,
  state text not null,
  attempts int not null default 0,
  test_file boolean not null,
  simulated boolean not null default false,
  problem text,
  built_at timestamptz not null,
  sent_at timestamptz,
  envelope_at timestamptz,
  format_at timestamptz,
  answered_at timestamptz,
  overdue_at timestamptz
)`);
registerDdl(`create index if not exists eligibility_file_batch on eligibility_file (agency_id, batch_id, number)`);
// Every message of a file exchange, unchanged, with its fingerprint (ELIG-063). One that matches no question waits here for a person (ELIG-061).
registerDdl(`create table if not exists eligibility_message (
  id uuid primary key default gen_random_uuid(),
  agency_id uuid not null references agency(id) on delete cascade,
  payer_id uuid,
  batch_id uuid,
  file_id uuid,
  direction text not null,
  kind text not null,
  file_name text not null,
  route text not null,
  sha256 text not null,
  content text not null,
  at timestamptz not null,
  unmatched text,
  reviewed_at timestamptz,
  reviewed_by text,
  review_note text
)`);
registerDdl(`create index if not exists eligibility_message_of on eligibility_message (agency_id, batch_id, at)`);

export interface FileRow {
  id: string; batch_id: string; payer_id: string; connection_id: string; route: string; number: number; file_name: string; interchange_control: string; group_control: string; inquiries: number; state: string;
  attempts: number; test_file: boolean; simulated: boolean; problem: string | null; built_at: Date; sent_at: Date | null; envelope_at: Date | null; format_at: Date | null; answered_at: Date | null; overdue_at: Date | null;
}

const fileRows = (agencyId: string, batchId: string) => query<FileRow>(`select * from eligibility_file where agency_id = $1 and batch_id = $2 order by number`, [agencyId, batchId]);
const fileRow = async (agencyId: string, id: string) => (await query<FileRow>(`select * from eligibility_file where agency_id = $1 and id = $2`, [agencyId, id]))[0];
const setFile = (agencyId: string, id: string, patch: Partial<Record<keyof FileRow, unknown>>) => {
  const keys = Object.keys(patch) as Array<keyof FileRow>;
  return query(`update eligibility_file set ${keys.map((k, i) => `${k} = $${i + 3}`).join(', ')} where agency_id = $1 and id = $2`, [agencyId, id, ...keys.map((k) => patch[k])]);
};
const keep = (ctx: Ctx, m: { payerId: string | null; batchId?: string | null; fileId?: string | null; direction: 'out' | 'in'; kind: string; fileName: string; route: string; content: string; unmatched?: string | null }) =>
  query<{ id: string }>(`insert into eligibility_message (agency_id, payer_id, batch_id, file_id, direction, kind, file_name, route, sha256, content, at, unmatched) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) returning id`,
    [ctx.agency.id, m.payerId, m.batchId ?? null, m.fileId ?? null, m.direction, m.kind, m.fileName, m.route, sha(m.content), textFile(ctx.agency.id, m.content), now(), m.unmatched ?? null]);

/** The payer's way of taking batch files, when it has one: a connection that names eligibility (270) and moves files. */
export async function fileConnection(ctx: Ctx, payerId: string): Promise<RecordRow | null> {
  const c = await connectionFor(ctx, payerId, '270');
  return c && list(c.transactions).includes('270') && ['sftp', 'ftps', 'availity', 'https', 'manual'].includes(str(c.route || 'sftp')) ? c : null;
}

const oneByOne = (p: Awaited<ReturnType<typeof prepare>>) => p.payer.eligibility_one_type === true && p.serviceTypes.length > 1;
/** What a file asks about. A payer that takes one service type in an inquiry is asked about the plan as a whole, or the first one, and the check names the others. */
export const fileTypes = (payer: Row, types: string[]): { asked: string[]; left: string[] } => { if (payer.eligibility_one_type !== true || types.length < 2) return { asked: types, left: [] }; const one = types.includes('30') ? '30' : types[0]!; return { asked: [one], left: types.filter((t) => t !== one) }; };
interface Ready { index: number; item: BatchItem; prepared: Awaited<ReturnType<typeof prepare>> }

/**
 * Takes the waiting members of a batch whose payer is asked by file, builds the files and sends them. The members it takes are marked "waiting";
 * the rest stay queued and are asked one at a time. Safe to run again: a member already in a file is not queued any more.
 */
export async function sendByFile(ctx: Ctx, batch: Row, items: BatchItem[], deps: ServiceDeps = {}): Promise<void> {
  if ((batch.criteria as Row | null)?.way === 'live') return;
  const serviceTypes = str(batch.service_type).split(',').filter(Boolean);
  const byPayer = new Map<string, { connection: RecordRow; members: Ready[] }>();
  const none = new Set<string>();
  for (const [index, item] of items.entries()) {
    if (item.state !== 'queued') continue;
    let prepared: Ready['prepared'];
    try { prepared = await prepare(ctx, { memberId: item.member_id, payerId: str(batch.payer_id) || null, serviceDate: str(batch.service_date).slice(0, 10) || null, serviceTypes, system: true }); } catch { continue; } // asked one at a time, which records why it could not be
    const payerId = str(prepared.payer.id);
    if (none.has(payerId)) continue;
    // Several service types for a payer that takes one in an inquiry are asked on the line where that is possible: a file holds one question for each member.
    if (oneByOne(prepared) && !['manual'].includes(prepared.transport)) continue;
    let group = byPayer.get(payerId);
    if (!group) {
      const connection = await fileConnection(ctx, payerId);
      if (!connection) { none.add(payerId); continue; }
      byPayer.set(payerId, group = { connection, members: [] });
    }
    group.members.push({ index, item, prepared });
  }
  let number = (await fileRows(ctx.agency.id, str(batch.id))).length;
  for (const [payerId, group] of byPayer) {
    const limit = Math.max(1, Number(group.members[0]!.prepared.payer.eligibility_batch_limit) || DEFAULT_FILE_LIMIT);
    for (let at = 0; at < group.members.length; at += limit) {
      number += 1;
      await buildAndSend(ctx, batch, items, payerId, group.connection, group.members.slice(at, at + limit), number, deps);
    }
  }
}

const skip = async (ctx: Ctx, batchId: string, items: BatchItem[], index: number, message: string) => setItem(ctx, batchId, items, index, { state: 'skipped', message });
export async function setItem(ctx: Ctx, batchId: string, items: BatchItem[] | null, index: number, patch: Partial<BatchItem>): Promise<void> {
  if (items) items[index] = { ...items[index]!, ...patch };
  await query(`update o_eligibility_batch set items = jsonb_set(items, $3::text[], (items -> $4::int) || $5::jsonb), updated_at = $6 where id = $1 and agency_id = $2`, [batchId, ctx.agency.id, [String(index)], index, JSON.stringify(patch), now()]);
}

async function buildAndSend(ctx: Ctx, batch: Row, items: BatchItem[], payerId: string, connection: RecordRow, members: Ready[], number: number, deps: ServiceDeps): Promise<void> {
  const batchId = str(batch.id);
  const partner = await partnerOf(ctx, connection, '270');
  const settings = eligibilitySettings(ctx);
  const gate = partner.route === 'manual' ? null : await sendGate(ctx.agency, { what: 'eligibility', payerId });
  const simulated = gate?.go === 'simulate';
  // What stops a real file from leaving is said before one is built: the connection's setup, the approved route and the agency's own switch.
  let stop = ''; let approver: string | null = null; const automatic = Boolean((batch.criteria as Row | null)?.automatic);
  if (gate?.go === 'stop') stop = gate.message ?? 'Nothing was sent.';
  else if (!simulated) {
    const gaps = readiness(partner, '270');
    if (gaps.length) stop = `The connection is not complete. Missing: ${gaps.join('; ')}.`;
    else if (!settings.simulatorAllowed) {
      const { sendingRoute, routeTakes } = await import('../billing/route-register.js'); const route = await sendingRoute(ctx, payerId, 'eligibility'); approver = str(route?.approved_by) || null;
      if (!route || !['direct_edi', 'clearinghouse'].includes(str(route.route_type))) stop = 'No approved electronic eligibility route is on file for this payer. Complete it under Billing setup, Routes.';
      else if (!routeTakes(route, 'batch', str(members[0]!.prepared.payer.type))) stop = `Route ${str(route.number)} is approved for real-time checks only. Batch files need their own approval under Billing setup, Routes.`;
    }
  }
  if (stop) { for (const m of members) await skip(ctx, batchId, items, m.index, stop); return; }

  const fileId = randomUUID();
  const control = await nextControlNumber(ctx.agency.id);
  const at = now();
  const delimiter = partner.profile.delimiters?.segment ?? '~';
  let envelope: string[] | null = null;
  const bodies: string[] = [];
  const taken: Array<{ member: Ready; checkId: string }> = [];
  for (const m of members) {
    const { member, coverage, payer, serviceDate, serviceTypes } = m.prepared;
    if (!simulated && partner.route !== 'manual' && !(await served(ctx.agency.id, str(member.id)))) { await skip(ctx, batchId, items, m.index, 'This person has no referral, case, appointment or service at the agency. A payer is asked only about people the agency serves.'); continue; }
    const kept = await planLimit(ctx.agency.id, str(member.id), str(payer.id)); if (kept) { await skip(ctx, batchId, items, m.index, planLimitWords(kept)); continue; }
    const st = String(bodies.length + 1).padStart(4, '0');
    const check = await createRecord(ctx, 'eligibility_check', {
      member_id: member.id, payer_id: payer.id, coverage_id: coverage?.id ?? null, service_date: serviceDate, service_type: serviceTypes.join(','), status: 'pending', method: 'batch_file',
      test_check: partner.envelope.usage === 'T' && !simulated, run_at: at.toISOString(), ...(automatic ? { scheduled_by: settings.scheduleApprovedBy ?? '', route_approved_by: approver } : { run_by: batch.requested_by ?? ctx.user.id }), idempotency_key: `batch:${batchId}:${str(member.id)}:${fileId}`,
      batch_id: batchId, run_reason: str(batch.kind) === 'monthly' ? 'monthly' : 'batch', subscriber_id_sent: m.prepared.subscriberId, headline: 'In a file to the payer, waiting for the answer.',
    }, { system: true });
    let built;
    try {
      built = build270({ ...m.prepared.request, serviceTypeCodes: fileTypes(payer, serviceTypes).asked, sender: { id: partner.envelope.senderId || 'SUPPORTSYNC', qualifier: partner.envelope.senderQualifier }, receiver: { id: partner.envelope.receiverId || str(payer.payer_id), qualifier: partner.envelope.receiverQualifier }, groupReceiver: partner.envelope.applicationReceiver || undefined, usage: partner.envelope.usage, delimiters: partner.profile.delimiters, controlNumber: control, referenceId: str(check.number), at });
    } catch (error) {
      await updateRecord(ctx, 'eligibility_check', check.id, { status: 'error', headline: 'The question could not be put in a file.', reject_reason: (error as Error).message }, { system: true });
      await setItem(ctx, batchId, items, m.index, { state: 'failed', check_id: check.id, message: (error as Error).message });
      continue;
    }
    const segments = built.x12.split(delimiter).map((s) => s.replace(/^[\r\n]+/, '')).filter(Boolean);
    const element = segments[0]!.charAt(3);
    const transaction = segments.slice(2, -2).map((s) => numbered(s, element, st));
    envelope ??= segments;
    bodies.push(transaction.join(delimiter) + delimiter);
    const single = [...segments.slice(0, 2), ...transaction, ...segments.slice(-2)].join(delimiter) + delimiter;
    await updateRecord(ctx, 'eligibility_check', check.id, { request_x12: single, trace_number: built.traceNumber, attempts: 1 }, { system: true });
    await setItem(ctx, batchId, items, m.index, { state: 'waiting', check_id: check.id, file_id: fileId, st, message: null, result: null, result_label: null });
    taken.push({ member: m, checkId: check.id });
  }
  if (!envelope) return;
  const element = envelope[0]!.charAt(3);
  const trailer = envelope.slice(-2).map((s) => (s.startsWith(`GE${element}`) ? s.replace(/^(GE.)1(?=\D)/, `$1${bodies.length}`) : s));
  const x12 = envelope.slice(0, 2).join(delimiter) + delimiter + bodies.join('') + trailer.join(delimiter) + delimiter;
  const short = str(members[0]!.prepared.payer.short_name || members[0]!.prepared.payer.name).replace(/[^A-Za-z0-9]+/g, '').slice(0, 12) || 'payer';
  const fileName = `270_${short}_${at.toISOString().replace(/\D/g, '').slice(0, 14)}_${control}.x12`;
  await query(`insert into eligibility_file (id, agency_id, batch_id, payer_id, connection_id, route, number, file_name, interchange_control, group_control, inquiries, state, test_file, simulated, built_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'built',$12,$13,$14)`,
    [fileId, ctx.agency.id, batchId, payerId, connection.id, partner.route, number, fileName, String(control).padStart(9, '0'), String(control), bodies.length, partner.envelope.usage === 'T', simulated, at]);
  await keep(ctx, { payerId, batchId, fileId, direction: 'out', kind: '270', fileName, route: partner.route, content: x12 });
  await sendOne(ctx, fileId, deps);
}

const outText = async (agencyId: string, fileId: string) => (await query<{ content: string }>(`select content from eligibility_message where agency_id = $1 and file_id = $2 and direction = 'out' order by at limit 1`, [agencyId, fileId]))[0]?.content ?? null;

/** Sends a built file. A server that does not take it keeps it here for the next run, up to five tries; then its members can be run again. */
export async function sendOne(ctx: Ctx, fileId: string, deps: ServiceDeps = {}): Promise<void> {
  const file = await fileRow(ctx.agency.id, fileId);
  if (!file || file.state !== 'built' || file.route === 'manual') return;
  const text = await outText(ctx.agency.id, fileId); if (!text) return;
  if (file.simulated) {
    await setFile(ctx.agency.id, fileId, { state: 'sent', sent_at: now(), attempts: file.attempts + 1, problem: null });
    await answerSimulated(ctx, file, text, deps);
    return;
  }
  const sent = await sendFile(ctx, file.payer_id, '270', { name: file.file_name, text });
  if (sent.ok) { await setFile(ctx.agency.id, fileId, { state: 'sent', sent_at: now(), attempts: file.attempts + 1, problem: null }); return; }
  const attempts = file.attempts + 1;
  await setFile(ctx.agency.id, fileId, { attempts, problem: sent.message });
  if (attempts >= ATTEMPTS) await failFile(ctx, { ...file, attempts }, 'failed', `The file could not be sent. ${sent.message}`);
}

/** A person carried the file to the payer's website themselves (route "by hand"). */
export async function markFileSent(ctx: Ctx, fileId: string): Promise<void> {
  const file = await fileRow(ctx.agency.id, fileId); if (!file) throw notFound('File');
  if (file.route !== 'manual' || file.state !== 'built') throw badRequest('This file is not waiting to be uploaded by hand.');
  await setFile(ctx.agency.id, fileId, { state: 'sent', sent_at: now() });
  await refresh(ctx, file.batch_id);
}

/** A demo agency sends nothing: the payer's answers are made up and go through the same reading as real ones. */
async function answerSimulated(ctx: Ctx, file: FileRow, text: string, deps: ServiceDeps): Promise<void> {
  const { transactions } = splitTransactions(text);
  const answers: string[] = [];
  for (const one of transactions) { try { answers.push(simulate271(one, { at: now() }).x12); } catch { /* the simulated payer stays silent for this member */ } }
  if (!answers.length) return;
  await takeEligibilityFile(ctx, joinInterchange(answers), { fileName: `271_simulated_${file.file_name}`, payerId: file.payer_id, route: 'simulated' }, deps);
}

/** Ends every member still waiting on a file that will get no answer. */
async function failFile(ctx: Ctx, file: FileRow, state: string, why: string): Promise<void> {
  await setFile(ctx.agency.id, file.id, { state, problem: why.slice(0, 500) });
  await failItems(ctx, file.batch_id, (i) => i.file_id === file.id, why, state === 'failed' ? 'error' : 'rejected');
}
async function failItems(ctx: Ctx, batchId: string, which: (i: BatchItem) => boolean, why: string, status: 'error' | 'rejected'): Promise<void> {
  const [batch] = await query<{ items: BatchItem[] }>(`select items from o_eligibility_batch where id = $1 and agency_id = $2`, [batchId, ctx.agency.id]);
  for (const [index, item] of (batch?.items ?? []).entries()) {
    if (item.state !== 'waiting' || !which(item) || !item.check_id) continue;
    await updateRecord(ctx, 'eligibility_check', item.check_id, { status, active: null, headline: status === 'error' ? 'The question never reached the payer.' : 'The payer’s system did not accept the request, so it did not look the member up.', reject_reason: why.slice(0, 1000) }, { system: true });
    await setItem(ctx, batchId, null, index, { state: 'failed', result: status, result_label: status === 'error' ? 'Not sent' : 'Not accepted', message: why.slice(0, 300) });
  }
}

/** Counts the members again and says where the batch stands, keeping the time of each step (ELIG-058). */
export async function refresh(ctx: Ctx, batchId: string): Promise<void> {
  const [batch] = await query<{ items: BatchItem[]; status: string; history: Array<{ state: string; at: string }> | null; finished_at: Date | null }>(`select items, status, history, finished_at from o_eligibility_batch where id = $1 and agency_id = $2`, [batchId, ctx.agency.id]);
  if (!batch) return;
  const files = await fileRows(ctx.agency.id, batchId);
  const items = batch.items ?? [];
  const is = (p: (i: BatchItem) => boolean) => items.filter(p).length;
  const waiting = is((i) => i.state === 'waiting'); const queued = is((i) => i.state === 'queued');
  let status = batch.status;
  // While some members are still being asked one at a time, the batch is running.
  if (status !== 'cancelled' && !queued && (files.length || waiting)) {
    const open = files.filter((f) => items.some((i) => i.file_id === f.id && i.state === 'waiting'));
    if (waiting) {
      const least = ['built', 'sent', 'envelope_acknowledged', 'format_accepted'].find((s) => open.some((f) => f.state === s));
      status = open.some((f) => f.overdue_at) ? 'answer_overdue' : open.some((f) => f.answered_at) || is((i) => i.state === 'done') ? 'partly_answered' : least ?? 'sent';
    } else {
      const all = (s: string) => files.every((f) => f.state === s);
      status = all('rejected_envelope') ? 'rejected_envelope' : all('rejected') ? 'rejected' : all('failed') ? 'failed' : is((i) => i.state === 'failed' || i.state === 'skipped') ? 'completed_with_problems' : 'completed';
    }
  }
  const history = [...(batch.history ?? [])];
  if (status !== batch.status) history.push({ state: status, at: now().toISOString() });
  const over = !waiting && !queued && status !== 'running' && status !== 'queued';
  await query(
    `update o_eligibility_batch set status = $3, history = $4::jsonb, done = $5, active_count = $6, inactive_count = $7, not_found_count = $8, failed_count = $9, skipped_count = $10, changed_count = $11, finished_at = $12, updated_at = $13 where id = $1 and agency_id = $2`,
    [batchId, ctx.agency.id, status, JSON.stringify(history), items.length - waiting - queued, is((i) => i.result === 'active'), is((i) => i.result === 'inactive'), is((i) => i.result === 'not_found'), is((i) => i.state === 'failed'), is((i) => i.state === 'skipped'), is((i) => i.changed), over ? batch.finished_at ?? now() : null, now()],
  );
}

// ---------- What comes back ----------

/** The transactions of an interchange, each in an envelope of its own. One transaction that answers several people is split, one person each. */
export function splitTransactions(text: string): { transactions: string[] } {
  const { segments, delimiters } = parseX12(text);
  const raw = text.replace(/^\uFEFF/, '').trimStart().split(delimiters.segment).map((s) => s.replace(/[\r\n]+/g, '')).filter((s) => s.trim());
  const isa = segments.findIndex((s) => s.id === 'ISA'); const gs = segments.findIndex((s) => s.id === 'GS');
  const transactions: string[] = [];
  const wrap = (body: string[]) => {
    const first = segments[isa]!; const group = segments[gs];
    const st = body[0]!.split(delimiters.element)[2] ?? '0001';
    const se = ['SE', String(body.length + 1), st].join(delimiters.element);
    const tail = [['GE', '1', el(group, 6)].join(delimiters.element), ['IEA', '1', el(first, 13)].join(delimiters.element)];
    return [raw[isa]!, raw[gs]!, ...body, se, ...tail].join(delimiters.segment) + delimiters.segment;
  };
  for (let i = 0; i < segments.length; i += 1) {
    if (segments[i]!.id !== 'ST') continue;
    const end = segments.findIndex((s, j) => j > i && s.id === 'SE'); if (end < 0) break;
    const body = raw.slice(i, end);
    const level = (s: Segment) => (s.id === 'HL' ? el(s, 3) : '');
    const people: number[] = []; for (let j = i; j < end; j += 1) if (level(segments[j]!) === '22') people.push(j - i);
    if (people.length <= 1) transactions.push(wrap(body));
    else { const head = body.slice(0, people[0]); people.forEach((p, n) => transactions.push(wrap([...head, ...body.slice(p, people[n + 1] ?? body.length)]))); }
    i = end;
  }
  return { transactions };
}
/** A transaction's own number stands on its first line (ST02) and its last (SE02). */
const numbered = (segment: string, element: string, number: string): string => {
  const v = segment.split(element);
  if (v[0] === 'ST' || v[0] === 'SE') v[2] = number;
  return v.join(element);
};
/** Puts single-transaction interchanges back into one, for the simulated payer. */
function joinInterchange(singles: string[]): string {
  const sep = singles[0]!.charAt(105) || '~';
  const parts = singles.map((s) => s.split(sep).filter((x) => x.trim()));
  const first = parts[0]!; const element = first[0]!.charAt(3);
  const bodies = parts.flatMap((p, n) => p.slice(2, -2).map((x) => numbered(x, element, String(n + 1).padStart(4, '0'))));
  const trailer = first.slice(-2).map((x) => (x.startsWith(`GE${element}`) ? x.split(element).map((v, k) => (k === 1 ? String(parts.length) : v)).join(element) : x));
  return [...first.slice(0, 2), ...bodies, ...trailer].join(sep) + sep;
}

export interface Taken { kind: '271' | '999' | 'TA1'; message: string }

/**
 * Reads a file that came back from a payer when it belongs to eligibility, and says what it did. Null for any other file, which the part of the product it belongs to reads.
 * The same file a second time changes nothing.
 */
export async function takeEligibilityFile(ctx: Ctx, text: string, from: { fileName: string; payerId: string; route: string }, deps: ServiceDeps = {}): Promise<Taken | null> {
  if (!/^\uFEFF?\s*ISA/.test(text.slice(0, 40))) return null;
  let segments: Segment[];
  try { segments = parseX12(text).segments; } catch { return null; }
  const set = el(segments.find((s) => s.id === 'ST'), 1);
  const ta1 = segments.find((s) => s.id === 'TA1');
  const ak1 = segments.find((s) => s.id === 'AK1');
  const kind: Taken['kind'] | null = set === '271' ? '271' : set === '999' && el(ak1, 1) === 'HS' ? '999' : !set && ta1 ? 'TA1' : null;
  if (!kind) return null;
  const cut = x12Incomplete(text); if (cut) throw badRequest(cut);
  const fileOf = async (column: 'interchange_control' | 'group_control', value: string) =>
    (await query<FileRow>(`select * from eligibility_file where agency_id = $1 and payer_id = $2 and ${column} = $3 order by built_at desc limit 1`, [ctx.agency.id, from.payerId, value]))[0];
  const acked = kind === 'TA1' ? await fileOf('interchange_control', parseTA1(text).controlNumber.padStart(9, '0')) : kind === '999' ? await fileOf('group_control', el(ak1, 2).replace(/^0+(?=\d)/, '')) : undefined;
  // A TA1 about a file that is not one of ours here belongs to whoever sent that file.
  if (kind === 'TA1' && !acked) return null;
  const [seen] = await query<{ id: string }>(`select id from eligibility_message where agency_id = $1 and direction = 'in' and sha256 = $2 limit 1`, [ctx.agency.id, sha(text)]);
  if (seen) return { kind, message: 'This file was already read.' };
  const message = (await keep(ctx, { payerId: from.payerId, batchId: acked?.batch_id, fileId: acked?.id, direction: 'in', kind, fileName: from.fileName, route: from.route, content: text }))[0]!;
  const unmatched = async (why: string) => {
    await query(`update eligibility_message set unmatched = $3 where agency_id = $1 and id = $2`, [ctx.agency.id, message.id, why]);
    await tellBilling(ctx, { subject: 'Review an eligibility answer that matches no question', description: why, source_key: `eligibility_unmatched:${message.id}` });
    return { kind, message: why };
  };

  if (kind === 'TA1') {
    const ack = parseTA1(text);
    if (ack.accepted) { if (acked!.state === 'sent' || acked!.state === 'built') await setFile(ctx.agency.id, acked!.id, { state: 'envelope_acknowledged', envelope_at: now(), sent_at: acked!.sent_at ?? now() }); }
    else await failFile(ctx, acked!, 'rejected_envelope', `The payer rejected the envelope of the file: ${ack.note} (code ${ack.noteCode}).`);
    await refresh(ctx, acked!.batch_id);
    return { kind, message: ack.accepted ? 'The payer accepted the envelope of the file.' : 'The payer rejected the envelope of the file.' };
  }
  if (kind === '999') {
    if (!acked) return unmatched('This acknowledgment (999) names a file that is not on record here.');
    const ack = parse999(text);
    const bad = ack.transactions.filter((t) => ['R', 'M', 'W', 'X'].includes(t.status));
    const whole = ['R', 'M', 'W', 'X'].includes(ack.group.status);
    const why = ack.problems.join(' ') || 'The payer’s system rejected the request as badly formed.';
    await setFile(ctx.agency.id, acked.id, { format_at: now(), envelope_at: acked.envelope_at ?? now() });
    if (whole) await failFile(ctx, acked, 'rejected', why);
    else {
      await setFile(ctx.agency.id, acked.id, { state: 'format_accepted', problem: bad.length ? `${count(bad.length, 'question')} rejected: ${why}`.slice(0, 500) : null });
      if (bad.length) await failItems(ctx, acked.batch_id, (i) => i.file_id === acked.id && bad.some((t) => t.controlNumber === i.st), why, 'rejected');
    }
    await refresh(ctx, acked.batch_id);
    return { kind, message: whole ? 'The payer rejected the whole file.' : bad.length ? `The payer rejected ${count(bad.length, 'question')} of the file.` : 'The payer accepted the format of the file.' };
  }

  // 271: each answer goes to the question with its trace number. A name is never used.
  let matched = 0; let repeated = 0; const lost: string[] = [];
  const touched = new Map<string, string>(); // file id -> batch id
  for (const one of splitTransactions(text).transactions) {
    let parsed;
    try { parsed = parse271(one); } catch (error) { lost.push((error as Error).message); continue; }
    const traces = [...(parsed.subscriber?.traces ?? []), ...(parsed.dependent?.traces ?? [])].map((t) => t.number).filter(Boolean);
    const [hit] = await query<{ id: string }>(`select id from o_eligibility_check where agency_id = $1 and payer_id = $2 and method = 'batch_file' and trace_number = any($3::text[]) and deleted_at is null order by created_at desc limit 1`, [ctx.agency.id, from.payerId, traces]);
    if (!hit) { lost.push(traces[0] ? `Trace number ${traces[0]} is on no question here.` : 'The answer carries no trace number.'); continue; }
    const check = await getRecord(ctx, 'eligibility_check', hit.id, { system: true, audit: false });
    // A question that already has its answer keeps it; a late answer to one given up on is still read.
    if (check.status !== 'pending') { repeated += 1; continue; }
    matched += 1;
    await answerCheck(ctx, check, one, from.fileName);
    const fileId = await noteAnswer(ctx, check);
    if (fileId) touched.set(fileId, str(check.batch_id));
  }
  for (const [fileId, batchId] of touched) {
    const [batch] = await query<{ items: BatchItem[] }>(`select items from o_eligibility_batch where id = $1 and agency_id = $2`, [batchId, ctx.agency.id]);
    const left = (batch?.items ?? []).filter((i) => i.file_id === fileId && i.state === 'waiting').length;
    await setFile(ctx.agency.id, fileId, { state: left ? 'partly_answered' : 'answered', answered_at: now(), overdue_at: null });
    await query(`update eligibility_message set batch_id = $3, file_id = $4 where agency_id = $1 and id = $2`, [ctx.agency.id, message.id, batchId, fileId]);
    await refresh(ctx, batchId);
    if (!left) { const { closeTask } = await import('../clinical/common.js'); await closeTask(ctx, `eligibility_overdue:${fileId}`); }
  }
  if (lost.length) await unmatched(`${count(lost.length, 'answer')} in ${from.fileName} matched no question. ${lost.slice(0, 5).join(' ')}`);
  return { kind, message: [`${count(matched, 'answer')} read`, repeated ? `${count(repeated, 'answer')} already on file` : '', lost.length ? `${count(lost.length, 'answer')} waiting for review` : ''].filter(Boolean).join(', ') + '.' };
}

/** Writes a check's result on its line in the batch. Returns the file the member was in, when it was one. */
export async function noteAnswer(ctx: Ctx, check: RecordRow): Promise<string | null> {
  if (!check.batch_id) return null;
  const [batch] = await query<{ items: BatchItem[] }>(`select items from o_eligibility_batch where id = $1 and agency_id = $2`, [check.batch_id, ctx.agency.id]);
  const index = batch?.items.findIndex((i) => i.check_id === check.id) ?? -1;
  if (index < 0) return null;
  const after = await getRecord(ctx, 'eligibility_check', check.id, { system: true, audit: false });
  const { statusLabels } = await import('./changes.js');
  const status = str(after.status);
  await setItem(ctx, str(check.batch_id), null, index, { state: ['active', 'inactive', 'not_found'].includes(status) ? 'done' : 'failed', result: status, result_label: statusLabels[status] ?? status, message: str(after.headline) || null, changed: Boolean(after.has_changes) });
  return batch!.items[index]!.file_id ?? null;
}

/** One answer from a file, read and applied exactly like an answer on the line. */
async function answerCheck(ctx: Ctx, check: RecordRow, x12: string, reference: string): Promise<void> {
  const row = async (table: 'o_member' | 'o_coverage' | 'o_payer', id: unknown) => (id ? (await query<Row>(`select * from ${table} where agency_id = $1 and id = $2`, [ctx.agency.id, id]))[0] ?? null : null);
  const [member, coverage, payer] = await Promise.all([row('o_member', check.member_id), row('o_coverage', check.coverage_id), row('o_payer', check.payer_id)]);
  if (!member || !payer) return;
  await settle(ctx, check, { member, coverage, payer, serviceDate: str(check.service_date).slice(0, 10), settings: eligibilitySettings(ctx), subscriberId: str(check.subscriber_id_sent), practice: check.test_check === true, traceNumber: str(check.trace_number), leadId: null,
    more: fileTypes(payer, str(check.service_type).split(',').filter(Boolean)).left.map((code) => ({ code, traceNumber: '', x12: null, why: 'This payer takes one service type per inquiry, so the file did not ask about it.' })) }, { x12, reference }, {});
}

async function tellBilling(ctx: Ctx, task: { subject: string; description: string; source_key: string }): Promise<void> {
  try {
    const { billingOwner } = await import('../billing/visit-link.js'); const owner = await billingOwner(ctx);
    if (owner) await createTask(ctx, { subject: task.subject, description: task.description, assignee_id: owner, due_date: todayIn(ctx.agency.timezone), priority: 'high', source: 'Eligibility', source_key: task.source_key });
  } catch (error) { console.error('The eligibility follow-up could not be made', (error as Error).message); }
}

/** The hourly job for one agency: files that could not be sent are tried again, and a file with no answer after the set time gets a follow-up (ELIG-060). */
export async function workFiles(ctx: Ctx, deps: ServiceDeps = {}): Promise<{ sent: number; overdue: number }> {
  const out = { sent: 0, overdue: 0 };
  for (const f of await query<{ id: string; batch_id: string }>(`select id, batch_id from eligibility_file where agency_id = $1 and state = 'built' and route <> 'manual' order by built_at`, [ctx.agency.id])) {
    await sendOne(ctx, f.id, deps); await refresh(ctx, f.batch_id); out.sent += 1;
  }
  const hours = eligibilitySettings(ctx).answerHours;
  const late = await query<FileRow>(`select * from eligibility_file where agency_id = $1 and state in ('sent', 'envelope_acknowledged', 'format_accepted', 'partly_answered') and overdue_at is null and sent_at < $2`, [ctx.agency.id, new Date(now().getTime() - hours * 3600_000)]);
  for (const f of late) {
    await setFile(ctx.agency.id, f.id, { overdue_at: now() }); await refresh(ctx, f.batch_id); out.overdue += 1;
    const payer = await getRecord(ctx, 'payer', f.payer_id, { system: true, audit: false }).catch(ifMissing(null));
    await tellBilling(ctx, { subject: `Ask ${str(payer?.short_name) || str(payer?.name) || 'the payer'} about an eligibility file with no answer`, description: `${f.file_name} was sent more than ${count(hours, 'hour')} ago with ${count(f.inquiries, 'question')} and ${f.state === 'partly_answered' ? 'not every answer has' : 'no answer has'} arrived.`, source_key: `eligibility_overdue:${f.id}` });
  }
  return out;
}

export async function cancelFiles(ctx: Ctx, batchId: string): Promise<void> {
  for (const f of await fileRows(ctx.agency.id, batchId)) if (f.state === 'built') await failFile(ctx, f, 'failed', 'The batch was canceled before the file was sent.');
}

/** What the batch page shows: each file with its steps, and every message of the exchange. */
export async function batchFiles(ctx: Ctx, batchId: string): Promise<{ files: Array<FileRow & { payer_name: string }>; messages: Row[] }> {
  const files = await query<FileRow & { payer_name: string }>(`select f.*, coalesce(p.short_name, p.name) as payer_name from eligibility_file f join o_payer p on p.id = f.payer_id and p.agency_id = f.agency_id where f.agency_id = $1 and f.batch_id = $2 order by f.number`, [ctx.agency.id, batchId]);
  const messages = await query<Row>(`select id, file_id, direction, kind, file_name, route, at, unmatched from eligibility_message where agency_id = $1 and batch_id = $2 order by at`, [ctx.agency.id, batchId]);
  return { files, messages };
}

export async function unmatchedAnswers(ctx: Ctx, options: { reviewed?: boolean } = {}): Promise<Row[]> {
  return query<Row>(`select m.id, m.at, m.file_name, m.kind, m.route, m.unmatched, m.reviewed_at, m.review_note, coalesce(p.short_name, p.name) as payer_name from eligibility_message m left join o_payer p on p.id = m.payer_id and p.agency_id = m.agency_id
     where m.agency_id = $1 and m.unmatched is not null and ($2 or m.reviewed_at is null) order by m.at desc limit 500`, [ctx.agency.id, Boolean(options.reviewed)]);
}
export async function messageContent(ctx: Ctx, id: string): Promise<{ name: string; content: string }> {
  const [m] = await query<{ file_name: string; content: string }>(`select file_name, content from eligibility_message where agency_id = $1 and id = $2`, [ctx.agency.id, id]);
  if (!m) throw notFound('File');
  return { name: m.file_name, content: m.content };
}
/** A person looked at an answer that matched nothing and says what they did about it. */
export async function reviewUnmatched(ctx: Ctx, id: string, note: string): Promise<void> {
  if (!note.trim()) throw badRequest('Say what you did about this answer.');
  const done = await query(`update eligibility_message set reviewed_at = $3, reviewed_by = $4, review_note = $5 where agency_id = $1 and id = $2 and unmatched is not null and reviewed_at is null returning id`, [ctx.agency.id, id, now(), ctx.user.id, note.trim().slice(0, 500)]);
  if (!done.length) throw new HttpError(409, 'conflict', 'This answer was already reviewed.');
  const { closeTask } = await import('../clinical/common.js'); await closeTask(ctx, `eligibility_unmatched:${id}`);
}
