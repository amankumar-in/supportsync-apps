// Files that come back from a payer or clearinghouse: the 999 (file readable or not), the 277CA
// (each claim accepted for processing or rejected) and the 835 (payment). Every file is kept as
// received; the same file is never applied twice.
import { dayIn } from '../../lib/agency-date.js';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict } from '../../lib/errors.js';
import type { RecordRow } from '../../platform/types.js';
import { parse277CA, parse999, statusRejects, type Ack277, type Ack999 } from './edi-acks.js';
import { reasonsOf277, reasonsOf999, reasonText, type RejectionReason } from './rejection-words.js';
import { parse835 } from './edi835.js';
import { importRemit, openWorkItem, settleFollowUp } from './posting.js';
import { create, find, get, logBilling, n, rows, sha256, today, update, type Row } from './store.js';
import { countAnswers } from './batch-work.js';
import { parseX12, x12Incomplete } from './x12.js';

const SENT = ['submitted', 'accepted'];
const REFUSED = ['R', 'M', 'W', 'X'];
const WITH_FILE = 'Nothing is known to be wrong with this claim: the payer refused the whole file. Return it to draft, approve it and add it to a new batch.';

/** The payer refused the file, so every claim in it goes back to billing as work to do, also those the answer does not name. */
async function refuseWithFile(ctx: Ctx, submission: Row, status: string, words: string) {
  const text = `The payer did not accept the file, so it took none of its claims: ${words}.`;
  await update(ctx, 'claim_submission', submission.id, { ack_999_at: now().toISOString(), ack_999_result: words.slice(0, 250), status: 'rejected', errors: text });
  await rejectClaim(ctx, submission, '999', status, text, WITH_FILE, true);
}

/** Claims of a file that was refused earlier and that still read “Sent”. */
export async function refusedFileClaims(ctx: Ctx): Promise<number> {
  const found = await query<{ id: string; result: string }>(
    `select s.id, b.ack_999_result as result from o_claim_submission s join o_billing_batch b on b.id = s.batch_record_id and b.agency_id = s.agency_id join o_claim c on c.id = s.claim_id and c.agency_id = s.agency_id
      where s.agency_id = $1 and s.deleted_at is null and c.deleted_at is null and s.route = 'edi_837p' and s.status in ('transmitted', 'received') and c.status = 'submitted' and b.status = 'rejected' and b.ack_999_result like 'Rejected%'`, [ctx.agency.id]);
  for (const f of found) await refuseWithFile(ctx, await get(ctx, 'claim_submission', f.id), 'R', f.result);
  return found.length;
}

export async function rejectClaim(ctx: Ctx, submission: Row, source: '999' | '277CA' | 'Payer', codes: string, text: string, suggestion = 'The claim was rejected before the payer processed it. Return it to draft, fix the problem in the message, approve it, and add it to a new batch.', /** Refused with its file, not for anything on the claim: it may go again unchanged. */ withFile = false): Promise<RecordRow | null> {
  const claim = await get(ctx, 'claim', submission.claim_id);
  // A claim the payer has already processed is not pushed back by a late or repeated acknowledgment.
  if (['adjudicated', 'closed', 'voided', 'superseded'].includes(String(claim.status))) return null;
  const { contentOf } = await import('./claims.js'); await update(ctx, 'claim', claim.id, { status: 'rejected', rejected_content: !withFile && claim.snapshot ? contentOf(claim.snapshot) : null }, `${source} rejection`);
  const contract = await find(ctx, 'payer_contract', claim.contract_id);
  return openWorkItem(ctx, {
    type: 'rejection', claim, lineId: null, remittanceLineId: null, submissionId: submission.id, codes, text, rootCause: 'missing_information',
    suggestion,
    amount: n(claim.total_charge), receivedOn: today(ctx), deadlineDays: n(contract?.correction_days) || null,
  });
}

