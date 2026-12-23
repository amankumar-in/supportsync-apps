// Claims that people send themselves: typed into a payer's website, mailed on paper or sent as an invoice. The way a claim goes is
// decided in one place (`wayOf`), so the checks, the batch, the page and the printed forms agree. A claim approved to go by hand
// finishes by hand when the payer changes to electronic meanwhile; the next ones go the new way. What the payer answers to a claim sent by
// hand (its claim number, or the claim returned unprocessed) is recorded here and leads to the same follow-up as an electronic answer.
import { z } from 'zod';
import { defineAction, fieldError } from '../../platform/actions.js';
import { registerDdl } from '../../platform/ddl.js';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, ifRefused } from '../../lib/errors.js';
import { usDay } from '../../lib/words.js';
import type { RecordRow } from '../../platform/types.js';
import { approvedRoute, requireRoute, type RouteType } from './route-register.js';
import { find, get, rows, today, update, type Row } from './store.js';

export type Way = 'edi_837p' | 'portal' | 'invoice' | 'paper';
export const WAYS: Way[] = ['edi_837p', 'portal', 'paper', 'invoice'];
const isWay = (v: unknown): v is Way => WAYS.includes(v as Way);
export const WAY_WORDS: Record<Way, string> = { edi_837p: 'in an electronic file', portal: 'through the payer’s website', paper: 'on paper', invoice: 'as an invoice' };
const CORRECTION: Record<string, Way> = { payer_portal: 'portal', paper_form: 'paper' };
const OPEN = ['draft', 'approved'];

registerDdl(
  `create table if not exists billing_route_past (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, payer_id uuid not null, transaction text not null, route_id uuid not null, route_type text not null, from_at timestamptz not null, until_at timestamptz not null)`,
  `create index if not exists billing_route_past_payer on billing_route_past (agency_id, payer_id, transaction)`,
);

/** How the payer takes claims today: the approved entry of the route register, else what the payer's record says. */
async function payerWay(ctx: Ctx, payerId: unknown): Promise<Way> {
  const route = payerId ? await approvedRoute(ctx, String(payerId), 'claims_out') : null;
  if (route) return ['direct_edi', 'clearinghouse'].includes(String(route.route_type)) ? 'edi_837p' : isWay(route.route_type) ? route.route_type : 'portal';
  const payer = payerId ? await find(ctx, 'payer', payerId as string) : null;
  return isWay(payer?.claim_route) ? payer!.claim_route as Way : 'edi_837p';
}

export interface ClaimWay { way: Way; /** Why this claim goes another way than the payer's next claims, in words; null when it does not. */ because: string | null }
/** How this claim goes to the payer. */
export async function wayOf(ctx: Ctx, claim: Row): Promise<ClaimWay> {
  if (claim.form === 'invoice') return { way: 'invoice', because: null };
  // A county contract with its own invoice format is paid only from that invoice, whatever the payer's usual way is or somebody chose (BILL-137).
  if (claim.contract_id && (await find(ctx, 'payer_contract', claim.contract_id as string))?.invoice_format) return { way: 'invoice', because: 'The county contract takes only its own invoice' };
  const usual = await payerWay(ctx, claim.payer_id);
  const other = (way: Way, why: string): ClaimWay => ({ way, because: way === usual ? null : why });
  if (isWay(claim.send_by)) return other(claim.send_by, 'Chosen for this claim');
  // What was approved to go by hand may already be in the mail or half typed in: it is finished that way.
  if (claim.status === 'approved' && isWay(claim.approved_way) && claim.approved_way !== 'edi_837p') return other(claim.approved_way, `Approved before the payer’s way of taking claims changed`);
  if ((claim.frequency === '7' || claim.frequency === '8') && usual === 'edi_837p') {
    const method = String((await find(ctx, 'payer', claim.payer_id as string))?.correction_method ?? 'not_confirmed');
    if (method !== 'electronic_replacement') return other(CORRECTION[method] ?? 'portal', method === 'not_confirmed' ? 'The payer is not confirmed to accept electronic corrections' : 'The payer takes corrections this way');
  }
  return { way: usual, because: null };
}

/** Keeps when a route was in force, at the moment its approval ends. */
export async function rememberRoute(ctx: Ctx, route: RecordRow): Promise<void> {
  if (route.status !== 'approved' || !route.approved_at) return;
  await query(`insert into billing_route_past (agency_id, payer_id, transaction, route_id, route_type, from_at, until_at) values ($1,$2,$3,$4,$5,$6,$7)`, [ctx.agency.id, route.payer_id, route.transaction, route.id, route.route_type, route.approved_at, now()]);
}

/**
 * May a submission by hand be recorded for this claim? Yes when the route in force covers it, when the route in force on the day it was sent
 * or approved did, when it is a correction, which goes the way the payer takes corrections, or when a person chose this way for this one claim and said why. The payer needs an approved route in every case.
 */
