// Dates that come from the member and not from a record someone saves: the 21st birthday, where adult forms and tools begin (PROG-104, PROG-105), and a post-hospital housing stay
// still open when that service ends (PROG-147). Runs with the other daily work; every task is asked for once.
import { query } from '../../db/client.js';
import { inAgency } from '../../db/scope.js';
import { dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import { isEcmSql } from '../casework/program-rules.js';
import { createTask } from '../clinical/common.js';
import { systemCtx } from '../workflow/store.js';
import { POST_HOSPITAL_ENDS } from './deliveries.js';
import { outreachPeriod } from './outreach.js';
import { ruleFor, ruleNumber } from './rules.js';

export async function askAtAge21(agencyId?: string): Promise<number> {
  const rows = await query<{ id: string; agency_id: string; member_id: string; program_id: string; payer_id: string | null; lead: string | null; turns: string; form: string | null }>(
    `select e.id, e.agency_id, e.member_id, e.program_id, e.payer_id, e.care_manager_id as lead, to_char(m.date_of_birth + interval '21 years', 'YYYY-MM-DD') as turns, (select f.form_title from o_plan_form f where f.episode_id = e.id and f.deleted_at is null and f.status = 'draft' limit 1) as form
       from o_episode e join o_member m on m.id = e.member_id join o_program p on p.id = e.program_id where e.deleted_at is null and coalesce(e.stage, '') <> 'closed' and (${isEcmSql('p')} or p.type in ('ccm', 'bh')) and m.deleted_at is null
        and m.date_of_birth + interval '21 years' between agency_day(e.agency_id, $1::timestamptz) and agency_day(e.agency_id, $1::timestamptz) + 365 ${agencyId ? 'and e.agency_id = $2' : ''}
        and not exists (select 1 from o_task t where t.agency_id = e.agency_id and t.source_key = 'episode:' || e.id::text || ':age21')`, agencyId ? [now(), agencyId] : [now()]);
  let n = 0;
  for (const r of rows) await inAgency(r.agency_id, async () => {
    const ctx = await systemCtx(r.agency_id); const today = dayIn(ctx.agency.timezone, now()); const lead = ruleNumber(await ruleFor(query, r.agency_id, r, 'adult_forms_lead_days', today)) ?? 60; if ((Date.parse(r.turns) - Date.parse(today)) / 86_400_000 > lead) return;
    await createTask(ctx, { subject: 'Review the forms and screening tools of a member who turns 21', short: 'Turns 21: review the forms', assignee_id: r.lead, member_id: r.member_id, episode_id: r.id, due_date: r.turns, source: 'Case', source_key: `episode:${r.id}:age21`, description: `The member turns 21 on ${r.turns}. Ask the plan what changes when a member turns 21 during an open case.${r.form ? ` “${r.form}” is in progress and stays as it is until the plan answers.` : ''}` }); n += 1;
  });
  return n;
}
/** The outreach period is over and the member was never reached: the lead decides what comes next. Nothing closes by itself (PROG-055, PROG-148). */
export async function askAfterOutreach(agencyId?: string): Promise<number> {
  const rows = await query<Record<string, unknown> & { id: string; agency_id: string; member_id: string; care_manager_id: string | null }>(`select e.id, e.agency_id, e.member_id, e.program_id, e.payer_id, e.care_manager_id, e.outreach_started_on::text as outreach_started_on from o_episode e where e.deleted_at is null and e.stage = 'outreach' and e.outreach_started_on is not null and coalesce(e.engagement_status, '') <> 'accepted' ${agencyId ? 'and e.agency_id = $1' : ''} and not exists (select 1 from o_task t where t.agency_id = e.agency_id and t.source_key = 'episode:' || e.id::text || ':outreach-over')`, agencyId ? [agencyId] : []);
  let n = 0;
  for (const r of rows) await inAgency(r.agency_id, async () => {
    const ctx = await systemCtx(r.agency_id); const today = dayIn(ctx.agency.timezone, now()); const period = await outreachPeriod(query, r.agency_id, r, today); if (!period || period.ends >= today) return;
    await createTask(ctx, { subject: 'Decide what happens now that the outreach period has ended', short: 'Decide: outreach time is over', assignee_id: r.care_manager_id, member_id: r.member_id, episode_id: r.id, due_date: today, source: 'Case', source_key: `episode:${r.id}:outreach-over`, description: `The ${period.days}-day outreach period ended on ${period.ends}.${period.confirmed ? '' : ' The plan has not confirmed how long this period is.'} Keep trying, or close the case as unable to reach.` }); n += 1;
  });
  return n;
}
export async function reviewPostHospitalStays(agencyId?: string): Promise<number> {
  const rows = await query<{ id: string; agency_id: string; member_id: string; number: string; lead: string | null }>(`select e.id, e.agency_id, e.member_id, e.number, e.care_manager_id as lead from o_episode e where e.deleted_at is null and e.service_key = 'post_hospital_housing' and e.stage in ('outreach', 'enrolled') and agency_day(e.agency_id, $1::timestamptz) >= $2::date - 60 ${agencyId ? 'and e.agency_id = $3' : ''} and not exists (select 1 from o_task t where t.agency_id = e.agency_id and t.source_key = 'episode:' || e.id::text || ':post-hospital')`, agencyId ? [now(), POST_HOSPITAL_ENDS, agencyId] : [now(), POST_HOSPITAL_ENDS]);
  for (const r of rows) await inAgency(r.agency_id, async () => { await createTask(await systemCtx(r.agency_id), { subject: 'Decide on the open post-hospital housing stay', short: 'Decide on the housing stay', assignee_id: r.lead, member_id: r.member_id, episode_id: r.id, due_date: POST_HOSPITAL_ENDS, priority: 'high', source: 'Case', source_key: `episode:${r.id}:post-hospital`, description: 'Post-hospital housing cannot be billed for dates of service from January 1, 2027. Close this case, or open a case for the service that comes next.' }); }); return rows.length;
}
