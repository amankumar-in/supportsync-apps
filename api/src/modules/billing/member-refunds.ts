// Money given back to a member in cash, by check or by transfer (BILL-187): one person asks, a second one approves, and the payment is recorded with its
// date and proof. Precedent: patient refunds in Tebra and athenahealth. SupportSync sends no money. The amount comes out of the member's credit and is set
// aside as soon as it is asked for, so nobody can use it twice. A card payment is refunded to the card (processor.ts).
import { z } from 'zod';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { conflict, forbidden } from '../../lib/errors.js';
import { usDay } from '../../lib/words.js';
import { closeTask, createTask } from '../clinical/common.js';
import { defineAction, fieldError, mine } from './access.js';
import { assertTillOpen, memberAccount, moneyAtOnce } from './member-billing.js';
import { assertPeriodOpen } from './posting.js';
import { create, get, isoDate, n, round2, today, twoPeopleRequired, update, type Row } from './store.js';

const PERMISSION = ['billing.post']; const REASON = z.string().trim().min(3, 'Reason is required.').max(300);
const METHOD = z.enum(['check', 'cash', 'bank'], 'Refund method is required.');
export const canApproveRefund = (ctx: Ctx) => ctx.can('billing.write_off') || ctx.can('setup.agency');
const dollars = (v: number) => `$${v.toFixed(2)}`; const taskKey = (id: string, step: 'decide' | 'send') => `member_refund:${id}:${step}`;
const REFUND = z.uuid().describe('The refund.');

async function inState(ctx: Ctx, id: string, status: 'requested' | 'approved'): Promise<Row> {
  const r = await get(ctx, 'member_refund', id);
  if (r.status !== status) throw conflict(status === 'requested' ? 'This refund was already decided.' : 'This refund is not approved, or it was already recorded.'); return r;
}

