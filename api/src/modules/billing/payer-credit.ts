// Payer money that is not on a charge yet, and money a payer takes back (BILL-186 to 189, BILL-197). Precedent: unapplied insurance payments, refund
// requests and takebacks in Tebra and Waystar. Every step is an entry in the ledger with who and why; a refund needs a second person, and the
// product sends no money itself.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { defineAction, fieldError } from './access.js';
import { closeTask, createTask } from '../clinical/common.js';
import { createSecondaryClaim, recomputeClaim } from './claims.js';
import { whyNotMemberBillable } from './member-billing.js';
import { assertPeriodOpen, postEntry, recomputeLine, refreshRemittance } from './posting.js';
import { get, isoDate, logBilling, n, round2, today, twoPeopleRequired, update, type Row } from './store.js';

const money = (v: number) => `$${v.toFixed(2)}`; const PERMISSION = ['billing.post'];
const AMOUNT = z.number('Amount is required.').positive('Enter an amount above zero.').max(10_000_000); const REASON = z.string().trim().min(3, 'Reason is required.').max(500);

async function credit(ctx: Ctx, id: string): Promise<Row> { const [c] = await query<Row>(`select *, amount::float as amount, left_amount::float as left_amount from payer_credit where agency_id = $1 and id = $2`, [ctx.agency.id, id]); if (!c) throw notFound('Credit'); return c; }
/** Takes money out of a credit in one statement, so that two people cannot spend it twice. */
async function take(ctx: Ctx, c: Row, amount: number): Promise<void> { const ok = await query(`update payer_credit set left_amount = left_amount - $3 where agency_id = $1 and id = $2 and left_amount >= $3 - 0.004 returning id`, [ctx.agency.id, c.id, round2(amount)]); if (!ok.length) throw fieldError('amount', `${money((await credit(ctx, c.id)).left_amount)} is left of this credit.`); }
/** The credit's side of the ledger (BILL-187): money held adds to it, and every use takes from it. A credit from before these entries gets its opening one first. */
async function book(ctx: Ctx, c: Row, amount: number, text: string, on: string, type: 'payer_credit' | 'payer_refund' = 'payer_credit'): Promise<void> {
  const [has] = await query(`select 1 from o_billing_transaction where agency_id = $1 and type = 'payer_credit' and deleted_at is null and payer_id = $2 and reason_text like $3 limit 1`, [ctx.agency.id, c.payer_id, `${String(c.number)}%`]);
  const base = { payer_id: c.payer_id, remittance_id: c.remittance_id ?? null, reference: c.reference ?? null };
  if (!has && !(type === 'payer_credit' && amount > 0)) await postEntry(ctx, { ...base, type: 'payer_credit', amount: round2(n(c.amount) - (await booked(ctx, c))), posted_on: today(ctx), reason_text: `${String(c.number)}: opening amount` });
  await postEntry(ctx, { ...base, type, amount: round2(amount), posted_on: on, reason_text: `${String(c.number)}: ${text}`.slice(0, 250) });
}
/** What left a credit before its ledger entries began. */
const booked = async (ctx: Ctx, c: Row): Promise<number> => (await query<{ t: number }>(`select coalesce(sum(amount), 0)::float as t from payer_credit_move where agency_id = $1 and credit_id = $2 and status in ('done', 'sent')`, [ctx.agency.id, c.id]))[0]?.t ?? 0;
const move = (ctx: Ctx, c: Row, v: { kind: string; amount: number; reason: string; line?: string | null; other?: string | null; status?: string }) => query<{ id: string }>(`insert into payer_credit_move (agency_id, credit_id, kind, amount, reason, service_line_id, other_credit_id, status, by_id, by_name, at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) returning id`, [ctx.agency.id, c.id, v.kind, round2(v.amount), v.reason, v.line ?? null, v.other ?? null, v.status ?? 'done', ctx.user.id, ctx.user.name, now()]).then((r) => r[0]!.id);
async function add(ctx: Ctx, v: { payer_id: string; amount: number; received_on: string; kind: string; reference?: string | null; comment: string; remittance_id?: string | null }): Promise<Row> {
  // Two people may record at once: the number is taken by the first, and the second gets the next.
  for (let tries = 0; ; tries += 1) {
    const [last] = await query<{ n: number }>(`select coalesce(max(substring(number from 4)::int), 0) as n from payer_credit where agency_id = $1`, [ctx.agency.id]);
    const [c] = await query<Row>(`insert into payer_credit (agency_id, number, payer_id, remittance_id, amount, left_amount, received_on, kind, reference, comment, created_by, created_by_name, created_at) values ($1,$2,$3,$4,$5,$5,$6,$7,$8,$9,$10,$11,$12) on conflict (agency_id, number) do nothing returning *`, [ctx.agency.id, `CR-${String((last?.n ?? 0) + 1).padStart(6, '0')}`, v.payer_id, v.remittance_id ?? null, round2(v.amount), v.received_on, v.kind, v.reference ?? null, v.comment, ctx.user.id, ctx.user.name, now()]);
    if (c) { await book(ctx, c, v.amount, v.comment, v.kind === 'transfer' ? today(ctx) : v.received_on); return c; } if (tries > 5) throw conflict('The credit could not be saved. Try again.');
  }
}
/** The charge as money sees it: what it is on, and what the payer already paid on it. */
async function charge(ctx: Ctx, id: string): Promise<Row> { const l = await get(ctx, 'service_line', id); if (!l.claim_id) throw badRequest(`Charge ${String(l.number)} is not on a claim, so a payer has nothing to pay on it.`); return l; }
/** The claims that billed a charge, first payer first: its own, and the ones to the next payers. */
async function claimsOf(ctx: Ctx, line: Row): Promise<Row[]> {
  return query<Row>(`with recursive c as (select id, payer_id, 1 as step from o_claim where agency_id = $1 and id = $2 union all select n.id, n.payer_id, c.step + 1 from o_claim n join c on n.primary_claim_id = c.id where n.agency_id = $1 and n.deleted_at is null and n.status not in ('voided', 'superseded') and n.prior_payments->'lines' @> jsonb_build_array(jsonb_build_object('lineId', $3::text)))
    select id, payer_id from c order by step`, [ctx.agency.id, line.claim_id, line.id]);
}
async function claimTo(ctx: Ctx, line: Row, payerId: unknown, field: string): Promise<string> { const c = (await claimsOf(ctx, line)).find((x) => x.payer_id === payerId); if (!c) throw fieldError(field, 'This charge was billed to another payer.'); return String(c.id); }
async function settle(ctx: Ctx, line: Row): Promise<void> { await recomputeLine(ctx, String(line.id)); for (const c of await claimsOf(ctx, line)) await recomputeClaim(ctx, String(c.id)); }

