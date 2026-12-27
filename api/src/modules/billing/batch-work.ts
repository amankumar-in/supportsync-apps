import { createHash } from 'node:crypto';
// Claim batches between "made" and "sent": what still waits in one, cancelling it, and where every file sent or received is found again.
// A claim in a file that can still leave is locked: nothing else may change or send it until that batch went or was cancelled.
import { z } from 'zod';
import { atOnce, query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, forbidden } from '../../lib/errors.js';
import { count } from '../../lib/words.js';
import { defineAction, wholeFile } from './access.js';
import { visibleIds } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { closeTask } from '../clinical/common.js';
import { sendGate } from '../platform-console/send-gate.js';
import { get, logBilling, ofCategory, rows, update, type Row } from './store.js';

/** A batch in one of these states can still send what is in it. A sent one counts too: a file of it may have failed. */
const CAN_LEAVE = ['prepared', 'failed', 'stopped', 'transmitted', 'acknowledged'];

/** The claims of a batch whose file has not left yet. */
export const waitingIn = (ctx: Ctx, batchId: string) => rows(ctx, 'claim_submission', `t.batch_record_id = $2 and t.status = 'drafted'`, [batchId], 'order by t.number asc');

/** The number of the batch this claim waits in, or null. */
export async function waitingBatch(ctx: Ctx, claimId: string): Promise<string | null> {
  const [found] = await query<{ number: string }>(
    `select b.number from o_claim_submission s join o_billing_batch b on b.id = s.batch_record_id and b.agency_id = s.agency_id
      where s.agency_id = $1 and s.deleted_at is null and s.claim_id = $2 and s.status = 'drafted' and b.deleted_at is null and b.status = any($3::text[]) limit 1`, [ctx.agency.id, claimId, CAN_LEAVE]);
  return found?.number ?? null;
}
/** Refuses a change to a claim while its file waits: the file holds the claim as it was approved. */
export async function notWaiting(ctx: Ctx, claimId: string, why = 'so the file doesn\'t go out with the earlier version'): Promise<void> {
  const batch = await waitingBatch(ctx, claimId);
  if (batch) throw conflict(`This claim is in batch ${batch}, which can still be sent. Cancel the batch first, ${why}.`);
}

/** Keeps how many claims the payer accepted and rejected on the batch, for the list. */
export async function countAnswers(ctx: Ctx, batchId: string): Promise<void> {
  const [n] = await query<{ accepted: number; rejected: number }>(
    `select count(*) filter (where status = 'accepted')::int as accepted, count(*) filter (where status = 'rejected')::int as rejected from o_claim_submission where agency_id = $1 and deleted_at is null and batch_record_id = $2`, [ctx.agency.id, batchId]);
  await update(ctx, 'billing_batch', batchId, { accepted_count: n!.accepted, rejected_count: n!.rejected });
}

/** Holds the batch for one sender at a time. A hold left behind by a stopped server ends after ten minutes. */
export async function holdForSending(ctx: Ctx, batchId: string): Promise<() => Promise<void>> {
  const at = now();
  const got = await query(`update o_billing_batch set sending_since = $3 where agency_id = $1 and id = $2 and (sending_since is null or sending_since < $3::timestamptz - interval '10 minutes') returning id`, [ctx.agency.id, batchId, at]);
  if (!got.length) throw conflict('This batch is being sent now. Wait a moment, then check the result.');
  return async () => { await query(`update o_billing_batch set sending_since = null where agency_id = $1 and id = $2`, [ctx.agency.id, batchId]); };
}

