// A payment batch: the checks that came in the mail or over the counter, entered against a control total and posted together.
// Precedent: payment batches in athenaCollector and Kareo. Nothing reaches the ledger until the batch balances and is posted.
import { z } from 'zod';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, HttpError } from '../../lib/errors.js';
import { defineAction as define, fieldError, mine, mineOf } from './access.js';
import type { RecordRow } from '../../platform/types.js';
import { createReceipt, memberBillingSettings, whyNotMemberBillable } from './member-billing.js';
import { assertPeriodOpen, postRemittance } from './posting.js';
import { create, find, get, isoDate, logBilling, n, ofCategory, round2, rows, today, update, type Row } from './store.js';

export interface BatchCheck { ok: boolean; entered: number; checks: number; problems: string[] }

/** What still keeps a batch from being posted. */
export async function checkBatch(ctx: Ctx, batch: Row): Promise<BatchCheck> {
  const items = await rows(ctx, 'payment_batch_item', 't.batch_id = $2', [batch.id], 'order by t.created_at');
  const entered = round2(items.reduce((s, i) => s + n(i.amount), 0));
  const problems: string[] = [];
  if (!items.length) problems.push('The batch has no payments.');
  if (Math.abs(entered - n(batch.control_total)) > 0.005) problems.push(`Payments add up to $${entered.toFixed(2)}. The control total is $${n(batch.control_total).toFixed(2)}.`);
  if (batch.control_count !== null && batch.control_count !== undefined && Number(batch.control_count) !== items.length) problems.push(`${items.length} entered. The number of payments should be ${batch.control_count}.`);
  for (const i of items.filter((x) => x.kind === 'payer')) {
    const name = `Check ${i.reference ?? ''}`.trim();
    const remit = i.remittance_id ? await find(ctx, 'remittance', i.remittance_id) : null;
    if (!remit) { problems.push(`${name}: add the claims it pays.`); continue; }
    const lines = await rows(ctx, 'remittance_line', 't.remittance_id = $2', [remit.id]);
    const paid = round2(lines.reduce((s, l) => s + n(l.paid), 0));
    if (Math.abs(paid - n(i.amount)) > 0.005) problems.push(`${name}: claims add up to $${paid.toFixed(2)} of $${n(i.amount).toFixed(2)}.`);
    if (Array.isArray(remit.issues) && remit.issues.length) problems.push(`${name}: ${String(remit.issues[0])}`);
  }
  return { ok: problems.length === 0, entered, checks: items.length, problems };
}
const openBatch = async (ctx: Ctx, id: string): Promise<Row> => { const b = await get(ctx, 'payment_batch', id); if (b.status !== 'open') throw conflict('This batch is posted.'); return b; };
const view = async (ctx: Ctx, id: string) => {
  const batch = await get(ctx, 'payment_batch', id);
  const items = await rows(ctx, 'payment_batch_item', 't.batch_id = $2', [id], 'order by t.created_at');
  const open = await mineOf(ctx, 'member', items.map((i) => i.member_id as string).filter(Boolean));
  const names = await Promise.all(items.map(async (i) => ({ ...i, payer_name: i.payer_id ? String((await find(ctx, 'payer', i.payer_id))?.name ?? '') : null, member_name: i.member_id && !open.has(i.member_id) ? 'Restricted' : i.member_id ? await find(ctx, 'member', i.member_id).then((m) => (m ? `${m.first_name} ${m.last_name}` : null)) : null, remittance_number: i.remittance_id ? String((await find(ctx, 'remittance', i.remittance_id))?.number ?? '') : null })));
  return { batch, items: names, check: await checkBatch(ctx, batch) };
};

