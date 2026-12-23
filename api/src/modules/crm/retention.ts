// A person who asked for care and did not become a member does not stay on file for ever. After the time the agency set, the lead keeps its
// number, source, dates and reason, so that reports stay right, and loses everything that says who it was.
import { query, transaction } from '../../db/client.js';
import { inAgency } from '../../db/scope.js';
import { agencyToday } from '../../lib/agency-date.js';
import { audit } from '../../platform/audit.js';
import { systemCtx } from '../workflow/store.js';
import { crmSettings } from './settings.js';

const PERSONAL = ['last_name', 'company', 'job_title', 'phone', 'email', 'best_time', 'date_of_birth', 'cin', 'health_plan', 'plan_member_id', 'street', 'unit', 'city', 'zip', 'need', 'contact_instructions', 'source_detail', 'custom'];

export async function removeOldLeadDetails(): Promise<number> {
  let done = 0;
  for (const agency of await query<{ id: string; settings: Record<string, unknown> | null }>(`select id, settings from agency where status = 'active' and (settings #>> '{crm,closed_lead_months}') is not null`)) await inAgency(agency.id, async () => {
    const months = crmSettings(agency.settings).closed_lead_months; if (!months) return;
    const ctx = await systemCtx(agency.id); const today = agencyToday(ctx);
    const old = await query<{ id: string; number: string }>(`select id, number from o_lead where agency_id = $1 and type = 'member' and result = 'lost' and details_removed_on is null and closed_on < ($2::date - make_interval(months => $3))::date limit 500`, [agency.id, today, months]);
    for (const lead of old) {
      await transaction(async (q) => {
        await q(`update o_lead set first_name = 'Removed', ${PERSONAL.map((c) => `"${c}" = ${c === 'custom' ? "'{}'::jsonb" : 'null'}`).join(', ')}, details_removed_on = $2 where id = $1`, [lead.id, today]);
        await q(`delete from activity where agency_id = $1 and object = 'lead' and record_id = $2 and type <> 'stage_change'`, [agency.id, lead.id]);
        await q(`delete from activity_draft where agency_id = $1 and object = 'lead' and record_id = $2`, [agency.id, lead.id]);
      });
      await audit({ agencyId: agency.id, userId: null, userName: ctx.user.name, action: 'update', object: 'lead', recordId: lead.id, recordLabel: lead.number, summary: `Personal details removed ${months} months after the lead was closed` });
      done++;
    }
  });
  return done;
}