export async function routeForHand(ctx: Ctx, claim: Row, way: Exclude<Way, 'edi_837p'>, sentAt: string): Promise<RecordRow | null> {
  const past = async () => (await query(`select 1 from billing_route_past where agency_id = $1 and payer_id = $2 and transaction = 'claims_out' and route_type = $3 and (($4::timestamptz between from_at and until_at) or ($5::timestamptz between from_at and until_at)) limit 1`, [ctx.agency.id, claim.payer_id, way, sentAt, claim.approved_at ?? sentAt])).length > 0;
  const current = await approvedRoute(ctx, String(claim.payer_id), 'claims_out');
  if (current?.route_type === way) return current;
  if (await past()) return null;
  return requireRoute(ctx, String(claim.payer_id), 'claims_out', claim.frequency === '7' || claim.frequency === '8' || claim.send_by === way ? undefined : [way as RouteType]);
}
/** The payer's name when nothing on the register lets this claim go, so that the page says so before anybody mails it or types it in. */
export async function routeMissing(ctx: Ctx, claim: Row, way: Way): Promise<string | null> {
  if (!OPEN.includes(String(claim.status)) || !claim.payer_id) return null;
  const may = way === 'edi_837p' ? Boolean(await approvedRoute(ctx, String(claim.payer_id), 'claims_out')) : await routeForHand(ctx, claim, way, now().toISOString()).then(() => true).catch(ifRefused(false));
  if (may) return null; const payer = await find(ctx, 'payer', claim.payer_id as string); return String(payer?.short_name ?? payer?.name ?? 'The payer');
}

/** Nothing that can be mailed or typed in comes out for a claim whose payer has no approved entry on the route register (BILL-029). What was sent before can always be printed as a copy. */
export async function refuseWithoutRoute(ctx: Ctx, claim: Row): Promise<void> {
  const { way } = await wayOf(ctx, claim); if (!(await routeMissing(ctx, claim, way))) return;
  if (way === 'edi_837p') await requireRoute(ctx, String(claim.payer_id), 'claims_out'); else await routeForHand(ctx, claim, way, now().toISOString());
}

/** The latest submission, when a person sent it. */
async function handSent(ctx: Ctx, claim: Row): Promise<Row> {
  const [last] = await rows(ctx, 'claim_submission', `t.claim_id = $2 and t.status not in ('test', 'simulated', 'withdrawn')`, [claim.id], 'order by t.sent_at desc nulls last, t.created_at desc limit 1');
  if (!last || last.transport !== 'manual') throw badRequest('This claim was not sent by hand. The payer’s answer to an electronic claim comes in its own file.');
  return last;
}
async function proofOn(ctx: Ctx, claimId: string, documentId: string | null | undefined): Promise<void> {
  if (!documentId) return;
  const { getDocument } = await import('../documents/files.js'); await getDocument(ctx, documentId, { viaRecord: true });
  if (!(await query(`select 1 from doc_link where document_id = $1 and object = 'claim' and record_id = $2`, [documentId, claimId])).length) throw badRequest('Upload the file on this claim.');
}

defineAction({
  name: 'record_payer_answer', title: 'Record the payer’s answer to a claim sent by hand', effect: 'final', permission: ['billing.submit'],
  description: 'For a claim entered on the payer’s website, mailed or invoiced: records that the payer accepted it for processing with its claim number, or rejected it unprocessed with the reason. A rejected claim opens follow-up and can be corrected and sent again.',
  input: z.object({
    claim_id: z.uuid().describe('The claim.'), answer: z.enum(['accepted', 'returned']).describe('accepted: the payer has it and is processing it. returned: the payer sent it back without processing it.'),
    on: z.iso.date('Enter a date.').describe('The day of the payer’s answer.'), payer_claim_number: z.string().trim().max(50).nullish().describe('The payer’s own number for the claim.'),
    reason: z.string().trim().max(1000).nullish().describe('Why the payer returned it, in the payer’s words.'), proof_document_id: z.uuid().nullish().describe('The payer’s letter or a picture of its website, uploaded on the claim.'),
  }),
  run: async (ctx, i) => {
    const claim = await get(ctx, 'claim', i.claim_id);
    if (!['submitted', 'accepted'].includes(String(claim.status))) throw badRequest(['adjudicated', 'closed'].includes(String(claim.status)) ? 'The payer already decided this claim.' : 'Only a claim that was sent has an answer from the payer.');
    const sent = await handSent(ctx, claim); const sentOn = (await query<{ d: string }>(`select to_char($1::timestamptz at time zone $2, 'YYYY-MM-DD') as d`, [sent.sent_at, ctx.agency.timezone]))[0]!.d;
    if (i.on > today(ctx)) throw fieldError('on', 'The date cannot be in the future.');
    if (i.on < sentOn) throw fieldError('on', `The claim was sent on ${usDay(sentOn)}.`);
    await proofOn(ctx, claim.id, i.proof_document_id);
    const number = i.payer_claim_number || null; const at = now().toISOString(); const answer = { answered_on: i.on, answered_by: ctx.user.id, answer_document_id: i.proof_document_id ?? null };
    if (i.answer === 'accepted') {
      if (!number && !claim.payer_claim_number) throw fieldError('payer_claim_number', 'Payer claim number is required.');
      await update(ctx, 'claim_submission', String(sent.id), { ...answer, status: 'accepted', errors: null });
      const saved = await update(ctx, 'claim', claim.id, { status: 'accepted', ...(number ? { payer_claim_number: number } : {}), last_status: 'Accepted for processing', last_status_at: at }, `The payer accepted the claim on ${usDay(i.on)}`);
      // The answer ends the follow-up on an earlier rejection and on a claim that had no answer, as an electronic answer does.
      const { settleFollowUp } = await import('./posting.js'); await settleFollowUp(ctx, saved, null, `Accepted by the payer on ${usDay(i.on)}`, ['rejection', 'no_response']);
      return { claim: saved, work_item: null };
    }
    if ((i.reason ?? '').length < 3) throw fieldError('reason', 'Reason is required.');
    await update(ctx, 'claim_submission', String(sent.id), { ...answer, status: 'rejected', errors: i.reason });
    const { rejectClaim } = await import('./inbound.js');
    const item = await rejectClaim(ctx, sent, 'Payer', '', i.reason!, 'The payer returned the claim without processing it, so it can be corrected and sent again as the same claim. Return it to draft, fix what the payer names, approve it and send it again.');
    if (number) await update(ctx, 'claim', claim.id, { payer_claim_number: number });
    return { claim: await get(ctx, 'claim', claim.id), work_item: item };
  },
});

