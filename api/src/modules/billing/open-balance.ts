// What "open balance" means, once, for every list, report and answer of the assistant. A payer has a balance open only on a claim it has: sent, and not turned back before
// processing. A draft, an approved claim that was not sent and a rejected one are work for the biller, not money a payer has to pay. `l` is the charge, `c` its claim.
import type { Ctx } from '../../lib/context.js';
import { query } from '../../db/client.js';
import { OPEN_WITH_PAYER, SENT, whereOf } from './figure-rules.js';

export const WITH_PAYER = `(c.id is not null and c.deleted_at is null and ${whereOf(OPEN_WITH_PAYER, 'l')})`;
/** Billed to the member: self-pay, copay and what is on their statement. Never a Medi-Cal service. */
export const WITH_MEMBER = `(coalesce(l.balance, 0) > 0.005 and (l.status = 'member_bill' or (coalesce(l.self_pay, false) and l.status in ('paid', 'denied', 'on_claim'))))`;

/** One member's money with the payers, counted on charges, so that a claim to the next payer does not count twice. The caller has checked that the person may see the member. */
export async function payerFigures(ctx: Ctx, memberId: string): Promise<{ billed: number; paid: number; owes: number }> {
  const [r] = await query<{ billed: string; paid: string; owes: string }>(`select coalesce(sum(l.charge) filter (where c.submitted_at is not null and c.status in (${[...SENT, 'closed'].map((s) => `'${s}'`).join(', ')})), 0) as billed,
    coalesce(sum(l.paid - coalesce(own.amount, 0)), 0) as paid, coalesce(sum(l.balance) filter (where ${WITH_PAYER}), 0) as owes
    from o_service_line l left join o_claim c on c.id = l.claim_id
    left join lateral (select sum(t.amount) as amount from o_billing_transaction t where t.agency_id = l.agency_id and t.service_line_id = l.id and t.type = 'patient_payment' and t.status = 'posted' and t.deleted_at is null) own on true where l.agency_id = $1 and l.member_id = $2 and l.deleted_at is null`, [ctx.agency.id, memberId]);
  return { billed: Number(r?.billed ?? 0), paid: Number(r?.paid ?? 0), owes: Number(r?.owes ?? 0) };
}