defineAction({
  name: 'list_member_refunds', title: 'List refunds to members', effect: 'read', permission: [], description: 'Lists refunds to members by cash, check or bank transfer: the ones still open, or all.',
  input: z.object({ all: z.boolean().default(false).describe('Also the ones that were sent, returned or withdrawn.'), member_id: z.uuid().nullish().describe('Only this member.') }),
  run: async (ctx, i) => {
    if (!ctx.can('billing.post') && !ctx.can('service_line.view')) throw forbidden('Your role does not include member accounts.');
    const params: unknown[] = [ctx.agency.id, i.all || Boolean(i.member_id), i.member_id ?? null];
    const list = await query<Row>(`select t.*, concat_ws(', ', m.last_name, m.first_name) as member_name, a.name as asked_by, d.name as decided_name from o_member_refund t join o_member m on m.id = t.member_id left join "user" a on a.id = t.requested_by left join "user" d on d.id = t.decided_by
      where t.agency_id = $1 and t.deleted_at is null and ($2 or t.status in ('requested', 'approved')) and ($3::uuid is null or t.member_id = $3::uuid) and ${mine(ctx, 'member_refund', 't.id', params)} order by t.created_at desc limit 500`, params);
    return { refunds: list.map((r) => ({ id: String(r.id), number: String(r.number), member_id: String(r.member_id), member_name: String(r.member_name), amount: n(r.amount), method: String(r.method), reason: String(r.reason), status: String(r.status), requested_on: r.created_at, asked_by: r.asked_by ?? null, asked_by_me: r.requested_by === ctx.user.id, decided_by: r.decided_name ?? null, decision_note: r.decision_note ?? null, sent_on: isoDate(r.sent_on), proof: r.proof ?? null })), can_ask: ctx.can('billing.post'), can_approve: canApproveRefund(ctx), two_people: twoPeopleRequired(ctx) };
  },
});
defineAction({
  name: 'request_member_refund', title: 'Ask to refund a member', effect: 'change', permission: PERMISSION, description: 'Asks a second person to approve giving a member’s credit back in cash, by check or by bank transfer. The amount is set aside until they decide.',
  input: z.object({ member_id: z.uuid().describe('The member.'), amount: z.number('Amount is required.').positive('Enter an amount above zero.').max(1_000_000).describe('Amount.'), method: METHOD.describe('How it will be paid.'), reason: REASON.describe('Why the money goes back.') }),
  run: (ctx, i) => moneyAtOnce(ctx, [i.member_id], async () => {
    const a = await memberAccount(ctx, i.member_id); if (i.amount > a.unapplied_credit + 0.005) throw fieldError('amount', a.unapplied_credit > 0.005 ? `The member has ${dollars(a.unapplied_credit)} of credit. Enter an amount up to that.` : 'The member has no credit. Move the payment off its charge first.');
    const r = await create(ctx, 'member_refund', { member_id: i.member_id, amount: round2(i.amount), method: i.method, reason: i.reason, status: 'requested', requested_by: ctx.user.id });
    const [who] = await query<{ user_id: string }>(`select m.user_id from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.status = 'active' and ($3 or m.user_id <> $2) and ('billing.write_off' = any(r.permissions) or '*' = any(r.permissions)) order by (r.key = 'billing_supervisor') desc, (r.key = 'agency_admin') desc, m.created_at limit 1`, [ctx.agency.id, ctx.user.id, !twoPeopleRequired(ctx)]);
    await createTask(ctx, { subject: `Decide refund ${String(r.number)} of ${dollars(i.amount)}`, assignee_id: who?.user_id ?? null, due_date: today(ctx), priority: 'high', member_id: i.member_id, source: 'Billing', source_key: taskKey(r.id, 'decide') });
    return { id: r.id, number: r.number };
  }),
});
defineAction({
  name: 'decide_member_refund', title: 'Decide a member refund', effect: 'final', permission: [], description: 'A second person approves or returns a refund to a member. The person who asked cannot approve it.',
  input: z.object({ member_refund_id: REFUND, approve: z.boolean().describe('Approve, or return it.'), note: z.string().trim().max(300).nullish().describe('Reason when it is returned.') }),
  run: async (ctx, i) => {
    if (!canApproveRefund(ctx)) throw forbidden('Approving a refund needs a supervisor or administrator.'); const first = await get(ctx, 'member_refund', i.member_refund_id);
    return moneyAtOnce(ctx, [String(first.member_id)], async () => {
      const r = await inState(ctx, i.member_refund_id, 'requested');
      if (i.approve && twoPeopleRequired(ctx) && r.requested_by === ctx.user.id) throw forbidden('You asked for this refund, so someone else must approve it.'); if (!i.approve && !i.note) throw fieldError('note', 'Reason is required.');
      await update(ctx, 'member_refund', r.id, { status: i.approve ? 'approved' : 'returned', decided_by: ctx.user.id, decided_at: now().toISOString(), decision_note: i.note ?? null }, i.approve ? 'Refund approved' : `Refund returned: ${i.note}`); await closeTask(ctx, taskKey(r.id, 'decide'));
      if (i.approve) await createTask(ctx, { subject: `Pay refund ${String(r.number)} of ${dollars(n(r.amount))} and record it`, assignee_id: r.requested_by, due_date: today(ctx), member_id: r.member_id, source: 'Billing', source_key: taskKey(r.id, 'send') });
      return { status: i.approve ? 'approved' : 'returned' };
    });
  },
});
defineAction({
  name: 'withdraw_member_refund', title: 'Withdraw a member refund', effect: 'change', permission: PERMISSION, description: 'Takes back a refund that was not paid yet. The amount is the member’s credit again.',
  input: z.object({ member_refund_id: REFUND, reason: REASON.describe('Reason.') }),
  run: async (ctx, i) => {
    const first = await get(ctx, 'member_refund', i.member_refund_id);
    return moneyAtOnce(ctx, [String(first.member_id)], async () => {
      const r = await get(ctx, 'member_refund', i.member_refund_id); if (!['requested', 'approved'].includes(String(r.status))) throw conflict('This refund was already recorded or closed.');
      await update(ctx, 'member_refund', r.id, { status: 'withdrawn', decision_note: i.reason }, `Refund withdrawn: ${i.reason}`); await closeTask(ctx, taskKey(r.id, 'decide')); await closeTask(ctx, taskKey(r.id, 'send')); return { status: 'withdrawn' };
    });
  },
});
defineAction({
  name: 'record_member_refund', title: 'Record that a member was refunded', effect: 'final', permission: PERMISSION, description: 'Records how and when an approved refund was paid to the member, with its proof, and takes it off the member’s credit. SupportSync sends no money.',
  input: z.object({ member_refund_id: REFUND, method: METHOD.describe('How it was paid.'), sent_on: z.iso.date('Date paid is required.').describe('Date paid.'), proof: z.string().trim().min(2, 'Proof is required.').max(300).describe('Check or transfer number, or who signed for the cash.') }),
  run: async (ctx, i) => {
    const first = await get(ctx, 'member_refund', i.member_refund_id);
    return moneyAtOnce(ctx, [String(first.member_id)], async () => {
      const r = await inState(ctx, i.member_refund_id, 'approved'); if (i.sent_on > today(ctx)) throw fieldError('sent_on', 'The date paid can’t be in the future.'); await assertPeriodOpen(ctx, i.sent_on); if (i.method === 'cash') await assertTillOpen(ctx, 'cash', i.sent_on);
      await create(ctx, 'billing_transaction', { type: 'member_credit', status: 'posted', amount: round2(-n(r.amount)), posted_on: i.sent_on, member_id: r.member_id, reference: r.number, reason_text: `Refund by ${i.method === 'bank' ? 'bank transfer' : i.method}, ${i.proof}: ${r.reason}`.slice(0, 250), requested_by: r.requested_by, approved_by: r.decided_by, approved_at: r.decided_at });
      await update(ctx, 'member_refund', r.id, { status: 'sent', method: i.method, sent_on: i.sent_on, sent_by: ctx.user.id, proof: i.proof }, `Refund paid on ${usDay(i.sent_on)}`); await closeTask(ctx, taskKey(r.id, 'send')); return { status: 'sent' };
    });
  },
});