const batchId = z.uuid('Batch is required.').describe('The payment batch.');
const POST = ['billing.post'];
const defineAction = ((def) => define({ names: { batch_id: 'payment_batch', item_id: 'payment_batch_item' }, ...def })) as typeof define;
define({
  name: 'list_payment_batches', title: 'List payment batches', effect: 'read', permission: ['remittance.view'], description: 'Lists payment batches, open ones first, with their control total and what has been entered. Finds them by name, number, payer, member, claim, check number and dates.',
  input: z.object({ status: z.enum(['open', 'posted']).optional().describe('Left out: both.'), q: z.string().trim().max(80).optional().describe('Batch number or name, check number, or claim number.'), payer_id: z.uuid().optional().describe('A payer whose check is in the batch.'), payer_category: z.string().max(60).optional().describe('Only payers of this category (payer_category).'), member_id: z.uuid().optional().describe('A member who paid, or whose claim was paid.'), from: z.iso.date().optional().describe('Deposit date from.'), to: z.iso.date().optional().describe('Deposit date to.') }),
  run: async (ctx, i) => {
    const params: unknown[] = []; const p = (v: unknown) => `$${params.push(v) + 1}`; const parts: string[] = []; const item = (cond: string) => parts.push(`exists (select 1 from o_payment_batch_item i where i.batch_id = t.id and i.deleted_at is null and ${cond})`);
    if (i.status) parts.push(`t.status = ${p(i.status)}`); if (i.from) parts.push(`t.deposit_date >= ${p(i.from)}`); if (i.to) parts.push(`t.deposit_date <= ${p(i.to)}`); if (i.payer_id) item(`i.payer_id = ${p(i.payer_id)}`); if (i.payer_category) item(ofCategory('i.payer_id', p(i.payer_category)));
    if (i.member_id) { const m = p(i.member_id); item(`(i.member_id = ${m} or exists (select 1 from o_remittance_line l where l.remittance_id = i.remittance_id and l.deleted_at is null and l.member_id = ${m}))`); }
    if (i.q) { const q = p(`%${i.q.replace(/[\\%_]/g, '\\$&')}%`); parts.push(`(t.number ilike ${q} or t.name ilike ${q} or exists (select 1 from o_payment_batch_item i where i.batch_id = t.id and i.deleted_at is null and (i.reference ilike ${q} or exists (select 1 from o_remittance_line l where l.remittance_id = i.remittance_id and l.deleted_at is null and l.claim_number_on_file ilike ${q}))))`); }
    const where = `${parts.length ? parts.join(' and ') : 'true'} and ${mine(ctx, 'payment_batch', 't.id', params, 1)}`; return { batches: await Promise.all((await rows(ctx, 'payment_batch', where, params, `order by (t.status = 'open') desc, t.deposit_date desc, t.created_at desc limit 200`)).map(async (b) => ({ ...b, ...(b.status === 'open' ? { check: await checkBatch(ctx, b) } : {}) }))) };
  },
});
defineAction({ name: 'get_payment_batch', title: 'Open payment batch', effect: 'read', permission: ['remittance.view'], description: 'Shows one payment batch with its payments and what keeps it from being posted.', input: z.object({ batch_id: batchId }), run: (ctx, i) => view(ctx, i.batch_id) });
defineAction({
  name: 'save_payment_batch', title: 'Save payment batch', effect: 'draft', permission: POST, description: 'Starts a payment batch or changes its name, date and control total while it is open.',
  input: z.object({ batch_id: z.uuid().optional().describe('The batch to change. Left out: a new one.'), name: z.string({ error: 'Name is required.' }).trim().min(1, 'Name is required.').max(120).describe('For example Mail, December 22.'), deposit_date: z.iso.date('Deposit date is required.').describe('The day the money goes to the bank.'), control_total: z.number({ error: 'Control total is required.' }).positive('Control total is required.').max(100_000_000).describe('The sum of the checks, added up before entry.'), control_count: z.number().int().min(1).max(2000).nullable().optional().describe('How many payments there are.'), note: z.string().trim().max(1000).nullable().optional().describe('A note.') }),
  run: async (ctx, { batch_id: id, ...i }) => {
    if (id) { await openBatch(ctx, id); await update(ctx, 'payment_batch', id, i); return view(ctx, id); }
    const made = await create(ctx, 'payment_batch', { ...i, status: 'open' });
    return view(ctx, made.id);
  },
});
defineAction({
  name: 'add_batch_payment', title: 'Add payment to batch', effect: 'draft', permission: POST,
  description: 'Adds one check, card payment or bank transfer to an open batch, from a payer or a member. A payer’s payment then needs the claims it pays (POST /api/billing/remittances with batchItemId).',
  input: z.object({
    batch_id: batchId, kind: z.enum(['payer', 'member']).describe('Who paid.'), payer_id: z.uuid().optional().describe('The payer, for a payer’s payment.'), member_id: z.uuid().optional().describe('The member, for a member’s payment.'), amount: z.number({ error: 'Amount is required.' }).positive('Amount is required.').max(100_000_000).describe('The amount received.'),
    method: z.string({ error: 'Payment method is required.' }).min(1, 'Payment method is required.').max(40).describe('A value from the payment method list, for example check, ach or card.'), reference: z.string().trim().max(80).optional().describe('Check or transfer number. Required for a check.'), payment_date: z.iso.date('Payment date is required.').describe('The date on the check.'), note: z.string().trim().max(500).optional().describe('A note.'), document_id: z.uuid().optional().describe('The scanned check or remittance.'),
  }),
  run: async (ctx, i) => {
    await openBatch(ctx, i.batch_id);
    if (i.kind === 'payer' && !i.payer_id) throw fieldError('payer_id', 'Payer is required.');
    if (i.kind === 'member' && !i.member_id) throw fieldError('member_id', 'Member is required.');
    if (i.method === 'check' && !i.reference) throw fieldError('reference', 'Check number is required.');
    if (i.payment_date > today(ctx)) throw fieldError('payment_date', 'The payment date cannot be in the future.');
    if (i.reference && i.payer_id && (await rows(ctx, 'payment_batch_item', 't.payer_id = $2 and t.reference = $3 and t.amount = $4', [i.payer_id, i.reference, i.amount], 'limit 1')).length) throw fieldError('reference', 'This check is already in a batch.');
    if (i.kind === 'member') {
      if (!memberBillingSettings(ctx).on) throw fieldError('member_id', 'Member billing is off for this agency.');
      const why = await whyNotMemberBillable(ctx, { memberId: i.member_id!, date: today(ctx), financialClass: 'self_pay' });
      if (why?.code === 'medi_cal') throw fieldError('member_id', why.message);
    }
    await create(ctx, 'payment_batch_item', { ...i, member_id: i.kind === 'member' ? i.member_id : null, payer_id: i.kind === 'payer' ? i.payer_id : null });
    return view(ctx, i.batch_id);
  },
});
defineAction({
  name: 'remove_batch_payment', title: 'Remove payment from batch', effect: 'change', permission: POST, description: 'Takes a payment out of an open batch, with the claims entered for it. Nothing was posted.', input: z.object({ item_id: z.uuid('Payment is required.').describe('The payment in the batch.') }),
  run: async (ctx, i) => {
    const item = await get(ctx, 'payment_batch_item', i.item_id); await openBatch(ctx, String(item.batch_id));
    if (item.posted_at) throw conflict('This payment is posted. Reverse it instead.');
    const { deleteRecord } = await import('../../platform/engine.js');
    if (item.remittance_id) { for (const l of await rows(ctx, 'remittance_line', 't.remittance_id = $2', [item.remittance_id])) await deleteRecord(ctx, 'remittance_line', l.id, { system: true }); await deleteRecord(ctx, 'remittance', String(item.remittance_id), { system: true }); }
    await deleteRecord(ctx, 'payment_batch_item', item.id, { system: true });
    return view(ctx, String(item.batch_id));
  },
});
defineAction({
  name: 'post_payment_batch', title: 'Post payment batch', effect: 'final', permission: POST, description: 'Posts every payment of a batch to the ledger at once. Refused until the payments equal the control total and every payer’s payment has its claims.', input: z.object({ batch_id: batchId }),
  run: async (ctx, i) => {
    const batch = await openBatch(ctx, i.batch_id);
    const check = await checkBatch(ctx, batch);
    if (!check.ok) throw badRequest(check.problems.slice(0, 5).join(' '));
    await assertPeriodOpen(ctx, today(ctx));
    // Each payment is marked as it posts. If one is refused, the batch stays open with that one named, and posting again goes on from there.
    for (const item of await rows(ctx, 'payment_batch_item', 't.batch_id = $2 and t.posted_at is null', [batch.id], 'order by t.created_at')) {
      try {
        if (item.kind === 'payer') { await postRemittance(ctx, String(item.remittance_id)); await update(ctx, 'payment_batch_item', item.id, { posted_at: now().toISOString() }); }
        else { const receipt = await createReceipt(ctx, { memberId: String(item.member_id), amount: n(item.amount), method: String(item.method), reference: (item.reference as string) ?? null, receivedOn: String(isoDate(batch.deposit_date)) > today(ctx) ? today(ctx) : String(isoDate(batch.deposit_date)), comment: (item.note as string) ?? null }); await update(ctx, 'payment_batch_item', item.id, { receipt_id: receipt.id, posted_at: now().toISOString() }); }
      } catch (error) { if (error instanceof HttpError) throw badRequest(`Payment ${item.reference ?? n(item.amount).toFixed(2)}: ${error.message} The payments before it are posted.`); throw error; }
    }
    await update(ctx, 'payment_batch', batch.id, { status: 'posted', posted_by: ctx.user.id, posted_at: now().toISOString(), posted_total: check.entered }, 'Batch posted');
    await logBilling(ctx, `Posted payment batch ${batch.number}: $${check.entered.toFixed(2)} in ${check.checks}`, 'payment_batch', batch.id);
    return view(ctx, batch.id);
  },
});

/** Ties a hand-entered remittance to its check in a batch. The remittance is saved but not posted. */
export async function attachToBatch(ctx: Ctx, itemId: string, remittance: RecordRow): Promise<void> {
  const item = await get(ctx, 'payment_batch_item', itemId); await openBatch(ctx, String(item.batch_id));
  if (item.kind !== 'payer' || item.remittance_id) throw badRequest('This payment already has its claims.');
  await update(ctx, 'payment_batch_item', itemId, { remittance_id: remittance.id });
}