/** The number of the service line that carries a control number we sent (the charge's number). */
const lineNumbers = (claim: Row) => { const lines = ((claim.snapshot as { lines?: Array<{ controlNumber?: string; lineNumber?: number }> } | null)?.lines ?? []); return (control: string | null) => lines.find((l) => control && l.controlNumber === control)?.lineNumber; };

async function apply999(ctx: Ctx, acks: Ack999[]) {
  const results: Row[] = []; const exceptions: string[] = [];
  for (const ack of acks) {
    const submissions = await rows(ctx, 'claim_submission', `t.group_control = $2 and t.route = 'edi_837p'`, [ack.groupControl]);
    if (!submissions.length) { exceptions.push(`No file on record has group control number ${ack.groupControl}. Nothing was changed.`); continue; }
    const touched = new Set<string>();
    const answered = new Set<string>();
    const refused = REFUSED.includes(ack.groupStatus);
    for (const set of ack.sets) {
      const mine = submissions.filter((s) => String(s.set_control) === set.control || Number(s.set_control) === Number(set.control));
      if (!mine.length) { exceptions.push(`Transaction ${set.control} in group ${ack.groupControl} does not match a claim on record.`); continue; }
      for (const s of mine) {
        // In a refused file a transaction without an error of its own is refused with the rest, below.
        if (refused && set.accepted && s.status !== 'test') continue;
        answered.add(s.id);
        if (s.status === 'test') {
          // Acknowledgment of a test file: kept on the submission, nothing else changes.
          await update(ctx, 'claim_submission', s.id, { ack_999_at: now().toISOString(), ack_999_result: `Test file: ${set.statusText}`.slice(0, 250) });
          if (s.batch_record_id) touched.add(s.batch_record_id);
          results.push({ claimId: s.claim_id, batchId: s.batch_record_id, setControl: set.control, accepted: set.accepted, message: `Test file: ${set.statusText}` });
          continue;
        }
        // Errors in single fields say more than "one or more segments have errors", so that sentence stands only where nothing else is known.
        const reasons: RejectionReason[] = set.errors.length ? reasonsOf999(set.errors, s.file_content, set.control) : set.accepted ? [] : (set.reasons.length ? set.reasons : [set.statusText]).map((text) => ({ text, place: null, detail: `999: ${set.statusText}` }));
        const errors = reasons.length > 0; const text = errors ? reasonText(reasons) : set.statusText;
        await update(ctx, 'claim_submission', s.id, { ack_999_at: now().toISOString(), ack_999_result: set.statusText.slice(0, 250), status: set.accepted ? (s.status === 'accepted' ? 'accepted' : 'received') : 'rejected', // Accepted after a refusal: the old words go, they stay in the history of the line.
          errors: set.accepted && !errors ? (s.status === 'rejected' ? null : s.errors ?? null) : text.slice(0, 5000), ...(errors ? { rejection: reasons } : set.accepted && s.status === 'rejected' ? { rejection: null } : {}) });
        if (!set.accepted) await rejectClaim(ctx, s, '999', set.errors.map((e) => `${e.segmentId}:${e.code}`).join(', ') || set.status, text);
        // The latest answer counts: a transaction refused earlier and accepted now is sent again.
        else if (s.status === 'rejected' && (await get(ctx, 'claim', s.claim_id)).status === 'rejected') { await update(ctx, 'claim', s.claim_id, { status: 'submitted', rejected_content: null }, 'Accepted in a later 999'); await settleFollowUp(ctx, await get(ctx, 'claim', s.claim_id), null, 'The file was accepted in a later answer (999)', ['rejection']); }
        if (s.batch_record_id) touched.add(s.batch_record_id);
        results.push({ claimId: s.claim_id, batchId: s.batch_record_id, setControl: set.control, accepted: set.accepted, message: text });
      }
    }
    // A group accepted, as a whole or in part, answers for every transaction it did not list; a refused one refuses them all.
    if (ack.groupAccepted || ack.groupStatus === 'P') {
      for (const s of submissions.filter((x) => !answered.has(x.id) && x.status === 'transmitted')) {
        await update(ctx, 'claim_submission', s.id, { ack_999_at: now().toISOString(), ack_999_result: ack.groupStatusText.slice(0, 250), status: 'received' });
        if (s.batch_record_id) touched.add(s.batch_record_id);
        results.push({ claimId: s.claim_id, batchId: s.batch_record_id, setControl: s.set_control, accepted: true, message: ack.groupStatusText });
      }
    } else if (refused) {
      for (const s of submissions.filter((x) => !answered.has(x.id) && ['transmitted', 'drafted', 'received'].includes(x.status))) {
        await refuseWithFile(ctx, s, ack.groupStatus, ack.groupStatusText);
        if (s.batch_record_id) touched.add(s.batch_record_id);
        results.push({ claimId: s.claim_id, batchId: s.batch_record_id, setControl: s.set_control, accepted: false, message: `Refused with the whole file: ${ack.groupStatusText}` });
      }
    }
    for (const batchId of touched) {
      const b = await get(ctx, 'billing_batch', batchId);
      // An answer that states no result changes nothing; one without counts is given in its own words.
      const said = !ack.groupStatus ? 'The answer can’t be read: it states no result.' : ack.received ? `${ack.groupStatusText} (${ack.acceptedCount} of ${ack.received} accepted)` : ack.groupStatusText;
      await update(ctx, 'billing_batch', batchId, { ack_999_result: `${b.status === 'test_sent' ? 'Test file: ' : ''}${said}`.slice(0, 250), status: b.status === 'test_sent' ? 'test_sent' : refused ? 'rejected' : ack.groupStatus ? 'acknowledged' : b.status });
    }
  }
  return { results, exceptions };
}