defineAction({
  name: 'list_payer_credits', title: 'List unapplied payer money', effect: 'read', permission: ['remittance.view'], description: 'Money from payers that is not on a charge yet, with what was applied, moved or asked back.',
  input: z.object({ all: z.boolean().nullish().describe('Also those with nothing left.'), credit_id: z.uuid().nullish().describe('Only this one.') }),
  run: async (ctx, i) => {
    const rows = await query<Row>(`select c.id, c.number, c.payer_id, p.name as payer, c.amount::float as amount, c.left_amount::float as left_amount, to_char(c.received_on, 'YYYY-MM-DD') as received_on, c.kind, c.reference, c.comment, c.created_by_name, c.remittance_id, r.number as remittance,
        coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'kind', m.kind, 'amount', m.amount, 'reason', m.reason, 'status', m.status, 'by', m.by_name, 'by_id', m.by_id, 'at', m.at, 'decided_by', m.decided_by_name, 'decision_note', m.decision_note, 'method', m.method, 'sent_on', m.sent_on, 'proof', m.proof, 'line_id', m.service_line_id, 'line', l.number, 'other', o.number) order by m.at) from payer_credit_move m left join o_service_line l on l.id = m.service_line_id left join payer_credit o on o.id = m.other_credit_id where m.credit_id = c.id), '[]') as moves
       from payer_credit c join o_payer p on p.id = c.payer_id left join o_remittance r on r.id = c.remittance_id
      where c.agency_id = $1 and ($3::uuid is null or c.id = $3) and ($2 or c.left_amount > 0.004 or exists (select 1 from payer_credit_move m where m.credit_id = c.id and m.status in ('requested', 'approved'))) order by c.received_on desc, c.created_at desc limit 500`, [ctx.agency.id, i.all === true, i.credit_id ?? null]);
    return { credits: rows, total: round2(rows.reduce((s, r) => s + Number(r.left_amount), 0)), can_edit: ctx.can('billing.post'), me: ctx.user.id };
  },
});

