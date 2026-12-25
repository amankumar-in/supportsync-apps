// Balances still open on charges, worked as a list: find them by age, payer and size, and ask for a write-off of many at once
// with one reason. A second person approves the set (BILL-220).
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { forbidden, HttpError } from '../../lib/errors.js';
import { defineAction, fieldError } from './access.js';
import { visibleIds } from '../../platform/engine.js';
import { decideWriteOff, requestWriteOff } from './posting.js';
import { WITH_MEMBER, WITH_PAYER } from './open-balance.js';
import { ofCategory, round2, today, update } from './store.js';

const filters = {
  payer_id: z.uuid().optional().describe('Only this payer.'), payer_category: z.string().max(60).optional().describe('Only payers of this category (payer_category).'), max_balance: z.number().positive().optional().describe('Only balances up to this amount.'), min_age_days: z.number().int().min(0).max(3650).optional().describe('Only services at least this many days old.'), self_pay: z.boolean().optional().describe('True: balances the member owes. False: balances a payer owes.'),
};
async function openBalances(ctx: Ctx, i: { payer_id?: string; payer_category?: string; max_balance?: number; min_age_days?: number; self_pay?: boolean }) {
  const list = await query<Record<string, any>>(
    `select l.id, l.number, l.member_id, concat_ws(', ', m.last_name, m.first_name) as member_name, l.payer_id, p.name as payer_name, l.claim_id, c.number as claim_number, l.service_date::text as service_date, l.service_code, l.status as line_status, c.status as claim_status, l.charge::float as charge, l.balance::float as balance, ${WITH_MEMBER} as self_pay, ($2::date - l.service_date) as age_days
       from o_service_line l join o_member m on m.id = l.member_id left join o_payer p on p.id = l.payer_id left join o_claim c on c.id = l.claim_id
      where l.agency_id = $1 and l.deleted_at is null and (${WITH_PAYER} or ${WITH_MEMBER}) and ($3::uuid is null or l.payer_id = $3) and ($7::text is null or ${ofCategory('l.payer_id', '$7')}) and ($4::float is null or l.balance <= $4) and ($5::int is null or $2::date - l.service_date >= $5) and ($6::boolean is null or ${WITH_MEMBER} = $6)
        and not exists (select 1 from o_billing_transaction t where t.service_line_id = l.id and t.deleted_at is null and t.type = 'write_off' and t.status = 'pending_approval')
      order by l.service_date limit 2000`, [ctx.agency.id, today(ctx), i.payer_id ?? null, i.max_balance ?? null, i.min_age_days ?? null, i.self_pay ?? null, i.payer_category ?? null]);
  const seen = await visibleIds(ctx, 'member', [...new Set(list.map((r) => String(r.member_id)))]);
  return list.filter((r) => seen.has(r.member_id));
}
defineAction({
  name: 'list_open_balances', title: 'List open balances', effect: 'read', permission: ['service_line.view'], description: 'Lists charges with an open balance: on claims a payer has, or billed to the member. The same balances as in accounts receivable. Claims that were not sent, or were rejected, are not in it. Oldest first. Charges already waiting for a write-off are left out.', input: z.object(filters),
  run: async (ctx, i) => {
    // A role that shows no amounts cannot find one out by asking for balances up to a size.
    const amounts = ctx.can('rate.view'); if (i.max_balance && !amounts) throw forbidden('Your role can\'t view rates and amounts, so you can\'t sort or filter balances by amount.');
    const list = await openBalances(ctx, i); return { balances: list, total: amounts ? round2(list.reduce((s, r) => s + r.balance, 0)) : null };
  },
});
defineAction({
  name: 'request_write_offs', title: 'Request write-off of many balances', effect: 'change', permission: ['billing.request_write_off'], description: 'Asks for the whole balance of each chosen charge to be written off, with one reason. No balance changes until a second person approves the set.',
  input: z.object({ service_line_ids: z.array(z.uuid()).min(1, 'Choose at least one balance.').max(500).describe('The charges, from list_open_balances.'), reason: z.string({ error: 'Reason is required.' }).min(1, 'Reason is required.').max(120).describe('A value from the write-off reason list.'), notes: z.string({ error: 'Note to approver is required.' }).trim().min(5, 'Enter the reason for the write-off. The approver sees it.').max(1000).describe('For the person who approves.') }),
  run: async (ctx, i) => {
    const group = randomUUID(); let total = 0; let requested = 0; const skipped: Array<{ id: string; reason: string }> = [];
    for (const id of [...new Set(i.service_line_ids)]) {
      try { for (const t of await requestWriteOff(ctx, { serviceLineId: id, reason: i.reason, notes: i.notes })) { await update(ctx, 'billing_transaction', t.id, { request_group: group }); total += Number(t.amount); requested++; } }
      catch (error) { if (!(error instanceof HttpError)) throw error; skipped.push({ id, reason: error.message }); }
    }
    if (!requested) throw fieldError('service_line_ids', skipped[0]?.reason ?? 'There is no balance to write off.');
    return { group, requested, total: round2(total), skipped };
  },
});
defineAction({
  names: { ids: 'billing_transaction' }, name: 'decide_write_offs', title: 'Decide write-off requests', effect: 'final', permission: ['billing.write_off'], description: 'Approves or rejects several write-off or refund requests at once. A person never decides a request of their own.',
  input: z.object({ ids: z.array(z.uuid()).min(1, 'Choose at least one request.').max(500).describe('The requests.'), approve: z.boolean().describe('True approves, false rejects.'), note: z.string().trim().max(500).optional().describe('Required to reject.') }),
  run: async (ctx, i) => {
    if (!i.approve && !i.note) throw fieldError('note', 'Reason is required.');
    let done = 0; const failed: Array<{ id: string; reason: string }> = [];
    for (const id of i.ids) try { await decideWriteOff(ctx, id, i.approve, i.note ?? null); done++; } catch (error) { if (!(error instanceof HttpError)) throw error; failed.push({ id, reason: error.message }); }
    if (!done) throw new HttpError(400, 'invalid_input', failed[0]!.reason);
    return { done, failed };
  },
});
