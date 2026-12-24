// The shared intake mailbox (MEMB-076, 077; research CM-S03). Precedent: Front's shared inbox. A message is kept as it arrived and is not a referral until a
// person has read it and keyed the referral. Connecting a mail server needs a mail provider, so the connection shows "Not connected"; an email saved as a
// file can be added by hand, and goes the same way a connected message will.
import { assertClean } from '../documents/storage.js';
import { randomUUID } from 'node:crypto';
import PostalMime from 'postal-mime';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { openTags } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { defineAction } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { registerDdl } from '../../platform/ddl.js';
import { getRecord } from '../../platform/engine.js';

registerDdl(`create table if not exists intake_message (id uuid primary key, agency_id uuid not null references agency(id) on delete cascade, message_key text not null, received_at timestamptz not null,
  from_name text, from_address text, subject text, body text, attachments jsonb not null default '[]', raw text not null, status text not null default 'new', backup_owner_id uuid,
  referral_id uuid, reason text, handled_by uuid, handled_at timestamptz, unique (agency_id, message_key))`);

// Addresses anybody can open for themselves are one person's, not the agency's.
const PERSONAL = /@(gmail|googlemail|yahoo|ymail|hotmail|outlook|live|msn|icloud|me|mac|aol|proton|protonmail|pm|zoho|gmx|yandex|mail|comcast|sbcglobal|verizon|att)\.[a-z.]+$/i;

interface Row { id: string; received_at: Date; from_name: string | null; from_address: string | null; subject: string | null; body: string | null; attachments: string[]; status: string; referral_id: string | null; reason: string | null }
const view = (r: Row) => ({ id: r.id, receivedAt: r.received_at.toISOString(), from: r.from_name || r.from_address || 'Unknown sender', address: r.from_address, subject: r.subject || 'No subject', attachments: r.attachments, status: r.status, referralId: r.referral_id, reason: r.reason });

/** Before a person has read a message nobody knows which program it is for, and it may be a sensitive one. So only intake reads the mailbox, and the backup owner the messages that wait for them. */
const mine = (ctx: Ctx) => (ctx.can('intake.mailbox') ? null : ctx.user.id);
const MINE = (p: string) => `(${p}::text is null or (status = 'new' and backup_owner_id::text = ${p}))`;

async function one(ctx: Ctx, id: string): Promise<Row & { raw: string }> {
  const [r] = await query<Row & { raw: string }>(`select * from intake_message where agency_id = $1 and id = $2 and ${MINE('$3')}`, [ctx.agency.id, id, mine(ctx)]);
  if (!r) throw notFound('Email not found.');
  return r;
}

