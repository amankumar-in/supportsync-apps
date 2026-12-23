// Runs at every start and changes nothing the second time: what agencies made before a CRM rule still need for it.
import { query } from '../../db/client.js';

export async function prepareCrm(): Promise<void> {
  // Leads from before lead types. The same rule as for a new one (`leadType`).
  await query(`update o_lead set type = case when date_of_birth is null and cin is null and (coalesce(company, '') <> '' or interests = array['partnership']) then 'partner' else 'member' end where type is null`);
  // The result of leads and opportunities from before it was kept. Agencies could not add closing stages then.
  await query(`update o_lead set result = case when status = 'converted' then 'won' when status in ('unqualified', 'lost') then 'lost' else 'open' end where result is null`);
  await query(`update o_opportunity set result = case when stage in ('won', 'lost') then stage else 'open' end where result is null`);
  await query(`update o_lead set closed_on = updated_at::date where closed_on is null and result = 'lost'`);
  // The first starter rule put the person's name in a task, and a task's subject goes into notifications.
  await query(`update auto_rule set body = replace(body::text, 'Call {{first_name}} {{last_name}}', 'Call lead {{number}}')::jsonb where seed_key = 'lead_website_round_robin' and body::text like '%Call {{first_name}} {{last_name}}%'`);
  // Messages of rules from before rules could send. They are old news by now.
  await query(`update wf_message_queue set status = 'cancelled', hold_reason = 'Prepared before rules could send. It was never sent.' where status = 'queued' and outbox_id is null`);
}
