// A task's sentence names what to do and for whom, never the number of another record: the number is a line inside the task.
// Tasks the product wrote before that rule get the sentence it writes now. Runs at start and finds nothing afterwards.
import { query } from '../../db/client.js';

export async function subjectsWithoutNumbers(): Promise<void> {
  await query(`update o_task set
      description = case when description is null and description_rich is null then (case when source_key like 'authorization:%' then 'Authorization ' else 'Referral ' end) || substring(subject from '([A-Z]+-[0-9]+)') else description end,
      subject = case
        when source_key ~ '^authorization:[^:]+:renew$' then regexp_replace(subject, 'Send the renewal of [A-Z]+-[0-9]+ to the plan', 'Send the authorization renewal to the plan')
        when source_key like 'authorization:%' then regexp_replace(subject, ' on [A-Z]+-[0-9]+', '')
        when source_key like 'referral_out:%' then regexp_replace(subject, '^Follow up on referral [A-Z]+-[0-9]+', 'Follow up on the referral')
        else regexp_replace(subject, ' on referral [A-Z]+-[0-9]+', ' on the referral') end
    where deleted_at is null and status not in ('done', 'cancelled') and subject ~ '[A-Z]+-[0-9]+'
      and (source_key ~ '^authorization:[^:]+:(late|units|renew)$' or source_key ~ '^referral_out:[^:]+:follow_up$' or source_key ~ ':plan_(decision|referrer_told|member_told|closure|inquiry)$')`);
}
