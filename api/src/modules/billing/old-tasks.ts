// Billing tasks written before 22 Dec 2026 showed stored codes and record ids. The one task per held charge was replaced by the billing fixes list, so an
// open one is cancelled; the wording of all of them is made readable. Runs at start and finds nothing afterwards.
import { query } from '../../db/client.js';

const ID = '[0-9a-f]{8}-[0-9a-f-]{27}';
export async function repairOldBillingTasks(): Promise<void> {
  await query(`update o_task set description = regexp_replace(description, '\\n*Open the [a-z ]+: /\\S+(\\s[^\\n]*)?', '', 'g') where description ~ 'Open the [a-z ]+: /'`);
  await query(`update o_task set subject = regexp_replace(subject, '^(Billing hold on [A-Z0-9-]+): [a-z_0-9]+ — ', '\\1: '), status = case when status in ('done', 'cancelled') then status else 'cancelled' end, cancel_reason = case when status in ('done', 'cancelled') then cancel_reason else 'Replaced by the billing fixes list' end where subject ~ '^Billing hold on [A-Z0-9-]+: [a-z_0-9]+ — '`);
  await query(`update o_task t set subject = left('Finish the payer contract setup for ' || c.name || ': ' || regexp_replace(t.subject, '^[^—]*— ', ''), 250) from o_payer_contract c where c.agency_id = t.agency_id and t.subject ~ '^Billing setup needed \\([a-z_]+\\) for contract ${ID} — ' and c.id::text = substring(t.subject from '${ID}')`);
  await query(`update o_task t set subject = left(regexp_replace(t.subject, '\\([0-9a-f]{8}\\)', 'for ' || replace(c.name, '\\', '')), 250) from o_payer_contract c where c.agency_id = t.agency_id and t.subject ~ '^Finish the payer contract setup \\([0-9a-f]{8}\\)' and left(c.id::text, 8) = substring(t.subject from '\\(([0-9a-f]{8})\\)')`);
  await query(`update o_task set subject = replace(subject, 'setup (no contr)', 'setup') where subject like 'Finish the payer contract setup (no contr)%'`);
  // One open task for each contract.
  await query(`update o_task t set status = 'cancelled', cancel_reason = 'Another task asks for the same contract' where t.status not in ('done', 'cancelled') and t.deleted_at is null and t.subject like 'Finish the payer contract setup%' and exists (select 1 from o_task o where o.agency_id = t.agency_id and o.deleted_at is null and o.status not in ('done', 'cancelled') and split_part(o.subject, ': ', 1) = split_part(t.subject, ': ', 1) and (o.created_at, o.id) > (t.created_at, t.id))`);
}

/** Claims saved before 23 Dec 2026: a replaced claim kept its balance beside the one of its correction, and a denied claim had a payment date. Runs at start and finds nothing afterwards. */
export async function repairClaimMoney(): Promise<void> {
  await query(`update o_claim set balance = 0 where status = 'superseded' and balance <> 0`);
  await query(`update o_claim c set paid_on = null where c.paid_on is not null and not exists (select 1 from o_billing_transaction x where x.agency_id = c.agency_id and x.claim_id = c.id and x.type = 'payment' and x.deleted_at is null)`);
}