defineAction({
  name: 'hold_payer_money', title: 'Record unapplied payer money', effect: 'change', permission: PERMISSION, description: 'Records money a payer sent that belongs to no charge yet. From a remittance, it takes the part that is not posted.',
  input: z.object({ payer_id: z.uuid('Payer is required.').describe('The payer.'), amount: AMOUNT.describe('Amount.'), received_on: z.iso.date('Date received is required.').describe('Date received.'), kind: z.enum(['overpaid', 'advance', 'unidentified', 'other']).describe('Why it is not on a charge.'), reference: z.string().trim().max(120).nullish().describe('Check or transfer number.'), comment: z.string().trim().min(3, 'Comment is required.').max(1000).describe('What is known about it.'), remittance_id: z.uuid().nullish().describe('The remittance it came with.'), remittance_line_id: z.uuid().nullish().describe('One line of the remittance that can’t be posted, such as one whose claim nobody finds. Its whole payment is held, and the line is done.') }),
  run: async (ctx, i) => {
    if (i.received_on > today(ctx)) throw fieldError('received_on', 'The date received can’t be in the future.'); await get(ctx, 'payer', i.payer_id); await assertPeriodOpen(ctx, i.received_on);
    const line = i.remittance_line_id ? await get(ctx, 'remittance_line', i.remittance_line_id) : null; if (line) { i.remittance_id = String(line.remittance_id); if (line.posted) throw badRequest('This line is posted. Reverse the posting first.'); if (Math.abs(n(line.paid) - i.amount) > 0.004) throw fieldError('amount', `The whole payment of the line is held: ${money(n(line.paid))}.`); }
    if (i.remittance_id) { const r = await get(ctx, 'remittance', i.remittance_id); if (r.payer_id !== i.payer_id) throw fieldError('payer_id', 'The remittance is from another payer.'); if (i.amount > n(r.unposted) + 0.004) throw fieldError('amount', `${money(Math.max(0, n(r.unposted)))} of this remittance is not posted.`); }
    const c = await add(ctx, i); if (line) await update(ctx, 'remittance_line', String(line.id), { posted: true, posted_at: now().toISOString(), posted_by: ctx.user.id, reversed: true, match_note: `Held as unapplied money ${String(c.number)}` });
    if (i.remittance_id) await refreshRemittance(ctx, i.remittance_id); await logBilling(ctx, `Unapplied payer money ${c.number} recorded: ${money(i.amount)}. ${i.comment}`, 'remittance', i.remittance_id ?? c.id); return { id: c.id, number: c.number };
  },
});

defineAction({
  name: 'apply_payer_credit', title: 'Apply payer money to a charge', effect: 'change', permission: PERMISSION, description: 'Posts unapplied payer money as a payment on a charge that was billed to the same payer.',
  input: z.object({ credit_id: z.uuid().describe('The credit.'), charge_id: z.uuid('Charge is required.').describe('The charge.'), amount: AMOUNT.describe('Amount to post.'), reason: REASON.describe('Why it belongs to this charge.') }),
  run: async (ctx, i) => {
    const c = await credit(ctx, i.credit_id); const l = await charge(ctx, i.charge_id); const claimId = await claimTo(ctx, l, c.payer_id, 'charge_id');
    if (i.amount > n(l.balance) + 0.004) throw fieldError('amount', `The balance of this charge is ${money(Math.max(0, n(l.balance)))}.`); await assertPeriodOpen(ctx, today(ctx)); await take(ctx, c, i.amount); await book(ctx, c, -i.amount, `applied to charge ${String(l.number)}`, today(ctx));
    await postEntry(ctx, { type: 'payment', amount: round2(i.amount), posted_on: today(ctx), claim_id: claimId, service_line_id: l.id, member_id: l.member_id, payer_id: c.payer_id, reason_text: `From ${c.number}: ${i.reason}`.slice(0, 250), reference: c.reference ?? c.number }); await move(ctx, c, { kind: 'applied', amount: i.amount, reason: i.reason, line: l.id }); await settle(ctx, l); return { left: (await credit(ctx, c.id)).left_amount };
  },
});

