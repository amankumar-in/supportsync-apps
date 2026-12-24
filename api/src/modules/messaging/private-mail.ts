// A person's own mailbox is private to them (COMM-276). Administrators open it only after somebody else approved their request, with a reason and an
// end, and each opening is in the audit trail. Precedent: Front's individual inboxes, and Google Vault's rule that access is asked for and logged.
import { heldKeys } from '../../platform/by-role.js';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import type { Ctx } from '../../lib/context.js';
import { defineAction } from '../../platform/actions.js';
import { updateRecord } from '../../platform/engine.js';
import { audit } from '../../platform/audit.js';
import { registerDdl } from '../../platform/ddl.js';
import { checkedHours } from './hours.js';
import { notify, notifyMany } from './notify.js';

registerDdl(`create table if not exists msg_private_access (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, owner_id text not null, user_id text not null, reason text not null, days integer not null,
  asked_at timestamptz not null, decided_at timestamptz, decided_by text, approved boolean, ends_at timestamptz)`);

const mayAsk = (ctx: Ctx) => ctx.can('setup.users'); const mayDecide = (ctx: Ctx) => ctx.can('privacy.grant_sensitive');
/** The approval by which this person reads another person's private conversation, for the audit trail. */
export async function privateGrant(ctx: Ctx, ownerId: string): Promise<{ id: string; reason: string } | null> {
  const [g] = await query<{ id: string; reason: string }>(`select id, reason from msg_private_access where agency_id = $1 and owner_id = $2 and user_id = $3 and approved and ends_at > $4 order by ends_at desc limit 1`, [ctx.agency.id, ownerId, ctx.user.id, now()]); return g ?? null;
}
export async function auditPrivate(ctx: Ctx, thread: { id: string; private_to: string | null }): Promise<void> {
  if (!thread.private_to || thread.private_to === ctx.user.id) return; const g = await privateGrant(ctx, thread.private_to); if (!g) return;
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'view', object: 'conversation', recordId: thread.id, summary: 'Opened a conversation of a person’s private inbox', reason: g.reason, restricted: true });
}

defineAction({
  name: 'list_private_inbox_access', title: 'List access to private inboxes', effect: 'read', permission: ['conversation.view'], description: 'Lists who asked to read a colleague’s private inbox, why, until when, and what was decided. Everybody sees the entries about their own inbox.',
  input: z.object({}),
  run: async (ctx) => ({ may_ask: mayAsk(ctx), may_decide: mayDecide(ctx), entries: await query(`select a.id, a.owner_id, o.name as owner_name, a.user_id, u.name as user_name, a.reason, a.days, a.asked_at, a.decided_at, d.name as decided_by_name, a.approved, a.ends_at, a.approved is true and a.ends_at > $4 as open,
      a.decided_at is null and $3::boolean and a.user_id <> $2 as mine_to_decide from msg_private_access a join "user" o on o.id = a.owner_id join "user" u on u.id = a.user_id left join "user" d on d.id = a.decided_by
      where a.agency_id = $1 and ($3::boolean or $5::boolean or a.owner_id = $2 or a.user_id = $2) order by a.asked_at desc limit 200`, [ctx.agency.id, ctx.user.id, mayDecide(ctx), now(), mayAsk(ctx)]) }),
});
defineAction({
  name: 'ask_private_inbox_access', title: 'Ask to read a private inbox', effect: 'change', permission: ['setup.users'], description: 'Asks the privacy officer for time-limited access to a colleague’s private inbox.',
  input: z.object({ owner_id: z.string().min(1, 'Whose inbox is required.').describe('The person whose inbox it is.'), reason: z.string().trim().min(10, 'Write the reason in a sentence.').max(500).describe('Why it is needed.'), days: z.number().int().min(1).max(30).describe('For how many days.') }),
  run: async (ctx, i) => {
    if (i.owner_id === ctx.user.id) throw badRequest('This is your own inbox.'); if (!(await query(`select 1 from membership where agency_id = $1 and user_id = $2`, [ctx.agency.id, i.owner_id])).length) throw notFound('Person');
    if ((await query(`select 1 from msg_private_access where agency_id = $1 and owner_id = $2 and user_id = $3 and (decided_at is null or (approved and ends_at > $4))`, [ctx.agency.id, i.owner_id, ctx.user.id, now()])).length) throw conflict('You already asked for this inbox, or have access to it.');
    const deciders = (await query<{ user_id: string }>(`select m.user_id from membership m where m.agency_id = $1 and m.status = 'active' and m.user_id <> $2 and 'privacy.grant_sensitive' = any(held_permissions(m.agency_id, m.user_id))`, [ctx.agency.id, ctx.user.id])).map((r) => r.user_id);
    if (!deciders.length) throw badRequest('Nobody else can approve this. Give a second person the permission “Approve who may see restricted records”.');
    const [row] = await query<{ id: string }>(`insert into msg_private_access (agency_id, owner_id, user_id, reason, days, asked_at) values ($1,$2,$3,$4,$5,$6) returning id`, [ctx.agency.id, i.owner_id, ctx.user.id, i.reason, i.days, now()]);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'create', object: 'private_inbox_access', recordId: row!.id, summary: 'Asked to read a private inbox', reason: i.reason });
    await notifyMany(ctx.agency.id, deciders, { event: 'general', kind: 'message', title: 'Decide on access to a private inbox', link: '/setup/messaging?tab=connections' }); return { id: row!.id };
  },
});
defineAction({
  name: 'decide_private_inbox_access', title: 'Decide on access to a private inbox', effect: 'final', permission: ['privacy.grant_sensitive'], description: 'Approves or refuses a request to read a colleague’s private inbox. The person whose inbox it is hears about an approval.',
  input: z.object({ id: z.string().uuid().describe('The request.'), approve: z.boolean().describe('True approves, false refuses.') }),
  run: async (ctx, i) => {
    const [a] = await query<{ user_id: string; owner_id: string; days: number; reason: string; decided_at: Date | null }>(`select * from msg_private_access where id = $1 and agency_id = $2`, [i.id, ctx.agency.id]); if (!a) throw notFound('Request');
    if (a.user_id === ctx.user.id) throw forbidden('Somebody else decides on your own request.'); const at = now(); const ends = i.approve ? new Date(at.getTime() + a.days * 86400_000) : null;
    if (!(await query(`update msg_private_access set approved = $3, decided_at = $4, decided_by = $5, ends_at = $6 where id = $1 and agency_id = $2 and decided_at is null returning id`, [i.id, ctx.agency.id, i.approve, at, ctx.user.id, ends])).length) throw conflict('This request is already decided.');
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: i.approve ? 'approve' : 'reject', object: 'private_inbox_access', recordId: i.id, summary: i.approve ? 'Approved access to a private inbox' : 'Refused access to a private inbox', reason: a.reason });
    await notify(ctx.agency.id, a.user_id, { event: 'general', kind: 'message', title: i.approve ? 'You can read the private inbox you asked for' : 'Your request for a private inbox was refused', link: '/setup/messaging?tab=connections' });
    if (i.approve) await notify(ctx.agency.id, a.owner_id, { event: 'general', kind: 'message', title: 'Somebody was given access to your private inbox', link: '/setup/messaging?tab=connections' }); return { ends_at: ends };
  },
});
defineAction({
  name: 'end_private_inbox_access', title: 'End access to a private inbox', effect: 'change', permission: ['conversation.view'], description: 'Ends an approved access before its last day. The person who has it and the privacy officer can do it.',
  input: z.object({ id: z.string().uuid().describe('The access.') }),
  run: async (ctx, i) => { if (!(await query(`update msg_private_access set ends_at = $3 where id = $1 and agency_id = $2 and approved and ends_at > $3 and ($4::boolean or user_id = $5) returning id`, [i.id, ctx.agency.id, now(), mayDecide(ctx), ctx.user.id])).length) throw notFound('Access'); await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'private_inbox_access', recordId: i.id, summary: 'Ended access to a private inbox' }); return { ok: true }; },
});

