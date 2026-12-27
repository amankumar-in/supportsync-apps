// What the payer decided about a claim, in one word: denied when every service was denied, partly paid when the payer paid something and
// refused something, not paid when it paid nothing and refused something without denying all of it (the whole amount put on the member). It is worked out from the posted remittance lines (the newest one for each service), which posting already names
// (`result`, `is_denial` in posting-rules.ts). The claim's status stays what it is; lists, the claim, the member and reports show this word
// in its place while the status only says that the payer answered. Nobody types it and no other code writes it (platform/facts.ts).
import { both, defineCopy } from '../../platform/facts.js';

export const DECISION = 'claim_payer_decision';
/** The newest posted line of each service of the claim, without lines that were taken back. */
const lines = (c: string): string => `(select distinct on (coalesce(rl.service_line_id, rl.id)) rl.result, coalesce(rl.is_denial, false) as refused, coalesce(rl.paid, 0) as paid
  from o_remittance_line rl where rl.agency_id = ${c}.agency_id and rl.claim_id = ${c}.id and rl.deleted_at is null and coalesce(rl.posted, false)
    and not coalesce(rl.reversed, false) and not coalesce(rl.is_reversal, false)
  order by coalesce(rl.service_line_id, rl.id), rl.posted_at desc nulls last)`;
export const payerDecisionSql = (c: string): string => `(select case when count(*) = 0 then null when bool_and(x.result = 'denied') then 'denied'
  when bool_or(x.refused) and sum(x.paid) > 0 then 'partly_paid'
  when bool_or(x.refused) then 'not_paid' else null end from ${lines(c)} x)`;

defineCopy({
  key: DECISION, reason: 'Posted remittance lines', object: 'claim',
  sets: { payer_decision: payerDecisionSql },
  follows: { claim: (c) => (c.type === 'created' || c.type === 'restored' || c.changes.payer_decision ? [c.record.id] : []), remittance_line: (c) => both(c, 'claim_id') },
});