defineAction({
  names: { batch_id: 'billing_batch' }, name: 'cancel_batch', title: 'Cancel a claim batch', effect: 'final', permission: ['billing.submit'],
  description: 'Cancels a batch that has not been sent. Its file can no longer be sent, and its claims stay approved and can go in a new batch or another way. When part of a batch was sent, only the claims that did not go are taken out.',
  input: z.object({ batch_id: z.uuid().describe('The batch.'), reason: z.string().trim().min(3, 'Reason is required.').max(300).describe('Why it is canceled.') }),
  run: async (ctx, i) => {
    const { batch, claimIds } = await cancelBatch(ctx, i.batch_id, i.reason); const { file_content: _file, ...rest } = batch; return { batch: rest, claims: claimIds.length };
  },
});
async function cancelBatch(ctx: Ctx, batchId: string, reason: string): Promise<{ batch: RecordRow; claimIds: string[] }> {
  const batch = await get(ctx, 'billing_batch', batchId); const release = await holdForSending(ctx, batch.id);
  try {
    const waiting = await waitingIn(ctx, batch.id);
    if (!waiting.length || !CAN_LEAVE.includes(String(batch.status))) throw conflict(batch.status === 'cancelled' ? 'This batch is already canceled.' : 'Nothing in this batch is waiting to be sent.');
    for (const s of waiting) {
      await update(ctx, 'claim_submission', s.id, { status: 'cancelled', errors: `Batch canceled: ${reason}` });
      const claim = await get(ctx, 'claim', s.claim_id);
      if (claim.batch_id === batch.number && claim.status === 'approved') await update(ctx, 'claim', claim.id, { batch_id: null }, `Batch ${batch.number} canceled: ${reason}`);
    }
    const part = Boolean(batch.sent_at);
    const saved = await update(ctx, 'billing_batch', batch.id, part ? { error: null } : { status: 'cancelled', error: reason }, reason);
    await closeTask(ctx, `billing_batch:${batch.id}:failed`); await closeTask(ctx, `billing_batch:${batch.id}:upload`);
    await logBilling(ctx, `Batch ${batch.number} ${part ? `: ${count(waiting.length, 'claim')} not sent taken out` : 'cancelled'}: ${reason}`, 'billing_batch', batch.id);
    return { batch: saved, claimIds: waiting.map((s) => String(s.claim_id)) };
  } finally { await release(); }
}

defineAction({
  names: { batch_id: 'billing_batch' }, name: 'send_batch_another_way', title: 'Send a batch another way', effect: 'change', permission: ['billing.submit'],
  description: 'Makes a new batch with the same claims for another way of sending, and cancels the first one. Nothing is sent yet.',
  input: z.object({ batch_id: z.uuid().describe('The batch that has not been sent.'), transport: z.enum(['partner', 'download', 'stedi', 'sftp']).describe('partner: the payer’s own connection. download: a person downloads the file and uploads it. stedi: the clearinghouse.') }),
  run: async (ctx, i) => {
    const old = await get(ctx, 'billing_batch', i.batch_id); if (old.transport === i.transport) throw badRequest('This batch already uses that submission method.');
    const { createBatch, transportsFor } = await import('./claims.js'); const way = (await transportsFor(ctx, String(old.payer_id), String(old.file_name).includes('837I') ? '837i' : '837p')).find((t) => t.key === i.transport);
    if (!way?.ok) throw badRequest(way?.message ?? 'This submission method isn\'t set up.');
    return atOnce(async () => { const { claimIds } = await cancelBatch(ctx, old.id, `Submission method changed: ${way.label}`); const { file_content: _file, ...batch } = await createBatch(ctx, { claimIds, transport: i.transport }); return { batch }; });
  },
});

/** What a person can do with a batch now, and what sending would really do. The screen shows this and decides nothing itself. */
export async function batchState(ctx: Ctx, batch: RecordRow): Promise<{ waiting: number; can_send: boolean; can_cancel: boolean; refused: boolean; gate: { go: string; message: string | null } | null; ways: Array<{ key: string; label: string; ok: boolean; message: string }> }> {
  const waiting = CAN_LEAVE.includes(String(batch.status)) ? (await waitingIn(ctx, batch.id)).length : 0; const mine = ctx.can('billing.submit') && waiting > 0;
  const electronic = String(batch.transport ?? 'download') !== 'download'; const gate = mine && electronic ? await sendGate(ctx.agency, { what: 'claims', payerId: (batch.payer_id as string) ?? null }) : null;
  return { waiting, can_send: mine && Boolean(batch.file_content), can_cancel: mine, refused: (batch.status === 'rejected' || (batch.status === 'failed' && waiting === 0)) && String(batch.ack_ta1_result ?? '').startsWith('Envelope rejected'), gate: gate && gate.go !== 'real' ? { go: gate.go, message: gate.message ?? null } : null, ways: mine && batch.payer_id ? await (await import('./claims.js')).transportsFor(ctx, String(batch.payer_id), String(batch.file_name).includes('837I') ? '837i' : '837p') : [] };
}

/** The claims a batch was made with, by its own list: a claim that left the batch later is still shown. Claims the person may not open are counted, never named. */
export async function batchClaims(ctx: Ctx, batchId: string): Promise<{ claims: Row[]; hidden: number }> {
  const list = await query<Row>(`select s.id, s.claim_id, s.number, s.status, s.set_control, s.sent_at, s.ack_999_result, s.ack_999_at, s.clearinghouse_ack_result, s.clearinghouse_ack_at, s.ack_277_result, s.ack_277_at, s.errors, c.number as claim_number, c.status as claim_status, c.payer_decision, c.total_charge::float as total_charge, c.payer_claim_number, m.last_name || ', ' || m.first_name as member_name
    from o_claim_submission s join o_claim c on c.id = s.claim_id and c.agency_id = s.agency_id left join o_member m on m.id = c.member_id and m.agency_id = s.agency_id where s.agency_id = $1 and s.deleted_at is null and s.batch_record_id = $2 order by s.number`, [ctx.agency.id, batchId]);
  const seen = await visibleIds(ctx, 'claim', [...new Set(list.map((r) => String(r.claim_id)))]); const claims = list.filter((r) => seen.has(String(r.claim_id))); return { claims, hidden: list.length - claims.length };
}