// ---------- Managing one team inbox ----------
/** A role with "Manage" for a team inbox changes how it works, not who may enter it by role, and not its address. */
defineAction({
  name: 'manage_team_inbox', title: 'Change a team inbox', effect: 'change', permission: ['conversation.view'], description: 'Changes staff, reply targets, hours, categories, the signature and the reply when closed of a team inbox that your role manages.',
  input: z.object({
    id: z.string().uuid().describe('The team inbox.'), description: z.string().max(300).nullable().optional().describe('What it is for.'), member_ids: z.array(z.string()).max(200).nullable().optional().describe('The staff who work it.'),
    categories: z.array(z.string()).max(50).nullable().optional().describe('The categories it takes.'), first_response_minutes: z.number().int().min(1).max(43200).nullable().optional().describe('Minutes until the first reply is due.'),
    next_response_minutes: z.number().int().min(1).max(43200).nullable().optional().describe('Minutes until a later reply is due.'), email_signature: z.string().max(1000).nullable().optional().describe('Signature of email from this inbox.'),
    office_hours: z.record(z.string(), z.object({ from: z.string(), to: z.string() }).nullable()).nullable().optional().describe('Its own hours, or empty for the agency’s.'), after_hours_template_id: z.string().uuid().nullable().optional().describe('The approved template sent when closed.'),
  }),
  run: async (ctx, { id, ...values }) => {
    if (!(await query(`select 1 from o_message_queue where id = $1 and agency_id = $2 and deleted_at is null and exists (select 1 from unnest($3::text[]) k where role_access ->> k = 'manage')`, [id, ctx.agency.id, heldKeys(ctx)])).length) throw forbidden('Your role does not manage this team inbox.');
    if (values.office_hours) values.office_hours = checkedHours(values.office_hours);
    const people = [...new Set(values.member_ids ?? [])];
    if (people.length && (await query(`select 1 from membership where agency_id = $1 and user_id = any($2::text[]) and status = 'active'`, [ctx.agency.id, people])).length !== people.length) throw badRequest('Choose people on your team.');
    await updateRecord(ctx, 'message_queue', id, values, { system: true }); return { ok: true };
  },
});