defineAction({
  name: 'transfer_payer_credit', title: 'Move payer money to another payer', effect: 'change', permission: PERMISSION, description: 'Moves unapplied money to another payer’s account, for example when a plan paid under the wrong name. Both sides keep the reference.',
  input: z.object({ credit_id: z.uuid().describe('The credit.'), to_payer_id: z.uuid('Payer is required.').describe('The payer it belongs to.'), amount: AMOUNT.describe('Amount.'), reason: REASON.describe('Why.') }),
  run: async (ctx, i) => {
    const c = await credit(ctx, i.credit_id); if (c.payer_id === i.to_payer_id) throw fieldError('to_payer_id', 'Choose another payer.'); const to = await get(ctx, 'payer', i.to_payer_id); const from = await get(ctx, 'payer', c.payer_id); await assertPeriodOpen(ctx, today(ctx)); await take(ctx, c, i.amount); await book(ctx, c, -i.amount, `moved to ${String(to.name)}`, today(ctx));
    const made = await add(ctx, { payer_id: to.id, amount: i.amount, received_on: String(isoDate(c.received_on)), kind: 'transfer', reference: c.reference, comment: `Moved from ${c.number} (${String(from.name)}). ${i.reason}` }); await move(ctx, c, { kind: 'transferred', amount: i.amount, reason: i.reason, other: made.id }); return { id: made.id, number: made.number };
  },
});

defineAction({
  name: 'request_payer_refund', title: 'Ask to refund a payer', effect: 'change', permission: PERMISSION, description: 'Asks a second person to approve sending unapplied money back to the payer. The money is set aside until they decide.',
  input: z.object({ credit_id: z.uuid().describe('The credit.'), amount: AMOUNT.describe('Amount.'), reason: REASON.describe('Why it goes back.') }),
  run: async (ctx, i) => {
    const c = await credit(ctx, i.credit_id); await take(ctx, c, i.amount); const id = await move(ctx, c, { kind: 'refund', amount: i.amount, reason: i.reason, status: 'requested' });
    const [who] = await query<{ user_id: string }>(`select m.user_id from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.status = 'active' and m.user_id <> $2 and 'billing.post' = any(r.permissions) order by (r.key = 'billing_supervisor') desc, (r.key = 'agency_admin') desc, m.created_at limit 1`, [ctx.agency.id, ctx.user.id]);
    await createTask(ctx, { subject: `Decide the refund of ${money(i.amount)} from ${c.number}`, assignee_id: who?.user_id ?? null, due_date: today(ctx), priority: 'high', source: 'Billing', source_key: `credit:${id}:refund` }); return { id };
  },
});
async function refund(ctx: Ctx, id: string, status: string): Promise<Row> { const [m] = await query<Row>(`select *, amount::float as amount from payer_credit_move where agency_id = $1 and id = $2 and kind = 'refund'`, [ctx.agency.id, id]); if (!m) throw notFound('Refund'); if (m.status !== status) throw conflict(status === 'requested' ? 'This refund was already decided.' : 'This refund is not approved, or it was already recorded.'); return m; }
defineAction({
  name: 'decide_payer_refund', title: 'Decide a payer refund', effect: 'final', permission: PERMISSION, description: 'A second person approves or returns a refund to a payer. The person who asked cannot approve it.',
  input: z.object({ refund_id: z.uuid().describe('The refund.'), approve: z.boolean().describe('Approve, or return it.'), note: z.string().trim().max(500).nullish().describe('Reason when it is returned.') }),
  run: async (ctx, i) => {
    const m = await refund(ctx, i.refund_id, 'requested'); if (i.approve && m.by_id === ctx.user.id && twoPeopleRequired(ctx)) throw forbidden('A refund is approved by someone else than the person who asked for it.'); if (!i.approve && !i.note) throw fieldError('note', 'Reason is required.');
    await query(`update payer_credit_move set status = $2, decided_by = $3, decided_by_name = $4, decided_at = $5, decision_note = $6 where id = $1`, [m.id, i.approve ? 'approved' : 'returned', ctx.user.id, ctx.user.name, now(), i.note ?? null]); if (!i.approve) await query(`update payer_credit set left_amount = left_amount + $2 where id = $1`, [m.credit_id, m.amount]); await closeTask(ctx, `credit:${m.id}:refund`); return { status: i.approve ? 'approved' : 'returned' };
  },
});
defineAction({
  name: 'record_payer_refund', title: 'Record that a refund was sent', effect: 'change', permission: PERMISSION, description: 'Records how and when an approved refund was sent to the payer, with its proof. The product sends no money.',
  input: z.object({ refund_id: z.uuid().describe('The refund.'), method: z.enum(['check', 'transfer', 'portal', 'offset']).describe('How it was sent.'), sent_on: z.iso.date('Date sent is required.').describe('Date sent.'), proof: z.string().trim().min(2, 'Reference is required.').max(300).describe('Check, transfer or confirmation number.') }),
  run: async (ctx, i) => {
    const m = await refund(ctx, i.refund_id, 'approved'); if (i.sent_on > today(ctx)) throw fieldError('sent_on', 'The date sent can’t be in the future.'); await assertPeriodOpen(ctx, i.sent_on); const c = await credit(ctx, m.credit_id); await book(ctx, c, -m.amount, `refund by ${i.method}, ${i.proof}`, i.sent_on, 'payer_refund');
    await query(`update payer_credit_move set status = 'sent', method = $2, sent_on = $3, proof = $4 where id = $1`, [m.id, i.method, i.sent_on, i.proof]); await logBilling(ctx, `Refund of ${money(m.amount)} from ${c.number} sent on ${i.sent_on} by ${i.method}, ${i.proof}`, 'remittance', c.remittance_id ?? c.id); return { status: 'sent' };
  },
});

