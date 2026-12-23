// Leads that wait in a team queue until someone accepts them (precedent: Salesforce lead queues). The queues are the team queues of To Do.
import { z } from 'zod';
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { conflict, HttpError } from '../../lib/errors.js';
import { defineAction } from '../../platform/actions.js';
import { notifyUsers } from '../scheduling/notify.js';
import { getRecord, onRecordEvent, updateRecord } from '../../platform/engine.js';

/** Queues whose leads this person sees: their members, the owner and backup owner, and the supervisor of any of them. */
export const myQueuesSql = (agency: string, me: string) => `(select q.id from o_task_queue q where q.agency_id = ${agency} and q.deleted_at is null and (q.owner_id = ${me} or q.backup_user_id = ${me}
  or coalesce(q.member_ids, '[]'::jsonb) ? ${me} or exists (select 1 from staff_account s where s.agency_id = q.agency_id and s.supervisor_user_id = ${me} and (coalesce(q.member_ids, '[]'::jsonb) ? s.user_id or s.user_id = q.owner_id))))`;

/** Makes the lead the person's own. When two people accept at the same moment, one gets it and the other is told who did. */
export async function acceptLead(ctx: Ctx, id: string) {
  for (let again = 0; ; again++) {
    const lead = await getRecord(ctx, 'lead', id);
    if (lead.owner_id === ctx.user.id) return lead;
    if (lead.owner_id) {
      const [owner] = await query<{ name: string }>(`select name from "user" where id = $1`, [lead.owner_id]);
      throw conflict(`${owner?.name ?? 'Someone else'} already accepted this lead.`);
    }
    try { return await updateRecord(ctx, 'lead', id, { owner_id: ctx.user.id }, { version: new Date(lead.updated_at).toISOString(), reason: 'Accepted from the queue' }); }
    catch (error) { if (!(error instanceof HttpError) || error.statusCode !== 409 || again > 1) throw error; }
  }
}
/** A lead that begins to wait is told to the people of its queue, by its number. */
export function installLeadQueues(): void {
  onRecordEvent(async ({ type, ctx, object, record, changes }) => {
    if (object !== 'lead' || type === 'deleted' || !record.queue_id || record.owner_id || (type === 'updated' && !changes.queue_id)) return;
    const [q] = await query<{ name: string; people: string[] | null }>(`select q.name, (select array_agg(distinct m.user_id) from membership m where m.agency_id = q.agency_id and m.status = 'active' and (coalesce(q.member_ids, '[]'::jsonb) ? m.user_id or m.user_id = q.owner_id)) as people from o_task_queue q where q.id = $1 and q.agency_id = $2`, [record.queue_id, ctx.agency.id]);
    await notifyUsers(ctx.agency.id, (q?.people ?? []).filter((id) => id !== ctx.user.id), { kind: 'lead', title: `New lead ${String(record.number)}`, body: `Waiting in ${q?.name}.`, link: `/o/lead/${record.id}` });
  });
}
defineAction({
  name: 'accept_lead', title: 'Accept a lead', effect: 'change', permission: ['lead.edit'], description: 'Takes a lead without an owner from its queue: the person becomes its owner.',
  input: z.object({ lead_id: z.string().uuid().describe('The lead.') }), run: (ctx, i) => acceptLead(ctx, i.lead_id),
});