async function apply277(ctx: Ctx, acks: Ack277[]) {
  const results: Row[] = []; const exceptions: string[] = [];
  for (const ack of acks) {
    for (const s of [...ack.fileStatuses, ...ack.providerStatuses].filter(statusRejects)) exceptions.push(`The payer rejected at the file or provider level: ${s.categoryText} ${s.message}`);
    for (const c of ack.claims) {
      const claim = (await rows(ctx, 'claim', 't.number = $2', [c.claimNumber], 'limit 1'))[0];
      if (!claim) { exceptions.push(`Claim number ${c.claimNumber || '(none)'} on this file does not match a claim on record. Nothing was changed for it.`); continue; }
      const submission = (await rows(ctx, 'claim_submission', `t.claim_id = $2 and t.status <> 'drafted'`, [claim.id], 'order by t.sent_at desc nulls last, t.created_at desc limit 1'))[0];
      if (submission?.status === 'test') {
        await update(ctx, 'claim_submission', submission.id, { ack_277_at: now().toISOString(), ack_277_result: `Test file: ${c.accepted ? 'accepted for processing' : 'rejected'}`.slice(0, 250), errors: c.accepted ? null : c.summary.slice(0, 5000) });
        results.push({ claimId: claim.id, batchId: submission?.batch_record_id ?? null, claimNumber: claim.number, accepted: c.accepted, payerClaimNumber: null, codes: '', message: `Test file only: ${c.summary}` });
        continue;
      }
      const all = [...c.statuses, ...c.lines.flatMap((l) => l.statuses)];
      // Named without any status is no answer: the claim stays as it is and a person asks.
      if (!all.length) {
        if (submission) await update(ctx, 'claim_submission', submission.id, { ack_277_at: now().toISOString(), ack_277_result: 'Unclear: the claim is named without a status' });
        await update(ctx, 'claim', claim.id, { last_status: 'Unclear: the payer named this claim without a status.', last_status_at: now().toISOString(), last_status_source: '277' });
        exceptions.push(`Claim ${claim.number} is named without a status, so it stays as it was. Ask the payer.`);
        continue;
      }
      const reasons = c.accepted ? [] : reasonsOf277(c, lineNumbers(claim)); const words = reasonText(reasons) || c.summary; const kept = c.accepted ? {} : { errors: words.slice(0, 5000), rejection: reasons };
      const codes = [...new Set(all.map((x) => `${x.category}:${x.status}${x.entity ? `:${x.entity}` : ''}`))].join(', ');
      // A clearinghouse's 277CA says it took the claim and passed it on; the claim waits for the payer's own (BILL-155).
      if (ack.source.kind === 'clearinghouse') {
        if (submission) await update(ctx, 'claim_submission', submission.id, { clearinghouse_ack_at: now().toISOString(), clearinghouse_ack_result: `${c.accepted ? 'Accepted' : 'Rejected'} by ${ack.source.name || 'the clearinghouse'}`.slice(0, 250), ...kept });
        if (!c.accepted && submission) await rejectClaim(ctx, submission, '277CA', codes, `Rejected by the clearinghouse before it reached the payer. ${words}`);
        else if (!c.accepted) exceptions.push(`Claim ${claim.number} was rejected by the clearinghouse, but no record shows it was sent. ${c.summary}`);
        results.push({ claimId: claim.id, batchId: submission?.batch_record_id ?? null, claimNumber: claim.number, accepted: c.accepted, payerClaimNumber: null, codes, from: 'clearinghouse', message: c.accepted ? `Accepted by the clearinghouse and passed to the payer. Waiting for the payer’s acknowledgment. ${c.summary}`.trim() : c.summary });
        continue;
      }
      // The latest answer counts. What the earlier one said stays in the history.
      const before = c.accepted && submission?.status === 'rejected';
      if (submission) await update(ctx, 'claim_submission', submission.id, { ack_277_at: now().toISOString(), ack_277_result: (c.accepted ? (before ? `Accepted for processing. Rejected in an earlier answer: ${submission.errors ?? ''}` : 'Accepted for processing') : 'Rejected').slice(0, 250), status: c.accepted ? 'accepted' : 'rejected', ...(c.accepted ? { errors: before ? null : submission.errors ?? null, ...(before ? { rejection: null } : {}) } : kept) });
      if (c.accepted) {
        const patch: Row = {};
        if (SENT.includes(String(claim.status)) || claim.status === 'approved' || claim.status === 'rejected' || (before && claim.status === 'draft')) Object.assign(patch, { status: 'accepted', rejected_content: null });
        if (c.payerClaimNumber && !claim.payer_claim_number) patch.payer_claim_number = c.payerClaimNumber;
        if (Object.keys(patch).length) await update(ctx, 'claim', claim.id, patch);
        // An earlier rejection of this claim (or of the claim it corrects) is answered by this acceptance.
        await settleFollowUp(ctx, claim, null, `Accepted for processing after correction (277CA)`, ['rejection']);
      } else if (submission) await rejectClaim(ctx, submission, '277CA', codes, words);
      else exceptions.push(`Claim ${claim.number} was rejected by the payer, but no record shows it was sent. ${c.summary}`);
      results.push({ claimId: claim.id, batchId: submission?.batch_record_id ?? null, claimNumber: claim.number, accepted: c.accepted, payerClaimNumber: c.payerClaimNumber, codes, from: 'payer', message: c.summary });
    }
  }
  return { results, exceptions };
}

