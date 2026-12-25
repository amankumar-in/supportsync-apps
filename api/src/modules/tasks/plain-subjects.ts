// A task's sentence names what to do and for whom, never the number of another record: the number is a line inside the task.
// Tasks the product wrote before that rule get the sentence it writes now. Runs at start and finds nothing afterwards.
// The same for a task that asks a member about a step of the care plan: it named the heading of the to-do, also in the member's language, in place of the step.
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
  await query(`update o_task t set subject = regexp_replace(t.subject, ': “(From your care plan|De su plan de atención)”$', ' about the care plan step “' || replace(regexp_replace(btrim(d.question), '\\.$', ''), '\\', '') || '”')
    from portal_todo d where d.agency_id = t.agency_id and t.source_key = 'todo:' || d.id || ':ask' and d.source_key like 'care_plan_action:%' and d.question is not null
      and t.deleted_at is null and t.status not in ('done', 'cancelled') and t.subject ~ ': “(From your care plan|De su plan de atención)”$'`);
  // Asking a member about their care plan says what to ask, not the heading of the member website.
  await query(`update o_task t set subject = replace(t.subject, '“' || p.title || '”', '“' || left(p.question, 160) || '”') from portal_todo p
    where t.agency_id = p.agency_id and t.source_key = 'todo:' || p.id || ':ask' and t.deleted_at is null and t.status not in ('done', 'cancelled')
      and p.kind = 'confirm' and p.title in ('From your care plan', 'De su plan de atención') and coalesce(p.question, '') <> '' and position('“' || p.title || '”' in t.subject) > 0`);
}
