// What belongs to a person moves with them when a lead or a referral becomes a member, new or already on file: their visits, tasks, conversations, files and
// open booking links. The lead or referral stays named on each of them, so that its own page still shows what happened there.
// Precedent: Salesforce lead conversion moves the open activities; Epic files what was booked for a prospective patient on the chart once it exists.
import { query } from '../../db/client.js';
import { inAgency, openTags } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { logFailure } from '../../lib/errors.js';
import { once } from '../../lib/jobs.js';
import { tableOf } from '../../platform/ddl.js';
import { onRecordEvent, updateRecord } from '../../platform/engine.js';
import { allObjects } from '../../platform/registry.js';
import { systemCtx } from '../workflow/store.js';

export type Early = 'lead' | 'referral';
/** Every record type that names a lead or a referral and has a member of its own. The checks of a lead have a way of their own (`carryLeadChecks`). */
const links = (from: Early) => allObjects().filter((o) => !['lead', 'referral', 'eligibility_check'].includes(o.key) && o.fields.some((f) => f.key === 'member_id' && f.ref === 'member' && !f.custom) && o.fields.some((f) => f.key === `${from}_id` && f.ref === from && !f.custom)).map((o) => ({ object: o.key, table: tableOf(o) }));
/** A conversation is this person's when it hangs on the record, or, with a lead, when it is with the lead. */
const threadsOf = (from: Early, id: string) => `(c.linked_object = '${from}' and c.linked_id = ${id}::text or exists (select 1 from msg_thread_link l where l.thread_id = c.id and l.object = '${from}' and l.record_id = ${id})${from === 'lead' ? ` or exists (select 1 from msg_participant p where p.thread_id = c.id and p.ref_object = 'lead' and p.ref_id::text = ${id}::text)` : ''})`;

/** Moves what has no member yet. Asked again it finds nothing, so nothing is doubled; one record that refuses does not hold the others. `quiet`: later, without messages and automations. */
export async function bringAlong(ctx: Ctx, from: Early, id: string, memberId: string, how: { quiet?: boolean } = {}): Promise<number> {
  return openTags('keeping', async () => {
    const at = [ctx.agency.id, id]; const reason = `From the ${from} of this member`; const options = { system: true, reason, ...(how.quiet ? { quiet: true } : {}) }; const moved: Array<{ object: string; id: string }> = [];
    for (const t of links(from)) for (const r of await query<{ id: string }>(`select id from ${t.table} where agency_id = $1 and ${from}_id = $2 and member_id is null and deleted_at is null`, at)) await updateRecord(ctx, t.object, r.id, { member_id: memberId }, options).then(() => { moved.push({ object: t.object, id: r.id }); }).catch(logFailure('A record of a new member could not be moved'));
    for (const c of await query<{ id: string }>(`select c.id from o_conversation c where c.agency_id = $1 and c.member_id is null and c.deleted_at is null and ${threadsOf(from, '$2::uuid')}`, at)) await updateRecord(ctx, 'conversation', c.id, { member_id: memberId }, options).then(async () => {
      // What is about a member is no longer in one person's own inbox (COMM-276).
      await query(`update o_conversation set private_to = null where agency_id = $1 and id = $2`, [ctx.agency.id, c.id]); moved.push({ object: 'conversation', id: c.id });
    }).catch(logFailure('A conversation of a new member could not be moved'));
    // The lead was the person: the conversation is now with the member, under the number or address it always had.
    if (from === 'lead') await query(`update msg_participant p set kind = 'member', ref_object = 'member', ref_id = $3::uuid, about_member_id = $3::uuid from o_conversation c where c.id = p.thread_id and c.member_id::text = $3::text and p.agency_id = $1 and p.ref_object = 'lead' and p.ref_id::text = $2::text
      and not exists (select 1 from msg_participant o where o.thread_id = p.thread_id and o.ref_object = 'member' and o.ref_id::text = $3::text)`, [...at, memberId]);
    for (const on of [{ object: from as string, id }, ...moved]) await query(`update o_document d set member_id = $4 where d.agency_id = $1 and d.member_id is null and d.deleted_at is null and exists (select 1 from doc_link l where l.document_id = d.id and l.object = $2 and l.record_id = $3)`, [ctx.agency.id, on.object, on.id, memberId]);
    // A personal booking link that is still open books for the member from now on.
    if (from === 'lead') await query(`update calendar_booking_link set member_id = $3 where agency_id = $1 and preset ->> 'lead_id' = $2::text and member_id is null and used_at is null and (expires_at is null or expires_at > $4)`, [...at, memberId, now()]);
    return moved.length;
  });
}

/** Work that a rule asked for on the lead itself, such as the call within a business day, is over once the lead is converted. What a person wrote down, and every safety task, moves with the rest. */
export async function endLeadWork(ctx: Ctx, leadId: string, how: { quiet?: boolean } = {}): Promise<void> {
  await openTags('keeping', async () => {
    for (const t of await query<{ id: string }>(`select id from o_task where agency_id = $1 and lead_id = $2 and source = 'automation' and status not in ('done', 'cancelled') and deleted_at is null`, [ctx.agency.id, leadId])) await updateRecord(ctx, 'task', t.id, { status: 'done' }, { system: true, reason: 'The lead was converted', ...(how.quiet ? { quiet: true } : {}) }).catch(logFailure('A task of a converted lead could not be closed'));
  });
}

