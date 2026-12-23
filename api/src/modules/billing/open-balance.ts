// What "open balance" means, once, for every list, report and answer of the assistant. A payer has a balance open only on a claim it has: sent, and not turned back before
// processing. A draft, an approved claim that was not sent and a rejected one are work for the biller, not money a payer has to pay. `l` is the charge, `c` its claim.
export const WITH_PAYER = `(coalesce(l.balance, 0) > 0.005 and l.status in ('on_claim', 'denied', 'paid') and not coalesce(l.self_pay, false) and c.id is not null and c.deleted_at is null and c.submitted_at is not null and c.status in ('submitted', 'accepted', 'adjudicated'))`;
/** Billed to the member: self-pay, copay and what is on their statement. Never a Medi-Cal service. */
export const WITH_MEMBER = `(coalesce(l.balance, 0) > 0.005 and (l.status = 'member_bill' or (coalesce(l.self_pay, false) and l.status in ('paid', 'denied', 'on_claim'))))`;
