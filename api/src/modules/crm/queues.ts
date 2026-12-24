// CRM records that wait in a team queue until someone accepts them (precedent: Salesforce queues as record owners). The queues are the team queues of To Do.
import { z } from 'zod';
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { conflict, HttpError } from '../../lib/errors.js';
import { agencyToday } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import { defineAction } from '../../platform/actions.js';
import { approvedStaff } from '../../platform/sensitive.js';
import { myQueuesSql } from '../../platform/queue-access.js';
import { queuePeople } from '../intake/restricted.js';
import { notifyUsers } from '../scheduling/notify.js';
import { getRecord, onRecordEvent, updateRecord } from '../../platform/engine.js';

/** The CRM records whose owner may be a queue. */
export const QUEUED = ['lead', 'contact', 'organization', 'opportunity', 'crm_request'] as const;
export type Queued = (typeof QUEUED)[number];
const NOUN: Record<Queued, string> = { lead: 'lead', contact: 'contact', organization: 'organization', opportunity: 'opportunity', crm_request: 'request' };

/** A record has one owner, a person or a queue: in a queue it waits without an owner. Run before the record is saved. */
export function waitInQueue(next: Record<string, unknown>, existing: Record<string, unknown> | null): void {
  if (next.queue_id === undefined || (next.queue_id || null) === (existing?.queue_id ?? null)) return;
  next.queued_at = next.queue_id ? now().toISOString() : null;
  if (next.queue_id && (next.owner_id === undefined || !existing)) next.owner_id = null;
}

/** Makes the record the person's own. When two people accept at the same moment, one gets it and the other is told who did. */
export async function acceptRecord(ctx: Ctx, object: Queued, id: string) {
  for (let again = 0; ; again++) {
    const record = await getRecord(ctx, object, id);
    if (record.owner_id === ctx.user.id) return record;
    if (record.owner_id) {
      const [owner] = await query<{ name: string }>(`select name from "user" where id = $1`, [record.owner_id]);
      throw conflict(`${owner?.name ?? 'Someone else'} already accepted this ${NOUN[object]}.`);
    }
    try { return await updateRecord(ctx, object, id, { owner_id: ctx.user.id }, { version: new Date(record.updated_at).toISOString(), reason: 'Accepted from the queue' }); }
    catch (error) { if (!(error instanceof HttpError) || error.statusCode !== 409 || again > 1) throw error; }
  }
}
export const acceptLead = (ctx: Ctx, id: string) => acceptRecord(ctx, 'lead', id);
/** A record that begins to wait is told to the people of its queue, by its number where it has one. */
export function installLeadQueues(): void {
  onRecordEvent(async ({ type, ctx, object, record, changes }) => {
    if (!(QUEUED as readonly string[]).includes(object) || type === 'deleted' || !record.queue_id || record.owner_id || (type === 'updated' && !changes.queue_id)) return;
    const noun = NOUN[object as Queued];
    const [q] = await query<{ name: string }>(`select name from o_task_queue where id = $1 and agency_id = $2`, [record.queue_id, ctx.agency.id]); const people = await queuePeople(ctx.agency.id, String(record.queue_id));
    // A restricted record is told to the approved people of the queue; without one the privacy officer hears of it (intake/restricted.ts).
    const tags = record.sensitive_tags as string[] | null; const may = tags?.length ? await approvedStaff(ctx.agency.id, tags, agencyToday(ctx)) : null;
    await notifyUsers(ctx.agency.id, people.filter((id) => id !== ctx.user.id && (!may || may.has(id))), { kind: 'lead', title: `New ${noun}${record.number ? ` ${String(record.number)}` : ''}`, body: `Waiting in ${q?.name}.`, link: `/o/${object}/${record.id}` });
  });
}
export { myQueuesSql };
defineAction({
  name: 'accept_lead', title: 'Accept a lead', effect: 'change', permission: ['lead.edit'], description: 'Takes a lead without an owner from its queue: the person becomes its owner.',
  input: z.object({ lead_id: z.string().uuid().describe('The lead.') }), run: (ctx, i) => acceptRecord(ctx, 'lead', i.lead_id),
});
defineAction({
  name: 'accept_from_queue', title: 'Accept from a queue', effect: 'change', permission: [], description: 'Takes a contact, organization, opportunity or request without an owner from its queue: the person becomes its owner.',
  input: z.object({ object: z.enum(['contact', 'organization', 'opportunity', 'crm_request']).describe('What kind of record it is.'), id: z.string().uuid().describe('The record.') }),
  run: (ctx, i) => acceptRecord(ctx, i.object, i.id),
});