/** A lead at an organization: its meetings and tasks name the organization, the contact and the opportunity it became, and its conversations are with the contact. */
export async function bringToPartner(ctx: Ctx, leadId: string, to: { organizationId: string; contactId?: string | null; opportunityId?: string | null }, how: { quiet?: boolean } = {}): Promise<void> {
  const names = { organization_id: to.organizationId, contact_id: to.contactId, opportunity_id: to.opportunityId }; const at = [ctx.agency.id, leadId];
  await openTags('keeping', async () => {
    for (const object of ['calendar_event', 'task']) for (const r of await query<Record<string, string | null> & { id: string }>(`select id, organization_id, contact_id, opportunity_id from o_${object} where agency_id = $1 and lead_id = $2 and deleted_at is null and organization_id is null`, at)) {
      const patch = Object.fromEntries(Object.entries(names).filter(([k, v]) => v && !r[k])); await updateRecord(ctx, object, r.id, patch, { system: true, reason: 'From the lead of this organization', ...(how.quiet ? { quiet: true } : {}) }).catch(logFailure('A record of a converted lead could not be moved'));
    }
    if (!to.contactId) return;
    await query(`insert into msg_thread_link (agency_id, thread_id, object, record_id, name, created_by, created_at) select distinct c.agency_id, c.id, 'contact', $3::uuid, (select concat_ws(' ', k.first_name, k.last_name) from o_contact k where k.id = $3::uuid), $4, $5::timestamptz from o_conversation c where c.agency_id = $1 and c.deleted_at is null and c.sensitive_tags is null and ${threadsOf('lead', '$2::uuid')} on conflict do nothing`, [...at, to.contactId, ctx.user.id, now()]);
    await query(`update msg_participant p set kind = 'contact', ref_object = 'contact', ref_id = $3::uuid where p.agency_id = $1 and p.ref_object = 'lead' and p.ref_id::text = $2::text and not exists (select 1 from msg_participant o where o.thread_id = p.thread_id and o.ref_object = 'contact' and o.ref_id::text = $3::text)`, [...at, to.contactId]);
  });
}

/** A referral gets its member in several places: the inbox, a match a supervisor decides, a file of a plan. All of them save it, so it is noticed there. */
onRecordEvent(async ({ type, ctx, object, record, changes }) => {
  if (object !== 'referral' || type !== 'updated' || !changes.member_id || typeof record.member_id !== 'string') return;
  await bringAlong(ctx, 'referral', record.id, record.member_id);
});

/** People who became members before their visits moved with them. Runs once after the start and finds nothing the next time. */
export async function bringEarlierAlong(): Promise<number> {
  let n = 0;
  for (const a of await query<{ id: string }>(`select id from agency where status <> 'suspended'`)) await inAgency(a.id, () => openTags('keeping', async () => {
    const ctx = await systemCtx(a.id);
    for (const [from, member] of [['lead', 'converted_member_id'], ['referral', 'member_id']] as Array<[Early, string]>) {
      const behind = [...links(from).map((t) => `exists (select 1 from ${t.table} x where x.agency_id = p.agency_id and x.${from}_id = p.id and x.member_id is null and x.deleted_at is null)`),
        `exists (select 1 from o_conversation c where c.agency_id = p.agency_id and c.member_id is null and c.deleted_at is null and ${threadsOf(from, 'p.id')})`,
        `exists (select 1 from doc_link l join o_document d on d.id = l.document_id where l.agency_id = p.agency_id and l.object = '${from}' and l.record_id = p.id and d.member_id is null and d.deleted_at is null)`];
      // One question for each kind of record: together they would be one long question over everything.
      const found = new Map<string, string>(); for (const is of behind) for (const r of await query<{ id: string; member: string }>(`select p.id, p.${member} as member from o_${from} p join o_member m on m.id = p.${member} and m.deleted_at is null where p.agency_id = $1 and p.${member} is not null and p.deleted_at is null and ${is}`, [a.id])) found.set(r.id, r.member);
      if (from === 'lead') {
        for (const l of await query<{ id: string }>(`select distinct p.id from o_lead p join o_task t on t.lead_id = p.id and t.agency_id = p.agency_id where p.agency_id = $1 and p.status = 'converted' and t.source = 'automation' and t.status not in ('done', 'cancelled') and t.deleted_at is null`, [a.id])) await endLeadWork(ctx, l.id, { quiet: true });
        for (const object of ['calendar_event', 'task']) for (const l of await query<{ id: string; organization: string; opportunity: string | null }>(`select distinct p.id, p.converted_organization_id as organization, p.converted_opportunity_id as opportunity from o_lead p join o_${object} t on t.lead_id = p.id and t.agency_id = p.agency_id join o_organization g on g.id = p.converted_organization_id and g.deleted_at is null where p.agency_id = $1 and t.organization_id is null and t.deleted_at is null`, [a.id])) await bringToPartner(ctx, l.id, { organizationId: l.organization, opportunityId: l.opportunity }, { quiet: true });
      }
      for (const [id, to] of found) n += await bringAlong(ctx, from, id, to, { quiet: true });
    }
  })).catch(logFailure('What stayed behind on a lead or referral'));
  return n;
}
once(() => bringEarlierAlong().catch(logFailure('What stayed behind on a lead or referral')), 90_000);
