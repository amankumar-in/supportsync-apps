// Runs at every start and changes nothing the second time: what agencies made before a CRM rule still need for it.
import { query } from '../../db/client.js';
import { picklistOptions } from '../../platform/engine.js';
import { refreshScore, scoringOf } from './scoring.js';

export async function prepareCrm(): Promise<void> {
  // Leads from before lead types. The same rule as for a new one (`leadType`).
  await query(`update o_lead set type = case when date_of_birth is null and cin is null and (coalesce(company, '') <> '' or interests = array['partnership']) then 'partner' else 'member' end where type is null`);
  // The result of leads and opportunities from before it was kept. Agencies could not add closing stages then.
  await query(`update o_lead set result = case when status = 'converted' then 'won' when status in ('unqualified', 'lost') then 'lost' else 'open' end where result is null`);
  await query(`update o_opportunity set result = case when stage in ('won', 'lost') then stage else 'open' end where result is null`);
  await query(`update o_lead set closed_on = updated_at::date where closed_on is null and result = 'lost'`);
  // Contacts from before contact types: everyone the CRM kept until then was there for work.
  await query(`update o_contact set type = 'professional' where type is null`);
  // Opportunities from before a stage had a probability and a forecast category: what their stage says, the agency's own list first.
  for (const o of await query<{ agency_id: string; stage: string }>(`select distinct agency_id, stage from o_opportunity where forecast is null and result = 'open' and deleted_at is null`)) {
    const stage = (await picklistOptions(o.agency_id, 'opportunity_stage')).find((s) => s.value === o.stage);
    await query(`update o_opportunity set forecast = $3, probability = coalesce(probability, $4) where agency_id = $1 and stage = $2 and forecast is null and result = 'open'`, [o.agency_id, o.stage, stage?.forecast ?? 'pipeline', stage?.probability ?? null]);
  }
  // Leads from before scoring, only where their kind is scored: the others have no score by choice.
  for (const l of await query<{ id: string; agency_id: string; type: string; settings: Record<string, unknown> }>(`select l.id, l.agency_id, l.type, a.settings from o_lead l join agency a on a.id = l.agency_id where l.score is null and l.result = 'open' and l.deleted_at is null`)) if (scoringOf(l.settings)[l.type === 'partner' ? 'partner' : 'member'].on) await refreshScore(l.agency_id, l.id);
  // The first starter rule put the person's name in a task, and a task's subject goes into notifications.
  await query(`update auto_rule set body = replace(body::text, 'Call {{first_name}} {{last_name}}', 'Call lead {{number}}')::jsonb where seed_key = 'lead_website_round_robin' and body::text like '%Call {{first_name}} {{last_name}}%'`);
  // Messages of rules from before rules could send. They are old news by now.
  await query(`update wf_message_queue set status = 'cancelled', hold_reason = 'Prepared before rules could send. It was never sent.' where status = 'queued' and outbox_id is null`);
}