// ---------- Every file, sent and received ----------

const KINDS = ['837', '999', 'ta1', '277ca', '835', '276', '277', '270', '271'] as const;
export interface PayerFile { source: 'batch' | 'answer' | 'status_out' | 'status_in' | 'eligibility_out' | 'eligibility_in' | 'eligibility_file'; id: string; kind: string; direction: 'out' | 'in'; name: string | null; number: string | null; at: string; who: string | null; payer: string | null; result: string | null; attention: number; about: string | null; about_id: string | null }

/** One line for each kind of file and where it is kept. $1 is the agency. Eligibility files stand here only for a person who may run checks. */
const filesSql = (eligibility: boolean) => `
  select 'batch' as source, b.id, '837' as kind, 'out' as direction, b.file_name as name, b.number, coalesce(b.sent_at, b.created_at) as at, coalesce(b.sent_by, b.created_by)::text as who, b.payer_id,
         case when b.sent_at is not null and b.usage_indicator = 'Test' then 'Test file sent' when b.sent_at is not null then 'Sent' when b.status = 'cancelled' then 'Canceled, not sent' when b.status = 'simulated' then 'Simulated, not sent' else 'Not sent' end as result, 0 as attention, 'batch' as about, b.id::text as about_id
    from o_billing_batch b where b.agency_id = $1 and b.deleted_at is null and b.file_content is not null
  union all
  select 'answer', f.id, f.kind, 'in', f.file_name, f.number, f.received_at, f.imported_by::text,
         (select b.payer_id from o_billing_batch b where b.agency_id = f.agency_id and b.id::text = f.batch_ids->>0), f.result, coalesce(f.exception_count, 0)::int,
         case when jsonb_array_length(coalesce(f.batch_ids, '[]'::jsonb)) > 0 then 'batch' when f.kind = '835' then 'remittance' end, coalesce(f.batch_ids->>0, f.summary->'remittances'->0->>'remittanceId')
    from o_edi_file f where f.agency_id = $1 and f.deleted_at is null
  union all
  select case when d.way = 'out' then 'status_out' else 'status_in' end, q.id, case when d.way = 'out' then '276' else '277' end, d.way, null, q.number, q.sent_at, q.created_by::text, c.payer_id,
         case when q.source = 'simulator' then 'Simulated. ' else '' end || case when d.way = 'out' then 'Claim status request' else coalesce(q.summary, '') end, case when d.way = 'in' and q.tone = 'problem' then 1 else 0 end, 'claim', q.claim_id::text
    from o_claim_status_inquiry q join o_claim c on c.id = q.claim_id and c.agency_id = q.agency_id cross join (values ('out'), ('in')) d(way)
   where q.agency_id = $1 and q.deleted_at is null and case when d.way = 'out' then q.request_x12 else q.response_x12 end is not null
  ${eligibility ? `union all
  select case when d.way = 'out' then 'eligibility_out' else 'eligibility_in' end, e.id, case when d.way = 'out' then '270' else '271' end, d.way, null, e.number, e.created_at, e.created_by::text, e.payer_id, case when d.way = 'out' then 'Eligibility request' else 'Eligibility answer' end, 0, 'eligibility', e.id::text
    from o_eligibility_check e cross join (values ('out'), ('in')) d(way) where e.agency_id = $1 and e.deleted_at is null and case when d.way = 'out' then e.request_x12 else e.response_x12 end is not null and coalesce(e.method, '') <> 'batch_file'
  union all
  select 'eligibility_file', m.id, m.kind, m.direction, m.file_name, m.kind, m.at, null, m.payer_id, case when m.unmatched is not null then 'Matched no question' when m.direction = 'out' then 'Eligibility batch file' else 'Came back for an eligibility batch' end, case when m.unmatched is not null and m.reviewed_at is null then 1 else 0 end, case when m.batch_id is not null then 'eligibility_batch' end, m.batch_id::text
    from eligibility_message m where m.agency_id = $1` : ''}`;