defineAction({
  name: 'move_payer_takeback', title: 'Move a takeback to another charge', effect: 'change', permission: PERMISSION, description: 'A payer took money back on one charge that belongs to another. The takeback moves, and both charges keep an entry that names the other.',
  input: z.object({ remittance_line_id: z.uuid().describe('The posted line that took the money back.'), charge_id: z.uuid('Charge is required.').describe('The charge it belongs to.'), amount: AMOUNT.describe('Amount to move.'), reason: REASON.describe('Why.') }),
  run: async (ctx, i) => {
    const r = await get(ctx, 'remittance_line', i.remittance_line_id); if (!r.posted || r.reversed || n(r.paid) >= 0) throw badRequest('Choose a posted line on which the payer took money back.'); if (i.charge_id === r.service_line_id) throw fieldError('charge_id', 'Choose another charge.');
    const from = await charge(ctx, String(r.service_line_id)); const to = await charge(ctx, i.charge_id); const remit = await get(ctx, 'remittance', String(r.remittance_id)); const toClaim = await claimTo(ctx, to, remit.payer_id, 'charge_id');
    const [moved] = await query<{ t: number }>(`select coalesce(sum(amount), 0)::float as t from o_billing_transaction where agency_id = $1 and remittance_line_id = $2 and type = 'recoupment' and service_line_id = $3 and status = 'posted' and deleted_at is null and amount > 0`, [ctx.agency.id, r.id, from.id]); const left = round2(Math.abs(n(r.paid)) - (moved?.t ?? 0)); if (i.amount > left + 0.004) throw fieldError('amount', `${money(left)} of this takeback can still be moved.`);
    if (i.amount > n(to.paid) + 0.004) throw fieldError('amount', `The payer paid ${money(n(to.paid))} on charge ${String(to.number)}. It can’t take back more.`); await assertPeriodOpen(ctx, today(ctx)); const base = { type: 'recoupment', posted_on: today(ctx), payer_id: remit.payer_id, remittance_id: remit.id, remittance_line_id: r.id, reference: remit.payment_reference ?? null };
    await postEntry(ctx, { ...base, amount: round2(i.amount), claim_id: r.claim_id ?? from.claim_id, service_line_id: from.id, member_id: from.member_id, reason_text: `Takeback moved to ${String(to.number)}: ${i.reason}`.slice(0, 250) }); await postEntry(ctx, { ...base, amount: round2(-i.amount), claim_id: toClaim, service_line_id: to.id, member_id: to.member_id, reason_text: `Takeback moved from ${String(from.number)}: ${i.reason}`.slice(0, 250) }); await settle(ctx, from); await settle(ctx, to); return { left: round2(left - i.amount) };
  },
});

