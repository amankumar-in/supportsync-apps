// Spam, trash and blocked senders of the inbox. Nothing here is ever deleted: a conversation moves out of the way and can come back.
// A conversation with a member or helper belongs to the member's record, so it is neither spam nor trash, and their number or address cannot be blocked.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest } from '../../lib/errors.js';
import { defineAction } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { normalizeAddress, peopleOnAddress } from './people.js';
import { addEvent, participantsOf, type ThreadRow } from './service.js';

/** SQL condition (alias t): the conversation is in neither folder. */
export const IN_INBOX = 't.spam_at is null and t.trashed_at is null';

/** Whether a conversation is part of a member's record: by its own link, or by somebody on it. */
async function ofMember(thread: ThreadRow): Promise<boolean> { return Boolean(thread.member_id) || (await participantsOf(thread.id)).some((p) => p.kind === 'member' || p.kind === 'helper' || Boolean(p.about_member_id)); }

export async function moveFolder(ctx: Ctx, thread: ThreadRow, patch: { spam?: boolean; trash?: boolean; blockSender?: boolean }): Promise<void> {
  const by = { id: ctx.user.id, name: ctx.user.name };
  if ((patch.spam || patch.trash) && await ofMember(thread)) throw badRequest('This conversation belongs to a member’s record. Close it instead.');
  if (patch.spam !== undefined && patch.spam !== Boolean(thread.spam_at)) {
    await query(`update o_conversation set spam_at = $2, updated_at = $3 where id = $1`, [thread.id, patch.spam ? now() : null, now()]);
    await addEvent(ctx.agency.id, thread.id, `${by.name} ${patch.spam ? 'marked this as spam' : 'moved this out of spam'}.`, by);
  }
  if (patch.trash !== undefined && patch.trash !== Boolean(thread.trashed_at)) {
    await query(`update o_conversation set trashed_at = $2, updated_at = $3 where id = $1`, [thread.id, patch.trash ? now() : null, now()]);
    await addEvent(ctx.agency.id, thread.id, `${by.name} ${patch.trash ? 'moved this to the trash' : 'took this out of the trash'}.`, by);
  }
  const senders = (await participantsOf(thread.id)).filter((p) => p.kind !== 'staff').flatMap((p) => [...(p.phone ? [{ channel: 'sms' as const, address: p.phone }] : []), ...(p.email ? [{ channel: 'email' as const, address: p.email }] : [])]);
  if (patch.blockSender) for (const s of senders) await block(ctx, s.channel, s.address);
  // Out of spam means these are wanted: a block would only send the next message back there.
  if (patch.spam === false) for (const s of senders) await unblock(ctx, s.channel, s.address);
}

const read = (channel: 'sms' | 'email', address: string) => { const a = normalizeAddress(channel, address); if (!a) throw badRequest(channel === 'sms' ? 'Enter a 10-digit US phone number.' : 'Enter an email address such as name@example.org.'); return a; };
export async function block(ctx: Ctx, channel: 'sms' | 'email', address: string): Promise<void> {
  const a = read(channel, address);
  if ((await peopleOnAddress(ctx.agency.id, channel, a)).some((p) => p.member_id)) throw badRequest('This number or address belongs to a member or helper. It cannot be blocked.');
  const added = await query(`insert into msg_blocked_sender (agency_id, channel, address, blocked_by, created_at) values ($1,$2,$3,$4,$5) on conflict do nothing returning address`, [ctx.agency.id, channel, a, ctx.user.id, now()]);
  if (added.length) await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', summary: `Blocked ${channel === 'sms' ? 'a phone number' : 'an email address'} from the inbox`, ip: ctx.ip });
}
export async function unblock(ctx: Ctx, channel: 'sms' | 'email', address: string): Promise<void> {
  const gone = await query(`delete from msg_blocked_sender where agency_id = $1 and channel = $2 and address = $3 returning address`, [ctx.agency.id, channel, address]);
  if (gone.length) await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', summary: `Unblocked ${channel === 'sms' ? 'a phone number' : 'an email address'} in the inbox`, ip: ctx.ip });
}
/** A blocked sender. A member or helper who got the number since then is heard all the same. */
export async function isBlocked(agencyId: string, channel: 'sms' | 'email', address: string, people: Array<{ member_id: string | null }>): Promise<boolean> {
  return !people.some((p) => p.member_id) && (await query(`select 1 from msg_blocked_sender where agency_id = $1 and channel = $2 and address = $3`, [agencyId, channel, address])).length > 0;
}

const sender = { channel: z.enum(['sms', 'email']).describe('Phone number (sms) or email address (email).'), address: z.string().min(3).max(200).describe('The phone number or email address.') };
defineAction({ name: 'list_blocked_senders', title: 'List blocked senders', effect: 'read', permission: ['conversation.view'], description: 'Lists the phone numbers and email addresses whose messages go straight to spam.', input: z.object({}),
  run: async (ctx) => ({ senders: await query(`select b.channel, b.address, b.created_at, u.name as blocked_by from msg_blocked_sender b left join "user" u on u.id = b.blocked_by where b.agency_id = $1 order by b.created_at desc limit 500`, [ctx.agency.id]) }) });
defineAction({ name: 'block_sender', title: 'Block a sender', effect: 'change', permission: ['conversation.edit'], description: 'Sends later messages from this number or address straight to spam. Not possible for a member or helper.', input: z.object(sender), run: async (ctx, i) => { await block(ctx, i.channel, i.address); return { ok: true }; } });
defineAction({ name: 'unblock_sender', title: 'Unblock a sender', effect: 'change', permission: ['conversation.edit'], description: 'Lets messages from this number or address into the inbox again.', input: z.object(sender), run: async (ctx, i) => { await unblock(ctx, i.channel, i.address); return { ok: true }; } });
