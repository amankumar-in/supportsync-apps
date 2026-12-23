// The agency's mailboxes, in one list for the whole product (COMM-014): the intake mailbox, team mailboxes and a person's own. Precedent:
// Front's channels. Reading a mailbox at Google, Microsoft or over IMAP needs the agency's consent at that provider, so every one shows
// "Not connected". An email saved as a file goes exactly the way a connected mailbox's mail will: to intake, or into the Inbox.
import PostalMime from 'postal-mime';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import type { Ctx } from '../../lib/context.js';
import { defineAction } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { registerDdl } from '../../platform/ddl.js';
import { receiveEmail as intakeEmail } from '../intake/mailbox.js';
import { receiveInbound } from './service.js';

registerDdl(`create table if not exists msg_mailbox (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, provider text not null,
  address text not null, purpose text not null, queue_id uuid, user_id text, created_by text not null, created_at timestamptz not null, unique (agency_id, address))`);

export const PROVIDERS = ['google', 'microsoft', 'imap'] as const;
export const PURPOSES = ['intake', 'team', 'personal'] as const;
interface Mailbox { id: string; provider: string; address: string; purpose: (typeof PURPOSES)[number]; queue_id: string | null; user_id: string | null; queue_name: string | null; user_name: string | null }

const LIST = `select b.id, b.provider, b.address, b.purpose, b.queue_id, b.user_id, q.name as queue_name, u.name as user_name from msg_mailbox b
  left join o_message_queue q on q.id = b.queue_id left join "user" u on u.id = b.user_id where b.agency_id = $1`;

/** Setup people see all of them; everybody else their own. */
const mailboxes = (ctx: Ctx) => query<Mailbox>(`${LIST} and ($2::boolean or b.user_id = $3) order by b.address`, [ctx.agency.id, ctx.can('setup.customize'), ctx.user.id]);

async function mine(ctx: Ctx, id: string): Promise<Mailbox> {
  const found = (await mailboxes(ctx)).find((b) => b.id === id);
  if (!found) throw notFound('Mailbox');
  return found;
}

defineAction({
  name: 'list_mailboxes', title: 'List mailboxes', effect: 'read', permission: ['conversation.view'], description: 'Lists the mailboxes of the agency, or your own, and whether each is connected.',
  input: z.object({}), run: async (ctx) => ({ mailboxes: await mailboxes(ctx), connected: false }),
});

defineAction({
  name: 'add_mailbox', title: 'Add mailbox', effect: 'change', permission: ['conversation.edit'], description: 'Adds a mailbox: the intake mailbox, a team inbox’s address, or your own email address.',
  input: z.object({
    provider: z.enum(PROVIDERS).describe('google for Google Workspace, microsoft for Microsoft 365, imap for any other.'),
    address: z.email('Enter an email address.').max(200).describe('The address of the mailbox.'),
    purpose: z.enum(PURPOSES).describe('intake for referrals by email, team for a team inbox, personal for your own mail.'),
    queue_id: z.string().uuid().nullish().describe('The team inbox it feeds. Needed for a team mailbox.'),
  }),
  run: async (ctx, i) => {
    if (i.purpose !== 'personal' && !ctx.can('setup.customize')) throw forbidden('Only someone who customizes the product adds shared mailboxes.');
    if (i.purpose === 'intake' && !ctx.can('intake.mailbox')) throw forbidden('Your role does not read the intake mailbox.');
    if (i.purpose === 'team' && !i.queue_id) throw badRequest('Choose the team inbox it feeds.');
    const address = i.address.trim().toLowerCase();
    if (i.purpose === 'team') {
      const set = await query(`update o_message_queue set email_address = $3 where id = $1 and agency_id = $2 and deleted_at is null returning id`, [i.queue_id, ctx.agency.id, address]);
      if (!set.length) throw notFound('Team inbox');
    }
    const [row] = await query<{ id: string }>(`insert into msg_mailbox (agency_id, provider, address, purpose, queue_id, user_id, created_by, created_at) values ($1,$2,$3,$4,$5,$6,$7,$8) on conflict (agency_id, address) do nothing returning id`,
      [ctx.agency.id, i.provider, address, i.purpose, i.purpose === 'team' ? i.queue_id : null, i.purpose === 'personal' ? ctx.user.id : null, ctx.user.id, now()]);
    if (!row) throw conflict('This mailbox is already on the list.');
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'create', object: 'mailbox', recordId: row.id, recordLabel: address });
    return { id: row.id };
  },
});

defineAction({
  name: 'remove_mailbox', title: 'Remove mailbox', effect: 'final', permission: ['conversation.edit'], description: 'Removes a mailbox from the list. What already came in stays.',
  input: z.object({ id: z.string().uuid().describe('The mailbox.') }),
  run: async (ctx, i) => {
    const box = await mine(ctx, i.id);
    await query(`delete from msg_mailbox where id = $1 and agency_id = $2`, [box.id, ctx.agency.id]);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'delete', object: 'mailbox', recordId: box.id, recordLabel: box.address });
    return { ok: true };
  },
});

defineAction({
  name: 'add_mailbox_email', title: 'Add an email by hand', effect: 'final', permission: ['conversation.edit'], description: 'Takes in an email saved as an .eml file, the way the mailbox’s own mail will arrive.',
  input: z.object({ id: z.string().uuid().describe('The mailbox it was sent to.'), email: z.string().min(10).max(2_000_000).describe('The whole saved email.') }),
  run: async (ctx, i) => {
    const box = await mine(ctx, i.id);
    if (box.purpose === 'intake') {
      if (!ctx.can('intake.mailbox')) throw forbidden('Your role does not read the intake mailbox.');
      const added = await intakeEmail(ctx, Buffer.from(i.email, 'utf8'));
      return { place: 'intake', added: added.added };
    }
    const mail = await PostalMime.parse(i.email);
    if (!mail.from?.address) throw badRequest('That file is not an email. Save the message from the mail program as an .eml file.');
    const text = (mail.text || (mail.html ?? '').replace(/<style[\s\S]*?<\/style>|<[^>]+>/gi, ' ').replace(/[ \t]+/g, ' ')).trim();
    const got = await receiveInbound(ctx.agency.id, { channel: 'email', from: mail.from.address, senderName: mail.from.name || null, to: box.address, subject: mail.subject ?? null, body: (text || '(The email had no text.)').slice(0, 100_000), providerId: mail.messageId ?? `${mail.from.address}|${mail.date}|${mail.subject}`, queueId: box.queue_id });
    // Mail to a person's own address is theirs to answer.
    if (box.user_id && got.threadId) await query(`update o_conversation set assignee_id = $2, owner_id = $2 where id = $1 and agency_id = $3 and assignee_id is null`, [got.threadId, box.user_id, ctx.agency.id]);
    return { place: 'inbox', added: got.handled !== 'duplicate', threadId: got.threadId };
  },
});