export type EdiKind = 'ta1' | '999' | '277ca' | '277' | '835';
export interface Ta1 { control: string; code: string; note: string }
/** The payer's answer about the envelope of a file (TA1). It comes alone in an interchange, without a transaction set. */
export function parseTa1(text: string): Ta1[] {
  const clean = text.replace(/^\uFEFF/, '').trim(); if (!clean.startsWith('ISA') || clean.length < 106) return []; const el = clean[3]!; const end = clean[105]!;
  const segs = clean.split(end).map((s) => s.replace(/[\r\n]+/g, '').trim()); return segs.some((s) => s.startsWith(`ST${el}`)) ? [] : segs.filter((s) => s.startsWith(`TA1${el}`)).map((s) => { const x = s.split(el); return { control: x[1] ?? '', code: x[4] ?? '', note: x[5] ?? '' }; });
}
/** Interchange note codes a claims file meets most (X12 TA105). Any other shows its number. */
const TA1_NOTE: Record<string, string> = { '000': 'No error', '001': 'The control numbers in the header and trailer do not match', '002': 'The standard is not supported', '003': 'The version is not supported', '004': 'The segment terminator is not valid', '005': 'The sender qualifier is not valid', '006': 'The sender ID is not valid', '007': 'The receiver qualifier is not valid', '008': 'The receiver ID is not valid', '009': 'The receiver ID is unknown', '010': 'The authorization qualifier is not valid', '011': 'The authorization information is not valid', '012': 'The security qualifier is not valid', '013': 'The security information is not valid', '014': 'The date is not valid', '015': 'The time is not valid', '018': 'The control number is not valid', '020': 'The test indicator is not valid', '021': 'The number of groups is not valid', '022': 'The control characters are not valid', '023': 'The file ended too early', '025': 'The control number was used before', '026': 'The data element separator is not valid', '027': 'The component separator is not valid' };
/** A refused envelope means the payer read none of its claims: they wait to go again in a new batch, unchanged. */
async function applyTa1(ctx: Ctx, acks: Ta1[]) {
  const results: Row[] = []; const exceptions: string[] = []; const { reportFailure } = await import('./claims.js');
  for (const a of acks) {
    const mine = await rows(ctx, 'claim_submission', `ltrim(t.interchange_control, '0') = ltrim($2, '0')`, [a.control]); if (!mine.length) { exceptions.push(`No file on record has interchange control number ${a.control}. Nothing was changed.`); continue; }
    const accepted = a.code === 'A' || a.code === 'E'; const words = `Envelope ${a.code === 'A' ? 'accepted' : a.code === 'E' ? 'accepted with errors' : 'rejected'}${a.note && a.note !== '000' ? `: ${TA1_NOTE[a.note] ?? `note ${a.note}`}` : ''}`; const batches = new Set<string>();
    for (const s of mine) {
      if (s.batch_record_id) batches.add(String(s.batch_record_id)); if (accepted) { await update(ctx, 'claim_submission', s.id, { transport_response: words }); continue; }
      if (!['transmitted', 'test'].includes(String(s.status))) continue; await update(ctx, 'claim_submission', s.id, { status: 'rejected', errors: words, transport_response: words });
      const claim = await get(ctx, 'claim', s.claim_id); if (s.status === 'transmitted' && claim.status === 'submitted') await update(ctx, 'claim', claim.id, { status: 'approved', batch_id: null, submitted_at: null, submitted_by: null }, `${words}. The payer didn't read the file, so the claim can go in a new batch.`);
    }
    for (const id of batches) { const b = await update(ctx, 'billing_batch', id, accepted ? { ack_ta1_result: words } : { ack_ta1_result: words, status: 'rejected', error: words }); if (!accepted) await reportFailure(ctx, b, words, true); }
    for (const batchId of batches) results.push({ control: a.control, batchId, accepted, message: words }); if (!batches.size) results.push({ control: a.control, accepted, message: words });
  }
  return { results, exceptions };
}
export function detectKind(text: string): EdiKind {
  if (parseTa1(text).length) return 'ta1';
  const set = parseX12(text).sets[0]!;
  if (set.id === '999') return '999';
  if (set.id === '835') return '835';
  // The same transaction number carries two things: the acknowledgment of a claim (005010X214) and the answer to a status request (005010X212).
  if (set.id === '277') return /005010X212/.test(text.slice(0, 1200)) ? '277' : '277ca';
  throw badRequest(`This file is a ${set.id} transaction. Acknowledgments (TA1 and 999), claim acknowledgments (277CA), claim status answers (277) and remittances (835) can be imported here.`);
}

