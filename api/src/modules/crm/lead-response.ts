// A lead nobody has answered by its due time, and a lead nobody has accepted from its queue. Each is told once, with the lead number and no name.
import { query } from '../../db/client.js';
import { inAgency } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import { registerDdl } from '../../platform/ddl.js';
import { notifyUsers } from '../scheduling/notify.js';
import { supervisorOf } from '../workflow/actions.js';

registerDdl(
  `create table if not exists crm_lead_alert (lead_id uuid primary key, at timestamptz not null)`,
  `create table if not exists crm_lead_wait_alert (lead_id uuid not null, queue_id uuid not null, at timestamptz not null, primary key (lead_id, queue_id))`,
);

const adminsOf = async (agencyId: string) => (await query<{ user_id: string }>(`select m.user_id from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.status = 'active' and r.key = 'agency_admin'`, [agencyId])).map((r) => r.user_id);

interface Late { id: string; agency_id: string; owner_id: string | null; number: string; queue_id: string | null; queue_owner: string | null; backup: string | null; queue_name: string | null }
const FROM = `from o_lead l join agency a on a.id = l.agency_id and a.status = 'active' left join o_task_queue q on q.id = l.queue_id and q.deleted_at is null`;
const COLUMNS = `l.id, l.agency_id, l.owner_id, l.number, l.queue_id, q.owner_id as queue_owner, q.backup_user_id as backup, q.name as queue_name`;

export async function alertLateLeads(at: Date = now()): Promise<number> {
  let sent = 0;
  const waiting = await query<Late>(
    `select ${COLUMNS} ${FROM} where l.deleted_at is null and l.owner_id is null and l.status = 'new' and q.accept_hours > 0 and coalesce(l.queued_at, l.created_at) < $1::timestamptz - q.accept_hours * interval '1 hour'
        and not exists (select 1 from crm_lead_wait_alert x where x.lead_id = l.id and x.queue_id = l.queue_id) limit 500`, [at]);
  for (const lead of waiting) await inAgency(lead.agency_id, async () => {
    if (!(await query(`insert into crm_lead_wait_alert (lead_id, queue_id, at) values ($1,$2,$3) on conflict do nothing returning 1`, [lead.id, lead.queue_id, at])).length) return;
    const to = [lead.queue_owner, lead.backup, lead.queue_owner ? await supervisorOf(lead.agency_id, lead.queue_owner) : null].filter((v): v is string => Boolean(v));
    await notifyUsers(lead.agency_id, to.length ? to : await adminsOf(lead.agency_id), { kind: 'lead', title: `Lead ${lead.number} not accepted`, body: `Waiting in ${lead.queue_name}.`, link: `/o/lead/${lead.id}` });
    sent++;
  });
  const late = await query<Late>(
    `select ${COLUMNS} ${FROM} where l.deleted_at is null and l.status = 'new' and l.first_response_at is null and l.response_due_at < $1 and not exists (select 1 from crm_lead_alert x where x.lead_id = l.id) limit 500`, [at]);
  for (const lead of late) await inAgency(lead.agency_id, async () => {
    if (!(await query(`insert into crm_lead_alert (lead_id, at) values ($1,$2) on conflict do nothing returning 1`, [lead.id, at])).length) return;
    const first = lead.owner_id ?? lead.queue_owner;
    const to = first ? [first, await supervisorOf(lead.agency_id, first), lead.owner_id ? null : lead.backup] : await adminsOf(lead.agency_id);
    await notifyUsers(lead.agency_id, [...new Set(to)], { kind: 'lead', title: `Lead ${lead.number} not answered`, body: 'The first response is past due.', link: `/o/lead/${lead.id}` });
    sent++;
  });
  return sent;
}
