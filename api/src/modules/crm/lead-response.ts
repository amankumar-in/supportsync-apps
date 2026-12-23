// A lead nobody has answered by its due time: the owner is told once, or the agency's administrators when it has no owner.
import { query } from '../../db/client.js';
import { inAgency } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import { registerDdl } from '../../platform/ddl.js';
import { notifyUsers } from '../scheduling/notify.js';

registerDdl(`create table if not exists crm_lead_alert (lead_id uuid primary key, at timestamptz not null)`);

export async function alertLateLeads(at: Date = now()): Promise<number> {
  const late = await query<{ id: string; agency_id: string; owner_id: string | null; number: string }>(
    `select l.id, l.agency_id, l.owner_id, l.number from o_lead l join agency a on a.id = l.agency_id and a.status = 'active'
      where l.deleted_at is null and l.status = 'new' and l.first_response_at is null and l.response_due_at < $1 and not exists (select 1 from crm_lead_alert x where x.lead_id = l.id) limit 500`, [at]);
  let sent = 0;
  for (const lead of late) await inAgency(lead.agency_id, async () => {
    if (!(await query(`insert into crm_lead_alert (lead_id, at) values ($1,$2) on conflict do nothing returning 1`, [lead.id, at])).length) return;
    const to = lead.owner_id ? [lead.owner_id] : (await query<{ user_id: string }>(`select m.user_id from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.status = 'active' and r.key = 'agency_admin'`, [lead.agency_id])).map((r) => r.user_id);
    await notifyUsers(lead.agency_id, to, { kind: 'lead', title: `Lead ${lead.number} not answered`, body: 'The first response is past due.', link: `/o/lead/${lead.id}` });
    sent++;
  });
  return sent;
}