/** Imports a payer file: keeps it, reads it and applies what it says. */
export async function importEdi(ctx: Ctx, content: string, options: { fileName?: string | null; payerId?: string | null; post?: boolean } = {}): Promise<{ file: RecordRow; kind: EdiKind; summary: Row }> {
  const text = content.replace(/^\uFEFF/, '').trim();
  if (!text) throw badRequest('The file is empty.');
  if (/(?:^|[~\n])\s*ST.271\b/.test(text)) throw badRequest('This is an eligibility answer. Add it on its batch under Eligibility, Batches.');
  let kind: EdiKind;
  try { kind = detectKind(text); } catch (error) { throw badRequest((error as Error).message); }
  const hash = sha256(text);
  const dup = await rows(ctx, 'edi_file', 't.file_sha256 = $2', [hash], 'limit 1');
  const cut = x12Incomplete(text); if (cut) throw badRequest(cut);
  if (dup[0]) throw conflict(`This exact file was already imported as ${dup[0].number} on ${dayIn(ctx.agency.timezone, new Date(dup[0].received_at))}. It was not applied again.`);
  let summary: Row;
  let exceptions = 0;
  if (kind === 'ta1') {
    const applied = await applyTa1(ctx, parseTa1(text)); const bad = applied.results.filter((r) => !r.accepted).length;
    exceptions = applied.exceptions.length + bad; summary = { ...applied, accepted: applied.results.length - bad, rejected: bad };
  } else if (kind === '999') {
    const applied = await apply999(ctx, parse999(text));
    exceptions = applied.exceptions.length + applied.results.filter((r) => !r.accepted).length;
    summary = { ...applied, accepted: applied.results.filter((r) => r.accepted).length, rejected: applied.results.filter((r) => !r.accepted).length };
  } else if (kind === '277') {
    const applied = await (await import('./status-inquiry.js')).apply277Answer(ctx, text); const bad = applied.results.filter((r) => !r.accepted).length;
    exceptions = applied.exceptions.length + bad; summary = { ...applied, accepted: applied.results.length - bad, rejected: bad };
  } else if (kind === '277ca') {
    const applied = await apply277(ctx, parse277CA(text));
    exceptions = applied.exceptions.length + applied.results.filter((r) => !r.accepted).length;
    summary = { ...applied, accepted: applied.results.filter((r) => r.accepted).length, rejected: applied.results.filter((r) => !r.accepted).length };
  } else {
    const remits = parse835(text);
    const imported: Row[] = [];
    for (const remit of remits) {
      const r = await importRemit(ctx, remit, text, { payerId: options.payerId, post: options.post });
      imported.push({ remittanceId: r.remittance.id, number: r.remittance.number, payment: r.payment, claims: r.claims, unmatched: r.unmatched, balanced: r.balanced, issues: r.issues, posted: r.posting?.posted ?? 0, denials: r.posting?.denials ?? 0, underpayments: r.posting?.underpayments ?? 0, message: r.message });
      exceptions += r.unmatched + (r.posting?.denials ?? 0) + (r.posting?.underpayments ?? 0) + (r.balanced ? 0 : 1);
    }
    summary = { remittances: imported };
  }
  const batchIds = [...new Set(((summary.results ?? []) as Row[]).map((r) => r.batchId).filter(Boolean).map(String))]; for (const id of batchIds) await countAnswers(ctx, id);
  const file = await create(ctx, 'edi_file', { batch_ids: batchIds, kind, file_name: options.fileName ?? null, file_sha256: hash, content: text, received_at: now().toISOString(), imported_by: ctx.user.id, summary, exception_count: exceptions, result: exceptions ? `${exceptions} ${exceptions === 1 ? 'item needs' : 'items need'} attention` : 'Imported. No follow-up needed' });
  await logBilling(ctx, `Imported ${kind === '835' ? 'a remittance (835)' : kind === 'ta1' ? 'an envelope acknowledgment (TA1)' : kind === '999' ? 'a file acknowledgment (999)' : kind === '277' ? 'a claim status answer (277)' : 'a claim acknowledgment (277CA)'}: ${file.result}`, 'edi_file', file.id);
  return { file, kind, summary };
}