/** Keeps one message. A connected mailbox calls this too; a message that came already is not kept twice. */
export async function receiveEmail(ctx: Ctx, raw: Buffer): Promise<{ id: string; added: boolean }> {
  await assertClean(raw); const mail = await PostalMime.parse(raw);
  if (!mail.from?.address && !mail.subject) throw badRequest('That file is not an email. Save the message from the mail program as an .eml file.');
  const key = mail.messageId || `${mail.from?.address}|${mail.date}|${mail.subject}`;
  const [old] = await query<{ id: string }>(`select id from intake_message where agency_id = $1 and message_key = $2`, [ctx.agency.id, key]);
  if (old) return { id: old.id, added: false };
  const [backup] = await query<{ user_id: string }>(`select m.user_id from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.status = 'active' and r.key = 'supervisor' order by m.user_id limit 1`, [ctx.agency.id]);
  const id = randomUUID();
  const text = mail.text || (mail.html ?? '').replace(/<style[\s\S]*?<\/style>|<[^>]+>/gi, ' ').replace(/\s+/g, ' ').trim();
  await query(`insert into intake_message (id, agency_id, message_key, received_at, from_name, from_address, subject, body, attachments, raw, backup_owner_id) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [id, ctx.agency.id, key, now(), mail.from?.name ?? null, mail.from?.address ?? null, mail.subject ?? null, text.slice(0, 100_000), JSON.stringify(mail.attachments.map((a) => a.filename ?? 'attachment')), raw.toString('base64'), backup?.user_id ?? null]);
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'create', object: 'intake_message', recordId: id });
  return { id, added: true };
}

const messageId = z.uuid('Email is required.').describe('The email in the intake mailbox.');

defineAction({
  name: 'list_intake_emails', title: 'List the intake mailbox', effect: 'read', permission: ['referral.edit'],
  description: 'Emails waiting to be turned into referrals, and whether the shared mailbox is connected.',
  input: z.object({ status: z.enum(['new', 'referral', 'not_referral']).optional().describe('Which emails.') }),
  run: async (ctx, i) => {
    const rows = await query<Row>(`select id, received_at, from_name, from_address, subject, attachments, status, referral_id, reason from intake_message where agency_id = $1 and status = $2 and ${MINE('$3')} order by received_at desc limit 200`, [ctx.agency.id, i.status ?? 'new', mine(ctx)]);
    return { mailbox: (ctx.agency.settings as { intake?: { mailbox?: string } } | null)?.intake?.mailbox ?? null, connected: false, emails: rows.map(view) };
  },
});

defineAction({
  name: 'get_intake_email', title: 'Read an email in the intake mailbox', effect: 'read', permission: ['referral.edit'],
  description: 'The words of one email and the names of its attachments, with the original file as it arrived.',
  input: z.object({ message_id: messageId }),
  run: async (ctx, i) => { const r = await one(ctx, i.message_id); await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'view', object: 'intake_message', recordId: r.id }); return { ...view(r), body: r.body, original: r.raw }; },
});

defineAction({
  name: 'add_intake_email', title: 'Add a saved email to the intake mailbox', effect: 'change', permission: ['referral.create', 'intake.mailbox'],
  description: 'Keeps an email saved as an .eml file, unchanged, to be keyed as a referral.',
  input: z.object({ file: z.string().max(7_000_000, 'Choose an email under 5 MB.').describe('The .eml file, base64.') }),
  run: (ctx, i) => receiveEmail(ctx, Buffer.from(i.file, 'base64')),
});

defineAction({
  name: 'settle_intake_email', title: 'Finish an intake email', effect: 'change', permission: ['referral.edit'],
  description: 'Marks an email as keyed into a referral, or as not a referral with the reason.',
  input: z.object({ message_id: messageId, referral_id: z.uuid().optional().describe('The referral keyed from it.'), reason: z.string().max(500).optional().describe('Why it is not a referral.') }),
  run: async (ctx, i) => {
    const r = await one(ctx, i.message_id);
    if (r.status !== 'new') throw conflict('This email is already processed.');
    if (i.referral_id) {
      // Whoever just keyed a referral to a program with a sensitive tag has not opened it, and may not be allowed to. The email still belongs to it.
      const own = await openTags('arrival', () => query(`select 1 from o_referral where agency_id = $1 and id = $2 and created_by = $3 and sensitive_tags is not null and deleted_at is null`, [ctx.agency.id, i.referral_id, ctx.user.id]));
      if (!own.length) await getRecord(ctx, 'referral', i.referral_id);
    }
    else if (!i.reason?.trim()) throw badRequest('Reason it’s not a referral is required.');
    await openTags('inherit', () => query(`update intake_message set status = $3, referral_id = $4, reason = $5, handled_by = $6, handled_at = $7 where agency_id = $1 and id = $2`,
      [ctx.agency.id, r.id, i.referral_id ? 'referral' : 'not_referral', i.referral_id ?? null, i.referral_id ? null : i.reason!.trim(), ctx.user.id, now()]));
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'intake_message', recordId: r.id });
    return { done: true };
  },
});

defineAction({
  name: 'set_intake_mailbox', title: 'Set the shared intake mailbox', effect: 'change', permission: ['setup.agency'],
  description: 'The agency’s shared address for referrals by email. A personal mailbox is refused.',
  input: z.object({ address: z.union([z.email('Enter an email address.'), z.literal('')]).describe('The shared address, or empty for none.') }),
  run: async (ctx, i) => {
    if (PERSONAL.test(i.address)) throw badRequest('That is a personal mailbox. Use a shared address on the agency’s own domain.');
    await query(`update agency set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{intake}', coalesce(settings->'intake', '{}'::jsonb) || jsonb_build_object('mailbox', nullif($2, ''))) where id = $1`, [ctx.agency.id, i.address.toLowerCase()]);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'agency', recordId: ctx.agency.id });
    return { mailbox: i.address.toLowerCase() || null };
  },
});

defineAction({
  name: 'set_intake_timing', title: 'Set referral timing', effect: 'change', permission: ['setup.agency'],
  description: 'When the agency is reminded about referrals: not opened, unchanged status, no care manager. These are the agency’s own settings, not plan deadlines.',
  input: z.object({
    not_opened_hours: z.number().int().min(1).max(240).describe('Hours before an unopened referral is raised.'),
    stale_days: z.number().int().min(1).max(365).describe('Days a status may stand before its owner is reminded.'),
    assign_days: z.number().int().min(1).max(90).describe('Days from receiving a referral to naming a care manager.'),
  }),
  run: async (ctx, i) => {
    await query(`update agency set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{intake}', coalesce(settings->'intake', '{}'::jsonb) || $2::jsonb) where id = $1`,
      [ctx.agency.id, JSON.stringify({ notOpenedHours: i.not_opened_hours, staleDays: i.stale_days, assignDays: i.assign_days })]);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'agency', recordId: ctx.agency.id });
    return { saved: true };
  },
});
