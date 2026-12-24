// The agency's mailboxes, in one list for the whole product (COMM-014): the intake mailbox, team mailboxes and a person's own. Precedent:
// Front's channels. Reading a mailbox at Google, Microsoft or over IMAP needs the agency's consent at that provider, so every one shows
// "Not connected". An email saved as a file goes exactly the way a connected mailbox's mail will: to intake, or into the Inbox.
import { assertClean } from '../documents/storage.js';
import PostalMime from 'postal-mime';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import type { Ctx } from '../../lib/context.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { registerDdl } from '../../platform/ddl.js';
import { receiveEmail as intakeEmail } from '../intake/mailbox.js';
import './mail-log.js';
import { keepFile } from './files.js';
import { keepReceived } from './calls.js';
import { createThread, receiveInbound, sendMessage } from './service.js';

registerDdl(`create table if not exists msg_mailbox (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, provider text not null,
  address text not null, purpose text not null, queue_id uuid, user_id text, created_by text not null, created_at timestamptz not null, unique (agency_id, address))`);

export const PROVIDERS = ['google', 'microsoft', 'imap', 'fax', 'phone'] as const;
const isNumber = (provider: string) => provider === 'fax' || provider === 'phone';
export const PURPOSES = ['intake', 'team', 'personal'] as const;
interface Mailbox { id: string; provider: string; address: string; purpose: (typeof PURPOSES)[number]; queue_id: string | null; user_id: string | null; queue_name: string | null; user_name: string | null; logging: boolean }

const LIST = `select b.id, b.provider, b.address, b.purpose, b.queue_id, b.user_id, q.name as queue_name, u.name as user_name,
  (b.purpose = 'personal' and exists (select 1 from mail_connection c where c.agency_id = b.agency_id and c.user_id = b.user_id and c.address = b.address and not c.needs_sign_in)) as logging from msg_mailbox b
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
    provider: z.enum(PROVIDERS).describe('google for Google Workspace, microsoft for Microsoft 365, imap for any other mailbox, fax for a fax line, phone for a voicemail line.'),
    address: z.string().trim().min(3).max(200).describe('The mailbox’s email address, or the fax or phone number.'),
    purpose: z.enum(PURPOSES).describe('intake for referrals by email, team for a team inbox, personal for your own mail.'),
    queue_id: z.string().uuid().nullish().describe('The team inbox it feeds. Needed for a team mailbox.'),
  }),
  run: async (ctx, i) => {
    if (i.purpose !== 'personal' && !ctx.can('setup.customize')) throw forbidden('Only users who can customize the product can add shared mailboxes.');
    if (i.purpose === 'intake' && !ctx.can('intake.mailbox')) throw forbidden('Your role doesn’t have access to the intake mailbox.');
    if (i.purpose === 'team' && !i.queue_id) throw badRequest('Choose the team inbox it delivers to.');
    const address = i.address.trim().toLowerCase();
    if (isNumber(i.provider)) { if (address.replace(/\D/g, '').length < 10) throw fieldError('address', 'Enter a number with its area code.'); if (i.purpose !== 'team') throw fieldError('purpose', 'A fax or phone line delivers to a team inbox.'); }
    else if (!z.email().safeParse(address).success) throw fieldError('address', 'Enter an email address.');
    if (i.purpose === 'team' && !isNumber(i.provider)) {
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
  name: 'add_mailbox_email', title: 'Add an email manually', effect: 'final', permission: ['conversation.edit'], description: 'Takes in an email saved as an .eml file, the way the mailbox’s own mail will arrive.',
  input: z.object({ id: z.string().uuid().describe('The mailbox it was sent to.'), email: z.string().min(10).max(2_000_000).describe('The whole saved email.') }),
  run: async (ctx, i) => {
    const box = await mine(ctx, i.id);
    if (isNumber(box.provider)) throw badRequest('Add the fax or the recording to this line.');
    if (box.purpose === 'intake') {
      if (!ctx.can('intake.mailbox')) throw forbidden('Your role doesn’t have access to the intake mailbox.');
      const added = await intakeEmail(ctx, Buffer.from(i.email, 'utf8'));
      return { place: 'intake', added: added.added };
    }
    const mail = await PostalMime.parse(i.email);
    if (!mail.from?.address) throw badRequest('That file is not an email. Save the message from the mail program as an .eml file.');
    const text = (mail.text || (mail.html ?? '').replace(/<style[\s\S]*?<\/style>|<[^>]+>/gi, ' ').replace(/[ \t]+/g, ' ')).trim();
    const got = await receiveInbound(ctx.agency.id, { channel: 'email', from: mail.from.address, senderName: mail.from.name || null, to: box.address, subject: mail.subject ?? null, body: (text || '(The email had no text.)').slice(0, 100_000), providerId: mail.messageId ?? `${mail.from.address}|${mail.date}|${mail.subject}`, queueId: box.queue_id, privateTo: box.user_id });
    // Mail to a person's own address is theirs to answer.
    if (box.user_id && got.threadId) await query(`update o_conversation set assignee_id = $2, owner_id = $2 where id = $1 and agency_id = $3 and assignee_id is null`, [got.threadId, box.user_id, ctx.agency.id]);
    return { place: 'inbox', added: got.handled !== 'duplicate', threadId: got.threadId };
  },
});

// A received fax or voicemail stands in the line's team inbox as a conversation with its file, where staff link it to a member, referral or
// organization (COMM-227, 229). Nothing answers it by itself, and it is never treated as a text or an email.
defineAction({
  name: 'add_received_file', title: 'Add a received fax or voicemail', effect: 'change', permission: ['conversation.create'], description: 'Takes in a fax (PDF) or a voicemail recording by hand, as a connected line will.',
  input: z.object({
    id: z.string().uuid().describe('The fax or phone line it came in on.'), from: z.string().trim().min(3, 'Enter who it is from.').max(120).describe('The number or name it came from.'),
    file_name: z.string().trim().min(1).max(200).describe('The file’s name.'), data: z.string().min(8).max(14_000_000).describe('The file, base64.'),
  }),
  run: async (ctx, i) => {
    const box = await mine(ctx, i.id);
    if (!isNumber(box.provider)) throw badRequest('This is not a fax or phone line.');
    const data = Buffer.from(i.data, 'base64'); const fax = box.provider === 'fax';
    const audio = /\.(mp3|m4a|wav|ogg)$/i.exec(i.file_name)?.[1]?.toLowerCase();
    if (fax ? data.subarray(0, 5).toString() !== '%PDF-' : !audio) throw fieldError('data', fax ? 'A fax must be a PDF file.' : 'A voicemail must be an MP3, M4A, WAV, or OGG file.');
    await assertClean(data); const thread = await createThread(ctx, { subject: `${fax ? 'Fax' : 'Voicemail'} from ${i.from}`, queueId: box.queue_id });
    const file = await keepFile(ctx.agency.id, { name: i.file_name, mime: fax ? 'application/pdf' : audio === 'mp3' ? 'audio/mpeg' : audio === 'm4a' ? 'audio/mp4' : `audio/${audio}`, data, object: 'conversation', recordId: thread.id, uploadedBy: ctx.user.id });
    await keepReceived(ctx.agency.id, thread.id, { channel: fax ? 'fax' : 'voicemail', from: i.from, to: box.address, file, body: fax ? `Fax received on ${box.address} from ${i.from}.` : `Voicemail received on ${box.address} from ${i.from}. No transcript: no transcription service is connected.` });
    return { threadId: thread.id };
  },
});