defineAction({
  name: 'post_negative_payment', title: 'Post a negative payment', effect: 'change', permission: PERMISSION, description: 'Takes back part of a payment on charges of one claim. The first payment stays, and a negative one is added beside it.',
  input: z.object({ claim_id: z.uuid().describe('The claim.'), lines: z.array(z.object({ charge_id: z.uuid().describe('The charge.'), amount: AMOUNT.describe('Amount to take off, as a positive number.') })).min(1, 'Choose at least one charge.').max(50).describe('Charges and amounts.'), reference: z.string().trim().max(120).nullish().describe('The payer’s reference.'), reason: REASON.describe('Why.') }),
  run: async (ctx, i) => {
    const claim = await get(ctx, 'claim', i.claim_id); await assertPeriodOpen(ctx, today(ctx)); const found = [];
    for (const [k, x] of i.lines.entries()) { const l = await charge(ctx, x.charge_id); if (!(await claimsOf(ctx, l)).some((c) => c.id === claim.id)) throw fieldError(`lines.${k}.charge_id`, 'This charge is not on the claim.'); const [p] = await query<{ t: number }>(`select coalesce(sum(amount), 0)::float as t from o_billing_transaction where agency_id = $1 and service_line_id = $2 and claim_id = $3 and type in ('payment', 'recoupment') and status = 'posted' and deleted_at is null`, [ctx.agency.id, l.id, claim.id]); if (x.amount > (p?.t ?? 0) + 0.004) throw fieldError(`lines.${k}.amount`, `The payer paid ${money(p?.t ?? 0)} on charge ${String(l.number)}.`); found.push({ l, amount: x.amount }); }
    for (const { l, amount } of found) { await postEntry(ctx, { type: 'payment', amount: round2(-amount), posted_on: today(ctx), claim_id: claim.id, service_line_id: l.id, member_id: l.member_id, payer_id: claim.payer_id, reason_text: `Negative payment: ${i.reason}`.slice(0, 250), reference: i.reference ?? null }); await recomputeLine(ctx, l.id); } await recomputeClaim(ctx, claim.id); return { total: round2(-found.reduce((s, x) => s + x.amount, 0)) };
  },
});

defineAction({
  name: 'transfer_charge_balance', title: 'Move a balance to who owes it', effect: 'change', permission: ['service_line.edit'], description: 'Moves what is left on a charge to the member’s next payer, or to the member. A Medi-Cal member never receives a balance for a covered service.',
  input: z.object({ charge_id: z.uuid().describe('The charge.'), to: z.enum(['next_payer', 'member']).describe('Who owes it.'), amount: AMOUNT.nullish().describe('Amount for the member. The whole balance when left out.'), reason: REASON.describe('Why.') }),
  run: async (ctx, i) => {
    const l = await charge(ctx, i.charge_id); if (n(l.balance) <= 0.004) throw badRequest('Nothing is left on this charge.');
    if (i.to === 'next_payer') { const chain = await claimsOf(ctx, l); const made = await createSecondaryClaim(ctx, String(chain.at(-1)!.id)); if (!made) throw badRequest('The member has no next payer on file for this date.'); await logBilling(ctx, `Balance of ${String(l.number)} moved to the next payer: ${i.reason}`, 'claim', made.id); return { claim_id: made.id as string | null, claim_number: String(made.number) as string | null }; }
    const day = String(isoDate(l.service_date)); const why = await whyNotMemberBillable(ctx, { memberId: String(l.member_id), date: day, payerId: l.payer_id as string | null, programId: l.program_id as string | null, line: l }); if (why) throw badRequest(why.message);
    const open = round2(n(l.balance) - n(l.patient_responsibility)); const amount = i.amount ?? open; if (open <= 0.004) throw badRequest('The balance is already the member’s.'); if (amount > open + 0.004) throw fieldError('amount', `${money(open)} can still be moved.`); await assertPeriodOpen(ctx, today(ctx));
    await postEntry(ctx, { type: 'patient_responsibility', amount: round2(amount), posted_on: today(ctx), claim_id: l.claim_id, service_line_id: l.id, member_id: l.member_id, payer_id: l.payer_id, reason_text: i.reason.slice(0, 250) }); await settle(ctx, l); return { claim_id: null, claim_number: null };
  },
});