defineAction({
  name: 'list_payer_files', title: 'List payer files', effect: 'read', permission: ['claim.view'],
  description: 'Every electronic file sent to or received from payers and clearinghouses, newest first: claims (837), acknowledgments (TA1, 999, 277CA), remittances (835), claim status (276, 277) and eligibility (270, 271).',
  input: z.object({
    kind: z.enum(KINDS).nullish().describe('Only this kind of file.'), direction: z.enum(['out', 'in']).nullish().describe('out: sent. in: received.'), payer_id: z.uuid().nullish().describe('Only this payer.'), payer_category: z.string().max(60).nullish().describe('Only payers of this category (payer_category).'), batch_id: z.uuid().nullish().describe('Only files about this batch.'),
    from: z.iso.date().nullish().describe('From this day.'), to: z.iso.date().nullish().describe('Up to and including this day.'), q: z.string().trim().max(100).nullish().describe('Part of the file name or number.'),
    attention: z.boolean().nullish().describe('Only files with something to look at.'), page: z.number().int().min(1).default(1).describe('The page.'), page_size: z.number().int().min(1).max(100).default(50).describe('Files on a page.'),
  }),
  run: async (ctx, i) => {
    const params: unknown[] = [ctx.agency.id]; const where: string[] = []; const p = (v: unknown) => { params.push(v); return `$${params.length}`; };
    if (i.kind) where.push(`f.kind = ${p(i.kind)}`); if (i.direction) where.push(`f.direction = ${p(i.direction)}`); if (i.payer_id) where.push(`f.payer_id = ${p(i.payer_id)}`); if (i.payer_category) where.push(ofCategory('f.payer_id', p(i.payer_category))); if (i.attention) where.push('f.attention > 0');
    if (i.batch_id) { const b = p(i.batch_id); where.push(`((f.source = 'batch' and f.id = ${b}::uuid) or (f.source = 'answer' and exists (select 1 from o_edi_file x where x.id = f.id and x.batch_ids ? ${b}::text)))`); }
    if (i.from) where.push(`agency_day($1, f.at) >= ${p(i.from)}::date`); if (i.to) where.push(`agency_day($1, f.at) <= ${p(i.to)}::date`);
    if (i.q) { const like = p(`%${i.q.replace(/[\\%_]/g, '\\$&')}%`); where.push(`(f.name ilike ${like} or f.number ilike ${like})`); }
    const from = `from (${filesSql(ctx.can('eligibility.messages'))}) f ${where.length ? `where ${where.join(' and ')}` : ''}`;
    const [total] = await query<{ n: number }>(`select count(*)::int as n ${from}`, params);
    const files = await query<PayerFile>(`select f.source, f.id, f.kind, f.direction, f.name, f.number, f.at, f.result, f.attention, f.about, f.about_id, (select u.name from "user" u where u.id::text = f.who) as who, (select coalesce(y.short_name, y.name) from o_payer y where y.id = f.payer_id and y.agency_id = $1) as payer
      ${from} order by f.at desc, f.number desc, f.direction desc limit ${i.page_size} offset ${(i.page - 1) * i.page_size}`, params);
    return { files, total: total!.n };
  },
});

/** One file as it was sent or received, for download. Files hold health information, so only people who submit or post claims get them. */
export async function payerFile(ctx: Ctx, source: PayerFile['source'], id: string): Promise<{ object: string; number: string; name: string; text: string; sha256: string | null }> {
  if (!ctx.can('billing.submit') && !ctx.can('billing.post')) throw forbidden('Your role does not include payer files.'); wholeFile(ctx);
  if (source === 'eligibility_file') {
    if (!ctx.can('eligibility.messages')) throw forbidden('Your role does not include eligibility files.');
    const { messageContent } = await import('../eligibility/batch-files.js'); const m = await messageContent(ctx, id);
    return { object: 'eligibility_batch', number: m.name, name: m.name, text: m.content, sha256: createHash('sha256').update(m.content, 'utf8').digest('hex') };
  }
  const from: Record<Exclude<PayerFile['source'], 'eligibility_file'>, [string, string, string]> = {
    batch: ['billing_batch', 'file_content', 'claims'], answer: ['edi_file', 'content', 'answer'], status_out: ['claim_status_inquiry', 'request_x12', '276'], status_in: ['claim_status_inquiry', 'response_x12', '277'], eligibility_out: ['eligibility_check', 'request_x12', '270'], eligibility_in: ['eligibility_check', 'response_x12', '271'],
  };
  const [object, field, word] = from[source]; if (object === 'eligibility_check' && !ctx.can('eligibility.messages')) throw forbidden('Your role does not include eligibility files.');
  const row: Row = await get(ctx, object, id); const text = row[field]; if (!text) throw badRequest('No file was saved for this batch.');
  return { object, number: String(row.number), name: String(row.file_name ?? `${row.number}-${word}.edi`), text: String(text), sha256: (row.file_sha256 as string) ?? null };
}