defineAction({
  name: 'undo_hand_submission', title: 'Take back a recorded submission', effect: 'final', permission: ['billing.submit'],
  description: 'For a submission by hand that was recorded by mistake: the claim is approved and not sent again. Refused once the payer has answered.',
  input: z.object({ claim_id: z.uuid().describe('The claim.'), reason: z.string().trim().min(3, 'Reason is required.').max(300).describe('What was recorded wrongly.') }),
  run: async (ctx, i) => {
    const claim = await get(ctx, 'claim', i.claim_id);
    if (claim.status !== 'submitted') throw badRequest('Only a claim that was sent and has no answer from the payer can be taken back.');
    const sent = await handSent(ctx, claim);
    if (sent.answered_on || claim.crossover_forwarded_on || (await rows(ctx, 'remittance_line', 't.claim_id = $2', [claim.id], 'limit 1')).length) throw conflict('The payer already answered this claim, so it was sent.');
    if (claim.payer_claim_number && sent.status === 'received') await update(ctx, 'claim', claim.id, { payer_claim_number: null });
    await update(ctx, 'claim_submission', String(sent.id), { status: 'withdrawn', errors: `Recorded by mistake: ${i.reason}` });
    return { claim: await update(ctx, 'claim', claim.id, { status: 'approved', submitted_at: null, submitted_by: null, approved_way: isWay(sent.route) ? sent.route : claim.approved_way ?? null }, `Submission recorded by mistake: ${i.reason}`) };
  },
});

defineAction({
  name: 'set_claim_way', title: 'Choose how a claim goes', effect: 'final', permission: ['billing.submit'],
  description: 'Sends one claim another way than the payer’s others, for example on paper while the payer’s website is down, or puts it back to the payer’s usual way. The claim is checked again.',
  input: z.object({ claim_id: z.uuid().describe('The claim.'), way: z.enum(['usual', 'edi_837p', 'portal', 'paper']).describe('usual: the way the payer’s claims go.'), reason: z.string().trim().min(3, 'Reason is required.').max(300).describe('Why.') }),
  run: async (ctx, i) => {
    const claim = await get(ctx, 'claim', i.claim_id);
    if (!OPEN.includes(String(claim.status))) throw badRequest('Only a claim that has not been sent can go another way.');
    if (claim.form === 'invoice') throw badRequest('An invoice claim goes as an invoice.');
    const [waiting] = await rows(ctx, 'claim_submission', `t.claim_id = $2 and t.status = 'drafted' and exists (select 1 from o_billing_batch b where b.id = t.batch_record_id and b.deleted_at is null and b.status in ('prepared', 'failed', 'stopped'))`, [claim.id], 'limit 1');
    if (waiting) throw conflict(`This claim is in batch ${String(waiting.batch_id ?? '')}. Cancel the batch first.`);
    await update(ctx, 'claim', claim.id, { send_by: i.way === 'usual' ? null : i.way, approved_way: null }, `${i.way === 'usual' ? 'Goes the payer’s usual way again' : `Goes ${WAY_WORDS[i.way]}`}: ${i.reason}`);
    const { scrub } = await import('./claims.js'); const result = await scrub(ctx, claim.id);
    // An electronic claim needs more than a paper one. An approval does not cover what the new way asks for.
    if (claim.status === 'approved' && !result.passed) { await update(ctx, 'claim', claim.id, { status: 'draft', approved_by: null, approved_at: null, approved_checker: null, snapshot: null, snapshot_sources: null }, 'Back to draft: it does not pass the checks for the new way of sending'); return { claim: await get(ctx, 'claim', claim.id), passed: false }; }
    return { claim: await get(ctx, 'claim', claim.id), passed: result.passed };
  },
});
